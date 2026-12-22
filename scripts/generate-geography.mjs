#!/usr/bin/env node
// Build-time generator for Explonusa region metadata and compact picking geometry.
// Usage:
//   node scripts/generate-geography.mjs \
//     --svg <indonesia-geographic-2026-06-smooth-20.svg> \
//     --prototype <explonusa-discovery-prototype.html> \
//     --index <indonesia-big-2026-index-20.png> \
//     --out src/lib/data

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { PNG } from 'pngjs';

const argv = process.argv.slice(2);
function arg(name, fallback) {
	const i = argv.indexOf(`--${name}`);
	if (i === -1) return fallback;
	const value = argv[i + 1];
	if (!value || value.startsWith('--')) throw new Error(`Missing value for --${name}`);
	return value;
}

const svgPath = arg('svg');
const prototypePath = arg('prototype');
const indexPath = arg('index');
const outDir = arg('out', 'src/lib/data');
if (!svgPath || !prototypePath || !indexPath) {
	throw new Error('Required: --svg <path> --prototype <html> --index <png> [--out <dir>]');
}

const SVG_SCALE_X = 0.0000591039983764;
const SVG_SCALE_Y = 0.0000590859405005;
// Pen 1600x960 frame coordinates: SVG 3200x1920 * 0.5.
const WORLD_X = SVG_SCALE_X * 0.5;
const WORLD_Y = SVG_SCALE_Y * 0.5;
// Index and boundary textures are 3840x2304 over the 1600x960 frame.
const INDEX_SCALE = 2.4;
const TOLERANCE_PX = Number(arg('tolerance', '0.35'));
const QUANT = 10; // world px * QUANT stored as integers (0.1 px)
// Low-detail picking geometry stays in the q4UL7 1600x960 frame. The zoom mask
// graph uses the approved BIG world frame [0,-64.8,1920,1152] (top-left, y south)
// and a tighter tolerance so the worker can rasterize deep zoom fields.
const MASK_TOLERANCE = Number(arg('mask-tolerance', '0.02'));
const MASK_FLATTEN = Number(arg('mask-flatten', '0.01'));
const MASK_QUANT = Number(arg('mask-quant', '1000'));

function decodeXml(s) {
	return s
		.replaceAll('&amp;', '&')
		.replaceAll('&lt;', '<')
		.replaceAll('&gt;', '>')
		.replaceAll('&quot;', '"')
		.replaceAll('&#39;', "'");
}

function parseAttributes(raw) {
	const attrs = {};
	const re = /([\w:-]+)="([^"]*)"/g;
	for (const match of raw.matchAll(re)) attrs[match[1]] = match[2];
	return attrs;
}

function parsePath(d, tx, ty) {
	const rings = [];
	let ring = [];
	let i = 0;
	let cmd = '';
	let cx = 0;
	let cy = 0;
	let sx = 0;
	let sy = 0;
	const n = d.length;

	function skip() {
		while (i < n) {
			const c = d.charCodeAt(i);
			if (c === 32 || c === 9 || c === 10 || c === 13 || c === 44) i++;
			else break;
		}
	}
	function number() {
		skip();
		const start = i;
		if (d[i] === '-' || d[i] === '+') i++;
		while (i < n && d.charCodeAt(i) >= 48 && d.charCodeAt(i) <= 57) i++;
		if (d[i] === '.') {
			i++;
			while (i < n && d.charCodeAt(i) >= 48 && d.charCodeAt(i) <= 57) i++;
		}
		if (d[i] === 'e' || d[i] === 'E') {
			i++;
			if (d[i] === '-' || d[i] === '+') i++;
			while (i < n && d.charCodeAt(i) >= 48 && d.charCodeAt(i) <= 57) i++;
		}
		if (i === start) throw new Error(`Expected number at ${start}`);
		return Number(d.slice(start, i));
	}
	function pushWorld(x, y) {
		ring.push((tx + x) * WORLD_X, (ty + y) * WORLD_Y);
	}
	function finishRing() {
		if (ring.length >= 6) rings.push(ring);
		ring = [];
	}
	function flattenQuadratic(x0, y0, x1, y1, x2, y2) {
		const dx = x0 - 2 * x1 + x2;
		const dy = y0 - 2 * y1 + y2;
		const deviationWorld = Math.hypot(dx, dy) * WORLD_X * 0.25;
		const segments = Math.min(16, Math.max(1, Math.ceil(Math.sqrt(deviationWorld / 0.15))));
		for (let s = 1; s <= segments; s++) {
			const t = s / segments;
			const u = 1 - t;
			const x = u * u * x0 + 2 * u * t * x1 + t * t * x2;
			const y = u * u * y0 + 2 * u * t * y1 + t * t * y2;
			pushWorld(x, y);
		}
	}

	while (i < n) {
		skip();
		if (i >= n) break;
		const ch = d[i];
		if (/[A-Za-z]/.test(ch)) {
			cmd = ch;
			i++;
		} else if (!cmd) {
			throw new Error('Path data without a command');
		}

		if (cmd === 'M' || cmd === 'm') {
			finishRing();
			let x = number();
			let y = number();
			if (cmd === 'm') {
				x += cx;
				y += cy;
			}
			cx = x;
			cy = y;
			sx = x;
			sy = y;
			pushWorld(cx, cy);
			cmd = cmd === 'M' ? 'L' : 'l';
		} else if (cmd === 'L' || cmd === 'l') {
			let x = number();
			let y = number();
			if (cmd === 'l') {
				x += cx;
				y += cy;
			}
			cx = x;
			cy = y;
			pushWorld(cx, cy);
		} else if (cmd === 'Q' || cmd === 'q') {
			let qx = number();
			let qy = number();
			let ex = number();
			let ey = number();
			if (cmd === 'q') {
				qx += cx;
				qy += cy;
				ex += cx;
				ey += cy;
			}
			flattenQuadratic(cx, cy, qx, qy, ex, ey);
			cx = ex;
			cy = ey;
		} else if (cmd === 'Z' || cmd === 'z') {
			finishRing();
			cx = sx;
			cy = sy;
			cmd = '';
		} else {
			throw new Error(`Unsupported path command ${cmd}`);
		}
	}
	finishRing();
	return rings;
}

function bboxOf(rings) {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const ring of rings) {
		for (let i = 0; i < ring.length; i += 2) {
			const x = ring[i];
			const y = ring[i + 1];
			if (x < minX) minX = x;
			if (y < minY) minY = y;
			if (x > maxX) maxX = x;
			if (y > maxY) maxY = y;
		}
	}
	return [minX, minY, maxX, maxY];
}

function pointSegmentDistanceSq(px, py, ax, ay, bx, by) {
	const dx = bx - ax;
	const dy = by - ay;
	const len = dx * dx + dy * dy;
	if (len === 0) return (px - ax) ** 2 + (py - ay) ** 2;
	let t = ((px - ax) * dx + (py - ay) * dy) / len;
	t = t < 0 ? 0 : t > 1 ? 1 : t;
	const qx = ax + t * dx;
	const qy = ay + t * dy;
	return (px - qx) ** 2 + (py - qy) ** 2;
}

function simplifyRing(flat, tolerance) {
	const points = [];
	for (let i = 0; i < flat.length; i += 2) {
		const x = flat[i];
		const y = flat[i + 1];
		const last = points[points.length - 1];
		if (!last || Math.abs(last[0] - x) > 1e-5 || Math.abs(last[1] - y) > 1e-5) points.push([x, y]);
	}
	if (points.length > 1) {
		const a = points[0];
		const b = points[points.length - 1];
		if (Math.abs(a[0] - b[0]) <= 1e-5 && Math.abs(a[1] - b[1]) <= 1e-5) points.pop();
	}
	if (points.length <= 3) return points;
	const closed = [...points, points[0]];
	const tolSq = tolerance * tolerance;
	const keep = new Uint8Array(closed.length);
	keep[0] = 1;
	keep[closed.length - 1] = 1;
	const stack = [[0, closed.length - 1]];
	while (stack.length) {
		const [first, last] = stack.pop();
		let maxDist = 0;
		let index = -1;
		const ax = closed[first][0];
		const ay = closed[first][1];
		const bx = closed[last][0];
		const by = closed[last][1];
		for (let i = first + 1; i < last; i++) {
			const d = pointSegmentDistanceSq(closed[i][0], closed[i][1], ax, ay, bx, by);
			if (d > maxDist) {
				maxDist = d;
				index = i;
			}
		}
		if (index !== -1 && maxDist > tolSq) {
			keep[index] = 1;
			stack.push([first, index], [index, last]);
		}
	}
	const out = [];
	for (let i = 0; i < points.length; i++) if (keep[i]) out.push(points[i]);
	if (out.length < 3) {
		// Preserve very small islands as a triangle rather than dropping them.
		if (points.length === 3) return points;
		let far = 1;
		let maxD = -1;
		for (let i = 1; i < points.length; i++) {
			const d = (points[i][0] - points[0][0]) ** 2 + (points[i][1] - points[0][1]) ** 2;
			if (d > maxD) {
				maxD = d;
				far = i;
			}
		}
		let third = -1;
		let maxArea = -1;
		const ax = points[0][0];
		const ay = points[0][1];
		const bx = points[far][0];
		const by = points[far][1];
		for (let i = 1; i < points.length; i++) {
			if (i === far) continue;
			const area = Math.abs((bx - ax) * (points[i][1] - ay) - (by - ay) * (points[i][0] - ax));
			if (area > maxArea) {
				maxArea = area;
				third = i;
			}
		}
		if (third === -1) return points.slice(0, 3);
		return [points[0], points[far], points[third]];
	}
	return out;
}

const BIG_X = SVG_SCALE_X * 0.6;
const BIG_Y = SVG_SCALE_Y * 0.6;
const BIG_OFFSET_Y = -64.8;

function parseMaskPath(d, tx, ty) {
	const rings = [];
	let ring = [];
	let closedFlags = [];
	let i = 0;
	let cmd = '';
	let cx = 0;
	let cy = 0;
	let sx = 0;
	let sy = 0;
	const n = d.length;

	function skip() {
		while (i < n) {
			const c = d.charCodeAt(i);
			if (c === 32 || c === 9 || c === 10 || c === 13 || c === 44) i++;
			else break;
		}
	}
	function number() {
		skip();
		const start = i;
		if (d[i] === '-' || d[i] === '+') i++;
		while (i < n && d.charCodeAt(i) >= 48 && d.charCodeAt(i) <= 57) i++;
		if (d[i] === '.') {
			i++;
			while (i < n && d.charCodeAt(i) >= 48 && d.charCodeAt(i) <= 57) i++;
		}
		if (d[i] === 'e' || d[i] === 'E') {
			i++;
			if (d[i] === '-' || d[i] === '+') i++;
			while (i < n && d.charCodeAt(i) >= 48 && d.charCodeAt(i) <= 57) i++;
		}
		if (i === start) throw new Error(`Expected number at ${start}`);
		return Number(d.slice(start, i));
	}
	function pushWorld(x, y) {
		ring.push((tx + x) * BIG_X, BIG_OFFSET_Y + (ty + y) * BIG_Y);
	}
	function finishRing(closed) {
		if (ring.length >= 6) {
			rings.push(ring);
			closedFlags.push(closed);
		}
		ring = [];
	}
	function flattenQuadratic(x0, y0, x1, y1, x2, y2) {
		const dx = x0 - 2 * x1 + x2;
		const dy = y0 - 2 * y1 + y2;
		const deviationWorld = Math.hypot(dx * BIG_X, dy * BIG_Y) * 0.25;
		const segments = Math.min(64, Math.max(1, Math.ceil(Math.sqrt(deviationWorld / MASK_FLATTEN))));
		for (let s = 1; s <= segments; s++) {
			const t = s / segments;
			const u = 1 - t;
			const x = u * u * x0 + 2 * u * t * x1 + t * t * x2;
			const y = u * u * y0 + 2 * u * t * y1 + t * t * y2;
			pushWorld(x, y);
		}
	}

	while (i < n) {
		skip();
		if (i >= n) break;
		const ch = d[i];
		if (/[A-Za-z]/.test(ch)) {
			cmd = ch;
			i++;
		} else if (!cmd) {
			throw new Error('Path data without a command');
		}
		if (cmd === 'M' || cmd === 'm') {
			finishRing(false);
			let x = number();
			let y = number();
			if (cmd === 'm') {
				x += cx;
				y += cy;
			}
			cx = x;
			cy = y;
			sx = x;
			sy = y;
			pushWorld(cx, cy);
			cmd = cmd === 'M' ? 'L' : 'l';
		} else if (cmd === 'L' || cmd === 'l') {
			let x = number();
			let y = number();
			if (cmd === 'l') {
				x += cx;
				y += cy;
			}
			cx = x;
			cy = y;
			pushWorld(cx, cy);
		} else if (cmd === 'Q' || cmd === 'q') {
			let qx = number();
			let qy = number();
			let ex = number();
			let ey = number();
			if (cmd === 'q') {
				qx += cx;
				qy += cy;
				ex += cx;
				ey += cy;
			}
			flattenQuadratic(cx, cy, qx, qy, ex, ey);
			cx = ex;
			cy = ey;
		} else if (cmd === 'Z' || cmd === 'z') {
			finishRing(true);
			cx = sx;
			cy = sy;
			cmd = '';
		} else {
			throw new Error(`Unsupported path command ${cmd}`);
		}
	}
	finishRing(false);
	return { rings, closed: closedFlags };
}

function simplifyFlatRing(flat, tolerance) {
	const pts = [];
	for (let i = 0; i < flat.length; i += 2) {
		const x = flat[i];
		const y = flat[i + 1];
		const last = pts[pts.length - 1];
		if (!last || Math.abs(last[0] - x) > 1e-7 || Math.abs(last[1] - y) > 1e-7) pts.push([x, y]);
	}
	if (pts.length > 1) {
		const a = pts[0];
		const b = pts[pts.length - 1];
		if (Math.abs(a[0] - b[0]) <= 1e-7 && Math.abs(a[1] - b[1]) <= 1e-7) pts.pop();
	}
	if (pts.length <= 3) return pts;
	const closed = [...pts, pts[0]];
	const tolSq = tolerance * tolerance;
	const keep = new Uint8Array(closed.length);
	keep[0] = 1;
	keep[closed.length - 1] = 1;
	const stack = [[0, closed.length - 1]];
	while (stack.length) {
		const [first, last] = stack.pop();
		let maxDist = 0;
		let index = -1;
		const ax = closed[first][0];
		const ay = closed[first][1];
		const bx = closed[last][0];
		const by = closed[last][1];
		for (let i = first + 1; i < last; i++) {
			const d = pointSegmentDistanceSq(closed[i][0], closed[i][1], ax, ay, bx, by);
			if (d > maxDist) {
				maxDist = d;
				index = i;
			}
		}
		if (index !== -1 && maxDist > tolSq) {
			keep[index] = 1;
			stack.push([first, index], [index, last]);
		}
	}
	const out = [];
	for (let i = 0; i < pts.length; i++) if (keep[i]) out.push(pts[i]);
	if (out.length < 3) {
		if (pts.length === 3) return pts;
		let far = 1;
		let maxD = -1;
		for (let i = 1; i < pts.length; i++) {
			const d = (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2;
			if (d > maxD) {
				maxD = d;
				far = i;
			}
		}
		let third = -1;
		let maxArea = -1;
		const ax = pts[0][0];
		const ay = pts[0][1];
		const bx = pts[far][0];
		const by = pts[far][1];
		for (let i = 1; i < pts.length; i++) {
			if (i === far) continue;
			const area = Math.abs((bx - ax) * (pts[i][1] - ay) - (by - ay) * (pts[i][0] - ax));
			if (area > maxArea) {
				maxArea = area;
				third = i;
			}
		}
		if (third === -1) return pts.slice(0, 3);
		return [pts[0], pts[far], pts[third]];
	}
	return out;
}

function ringBBox(points) {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const [x, y] of points) {
		if (x < minX) minX = x;
		if (y < minY) minY = y;
		if (x > maxX) maxX = x;
		if (y > maxY) maxY = y;
	}
	return [minX, minY, maxX, maxY];
}

function pointInRingPts(points, x, y) {
	let inside = false;
	for (let j = 0, k = points.length - 1; j < points.length; k = j++) {
		const ax = points[k][0];
		const ay = points[k][1];
		const bx = points[j][0];
		const by = points[j][1];
		if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
	}
	return inside;
}

function simplifyFlatLine(rawFlat, tolerance) {
	const pts = [];
	for (let i = 0; i < rawFlat.length; i += 2) {
		const x = rawFlat[i];
		const y = rawFlat[i + 1];
		const last = pts[pts.length - 1];
		if (!last || Math.abs(last[0] - x) > 1e-7 || Math.abs(last[1] - y) > 1e-7) pts.push([x, y]);
	}
	if (pts.length <= 2) return pts;
	const tolSq = tolerance * tolerance;
	const keep = new Uint8Array(pts.length);
	keep[0] = 1;
	keep[pts.length - 1] = 1;
	const stack = [[0, pts.length - 1]];
	while (stack.length) {
		const [first, last] = stack.pop();
		let maxDist = 0;
		let index = -1;
		const ax = pts[first][0];
		const ay = pts[first][1];
		const bx = pts[last][0];
		const by = pts[last][1];
		for (let i = first + 1; i < last; i++) {
			const d = pointSegmentDistanceSq(pts[i][0], pts[i][1], ax, ay, bx, by);
			if (d > maxDist) {
				maxDist = d;
				index = i;
			}
		}
		if (index !== -1 && maxDist > tolSq) {
			keep[index] = 1;
			stack.push([first, index], [index, last]);
		}
	}
	const out = [];
	for (let i = 0; i < pts.length; i++) if (keep[i]) out.push(pts[i]);
	return out;
}

function ringPoints(rawFlat, closed) {
	const pts = closed
		? simplifyFlatRing(rawFlat, MASK_TOLERANCE)
		: simplifyFlatLine(rawFlat, MASK_TOLERANCE);
	return pts.length ? pts : null;
}

function groupRings(ringsMeta) {
	const sources = [];
	for (const item of ringsMeta) {
		let area = 0;
		const pts = item.points;
		for (let i = 0; i < pts.length; i++) {
			const a = pts[i];
			const b = pts[(i + 1) % pts.length];
			area += a[0] * b[1] - b[0] * a[1];
		}
		sources.push({ ...item, bbox: ringBBox(pts), area: Math.abs(area) / 2 });
	}
	sources.sort((a, b) => b.area - a.area);
	const groups = [];
	for (const ring of sources) {
		const probe = ring.points[0];
		let parent = null;
		for (const group of groups) {
			if (group.area < ring.area) continue;
			const b = group.bbox;
			if (probe[0] < b[0] || probe[0] > b[2] || probe[1] < b[1] || probe[1] > b[3]) continue;
			if (pointInRingPts(group.outer.points, probe[0], probe[1])) {
				parent = group;
				break;
			}
		}
		if (parent) {
			parent.holes.push(ring);
			parent.bbox[0] = Math.min(parent.bbox[0], ring.bbox[0]);
			parent.bbox[1] = Math.min(parent.bbox[1], ring.bbox[1]);
			parent.bbox[2] = Math.max(parent.bbox[2], ring.bbox[2]);
			parent.bbox[3] = Math.max(parent.bbox[3], ring.bbox[3]);
		} else {
			groups.push({ outer: ring, holes: [], bbox: [...ring.bbox], area: ring.area });
		}
	}
	return groups;
}

function decodeIndexKeyAtPixel(col, row) {
	if (col < 0 || row < 0 || col >= png.width || row >= png.height) return null;
	const o = (row * png.width + col) * 4;
	return decodeKey(pngData[o], pngData[o + 1], pngData[o + 2]);
}

function quantizeFlat(points) {
	const out = Array.from({ length: points.length * 2 }, () => 0);
	for (let i = 0; i < points.length; i++) {
		out[i * 2] = Math.round(points[i][0] * MASK_QUANT);
		out[i * 2 + 1] = Math.round(points[i][1] * MASK_QUANT);
	}
	return out;
}

function findIslandForPart(regionId, outerPts, holesPts, dominantIsland) {
	const bbox = ringBBox(outerPts);
	const islandVotes = new Map();
	let interior = null;
	const yFractions = [0.5, 0.25, 0.75, 0.375, 0.625, 0.125, 0.875, 0.1, 0.9];
	for (const fy of yFractions) {
		const y = bbox[1] + (bbox[3] - bbox[1]) * fy;
		const crossings = [];
		for (let j = 0, k = outerPts.length - 1; j < outerPts.length; k = j++) {
			const a = outerPts[k];
			const b = outerPts[j];
			if (a[1] > y !== b[1] > y) {
				crossings.push(a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]));
			}
		}
		crossings.sort((a, b) => a - b);
		for (let j = 0; j + 1 < crossings.length; j += 2) {
			for (const fx of [0.5, 0.25, 0.75]) {
				const x = crossings[j] + (crossings[j + 1] - crossings[j]) * fx;
				if (!interior) interior = [x, y];
				const inHole = holesPts.some((hole) => pointInRingPts(hole, x, y));
				if (inHole) continue;
				const col = Math.floor(x * 2);
				const row = Math.floor((y + 64.8) * 2);
				const hit = decodeIndexKeyAtPixel(col, row);
				if (hit && hit.region === regionId && hit.island >= 1) {
					islandVotes.set(hit.island, (islandVotes.get(hit.island) || 0) + 1);
					break;
				}
			}
		}
		if (islandVotes.size) break;
	}
	if (islandVotes.size) {
		const [best] = [...islandVotes.entries()].sort((a, b) => b[1] - a[1])[0];
		return { island: best, fallback: false };
	}
	// Sub-pixel islets: search nearby approved index pixels owned by the same region.
	const center = interior || [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
	const c0 = Math.floor(center[0] * 2);
	const r0 = Math.floor((center[1] + 64.8) * 2);
	for (let radius = 1; radius <= 8; radius++) {
		let best = null;
		let bestDist = Infinity;
		for (let dr = -radius; dr <= radius; dr++) {
			for (let dc = -radius; dc <= radius; dc++) {
				if (Math.max(Math.abs(dr), Math.abs(dc)) !== radius) continue;
				const hit = decodeIndexKeyAtPixel(c0 + dc, r0 + dr);
				if (!hit || hit.region !== regionId || hit.island < 1) continue;
				const dist = dc * dc + dr * dr;
				if (dist < bestDist) {
					best = hit;
					bestDist = dist;
				}
			}
		}
		if (best) return { island: best.island, fallback: true };
	}
	return { island: dominantIsland, fallback: true };
}

function decodeKey(r, g, b) {
	const key = r + 256 * g + 65536 * b;
	const island = Math.floor((key + 16) / 576);
	return { key, island, region: key - 576 * island };
}

const png = PNG.sync.read(fs.readFileSync(indexPath));
if (png.width !== 3840 || png.height !== 2304)
	throw new Error(`Unexpected index texture ${png.width}x${png.height}`);
const indexPixels = png.data;
const pngData = indexPixels;
function indexAtWorld(x, y) {
	const col = Math.floor(x * INDEX_SCALE);
	const row = Math.floor(y * INDEX_SCALE);
	if (col < 0 || row < 0 || col >= png.width || row >= png.height) return null;
	const o = (row * png.width + col) * 4;
	return decodeKey(pngData[o], pngData[o + 1], pngData[o + 2]);
}

const svgText = fs.readFileSync(svgPath, 'utf8');
const regionRows = [];
for (const match of svgText.matchAll(/<path\b([^>]*)>/g)) {
	const attrs = parseAttributes(match[1]);
	const id = attrs.id || '';
	if (!id.startsWith('region-')) continue;
	const m = id.match(/^region-(\d+)-(\d+)$/);
	if (!m) throw new Error(`Unexpected region id ${id}`);
	const tr = (attrs.transform || '').match(/translate\(([-\d.]+) ([-\d.]+)\)/);
	if (!tr) throw new Error(`Missing translate on ${id}`);
	const tx = Number(tr[1]);
	const ty = Number(tr[2]);
	const d = attrs.d || '';
	const rawRings = parsePath(d, tx, ty);
	if (!rawRings.length) throw new Error(`Empty geometry for ${id}`);
	const name = decodeXml(attrs['inkscape:label'] || '').trim();
	if (!name) throw new Error(`Missing label for ${id}`);
	regionRows.push({
		svgIndex: regionRows.length + 1,
		slug: id,
		province: m[1],
		regency: m[2],
		code: `${m[1]}.${m[2]}`,
		svgCode: attrs['data-code'] || '',
		name,
		props: attrs,
		tx,
		ty,
		d,
		rawRings,
	});
}
if (regionRows.length !== 514) throw new Error(`Expected 514 regions, found ${regionRows.length}`);

const prototypeHtml = fs.readFileSync(prototypePath, 'utf8');
const protoMatch = prototypeHtml.match(
	/<script type="application\/json" id="geometry">([\s\S]*?)<\/script>/,
);
if (!protoMatch) throw new Error('Prototype geometry JSON block not found');
const protoNames = JSON.parse(protoMatch[1]).names;
if (!Array.isArray(protoNames) || protoNames.length !== 514) {
	throw new Error('Prototype names[] does not contain 514 entries');
}

function normalizeName(s) {
	return s
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]/g, '');
}

function interiorVotes(rawRings, bbox) {
	const [, minY, , maxY] = bbox;
	const votes = new Map();
	const ys = [];
	for (let i = 1; i <= 31; i++) ys.push(0.5);
	for (let i = 2; i < 63; i++) ys.push(i / 64);
	const fractions = [0.5, 0.4, 0.6, 0.3, 0.7, 0.25, 0.75, 0.2, 0.8, 0.15, 0.85, 0.1, 0.9, ...ys];
	let best = null;
	for (const f of fractions) {
		const y = minY + (maxY - minY) * f;
		const crossings = [];
		for (const ring of rawRings) {
			const n = ring.length;
			for (let j = 0; j < n; j += 2) {
				const k = (j + 2) % n;
				const x1 = ring[j];
				const y1 = ring[j + 1];
				const x2 = ring[k];
				const y2 = ring[k + 1];
				if (y1 > y !== y2 > y) crossings.push(x1 + ((x2 - x1) * (y - y1)) / (y2 - y1));
			}
		}
		crossings.sort((a, b) => a - b);
		for (let j = 0; j + 1 < crossings.length; j += 2) {
			const l = crossings[j];
			const r = crossings[j + 1];
			if (r - l <= 1e-4) continue;
			for (const t of [0.5, 0.33, 0.67]) {
				const x = l + (r - l) * t;
				const hit = indexAtWorld(x, y);
				if (hit && hit.region >= 1 && hit.region <= 514) {
					votes.set(hit.region, (votes.get(hit.region) || 0) + 1);
					if (!best) best = { x, y, hit };
				}
			}
		}
		if (votes.size && [...votes.values()].reduce((a, b) => a + b, 0) >= 120) break;
	}
	return { votes, best };
}

const spellings = [];
for (const row of regionRows) {
	const bboxRaw = bboxOf(row.rawRings);
	const { votes, best } = interiorVotes(row.rawRings, bboxRaw);
	if (!votes.size) throw new Error(`No index-texture hit found for ${row.slug}`);
	const ranked = [...votes.entries()].sort((a, b) => b[1] - a[1]);
	const [indexId, count] = ranked[0];
	if (count < 3 || (ranked[1] && ranked[1][1] > count)) {
		throw new Error(
			`Ambiguous index mapping for ${row.slug}: ${JSON.stringify(ranked.slice(0, 4))}`,
		);
	}
	row.indexId = indexId;
	row.votes = count;
	row.secondaryVotes = ranked[1]?.[1] || 0;
	row.bboxRaw = bboxRaw;
	row.probe = best;
	if (row.svgCode && row.svgCode !== row.code) {
		throw new Error(`data-code ${row.svgCode} disagrees with ${row.slug}`);
	}
}

const byId = new Map();
for (const row of regionRows) {
	if (byId.has(row.indexId)) {
		throw new Error(
			`Index id ${row.indexId} assigned to multiple SVG regions: ${byId.get(row.indexId).slug}, ${row.slug}`,
		);
	}
	byId.set(row.indexId, row);
}
for (let id = 1; id <= 514; id++) {
	if (!byId.has(id)) throw new Error(`Index id ${id} was not matched by any SVG region`);
}

for (let id = 1; id <= 514; id++) {
	const row = byId.get(id);
	const protoName = protoNames[id - 1];
	if (normalizeName(protoName) !== normalizeName(row.name)) {
		throw new Error(
			`Name mismatch for index id ${id}: svg "${row.name}" vs prototype "${protoName}"`,
		);
	}
	if (protoName !== row.name) {
		spellings.push({
			id,
			code: row.code,
			slug: row.slug,
			approvedName: row.name,
			prototypeName: protoName,
		});
	}
}

// Dominant island id per region across all index-texture pixels.
const islandCounts = new Map();
for (let i = 0; i < pngData.length; i += 4) {
	const r = pngData[i];
	const g = pngData[i + 1];
	const b = pngData[i + 2];
	if (r === 0 && g === 0 && b === 0) continue;
	const key = r + 256 * g + 65536 * b;
	const island = Math.floor((key + 16) / 576);
	const region = key - 576 * island;
	if (region < 1 || region > 514) continue;
	const packed = region * 65536 + island;
	islandCounts.set(packed, (islandCounts.get(packed) || 0) + 1);
}
const islandBest = new Map();
for (const [packed, count] of islandCounts) {
	const region = Math.floor(packed / 65536);
	const island = packed % 65536;
	const prev = islandBest.get(region);
	if (!prev || count > prev.count) islandBest.set(region, { island, count });
}

const regionMeta = [];
const geometryOut = {};
let totalInputPoints = 0;
let totalPoints = 0;
let totalRings = 0;

for (let id = 1; id <= 514; id++) {
	const row = byId.get(id);
	const simplifiedRings = [];
	for (const rawRing of row.rawRings) {
		totalInputPoints += rawRing.length / 2;
		const simple = simplifyRing(rawRing, TOLERANCE_PX);
		if (simple.length < 3) continue;
		const flat = [];
		for (const [x, y] of simple) flat.push(Math.round(x * QUANT), Math.round(y * QUANT));
		// Drop degenerate or duplicate consecutive quantized points.
		const clean = [];
		for (let i = 0; i < flat.length; i += 2) {
			const x = flat[i];
			const y = flat[i + 1];
			const lx = clean[clean.length - 2];
			const ly = clean[clean.length - 1];
			if (clean.length >= 2 && lx === x && ly === y) continue;
			clean.push(x, y);
		}
		if (clean.length >= 6) {
			simplifiedRings.push(clean);
			totalPoints += clean.length / 2;
			totalRings++;
		}
	}
	geometryOut[id] = simplifiedRings;
	const [minX, minY, maxX, maxY] = row.bboxRaw;
	const island = islandBest.get(id);
	if (!island) throw new Error(`No island id found for region ${id}`);
	const isCity = row.name.startsWith('Kota ');
	const shortName = row.name.replace(/^(Kabupaten|Kota) (Administrasi )?/, '');
	const keepBBox = [
		Number(minX.toFixed(2)),
		Number(minY.toFixed(2)),
		Number((maxX - minX).toFixed(2)),
		Number((maxY - minY).toFixed(2)),
	];
	regionMeta.push({
		id,
		code: row.code,
		slug: row.slug,
		province: row.province,
		regency: row.regency,
		name: row.name,
		shortName,
		type: isCity ? 'City' : 'Regency',
		bbox: keepBBox,
		island: island.island,
		islandPixels: island.count,
	});
}

// Build the high-resolution BIG-world mask graph used by the live zoom worker.
const maskRowBySlug = new Map(regionRows.map((row) => [row.slug, row]));
const maskParts = [];
const maskCountries = [];
const maskProvinces = [];
let maskInputPoints = 0;
let maskPoints = 0;
let maskRings = 0;
let islandFallbacks = 0;
let unresolvedIslands = 0;
let regionPartsFound = 0;
let countryPartsFound = 0;
let provincePathsFound = 0;
const countryCodesFound = new Set();
const provinceIdsFound = new Set();
for (const match of svgText.matchAll(/<path\b([^>]*)>/g)) {
	const attrs = parseAttributes(match[1]);
	const id = attrs.id || '';
	const tr = (attrs.transform || '').match(/translate\(([-\d.]+) ([-\d.]+)\)/);
	if (!tr) throw new Error(`Missing translate on ${id}`);
	const tx = Number(tr[1]);
	const ty = Number(tr[2]);
	const parsed = parseMaskPath(attrs.d || '', tx, ty);
	if (id.startsWith('region-')) {
		const row = maskRowBySlug.get(id);
		if (!row) throw new Error(`Mask region id ${id} was not matched`);
		const ringMetas = [];
		for (let r = 0; r < parsed.rings.length; r++) {
			maskInputPoints += parsed.rings[r].length / 2;
			const points = ringPoints(parsed.rings[r], parsed.closed[r]);
			if (!points) continue;
			ringMetas.push({ points });
		}
		const groups = groupRings(ringMetas);
		const dominant = islandBest.get(row.indexId)?.island;
		if (!dominant) throw new Error(`No dominant island for ${row.indexId}`);
		for (const group of groups) {
			const holesPts = group.holes.map((h) => h.points);
			const { island, fallback } = findIslandForPart(
				row.indexId,
				group.outer.points,
				holesPts,
				dominant,
			);
			if (fallback) {
				islandFallbacks++;
				if (island === dominant && group.outer.area < 1e-4) unresolvedIslands++;
			}
			const outerQ = quantizeFlat(group.outer.points);
			const holesQ = holesPts.map(quantizeFlat);
			maskParts.push([row.indexId, island, outerQ, holesQ]);
			maskPoints += group.outer.points.length;
			maskRings++;
			for (const hole of holesPts) {
				maskPoints += hole.length;
				maskRings++;
			}
			regionPartsFound++;
		}
	} else if (id.startsWith('country-')) {
		countryCodesFound.add(attrs['data-code'] || id);
		const ringMetas = [];
		for (let r = 0; r < parsed.rings.length; r++) {
			maskInputPoints += parsed.rings[r].length / 2;
			const points = ringPoints(parsed.rings[r], parsed.closed[r]);
			if (!points) continue;
			ringMetas.push({ points });
		}
		const groups = groupRings(ringMetas);
		for (const group of groups) {
			const outerQ = quantizeFlat(group.outer.points);
			const holesQ = group.holes.map((h) => quantizeFlat(h.points));
			maskCountries.push([attrs['data-code'] || id, outerQ, holesQ]);
			maskPoints += group.outer.points.length;
			maskRings++;
			for (const hole of holesQ) {
				maskPoints += hole.length / 2;
				maskRings++;
			}
			countryPartsFound++;
		}
	} else if (id.startsWith('border-')) {
		provinceIdsFound.add(id);
		for (let r = 0; r < parsed.rings.length; r++) {
			const points = ringPoints(parsed.rings[r], parsed.closed[r]);
			if (points && points.length >= 2) {
				maskProvinces.push(quantizeFlat(points));
				maskPoints += points.length;
				maskRings++;
				provincePathsFound++;
			}
		}
	}
}
if (regionPartsFound < 514)
	throw new Error(`Mask graph has too few region parts: ${regionPartsFound}`);
if (countryCodesFound.size !== 7)
	throw new Error(`Mask graph has ${countryCodesFound.size} countries, expected 7`);
if (provinceIdsFound.size !== 38)
	throw new Error(`Mask graph has ${provinceIdsFound.size} province border paths, expected 38`);
const maskGraph = {
	version: 1,
	world: { left: 0, top: -64.8, width: 1920, height: 1152 },
	georeference: {
		crs: 'EPSG:4326',
		svg: 'indonesia-geographic-2026-06-smooth-20.svg',
		originLonLat: [90.953823, 12.819196],
		worldUnitsPerDegree: [35.46239902584, 35.4515643003],
		topLeftWorld: [0, -64.8],
	},
	quant: MASK_QUANT,
	tolerance: MASK_TOLERANCE,
	regions: maskParts,
	countries: maskCountries,
	provinces: maskProvinces,
};

// Tiny parts can have different owners in the Fit raster and the worker graph.
// Include direct land assignments from both, never offshore or adjacent regions.
const members = Array.from({ length: regionMeta.length + 1 }, () => new Set());
for (const [regionId, islandId] of maskGraph.regions) {
	if (islandId > 0) members[regionId].add(islandId);
}
for (const { id } of regionMeta) {
	if (!members[id].size) throw new Error(`No mask islands for region ${id}`);
}
for (const packed of islandCounts.keys()) {
	const island = packed % 65536;
	if (island > 0) members[Math.floor(packed / 65536)].add(island);
}
const byRegion = members.map((islands) => [...islands].sort((a, b) => a - b));
const maxIslandId = Math.max(...byRegion.flat());

const exactVotes = regionRows.reduce((a, r) => a + r.votes, 0);
const minPrimaryVotes = Math.min(...regionRows.map((r) => r.votes));
const maxSecondaryVotes = Math.max(0, ...regionRows.map((r) => r.secondaryVotes || 0));
const secondaryCount = regionRows.filter((r) => r.secondaryVotes > 0).length;

const metadata = {
	source: 'indonesia-geographic-2026-06-smooth-20.svg',
	frame: { width: 1600, height: 960, sourceViewBox: '0 0 3200 1920' },
	verification: {
		indexTexture: 'indonesia-big-2026-index-20.png',
		indexSize: [png.width, png.height],
		indexScale: INDEX_SCALE,
		regions: 514,
		indexIdsMatched: 514,
		prototypeNamesMatched: 514,
		prototypeSpellingVariants: spellings,
		probeVotes: exactVotes,
		minPrimaryProbeVotes: minPrimaryVotes,
		secondaryProbeVotes: { regions: secondaryCount, max: maxSecondaryVotes },
		geometry: {
			tolerancePx: TOLERANCE_PX,
			quant: QUANT,
			inputPoints: totalInputPoints,
			simplifiedPoints: totalPoints,
			rings: totalRings,
		},
	},
	regions: regionMeta,
};

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(
	path.join(outDir, 'regions.generated.json'),
	JSON.stringify(metadata, null, 2) + '\n',
);
fs.writeFileSync(
	path.join(outDir, 'geometry.generated.json'),
	JSON.stringify({ quant: QUANT, frame: [1600, 960], regions: geometryOut }) + '\n',
);
fs.writeFileSync(path.join(outDir, 'masks.generated.json'), JSON.stringify(maskGraph) + '\n');
fs.writeFileSync(
	path.join(outDir, 'islands.generated.json'),
	JSON.stringify({ maxIslandId, byRegion }) + '\n',
);
console.log(
	JSON.stringify(
		{
			output: outDir,
			regions: regionMeta.length,
			spellingVariants: spellings.length,
			probeVotes: exactVotes,
			minPrimaryProbeVotes: minPrimaryVotes,
			secondaryProbeVotes: { regions: secondaryCount, max: maxSecondaryVotes },
			totalInputPoints,
			simplifiedPoints: totalPoints,
			rings: totalRings,
			regionsJsonBytes: fs.statSync(path.join(outDir, 'regions.generated.json')).size,
			geometryJsonBytes: fs.statSync(path.join(outDir, 'geometry.generated.json')).size,
			maskRegionParts: regionPartsFound,
			multiIslandRegions: byRegion.filter((islands) => islands.length > 1).length,
			maxIslandId,
			maskCountryParts: countryPartsFound,
			maskProvincePaths: provinceIdsFound.size,
			maskProvinceRings: provincePathsFound,
			maskInputPoints,
			maskPoints,
			maskRings,
			maskIslandFallbacks: islandFallbacks,
			maskUnresolvedIslands: unresolvedIslands,
			masksJsonBytes: fs.statSync(path.join(outDir, 'masks.generated.json')).size,
		},
		null,
		2,
	),
);
