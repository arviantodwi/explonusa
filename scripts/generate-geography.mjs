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
		},
		null,
		2,
	),
);
