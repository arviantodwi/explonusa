import {
	cameraForBounds,
	cameraForPoint,
	cameraForZoomAt,
	clamp,
	ease,
	HOME_CAMERA,
	homeRect,
	limitCamera,
	screenToWorld,
	viewForCamera,
	worldToScreen,
	type Camera,
	type Inset,
	type MapView,
	type Rect,
	type RegionHit,
} from './camera';
import { MAX_BUFFER_EDGE, MAX_BUFFER_PIXELS, ReliefRenderer } from './renderer';

export type { Camera, Inset, MapView, Rect, RegionHit } from './camera';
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
	destroy(): void;
}

interface Flight {
	a: Camera;
	b: Camera;
	at: number;
	ms: number;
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

const DEFAULT_FOCUS_INSET: Inset = { top: 92, right: 96, bottom: 112, left: 72 };

function hitKey(hit: RegionHit | null): string {
	return hit ? `${hit.regionId}:${hit.island}` : '';
}

function sameHit(a: RegionHit | null, b: RegionHit | null): boolean {
	return a?.regionId === b?.regionId && a?.island === b?.island;
}

export function createMap(canvas: HTMLCanvasElement, options: MapOptions = {}): MapEngine {
	const maxZoom = options.maxZoom ?? 8;
	const assetBase = options.assetBase ?? '/shaders/textures';
	const motion =
		typeof window !== 'undefined' && typeof window.matchMedia === 'function'
			? window.matchMedia('(prefers-reduced-motion: reduce)')
			: null;
	let reduced = motion?.matches ?? false;

	let renderer: ReliefRenderer | null = null;
	let ready = false;
	let destroyed = false;
	let frame = 0;
	let lastFrame = 0;
	let lastSceneAt = 0;
	let flight: Flight | null = null;
	let selected: RegionHit | null = null;
	let hover: RegionHit | null = null;
	let active: RegionHit | null = null;
	let wake = 0;
	let light = 0;
	let mark = 0;
	let dirtyScene = true;
	let lastEmittedView = '';
	let lastHoverKey = '';
	let pointer: { x: number; y: number } | null = null;
	let resizeObserver: ResizeObserver | null = null;
	let drag = false;
	const touches = new Map<number, TouchPoint>();
	let anchorState: AnchorState | null = null;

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

	function emitView(): void {
		if (!options.onView) return;
		const key = `${view.rect.join(',')}|${view.home.join(',')}|${view.width}x${view.height}|${view.camera.z.toFixed(4)}`;
		if (key === lastEmittedView) return;
		lastEmittedView = key;
		options.onView(view);
	}

	/**
	 * Drawing buffer = CSS size x devicePixelRatio, capped to the GL texture /
	 * viewport limit, a 3840 px longest edge and 8,294,400 pixels (3840x2160).
	 */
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

	function flightTo(target: Camera, ms: number): void {
		if (destroyed) return;
		const size = canvasSize();
		const limited = limitCamera(target, size.width, size.height, maxZoom);
		if (reduced || ms <= 0) {
			camera = limited;
			flight = null;
			refreshView();
			requestFrame();
			return;
		}
		flight = { a: { ...camera }, b: limited, at: performance.now(), ms };
		requestFrame();
	}

	function resetVisualState(): void {
		wake = 0;
		light = 0;
		active = null;
		mark = performance.now();
		dirtyScene = true;
	}

	function paint(now: number): void {
		frame = 0;
		if (!ready || destroyed || !renderer) return;
		const size = canvasSize();
		if (!size.width || !size.height) return;
		const dt = Math.max(0.001, Math.min(0.15, (now - lastFrame) / 1000));
		lastFrame = now;

		if (flight) {
			const k = reduced ? 1 : clamp((now - flight.at) / flight.ms, 0, 1);
			const f = ease(k);
			const a = flight.a;
			const b = flight.b;
			const z = a.z * Math.pow(b.z / a.z, f);
			const q = a.z === b.z ? f : (1 / z - 1 / a.z) / (1 / b.z - 1 / a.z);
			camera = { x: a.x + (b.x - a.x) * q, y: a.y + (b.y - a.y) * q, z };
			if (k >= 1) {
				camera = { ...b };
				flight = null;
			}
		}

		view = viewForCamera(camera, size.width, size.height, maxZoom);

		const buffer = bufferSize(size.width, size.height);
		if (canvas.width !== buffer.width || canvas.height !== buffer.height) {
			canvas.width = buffer.width;
			canvas.height = buffer.height;
		}
		if (renderer.setTargetSize(canvas.width, canvas.height)) {
			dirtyScene = true;
		}

		const nextActive = selected ?? hover;
		if (!sameHit(nextActive, active)) {
			active = nextActive;
			mark = now;
		}
		const on = active !== null;
		const dtMs = dt * 1000;
		const shift = (value: number, target: number, ms: number) =>
			reduced ? target : value + clamp(target - value, -dtMs / ms, dtMs / ms);
		const wakeTarget = on ? 1 : 0;
		const dwell = reduced || Boolean(selected) || now - mark > 115 || light > 0;
		const lightTarget = on && dwell ? 1 : 0;
		wake = clamp(shift(wake, wakeTarget, on ? 420 : 580), 0, 1);
		light = clamp(shift(light, lightTarget, on ? 330 : 260), 0, 1);
		if (reduced || Math.abs(wake - wakeTarget) < 0.002) wake = wakeTarget;
		if (reduced || Math.abs(light - lightTarget) < 0.002) light = lightTarget;

		const animating = Boolean(active) && !reduced;
		const needsScene = dirtyScene || flight !== null || animating || wake > 0.001 || light > 0.001;
		const softwareThrottle = renderer.isSoftware ? 66 : 0;
		const sceneDue = !softwareThrottle || now - lastSceneAt >= softwareThrottle || dirtyScene;
		if (needsScene && sceneDue) {
			let mouseX = -100;
			let mouseY = -100;
			if (pointer) {
				const homeX = (pointer.x - view.home[0]) / view.home[2];
				const homeY = (pointer.y - view.home[1]) / view.home[3];
				mouseX = homeX * renderer.passWidth;
				mouseY = (1 - homeY) * renderer.passHeight;
			}
			renderer.renderTide({
				region: active?.regionId ?? 0,
				island: active?.island ?? 0,
				reveal: ease(wake),
				amount: ease(light),
				time: reduced ? 1.78 : now / 1000,
				mouseX,
				mouseY,
			});
			dirtyScene = false;
			lastSceneAt = now;
		}
		renderer.present(view.rect, view.home, canvas.width, canvas.height);
		emitView();

		const keepAnimating =
			flight !== null ||
			animating ||
			wake > 0.001 ||
			light > 0.001 ||
			(document.hidden ? false : needsScene && !sceneDue);
		if (keepAnimating) requestFrame();
	}

	function pickWorldInternal(worldX: number, worldY: number): RegionHit | null {
		if (!renderer) return options.pickFallback?.(worldX, worldY) ?? null;
		const result = renderer.readIndex(worldX, worldY);
		if (result.ok) return result.hit;
		return options.pickFallback?.(worldX, worldY) ?? null;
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
		flight = null;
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
			const { hit } = pickClientInternal(event.clientX, event.clientY);
			canvas.style.cursor = hit ? 'pointer' : camera.z > 1 ? 'grab' : 'default';
			setHoverInternal(hit);
			emitHover(hit);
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
		drag = true;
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

	function onWheel(event: WheelEvent): void {
		event.preventDefault();
		if (!selected) {
			setHoverInternal(null);
			emitHover(null);
		}
		const multiplier = event.deltaMode === 1 ? 0.065 : event.ctrlKey ? 0.014 : 0.0028;
		const factor = Math.exp(-clamp(event.deltaY * multiplier, -0.85, 0.85));
		api.zoomBy(factor, { clientX: event.clientX, clientY: event.clientY, ms: 250 });
	}

	function onResize(): void {
		if (!ready || destroyed) return;
		const size = canvasSize();
		const atHome = camera.z <= 1.0001;
		flight = null;
		if (atHome) {
			camera = { ...HOME_CAMERA };
		} else {
			camera = limitCamera(camera, size.width, size.height, maxZoom);
		}
		refreshView();
		dirtyScene = true;
		requestFrame();
	}

	function onPointerLeave(): void {
		if (!drag) {
			setHoverInternal(null);
			emitHover(null);
		}
	}

	function onWindowBlur(): void {
		setHoverInternal(null);
		emitHover(null);
	}

	function onVisibility(): void {
		if (document.hidden) {
			if (frame) cancelAnimationFrame(frame);
			frame = 0;
			setHoverInternal(null);
			emitHover(null);
		} else {
			requestFrame();
		}
	}

	function onMotionChange(): void {
		reduced = motion?.matches ?? false;
		requestFrame();
	}

	function onContextLost(event: Event): void {
		event.preventDefault();
	}

	function attachListeners(): void {
		canvas.addEventListener('pointerdown', onPointerDown);
		canvas.addEventListener('pointermove', onPointerMove);
		canvas.addEventListener('pointerup', onPointerUp);
		canvas.addEventListener('pointercancel', onPointerCancel);
		canvas.addEventListener('pointerleave', onPointerLeave);
		canvas.addEventListener('wheel', onWheel, { passive: false });
		canvas.addEventListener('webglcontextlost', onContextLost);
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
		window.removeEventListener('blur', onWindowBlur);
		document.removeEventListener('visibilitychange', onVisibility);
		window.removeEventListener('resize', onResize);
		motion?.removeEventListener('change', onMotionChange);
		resizeObserver?.disconnect();
		resizeObserver = null;
	}

	const readyPromise = (async () => {
		try {
			renderer = await ReliefRenderer.create(canvas, assetBase);
			if (destroyed) {
				renderer.dispose();
				return;
			}
			attachListeners();
			const size = canvasSize();
			camera = limitCamera(camera, size.width, size.height, maxZoom);
			refreshView();
			ready = true;
			lastFrame = performance.now();
			lastSceneAt = lastFrame - 1000;
			dirtyScene = true;
			paint(lastFrame);
			options.onReady?.();
		} catch (error) {
			const err = error instanceof Error ? error : new Error(String(error));
			options.onError?.(err);
			throw err;
		}
	})();
	readyPromise.catch(() => undefined);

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
		clearHover() {
			setHoverInternal(null);
			emitHover(null);
		},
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
			flightTo(target, focusOptions.ms ?? 750);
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
			flightTo(target, focusOptions.ms ?? 790);
		},
		zoomBy(factor, zoomOptions = {}) {
			refreshView();
			const rect = canvas.getBoundingClientRect();
			const clientX = zoomOptions.clientX ?? rect.left + rect.width / 2;
			const clientY = zoomOptions.clientY ?? rect.top + rect.height / 2;
			const localX = ((clientX - rect.left) / Math.max(1, rect.width)) * view.width;
			const localY = ((clientY - rect.top) / Math.max(1, rect.height)) * view.height;
			const target = cameraForZoomAt(view, localX, localY, factor, false, maxZoom);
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
			const size = canvasSize();
			flightTo(limitCamera(HOME_CAMERA, size.width, size.height, maxZoom), ms);
		},
		destroy() {
			if (destroyed) return;
			destroyed = true;
			ready = false;
			if (frame) cancelAnimationFrame(frame);
			frame = 0;
			detachListeners();
			renderer?.dispose();
			renderer = null;
		},
	};

	return api;
}
