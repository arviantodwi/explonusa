export type GuideKey = 'bali' | 'diving' | 'temples' | 'shore' | 'walks' | 'quick' | 'quiet';

export interface Place {
	id: number;
	name: string;
	kind: 'photo' | 'landmark';
	/** Pen 1600x960 world coordinates. */
	x: number;
	y: number;
	regionId: number;
	area: string;
	tag: string;
	note: string;
	file?: string;
	src?: string;
	who?: string;
	rights?: string;
	page?: string;
}

export interface PhotoCredit {
	placeIndex: number;
	name: string;
	who: string;
	rights: string;
	page: string;
	license: string;
}

export interface Guide {
	key: GuideKey;
	title: string;
	ids: number[];
	copy: string;
}

export interface Town {
	name: string;
	x: number;
	y: number;
	regionId: number;
	type: 'Town' | 'City';
}

export interface IslandLabel {
	name: string;
	x: number;
	y: number;
}

export interface Pin {
	id: string;
	kind: 'photo' | 'featured-bali' | 'dot';
	placeIndex?: number;
	x: number;
	y: number;
	label: string;
}

const PHOTO_SOURCE = '/images/discovery';

export const places: Place[] = [
	{
		id: 0,
		name: 'Ulun Danu Beratan',
		kind: 'photo',
		x: 715.5,
		y: 623.2,
		regionId: 275,
		area: 'Tabanan, Bali',
		tag: 'Lakeside temple',
		note: 'At Lake Beratan, look for the tiered shrine reflected in the water. Start here in the early morning, before heading south to Jatiluwih.',
		file: 'ulun-danu-beratan',
		src: `${PHOTO_SOURCE}/ulun-danu-beratan.jpg`,
		who: 'Ferry Pepenk Hidayat',
		rights: 'CC BY-SA 4.0',
		page: 'https://commons.wikimedia.org/wiki/File:Pura_Ulun_Beratan,_Bali.jpg',
	},
	{
		id: 1,
		name: 'Jatiluwih Rice Terraces',
		kind: 'photo',
		x: 714.5,
		y: 626,
		regionId: 275,
		area: 'Tabanan, Bali',
		tag: 'Rice terrace walk',
		note: 'Walk beside the irrigation channels and watch the patterns of the rice fields change as the path winds downhill.',
		file: 'jatiluwih',
		src: `${PHOTO_SOURCE}/jatiluwih.jpg`,
		who: 'Paxson Woelber',
		rights: 'CC BY-SA 4.0',
		page: 'https://commons.wikimedia.org/wiki/File:Rice_fields_at_Jatiluwih._Bali,_Indonesia.JPG',
	},
	{
		id: 2,
		name: 'Tanah Lot',
		kind: 'photo',
		x: 713.2,
		y: 633.4,
		regionId: 275,
		area: 'Tabanan, Bali',
		tag: 'Sunset by the sea',
		note: 'End the day on the coast. From the shore, the temple forms a dark silhouette against the evening sky.',
		file: 'tanah-lot',
		src: `${PHOTO_SOURCE}/tanah-lot.jpg`,
		who: 'GeoffClarke',
		rights: 'CC BY-SA 3.0',
		page: 'https://commons.wikimedia.org/wiki/File:Sunset_at_Tanah_Lot_Temple.jpg',
	},
	{
		id: 3,
		name: 'Lake Toba',
		kind: 'photo',
		x: 231,
		y: 302,
		regionId: 40,
		area: 'Samosir, North Sumatra',
		tag: 'Volcanic lake',
		note: 'Start on Samosir Island. Follow the shore past lakeside villages or climb to a viewpoint to see the shape of the caldera.',
		file: 'lake-toba',
		src: `${PHOTO_SOURCE}/lake-toba.jpg`,
		who: 'Sophia Guevara',
		rights: 'CC BY-SA 4.0',
		page: 'https://commons.wikimedia.org/wiki/File:Panoramic_View_of_Lake_Toba_from_Holbung_Hill,_Samosir,_North_Sumatra.jpg',
	},
	{
		id: 4,
		name: 'Raja Ampat',
		kind: 'photo',
		x: 1161.9,
		y: 395.6,
		regionId: 511,
		area: 'Southwest Papua',
		tag: 'Reefs and lagoons',
		note: 'Look out across the limestone islands at Piaynemo. On the water, the narrow channels between the islands open into blue lagoons.',
		file: 'raja-ampat',
		src: `${PHOTO_SOURCE}/raja-ampat.jpg`,
		who: 'Rolandandika',
		rights: 'CC BY-SA 4.0',
		page: 'https://commons.wikimedia.org/wiki/File:Piaynemo_Raja_Ampat.jpg',
	},
	{
		id: 5,
		name: 'Padar Island',
		kind: 'photo',
		x: 845.2,
		y: 634.8,
		regionId: 307,
		area: 'East Nusa Tenggara',
		tag: 'Island lookout',
		note: 'Follow the ridge for a view of several bays at once. The pale sand stands out against the dark hills and blue water.',
		file: 'padar-island',
		src: `${PHOTO_SOURCE}/padar-island.jpg`,
		who: 'S fan21',
		rights: 'CC BY 4.0',
		page: 'https://commons.wikimedia.org/wiki/File:Padar.jpg',
	},
	{
		id: 6,
		name: 'Borobudur',
		kind: 'photo',
		x: 568.9,
		y: 603.5,
		regionId: 195,
		area: 'Magelang, Central Java',
		tag: 'Buddhist temple',
		note: 'Look across the bell-shaped stupas toward the hills of Central Java. Leave time for the stories carved into the lower galleries.',
		file: 'borobudur',
		src: `${PHOTO_SOURCE}/borobudur.jpg`,
		who: 'CEphoto, Uwe Aranas',
		rights: 'CC BY-SA 3.0',
		page: 'https://commons.wikimedia.org/wiki/File:Borobudur-Temple-Park_Indonesia_Stupas-of-Borobudur-02.jpg',
	},
	{
		id: 7,
		name: 'Bunaken',
		kind: 'photo',
		x: 998.5,
		y: 330.6,
		regionId: 382,
		area: 'Manado, North Sulawesi',
		tag: 'Coral reef',
		note: 'An island off the north coast of Sulawesi, known for its underwater walls. Watch for turtles over the coral gardens.',
		file: 'bunaken',
		src: `${PHOTO_SOURCE}/bunaken.jpg`,
		who: 'Matt Kieffer',
		rights: 'CC BY-SA 2.0',
		page: 'https://commons.wikimedia.org/wiki/File:Loggerhead_Sea_Turtle_in_blue_water_near_Alung_Banua_Reef.jpg',
	},
	{
		id: 8,
		name: 'Harau Valley',
		kind: 'landmark',
		x: 287,
		y: 382,
		regionId: 63,
		area: 'Lima Puluh Kota, West Sumatra',
		tag: 'Limestone valley',
		note: 'A green valley framed by high sandstone cliffs and waterfalls. Go early for soft light along the rice fields and the road into the canyon.',
	},
	{
		id: 9,
		name: 'Belitung',
		kind: 'landmark',
		x: 501,
		y: 462,
		regionId: 146,
		area: 'Bangka Belitung',
		tag: 'Granite beaches',
		note: 'Pale sand, clear shallows and rounded granite boulders shape the east coast. Hop between beaches by boat or stay for the evening tide.',
	},
	{
		id: 10,
		name: 'Tanjung Puting',
		kind: 'landmark',
		x: 620,
		y: 460,
		regionId: 329,
		area: 'Central Kalimantan',
		tag: 'Orangutan reserve',
		note: 'Travel by klotok boat up the river through peat swamp forest. Early morning and late afternoon are the best hours to watch for orangutans.',
	},
	{
		id: 11,
		name: 'Derawan',
		kind: 'landmark',
		x: 806.46,
		y: 311.23,
		regionId: 358,
		area: 'Berau, East Kalimantan',
		tag: 'Atoll islands',
		note: 'A small island chain with shallow reefs, seagrass and turtles. Give yourself calm water for snorkelling and a night on the island.',
	},
	{
		id: 12,
		name: 'Tana Toraja',
		kind: 'landmark',
		x: 854.68,
		y: 468.35,
		regionId: 416,
		area: 'South Sulawesi',
		tag: 'Highland culture',
		note: 'A highland landscape of rice terraces, tongkonan houses and cliffside burial sites. Take time to understand the ceremonies with a local guide.',
	},
	{
		id: 13,
		name: 'Wakatobi',
		kind: 'landmark',
		x: 975,
		y: 548.5,
		regionId: 429,
		area: 'Southeast Sulawesi',
		tag: 'Coral archipelago',
		note: 'Four main islands surrounded by extensive reefs. The clear water is best explored slowly, with surface intervals on the long white beaches.',
	},
	{
		id: 14,
		name: 'Baliem Valley',
		kind: 'landmark',
		x: 1418,
		y: 500,
		regionId: 501,
		area: 'Jayawijaya, Papua Highlands',
		tag: 'Dani valley',
		note: 'A high mountain valley of sweet potato gardens and Dani villages. Flights are weather-dependent, so keep a spare day in the plan.',
	},
	{
		id: 15,
		name: 'Cenderawasih Bay',
		kind: 'landmark',
		x: 1287,
		y: 453,
		regionId: 485,
		area: 'Teluk Wondama, West Papua',
		tag: 'Bay and reefs',
		note: 'A wide bay ringed by forested islands and coral reefs. Liveaboards reach the outer atolls, while the inner bay is quieter and sheltered.',
	},
];

export const placeByIndex = (index: number): Place | undefined => places[index];

export const guides: Record<GuideKey, Guide> = {
	bali: {
		key: 'bali',
		title: 'A day in Bali',
		ids: [0, 1, 2],
		copy: 'Start by the lake in Tabanan, walk through rice terraces, then catch the sunset at Tanah Lot.',
	},
	diving: {
		key: 'diving',
		title: 'Dive spots',
		ids: [7, 4],
		copy: 'For reef walls, start with Bunaken. For a trip through limestone islands and lagoons, explore Raja Ampat.',
	},
	temples: {
		key: 'temples',
		title: 'Temple trails',
		ids: [6, 0, 2],
		copy: 'Compare three settings, from the hills of Central Java to a lake and a sea cliff in Bali.',
	},
	shore: {
		key: 'shore',
		title: 'Island escapes',
		ids: [5, 4, 7],
		copy: 'Pick a ridge walk on Padar, a lagoon in Raja Ampat or a day in the water around Bunaken.',
	},
	walks: {
		key: 'walks',
		title: 'Scenic walks',
		ids: [1, 5, 3],
		copy: 'Follow the terraces at Jatiluwih, hike above Padar’s bays or look over Lake Toba from Samosir.',
	},
	quick: {
		key: 'quick',
		title: 'A shorter day in Bali',
		ids: [1, 2],
		copy: 'Skip the early start. Walk through the rice terraces after lunch and head to Tanah Lot for sunset.',
	},
	quiet: {
		key: 'quiet',
		title: 'Bali before lunch',
		ids: [0, 1],
		copy: 'Start beside Lake Beratan and take a slow walk through the terraces at Jatiluwih. Leave the afternoon open.',
	},
};

export const guideOrder: GuideKey[] = [
	'bali',
	'diving',
	'temples',
	'shore',
	'walks',
	'quick',
	'quiet',
];

export const towns: Town[] = [
	{ name: 'Singaraja', x: 713.3, y: 618.4, regionId: 281, type: 'Town' },
	{ name: 'Negara', x: 699.4, y: 625.6, regionId: 274, type: 'Town' },
	{ name: 'Ubud', x: 718.4, y: 630, regionId: 277, type: 'Town' },
	{ name: 'Denpasar', x: 716.9, y: 634.3, regionId: 282, type: 'City' },
	{ name: 'Amlapura', x: 728.6, y: 628.4, regionId: 280, type: 'Town' },
];

export const islandLabels: IslandLabel[] = [
	{ name: 'SUMATRA', x: 326, y: 408.125 },
	{ name: 'JAVA', x: 575, y: 634.125 },
	{ name: 'KALIMANTAN', x: 660, y: 381.125 },
	{ name: 'SULAWESI', x: 922, y: 442.125 },
	{ name: 'PAPUA', x: 1383, y: 540.125 },
];

export const pins: Pin[] = [
	{ id: 'pin-lake-toba', kind: 'photo', placeIndex: 3, x: 231, y: 302, label: 'Lake Toba' },
	{ id: 'pin-borobudur', kind: 'photo', placeIndex: 6, x: 568.9, y: 603.5, label: 'Borobudur' },
	{ id: 'pin-bunaken', kind: 'photo', placeIndex: 7, x: 998.5, y: 330.6, label: 'Bunaken' },
	{ id: 'pin-padar', kind: 'photo', placeIndex: 5, x: 845.2, y: 634.8, label: 'Padar Island' },
	{ id: 'pin-raja-ampat', kind: 'photo', placeIndex: 4, x: 1161.9, y: 395.6, label: 'Raja Ampat' },
	{ id: 'pin-bali', kind: 'featured-bali', x: 714, y: 626, label: 'Bali' },
	{ id: 'pin-harau', kind: 'dot', placeIndex: 8, x: 287, y: 382, label: 'Harau Valley' },
	{ id: 'pin-belitung', kind: 'dot', placeIndex: 9, x: 501, y: 462, label: 'Belitung' },
	{
		id: 'pin-tanjung-puting',
		kind: 'dot',
		placeIndex: 10,
		x: 620,
		y: 460,
		label: 'Tanjung Puting',
	},
	{ id: 'pin-derawan', kind: 'dot', placeIndex: 11, x: 806.46, y: 311.23, label: 'Derawan' },
	{
		id: 'pin-tana-toraja',
		kind: 'dot',
		placeIndex: 12,
		x: 854.68,
		y: 468.35,
		label: 'Tana Toraja',
	},
	{ id: 'pin-wakatobi', kind: 'dot', placeIndex: 13, x: 975, y: 548.5, label: 'Wakatobi' },
	{ id: 'pin-baliem', kind: 'dot', placeIndex: 14, x: 1418, y: 500, label: 'Baliem Valley' },
	{
		id: 'pin-cenderawasih',
		kind: 'dot',
		placeIndex: 15,
		x: 1287,
		y: 453,
		label: 'Cenderawasih Bay',
	},
];

export const photoCredits: PhotoCredit[] = places
	.filter((place) => place.kind === 'photo')
	.map((place) => {
		const version = place.rights?.split(' ').pop() ?? '4.0';
		const licenseKind = place.rights?.includes('SA') ? 'by-sa' : 'by';
		return {
			placeIndex: place.id,
			name: place.name,
			who: place.who ?? '',
			rights: place.rights ?? '',
			page: place.page ?? '',
			license: `https://creativecommons.org/licenses/${licenseKind}/${version}/`,
		};
	});

export const attribution = {
	boundaries:
		'BIG BATASWILAYAH, 12 June 2026, aggregated via Wilayah ID. Indicative display boundaries, not a legal survey.',
	neighbors: 'Natural Earth 1:10m admin 0 countries, cropped to the home view.',
	terrain: 'Terrain Tiles by Mapzen. SRTM and GMTED2010 courtesy of USGS. Global ETOPO1 from NOAA.',
	photos:
		'Photographs via Wikimedia Commons, cropped to fit. Licences and authors are listed below.',
	fonts: 'Manrope and Inter variable fonts, self-hosted via Fontsource (SIL Open Font License).',
};
