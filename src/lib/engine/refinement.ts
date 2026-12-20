import type { Rect } from './camera';
import type { MaskGraph } from './mask-graph';
import { buildMaskGraphFromRegions } from './mask-graph';

export interface MaskJob {
	current: number;
	w: number;
	h: number;
	view: Rect;
	density: number;
	z: number;
}

export interface MaskResult extends MaskJob {
	ids: Uint8Array;
	dist: Uint8Array;
}

export interface DetailResult {
	current: number;
	w: number;
	h: number;
	view: Rect;
	step: number;
	z: number;
	heightmap: Uint8Array;
}

export type MaskWorkerRequest = { type: 'graph'; graph: MaskGraph } | ({ type: 'masks' } & MaskJob);

export type MaskWorkerResponse =
	| ({ type: 'masks' } & MaskResult)
	| ({ type: 'detail' } & DetailResult)
	| { type: 'error'; current?: number; message: string };

export interface RefinementHandlers {
	onMasks?: (result: MaskResult) => void;
	onDetail?: (result: DetailResult) => void;
	onError?: (error: Error) => void;
}

/**
 * Clean boundary for the prototype's local mask + DEM refinement pipeline.
 *
 * The approved big-2026 two-pass renderer is a static single-scale national
 * shader pair: it has no uniforms or texture branches for worker masks, a
 * local DEM layer, u_definition or atlas switching. Wiring this pipeline into
 * the visible frame would require replacing those shaders, so it is shipped
 * as an opt-in module with the same message contract and transferable buffers.
 */
export class RefinementPipeline {
	private worker: Worker;
	private current = 0;
	private disposed = false;

	constructor(handlers: RefinementHandlers = {}, graph: MaskGraph = buildMaskGraphFromRegions()) {
		this.worker = new Worker(new URL('./masks.worker.ts', import.meta.url), {
			type: 'module',
			name: 'explonusa-refinement',
		});
		this.worker.onmessage = (event: MessageEvent<MaskWorkerResponse>) => {
			const message = event.data;
			if (message.type === 'masks') {
				handlers.onMasks?.(message);
			} else if (message.type === 'detail') {
				handlers.onDetail?.(message);
			} else {
				handlers.onError?.(new Error(message.message));
			}
		};
		this.worker.onerror = (event) => {
			handlers.onError?.(new Error(event.message || 'Refinement worker failed'));
		};
		this.worker.postMessage({ type: 'graph', graph } satisfies MaskWorkerRequest);
	}

	get latestId(): number {
		return this.current;
	}

	requestMasks(job: Omit<MaskJob, 'current'>): number {
		if (this.disposed) throw new Error('Refinement pipeline has been disposed.');
		const current = ++this.current;
		this.worker.postMessage({ type: 'masks', current, ...job } satisfies MaskWorkerRequest);
		return current;
	}

	refineView(view: Rect, width: number, height: number, density: number, z: number): number {
		return this.requestMasks({ view, w: width, h: height, density, z });
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.worker.terminate();
	}
}
