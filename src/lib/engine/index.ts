import {
	cameraForBounds,
	cameraForPoint,
	cameraForZoomAt,
	clamp,
	ease,
	HOME_CAMERA,
	homeRect,
	limitCamera,
	MAX_ZOOM,
	sameCamera,
	screenToWorld,
	viewForCamera,
	worldToScreen,
	type Camera,
	type Inset,
	type MapView,
	type Rect,
	type RegionHit,
} from './camera';
import {
	BIG_HOME_CPU,
	cpuRectToGL,
	insetRect,
	intersectRects,
	paddedFieldRect,
	q4ToBigPoint,
	rectContains,
	terrainSamplingRadius,
	viewRectBig,
} from './big-world';
import {
	type MaskFieldJob,
	type MaskFieldResult,
	type PrefetchTile,
	type TerrainDetailResult,
	type TileCacheStats,
	RefinementPipeline,
} from './refinement';
import {
	MAX_BUFFER_EDGE,
	MAX_BUFFER_PIXELS,
	ReliefRenderer,
	type ShoreField,
	type ZoomCoast,
	type ZoomReliefTerrainLayer,
} from './renderer';
import { DEFAULT_TILE_STORE_BUDGET_BYTES, clampTileStoreBudgetBytes } from './tile-store';
import { terrariumNeighborRingTiles, terrariumParentTiles } from './tiles';

export type { Camera, Inset, MapView, Rect, RegionHit } from './camera';
export type { PrefetchTile, TileCacheStats } from './refinement';
export {
	MAX_ZOOM,
	WORLD_HEIGHT,
	WORLD_WIDTH,
	clamp,
	homeRect,
	homeScale,
	screenToWorld,
	viewForCamera,
	worldToScreen,
} from './camera';

export interface FocusOptions {
	inset?: Inset;
	maxZoom?: number;
	ms?: number;
	padding?: number;
}

export interface ZoomOptions {
	clientX?: number;
	clientY?: number;
	ms?: number;
}

export interface MapOptions {
	assetBase?: string;
	initialCamera?: Camera;
	maxZoom?: number;
	pickFallback?: (worldX: number, worldY: number) => RegionHit | null;
	onHover?: (hit: RegionHit | null) => void;
	onSelect?: (hit: RegionHit | null) => void;
	onView?: (view: MapView) => void;
	onReady?: () => void;
	onContextLost?: () => void;
	onError?: (error: Error) => void;
}

export interface MapEngine {
	ready: Promise<void>;
	isReady(): boolean;
	getView(): MapView;
	project(worldX: number, worldY: number): { x: number; y: number };
	pickWorld(worldX: number, worldY: number): RegionHit | null;
	pickClient(clientX: number, clientY: number): RegionHit | null;
	setSelected(hit: RegionHit | null): void;
	setHover(hit: RegionHit | null): void;
	clearHover(): void;
	focusBounds(bbox: Rect, options?: FocusOptions): void;
	focusPoint(worldX: number, worldY: number, zoom: number, options?: FocusOptions): void;
	zoomBy(factor: number, options?: ZoomOptions): void;
	panByViewport(dx: number, dy: number, ms?: number): void;
	flyToCamera(camera: Camera, ms?: number): void;
	flyHome(ms?: number): void;
	reset(ms?: number): void;
	setTileCacheEnabled(enabled: boolean): void;
	setTilePrefetchEnabled(enabled: boolean): void;
	setTileCacheBudgetBytes(bytes: number): void;
	getTileCacheStats(): Promise<TileCacheStats>;
	destroy(): void;
}

interface Flight {
	a: Camera;
	b: Camera;
	at: number;
	ms: number;
}

interface WheelZoom {
	pending: Camera | null;
	settleTimer: number | null;
	hover: TouchPoint | null;
	anchor: TouchPoint;
	lastCommit: number | null;
	outRate: number;
}

interface TouchPoint {
	x: number;
	y: number;
}

interface AnchorState {
	x: number;
	y: number;
	left: number;
	top: number;
	width: number;
	height: number;
	view: MapView;
	cx: number;
	cy: number;
	z: number;
	pinch?: number;
}

interface FieldRecord extends ShoreField {
	source: 'home' | 'worker';
	/** BIG CPU top-left rect. */
	rectCpu: Rect;
}

interface LocalTerrainRecord {
	revision: number;
	rectCpu: Rect;
	rectGl: Rect;
	w: number;
	h: number;
	step: number;
	/** Terrain tile zoom (reported as terrainZ). */
	z: number;
	/** Camera zoom of the accepted field job that produced this terrain. */
	cameraZ: number;
}

interface TerrainChoice {
	kind: 'overview' | 'mid' | 'local';
	revision: number;
	rectCpu: Rect;
	rectGl: Rect;
	step: number;
	definition: number;
	z: number;
}

const DEFAULT_FOCUS_INSET: Inset = { top: 92, right: 96, bottom: 112, left: 72 };
const ZOOM_DEFINITION_START = 1.12;
const ZOOM_DEFINITION_END = 5.6;
const TERRAIN_RETRY_DELAYS_MS = [400, 900, 1800] as const;
const HOME_FIELD_RECORD: FieldRecord = {
	revision: 0,
	source: 'home',
	rectCpu: BIG_HOME_CPU,
	rectGl: cpuRectToGL(BIG_HOME_CPU),
	w: 3840,
	h: 2304,
	z: 1,
};

const REFINE_DELAY_MS = 110;
const COAST_FADE_MS = 180;
const PARTIAL_ZOOM_EPSILON = 1e-4;
const IDLE_PREFETCH_DELAY_MS = 2000;
const FOCUS_PREFETCH_FLUSH_MS = 220;
const PREFETCH_TILE_BUDGET = 66;

function sameZoom(a: number, b: number): boolean {
	return Math.abs(a - b) <= PARTIAL_ZOOM_EPSILON;
}

/** Any positive overlap, including a field retained across zoom levels. */
function partialCoverageAllowed(bigView: Rect, rect: Rect): boolean {
	const overlap = intersectRects(bigView, rect);
	return overlap[2] > 0 && overlap[3] > 0;
}

function coversCoast(field: FieldRecord | null, big: Rect): boolean {
	return !!field && rectContains(insetRect(field.rectCpu, 22 / field.z), big, 0);
}

// Match the valid margin in zoom-coast.ts. Only the choice of index uses
// these weights: the packed value is always read from one whole texture.
function coverageAt(field: FieldRecord | null, x: number, y: number): number {
	if (!field || field.source === 'home') return 0;
	const [l, t, w, h] = field.rectCpu;
	const edge = Math.min(x - l, l + w - x, y - t, t + h - y) * field.z;
	return ease((edge - 7) / 15);
}

function localTerrainValidRect(record: LocalTerrainRecord): Rect {
	return insetRect(record.rectCpu, terrainSamplingRadius(record.step));
}

export function zoomDefinition(z: number): number {
	const t = clamp(
		Math.log(z / ZOOM_DEFINITION_START) / Math.log(ZOOM_DEFINITION_END / ZOOM_DEFINITION_START),
		0,
		1,
	);
	return t * t * (3 - 2 * t);
}

function hitKey(hit: RegionHit | null): string {
	return hit ? `${hit.regionId}:${hit.island}` : '';
}

function sameHit(a: RegionHit | null, b: RegionHit | null): boolean {
	return a?.regionId === b?.regionId && a?.island === b?.island;
}

function rectKey(rect: Rect): string {
	return rect.map((value) => value.toFixed(4)).join(',');
}

export function createMap(canvas: HTMLCanvasElement, options: MapOptions = {}): MapEngine {
	const maxZoom = options.maxZoom ?? MAX_ZOOM;
	const assetBase = options.assetBase ?? '/shaders/textures';
	const motion =
		typeof window !== 'undefined' && typeof window.matchMedia === 'function'
			? window.matchMedia('(prefers-reduced-motion: reduce)')
			: null;
	let reduced = motion?.matches ?? false;

	let renderer: ReliefRenderer | null = null;
	let loadingRenderer: ReliefRenderer | null = null;
	let listenersAttached = false;
	let ready = false;
	let destroyed = false;
	let frame = 0;
	let lastFrame = 0;
	let lastSceneAt = 0;
	let flight: Flight | null = null;
	let wheel: WheelZoom | null = null;
	let selected: RegionHit | null = null;
	let hover: RegionHit | null = null;
	let active: RegionHit | null = null;
	let previousActive: RegionHit | null = null;
	let blend = 1;
	let strength = 1;
	let wake = 0;
	let light = 0;
	let mark = 0;
	let dirtyScene = true;
	let reliefDirty = true;
	let lastEmittedView = '';
	let lastHoverKey = '';
	let pointer: { x: number; y: number } | null = null;
	let resizeObserver: ResizeObserver | null = null;
	let drag = false;
	const touches = new Map<number, TouchPoint>();
	let anchorState: AnchorState | null = null;

	// Zoom detail state
	let pipeline: RefinementPipeline | null = null;
	let pendingRequestId = 0;
	let pendingRequestKey = '';
	let requestEpoch = 0;
	let cameraEpoch = 0;
	let refineTimer: number | null = null;
	let refineDue = false;
	let pendingRequestRect: Rect | null = null;
	let pendingRequestCameraZ = 0;
	let pendingWheelRequest = false;
	let activeMaskId = 0;
	let maskStartedAt = 0;
	let lastMaskMs = REFINE_DELAY_MS;
	let failedMask: { key: string; epoch: number } | null = null;
	let forceRefill = false;
	let prefetch: { id: number; target: Camera } | null = null;
	let currentField: FieldRecord = HOME_FIELD_RECORD;
	let retainedField: FieldRecord | null = null;
	let retiredField: FieldRecord | null = null;
	// A third, tighter prefetch may arrive while both GPU slots still cover
	// unique strips. Keep just its latest CPU reply until it can replace one.
	let deferredUpload: { mask: MaskFieldResult; detail?: () => void } | null = null;
	let coastArrival = 1;
	let coastStartedAt: number | null = null;
	let localTerrain: LocalTerrainRecord | null = null;
	let midRequested = false;
	let midReady = false;
	let midFailed = false;
	let terrainUnavailable = '';
	let terrainStateRevision = 0;
	let terrainState: 'idle' | 'pending' | 'ready' | 'failed' = 'idle';
	let acceptedFieldJob: MaskFieldJob | null = null;
	let terrainRetryTimer: number | null = null;
	let terrainRetryCount = 0;
	let tileCacheEnabled = true;
	let tilePrefetchEnabled = true;
	let tileCacheBudgetBytes = DEFAULT_TILE_STORE_BUDGET_BYTES;
	let prefetchArmed = false;
	let idlePrefetchTimer: number | null = null;
	let idlePrefetchTimerKey: string | null = null;
	let lastIdlePrefetchKey = '';
	let pendingFocusPrefetchTiles: PrefetchTile[] | null = null;
	let pendingFocusFlushTimer: number | null = null;
	let workerError = '';
	let workerRejected = 0;
	let workerRestarts = 0;
	let lastZoomTerrain: { key: string; local: LocalTerrainRecord | null } | null = null;
	let lastZoomReliefSignature = '';
	let lastZoomSceneKey = '';
	let lastMode: 'responsive' | 'zoom' | null = null;
	let lastResponsiveSignature = '';
	let haveZoomContent = false;
	let responsiveContentValid = false;
	let priorState: { at: number; viewGl: Rect; retainedGl?: Rect } | null = null;
	let lastZoomViewGl: Rect = cpuRectToGL(BIG_HOME_CPU);
	let fieldAcceptedCount = 0;
	let fieldRequestCount = 0;
	let staleMaskReplies = 0;
	let detailAcceptedCount = 0;
	let localTerrainCount = 0;
	let lastResolveValue = 1;
	let lastPriorActive = false;

	function canvasSize(): { width: number; height: number } {
		return { width: Math.max(1, canvas.clientWidth), height: Math.max(1, canvas.clientHeight) };
	}

	const initial = canvasSize();
	let camera = limitCamera(
		options.initialCamera ?? HOME_CAMERA,
		initial.width,
		initial.height,
		maxZoom,
	);
	let view = viewForCamera(camera, initial.width, initial.height, maxZoom);

	function refreshView(): void {
		const size = canvasSize();
		view = viewForCamera(camera, size.width, size.height, maxZoom);
	}

	function effectiveField(): FieldRecord {
		if (camera.z <= ZOOM_DEFINITION_START) return HOME_FIELD_RECORD;
		const big = viewRectBig(view);
		const kept =
			retainedField && partialCoverageAllowed(big, retainedField.rectCpu) ? retainedField : null;
		if (kept && coastArrival < 0.5) return kept;
		if (currentField.source === 'worker' && partialCoverageAllowed(big, currentField.rectCpu)) {
			return currentField;
		}
		return kept ?? HOME_FIELD_RECORD;
	}

	function chooseTerrain(bigView: Rect): TerrainChoice {
		if (localTerrain) {
			const valid = localTerrainValidRect(localTerrain);
			const contained = rectContains(valid, bigView);
			const partial =
				!contained &&
				(wheel?.lastCommit != null || sameZoom(localTerrain.cameraZ, camera.z)) &&
				partialCoverageAllowed(bigView, valid);
			if (contained || partial) {
				return {
					kind: 'local',
					revision: localTerrain.revision,
					rectCpu: localTerrain.rectCpu,
					rectGl: localTerrain.rectGl,
					step: localTerrain.step,
					definition: zoomDefinition(camera.z),
					z: localTerrain.z,
				};
			}
		}
		if (midReady) {
			return {
				kind: 'mid',
				revision: 0,
				rectCpu: BIG_HOME_CPU,
				rectGl: HOME_FIELD_RECORD.rectGl,
				step: 1,
				definition: zoomDefinition(camera.z),
				z: 7,
			};
		}
		return {
			kind: 'overview',
			revision: 0,
			rectCpu: BIG_HOME_CPU,
			rectGl: HOME_FIELD_RECORD.rectGl,
			step: 1,
			definition: 0,
			z: 0,
		};
	}

	function buildTerrainLayers(bigView: Rect, primary: TerrainChoice): ZoomReliefTerrainLayer[] {
		if (primary.kind === 'local' && localTerrain) {
			const valid = localTerrainValidRect(localTerrain);
			const definition = zoomDefinition(camera.z);
			if (rectContains(valid, bigView)) {
				return [
					{
						kind: 'local',
						revision: localTerrain.revision,
						cropGl: localTerrain.rectGl,
						step: localTerrain.step,
						definition,
					},
				];
			}
			const coarse: ZoomReliefTerrainLayer = midReady
				? {
						kind: 'mid',
						revision: 0,
						cropGl: HOME_FIELD_RECORD.rectGl,
						step: 1,
						definition,
					}
				: {
						kind: 'overview',
						revision: 0,
						cropGl: HOME_FIELD_RECORD.rectGl,
						step: 1,
						definition: 0,
					};
			return [
				coarse,
				{
					kind: 'local',
					revision: localTerrain.revision,
					cropGl: localTerrain.rectGl,
					step: localTerrain.step,
					definition,
					clipGl: cpuRectToGL(valid),
				},
			];
		}
		return [
			{
				kind: primary.kind,
				revision: primary.revision,
				cropGl: primary.rectGl,
				step: primary.step,
				definition: primary.definition,
			},
		];
	}

	function buildCoast(big: Rect, now: number): ZoomCoast {
		const incoming =
			currentField.source === 'worker' && partialCoverageAllowed(big, currentField.rectCpu)
				? currentField
				: null;
		// Match the end of the shader's 7..22 field-unit feather. A tighter
		// destination must not displace a fully covering field mid-flight.
		const full = coversCoast(incoming, big);
		if (reduced || (!incoming && !flight)) coastArrival = 1;
		if (coastArrival < 1 && incoming) {
			if (coastStartedAt === null && (!flight || full || !coversCoast(retainedField, big))) {
				coastStartedAt = now;
			}
			if (coastStartedAt !== null) {
				const elapsed = now - coastStartedAt;
				// Each distinct coverage weight requires a fresh relief pass. Limit
				// those passes on software and high-DPR buffers, not camera or wave time.
				const interval = renderer?.isSoftware
					? 66
					: canvas.width * canvas.height > 4_000_000
						? 33
						: 0;
				const step =
					interval && elapsed < COAST_FADE_MS ? Math.floor(elapsed / interval) * interval : elapsed;
				coastArrival = ease(step / COAST_FADE_MS);
			}
		}
		if (coastArrival === 1) retiredField = null;
		if (
			retainedField &&
			coastArrival === 1 &&
			(full || !partialCoverageAllowed(big, retainedField.rectCpu))
		) {
			renderer?.retainField(currentField.revision);
			retainedField = null;
		}
		const retained =
			retainedField && partialCoverageAllowed(big, retainedField.rectCpu) ? retainedField : null;
		return {
			home: (full && coastArrival === 1) || coversCoast(retained, big) ? null : HOME_FIELD_RECORD,
			retained,
			retired: retiredField,
			incoming: coastArrival > 0 || retiredField ? incoming : null,
			arrival: coastArrival,
		};
	}

	function terrainLayersKey(layers: ZoomReliefTerrainLayer[]): string {
		return layers
			.map(
				(layer) =>
					`${layer.kind}:${layer.revision}:${layer.step}:${layer.definition.toFixed(7)}:${rectKey(layer.cropGl)}:${layer.clipGl ? rectKey(layer.clipGl) : '-'}`,
			)
			.join(';');
	}

	function emitView(): void {
		if (!options.onView) return;
		const zoomMode = camera.z > ZOOM_DEFINITION_START ? 'zoom' : 'responsive';
		const field = effectiveField();
		const terrain = zoomMode === 'zoom' ? chooseTerrain(viewRectBig(view)) : null;
		view.zoomMode = zoomMode;
		view.definition = terrain?.definition ?? 0;
		view.fieldSource = field.source;
		view.fieldZ = field.z;
		view.fieldRevision = field.revision;
		view.fieldWidth = field.w;
		view.fieldHeight = field.h;
		view.fieldRect = [field.rectCpu[0], field.rectCpu[1], field.rectCpu[2], field.rectCpu[3]];
		view.terrainSource = terrain?.kind ?? 'overview';
		view.terrainZ = terrain?.z ?? 0;
		view.terrainStep = terrain?.step ?? 1;
		view.terrainRevision = terrain?.revision ?? 0;
		view.fieldAccepted = fieldAcceptedCount;
		view.fieldRequested = fieldRequestCount;
		view.staleMaskReplies = staleMaskReplies;
		view.detailAccepted = detailAcceptedCount;
		view.localTerrainCount = localTerrainCount;
		view.workerMid = midReady ? 'ready' : midFailed ? 'failed' : midRequested ? 'loading' : 'idle';
		view.terrainError = terrainUnavailable;
		view.workerError = workerError;
		view.workerRejected = workerRejected;
		view.workerRestarts = workerRestarts;
		view.reducedMotion = reduced;
		view.stillTime = reduced ? 1.78 : 0;
		view.resolve = lastResolveValue;
		view.priorActive = lastPriorActive;
		const key = `${view.rect.join(',')}|${view.home.join(',')}|${view.width}x${view.height}|${view.camera.z.toFixed(4)}|${zoomMode}|${view.definition.toFixed(7)}|${field.source}:${field.revision}:${field.z.toFixed(3)}:${field.w}x${field.h}|${view.terrainSource}:${view.terrainZ}:${view.terrainStep}|${fieldAcceptedCount}|${fieldRequestCount}|${staleMaskReplies}|${detailAcceptedCount}|${view.workerMid}|${terrainUnavailable}|${workerError}|${workerRejected}|${workerRestarts}|${reduced}|${lastResolveValue.toFixed(4)}|${lastPriorActive}`;
		if (key === lastEmittedView) return;
		lastEmittedView = key;
		options.onView(view);
	}

	/** Drawing buffer = CSS size x devicePixelRatio, capped to GL and 3840x2160 pixels. */
	function bufferSize(cssWidth: number, cssHeight: number): { width: number; height: number } {
		const edgeCap = renderer?.maxBufferEdge ?? MAX_BUFFER_EDGE;
		const dpr = window.devicePixelRatio || 1;
		const scale = Math.max(
			0.25,
			Math.min(
				dpr,
				edgeCap / Math.max(cssWidth, cssHeight),
				Math.sqrt(MAX_BUFFER_PIXELS / (cssWidth * cssHeight)),
			),
		);
		return {
			width: Math.max(4, Math.round(cssWidth * scale)),
			height: Math.max(4, Math.round(cssHeight * scale)),
		};
	}

	function fieldTargetSize(bufferW: number, bufferH: number): { w: number; h: number } {
		const padding = 1.11;
		let w = Math.max(4, Math.round(bufferW * padding));
		let h = Math.max(4, Math.round(bufferH * padding));
		const cap = renderer?.maxFieldEdge ?? 2640;
		const max = Math.max(w, h);
		if (max > cap) {
			const factor = cap / max;
			w = Math.max(4, Math.round(w * factor));
			h = Math.max(4, Math.round(h * factor));
		}
		return { w, h };
	}

	function emitHover(hit: RegionHit | null): void {
		const key = hitKey(hit);
		if (key === lastHoverKey) return;
		lastHoverKey = key;
		options.onHover?.(hit);
	}

	function requestFrame(): void {
		if (!ready || destroyed || frame) return;
		frame = requestAnimationFrame(paint);
	}

	function releaseIncompatibleRequest(targetView: MapView): void {
		// A cancelled retry has no worker reply left to release its view key.
		const pendingRect =
			pendingRequestRect ?? (terrainRetryTimer !== null ? acceptedFieldJob?.view : null);
		if (
			pendingRect &&
			(targetView.camera.z <= ZOOM_DEFINITION_START ||
				!sameZoom(pendingRequestCameraZ, targetView.camera.z) ||
				!rectContains(pendingRect, viewRectBig(targetView)))
		) {
			cancelTerrainRetry();
			releaseLatestPending(pendingRequestId);
		}
	}

	function clearWheel(): void {
		if (wheel?.settleTimer != null) window.clearTimeout(wheel.settleTimer);
		wheel = null;
	}

	function flightTo(target: Camera, ms: number, keepFocusPrefetch = false): void {
		if (destroyed) return;
		clearWheel();
		if (!keepFocusPrefetch) clearPendingFocusPrefetch();
		clearIdlePrefetchTimer();
		prefetch = null;
		clearRefineTimer();
		const size = canvasSize();
		const limited = limitCamera(target, size.width, size.height, maxZoom);
		if (limited.z <= ZOOM_DEFINITION_START) clearPendingFocusPrefetch();
		const targetView = viewForCamera(limited, size.width, size.height, maxZoom);
		cameraEpoch++;
		releaseIncompatibleRequest(targetView);
		if (reduced || ms <= 0) {
			camera = limited;
			flight = null;
			refreshView();
			requestFrame();
			return;
		}
		flight = { a: { ...camera }, b: limited, at: performance.now(), ms };
		if (ready && renderer && limited.z > ZOOM_DEFINITION_START) {
			startMidRelief();
			refineDue = true;
			scheduleRefinement(targetView);
		}
		requestFrame();
	}

	function resetVisualState(): void {
		wake = 0;
		light = 0;
		active = null;
		previousActive = null;
		blend = 1;
		strength = 1;
		mark = performance.now();
		dirtyScene = true;
	}

	function clearRefineTimer(): void {
		refineDue = false;
		if (refineTimer !== null) {
			window.clearTimeout(refineTimer);
			refineTimer = null;
		}
	}

	function clearTerrainRetryTimer(): void {
		if (terrainRetryTimer !== null) {
			window.clearTimeout(terrainRetryTimer);
			terrainRetryTimer = null;
		}
	}

	function cancelTerrainRetry(): void {
		clearTerrainRetryTimer();
		terrainRetryCount = 0;
	}

	function saveDataEnabled(): boolean {
		try {
			if (typeof navigator === 'undefined') return false;
			const connection = (navigator as Navigator & { connection?: { saveData?: boolean } })
				.connection;
			return connection?.saveData === true;
		} catch {
			return false;
		}
	}

	function prefetchAllowedNow(): boolean {
		return (
			ready &&
			!destroyed &&
			renderer !== null &&
			tileCacheEnabled &&
			tilePrefetchEnabled &&
			prefetchArmed &&
			!saveDataEnabled() &&
			typeof document !== 'undefined' &&
			!document.hidden
		);
	}

	function clearIdlePrefetchTimer(): void {
		if (idlePrefetchTimer !== null) {
			window.clearTimeout(idlePrefetchTimer);
			idlePrefetchTimer = null;
		}
		idlePrefetchTimerKey = null;
	}

	function clearPendingFocusFlush(): void {
		if (pendingFocusFlushTimer !== null) {
			window.clearTimeout(pendingFocusFlushTimer);
			pendingFocusFlushTimer = null;
		}
	}

	function clearPendingFocusPrefetch(): void {
		pendingFocusPrefetchTiles = null;
		clearPendingFocusFlush();
	}

	function armPrefetch(): void {
		prefetchArmed = true;
	}

	function enqueueTilePrefetch(
		tiles: PrefetchTile[],
		options: { requireIdle?: boolean } = {},
	): void {
		if (!tiles.length) return;
		if (!prefetchAllowedNow()) return;
		if (options.requireIdle) {
			if (flight || drag || priorState !== null) return;
			if (camera.z <= ZOOM_DEFINITION_START) return;
			if (lastResolveValue < 1) return;
		}
		const pipe = ensurePipeline();
		if (!pipe) return;
		try {
			pipe.prefetchTiles(tiles.map((tile) => ({ z: tile.z, x: tile.x, y: tile.y })));
		} catch {
			// Prefetch is best-effort and never affects the map fetch/render path.
		}
	}

	function flushPendingFocusPrefetch(): void {
		// A queued focus mask must precede its parent tiles in the worker.
		if (activeMaskId && refineDue) return;
		const tiles = pendingFocusPrefetchTiles;
		pendingFocusPrefetchTiles = null;
		clearPendingFocusFlush();
		if (!tiles || !tiles.length) return;
		enqueueTilePrefetch(tiles);
	}

	function focusParentTiles(
		limited: Camera,
		size: { width: number; height: number },
	): PrefetchTile[] | null {
		if (limited.z <= ZOOM_DEFINITION_START) return null;
		const targetView = viewForCamera(limited, size.width, size.height, maxZoom);
		const buffer = bufferSize(size.width, size.height);
		if (buffer.width <= 0 || buffer.height <= 0) return null;
		const fieldRect = paddedFieldRect(viewRectBig(targetView), 0.055);
		const dims = fieldTargetSize(buffer.width, buffer.height);
		const tiles = terrariumParentTiles(fieldRect, dims.w, dims.h, PREFETCH_TILE_BUDGET);
		if (!tiles.length) return null;
		return tiles.map((tile) => ({ z: tile.z, x: tile.x, y: tile.y }));
	}

	function schedulePendingFocusFlush(): void {
		clearPendingFocusFlush();
		if (!pendingFocusPrefetchTiles) return;
		pendingFocusFlushTimer = window.setTimeout(() => {
			pendingFocusFlushTimer = null;
			if (destroyed) return;
			flushPendingFocusPrefetch();
		}, FOCUS_PREFETCH_FLUSH_MS);
	}

	function idlePrefetchState(): { key: string; job: MaskFieldJob } | null {
		if (!localTerrain || !acceptedFieldJob) return null;
		if (acceptedFieldJob.current !== currentField.revision) return null;
		return {
			key: `${currentField.revision}:${localTerrain.revision}:${localTerrain.z}`,
			job: acceptedFieldJob,
		};
	}

	function idlePrefetchConditionsHold(): boolean {
		return (
			camera.z > ZOOM_DEFINITION_START &&
			flight === null &&
			!wheel?.pending &&
			wheel?.settleTimer == null &&
			!pendingRequestRect &&
			!drag &&
			priorState === null &&
			lastResolveValue >= 1 &&
			prefetchAllowedNow() &&
			currentField.source === 'worker' &&
			localTerrain !== null &&
			localTerrain.revision === currentField.revision &&
			acceptedFieldJob !== null &&
			acceptedFieldJob.current === currentField.revision
		);
	}

	function scheduleIdlePrefetch(): void {
		if (!idlePrefetchConditionsHold()) {
			clearIdlePrefetchTimer();
			return;
		}
		const state = idlePrefetchState();
		if (!state) {
			clearIdlePrefetchTimer();
			return;
		}
		if (state.key === lastIdlePrefetchKey) {
			clearIdlePrefetchTimer();
			return;
		}
		if (idlePrefetchTimer !== null && idlePrefetchTimerKey === state.key) return;
		if (idlePrefetchTimer !== null) clearIdlePrefetchTimer();
		idlePrefetchTimerKey = state.key;
		idlePrefetchTimer = window.setTimeout(() => {
			idlePrefetchTimer = null;
			idlePrefetchTimerKey = null;
			if (destroyed) return;
			if (!idlePrefetchConditionsHold()) return;
			const current = idlePrefetchState();
			if (!current || current.key !== state.key) return;
			if (current.key === lastIdlePrefetchKey) return;
			lastIdlePrefetchKey = current.key;
			const tiles = terrariumNeighborRingTiles(
				current.job.view,
				current.job.w,
				current.job.h,
				PREFETCH_TILE_BUDGET,
			);
			if (tiles.length) enqueueTilePrefetch(tiles, { requireIdle: true });
		}, IDLE_PREFETCH_DELAY_MS);
	}

	function startMidRelief(): void {
		if (midRequested || !renderer) return;
		midRequested = true;
		const current = renderer;
		current
			.ensureMidRelief()
			.then(() => {
				if (renderer !== current) return;
				midReady = true;
				midFailed = false;
				reliefDirty = true;
				dirtyScene = true;
				requestFrame();
			})
			.catch(() => {
				if (renderer !== current) return;
				midReady = false;
				midFailed = true;
				reliefDirty = true;
				dirtyScene = true;
				requestFrame();
			});
	}

	function prefetchStillValid(id: number): boolean {
		if (!prefetch || prefetch.id !== id) return false;
		if (flight) return sameCamera(flight.b, prefetch.target);
		return sameCamera(camera, prefetch.target);
	}

	function releasePendingRequest(): void {
		deferredUpload = null;
		pendingRequestKey = '';
		pendingRequestRect = null;
		pendingRequestCameraZ = 0;
		pendingWheelRequest = false;
	}

	function releaseLatestPending(resultId: number): void {
		if (resultId !== pendingRequestId) return;
		releasePendingRequest();
		pendingRequestId = 0;
		if (prefetch && prefetch.id === resultId) prefetch = null;
	}

	function replyAccepted(current: number, replyRect: Rect): boolean {
		if (current !== pendingRequestId) return false;
		if (prefetchStillValid(current)) return true;
		// A reply can arrive between the last wheel event and its paint.
		const target = wheel?.pending ?? camera;
		if (target.z <= ZOOM_DEFINITION_START) return false;
		const size = canvasSize();
		const big = viewRectBig(viewForCamera(target, size.width, size.height, maxZoom));
		const contained = rectContains(replyRect, big);
		if (sameZoom(pendingRequestCameraZ, target.z) && contained) return true;
		if (!pendingWheelRequest || !wheel || (!wheel.pending && wheel.settleTimer === null)) {
			return false;
		}
		// Detail belongs to an already promoted field. Never replace a better
		// local crop on reversal or accept a partial terrain job at another zoom.
		if (!pendingRequestRect) {
			return (
				contained &&
				(!localTerrain ||
					!rectContains(localTerrainValidRect(localTerrain), big) ||
					localTerrain.cameraZ < pendingRequestCameraZ)
			);
		}
		// A reversal may already have returned to a sharper, fully covered view.
		if (currentField.source === 'worker' && rectContains(currentField.rectCpu, big)) {
			return (
				contained && !sameZoom(currentField.z, target.z) && currentField.z < pendingRequestCameraZ
			);
		}
		if (contained) return true;
		// A rapidly expanding viewport can outrun even the wider wheel crop.
		// Promote it only when it increases visible worker coverage.
		const incoming = intersectRects(replyRect, big);
		const previous =
			currentField.source === 'worker' ? intersectRects(currentField.rectCpu, big) : null;
		return incoming[2] * incoming[3] > (previous ? previous[2] * previous[3] : 0);
	}

	function zoomCovered(bigView: Rect): boolean {
		if (
			pendingRequestRect !== null &&
			sameZoom(pendingRequestCameraZ, camera.z) &&
			rectContains(pendingRequestRect, bigView)
		) {
			return true;
		}
		if (currentField.source !== 'worker') return false;
		if (!sameZoom(currentField.z, camera.z)) return false;
		if (!rectContains(currentField.rectCpu, bigView)) return false;
		if (
			localTerrain &&
			sameZoom(localTerrain.cameraZ, camera.z) &&
			rectContains(localTerrainValidRect(localTerrain), bigView)
		) {
			return true;
		}
		// A retained mask can outlive its terrain job after Fit or a quick reversal.
		// Only the request that still owns it may suppress another refill.
		return (
			pendingRequestId === currentField.revision &&
			terrainStateRevision === currentField.revision &&
			(terrainState === 'pending' || terrainState === 'failed')
		);
	}

	function failMask(id: number, message: string): void {
		if (id && id === pendingRequestId) {
			failedMask = { key: pendingRequestKey, epoch: requestEpoch };
			releaseLatestPending(id);
		}
		workerError = message;
		requestFrame();
	}

	function handleMasks(result: MaskFieldResult): void {
		if (result.current === activeMaskId) {
			activeMaskId = 0;
			lastMaskMs = performance.now() - maskStartedAt;
		}
		if (destroyed || !renderer) return;
		if (!replyAccepted(result.current, result.view)) {
			releaseLatestPending(result.current);
			staleMaskReplies++;
			requestFrame();
			return;
		}
		const big = viewRectBig(view);
		let displayed = effectiveField();
		let retired: FieldRecord | null = null;
		if (retainedField && camera.z > ZOOM_DEFINITION_START) {
			// Prefer a full survivor over the strongest partial crop. If neither
			// covers the viewport, replace only a strip the new crop can serve.
			if (coversCoast(retainedField, big) && !coversCoast(currentField, big))
				displayed = retainedField;
			if (coversCoast(currentField, big) && !coversCoast(retainedField, big))
				displayed = currentField;
			const other = displayed === currentField ? retainedField : currentField;
			if (
				!coversCoast(displayed, big) &&
				partialCoverageAllowed(big, other.rectCpu) &&
				(other !== currentField || coastArrival > 0)
			) {
				const replaces = (field: FieldRecord) =>
					rectContains(insetRect(result.view, 22 / result.z), intersectRects(big, field.rectCpu));
				if (replaces(other)) retired = other;
				else if (replaces(displayed)) {
					retired = displayed;
					displayed = other;
				} else if (flight) {
					deferredUpload = { mask: result };
					return;
				} else if (!rectContains(result.view, big)) {
					// A speculative wheel crop cannot safely displace either strip.
					releaseLatestPending(result.current);
					staleMaskReplies++;
					requestFrame();
					return;
				} else retired = other;
			}
		}
		try {
			renderer.attachField(
				result.current,
				result.w,
				result.h,
				result.ids,
				result.dist,
				displayed.revision,
			);
		} catch (error) {
			// attachField frees the other slot before allocating to respect the
			// two-pair budget. Only the chosen survivor can still be sampled.
			currentField = displayed;
			retainedField = retiredField = null;
			coastArrival = 1;
			coastStartedAt = null;
			reliefDirty = dirtyScene = true;
			failMask(result.current, error instanceof Error ? error.message : String(error));
			return;
		}
		retainedField = displayed.source === 'worker' ? displayed : null;
		retiredField = retired;
		coastArrival = reduced ? 1 : 0;
		coastStartedAt = null;
		workerError = '';
		currentField = {
			revision: result.current,
			source: 'worker',
			rectCpu: result.view,
			rectGl: cpuRectToGL(result.view),
			w: result.w,
			h: result.h,
			z: result.z,
		};
		pendingRequestRect = null;
		pendingRequestCameraZ = result.z;
		fieldAcceptedCount++;
		cancelTerrainRetry();
		terrainStateRevision = result.current;
		terrainState = pendingWheelRequest ? 'idle' : 'pending';
		acceptedFieldJob = {
			current: result.current,
			view: [result.view[0], result.view[1], result.view[2], result.view[3]],
			w: result.w,
			h: result.h,
			z: result.z,
			density: result.density,
		};
		terrainUnavailable = '';
		reliefDirty = true;
		dirtyScene = true;
		requestFrame();
	}

	function handleDetail(result: TerrainDetailResult): void {
		if (destroyed || !renderer) return;
		if (deferredUpload?.mask.current === result.current) {
			deferredUpload.detail = () => handleDetail(result);
			return;
		}
		if (!replyAccepted(result.current, result.view)) {
			releaseLatestPending(result.current);
			staleMaskReplies++;
			requestFrame();
			return;
		}
		if (currentField.source !== 'worker' || currentField.revision !== result.current) {
			return;
		}
		cancelTerrainRetry();
		terrainStateRevision = result.current;
		terrainState = 'ready';
		terrainUnavailable = '';
		const cameraZ =
			acceptedFieldJob && acceptedFieldJob.current === result.current
				? acceptedFieldJob.z
				: currentField.z;
		// Avoid uploading an identical revision twice if the worker replies are replayed.
		if (
			localTerrain &&
			localTerrain.revision === result.current &&
			rectKey(localTerrain.rectCpu) === rectKey(result.view)
		) {
			localTerrain.cameraZ = cameraZ;
			requestFrame();
			return;
		}
		renderer.attachLocalTerrain(result.current, result.w, result.h, result.heightmap);
		localTerrain = {
			revision: result.current,
			rectCpu: result.view,
			rectGl: cpuRectToGL(result.view),
			w: result.w,
			h: result.h,
			step: result.step,
			z: result.z,
			cameraZ,
		};
		detailAcceptedCount++;
		localTerrainCount++;
		terrainUnavailable = '';
		reliefDirty = true;
		dirtyScene = true;
		requestFrame();
	}

	function handleDetailUnavailable(
		current: number,
		detailView: Rect,
		reason: string,
		retryable: boolean,
	): void {
		if (destroyed || !renderer) return;
		if (deferredUpload?.mask.current === current) {
			deferredUpload.detail = () => handleDetailUnavailable(current, detailView, reason, retryable);
			return;
		}
		if (!replyAccepted(current, detailView)) {
			releaseLatestPending(current);
			staleMaskReplies++;
			requestFrame();
			return;
		}
		if (
			currentField.source !== 'worker' ||
			currentField.revision !== current ||
			terrainStateRevision !== current ||
			!acceptedFieldJob ||
			acceptedFieldJob.current !== current ||
			rectKey(acceptedFieldJob.view) !== rectKey(detailView) ||
			rectKey(currentField.rectCpu) !== rectKey(detailView)
		) {
			return;
		}
		terrainState = 'failed';
		terrainUnavailable = reason;
		requestFrame();
		if (!retryable) {
			clearTerrainRetryTimer();
			return;
		}
		if (terrainRetryTimer !== null) return;
		if (terrainRetryCount >= TERRAIN_RETRY_DELAYS_MS.length) return;
		const delay = TERRAIN_RETRY_DELAYS_MS[terrainRetryCount];
		terrainRetryCount++;
		const expectedEpoch = requestEpoch;
		const expectedId = pendingRequestId;
		const expectedKey = pendingRequestKey;
		terrainRetryTimer = window.setTimeout(() => {
			terrainRetryTimer = null;
			if (destroyed || !renderer) return;
			if (camera.z <= ZOOM_DEFINITION_START) return;
			if (
				expectedId !== pendingRequestId ||
				expectedEpoch !== requestEpoch ||
				expectedKey !== pendingRequestKey ||
				currentField.source !== 'worker' ||
				currentField.revision !== current ||
				terrainStateRevision !== current ||
				terrainState !== 'failed' ||
				!acceptedFieldJob ||
				acceptedFieldJob.current !== current ||
				rectKey(acceptedFieldJob.view) !== rectKey(currentField.rectCpu)
			) {
				return;
			}
			const prefetchBypass = prefetchStillValid(current);
			if (!prefetchBypass) {
				refreshView();
				const bigView = viewRectBig(view);
				if (
					!sameZoom(pendingRequestCameraZ, camera.z) ||
					!sameZoom(currentField.z, camera.z) ||
					!sameZoom(acceptedFieldJob.z, camera.z) ||
					!rectContains(currentField.rectCpu, bigView)
				) {
					return;
				}
			}
			requestTerrain(acceptedFieldJob);
		}, delay);
	}

	function requestTerrain(job: MaskFieldJob): void {
		if (!pipeline) return;
		terrainState = 'pending';
		try {
			pipeline.requestDetail(job);
		} catch (error) {
			terrainState = 'failed';
			workerError = error instanceof Error ? error.message : String(error);
		}
		requestFrame();
	}

	function applyCacheConfig(): void {
		if (!pipeline) return;
		pipeline.configureCache({
			enabled: tileCacheEnabled,
			prefetchEnabled: tilePrefetchEnabled,
			budgetBytes: tileCacheBudgetBytes,
		});
	}

	function fallbackCacheStats(): TileCacheStats {
		return {
			enabled: tileCacheEnabled,
			backend: 'idle',
			entries: 0,
			bytes: 0,
			budgetBytes: tileCacheBudgetBytes,
			prefetchEnabled: tilePrefetchEnabled,
		};
	}

	function ensurePipeline(): RefinementPipeline | null {
		if (pipeline || destroyed) return pipeline;
		try {
			pipeline = new RefinementPipeline({
				onMasks: handleMasks,
				onDetail: handleDetail,
				onDetailUnavailable: handleDetailUnavailable,
				onStale: (rejected, restarts) => {
					workerRejected = rejected;
					workerRestarts = restarts;
					requestFrame();
				},
				onError: (error, current) => {
					if (current !== undefined && current !== activeMaskId) return;
					const id = activeMaskId;
					activeMaskId = 0;
					failMask(id, error.message);
				},
			});
			applyCacheConfig();
		} catch (error) {
			workerError = error instanceof Error ? error.message : String(error);
			return null;
		}
		return pipeline;
	}

	function issueFieldRequest(
		fieldRect: Rect,
		cameraZoom: number,
		dims: { w: number; h: number },
		key: string,
		prefetchTarget: Camera | null,
	): boolean {
		const pipe = ensurePipeline();
		if (!pipe) return false;
		cancelTerrainRetry();
		const viewRect: Rect = [fieldRect[0], fieldRect[1], fieldRect[2], fieldRect[3]];
		pendingRequestKey = key;
		deferredUpload = null;
		pendingRequestRect = [fieldRect[0], fieldRect[1], fieldRect[2], fieldRect[3]];
		pendingRequestCameraZ = cameraZoom;
		pendingWheelRequest = wheel !== null;
		prefetch = null;
		try {
			const density = dims.w / (fieldRect[2] * cameraZoom);
			maskStartedAt = performance.now();
			const id = pipe.requestMasks(
				{ view: viewRect, w: dims.w, h: dims.h, z: cameraZoom, density },
				pendingWheelRequest,
			);
			pendingRequestId = id;
			activeMaskId = id;
			failedMask = null;
			requestEpoch = cameraEpoch;
			fieldRequestCount++;
			if (prefetchTarget) {
				prefetch = { id, target: { ...prefetchTarget } };
			}
			forceRefill = false;
			requestFrame();
			flushPendingFocusPrefetch();
			return true;
		} catch (error) {
			failedMask = { key, epoch: cameraEpoch };
			releasePendingRequest();
			workerError = error instanceof Error ? error.message : String(error);
			return false;
		}
	}

	function markRefinementDue(): void {
		clearRefineTimer();
		refineDue = true;
		if (wheel) {
			// Paint commits all wheel events before choosing the latest target.
			requestFrame();
			return;
		}
		// Preserve the existing timer order for focus: even on a slow frame,
		// dispatch masks before the parent tile flush or the worker cancels it.
		const size = canvasSize();
		scheduleRefinement(viewForCamera(camera, size.width, size.height, maxZoom));
	}

	function scheduleWheelSettle(gesture: WheelZoom): void {
		if (gesture.settleTimer !== null) window.clearTimeout(gesture.settleTimer);
		if (camera.z <= ZOOM_DEFINITION_START) {
			releaseIncompatibleRequest(view);
			wheel = null;
			return;
		}
		if (terrainRetryTimer !== null) releaseIncompatibleRequest(view);
		gesture.settleTimer = window.setTimeout(() => {
			gesture.settleTimer = null;
			if (!gesture.pending) markRefinementDue();
		}, REFINE_DELAY_MS);
	}

	function wheelRefillView(target: MapView): MapView {
		// A timer or a worker reply can wake paint after scrolling has stopped.
		// Only extrapolate on a frame that actually moved the camera outward.
		if (!wheel?.outRate || wheel.lastCommit !== lastFrame) return target;
		// Project only the crop. Bound the lead to one doubling of view width.
		const lead = Math.min(Math.LN2, wheel.outRate * lastMaskMs);
		const factor = Math.max(ZOOM_DEFINITION_START / target.camera.z, Math.exp(-lead));
		const ahead = zoomTarget(target, factor, wheel.anchor.x, wheel.anchor.y);
		return viewForCamera(ahead, target.width, target.height, maxZoom);
	}

	/**
	 * Coverage-driven refinement: keeps the detailed field/local terrain while
	 * it still covers the view, throttles ahead of the padded crop edge during
	 * drags, and coalesces in-flight destination requests. Flights prefetch
	 * their destination and suppress intermediate refills until landing.
	 */
	function scheduleRefinement(target: MapView = view): void {
		if (destroyed || !ready || !renderer) return;
		if ((flight?.b.z ?? camera.z) <= ZOOM_DEFINITION_START) {
			clearRefineTimer();
			return;
		}
		startMidRelief();
		if (flight) {
			if (!refineDue) return;
			const destination = viewForCamera(flight.b, target.width, target.height, maxZoom);
			if (activeMaskId) {
				// An uninterrupted request for this same destination can still
				// arrive during the flight. Otherwise flight.b is the queued job.
				if (
					pendingRequestId === activeMaskId &&
					pendingRequestRect &&
					sameZoom(pendingRequestCameraZ, flight.b.z) &&
					rectContains(pendingRequestRect, viewRectBig(destination))
				) {
					prefetch = { id: activeMaskId, target: flight.b };
					refineDue = false;
				}
				return;
			}
			refineDue = false;
			requestViewField(destination, flight.b);
			return;
		}
		const bigView = viewRectBig(target);
		// Fetch terrain at the exact landing or for a useful zoom-in mask.
		// Expanding intermediate crops can be obsolete before tiles arrive.
		if (
			terrainState === 'idle' &&
			acceptedFieldJob &&
			acceptedFieldJob.current === pendingRequestId &&
			!forceRefill &&
			rectContains(acceptedFieldJob.view, bigView) &&
			(wheel?.settleTimer == null
				? sameZoom(acceptedFieldJob.z, camera.z)
				: !wheel.outRate && camera.z >= acceptedFieldJob.z && camera.z < acceptedFieldJob.z * 2)
		) {
			requestTerrain(acceptedFieldJob);
		}
		// During a gesture, reuse full coverage until the next doubling in
		// scale. The independent quiet timer always checks the exact final view.
		const wheelCovered =
			wheel?.settleTimer != null &&
			currentField.source === 'worker' &&
			camera.z < currentField.z * 2 &&
			rectContains(currentField.rectCpu, bigView);
		if (!forceRefill && (wheelCovered || zoomCovered(bigView))) {
			if (wheel?.settleTimer == null && !pendingRequestRect && terrainState !== 'pending') {
				wheel = null;
			}
			clearRefineTimer();
			return;
		}
		// Invalidating a request does not interrupt synchronous rasterization.
		// The live camera is the single replaceable target until the mask replies.
		if (refineTimer !== null || (refineDue && activeMaskId)) return;
		if (
			failedMask?.epoch === cameraEpoch &&
			failedMask.key === fieldRequest(wheelRefillView(target)).key
		)
			return;
		if (!refineDue) {
			refineTimer = window.setTimeout(markRefinementDue, REFINE_DELAY_MS);
			return;
		}
		refineDue = false;
		requestViewField(wheelRefillView(target), null);
	}

	function fieldRequest(target: MapView) {
		const buffer = bufferSize(target.width, target.height);
		const fieldRect = paddedFieldRect(viewRectBig(target), 0.055);
		const dims = fieldTargetSize(buffer.width, buffer.height);
		const key = `${rectKey(fieldRect)}|${dims.w}x${dims.h}|${target.camera.z.toFixed(4)}`;
		return { fieldRect, dims, key };
	}

	function requestViewField(target: MapView, destination: Camera | null): void {
		const { fieldRect, dims, key } = fieldRequest(target);
		if (
			(!destination && !forceRefill && key === pendingRequestKey) ||
			(failedMask?.key === key && failedMask.epoch === cameraEpoch)
		) {
			return;
		}
		issueFieldRequest(fieldRect, target.camera.z, dims, key, destination);
	}

	function paint(now: number): void {
		frame = 0;
		if (!ready || destroyed || !renderer) return;
		const size = canvasSize();
		if (!size.width || !size.height) return;
		let resolveForDebug = 1;
		lastFrame = now;

		const wheelTarget = wheel?.pending;
		if (wheel && wheelTarget) {
			const elapsed = wheel.lastCommit === null ? 0 : now - wheel.lastCommit;
			wheel.outRate =
				elapsed > 0 && elapsed < REFINE_DELAY_MS && wheelTarget.z < camera.z
					? Math.log(camera.z / wheelTarget.z) / elapsed
					: 0;
			wheel.lastCommit = now;
			camera = wheelTarget;
			wheel.pending = null;
			cameraEpoch++;
			dirtyScene = true;
		} else if (flight) {
			const k = reduced ? 1 : clamp((now - flight.at) / flight.ms, 0, 1);
			const f = ease(k);
			const a = flight.a;
			const b = flight.b;
			const z = a.z * Math.pow(b.z / a.z, f);
			const q = a.z === b.z ? f : (1 / z - 1 / a.z) / (1 / b.z - 1 / a.z);
			camera = { x: a.x + (b.x - a.x) * q, y: a.y + (b.y - a.y) * q, z };
			cameraEpoch++;
			if (k >= 1) {
				camera = { ...b };
				flight = null;
				dirtyScene = true;
			}
		}

		view = viewForCamera(camera, size.width, size.height, maxZoom);
		if (wheel && wheelTarget) {
			const deferredHover = wheel.hover;
			wheel.hover = null;
			scheduleWheelSettle(wheel);
			if (deferredHover) updateHoverAt(deferredHover.x, deferredHover.y);
		}

		const buffer = bufferSize(size.width, size.height);
		if (canvas.width !== buffer.width || canvas.height !== buffer.height) {
			canvas.width = buffer.width;
			canvas.height = buffer.height;
		}
		if (renderer.setTargetSize(canvas.width, canvas.height)) {
			dirtyScene = true;
			reliefDirty = true;
			haveZoomContent = false;
			responsiveContentValid = false;
			if (priorState) {
				renderer.clearPrior();
				priorState = null;
			}
		}

		const zoomMode = camera.z > ZOOM_DEFINITION_START;
		const bigView = viewRectBig(view);
		const viewGl = cpuRectToGL(bigView);
		let terrain: TerrainChoice = {
			kind: 'overview',
			revision: 0,
			rectCpu: BIG_HOME_CPU,
			rectGl: HOME_FIELD_RECORD.rectGl,
			step: 1,
			definition: 0,
			z: 0,
		};
		let terrainLayers: ZoomReliefTerrainLayer[] = [
			{
				kind: 'overview',
				revision: 0,
				cropGl: HOME_FIELD_RECORD.rectGl,
				step: 1,
				definition: 0,
			},
		];
		if (
			deferredUpload &&
			(!flight ||
				rectContains(insetRect(deferredUpload.mask.view, 22 / deferredUpload.mask.z), bigView))
		) {
			const { mask, detail } = deferredUpload;
			deferredUpload = null;
			handleMasks(mask);
			if (currentField.revision === mask.current) detail?.();
		}
		let coast: ZoomCoast = {
			home: HOME_FIELD_RECORD,
			retained: null,
			incoming: null,
			retired: null,
			arrival: 1,
		};
		let zoomSceneKey = '';
		if (zoomMode) {
			scheduleRefinement();
			terrain = chooseTerrain(bigView);
			terrainLayers = buildTerrainLayers(bigView, terrain);
			coast = buildCoast(bigView, now);
			zoomSceneKey = `${rectKey(viewGl)}|${camera.z.toFixed(5)}|${coast.retained?.revision}:${coast.incoming?.revision}:${coast.arrival}|${canvas.width}x${canvas.height}`;
			if (lastMode !== 'zoom') {
				reliefDirty = true;
				lastZoomTerrain = null;
				lastZoomReliefSignature = '';
			}
			const terrainKey = `${terrain.kind}:${terrain.revision}:${terrain.z}:${terrain.step}:${rectKey(terrain.rectCpu)}`;
			const local = terrain.kind === 'local' ? localTerrain : null;
			const terrainChanged = lastZoomTerrain?.key !== terrainKey;
			if (lastZoomTerrain && terrainChanged) {
				if (haveZoomContent && !reduced && renderer.copyContentToPrior()) {
					priorState = { at: now, viewGl: lastZoomViewGl };
					const previous = lastZoomTerrain.local;
					if (
						previous &&
						local &&
						previous.step === local.step &&
						sameZoom(previous.cameraZ, camera.z) &&
						sameZoom(local.cameraZ, camera.z)
					) {
						// The tide shader also scales selected detail by resolve. Keep the
						// common valid crop fully resolved while newly covered strips fade.
						priorState.retainedGl = cpuRectToGL(
							intersectRects(localTerrainValidRect(previous), localTerrainValidRect(local)),
						);
					}
				} else if (priorState) {
					renderer.clearPrior();
					priorState = null;
				}
			}
			if (terrainChanged) {
				lastZoomTerrain = { key: terrainKey, local };
				reliefDirty = true;
			}
			const signature = `${zoomSceneKey}|${terrainLayersKey(terrainLayers)}`;
			if (signature !== lastZoomReliefSignature) {
				lastZoomReliefSignature = signature;
				reliefDirty = true;
			}
		} else {
			scheduleRefinement();
			if (!flight && retainedField) {
				renderer.retainField(currentField.revision);
				retainedField = null;
				retiredField = null;
				coastArrival = 1;
			}
			if (lastMode === 'zoom') {
				if (priorState) {
					renderer.clearPrior();
					priorState = null;
				}
				haveZoomContent = false;
				lastZoomTerrain = null;
				lastZoomReliefSignature = '';
				reliefDirty = true;
			}
			const signature = `${canvas.width}x${canvas.height}`;
			if (signature !== lastResponsiveSignature) {
				lastResponsiveSignature = signature;
				responsiveContentValid = false;
				reliefDirty = true;
			}
			if (!responsiveContentValid) reliefDirty = true;
		}
		lastMode = zoomMode ? 'zoom' : 'responsive';

		const softwareThrottle = renderer.isSoftware ? 66 : 0;
		const needsScene =
			dirtyScene ||
			reliefDirty ||
			isAnimating() ||
			(zoomMode ? zoomSceneKey !== lastZoomSceneKey : flight !== null);
		const sceneDue =
			!softwareThrottle || now - lastSceneAt >= softwareThrottle || dirtyScene || reliefDirty;
		if (needsScene && sceneDue) {
			// An interruption must start from the last displayed blend, including
			// when the software throttle skipped one or more scene draws.
			updateTide(now, zoomMode);
			let mouseX = -100;
			let mouseY = -100;
			if (pointer) {
				if (zoomMode) {
					const bigPointer = q4ToBigPoint(pointer.x, pointer.y);
					const bx = bigPointer.x;
					const by = bigPointer.y;
					mouseX = ((bx - bigView[0]) / bigView[2]) * renderer.passWidth;
					mouseY = (1 - (by - bigView[1]) / bigView[3]) * renderer.passHeight;
				} else {
					const homeX = (pointer.x - view.home[0]) / view.home[2];
					const homeY = (pointer.y - view.home[1]) / view.home[3];
					mouseX = homeX * renderer.passWidth;
					mouseY = (1 - homeY) * renderer.passHeight;
				}
			}
			if (zoomMode) {
				if (reliefDirty || !haveZoomContent) {
					renderer.renderZoomRelief({
						viewGl,
						zoom: camera.z,
						coast,
						terrains: terrainLayers,
					});
					haveZoomContent = true;
					lastZoomViewGl = viewGl;
					reliefDirty = false;
				}
				let resolve = 1;
				let usePrior = false;
				let priorViewGl = viewGl;
				if (priorState && !reduced) {
					resolve = ease(clamp((now - priorState.at) / 420, 0, 1));
					if (resolve >= 1) {
						renderer.clearPrior();
						priorState = null;
					} else {
						usePrior = true;
						priorViewGl = priorState.viewGl;
					}
				} else if (priorState) {
					renderer.clearPrior();
					priorState = null;
				}
				resolveForDebug = resolve;
				lastResolveValue = resolve;
				lastPriorActive = priorState !== null;
				renderer.renderZoomTide({
					viewGl,
					zoom: camera.z,
					coast,
					time: reduced ? 1.78 : now / 1000,
					mouseX,
					mouseY,
					region: active?.regionId ?? 0,
					island: active?.island ?? 0,
					oldRegion: previousActive?.regionId ?? 0,
					oldIsland: previousActive?.island ?? 0,
					reveal: ease(wake) * strength,
					amount: ease(light) * strength,
					blend: ease(blend),
					still: reduced ? 1.78 : 0,
					priorViewGl,
					retainedGl: priorState?.retainedGl,
					resolve,
					usePrior,
				});
				lastZoomSceneKey = zoomSceneKey;
			} else {
				if (reliefDirty || !responsiveContentValid) {
					renderer.renderRelief();
					responsiveContentValid = true;
					reliefDirty = false;
					haveZoomContent = false;
				}
				renderer.renderTide({
					region: active?.regionId ?? 0,
					oldRegion: previousActive?.regionId ?? 0,
					island: active?.island ?? 0,
					reveal: ease(wake),
					amount: ease(light),
					time: reduced ? 1.78 : now / 1000,
					mouseX,
					mouseY,
				});
			}
			dirtyScene = false;
			lastSceneAt = now;
		}
		if (zoomMode) {
			renderer.present(view.rect, view.rect, canvas.width, canvas.height);
		} else {
			renderer.present(view.rect, view.home, canvas.width, canvas.height);
		}
		lastPriorActive = priorState !== null;
		lastResolveValue = resolveForDebug;
		emitView();
		scheduleIdlePrefetch();

		const keepAnimating =
			flight !== null || isAnimating() || reliefDirty || dirtyScene || (needsScene && !sceneDue);
		if (keepAnimating && !document.hidden) requestFrame();
	}

	function isAnimating(): boolean {
		return (
			!reduced &&
			(active !== null ||
				priorState !== null ||
				(coastArrival < 1 && coastStartedAt !== null && camera.z > ZOOM_DEFINITION_START))
		);
	}

	function updateTide(now: number, zoomMode: boolean): void {
		const next = selected ?? hover;
		const changed = next?.regionId !== active?.regionId;
		const dt = clamp(now - lastSceneAt, 1, 150);
		const shift = (value: number, target: number, ms: number) =>
			value + clamp(target - value, -dt / ms, dt / ms);
		if (changed && next) mark = now;

		if (!zoomMode || reduced) {
			active = next;
			previousActive = null;
			blend = strength = 1;
		} else if (!next) {
			// Fade the visible pair together. Advancing the mix while clearing
			// would briefly illuminate a region that was barely visible.
			if (active) {
				strength = shift(strength, 0, 235);
				if (strength === 0) {
					active = previousActive = null;
					blend = strength = 1;
				}
			}
		} else {
			if (changed && next.regionId === previousActive?.regionId) {
				previousActive = active;
				blend = 1 - blend;
			} else if (changed) {
				// A third region needs one of the two slots. Keep the stronger
				// contribution at its current weight.
				if (previousActive) {
					const weight = ease(blend);
					strength *= Math.max(weight, 1 - weight);
					if (weight < 0.5) active = previousActive;
				}
				previousActive = active;
				blend = previousActive && light > 0.03 ? 0 : 1;
			} else {
				// Time before a switch belongs to the outgoing region.
				blend = shift(blend, 1, 235);
				strength = shift(strength, 1, 235);
			}
			active = next;
			if (blend === 1) previousActive = null;
		}

		const dwell = reduced || Boolean(selected) || now - mark > 115 || light > 0;
		const wakeTarget = next ? 1 : 0;
		const lightTarget = next && dwell ? 1 : 0;
		wake = !active || reduced ? wakeTarget : shift(wake, wakeTarget, next ? 420 : 580);
		light = !active || reduced ? lightTarget : shift(light, lightTarget, next ? 330 : 260);
	}

	function pickWorldInternal(worldXq4: number, worldYq4: number): RegionHit | null {
		if (!renderer) return options.pickFallback?.(worldXq4, worldYq4) ?? null;
		refreshView();
		const big = q4ToBigPoint(worldXq4, worldYq4);
		let field = HOME_FIELD_RECORD;
		if (camera.z > ZOOM_DEFINITION_START) {
			const kept = coverageAt(retainedField, big.x, big.y);
			const inherited = coverageAt(retiredField, big.x, big.y) * (1 - ease((kept - 0.9) / 0.1));
			const next = coverageAt(currentField, big.x, big.y) * Math.max(coastArrival, inherited);
			const old = kept * (1 - next);
			if (next > 0 && next >= old) field = currentField;
			else if (old > 0 && retainedField) field = retainedField;
		}
		const result = renderer.readIndexAt(
			field.source === 'worker' ? field.revision : 0,
			field.rectCpu,
			big.x,
			big.y,
		);
		if (result.ok) return result.hit;
		return options.pickFallback?.(worldXq4, worldYq4) ?? null;
	}

	function pickClientInternal(
		clientX: number,
		clientY: number,
	): { hit: RegionHit | null; world: { x: number; y: number } } {
		const rect = canvas.getBoundingClientRect();
		refreshView();
		const sx = ((clientX - rect.left) / Math.max(1, rect.width)) * view.width;
		const sy = ((clientY - rect.top) / Math.max(1, rect.height)) * view.height;
		const world = screenToWorld(view, sx, sy);
		pointer = world;
		return { hit: pickWorldInternal(world.x, world.y), world };
	}

	function setHoverInternal(hit: RegionHit | null): void {
		if (sameHit(hit, hover)) return;
		hover = hit;
		dirtyScene = true;
		requestFrame();
	}

	function updateHoverAt(clientX: number, clientY: number): void {
		const { hit } = pickClientInternal(clientX, clientY);
		canvas.style.cursor = hit ? 'pointer' : camera.z > 1 ? 'grab' : 'default';
		setHoverInternal(hit);
		emitHover(hit);
	}

	function clearHover(): void {
		if (wheel) wheel.hover = null;
		setHoverInternal(null);
		emitHover(null);
	}

	function makeAnchor(): void {
		const values = [...touches.values()];
		const a = values[0];
		const b = values[1];
		if (!a) {
			anchorState = null;
			return;
		}
		const rect = canvas.getBoundingClientRect();
		refreshView();
		anchorState = {
			x: b ? (a.x + b.x) / 2 : a.x,
			y: b ? (a.y + b.y) / 2 : a.y,
			left: rect.left,
			top: rect.top,
			width: Math.max(1, rect.width),
			height: Math.max(1, rect.height),
			view,
			cx: camera.x,
			cy: camera.y,
			z: camera.z,
			pinch: b ? Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) : undefined,
		};
	}

	function onPointerDown(event: PointerEvent): void {
		if (event.pointerType === 'mouse' && event.button !== 0) return;
		// Cancel queued input without changing the displayed field under a
		// click. Keep a committed wheel view until its refill or an actual drag.
		if (wheel) {
			wheel.pending = null;
			wheel.hover = null;
			if (wheel.lastCommit === null) clearWheel();
		}
		armPrefetch();
		clearIdlePrefetchTimer();
		clearPendingFocusPrefetch();
		flight = null;
		prefetch = null;
		touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
		try {
			canvas.setPointerCapture(event.pointerId);
		} catch {
			// Pointer capture can fail if the pointer is already gone.
		}
		drag = false;
		makeAnchor();
		requestFrame();
	}

	function onPointerMove(event: PointerEvent): void {
		if (!touches.has(event.pointerId)) {
			if (event.pointerType === 'touch' || flight) return;
			if (wheel?.pending) {
				wheel.hover = { x: event.clientX, y: event.clientY };
				return;
			}
			updateHoverAt(event.clientX, event.clientY);
			return;
		}
		touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
		const start = anchorState;
		if (!start) return;
		const values = [...touches.values()];
		const a = values[0];
		const b = values[1];
		if (!a) return;
		if (!drag && Math.hypot(a.x - start.x, a.y - start.y) < 5) return;
		if (!drag) clearWheel();
		drag = true;
		clearIdlePrefetchTimer();
		cameraEpoch++;
		setHoverInternal(null);
		emitHover(null);
		canvas.style.cursor = 'grabbing';
		const size = canvasSize();
		const z =
			b && start.pinch
				? clamp((start.z * Math.hypot(a.x - b.x, a.y - b.y)) / start.pinch, 1, maxZoom)
				: start.z;
		const dx = b ? (a.x + b.x) / 2 : a.x;
		const dy = b ? (a.y + b.y) / 2 : a.y;
		const startRect = start.view.rect;
		const startNx = (start.x - start.left) / start.width;
		const startNy = (start.y - start.top) / start.height;
		const worldX = startRect[0] + startNx * startRect[2];
		const worldY = startRect[1] + startNy * startRect[3];
		const rect = canvas.getBoundingClientRect();
		const nx = (dx - rect.left) / Math.max(1, rect.width);
		const ny = (dy - rect.top) / Math.max(1, rect.height);
		const home = homeRect(size.width, size.height);
		const width = home[2] / z;
		const height = home[3] / z;
		camera = limitCamera(
			{
				x: worldX + (0.5 - nx) * width,
				y: worldY + (0.5 - ny) * height,
				z,
			},
			size.width,
			size.height,
			maxZoom,
		);
		requestFrame();
	}

	function releasePointer(event: PointerEvent, cancelled: boolean): void {
		if (!touches.has(event.pointerId)) return;
		touches.delete(event.pointerId);
		if (!touches.size) {
			if (!drag && !cancelled) {
				const { hit } = pickClientInternal(event.clientX, event.clientY);
				options.onSelect?.(hit);
			}
			drag = false;
			anchorState = null;
			canvas.style.cursor = 'default';
			cameraEpoch++;
			requestFrame();
		} else {
			makeAnchor();
		}
	}

	function onPointerUp(event: PointerEvent): void {
		releasePointer(event, false);
	}

	function onPointerCancel(event: PointerEvent): void {
		releasePointer(event, true);
	}

	function zoomTarget(base: MapView, factor: number, clientX?: number, clientY?: number): Camera {
		const rect = canvas.getBoundingClientRect();
		const x = clientX ?? rect.left + rect.width / 2;
		const y = clientY ?? rect.top + rect.height / 2;
		const localX = ((x - rect.left) / Math.max(1, rect.width)) * base.width;
		const localY = ((y - rect.top) / Math.max(1, rect.height)) * base.height;
		return cameraForZoomAt(base, localX, localY, factor, false);
	}

	function onWheel(event: WheelEvent): void {
		const { deltaMode, deltaY } = event;
		if (!Number.isFinite(deltaY) || deltaY === 0) return;
		event.preventDefault();
		if (touches.size) return;
		const size = canvasSize();
		// A page is one map viewport in CSS pixels, independent of buffer DPR.
		let multiplier = 0.0028;
		if (deltaMode === WheelEvent.DOM_DELTA_PAGE) multiplier *= size.height;
		else if (deltaMode === WheelEvent.DOM_DELTA_LINE) multiplier = 0.065;
		else if (event.ctrlKey) multiplier = 0.014;
		const factor = Math.exp(-clamp(deltaY * multiplier, -0.85, 0.85));
		// Composing per event adds log deltas at a fixed anchor and preserves
		// event order when the cursor moves or the zoom reverses at a limit.
		const base = viewForCamera(wheel?.pending ?? camera, size.width, size.height, maxZoom);
		const target = zoomTarget(base, factor, event.clientX, event.clientY);
		if (target.z === base.camera.z) return;

		const anchor = { x: event.clientX, y: event.clientY };
		if (!wheel) {
			flight = null;
			prefetch = null;
			clearPendingFocusPrefetch();
			clearRefineTimer();
			wheel = {
				pending: null,
				settleTimer: null,
				hover: null,
				anchor,
				lastCommit: null,
				outRate: 0,
			};
		} else wheel.anchor = anchor;
		wheel.pending = target;
		armPrefetch();
		clearIdlePrefetchTimer();
		if (!selected) clearHover();
		requestFrame();
	}

	function onResize(): void {
		if (!ready || destroyed) return;
		clearWheel();
		clearIdlePrefetchTimer();
		clearPendingFocusPrefetch();
		const size = canvasSize();
		const atHome = camera.z <= 1.0001;
		flight = null;
		prefetch = null;
		cameraEpoch++;
		if (atHome) {
			camera = { ...HOME_CAMERA };
		} else {
			camera = limitCamera(camera, size.width, size.height, maxZoom);
		}
		refreshView();
		releasePendingRequest();
		pendingRequestId = 0;
		forceRefill = true;
		clearRefineTimer();
		cancelTerrainRetry();
		dirtyScene = true;
		reliefDirty = true;
		requestFrame();
	}

	function onPointerLeave(): void {
		if (!drag) clearHover();
	}

	function onWindowBlur(): void {
		clearHover();
	}

	function onVisibility(): void {
		if (document.hidden) {
			clearIdlePrefetchTimer();
			clearPendingFocusPrefetch();
			lastIdlePrefetchKey = '';
			pipeline?.cancelPrefetch();
			if (frame) cancelAnimationFrame(frame);
			frame = 0;
			clearHover();
		} else {
			requestFrame();
		}
	}

	function onMotionChange(): void {
		reduced = motion?.matches ?? false;
		if (reduced) {
			blend = 1;
			wake = active ? 1 : 0;
			light = active ? 1 : 0;
		}
		dirtyScene = true;
		requestFrame();
	}

	function onContextLost(event: Event): void {
		event.preventDefault();
		ready = false;
		if (frame) cancelAnimationFrame(frame);
		frame = 0;
		loadingRenderer?.dispose();
		loadingRenderer = null;
		renderer?.dispose();
		renderer = null;

		// The camera and selection survive, but no retained GPU revision does.
		clearRefineTimer();
		cancelTerrainRetry();
		releaseLatestPending(pendingRequestId);
		// The worker survives context loss. Its running mask still owns the
		// slot until the reply or error, even though its GPU target is gone.
		failedMask = null;
		currentField = HOME_FIELD_RECORD;
		retainedField = null;
		retiredField = null;
		coastArrival = 1;
		coastStartedAt = null;
		acceptedFieldJob = null;
		localTerrain = null;
		terrainState = 'idle';
		midRequested = midReady = midFailed = false;
		lastZoomTerrain = null;
		priorState = null;
		resetVisualState();
		options.onContextLost?.();
	}

	function onContextRestored(): void {
		void initialiseRenderer();
	}

	function attachListeners(): void {
		canvas.addEventListener('pointerdown', onPointerDown);
		canvas.addEventListener('pointermove', onPointerMove);
		canvas.addEventListener('pointerup', onPointerUp);
		canvas.addEventListener('pointercancel', onPointerCancel);
		canvas.addEventListener('pointerleave', onPointerLeave);
		canvas.addEventListener('wheel', onWheel, { passive: false });
		window.addEventListener('blur', onWindowBlur);
		document.addEventListener('visibilitychange', onVisibility);
		window.addEventListener('resize', onResize);
		motion?.addEventListener('change', onMotionChange);
		if (typeof ResizeObserver !== 'undefined') {
			resizeObserver = new ResizeObserver(onResize);
			resizeObserver.observe(canvas);
		}
	}

	function detachListeners(): void {
		canvas.removeEventListener('pointerdown', onPointerDown);
		canvas.removeEventListener('pointermove', onPointerMove);
		canvas.removeEventListener('pointerup', onPointerUp);
		canvas.removeEventListener('pointercancel', onPointerCancel);
		canvas.removeEventListener('pointerleave', onPointerLeave);
		canvas.removeEventListener('wheel', onWheel);
		canvas.removeEventListener('webglcontextlost', onContextLost);
		canvas.removeEventListener('webglcontextrestored', onContextRestored);
		window.removeEventListener('blur', onWindowBlur);
		document.removeEventListener('visibilitychange', onVisibility);
		window.removeEventListener('resize', onResize);
		motion?.removeEventListener('change', onMotionChange);
		resizeObserver?.disconnect();
		resizeObserver = null;
	}

	// A loss during initial loading must leave ready pending for the first good frame.
	let resolveReady: () => void;
	let rejectReady: (error: Error) => void;
	const readyPromise = new Promise<void>((resolve, reject) => {
		resolveReady = resolve;
		rejectReady = reject;
	});
	readyPromise.catch(() => undefined);

	async function initialiseRenderer(): Promise<void> {
		let candidate: ReliefRenderer | null = null;
		try {
			candidate = ReliefRenderer.create(canvas, assetBase);
			loadingRenderer = candidate;
			await candidate.initialise();
			// WebGL reuses the context object across restores. Only this instance
			// identifies the programs and textures built for the latest restore.
			if (loadingRenderer !== candidate || candidate.isContextLost()) return;
			renderer = candidate;
			if (!listenersAttached) {
				attachListeners();
				listenersAttached = true;
			}
			reduced = motion?.matches ?? false;
			const size = canvasSize();
			camera = limitCamera(camera, size.width, size.height, maxZoom);
			refreshView();
			ready = true;
			lastFrame = performance.now();
			lastSceneAt = lastFrame - 1000;
			dirtyScene = true;
			reliefDirty = true;
			paint(lastFrame);
			loadingRenderer = null;
			resolveReady();
			options.onReady?.();
		} catch (error) {
			if (destroyed || loadingRenderer !== candidate || candidate?.isContextLost()) return;
			ready = false;
			candidate?.dispose();
			loadingRenderer = renderer = null;
			const err = error instanceof Error ? error : new Error(String(error));
			rejectReady(err);
			options.onError?.(err);
		}
	}
	canvas.addEventListener('webglcontextlost', onContextLost);
	canvas.addEventListener('webglcontextrestored', onContextRestored);
	void initialiseRenderer();

	const api: MapEngine = {
		ready: readyPromise,
		isReady: () => ready,
		getView: () => view,
		project: (worldX, worldY) => worldToScreen(view, worldX, worldY),
		pickWorld: (worldX, worldY) => pickWorldInternal(worldX, worldY),
		pickClient: (clientX, clientY) => pickClientInternal(clientX, clientY).hit,
		setSelected(hit) {
			const next = hit ? { regionId: hit.regionId, island: hit.island } : null;
			if (sameHit(next, selected)) return;
			selected = next;
			dirtyScene = true;
			requestFrame();
		},
		setHover(hit) {
			setHoverInternal(hit);
		},
		clearHover,
		focusBounds(bbox, focusOptions = {}) {
			const size = canvasSize();
			const inset = focusOptions.inset ?? DEFAULT_FOCUS_INSET;
			const target = cameraForBounds(
				bbox,
				inset,
				size.width,
				size.height,
				Math.min(focusOptions.maxZoom ?? maxZoom, maxZoom),
				focusOptions.padding ?? 28,
			);
			// Repeated region picks should only refit a displaced camera.
			const ms = focusOptions.ms ?? 750;
			const redundant = flight
				? !reduced && ms > 0 && sameCamera(flight.b, target)
				: sameCamera(camera, target);
			if (!wheel?.pending && redundant) return;
			armPrefetch();
			clearIdlePrefetchTimer();
			clearPendingFocusPrefetch();
			const limited = limitCamera(target, size.width, size.height, maxZoom);
			pendingFocusPrefetchTiles = focusParentTiles(limited, size);
			flightTo(target, ms, true);
			schedulePendingFocusFlush();
		},
		focusPoint(worldX, worldY, zoom, focusOptions = {}) {
			const size = canvasSize();
			const inset = focusOptions.inset ?? DEFAULT_FOCUS_INSET;
			const target = cameraForPoint(
				worldX,
				worldY,
				Math.min(zoom, focusOptions.maxZoom ?? maxZoom),
				inset,
				size.width,
				size.height,
				maxZoom,
			);
			armPrefetch();
			clearIdlePrefetchTimer();
			clearPendingFocusPrefetch();
			const limited = limitCamera(target, size.width, size.height, maxZoom);
			pendingFocusPrefetchTiles = focusParentTiles(limited, size);
			flightTo(target, focusOptions.ms ?? 790, true);
			schedulePendingFocusFlush();
		},
		zoomBy(factor, zoomOptions = {}) {
			refreshView();
			const target = zoomTarget(view, factor, zoomOptions.clientX, zoomOptions.clientY);
			flightTo(target, zoomOptions.ms ?? 250);
		},
		panByViewport(dx, dy, ms = 200) {
			refreshView();
			flightTo(
				{
					x: camera.x + dx * view.rect[2],
					y: camera.y + dy * view.rect[3],
					z: camera.z,
				},
				ms,
			);
		},
		flyToCamera(target, ms = 520) {
			flightTo(target, ms);
		},
		flyHome(ms = 740) {
			const size = canvasSize();
			flightTo(limitCamera(HOME_CAMERA, size.width, size.height, maxZoom), ms);
		},
		reset(ms = 740) {
			selected = null;
			hover = null;
			emitHover(null);
			resetVisualState();
			prefetch = null;
			forceRefill = true;
			releasePendingRequest();
			pendingRequestId = 0;
			clearRefineTimer();
			cancelTerrainRetry();
			clearIdlePrefetchTimer();
			clearPendingFocusPrefetch();
			lastIdlePrefetchKey = '';
			const size = canvasSize();
			flightTo(limitCamera(HOME_CAMERA, size.width, size.height, maxZoom), ms);
		},
		setTileCacheEnabled(enabled) {
			tileCacheEnabled = Boolean(enabled);
			if (!tileCacheEnabled) {
				clearIdlePrefetchTimer();
				clearPendingFocusPrefetch();
				lastIdlePrefetchKey = '';
				pipeline?.cancelPrefetch();
			}
			applyCacheConfig();
		},
		setTilePrefetchEnabled(enabled) {
			tilePrefetchEnabled = Boolean(enabled);
			if (!tilePrefetchEnabled) {
				clearIdlePrefetchTimer();
				clearPendingFocusPrefetch();
				lastIdlePrefetchKey = '';
				pipeline?.cancelPrefetch();
			}
			applyCacheConfig();
		},
		setTileCacheBudgetBytes(bytes) {
			tileCacheBudgetBytes = clampTileStoreBudgetBytes(bytes);
			applyCacheConfig();
		},
		getTileCacheStats() {
			const current = pipeline;
			if (!current) return Promise.resolve(fallbackCacheStats());
			try {
				return current.requestCacheStats().catch(() => fallbackCacheStats());
			} catch {
				return Promise.resolve(fallbackCacheStats());
			}
		},
		destroy() {
			if (destroyed) return;
			destroyed = true;
			ready = false;
			clearWheel();
			clearIdlePrefetchTimer();
			clearPendingFocusPrefetch();
			lastIdlePrefetchKey = '';
			if (frame) cancelAnimationFrame(frame);
			frame = 0;
			prefetch = null;
			releasePendingRequest();
			clearRefineTimer();
			cancelTerrainRetry();
			detachListeners();
			pipeline?.cancelPrefetch();
			pipeline?.dispose();
			pipeline = null;
			loadingRenderer?.dispose(true);
			loadingRenderer = null;
			renderer?.dispose(true);
			renderer = null;
			rejectReady(new DOMException('Map destroyed', 'AbortError'));
		},
	};

	return api;
}
