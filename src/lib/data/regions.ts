import type { RegionHit } from '$lib/engine/camera';
import metadata from './regions.generated.json';
import geometryRaw from './geometry.generated.json';

export type RegionType = 'Regency' | 'City';

export interface Region {
	id: number;
	code: string;
	slug: string;
	province: string;
	regency: string;
	name: string;
	shortName: string;
	type: RegionType;
	/** [x, y, width, height] in the 1600x960 world frame. */
	bbox: [number, number, number, number];
	island: number;
	islandPixels: number;
}

export interface GeographyVerification {
	indexTexture: string;
	indexSize: [number, number];
	indexScale: number;
	regions: number;
	indexIdsMatched: number;
	prototypeNamesMatched: number;
	prototypeSpellingVariants: Array<{
		id: number;
		code: string;
		slug: string;
		approvedName: string;
		prototypeName: string;
	}>;
	probeVotes: number;
	minPrimaryProbeVotes: number;
	secondaryProbeVotes: { regions: number; max: number };
	geometry: {
		tolerancePx: number;
		quant: number;
		inputPoints: number;
		simplifiedPoints: number;
		rings: number;
	};
}

interface MetadataFile {
	source: string;
	frame: { width: number; height: number; sourceViewBox: string };
	verification: GeographyVerification;
	regions: Region[];
}

interface GeometryFile {
	quant: number;
	frame: [number, number];
	regions: Record<string, number[][]>;
}

const meta = metadata as unknown as MetadataFile;
const geometry = geometryRaw as unknown as GeometryFile;

export const geography = meta.verification;
export const regions: readonly Region[] = meta.regions;
export const regionById: ReadonlyMap<number, Region> = new Map(
	regions.map((region) => [region.id, region]),
);
export const regionBySlug: ReadonlyMap<string, Region> = new Map(
	regions.map((region) => [region.slug, region]),
);
export const geometryQuant = geometry.quant;

function normalise(value: string): string {
	return value
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.trim();
}

function rankRegion(region: Region, query: string): number {
	const short = normalise(region.shortName);
	const full = normalise(region.name);
	const type = region.type.toLowerCase();
	const code = region.code.toLowerCase();
	if (short === query || full === query || code === query) return 0;
	if (short.startsWith(query)) return 1;
	if (full.startsWith(query) || type.startsWith(query)) return 2;
	if (short.includes(query) || full.includes(query) || code.includes(query)) return 3;
	return 99;
}

/** Ranked region search over the 514 Kabupaten/Kota. */
export function searchRegions(rawQuery: string, limit = 48): Region[] {
	const query = normalise(rawQuery);
	if (!query) return [];
	const terms = query.split(/\s+/).filter(Boolean);
	const scored: Array<{ region: Region; rank: number }> = [];
	for (const region of regions) {
		const haystack = `${normalise(region.name)} ${normalise(region.shortName)} ${region.code} ${region.type.toLowerCase()}`;
		if (!terms.every((term) => haystack.includes(term))) continue;
		const rank = rankRegion(region, query);
		if (rank < 99) scored.push({ region, rank });
	}
	scored.sort((a, b) => a.rank - b.rank || a.region.shortName.localeCompare(b.region.shortName));
	return scored.slice(0, limit).map((entry) => entry.region);
}

/** Straight region code lookup such as "32.01" or "region-32-01". */
export function regionByCode(code: string): Region | undefined {
	const cleaned = code
		.trim()
		.toLowerCase()
		.replace(/^region-/, '')
		.replace(/-/g, '.');
	return regions.find((region) => region.code === cleaned);
}

function pointInRegion(regionId: number, x: number, y: number): boolean {
	const rings = geometry.regions[String(regionId)];
	if (!rings) return false;
	let inside = false;
	const q = geometry.quant;
	for (const ring of rings) {
		for (let j = 0, k = ring.length - 2; j < ring.length; k = j, j += 2) {
			const ax = ring[k] / q;
			const ay = ring[k + 1] / q;
			const bx = ring[j] / q;
			const by = ring[j + 1] / q;
			if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
		}
	}
	return inside;
}

/**
 * CPU point-in-polygon fallback over the compact approved-boundary geometry.
 * Even-odd fill matches the SVG fill-rule, including holes and enclaves.
 */
export function pickRegionByGeometry(x: number, y: number): RegionHit | null {
	for (let i = regions.length - 1; i >= 0; i--) {
		const region = regions[i];
		const [bx, by, bw, bh] = region.bbox;
		if (x < bx || x > bx + bw || y < by || y > by + bh) continue;
		if (pointInRegion(region.id, x, y)) {
			return { regionId: region.id, island: region.island };
		}
	}
	return null;
}

export function boundsOfRegions(ids: Iterable<number>): [number, number, number, number] | null {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const id of ids) {
		const region = regionById.get(id);
		if (!region) continue;
		const [x, y, w, h] = region.bbox;
		minX = Math.min(minX, x);
		minY = Math.min(minY, y);
		maxX = Math.max(maxX, x + w);
		maxY = Math.max(maxY, y + h);
	}
	if (!Number.isFinite(minX)) return null;
	return [minX, minY, maxX - minX, maxY - minY];
}
