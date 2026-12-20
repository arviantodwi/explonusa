import metadata from '$lib/data/regions.generated.json';
import geometryRaw from '$lib/data/geometry.generated.json';
import type { Rect } from './camera';

export type MaskPoint = [number, number];
/** [regionId, islandId, bbox, outerRingPointIndices, holeRingPointIndices[]] */
export type MaskPart = [number, number, [number, number, number, number], number[], number[][]];
/** [pointA, pointB, islandId, internationalFlag] */
export type MaskCoastEdge = [number, number, number, number];
/** [pointA, pointB] */
export type MaskDivideEdge = [number, number];

export interface MaskGraph {
	pts: MaskPoint[];
	parts: MaskPart[];
	coast: MaskCoastEdge[];
	divide: MaskDivideEdge[];
}

interface RegionRow {
	id: number;
	island: number;
	bbox: [number, number, number, number];
}

interface GeometrySource {
	quant: number;
	regions: Record<string, number[][]>;
}

interface RingSource {
	points: MaskPoint[];
	bbox: [number, number, number, number];
	area: number;
}

function pointInRing(points: MaskPoint[], x: number, y: number): boolean {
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

/**
 * Adapts the compact approved-boundary geometry into the prototype mask worker's
 * graph shape. The approved SVG carries province borders (used for display), not
 * regency inland-divide polylines, so `divide` is intentionally empty and the
 * worker's inland-distance channel saturates.
 */
export function buildMaskGraphFromRegions(): MaskGraph {
	const meta = metadata as unknown as { regions: RegionRow[] };
	const geometry = geometryRaw as unknown as GeometrySource;
	const quant = geometry.quant;
	const pts: MaskPoint[] = [];
	const parts: MaskPart[] = [];
	const coast: MaskCoastEdge[] = [];

	for (const region of meta.regions) {
		const rings = geometry.regions[String(region.id)] ?? [];
		const ringSources: RingSource[] = [];
		for (const flat of rings) {
			const points: MaskPoint[] = [];
			let minX = Infinity;
			let minY = Infinity;
			let maxX = -Infinity;
			let maxY = -Infinity;
			let area = 0;
			for (let i = 0; i < flat.length; i += 2) {
				const x = flat[i] / quant;
				const y = flat[i + 1] / quant;
				points.push([x, y]);
				minX = Math.min(minX, x);
				minY = Math.min(minY, y);
				maxX = Math.max(maxX, x);
				maxY = Math.max(maxY, y);
				const next = (i + 2) % flat.length;
				area += x * (flat[next + 1] / quant) - (flat[next] / quant) * y;
			}
			if (points.length >= 3) {
				ringSources.push({
					points,
					bbox: [minX, minY, maxX, maxY],
					area: Math.abs(area) / 2,
				});
			}
		}
		ringSources.sort((a, b) => b.area - a.area);
		const groups: Array<{
			outer: RingSource;
			holes: RingSource[];
			bbox: [number, number, number, number];
		}> = [];
		for (const ring of ringSources) {
			const probe = ring.points[0];
			const parent = groups.find(
				(group) =>
					probe[0] >= group.bbox[0] &&
					probe[0] <= group.bbox[2] &&
					probe[1] >= group.bbox[1] &&
					probe[1] <= group.bbox[3] &&
					pointInRing(group.outer.points, probe[0], probe[1]),
			);
			if (parent) {
				parent.holes.push(ring);
				parent.bbox[0] = Math.min(parent.bbox[0], ring.bbox[0]);
				parent.bbox[1] = Math.min(parent.bbox[1], ring.bbox[1]);
				parent.bbox[2] = Math.max(parent.bbox[2], ring.bbox[2]);
				parent.bbox[3] = Math.max(parent.bbox[3], ring.bbox[3]);
			} else {
				groups.push({ outer: ring, holes: [], bbox: [...ring.bbox] });
			}
		}

		for (const group of groups) {
			const addRing = (ring: RingSource): number[] => {
				const indices: number[] = [];
				for (const point of ring.points) {
					indices.push(pts.length);
					pts.push(point);
				}
				for (let i = 0; i < indices.length; i++) {
					const next = (i + 1) % indices.length;
					coast.push([indices[i], indices[next], region.island, 1]);
				}
				return indices;
			};
			const outer = addRing(group.outer);
			const holes = group.holes.map(addRing);
			parts.push([region.id, region.island, [...group.bbox], outer, holes]);
		}
	}

	return { pts, parts, coast, divide: [] };
}

export const MASK_GRAPH_WORLD: Rect = [0, 0, 1600, 960];
