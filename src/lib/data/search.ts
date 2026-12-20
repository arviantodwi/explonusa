import { guides, guideOrder, places, towns, type GuideKey } from './places';
import { searchRegions, type Region } from './regions';

export type SearchResult =
	| { key: string; name: string; type: 'Island' | 'Guide'; kind: 'guide'; guideKey: GuideKey }
	| { key: string; name: string; type: 'Destination'; kind: 'place'; placeIndex: number }
	| { key: string; name: string; type: 'Town'; kind: 'town'; townIndex: number }
	| {
			key: string;
			name: string;
			type: 'Regency' | 'City';
			kind: 'region';
			region: Region;
	  };

const FEATURED_PLACES = [3, 6, 7, 5, 4];

function matches(text: string, query: string): boolean {
	return text.toLowerCase().includes(query);
}

export function searchResults(rawQuery: string): SearchResult[] {
	const query = rawQuery.trim().toLowerCase();
	const results: SearchResult[] = [];

	if (!query) {
		results.push({
			key: 'guide-bali',
			name: 'Bali',
			type: 'Island',
			kind: 'guide',
			guideKey: 'bali',
		});
		for (const index of FEATURED_PLACES) {
			const place = places[index];
			results.push({
				key: `place-${place.id}`,
				name: place.name,
				type: 'Destination',
				kind: 'place',
				placeIndex: place.id,
			});
		}
		return results;
	}

	if (matches('Bali', query)) {
		results.push({
			key: 'guide-bali',
			name: 'Bali',
			type: 'Island',
			kind: 'guide',
			guideKey: 'bali',
		});
	}
	for (const key of guideOrder) {
		if (key === 'bali') continue;
		const guide = guides[key];
		if (matches(guide.title, query)) {
			results.push({
				key: `guide-${key}`,
				name: guide.title,
				type: 'Guide',
				kind: 'guide',
				guideKey: key,
			});
		}
	}
	for (let index = 0; index < towns.length; index++) {
		const town = towns[index];
		if (matches(town.name, query)) {
			results.push({
				key: `town-${index}`,
				name: town.name,
				type: 'Town',
				kind: 'town',
				townIndex: index,
			});
		}
	}
	for (const place of places) {
		if (matches(place.name, query)) {
			results.push({
				key: `place-${place.id}`,
				name: place.name,
				type: 'Destination',
				kind: 'place',
				placeIndex: place.id,
			});
		}
	}
	for (const region of searchRegions(query, 48)) {
		results.push({
			key: `region-${region.id}`,
			name: region.name,
			type: region.type,
			kind: 'region',
			region,
		});
	}
	return results;
}
