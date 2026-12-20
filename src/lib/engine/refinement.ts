import zoomWorkerUrl from './masks.worker.ts?worker&url';
import type { Rect } from './camera';
import {
	ZOOM_WORKER_PROTOCOL,
	type DetailWorkerRequestMessage,
	type MaskFieldJob,
} from './zoom-protocol';
import type {
	MaskFieldResult,
	MaskWorkerJobMessage,
	MaskWorkerRequest,
	MaskWorkerRequestMessage,
	MaskWorkerResponse,
	TerrainDetailResult,
} from './zoom-protocol';

export type {
	DetailWorkerRequestMessage,
	MaskFieldJob,
	MaskFieldResult,
	MaskWorkerJobMessage,
	MaskWorkerRequest,
	MaskWorkerRequestMessage,
	MaskWorkerResponse,
	TerrainDetailResult,
} from './zoom-protocol';

export interface RefinementHandlers {
	onMasks?: (result: MaskFieldResult) => void;
	onDetail?: (result: TerrainDetailResult) => void;
	onDetailUnavailable?: (current: number, view: Rect, reason: string, retryable: boolean) => void;
	/** A reply was rejected as stale; `restarts` is the number of fresh worker spawns so far. */
	onStale?: (rejected: number, restarts: number) => void;
	onError?: (error: Error) => void;
}

const MAX_WORKER_RESTARTS = 1;

function workerUrl(restart: number): string {
	if (restart <= 0) return zoomWorkerUrl;
	const separator = zoomWorkerUrl.includes('?') ? '&' : '?';
	return `${zoomWorkerUrl}${separator}worker_retry=${restart}`;
}

/**
 * Live view-space mask and local DEM pipeline. The worker is created lazily by
 * the engine only when zoom crosses 1.12x; no tile or mask work happens at Fit.
 *
 * The Vite `?worker&url` import emits a hashed asset in production and lets dev
 * HMR track the worker entry and its module graph. Every request and reply is
 * stamped with ZOOM_WORKER_PROTOCOL; a worker that answers without the current
 * protocol is treated as stale, terminated, and replaced once from a fresh URL
 * (cache-busted with `worker_retry`) before replaying the latest mask job.
 */
export class RefinementPipeline {
	private worker: Worker | null = null;
	private current = 0;
	private disposed = false;
	private restarts = 0;
	private rejected = 0;
	private latestJob: MaskWorkerJobMessage | null = null;

	constructor(private handlers: RefinementHandlers = {}) {
		this.worker = this.spawn(0);
	}

	private spawn(restart: number): Worker {
		const worker = new Worker(workerUrl(restart), {
			type: 'module',
			name: 'explonusa-zoom',
		});
		this.worker = worker;
		worker.onmessage = (event: MessageEvent<MaskWorkerResponse>) => {
			if (this.disposed || this.worker !== worker) return;
			const message = event.data as MaskWorkerResponse | null | undefined;
			if (!message || typeof message !== 'object' || message.protocol !== ZOOM_WORKER_PROTOCOL) {
				this.handleProtocolMismatch();
				return;
			}
			if (message.type === 'masks') {
				this.handlers.onMasks?.(message);
			} else if (message.type === 'detail') {
				this.handlers.onDetail?.(message);
			} else if (message.type === 'detailUnavailable') {
				this.handlers.onDetailUnavailable?.(
					message.current,
					message.view,
					message.reason,
					message.retryable,
				);
			} else if (message.type === 'error') {
				this.handlers.onError?.(new Error(message.message));
			}
		};
		worker.onerror = (event) => {
			if (this.disposed || this.worker !== worker) return;
			this.handlers.onError?.(new Error(event.message || 'Zoom worker failed'));
		};
		return worker;
	}

	private handleProtocolMismatch(): void {
		this.rejected++;
		const stale = this.worker;
		this.worker = null;
		stale?.terminate();
		if (this.restarts < MAX_WORKER_RESTARTS) {
			this.restarts++;
			let fresh: Worker;
			try {
				fresh = this.spawn(this.restarts);
			} catch (error) {
				this.handlers.onStale?.(this.rejected, this.restarts);
				this.handlers.onError?.(error instanceof Error ? error : new Error(String(error)));
				return;
			}
			this.worker = fresh;
			this.handlers.onStale?.(this.rejected, this.restarts);
			if (this.latestJob) fresh.postMessage(this.latestJob);
			return;
		}
		this.handlers.onStale?.(this.rejected, this.restarts);
		this.handlers.onError?.(new Error('Zoom worker protocol mismatch after restart'));
	}

	get latestId(): number {
		return this.current;
	}

	requestMasks(job: Omit<MaskFieldJob, 'current'>): number {
		if (this.disposed) throw new Error('Refinement pipeline has been disposed.');
		if (!this.worker) throw new Error('Zoom worker is unavailable.');
		const current = ++this.current;
		const request: MaskWorkerRequestMessage = {
			type: 'masks',
			protocol: ZOOM_WORKER_PROTOCOL,
			current,
			...job,
		};
		this.latestJob = request;
		this.worker.postMessage(request satisfies MaskWorkerRequest);
		return current;
	}

	/** Request only the elevation detail crop for an already accepted field revision. */
	requestDetail(job: MaskFieldJob): void {
		if (this.disposed) throw new Error('Refinement pipeline has been disposed.');
		if (!this.worker) throw new Error('Zoom worker is unavailable.');
		const request: DetailWorkerRequestMessage = {
			type: 'detail',
			protocol: ZOOM_WORKER_PROTOCOL,
			...job,
		};
		this.latestJob = request;
		this.worker.postMessage(request satisfies MaskWorkerRequest);
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.worker?.terminate();
		this.worker = null;
		this.latestJob = null;
	}
}
