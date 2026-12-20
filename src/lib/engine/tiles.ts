import type { Rect } from './camera';
import { getTileStoreConfig, readTileFromStore, writeTileToStore } from './tile-store';

export const TERRARIUM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
export const TERRAIN_LON_ORIGIN = 90.953823;
export const TERRAIN_LAT_ORIGIN = 12.819196;
export const TERRAIN_TOP_Y = -64.8;
export const WORLD_UNITS_PER_LON = 35.46239902584;
export const WORLD_UNITS_PER_LAT = 35.4515643003;

const TILE_SIZE = 256;
const MAX_CACHED_TILES = 150;
const MAX_TILE_BUDGET = 66;
const TILE_FETCH_TIMEOUT_MS = 10_000;
const TILE_RETRY_BASE_MS = 400;
const TILE_RETRY_MAX_MS = 30_000;
const MAX_TILE_RETRY_STATES = 256;
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const tileCache = new Map<string, TerrariumTileRecord>();

interface PendingTile {
	promise: Promise<TerrariumTileRecord>;
	signal?: AbortSignal;
}

interface TileRetryState {
	failures: number;
	nextAttemptAt: number;
}

const pendingTiles = new Map<string, PendingTile>();
const tileRetryState = new Map<string, TileRetryState>();

/**
 * Fetch-level terrain error. `retryable` is true only for transient network,
 * timeout and retryable HTTP failures; decode/format errors stay plain Errors.
 */
export class TerrainFetchError extends Error {
	readonly retryable: boolean;
	readonly status: number;

	constructor(message: string, retryable: boolean, status = 0) {
		super(message);
		this.name = 'TerrainFetchError';
		this.retryable = retryable;
		this.status = status;
	}
}

export function isRetryableTerrainError(error: unknown): boolean {
	return error instanceof TerrainFetchError && error.retryable;
}

export interface TerrariumDetailJob {
	/** BIG CPU top-left terrain rect [L,T,w,h]. */
	view: Rect;
	/** Target field pixel dimensions used to pick the tile zoom. */
	w: number;
	h: number;
	/** Request revision used in tile fetch diagnostics. */
	revision?: number;
}

export interface TerrariumDetail {
	heights: Uint8Array;
	w: number;
	h: number;
	step: number;
	z: number;
}

export interface DecodedTerrariumTile {
	width: number;
	height: number;
	/** Exact RGB samples from the PNG (3 bytes/pixel), never color-managed. */
	rgb: Uint8Array;
	/** Quantized relief input: 3.6 * sqrt(max(0, metres)), one byte per pixel. */
	heights: Uint8Array;
}

export interface TerrariumTileRecord {
	heights: Uint8Array;
	/** Raw PNG byte length (memory LRU and persistent store accounting unit). */
	bytes: number;
}

export interface TerrariumTileCoord {
	z: number;
	x: number;
	y: number;
}

export function clearTerrariumCache(): void {
	tileCache.clear();
	pendingTiles.clear();
	tileRetryState.clear();
}

function abortError(): Error {
	const error = new Error('Terrain fetch was aborted');
	error.name = 'AbortError';
	return error;
}

function isAbortError(error: unknown): boolean {
	return (
		typeof error === 'object' &&
		error !== null &&
		(error as { name?: string }).name === 'AbortError'
	);
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function isTransientHttpStatus(status: number): boolean {
	return status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599);
}

function recordTileFailure(key: string): void {
	const previous = tileRetryState.get(key);
	const failures = (previous?.failures ?? 0) + 1;
	const delay = Math.min(TILE_RETRY_MAX_MS, TILE_RETRY_BASE_MS * 2 ** (failures - 1));
	tileRetryState.delete(key);
	tileRetryState.set(key, { failures, nextAttemptAt: Date.now() + delay });
	while (tileRetryState.size > MAX_TILE_RETRY_STATES) {
		const oldest = tileRetryState.keys().next().value;
		if (oldest === undefined) break;
		tileRetryState.delete(oldest);
	}
}

async function waitForTileRetry(key: string, signal?: AbortSignal): Promise<void> {
	const state = tileRetryState.get(key);
	if (!state) return;
	const wait = state.nextAttemptAt - Date.now();
	if (wait <= 0) return;
	if (signal?.aborted) throw abortError();
	await new Promise<void>((resolve, reject) => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const onAbort = () => {
			if (timer !== undefined) clearTimeout(timer);
			signal?.removeEventListener('abort', onAbort);
			reject(abortError());
		};
		timer = setTimeout(() => {
			signal?.removeEventListener('abort', onAbort);
			resolve();
		}, wait);
		signal?.addEventListener('abort', onAbort, { once: true });
	});
	if (signal?.aborted) throw abortError();
}

interface TileFetchResponse {
	ok: boolean;
	status: number;
	body: ArrayBuffer;
}

async function fetchTileWithTimeout(
	url: string,
	cache: RequestCache,
	parentSignal: AbortSignal | undefined,
	timeoutMs: number,
): Promise<TileFetchResponse> {
	const controller = new AbortController();
	let timedOut = false;
	const onParentAbort = () => controller.abort();
	if (parentSignal) {
		if (parentSignal.aborted) throw abortError();
		parentSignal.addEventListener('abort', onParentAbort, { once: true });
	}
	const timer = setTimeout(() => {
		timedOut = true;
		controller.abort();
	}, timeoutMs);
	try {
		const response = await fetch(url, { cache, signal: controller.signal });
		if (!response.ok) {
			try {
				await response.body?.cancel();
			} catch {
				// Ignore body cancellation errors on failed responses.
			}
			return { ok: false, status: response.status, body: new ArrayBuffer(0) };
		}
		const body = await response.arrayBuffer();
		return { ok: true, status: response.status, body };
	} catch (error) {
		if (parentSignal?.aborted) throw abortError();
		if (timedOut) {
			throw new TerrainFetchError(`Timed out after ${timeoutMs} ms`, true);
		}
		const message = errorMessage(error);
		throw new TerrainFetchError(message || 'Network request failed', true);
	} finally {
		clearTimeout(timer);
		parentSignal?.removeEventListener('abort', onParentAbort);
	}
}

function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
	if (!signal) return promise;
	if (signal.aborted) return Promise.reject(abortError());
	return new Promise<T>((resolve, reject) => {
		const onAbort = () => reject(abortError());
		signal.addEventListener('abort', onAbort, { once: true });
		promise.then(
			(value) => {
				signal.removeEventListener('abort', onAbort);
				if (signal.aborted) reject(abortError());
				else resolve(value);
			},
			(error) => {
				signal.removeEventListener('abort', onAbort);
				reject(error);
			},
		);
	});
}

async function readStoredTile(key: string, signal?: AbortSignal): Promise<ArrayBuffer | null> {
	if (!getTileStoreConfig().enabled) return null;
	if (signal?.aborted) throw abortError();
	let stored: ArrayBuffer | null;
	try {
		stored = await raceWithAbort(
			readTileFromStore(key).catch(() => null),
			signal,
		);
	} catch (error) {
		if (signal?.aborted || isAbortError(error)) throw abortError();
		return null;
	}
	if (signal?.aborted) throw abortError();
	return stored;
}

function rememberTerrariumTile(
	key: string,
	heights: Uint8Array,
	bytes: number,
): TerrariumTileRecord {
	if (tileCache.has(key)) {
		tileCache.delete(key);
	} else if (tileCache.size >= MAX_CACHED_TILES) {
		const oldest = tileCache.keys().next().value;
		if (oldest !== undefined) tileCache.delete(oldest);
	}
	const record: TerrariumTileRecord = { heights, bytes };
	tileCache.set(key, record);
	return record;
}

async function fetchTerrariumTileTask(
	key: string,
	revision: number,
	signal?: AbortSignal,
): Promise<TerrariumTileRecord> {
	if (signal?.aborted) throw abortError();
	const stored = await readStoredTile(key, signal);
	if (stored) {
		try {
			const { heights } = await decodeTerrariumTile(stored);
			if (signal?.aborted) throw abortError();
			tileRetryState.delete(key);
			return rememberTerrariumTile(key, heights, stored.byteLength);
		} catch (error) {
			if (signal?.aborted || isAbortError(error)) throw abortError();
			// Corrupt or unsupported stored bytes are a miss; fall through to network.
		}
	}
	await waitForTileRetry(key, signal);
	if (signal?.aborted) throw abortError();
	const url = `${TERRARIUM_URL}/${key}.png`;
	let lastError: TerrainFetchError | null = null;
	for (let attempt = 1; attempt <= 2; attempt++) {
		const cache: RequestCache = attempt === 1 ? 'default' : 'reload';
		try {
			const response = await fetchTileWithTimeout(url, cache, signal, TILE_FETCH_TIMEOUT_MS);
			if (!response.ok) {
				throw new TerrainFetchError(
					`HTTP ${response.status}`,
					isTransientHttpStatus(response.status),
					response.status,
				);
			}
			const { heights } = await decodeTerrariumTile(response.body);
			if (signal?.aborted) throw abortError();
			tileRetryState.delete(key);
			const record = rememberTerrariumTile(key, heights, response.body.byteLength);
			if (getTileStoreConfig().enabled) {
				void writeTileToStore(key, response.body, response.body.byteLength);
			}
			return record;
		} catch (error) {
			if (signal?.aborted || isAbortError(error)) throw abortError();
			if (error instanceof TerrainFetchError) {
				console.warn(
					`[terrain] tile ${key} attempt ${attempt} cache=${cache} rev=${revision}: ${error.message}`,
				);
				if (error.retryable && attempt === 1) {
					lastError = error;
					continue;
				}
				if (error.retryable) recordTileFailure(key);
				throw error;
			}
			const reason = errorMessage(error);
			console.warn(
				`[terrain] tile ${key} attempt ${attempt} cache=${cache} rev=${revision}: ${reason}`,
			);
			throw error instanceof Error ? error : new Error(reason);
		}
	}
	throw lastError ?? new TerrainFetchError('Terrain tile failed', true);
}

/** Exact approved EPSG:4326 registration for BIG world coordinates. */
export function lonForWorldX(x: number): number {
	return TERRAIN_LON_ORIGIN + x / WORLD_UNITS_PER_LON;
}

export function latForWorldY(y: number): number {
	return TERRAIN_LAT_ORIGIN - (y - TERRAIN_TOP_Y) / WORLD_UNITS_PER_LAT;
}

/**
 * Terrarium decode: R*256 + G + B/256 - 32768 metres -> 3.6*sqrt(metres)
 * capped at 255. Input is exact RGB samples, so browser color conversion can
 * never shift R's high byte (each R step is 256 metres).
 */
export function decodeTilePixels(rgb: Uint8Array): Uint8Array {
	const count = Math.floor(rgb.length / 3);
	const data = new Uint8Array(count);
	for (let i = 0; i < count; i++) {
		const offset = i * 3;
		const metres = rgb[offset] * 256 + rgb[offset + 1] + rgb[offset + 2] / 256 - 32768;
		data[i] = Math.min(255, Math.round(3.6 * Math.sqrt(Math.max(0, metres))));
	}
	return data;
}

function paeth(a: number, b: number, c: number): number {
	const p = a + b - c;
	const pa = Math.abs(p - a);
	const pb = Math.abs(p - b);
	const pc = Math.abs(p - c);
	if (pa <= pb && pa <= pc) return a;
	return pb <= pc ? b : c;
}

/**
 * Inflate a PNG's concatenated IDAT stream with DecompressionStream and
 * unfilter non-interlaced 8-bit RGB/RGBA scanlines into exact RGB samples.
 * No Canvas2D/createImageBitmap path is used, avoiding Chromium color
 * management/dithering that would corrupt Terrarium's R high-byte elevation.
 */
export async function decodeTerrariumTile(
	data: ArrayBuffer | Uint8Array,
): Promise<DecodedTerrariumTile> {
	const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
	if (bytes.length < 8 || PNG_SIGNATURE.some((value, index) => bytes[index] !== value)) {
		throw new Error('Terrain tile is not a PNG');
	}
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let offset = 8;
	let width = 0;
	let height = 0;
	let bitDepth = 0;
	let colorType = 0;
	let compression = 0;
	let filter = 0;
	let interlace = 0;
	let headerSeen = false;
	const idat: Uint8Array[] = [];
	let idatLength = 0;
	while (offset + 12 <= bytes.length) {
		const length = view.getUint32(offset, false);
		const dataStart = offset + 8;
		const dataEnd = dataStart + length;
		if (dataEnd + 4 > bytes.length) throw new Error('Truncated PNG tile chunk');
		const type = String.fromCharCode(
			bytes[offset + 4],
			bytes[offset + 5],
			bytes[offset + 6],
			bytes[offset + 7],
		);
		if (type === 'IHDR') {
			if (headerSeen || offset !== 8 || length !== 13) {
				throw new Error('Invalid PNG tile IHDR chunk');
			}
			headerSeen = true;
			width = view.getUint32(dataStart, false);
			height = view.getUint32(dataStart + 4, false);
			bitDepth = bytes[dataStart + 8];
			colorType = bytes[dataStart + 9];
			compression = bytes[dataStart + 10];
			filter = bytes[dataStart + 11];
			interlace = bytes[dataStart + 12];
		} else if (type === 'IDAT') {
			if (!headerSeen) throw new Error('PNG tile IDAT precedes IHDR');
			const chunk = bytes.subarray(dataStart, dataEnd);
			idat.push(chunk);
			idatLength += chunk.length;
		} else if (type === 'IEND') {
			break;
		}
		offset = dataEnd + 4;
	}
	if (!headerSeen) throw new Error('PNG tile is missing IHDR');
	if (width !== TILE_SIZE || height !== TILE_SIZE) {
		throw new Error(`Unexpected terrain tile size ${width}x${height}`);
	}
	if (bitDepth !== 8) throw new Error(`Unsupported terrain tile bit depth ${bitDepth}`);
	if (colorType !== 2 && colorType !== 6) {
		throw new Error(`Unsupported terrain tile color type ${colorType}`);
	}
	if (compression !== 0 || filter !== 0 || interlace !== 0) {
		throw new Error('Unsupported terrain tile PNG format');
	}
	if (!idat.length) throw new Error('PNG tile is missing IDAT');
	if (typeof DecompressionStream === 'undefined') {
		throw new Error('DecompressionStream is unavailable for terrain tile decoding');
	}
	const compressed = new Uint8Array(idatLength);
	let compressedOffset = 0;
	for (const chunk of idat) {
		compressed.set(chunk, compressedOffset);
		compressedOffset += chunk.length;
	}
	const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate'));
	const raw = new Uint8Array(await new Response(stream).arrayBuffer());
	const bpp = colorType === 2 ? 3 : 4;
	const rowBytes = width * bpp;
	if (raw.length !== height * (rowBytes + 1)) {
		throw new Error(`Unexpected terrain tile scanline length ${raw.length}`);
	}
	const rgb = new Uint8Array(width * height * 3);
	let prev = new Uint8Array(rowBytes);
	let curr = new Uint8Array(rowBytes);
	for (let y = 0; y < height; y++) {
		const rowStart = y * (rowBytes + 1);
		const rowFilter = raw[rowStart];
		for (let i = 0; i < rowBytes; i++) {
			const value = raw[rowStart + 1 + i];
			let decoded: number;
			if (rowFilter === 0) {
				decoded = value;
			} else if (rowFilter === 1) {
				decoded = value + (i >= bpp ? curr[i - bpp] : 0);
			} else if (rowFilter === 2) {
				decoded = value + prev[i];
			} else if (rowFilter === 3) {
				const left = i >= bpp ? curr[i - bpp] : 0;
				decoded = value + ((left + prev[i]) >> 1);
			} else if (rowFilter === 4) {
				const left = i >= bpp ? curr[i - bpp] : 0;
				const upperLeft = i >= bpp ? prev[i - bpp] : 0;
				decoded = value + paeth(left, prev[i], upperLeft);
			} else {
				throw new Error(`Unsupported PNG tile scanline filter ${rowFilter}`);
			}
			curr[i] = decoded & 255;
		}
		const dst = y * width * 3;
		for (let x = 0; x < width; x++) {
			const src = x * bpp;
			const out = dst + x * 3;
			rgb[out] = curr[src];
			rgb[out + 1] = curr[src + 1];
			rgb[out + 2] = curr[src + 2];
		}
		const next = prev;
		prev = curr;
		curr = next;
	}
	return { width, height, rgb, heights: decodeTilePixels(rgb) };
}

/**
 * Fetch one Mapzen Terrarium tile with memory LRU -> persistent store ->
 * network read-through. Shared pending entries sit above every storage hop so
 * concurrent same-signal consumers share one store read/network fetch and one
 * write-through.
 */
export function fetchTerrariumTileRecord(
	z: number,
	x: number,
	y: number,
	signal?: AbortSignal,
	revision = 0,
): Promise<TerrariumTileRecord> {
	const key = `${z}/${x}/${y}`;
	const cached = tileCache.get(key);
	if (cached) {
		tileCache.delete(key);
		tileCache.set(key, cached);
		return Promise.resolve({ heights: cached.heights, bytes: cached.bytes });
	}
	const pending = pendingTiles.get(key);
	if (pending && pending.signal === signal && !pending.signal?.aborted) {
		return pending.promise;
	}
	if (signal?.aborted) return Promise.reject(abortError());

	const promise = fetchTerrariumTileTask(key, revision, signal);
	const entry: PendingTile = { promise, signal };
	pendingTiles.set(key, entry);
	const cleanup = () => {
		if (pendingTiles.get(key) === entry) pendingTiles.delete(key);
	};
	void promise.then(cleanup, cleanup);
	return promise;
}

/** Fetch one Mapzen Terrarium tile, decode it exactly, LRU-cache 150 tiles. */
export function fetchTerrariumTile(
	z: number,
	x: number,
	y: number,
	signal?: AbortSignal,
	revision = 0,
): Promise<Uint8Array> {
	return fetchTerrariumTileRecord(z, x, y, signal, revision).then((record) => record.heights);
}

function mercatorV(lat: number): number {
	return 0.5 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI);
}

function uAtLon(lon: number, z: number): number {
	return (lon / 360 + 0.5) * 2 ** z;
}

function vAtLat(lat: number, z: number): number {
	return mercatorV(lat) * 2 ** z;
}

function clampMaxPrefetchTiles(maxTiles: number): number {
	if (!Number.isFinite(maxTiles)) return MAX_TILE_BUDGET;
	return Math.max(0, Math.floor(maxTiles));
}

function clampTileIndex(value: number, max: number): number {
	return Math.min(max, Math.max(0, value));
}

interface TerrariumLayoutInternal {
	z: number;
	xStart: number;
	xEnd: number;
	yStart: number;
	yEnd: number;
	u0: number;
	u1: number;
	v0: number;
	v1: number;
	lonL: number;
	lonR: number;
	latT: number;
	latB: number;
	tiles: TerrariumTileCoord[];
}

function computeTerrariumLayout(view: Rect, w: number, h: number): TerrariumLayoutInternal | null {
	const [left, top, width, height] = view;
	const lonL = lonForWorldX(left);
	const lonR = lonForWorldX(left + width);
	const latT = latForWorldY(top);
	const latB = latForWorldY(top + height);
	let chosen = -1;
	for (let z = 12; z >= 8; z--) {
		const u0 = uAtLon(lonL, z);
		const u1 = uAtLon(lonR, z);
		const v0 = vAtLat(latT, z);
		const v1 = vAtLat(latB, z);
		const tw = (u1 - u0) * TILE_SIZE;
		const th = (v1 - v0) * TILE_SIZE;
		const tileCount = (Math.ceil(u1) - Math.floor(u0)) * (Math.ceil(v1) - Math.floor(v0));
		if (tw > w || th > h || tileCount > MAX_TILE_BUDGET) continue;
		chosen = z;
		break;
	}
	if (chosen < 8) return null;
	const z = chosen;
	const u0 = uAtLon(lonL, z);
	const u1 = uAtLon(lonR, z);
	const v0 = vAtLat(latT, z);
	const v1 = vAtLat(latB, z);
	const xStart = Math.floor(u0);
	const xEnd = Math.ceil(u1);
	const yStart = Math.floor(v0);
	const yEnd = Math.ceil(v1);
	const tiles: TerrariumTileCoord[] = [];
	for (let y = yStart; y < yEnd; y++) {
		for (let x = xStart; x < xEnd; x++) tiles.push({ z, x, y });
	}
	if (tiles.length > MAX_TILE_BUDGET) return null;
	return { z, xStart, xEnd, yStart, yEnd, u0, u1, v0, v1, lonL, lonR, latT, latB, tiles };
}

/** Deterministic detail tile layout at the chosen z8..z12 zoom (row-major order). */
export function terrariumDetailLayout(
	view: Rect,
	w: number,
	h: number,
): { z: number; tiles: TerrariumTileCoord[] } | null {
	const layout = computeTerrariumLayout(view, w, h);
	if (!layout) return null;
	return { z: layout.z, tiles: layout.tiles };
}

/**
 * Parent-zoom pyramid tiles (chosen z-1 down to max(8, z-2)) clipped to the
 * same view geo bbox. The target crop itself is not duplicated because the
 * normal field detail job already fetches it.
 */
export function terrariumParentTiles(
	view: Rect,
	w: number,
	h: number,
	maxTiles: number = MAX_TILE_BUDGET,
): TerrariumTileCoord[] {
	const limit = clampMaxPrefetchTiles(maxTiles);
	if (limit <= 0) return [];
	const layout = computeTerrariumLayout(view, w, h);
	if (!layout) return [];
	const out: TerrariumTileCoord[] = [];
	const seen = new Set<string>();
	const minZ = Math.max(8, layout.z - 2);
	for (let pz = layout.z - 1; pz >= minZ; pz--) {
		const maxCoord = 2 ** pz - 1;
		const xStart = clampTileIndex(Math.floor(uAtLon(layout.lonL, pz)), maxCoord);
		const xEnd = clampTileIndex(Math.ceil(uAtLon(layout.lonR, pz)), maxCoord + 1);
		const yStart = clampTileIndex(Math.floor(vAtLat(layout.latT, pz)), maxCoord);
		const yEnd = clampTileIndex(Math.ceil(vAtLat(layout.latB, pz)), maxCoord + 1);
		for (let y = yStart; y < yEnd; y++) {
			for (let x = xStart; x < xEnd; x++) {
				const key = `${pz}/${x}/${y}`;
				if (seen.has(key)) continue;
				seen.add(key);
				out.push({ z: pz, x, y });
				if (out.length >= limit) return out;
			}
		}
	}
	return out;
}

/**
 * One-tile border ring around the detail layout crop at its chosen zoom:
 * top row, bottom row, then left/right sides, clamped to the world tile range
 * and excluding the current crop tiles.
 */
export function terrariumNeighborRingTiles(
	view: Rect,
	w: number,
	h: number,
	maxTiles: number = MAX_TILE_BUDGET,
): TerrariumTileCoord[] {
	const limit = clampMaxPrefetchTiles(maxTiles);
	if (limit <= 0) return [];
	const layout = computeTerrariumLayout(view, w, h);
	if (!layout) return [];
	const { z, xStart, xEnd, yStart, yEnd } = layout;
	const maxCoord = 2 ** z - 1;
	const out: TerrariumTileCoord[] = [];
	const seen = new Set<string>();
	const add = (x: number, y: number): boolean => {
		if (out.length >= limit) return false;
		if (x < 0 || y < 0 || x > maxCoord || y > maxCoord) return true;
		if (x >= xStart && x < xEnd && y >= yStart && y < yEnd) return true;
		const key = `${z}/${x}/${y}`;
		if (seen.has(key)) return true;
		seen.add(key);
		out.push({ z, x, y });
		return out.length < limit;
	};
	if (yStart - 1 >= 0) {
		for (let x = Math.max(0, xStart - 1); x <= Math.min(maxCoord, xEnd); x++) {
			if (!add(x, yStart - 1)) return out;
		}
	}
	if (yEnd <= maxCoord) {
		for (let x = Math.max(0, xStart - 1); x <= Math.min(maxCoord, xEnd); x++) {
			if (!add(x, yEnd)) return out;
		}
	}
	for (let y = Math.max(0, yStart); y <= Math.min(maxCoord, yEnd - 1); y++) {
		if (!add(xStart - 1, y)) return out;
		if (!add(xEnd, y)) return out;
	}
	return out;
}

/**
 * Resample Mapzen Terrarium z8..z12 onto a requested BIG terrain rect, keeping
 * the 66-tile budget and the tile zoom at or below the field resolution.
 * Returns null when even z8 would exceed the budget or field resolution; the
 * renderer then keeps the z7 mid-relief bake.
 */
export async function fetchTerrariumDetail(
	job: TerrariumDetailJob,
	signal?: AbortSignal,
): Promise<TerrariumDetail | null> {
	const layout = computeTerrariumLayout(job.view, job.w, job.h);
	if (!layout) return null;
	const [left, top, width, height] = job.view;
	const right = left + width;
	const bottom = top + height;
	const z = layout.z;
	const u = (x: number) => uAtLon(lonForWorldX(x), z);
	const v = (y: number) => vAtLat(latForWorldY(y), z);
	const u0 = u(left);
	const u1 = u(right);
	const v0 = v(top);
	const v1 = v(bottom);
	const queue: Array<[number, number]> = layout.tiles.map((tile) => [tile.x, tile.y]);
	if (queue.length > MAX_TILE_BUDGET) return null;

	const tiles = new Map<number, Uint8Array>();
	const revision = job.revision ?? 0;
	let failed = false;
	let cursor = 0;
	async function run(): Promise<void> {
		while (!failed && !signal?.aborted) {
			const index = cursor++;
			if (index >= queue.length) return;
			const [x, y] = queue[index];
			try {
				const data = await fetchTerrariumTile(z, x, y, signal, revision);
				tiles.set(y * 10000 + x, data);
			} catch (error) {
				failed = true;
				throw error;
			}
		}
	}
	await Promise.all(Array.from({ length: Math.min(5, queue.length) }, run));
	if (signal?.aborted) return null;

	const outW = Math.max(16, Math.round((u1 - u0) * TILE_SIZE));
	const outH = Math.max(16, Math.round((v1 - v0) * TILE_SIZE));
	const heights = new Uint8Array(outW * outH);
	const cols = new Int32Array(outW);
	for (let i = 0; i < outW; i++) {
		cols[i] = Math.floor(u(left + (width * (i + 0.5)) / outW) * TILE_SIZE);
	}
	for (let j = 0; j < outH; j++) {
		const row = Math.floor(v(top + (height * (j + 0.5)) / outH) * TILE_SIZE);
		const tileRow = row >> 8;
		const py = (row & 255) * TILE_SIZE;
		const base = j * outW;
		for (let i = 0; i < outW; i++) {
			const col = cols[i];
			const tile = tiles.get(tileRow * 10000 + (col >> 8));
			if (tile) heights[base + i] = tile[py + (col & 255)];
		}
	}
	return { heights, w: outW, h: outH, step: 2 ** (7 - z), z };
}
