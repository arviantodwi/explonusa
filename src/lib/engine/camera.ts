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
}

export const WORLD_WIDTH = 1600;
export const WORLD_HEIGHT = 960;
export const WORLD_ASPECT = WORLD_WIDTH / WORLD_HEIGHT;
export const MAX_ZOOM = 8;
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

export function viewForCamera(
	camera: Camera,
	width: number,
	height: number,
	maxZoom = MAX_ZOOM,
): MapView {
	const safeWidth = Math.max(1, width);
	const safeHeight = Math.max(1, height);
	const ratio = safeWidth / safeHeight;
	const z = clamp(camera.z, 1, maxZoom);
	const w = Math.max(WORLD_WIDTH, WORLD_HEIGHT * ratio) / z;
	const h = w / ratio;
	const rect: Rect = [camera.x - w / 2, camera.y - h / 2, w, h];
	return {
		rect,
		camera: { x: camera.x, y: camera.y, z },
		width: safeWidth,
		height: safeHeight,
		maxZoom,
	};
}

export function limitCamera(
	camera: Camera,
	width: number,
	height: number,
	maxZoom = MAX_ZOOM,
): Camera {
	const ratio = Math.max(1, width) / Math.max(1, height);
	const z = clamp(camera.z, 1, maxZoom);
	const visibleWidth = Math.max(WORLD_WIDTH, WORLD_HEIGHT * ratio) / z;
	const padX = Math.min(WORLD_WIDTH / 2, visibleWidth / 2);
	const padY = Math.min(WORLD_HEIGHT / 2, Math.max(WORLD_HEIGHT, WORLD_WIDTH / ratio) / (2 * z));
	return {
		x: clamp(camera.x, padX, WORLD_WIDTH - padX),
		y: clamp(camera.y, padY, WORLD_HEIGHT - padY),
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

/** Pixels per world unit at zoom 1 when the 1600x960 frame is fully contained. */
export function fitScale(width: number, height: number): number {
	return Math.min(Math.max(1, width) / WORLD_WIDTH, Math.max(1, height) / WORLD_HEIGHT);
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
	const scale = fitScale(width, height) * z;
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
	const scaleAtOne = fitScale(width, height);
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
	const ax = clamp(anchorX / view.width, 0, 1);
	const ay = clamp(anchorY / view.height, 0, 1);
	const world = screenToWorld(view, anchorX, anchorY);
	const currentZ = view.camera.z;
	const targetZ = clamp(useAbsoluteZoom ? factorOrZoom : currentZ * factorOrZoom, 1, maxZoom);
	const ratio = view.width / view.height;
	const w = Math.max(WORLD_WIDTH, WORLD_HEIGHT * ratio) / targetZ;
	const h = w / ratio;
	const camera: Camera = {
		x: world.x + (0.5 - ax) * w,
		y: world.y + (0.5 - ay) * h,
		z: targetZ,
	};
	return limitCamera(camera, view.width, view.height, maxZoom);
}

export function boundsCentre(bbox: Rect): { x: number; y: number } {
	return { x: bbox[0] + bbox[2] / 2, y: bbox[1] + bbox[3] / 2 };
}
