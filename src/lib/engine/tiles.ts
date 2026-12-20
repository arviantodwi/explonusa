import type { Rect } from './camera';

export const TERRARIUM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
export const TERRAIN_LON_ORIGIN = 90.953823;
export const TERRAIN_LAT_ORIGIN = 12.819196;
export const WORLD_PX_PER_LON_DEGREE = 29.5519991882;
export const WORLD_PX_PER_LAT_DEGREE = 29.54297025025;

const TILE_SIZE = 256;
const MAX_CACHED_TILES = 150;
const tileCache = new Map<string, Uint8Array>();
const pendingTiles = new Map<string, Promise<Uint8Array>>();

export interface TerrariumDetailJob {
	view: Rect;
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

export function clearTerrariumCache(): void {
	tileCache.clear();
}

export function lonForWorldX(x: number): number {
	return TERRAIN_LON_ORIGIN + x / WORLD_PX_PER_LON_DEGREE;
}

export function latForWorldY(y: number): number {
	return TERRAIN_LAT_ORIGIN - y / WORLD_PX_PER_LAT_DEGREE;
}

function decodeTilePixels(pixels: Uint8ClampedArray): Uint8Array {
	const data = new Uint8Array(TILE_SIZE * TILE_SIZE);
	for (let i = 0; i < data.length; i++) {
		const metres = pixels[4 * i] * 256 + pixels[4 * i + 1] + pixels[4 * i + 2] / 256 - 32768;
		data[i] = Math.min(255, Math.round(3.6 * Math.sqrt(Math.max(0, metres))));
	}
	return data;
}

/** Fetch one Mapzen Terrarium tile, decode to 3.6*sqrt(metres), LRU-cache 150 tiles. */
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
		const bitmap = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none' });
		try {
			const surface =
				typeof OffscreenCanvas !== 'undefined'
					? new OffscreenCanvas(TILE_SIZE, TILE_SIZE)
					: Object.assign(document.createElement('canvas'), {
							width: TILE_SIZE,
							height: TILE_SIZE,
						});
			const context = surface.getContext('2d', { willReadFrequently: true }) as
				| CanvasRenderingContext2D
				| OffscreenCanvasRenderingContext2D
				| null;
			if (!context) throw new Error('2D canvas is unavailable for terrain tiles');
			context.drawImage(bitmap, 0, 0);
			const pixels = context.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data;
			const data = decodeTilePixels(pixels);
			if (tileCache.size >= MAX_CACHED_TILES) {
				const oldest = tileCache.keys().next().value;
				if (oldest !== undefined) tileCache.delete(oldest);
			}
			tileCache.set(key, data);
			return data;
		} finally {
			bitmap.close();
		}
	})();
	pendingTiles.set(key, task);
	return task.finally(() => pendingTiles.delete(key));
}

/**
 * Port of the prototype worker's `detail()` pipeline, re-anchored to the approved
 * 1600x960 BIG-2026 frame. Fetches at most 66 Terrarium tiles with 5 loaders and
 * resamples them onto the requested view as a quantised heightmap.
 */
export async function fetchTerrariumDetail(
	job: TerrariumDetailJob,
	signal?: AbortSignal,
): Promise<TerrariumDetail | null> {
	const [left, top, width, height] = job.view;
	let z = Math.min(12, Math.round(Math.log2(2050 / (width * 2.57)) + 7));
	if (z < 8) return null;
	const lon = lonForWorldX;
	const lat = latForWorldY;
	const u = (x: number) => (lon(x) / 360 + 0.5) * 2 ** z;
	const v = (y: number) =>
		(0.5 - Math.asinh(Math.tan((lat(y) * Math.PI) / 180)) / (2 * Math.PI)) * 2 ** z;
	while (
		z >= 8 &&
		(Math.ceil(u(left + width)) - Math.floor(u(left))) *
			(Math.ceil(v(top + height)) - Math.floor(v(top))) >
			66
	) {
		z--;
	}
	if (z < 8) return null;
	const x0 = Math.floor(u(left));
	const y0 = Math.floor(v(top));
	const queue: Array<[number, number]> = [];
	for (let y = y0; y < Math.ceil(v(top + height)); y++) {
		for (let x = x0; x < Math.ceil(u(left + width)); x++) queue.push([x, y]);
	}
	const tiles = new Map<number, Uint8Array>();
	async function run(): Promise<void> {
		while (queue.length && !signal?.aborted) {
			const item = queue.shift();
			if (!item) break;
			const [x, y] = item;
			const data = await fetchTerrariumTile(z, x, y, signal);
			tiles.set(y * 10000 + x, data);
		}
	}
	await Promise.all(Array.from({ length: 5 }, run));
	if (signal?.aborted) return null;

	const w = Math.max(16, Math.round((u(left + width) - u(left)) * 256));
	const h = Math.max(16, Math.round((v(top + height) - v(top)) * 256));
	const heights = new Uint8Array(w * h);
	const cols = Array.from({ length: w }, (_, i) =>
		Math.floor(u(left + (width * (i + 0.5)) / w) * 256),
	);
	const rows = Array.from({ length: h }, (_, j) =>
		Math.floor(v(top + (height * (j + 0.5)) / h) * 256),
	);
	for (let j = 0; j < h; j++) {
		const row = rows[j];
		for (let i = 0; i < w; i++) {
			const col = cols[i];
			const tile = tiles.get((row >> 8) * 10000 + (col >> 8));
			if (tile) heights[j * w + i] = tile[(row & 255) * 256 + (col & 255)];
		}
	}
	return { heights, w, h, step: 2 ** (7 - z), z };
}
