import type { MaskGraph } from './mask-graph';
import type { MaskWorkerRequest, MaskWorkerResponse } from './refinement';
import { encodeRelief } from './relief';
import { fetchTerrariumDetail } from './tiles';
import type { Rect } from './camera';

interface WorkerScope {
	onmessage: ((event: MessageEvent<MaskWorkerRequest>) => void) | null;
	postMessage(message: MaskWorkerResponse, transfer?: Transferable[]): void;
}

const ctx = self as unknown as WorkerScope;

function masks(
	graph: MaskGraph,
	w: number,
	h: number,
	view: Rect,
	density: number,
): { ids: Uint8Array; dist: Uint8Array } {
	const { pts, parts, coast, divide } = graph;
	const sx = w / view[2];
	const sy = h / view[3];
	const n = w * h;
	const region = new Uint16Array(n);
	const group = new Uint16Array(n);
	const xx = new Float32Array(pts.length);
	const yy = new Float32Array(pts.length);
	for (let i = 0; i < pts.length; i++) {
		xx[i] = (pts[i][0] - view[0]) * sx;
		yy[i] = (pts[i][1] - view[1]) * sy;
	}
	const fill = (poly: number[], id: number, island: number) => {
		let lo = h;
		let hi = 0;
		for (const index of poly) {
			const y = yy[index];
			lo = Math.min(lo, Math.round(y));
			hi = Math.max(hi, Math.round(y));
		}
		const crossings: number[] = [];
		for (let row = Math.max(0, lo); row < Math.min(hi, h); row++) {
			const v = row + 0.5;
			crossings.length = 0;
			for (let j = 0, k = poly.length - 1; j < poly.length; k = j++) {
				const a = poly[k];
				const b = poly[j];
				if (yy[a] > v !== yy[b] > v) {
					crossings.push(xx[a] + ((xx[b] - xx[a]) * (v - yy[a])) / (yy[b] - yy[a]));
				}
			}
			crossings.sort((a, b) => a - b);
			for (let j = 0; j + 1 < crossings.length; j += 2) {
				const l = Math.max(0, Math.round(crossings[j]));
				const r = Math.min(w, Math.round(crossings[j + 1]));
				if (l < r) {
					region.fill(id, row * w + l, row * w + r);
					group.fill(island, row * w + l, row * w + r);
				}
			}
		}
	};
	for (const [id, island, b, p, holes] of parts) {
		if (b[0] > view[0] + view[2] || b[2] < view[0] || b[1] > view[1] + view[3] || b[3] < view[1]) {
			continue;
		}
		fill(p, id, island);
		for (const hole of holes) fill(hole, 0, 0);
	}
	// Preserve a sample for tiny islands that fit entirely between texel centres.
	for (const [id, island, b] of parts) {
		if ((b[2] - b[0]) * sx > 2 || (b[3] - b[1]) * sy > 2) continue;
		const x = Math.floor(((b[0] + b[2]) * 0.5 - view[0]) * sx);
		const y = Math.floor(((b[1] + b[3]) * 0.5 - view[1]) * sy);
		if (x < 0 || y < 0 || x >= w || y >= h || region[y * w + x]) continue;
		region[y * w + x] = id;
		group[y * w + x] = island;
	}
	const rim = new Float32Array(n).fill(1e7);
	const edge = new Float32Array(n).fill(1e7);
	const international = new Uint8Array(n);
	const line = (ends: number[], map: Float32Array, range: number, ocean: boolean) => {
		const a = ends[0];
		const b = ends[1];
		const x = xx[a] - 0.5;
		const y = yy[a] - 0.5;
		const u = xx[b] - 0.5;
		const v = yy[b] - 0.5;
		if (
			Math.min(x, u) > w + range ||
			Math.min(y, v) > h + range ||
			Math.max(x, u) < -range ||
			Math.max(y, v) < -range
		) {
			return;
		}
		const dx = u - x;
		const dy = v - y;
		const inv = 1 / (dx * dx + dy * dy || 1);
		const y0 = Math.max(0, Math.floor(Math.min(y, v) - range));
		const y1 = Math.min(h - 1, Math.ceil(Math.max(y, v) + range));
		const left = Math.max(0, Math.floor(Math.min(x, u) - range));
		const right = Math.min(w - 1, Math.ceil(Math.max(x, u) + range));
		const skew = dy === 0 ? 0 : dx / dy;
		const extent = range * (1 + Math.abs(skew)) + 1;
		for (let j = y0; j <= y1; j++) {
			const py = j - y;
			const m = x + py * skew;
			const lo = dy === 0 ? left : Math.max(left, Math.floor(m - extent));
			const hi = dy === 0 ? right : Math.min(right, Math.ceil(m + extent));
			for (let i = lo; i <= hi; i++) {
				const k = j * w + i;
				const px = i - x;
				const t = Math.min(1, Math.max(0, (px * dx + py * dy) * inv));
				const distance = (px - t * dx) ** 2 + (py - t * dy) ** 2;
				if (distance < map[k]) {
					map[k] = distance;
					if (ocean) {
						if (region[k] === 0) group[k] = ends[2] ?? 0;
						international[k] = ends[3] ?? 0;
					}
				}
			}
		}
	};
	for (const item of coast) line(item, rim, Math.ceil(23 * density), true);
	for (const item of divide) line(item, edge, Math.ceil(14 * density), false);
	const ids = new Uint8Array(n * 3);
	const dist = new Uint8Array(n * 3);
	for (let i = 0; i < n; i++) {
		const k = i * 3;
		const r = region[i];
		const j = group[i];
		const sd = Math.sqrt(rim[i]) / density;
		const island = sd < 22 || r ? j : 0;
		ids[k] = r & 255;
		ids[k + 1] = island & 255;
		ids[k + 2] = ((r >> 8) + 4 * (island >> 8)) * 16;
		dist[k] = Math.min(255, Math.max(0, Math.round(64 + sd * (r ? -8 : 8))));
		dist[k + 1] = Math.min(255, Math.round((Math.sqrt(edge[i]) * 18) / density));
		dist[k + 2] = international[i] ? 0 : 255;
	}
	return { ids, dist };
}

let graph: MaskGraph | null = null;
let latest = 0;
let controller: AbortController | null = null;

ctx.onmessage = ({ data }) => {
	if (data.type === 'graph') {
		graph = data.graph;
		return;
	}
	if (data.type !== 'masks') return;
	if (!graph) {
		ctx.postMessage({
			type: 'error',
			current: data.current,
			message: 'Mask graph has not been sent.',
		});
		return;
	}
	latest = data.current;
	if (controller) controller.abort();
	controller = new AbortController();
	const signal = controller.signal;
	const { ids, dist } = masks(graph, data.w, data.h, data.view, data.density);
	ctx.postMessage(
		{
			type: 'masks',
			current: data.current,
			w: data.w,
			h: data.h,
			view: data.view,
			z: data.z,
			density: data.density,
			ids,
			dist,
		},
		[ids.buffer, dist.buffer],
	);
	fetchTerrariumDetail({ view: data.view, w: data.w, h: data.h }, signal)
		.then((detail) => {
			if (!detail || signal.aborted || data.current !== latest) return;
			const heightmap = encodeRelief(detail.heights, detail.w, detail.h);
			ctx.postMessage(
				{
					type: 'detail',
					current: data.current,
					w: detail.w,
					h: detail.h,
					view: data.view,
					step: detail.step,
					z: data.z,
					heightmap,
				},
				[heightmap.buffer],
			);
		})
		.catch(() => undefined);
};
