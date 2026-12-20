export type Rect = [number, number, number, number];

export interface Camera {
	x: number;
	y: number;
	z: number;
}

export interface Inset {
	top: number;
	right: number;
	bottom: number;
	left: number;
}

export interface RegionHit {
	regionId: number;
	island: number;
}

export interface MapView {
	/** World-space rect covered by the viewport, in the 1600x960 frame, top-left origin. */
	rect: Rect;
	camera: Camera;
	width: number;
	height: number;
	maxZoom: number;
	/** Responsive home rect in world space at zoom 1 for the current viewport aspect. */
	home: Rect;
	/** Home-camera scale s = min(W / 1600, H / 800), CSS pixels per world unit at zoom 1. */
	homeScale: number;
	/** Non-visual zoom-detail state published for QA and overlays. */
	zoomMode?: 'responsive' | 'zoom';
	definition?: number;
	fieldSource?: 'home' | 'worker';
	fieldZ?: number;
	fieldRevision?: number;
	fieldWidth?: number;
	fieldHeight?: number;
	fieldRect?: Rect;
	terrainSource?: 'overview' | 'mid' | 'local';
	terrainZ?: number;
	terrainStep?: number;
	terrainRevision?: number;
	fieldAccepted?: number;
	fieldRequested?: number;
	staleMaskReplies?: number;
	detailAccepted?: number;
	localTerrainCount?: number;
	reducedMotion?: boolean;
	stillTime?: number;
	resolve?: number;
	priorActive?: boolean;
	workerMid?: 'idle' | 'loading' | 'ready' | 'failed';
	terrainError?: string;
	workerError?: string;
	workerRejected?: number;
	workerRestarts?: number;
}

export const WORLD_WIDTH = 1600;
export const WORLD_HEIGHT = 960;
export const WORLD_ASPECT = WORLD_WIDTH / WORLD_HEIGHT;
export const MAX_ZOOM = 160;
export const HOME_CAMERA: Camera = { x: WORLD_WIDTH / 2, y: WORLD_HEIGHT / 2, z: 1 };
export const ZERO_INSET: Inset = { top: 0, right: 0, bottom: 0, left: 0 };

export function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

export function ease(value: number): number {
	const t = clamp(value, 0, 1);
	return t * t * (3 - 2 * t);
}

export function sameCamera(a: Camera, b: Camera): boolean {
	return (
		Math.abs(a.x - b.x) < 0.0001 && Math.abs(a.y - b.y) < 0.0001 && Math.abs(a.z - b.z) < 0.0001
	);
}

/**
 * Home camera scale in CSS pixels per world unit, matching the approved
 * responsive shaders: s = min(W / 1600, H / 800).
 */
export function homeScale(width: number, height: number): number {
	return Math.min(Math.max(1, width) / WORLD_WIDTH, Math.max(1, height) / 800);
}

/** World rect shown at zoom 1 for a viewport, centered on (800, 480). */
export function homeRect(width: number, height: number): Rect {
	const s = homeScale(width, height);
	const w = Math.max(1, width) / s;
	const h = Math.max(1, height) / s;
	return [WORLD_WIDTH / 2 - w / 2, WORLD_HEIGHT / 2 - h / 2, w, h];
}

export function viewForCamera(
	camera: Camera,
	width: number,
	height: number,
	maxZoom = MAX_ZOOM,
): MapView {
	const safeWidth = Math.max(1, width);
	const safeHeight = Math.max(1, height);
	const z = clamp(camera.z, 1, maxZoom);
	const home = homeRect(safeWidth, safeHeight);
	const w = home[2] / z;
	const h = home[3] / z;
	const rect: Rect = [camera.x - w / 2, camera.y - h / 2, w, h];
	return {
		rect,
		camera: { x: camera.x, y: camera.y, z },
		width: safeWidth,
		height: safeHeight,
		maxZoom,
		home,
		homeScale: homeScale(safeWidth, safeHeight),
	};
}

export function limitCamera(
	camera: Camera,
	width: number,
	height: number,
	maxZoom = MAX_ZOOM,
): Camera {
	const home = homeRect(width, height);
	const z = clamp(camera.z, 1, maxZoom);
	const visibleWidth = home[2] / z;
	const visibleHeight = home[3] / z;
	const padX = Math.min(home[2] / 2, visibleWidth / 2);
	const padY = Math.min(home[3] / 2, visibleHeight / 2);
	return {
		x: clamp(camera.x, home[0] + padX, home[0] + home[2] - padX),
		y: clamp(camera.y, home[1] + padY, home[1] + home[3] - padY),
		z,
	};
}

export function screenToWorld(
	view: MapView,
	screenX: number,
	screenY: number,
): { x: number; y: number } {
	const rect = view.rect;
	return {
		x: rect[0] + (screenX / view.width) * rect[2],
		y: rect[1] + (screenY / view.height) * rect[3],
	};
}

export function worldToScreen(
	view: MapView,
	worldX: number,
	worldY: number,
): { x: number; y: number } {
	const rect = view.rect;
	return {
		x: ((worldX - rect[0]) / rect[2]) * view.width,
		y: ((worldY - rect[1]) / rect[3]) * view.height,
	};
}

/** Camera that places a world point at the centre of the available (inset) area. */
export function cameraForPoint(
	worldX: number,
	worldY: number,
	zoom: number,
	inset: Inset,
	width: number,
	height: number,
	maxZoom = MAX_ZOOM,
): Camera {
	const z = clamp(zoom, 1, maxZoom);
	const scale = homeScale(width, height) * z;
	const centreX = (inset.left + width - inset.right) / 2;
	const centreY = (inset.top + height - inset.bottom) / 2;
	const camera: Camera = {
		x: worldX - (centreX - width / 2) / scale,
		y: worldY - (centreY - height / 2) / scale,
		z,
	};
	return limitCamera(camera, width, height, maxZoom);
}

/** Camera that fits a world bbox into the available (inset) area with extra padding. */
export function cameraForBounds(
	bbox: Rect,
	inset: Inset,
	width: number,
	height: number,
	maxZoom = MAX_ZOOM,
	padding = 28,
): Camera {
	const availableWidth = Math.max(80, width - inset.left - inset.right - padding * 2);
	const availableHeight = Math.max(80, height - inset.top - inset.bottom - padding * 2);
	const scaleAtOne = homeScale(width, height);
	const zoom = clamp(
		Math.min(
			maxZoom,
			availableWidth / Math.max(1e-4, bbox[2] * scaleAtOne),
			availableHeight / Math.max(1e-4, bbox[3] * scaleAtOne),
		),
		1,
		maxZoom,
	);
	return cameraForPoint(
		bbox[0] + bbox[2] / 2,
		bbox[1] + bbox[3] / 2,
		zoom,
		inset,
		width,
		height,
		maxZoom,
	);
}

/** Camera target that keeps the world point under a screen anchor while zooming. */
export function cameraForZoomAt(
	view: MapView,
	anchorX: number,
	anchorY: number,
	factorOrZoom: number,
	useAbsoluteZoom: boolean,
	maxZoom = view.maxZoom,
): Camera {
	const world = screenToWorld(view, anchorX, anchorY);
	const currentZ = view.camera.z;
	const targetZ = clamp(useAbsoluteZoom ? factorOrZoom : currentZ * factorOrZoom, 1, maxZoom);
	const scale = homeScale(view.width, view.height) * targetZ;
	const camera: Camera = {
		x: world.x - (anchorX - view.width / 2) / scale,
		y: world.y - (anchorY - view.height / 2) / scale,
		z: targetZ,
	};
	return limitCamera(camera, view.width, view.height, maxZoom);
}

export function boundsCentre(bbox: Rect): { x: number; y: number } {
	return { x: bbox[0] + bbox[2] / 2, y: bbox[1] + bbox[3] / 2 };
}
