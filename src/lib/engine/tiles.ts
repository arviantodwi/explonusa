import type { Rect } from './camera';

export const TERRARIUM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
export const TERRAIN_LON_ORIGIN = 90.953823;
export const TERRAIN_LAT_ORIGIN = 12.819196;
export const TERRAIN_TOP_Y = -64.8;
export const WORLD_UNITS_PER_LON = 35.46239902584;
export const WORLD_UNITS_PER_LAT = 35.4515643003;

const TILE_SIZE = 256;
const MAX_CACHED_TILES = 150;
const MAX_TILE_BUDGET = 66;
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const tileCache = new Map<string, Uint8Array>();
const pendingTiles = new Map<string, Promise<Uint8Array>>();

export interface TerrariumDetailJob {
	/** BIG CPU top-left terrain rect [L,T,w,h]. */
	view: Rect;
	/** Target field pixel dimensions used to pick the tile zoom. */
	w: number;
	h: number;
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

export function clearTerrariumCache(): void {
	tileCache.clear();
	pendingTiles.clear();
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

/** Fetch one Mapzen Terrarium tile, decode it exactly, LRU-cache 150 tiles. */
export function fetchTerrariumTile(
	z: number,
	x: number,
	y: number,
	signal?: AbortSignal,
): Promise<Uint8Array> {
	const key = `${z}/${x}/${y}`;
	const cached = tileCache.get(key);
	if (cached) {
		tileCache.delete(key);
		tileCache.set(key, cached);
		return Promise.resolve(cached);
	}
	const pending = pendingTiles.get(key);
	if (pending) return pending;

	const task = (async () => {
		const response = await fetch(`${TERRARIUM_URL}/${key}.png`, { signal });
		if (!response.ok) throw new Error(`Terrain tile ${key} failed (${response.status})`);
		const { heights: data } = await decodeTerrariumTile(await response.arrayBuffer());
		if (tileCache.size >= MAX_CACHED_TILES) {
			const oldest = tileCache.keys().next().value;
			if (oldest !== undefined) tileCache.delete(oldest);
		}
		tileCache.set(key, data);
		return data;
	})();
	pendingTiles.set(key, task);
	return task.finally(() => pendingTiles.delete(key));
}

function mercatorV(lat: number): number {
	return 0.5 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI);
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
	const [left, top, width, height] = job.view;
	const right = left + width;
	const bottom = top + height;
	const lonL = lonForWorldX(left);
	const lonR = lonForWorldX(right);
	const latT = latForWorldY(top);
	const latB = latForWorldY(bottom);
	const uAt = (lon: number, z: number) => (lon / 360 + 0.5) * 2 ** z;
	const vAt = (lat: number, z: number) => mercatorV(lat) * 2 ** z;

	let chosen = -1;
	for (let z = 12; z >= 8; z--) {
		const u0 = uAt(lonL, z);
		const u1 = uAt(lonR, z);
		const v0 = vAt(latT, z);
		const v1 = vAt(latB, z);
		const tw = (u1 - u0) * TILE_SIZE;
		const th = (v1 - v0) * TILE_SIZE;
		const tileCount = (Math.ceil(u1) - Math.floor(u0)) * (Math.ceil(v1) - Math.floor(v0));
		if (tw > job.w || th > job.h || tileCount > MAX_TILE_BUDGET) continue;
		chosen = z;
		break;
	}
	if (chosen < 8) return null;

	const z = chosen;
	const u = (x: number) => uAt(lonForWorldX(x), z);
	const v = (y: number) => vAt(latForWorldY(y), z);
	const u0 = u(left);
	const u1 = u(right);
	const v0 = v(top);
	const v1 = v(bottom);
	const xStart = Math.floor(u0);
	const xEnd = Math.ceil(u1);
	const yStart = Math.floor(v0);
	const yEnd = Math.ceil(v1);
	const queue: Array<[number, number]> = [];
	for (let y = yStart; y < yEnd; y++) {
		for (let x = xStart; x < xEnd; x++) queue.push([x, y]);
	}
	if (queue.length > MAX_TILE_BUDGET) return null;

	const tiles = new Map<number, Uint8Array>();
	let cursor = 0;
	async function run(): Promise<void> {
		while (!signal?.aborted) {
			const index = cursor++;
			if (index >= queue.length) return;
			const [x, y] = queue[index];
			const data = await fetchTerrariumTile(z, x, y, signal);
			tiles.set(y * 10000 + x, data);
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
