import { loadMaskGraph, type MaskGraph } from './mask-graph';
import { encodeRelief } from './relief';
import { fetchTerrariumDetail, fetchTerrariumTileRecord, isRetryableTerrainError } from './tiles';
import { configureTileStore, isTileStoreEnabled, tileStoreStats } from './tile-store';
import type { Rect } from './camera';
import {
	ZOOM_WORKER_PROTOCOL,
	type MaskFieldJob,
	type MaskWorkerRequest,
	type MaskWorkerResponse,
	type PrefetchTile,
	type TerrainDetailResult,
} from './zoom-protocol';

interface WorkerScope {
	onmessage: ((event: MessageEvent<MaskWorkerRequest>) => void) | null;
	postMessage(message: MaskWorkerResponse, transfer?: Transferable[]): void;
}

const INF = 1e12;
// Calibrated against the approved zoom-qa fixtures. Shore distances are stored
// in camera-zoom pixel units (world distance * camera.z): 8 per stored unit in
// R, 18 in G. The blue eligibility channel covers the domestic shoreline band.
const SHORE_ELIGIBLE_RADIUS = 49.25;
const OFFSHORE_OWNERSHIP_RADIUS = 22;

let preparedGraph: MaskGraph | null = null;
function graph(): MaskGraph {
	if (!preparedGraph) preparedGraph = loadMaskGraph();
	return preparedGraph;
}

interface FieldMasks {
	region: Uint16Array;
	island: Uint16Array;
	foreign: Uint8Array;
}

interface Edge {
	x0: number;
	y0: number;
	slope: number;
	r0: number;
	r1: number;
}

function rasterize(view: Rect, W: number, H: number): FieldMasks {
	const data = graph();
	const [L, T, FW, FH] = view;
	const sx = W / FW;
	const sy = H / FH;
	const region = new Uint16Array(W * H);
	const island = new Uint16Array(W * H);
	const foreign = new Uint8Array(W * H);

	function fillPart(
		rings: Float32Array[],
		bbox: [number, number, number, number],
		id: number,
		isl: number,
		foreignFlag: boolean,
	): void {
		if (bbox[0] > L + FW || bbox[2] < L || bbox[1] > T + FH || bbox[3] < T) {
			return;
		}
		const edges: Edge[] = [];
		for (const ring of rings) {
			const n = ring.length / 2;
			for (let i = 0; i < n; i++) {
				const j = (i + 1) % n;
				const ax = ring[i * 2];
				const ay = ring[i * 2 + 1];
				const bx = ring[j * 2];
				const by = ring[j * 2 + 1];
				if (ay === by) continue;
				const x0 = (ax - L) * sx;
				const y0 = (ay - T) * sy;
				const x1 = (bx - L) * sx;
				const y1 = (by - T) * sy;
				const ylo = y0 < y1 ? y0 : y1;
				const yhi = y0 < y1 ? y1 : y0;
				let r0 = Math.ceil(ylo - 0.5);
				let r1 = Math.ceil(yhi - 0.5);
				if (r0 < 0) r0 = 0;
				if (r1 > H) r1 = H;
				if (r0 >= r1) continue;
				edges.push({ x0, y0, slope: (x1 - x0) / (y1 - y0), r0, r1 });
			}
		}
		if (!edges.length) return;
		let minRow = H;
		let maxRow = 0;
		for (const e of edges) {
			if (e.r0 < minRow) minRow = e.r0;
			if (e.r1 > maxRow) maxRow = e.r1;
		}
		const starts: number[][] = Array.from({ length: maxRow - minRow + 1 }, () => []);
		for (let i = 0; i < edges.length; i++) starts[edges[i].r0 - minRow].push(i);
		let active: Edge[] = [];
		for (let row = minRow; row < maxRow; row++) {
			const bucket = starts[row - minRow];
			for (let i = 0; i < bucket.length; i++) active.push(edges[bucket[i]]);
			if (!active.length) continue;
			if (row > minRow) {
				let write = 0;
				for (let i = 0; i < active.length; i++) {
					if (active[i].r1 > row) active[write++] = active[i];
				}
				active.length = write;
			}
			if (!active.length) continue;
			const y = row + 0.5;
			const xs: number[] = [];
			for (let i = 0; i < active.length; i++) {
				const e = active[i];
				xs.push(e.x0 + (y - e.y0) * e.slope);
			}
			xs.sort((a, b) => a - b);
			const base = row * W;
			for (let j = 0; j + 1 < xs.length; j += 2) {
				const l = Math.max(0, Math.ceil(xs[j] - 0.5));
				const r = Math.min(W, Math.ceil(xs[j + 1] - 0.5));
				if (l >= r) continue;
				if (foreignFlag) {
					for (let x = l; x < r; x++) foreign[base + x] = 1;
				} else {
					for (let x = l; x < r; x++) {
						region[base + x] = id;
						island[base + x] = isl;
					}
				}
			}
		}
	}

	for (const part of data.regions) {
		const rings = part.holes.length ? [part.outer, ...part.holes] : [part.outer];
		fillPart(rings, part.bbox, part.id, part.island, false);
	}
	for (const part of data.countries) {
		const rings = part.holes.length ? [part.outer, ...part.holes] : [part.outer];
		fillPart(rings, part.bbox, 0, 0, true);
	}

	// Preserve sub-pixel islands that fit between texel centres.
	for (const part of data.regions) {
		const b = part.bbox;
		if (b[0] > L + FW || b[2] < L || b[1] > T + FH || b[3] < T) continue;
		if ((b[2] - b[0]) * sx > 2 || (b[3] - b[1]) * sy > 2) continue;
		const cx = Math.floor(((b[0] + b[2]) * 0.5 - L) * sx);
		const cy = Math.floor(((b[1] + b[3]) * 0.5 - T) * sy);
		if (cx < 0 || cy < 0 || cx >= W || cy >= H) continue;
		const index = cy * W + cx;
		if (region[index] === 0 && !foreign[index]) {
			region[index] = part.id;
			island[index] = part.island;
		}
	}

	// Close one-pixel simplification cracks between adjacent regions so shared
	// borders do not become false coastlines or selectable holes.
	for (let pass = 0; pass < 2; pass++) {
		const src = region.slice();
		for (let y = 1; y < H - 1; y++) {
			const row = y * W;
			for (let x = 1; x < W - 1; x++) {
				const index = row + x;
				if (src[index] !== 0 || foreign[index]) continue;
				const l = src[index - 1];
				const r = src[index + 1];
				const u = src[index - W];
				const d = src[index + W];
				let fill = 0;
				let source = -1;
				if (l && r) {
					fill = l;
					source = index - 1;
				} else if (u && d) {
					fill = u;
					source = index - W;
				} else {
					const count = (l ? 1 : 0) + (r ? 1 : 0) + (u ? 1 : 0) + (d ? 1 : 0);
					if (count >= 3) {
						fill = l || r || u || d;
						source =
							l === fill ? index - 1 : r === fill ? index + 1 : u === fill ? index - W : index + W;
					}
				}
				if (fill) {
					region[index] = fill;
					island[index] = island[source];
				}
			}
		}
	}
	return { region, island, foreign };
}

interface DistanceField {
	dist: Float32Array;
	seed: Int32Array;
}

/** Exact separable Euclidean distance transform to the nearest seed pixel. */
function edt(feature: Uint8Array, W: number, H: number): DistanceField {
	const N = W * H;
	const rowDist = new Float32Array(N);
	const rowSeed = new Int32Array(N);
	for (let y = 0; y < H; y++) {
		const base = y * W;
		let last = -1;
		for (let x = 0; x < W; x++) {
			if (feature[base + x]) last = x;
			if (last >= 0) {
				const d = x - last;
				rowDist[base + x] = d * d;
				rowSeed[base + x] = last;
			} else {
				rowDist[base + x] = INF;
				rowSeed[base + x] = -1;
			}
		}
		let next = -1;
		for (let x = W - 1; x >= 0; x--) {
			if (feature[base + x]) next = x;
			if (next >= 0) {
				const d = next - x;
				if (d * d < rowDist[base + x]) {
					rowDist[base + x] = d * d;
					rowSeed[base + x] = next;
				}
			}
		}
	}
	const outDist = new Float32Array(N);
	const outSeed = new Int32Array(N);
	const v = new Int32Array(H);
	const z = new Float64Array(H + 1);
	for (let x = 0; x < W; x++) {
		let k = -1;
		for (let q = 0; q < H; q++) {
			const seed = rowSeed[q * W + x];
			if (seed < 0) continue;
			const fq = rowDist[q * W + x];
			while (k >= 0) {
				const p = v[k];
				const fp = rowDist[p * W + x];
				const s = (fq + q * q - (fp + p * p)) / (2 * q - 2 * p);
				if (s <= z[k]) k--;
				else {
					k++;
					v[k] = q;
					z[k] = s;
					z[k + 1] = INF;
					break;
				}
			}
			if (k < 0) {
				k = 0;
				v[0] = q;
				z[0] = -INF;
				z[1] = INF;
			}
		}
		if (k < 0) {
			for (let y = 0; y < H; y++) {
				outDist[y * W + x] = INF;
				outSeed[y * W + x] = -1;
			}
			continue;
		}
		let cur = 0;
		for (let y = 0; y < H; y++) {
			while (cur < k && z[cur + 1] < y) cur++;
			const p = v[cur];
			const d = y - p;
			outDist[y * W + x] = d * d + rowDist[p * W + x];
			outSeed[y * W + x] = p * W + rowSeed[p * W + x];
		}
	}
	return { dist: outDist, seed: outSeed };
}

function computeField(
	job: Extract<MaskWorkerRequest, { type: 'masks' }>,
	masks: FieldMasks,
): { ids: Uint8Array; dist: Uint8Array } {
	const { region, island, foreign } = masks;
	const W = job.w;
	const H = job.h;
	const N = W * H;
	const density = job.density > 0 ? job.density : W / (job.view[2] * job.z);
	const land = new Uint8Array(N);
	const nonland = new Uint8Array(N);
	const foreignLand = new Uint8Array(N);
	for (let i = 0; i < N; i++) {
		if (region[i] > 0) {
			land[i] = 1;
		} else {
			nonland[i] = 1;
			if (foreign[i]) foreignLand[i] = 1;
		}
	}
	const edtLand = edt(land, W, H);
	// Independently simplified sides of an inland border can leave a gap
	// up to twice the graph tolerance (Belu, Timor). Close it for relief and
	// coast seeds only. Offshore owners still use the original land seeds,
	// and the region index, including unpickable water, stays untouched.
	const maxGap = Math.ceil((2 * graph().tolerance * W) / job.view[2]);
	function closeGap(i: number, stride: number, remaining: number): void {
		const limit = Math.min(remaining, maxGap + 1);
		for (let offset = 1; offset <= limit; offset++) {
			const j = i + offset * stride;
			if (!region[j] && !foreign[j]) continue;
			if (offset === 1 || (region[j] && (region[j] === region[i] || island[j] !== island[i])))
				return;
			for (let k = i + stride; k !== j; k += stride) {
				if (!region[j]) foreignLand[k] = 1;
				else {
					land[k] = 1;
					nonland[k] = 0;
				}
			}
			return;
		}
	}

	const internalSeed = new Uint8Array(N);
	for (let y = 0; y < H; y++) {
		const row = y * W;
		for (let x = 0; x < W; x++) {
			const i = row + x;
			const id = region[i];
			if (!id) continue;
			if (x + 1 < W && !region[i + 1]) closeGap(i, 1, W - 1 - x);
			if (y + 1 < H && !region[i + W]) closeGap(i, W, H - 1 - y);
			if (x > 0 && !region[i - 1]) closeGap(i, -1, x);
			if (y > 0 && !region[i - W]) closeGap(i, -W, y);
			let seed = false;
			if (x > 0 && region[i - 1] > id) seed = true;
			else if (x < W - 1 && region[i + 1] > id) seed = true;
			else if (y > 0 && region[i - W] > id) seed = true;
			else if (y < H - 1 && region[i + W] > id) seed = true;
			if (seed) internalSeed[i] = 1;
		}
	}
	const edtNonland = edt(nonland, W, H);
	// Rasterize the 38 approved province border paths in view space as divider
	// seeds alongside the shared region boundaries.
	const data = graph();
	const [viewL, viewT, viewW, viewH] = job.view;
	const sx = W / viewW;
	const sy = H / viewH;
	for (const line of data.provinces) {
		const n = line.length / 2;
		for (let i = 0; i + 1 < n; i++) {
			const ax = (line[i * 2] - viewL) * sx;
			const ay = (line[i * 2 + 1] - viewT) * sy;
			const bx = (line[(i + 1) * 2] - viewL) * sx;
			const by = (line[(i + 1) * 2 + 1] - viewT) * sy;
			if (
				Math.max(ax, bx) < 0 ||
				Math.min(ax, bx) >= W ||
				Math.max(ay, by) < 0 ||
				Math.min(ay, by) >= H
			) {
				continue;
			}
			const dx = bx - ax;
			const dy = by - ay;
			const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
			for (let k = 0; k <= steps; k++) {
				const t = k / steps;
				const x = Math.round(ax + dx * t - 0.5);
				const y = Math.round(ay + dy * t - 0.5);
				if (x < 0 || y < 0 || x >= W || y >= H) continue;
				const index = y * W + x;
				if (region[index]) internalSeed[index] = 1;
			}
		}
	}
	const edtInternal = edt(internalSeed, W, H);

	const coastFeature = new Uint8Array(N);
	const coastLabel = new Uint8Array(N);
	for (let y = 0; y < H; y++) {
		const row = y * W;
		for (let x = 0; x < W; x++) {
			const i = row + x;
			if (land[i]) {
				let frontier = false;
				let ocean = false;
				if (x > 0) {
					if (foreignLand[i - 1]) frontier = true;
					else if (nonland[i - 1]) ocean = true;
				}
				if (x < W - 1) {
					if (foreignLand[i + 1]) frontier = true;
					else if (nonland[i + 1]) ocean = true;
				}
				if (y > 0) {
					if (foreignLand[i - W]) frontier = true;
					else if (nonland[i - W]) ocean = true;
				}
				if (y < H - 1) {
					if (foreignLand[i + W]) frontier = true;
					else if (nonland[i + W]) ocean = true;
				}
				if (frontier) {
					coastFeature[i] = 1;
					coastLabel[i] = 2;
				} else if (ocean) {
					coastFeature[i] = 1;
					coastLabel[i] = 1;
				}
			} else if (foreignLand[i]) {
				let ocean = false;
				if (x > 0 && nonland[i - 1] && !foreignLand[i - 1]) ocean = true;
				else if (x < W - 1 && nonland[i + 1] && !foreignLand[i + 1]) ocean = true;
				else if (y > 0 && nonland[i - W] && !foreignLand[i - W]) ocean = true;
				else if (y < H - 1 && nonland[i + W] && !foreignLand[i + W]) ocean = true;
				if (ocean) {
					coastFeature[i] = 1;
					coastLabel[i] = 2;
				}
			}
		}
	}
	const edtCoast = edt(coastFeature, W, H);

	const ids = new Uint8Array(N * 3);
	const dist = new Uint8Array(N * 3);
	for (let i = 0; i < N; i++) {
		const r = region[i];
		let outIsland = island[i];
		const k = i * 3;
		if (r === 0) {
			if (edtLand.seed[i] >= 0) {
				const dLand = Math.sqrt(edtLand.dist[i]);
				if ((dLand - 0.5) / density < OFFSHORE_OWNERSHIP_RADIUS) {
					outIsland = island[edtLand.seed[i]];
				} else {
					outIsland = 0;
				}
			} else {
				outIsland = 0;
			}
		} else {
			outIsland = island[i];
		}
		const key = 576 * outIsland + r;
		ids[k] = key & 255;
		ids[k + 1] = (key >> 8) & 255;
		ids[k + 2] = (key >> 16) & 255;

		let signedPx: number;
		if (land[i]) {
			signedPx = -(Math.sqrt(edtNonland.dist[i]) - 0.5);
			if (signedPx > -0.5) signedPx = -0.5;
		} else {
			signedPx = Math.sqrt(edtLand.dist[i]) - 0.5;
			if (signedPx < 0.5) signedPx = 0.5;
		}
		dist[k] = Math.max(0, Math.min(255, Math.round(64 + (8 * signedPx) / density)));

		let g = 255;
		if (land[i] && edtInternal.seed[i] >= 0) {
			g = Math.min(255, Math.round((18 * Math.sqrt(edtInternal.dist[i])) / density));
		}
		dist[k + 1] = g;

		let b = 0;
		if (edtCoast.seed[i] >= 0) {
			const seed = edtCoast.seed[i];
			if (coastLabel[seed] === 1) {
				const d = Math.sqrt(edtCoast.dist[i]);
				if (d / density <= SHORE_ELIGIBLE_RADIUS) b = 255;
			}
		}
		dist[k + 2] = b;
	}
	return { ids, dist };
}

const ctx = self as unknown as WorkerScope;
let latest = 0;
let controller: AbortController | null = null;
let prefetchEnabled = true;
let prefetchController: AbortController | null = null;
let prefetchGeneration = 0;

function postDetailUnavailable(job: MaskFieldJob, reason: string, retryable: boolean): void {
	ctx.postMessage({
		type: 'detailUnavailable',
		protocol: ZOOM_WORKER_PROTOCOL,
		current: job.current,
		view: job.view,
		reason,
		retryable,
	});
}

function requestDetail(job: MaskFieldJob, signal: AbortSignal): void {
	fetchTerrariumDetail({ view: job.view, w: job.w, h: job.h, revision: job.current }, signal)
		.then((detail) => {
			if (signal.aborted || job.current !== latest) return;
			if (!detail) {
				postDetailUnavailable(job, 'tile zoom below z8 or over the 66-tile budget', false);
				return;
			}
			const heightmap = encodeRelief(detail.heights, detail.w, detail.h);
			const result: TerrainDetailResult = {
				current: job.current,
				view: job.view,
				w: detail.w,
				h: detail.h,
				step: detail.step,
				z: detail.z,
				heightmap,
			};
			ctx.postMessage({ type: 'detail', protocol: ZOOM_WORKER_PROTOCOL, ...result }, [
				heightmap.buffer,
			]);
		})
		.catch((error) => {
			if (signal.aborted || job.current !== latest) return;
			postDetailUnavailable(
				job,
				error instanceof Error ? error.message : String(error),
				isRetryableTerrainError(error),
			);
		});
}

function cancelPrefetch(): void {
	prefetchGeneration++;
	prefetchController?.abort();
	prefetchController = null;
}

function startPrefetch(current: number, tiles: PrefetchTile[]): void {
	cancelPrefetch();
	if (!prefetchEnabled || !isTileStoreEnabled()) return;
	const seen = new Set<string>();
	const queue: PrefetchTile[] = [];
	for (const tile of tiles) {
		if (!tile || typeof tile !== 'object') continue;
		const z = Math.floor(Number(tile.z));
		const x = Math.floor(Number(tile.x));
		const y = Math.floor(Number(tile.y));
		if (!Number.isFinite(z) || !Number.isFinite(x) || !Number.isFinite(y)) continue;
		if (z < 0 || z > 30 || x < 0 || y < 0) continue;
		const maxCoord = 2 ** z - 1;
		if (x > maxCoord || y > maxCoord) continue;
		const key = `${z}/${x}/${y}`;
		if (seen.has(key)) continue;
		seen.add(key);
		queue.push({ z, x, y });
	}
	if (!queue.length) return;
	const generation = prefetchGeneration;
	const abort = new AbortController();
	prefetchController = abort;
	const signal = abort.signal;
	let cursor = 0;
	let cached = 0;
	let failed = 0;
	let bytes = 0;
	async function run(): Promise<void> {
		while (!signal.aborted && generation === prefetchGeneration) {
			const index = cursor++;
			if (index >= queue.length) return;
			const tile = queue[index];
			try {
				const record = await fetchTerrariumTileRecord(tile.z, tile.x, tile.y, signal, current);
				if (signal.aborted || generation !== prefetchGeneration) return;
				cached++;
				bytes += record.bytes;
			} catch (error) {
				if (
					signal.aborted ||
					generation !== prefetchGeneration ||
					(error as { name?: string } | null)?.name === 'AbortError'
				) {
					return;
				}
				failed++;
			}
		}
	}
	const workers = Array.from({ length: Math.min(2, queue.length) }, () => run());
	void Promise.all(workers).then(
		() => {
			if (signal.aborted || generation !== prefetchGeneration) return;
			if (prefetchController === abort) prefetchController = null;
			ctx.postMessage({
				type: 'prefetchDone',
				protocol: ZOOM_WORKER_PROTOCOL,
				current,
				cached,
				failed,
				bytes,
			});
		},
		() => undefined,
	);
}

ctx.onmessage = ({ data }) => {
	if (data.protocol !== ZOOM_WORKER_PROTOCOL) {
		ctx.postMessage({
			type: 'error',
			protocol: ZOOM_WORKER_PROTOCOL,
			current: data.current,
			message: 'Zoom worker protocol mismatch',
		});
		return;
	}
	if (data.type === 'cacheConfig') {
		configureTileStore({
			enabled: typeof data.enabled === 'boolean' ? data.enabled : undefined,
			budgetBytes: typeof data.budgetBytes === 'number' ? data.budgetBytes : undefined,
		});
		if (typeof data.prefetchEnabled === 'boolean') prefetchEnabled = data.prefetchEnabled;
		if (data.enabled === false || data.prefetchEnabled === false || !isTileStoreEnabled()) {
			cancelPrefetch();
		}
		return;
	}
	if (data.type === 'cacheStats') {
		const current = data.current;
		const prefetchAtRequest = prefetchEnabled;
		void tileStoreStats().then(
			(stats) => {
				ctx.postMessage({
					type: 'cacheStats',
					protocol: ZOOM_WORKER_PROTOCOL,
					current,
					stats: { ...stats, prefetchEnabled: prefetchAtRequest },
				});
			},
			() => {
				ctx.postMessage({
					type: 'cacheStats',
					protocol: ZOOM_WORKER_PROTOCOL,
					current,
					stats: {
						enabled: isTileStoreEnabled(),
						backend: 'memory',
						entries: 0,
						bytes: 0,
						budgetBytes: 0,
						prefetchEnabled: prefetchAtRequest,
					},
				});
			},
		);
		return;
	}
	if (data.type === 'prefetchTiles') {
		if (!data.tiles.length) cancelPrefetch();
		else startPrefetch(data.current, data.tiles);
		return;
	}
	if (data.type === 'cancel') {
		cancelPrefetch();
		latest = data.current;
		controller?.abort();
		return;
	}
	if (data.type !== 'masks' && data.type !== 'detail') return;
	cancelPrefetch();
	latest = data.current;
	controller?.abort();
	const abort = new AbortController();
	controller = abort;
	if (data.type === 'detail') {
		requestDetail(data, abort.signal);
		return;
	}
	try {
		const masks = rasterize(data.view, data.w, data.h);
		const { ids, dist } = computeField(data, masks);
		ctx.postMessage(
			{
				type: 'masks',
				protocol: ZOOM_WORKER_PROTOCOL,
				current: data.current,
				view: data.view,
				w: data.w,
				h: data.h,
				z: data.z,
				density: data.density,
				ids,
				dist,
			},
			[ids.buffer, dist.buffer],
		);
	} catch (error) {
		ctx.postMessage({
			type: 'error',
			protocol: ZOOM_WORKER_PROTOCOL,
			current: data.current,
			message: error instanceof Error ? error.message : String(error),
		});
		return;
	}
	if (!data.deferDetail) requestDetail(data, abort.signal);
};
