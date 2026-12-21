import type { Rect } from './camera';

/**
 * Wire protocol version for the lazy zoom worker. Bump this whenever a request
 * or reply shape changes; RefinementPipeline rejects replies that do not carry
 * the current number so a stale worker cannot feed mismatched masks or terrain
 * into the renderer.
 *
 * Protocol 4 lets a wheel mask defer tile work until the engine requests detail.
 * Protocol 3 adds a lowest-priority `prefetchTiles` request (parent-pyramid and
 * idle neighbor-ring tile warming), `cacheConfig`/`cacheStats` cache controls,
 * `prefetchDone` diagnostics and `cacheStats` replies. Prefetch/cache control
 * messages never change the active masks/detail job id or abort its controller.
 */
export const ZOOM_WORKER_PROTOCOL = 4;

export interface MaskFieldJob {
	current: number;
	/** Padded field rect in BIG CPU top-left coordinates [L,T,w,h]. */
	view: Rect;
	/** Field texture dimensions in texels. */
	w: number;
	h: number;
	/** Camera zoom at which this field was requested (field.z). */
	z: number;
	/** Pixels per world unit divided by camera z: fieldWpx / (fieldWorldW * z). */
	density: number;
}

export interface MaskFieldResult extends MaskFieldJob {
	/** RGB8 index rows, row 0 north: key = R + 256G + 65536B. */
	ids: Uint8Array;
	/** RGB8 shore rows, row 0 north: R signed shore, G inland border, B eligible. */
	dist: Uint8Array;
}

export interface TerrainDetailResult {
	current: number;
	/** Terrain rect in BIG CPU top-left coordinates (the requested field rect). */
	view: Rect;
	w: number;
	h: number;
	step: number;
	z: number;
	/** RGB8 encoded relief rows, row 0 north. */
	heightmap: Uint8Array;
}

export interface PrefetchTile {
	z: number;
	x: number;
	y: number;
}

export interface TileCacheStats {
	enabled: boolean;
	backend: 'indexeddb' | 'memory' | 'idle';
	entries: number;
	bytes: number;
	budgetBytes: number;
	prefetchEnabled: boolean;
}

export interface WorkerCacheConfigMessage {
	type: 'cacheConfig';
	protocol: number;
	current: number;
	enabled?: boolean;
	prefetchEnabled?: boolean;
	budgetBytes?: number;
}

export type MaskWorkerRequest =
	| ({ type: 'masks'; protocol: number; deferDetail?: boolean } & MaskFieldJob)
	| ({ type: 'detail'; protocol: number } & MaskFieldJob)
	| { type: 'cancel'; protocol: number; current: number }
	| { type: 'prefetchTiles'; protocol: number; current: number; tiles: PrefetchTile[] }
	| WorkerCacheConfigMessage
	| { type: 'cacheStats'; protocol: number; current: number };

export type MaskWorkerResponse =
	| ({ type: 'masks'; protocol: number } & MaskFieldResult)
	| ({ type: 'detail'; protocol: number } & TerrainDetailResult)
	| {
			type: 'detailUnavailable';
			protocol: number;
			current: number;
			view: Rect;
			reason: string;
			retryable: boolean;
	  }
	| { type: 'error'; protocol: number; current?: number; message: string }
	| {
			type: 'prefetchDone';
			protocol: number;
			current: number;
			cached: number;
			failed: number;
			bytes: number;
	  }
	| { type: 'cacheStats'; protocol: number; current: number; stats: TileCacheStats };

export type MaskWorkerRequestMessage = Extract<MaskWorkerRequest, { type: 'masks' }>;
export type DetailWorkerRequestMessage = Extract<MaskWorkerRequest, { type: 'detail' }>;
export type MaskWorkerJobMessage = MaskWorkerRequestMessage | DetailWorkerRequestMessage;
