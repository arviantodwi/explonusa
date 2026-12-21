import zoomWorkerUrl from './masks.worker.ts?worker&url';
import type { Rect } from './camera';
import { clampTileStoreBudgetBytes, DEFAULT_TILE_STORE_BUDGET_BYTES } from './tile-store';
import {
	ZOOM_WORKER_PROTOCOL,
	type DetailWorkerRequestMessage,
	type MaskFieldJob,
	type PrefetchTile,
	type TileCacheStats,
	type WorkerCacheConfigMessage,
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
	PrefetchTile,
	TerrainDetailResult,
	TileCacheStats,
} from './zoom-protocol';

export interface WorkerCacheConfig {
	enabled?: boolean;
	prefetchEnabled?: boolean;
	budgetBytes?: number;
}

export interface RefinementHandlers {
	onMasks?: (result: MaskFieldResult) => void;
	onDetail?: (result: TerrainDetailResult) => void;
	onDetailUnavailable?: (current: number, view: Rect, reason: string, retryable: boolean) => void;
	onPrefetchDone?: (result: {
		current: number;
		cached: number;
		failed: number;
		bytes: number;
	}) => void;
	/** A reply was rejected as stale; `restarts` is the number of fresh worker spawns so far. */
	onStale?: (rejected: number, restarts: number) => void;
	onError?: (error: Error, current?: number) => void;
}

interface PendingStats {
	resolve: (stats: TileCacheStats) => void;
	reject: (error: Error) => void;
	timer: ReturnType<typeof setTimeout>;
}

const MAX_WORKER_RESTARTS = 1;
const CACHE_STATS_TIMEOUT_MS = 3000;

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
	private controlCurrent = 0;
	private disposed = false;
	private restarts = 0;
	private rejected = 0;
	private latestJob: MaskWorkerJobMessage | null = null;
	private cacheConfig = {
		enabled: true,
		prefetchEnabled: true,
		budgetBytes: DEFAULT_TILE_STORE_BUDGET_BYTES,
	};
	private pendingStats = new Map<number, PendingStats>();

	constructor(private handlers: RefinementHandlers = {}) {
		this.worker = this.spawn(0);
	}

	private postConfig(worker: Worker): void {
		const message: WorkerCacheConfigMessage = {
			type: 'cacheConfig',
			protocol: ZOOM_WORKER_PROTOCOL,
			current: ++this.controlCurrent,
			enabled: this.cacheConfig.enabled,
			prefetchEnabled: this.cacheConfig.prefetchEnabled,
			budgetBytes: this.cacheConfig.budgetBytes,
		};
		worker.postMessage(message satisfies MaskWorkerRequest);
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
			} else if (message.type === 'prefetchDone') {
				this.handlers.onPrefetchDone?.({
					current: message.current,
					cached: message.cached,
					failed: message.failed,
					bytes: message.bytes,
				});
			} else if (message.type === 'cacheStats') {
				const pending = this.pendingStats.get(message.current);
				if (!pending) return;
				this.pendingStats.delete(message.current);
				clearTimeout(pending.timer);
				pending.resolve(message.stats);
			} else if (message.type === 'error') {
				this.handlers.onError?.(new Error(message.message), message.current);
			}
		};
		worker.onerror = (event) => {
			if (this.disposed || this.worker !== worker) return;
			this.handlers.onError?.(new Error(event.message || 'Zoom worker failed'));
		};
		this.postConfig(worker);
		return worker;
	}

	private rejectPendingStats(message: string): void {
		const pending = Array.from(this.pendingStats.values());
		this.pendingStats.clear();
		for (const entry of pending) {
			clearTimeout(entry.timer);
			entry.reject(new Error(message));
		}
	}

	private handleProtocolMismatch(): void {
		this.rejected++;
		this.rejectPendingStats('Zoom worker protocol mismatch');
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

	requestMasks(job: Omit<MaskFieldJob, 'current'>, deferDetail = false): number {
		if (this.disposed) throw new Error('Refinement pipeline has been disposed.');
		if (!this.worker) throw new Error('Zoom worker is unavailable.');
		const current = ++this.current;
		const request: MaskWorkerRequestMessage = {
			type: 'masks',
			protocol: ZOOM_WORKER_PROTOCOL,
			current,
			deferDetail,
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

	/** Merge and publish cache settings to the current worker (and future workers). */
	configureCache(config: WorkerCacheConfig): void {
		if (typeof config.enabled === 'boolean') this.cacheConfig.enabled = config.enabled;
		if (typeof config.prefetchEnabled === 'boolean') {
			this.cacheConfig.prefetchEnabled = config.prefetchEnabled;
		}
		if (config.budgetBytes !== undefined) {
			this.cacheConfig.budgetBytes = clampTileStoreBudgetBytes(config.budgetBytes);
		}
		if (this.disposed || !this.worker) return;
		try {
			this.postConfig(this.worker);
		} catch {
			// The worker may have been terminated between checks; diagnostics only.
		}
	}

	/** Queue best-effort tile warming; an empty list cancels the worker's queue. */
	prefetchTiles(tiles: PrefetchTile[]): void {
		if (this.disposed || !this.worker) return;
		const request: Extract<MaskWorkerRequest, { type: 'prefetchTiles' }> = {
			type: 'prefetchTiles',
			protocol: ZOOM_WORKER_PROTOCOL,
			current: ++this.controlCurrent,
			tiles: tiles.map((tile) => ({ z: tile.z, x: tile.x, y: tile.y })),
		};
		try {
			this.worker.postMessage(request satisfies MaskWorkerRequest);
		} catch {
			// Prefetch is best-effort and must never affect the fetch path.
		}
	}

	cancelPrefetch(): void {
		this.prefetchTiles([]);
	}

	requestCacheStats(): Promise<TileCacheStats> {
		if (this.disposed) {
			return Promise.reject(new Error('Refinement pipeline has been disposed.'));
		}
		const worker = this.worker;
		if (!worker) return Promise.reject(new Error('Zoom worker is unavailable.'));
		const current = ++this.controlCurrent;
		return new Promise<TileCacheStats>((resolve, reject) => {
			const timer = setTimeout(() => {
				const pending = this.pendingStats.get(current);
				if (!pending) return;
				this.pendingStats.delete(current);
				pending.reject(new Error('Tile cache stats request timed out'));
			}, CACHE_STATS_TIMEOUT_MS);
			this.pendingStats.set(current, { resolve, reject, timer });
			try {
				const request: Extract<MaskWorkerRequest, { type: 'cacheStats' }> = {
					type: 'cacheStats',
					protocol: ZOOM_WORKER_PROTOCOL,
					current,
				};
				worker.postMessage(request satisfies MaskWorkerRequest);
			} catch (error) {
				clearTimeout(timer);
				this.pendingStats.delete(current);
				reject(error instanceof Error ? error : new Error(String(error)));
			}
		});
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.rejectPendingStats('Refinement pipeline has been disposed.');
		this.worker?.terminate();
		this.worker = null;
		this.latestJob = null;
	}
}
