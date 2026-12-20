import type { MapView, Rect } from './camera';

/**
 * Approved BIG-2026 world frame: top-left origin, x east, y south.
 * CPU rectangles are [left, top, width, height] in these units.
 */
export const BIG_HOME_TOP = -64.8;
export const BIG_HOME_WIDTH = 1920;
export const BIG_HOME_HEIGHT = 1152;
export const BIG_CENTER_X = 960;
export const BIG_CENTER_Y = 511.2;
export const BIG_HOME_CPU: Rect = [0, BIG_HOME_TOP, BIG_HOME_WIDTH, BIG_HOME_HEIGHT];

/** The q4UL7 1600x960 frame maps onto BIG by these exact axis transforms. */
export function q4ToBigPoint(x: number, y: number): { x: number; y: number } {
	return { x: x * 1.2, y: y * 1.2 + BIG_HOME_TOP };
}

export function bigToQ4Point(x: number, y: number): { x: number; y: number } {
	return { x: x / 1.2, y: (y - BIG_HOME_TOP) / 1.2 };
}

export function q4RectToBig(rect: Rect): Rect {
	return [rect[0] * 1.2, rect[1] * 1.2 + BIG_HOME_TOP, rect[2] * 1.2, rect[3] * 1.2];
}

export function bigRectToQ4(rect: Rect): Rect {
	return [rect[0] / 1.2, (rect[1] - BIG_HOME_TOP) / 1.2, rect[2] / 1.2, rect[3] / 1.2];
}

/**
 * CPU top-left rect [L,T,w,h] -> GLSL bottom-left rect [L, 960-T-h, w,h].
 * The reference baseline 960 is the BIG frame's GL origin, not the view height.
 */
export function cpuRectToGL(rect: Rect): Rect {
	return [rect[0], 960 - rect[1] - rect[3], rect[2], rect[3]];
}

export function viewRectBig(view: MapView): Rect {
	return q4RectToBig(view.rect);
}

/** 5.5% padding per side around the requested camera view. */
export function paddedFieldRect(view: Rect, padding = 0.055): Rect {
	return [
		view[0] - view[2] * padding,
		view[1] - view[3] * padding,
		view[2] * (1 + padding * 2),
		view[3] * (1 + padding * 2),
	];
}

export function rectContains(outer: Rect, inner: Rect, epsilon = 0.001): boolean {
	return (
		outer[0] <= inner[0] + epsilon &&
		outer[1] <= inner[1] + epsilon &&
		outer[0] + outer[2] >= inner[0] + inner[2] - epsilon &&
		outer[1] + outer[3] >= inner[1] + inner[3] - epsilon
	);
}

/** Positive-area intersection of two CPU/GL rects; zero-size when disjoint. */
export function intersectRects(a: Rect, b: Rect): Rect {
	const left = Math.max(a[0], b[0]);
	const top = Math.max(a[1], b[1]);
	const right = Math.min(a[0] + a[2], b[0] + b[2]);
	const bottom = Math.min(a[1] + a[3], b[1] + b[3]);
	return [left, top, Math.max(0, right - left), Math.max(0, bottom - top)];
}

/** Shrink a rect by `margin` on every side (clamped to zero size). */
export function insetRect(rect: Rect, margin: number): Rect {
	return [
		rect[0] + margin,
		rect[1] + margin,
		Math.max(0, rect[2] - margin * 2),
		Math.max(0, rect[3] - margin * 2),
	];
}

function smoothstep(edge0: number, edge1: number, value: number): number {
	const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
	return t * t * (3 - 2 * t);
}

/**
 * Shader sampling footprint margin for a local terrain crop. Mirrors the
 * approved zoom-relief `localLand` local band kernel: stepSize = step *
 * footprint with footprint = mix(1.23, 0.47, smoothstep(0.025, 0.125, step)) +
 * 0.17 * smoothstep(0.16, 0.75, step), and the widest symmetric band sample
 * offset is 15 * stepSize. Used to inset the valid local terrain rect so a
 * clamped crop edge is never sampled. Deliberately excludes the much larger
 * horizon-occlusion exposure march, which would exceed the approved 5.5%
 * padding at rest and alter the approved steady look.
 */
export function terrainSamplingRadius(step: number): number {
	const footprint =
		1.23 + (0.47 - 1.23) * smoothstep(0.025, 0.125, step) + 0.17 * smoothstep(0.16, 0.75, step);
	return 15 * step * footprint;
}
