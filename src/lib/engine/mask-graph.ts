import masksSource from '../data/masks.generated.json?raw';

interface RawGraph {
	quant: number;
	tolerance: number;
	regions: Array<[number, number, number[], number[][]]>;
	countries: Array<[string, number[], number[][]]>;
	provinces: number[][];
}

export interface PreparedRegionPart {
	id: number;
	island: number;
	outer: Float32Array;
	holes: Float32Array[];
	bbox: [number, number, number, number];
}

export interface PreparedCountryPart {
	code: string;
	outer: Float32Array;
	holes: Float32Array[];
	bbox: [number, number, number, number];
}

/** BIG-world vector graph used by the live view-space mask worker. */
export interface MaskGraph {
	tolerance: number;
	regions: PreparedRegionPart[];
	countries: PreparedCountryPart[];
	provinces: Float32Array[];
}

function bboxOf(coords: Float32Array): [number, number, number, number] {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (let i = 0; i < coords.length; i += 2) {
		const x = coords[i];
		const y = coords[i + 1];
		if (x < minX) minX = x;
		if (x > maxX) maxX = x;
		if (y < minY) minY = y;
		if (y > maxY) maxY = y;
	}
	return [minX, minY, maxX, maxY];
}

/**
 * Builds the worker graph from the generated BIG-world SVG extracts: all 514
 * region paths (with per-part approved island ids), 7 country paths and 38
 * province border paths. Coordinates are de-quantised once per worker start.
 */
export function loadMaskGraph(): MaskGraph {
	const raw = JSON.parse(masksSource) as RawGraph;
	const q = raw.quant;
	const converted = (flat: number[]): Float32Array => {
		const out = new Float32Array(flat.length);
		for (let i = 0; i < flat.length; i++) out[i] = flat[i] / q;
		return out;
	};
	const regions: PreparedRegionPart[] = raw.regions.map(([id, island, outer, holes]) => {
		const outerCoords = converted(outer);
		return {
			id,
			island,
			outer: outerCoords,
			holes: holes.map(converted),
			bbox: bboxOf(outerCoords),
		};
	});
	const countries: PreparedCountryPart[] = raw.countries.map(([code, outer, holes]) => {
		const outerCoords = converted(outer);
		return {
			code,
			outer: outerCoords,
			holes: holes.map(converted),
			bbox: bboxOf(outerCoords),
		};
	});
	const provinces = raw.provinces.map(converted);
	return { tolerance: raw.tolerance, regions, countries, provinces };
}
