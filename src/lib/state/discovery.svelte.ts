import {
	WORLD_HEIGHT,
	WORLD_WIDTH,
	worldToScreen,
	type Inset,
	type MapEngine,
	type MapView,
	type RegionHit,
} from '$lib/engine';
import { places, guides, towns, type GuideKey, type Town } from '$lib/data/places';
import { regionById, type Region } from '$lib/data/regions';
import type { SearchResult } from '$lib/data/search';

export type PanelMode = '' | 'guide' | 'detail' | 'saved' | 'trips' | 'unmatched';
export type DetailReturn = 'home' | 'guide' | 'saved';

export interface Readout {
	name: string;
	type: string;
	sub: string;
}

function readStore<T>(key: string, fallback: T): T {
	if (typeof window === 'undefined') return fallback;
	try {
		const raw = window.localStorage.getItem(`explonusa.${key}`);
		return raw ? (JSON.parse(raw) as T) : fallback;
	} catch {
		return fallback;
	}
}

function writeStore(key: string, value: unknown): void {
	if (typeof window === 'undefined') return;
	try {
		window.localStorage.setItem(`explonusa.${key}`, JSON.stringify(value));
	} catch {
		// Storage can be disabled; the session still works in memory.
	}
}

function bboxOfPlaceIds(ids: number[], padding: number): [number, number, number, number] {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const id of ids) {
		const place = places[id];
		if (!place) continue;
		minX = Math.min(minX, place.x);
		minY = Math.min(minY, place.y);
		maxX = Math.max(maxX, place.x);
		maxY = Math.max(maxY, place.y);
	}
	if (!Number.isFinite(minX)) return [0, 0, WORLD_WIDTH, WORLD_HEIGHT];
	return [minX - padding, minY - padding, maxX - minX + padding * 2, maxY - minY + padding * 2];
}

class DiscoveryState {
	hovered = $state<RegionHit | null>(null);
	selected = $state<RegionHit | null>(null);
	searchQuery = $state('');
	mapView = $state<MapView | null>(null);
	mapReady = $state(false);
	mapError = $state<string | null>(null);

	mode = $state<PanelMode>('');
	guideKey = $state<GuideKey | null>(null);
	currentPlace = $state(-1);
	townIndex = $state(-1);
	sequence = $state<number[]>([]);
	highlightedStop = $state(-1);
	priorPage = $state<DetailReturn>('home');
	priorGuideKey = $state<GuideKey | null>(null);

	saved = $state<number[]>([]);
	trips = $state<GuideKey[]>([]);
	layers = $state<{ places: boolean; labels: boolean }>({ places: true, labels: true });
	toast = $state('');
	askFocusTick = $state(0);
	searchFocusTick = $state(0);

	private engine: MapEngine | null = null;
	private toastTimer: number | null = null;

	constructor() {
		const saved = readStore<unknown>('saved', []);
		if (Array.isArray(saved)) {
			this.saved = saved.filter(
				(value): value is number =>
					typeof value === 'number' &&
					Number.isInteger(value) &&
					value >= 0 &&
					value < places.length,
			);
		}
		const trips = readStore<unknown>('trips', []);
		if (Array.isArray(trips)) {
			this.trips = trips.filter(
				(value): value is GuideKey => typeof value === 'string' && value in guides,
			);
		}
	}

	setEngine(engine: MapEngine | null): void {
		this.engine = engine;
	}

	get panelOpen(): boolean {
		return this.mode !== '';
	}

	get activeHit(): RegionHit | null {
		return this.selected ?? this.hovered;
	}

	get activeReadout(): Readout | null {
		if (this.townIndex >= 0) {
			const town = towns[this.townIndex];
			if (town) return { name: town.name, type: town.type, sub: 'Bali' };
		}
		const hit = this.activeHit;
		if (!hit) return null;
		const region = regionById.get(hit.regionId);
		if (!region) return null;
		return { name: region.shortName, type: region.type, sub: `Kode ${region.code}` };
	}

	get currentGuide() {
		return this.guideKey ? guides[this.guideKey] : null;
	}

	get detailPlace() {
		if (this.mode !== 'detail' || this.currentPlace < 0) return null;
		return places[this.currentPlace] ?? null;
	}

	project(x: number, y: number): { x: number; y: number; visible: boolean } {
		const view = this.mapView;
		if (!view) return { x: -9999, y: -9999, visible: false };
		const point = worldToScreen(view, x, y);
		const visible =
			point.x >= -120 &&
			point.x <= view.width + 120 &&
			point.y >= -100 &&
			point.y <= view.height + 100;
		return { x: point.x, y: point.y, visible };
	}

	onView(view: MapView): void {
		this.mapView = view;
	}

	onHover(hit: RegionHit | null): void {
		this.hovered = hit;
	}

	onReady(): void {
		this.mapReady = true;
		this.mapError = null;
	}

	onError(error: Error): void {
		this.mapError = error.message;
		this.mapReady = false;
	}

	notify(message: string): void {
		this.toast = message;
		if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
		this.toastTimer = window.setTimeout(() => {
			this.toast = '';
			this.toastTimer = null;
		}, 2200);
	}

	requestAskFocus(): void {
		this.askFocusTick += 1;
	}

	requestSearchFocus(): void {
		this.searchFocusTick += 1;
	}

	focusInset(): Inset {
		if (typeof window === 'undefined') return { top: 96, right: 112, bottom: 130, left: 72 };
		const w = window.innerWidth;
		const h = window.innerHeight;
		const panelOpen = this.panelOpen;
		if (w <= 820) {
			if (panelOpen) {
				const sheet = Math.min(390, h * 0.46);
				return { top: 88, right: 20, bottom: sheet + 24, left: 20 };
			}
			return { top: 88, right: 76, bottom: 190, left: 20 };
		}
		const insetSide = Math.min(64, Math.max(32, w * 0.02));
		if (panelOpen) {
			const panelWidth = Math.min(412, Math.max(370, w * 0.26));
			return {
				top: 96,
				right: 96,
				bottom: 110,
				left: Math.min(w * 0.48, insetSide + panelWidth + 20),
			};
		}
		return { top: 96, right: 112, bottom: 130, left: 72 };
	}

	private closePanelState(): void {
		this.mode = '';
		this.guideKey = null;
		this.currentPlace = -1;
		this.sequence = [];
		this.highlightedStop = -1;
		this.priorPage = 'home';
		this.priorGuideKey = null;
	}

	private applySelected(hit: RegionHit | null): void {
		this.selected = hit;
		this.engine?.setSelected(hit);
	}

	clearSelection(): void {
		this.applySelected(null);
		this.townIndex = -1;
	}

	dismiss(): void {
		this.closePanelState();
		this.townIndex = -1;
	}

	fitIndonesia(): void {
		this.closePanelState();
		this.townIndex = -1;
		this.hovered = null;
		this.applySelected(null);
		this.engine?.clearHover();
		this.engine?.flyHome(740);
	}

	zoomBy(factor: number): void {
		this.engine?.zoomBy(factor, { ms: 250 });
	}

	panByViewport(dx: number, dy: number): void {
		this.engine?.panByViewport(dx, dy, 200);
	}

	onMapSelect(hit: RegionHit | null): void {
		this.closePanelState();
		this.townIndex = -1;
		if (!hit) {
			if (this.selected) this.applySelected(null);
			return;
		}
		if (this.selected && this.selected.regionId === hit.regionId) {
			this.applySelected(null);
			return;
		}
		this.applySelected({ regionId: hit.regionId, island: hit.island });
		const region = regionById.get(hit.regionId);
		if (region) this.flyToRegion(region, 560);
	}

	flyToRegion(region: Region, ms = 620, island?: number): void {
		this.applySelected({ regionId: region.id, island: island ?? region.island });
		this.engine?.focusBounds(region.bbox, {
			inset: this.focusInset(),
			ms,
			padding: 28,
		});
	}

	selectRegion(region: Region, options: { closePanel?: boolean; ms?: number } = {}): void {
		if (options.closePanel ?? true) this.closePanelState();
		this.townIndex = -1;
		this.selected = { regionId: region.id, island: region.island };
		this.engine?.setSelected(this.selected);
		if (options.closePanel ?? true) this.sequence = [];
		this.engine?.focusBounds(region.bbox, {
			inset: this.focusInset(),
			ms: options.ms ?? 620,
			padding: 28,
		});
	}

	showGuide(key: GuideKey): void {
		const guide = guides[key];
		if (!guide) return;
		this.closePanelState();
		this.townIndex = -1;
		this.mode = 'guide';
		this.guideKey = key;
		this.sequence = [...guide.ids];
		this.highlightedStop = -1;
		const baliOnly = guide.ids.every((id) => id < 3);
		if (baliOnly) {
			const region = regionById.get(275);
			if (region) {
				this.applySelected({ regionId: region.id, island: region.island });
				const bbox = bboxOfPlaceIds(guide.ids, 20);
				this.engine?.focusBounds(bbox, {
					inset: this.focusInset(),
					ms: 1120,
					padding: 20,
				});
			}
		} else {
			this.applySelected(null);
			this.engine?.flyHome(750);
		}
	}

	showDetail(index: number): void {
		const place = places[index];
		if (!place) return;
		let priorPage: DetailReturn = 'home';
		let priorGuideKey: GuideKey | null = null;
		if (this.mode === 'detail') {
			priorPage = this.priorPage;
			priorGuideKey = this.priorGuideKey;
		} else if (this.mode === 'guide' && this.guideKey) {
			priorPage = 'guide';
			priorGuideKey = this.guideKey;
		} else if (this.mode === 'saved') {
			priorPage = 'saved';
		}
		this.mode = 'detail';
		this.guideKey = null;
		this.currentPlace = index;
		this.priorPage = priorPage;
		this.priorGuideKey = priorGuideKey;
		this.sequence = [index];
		this.highlightedStop = -1;
		this.townIndex = -1;
		const region = regionById.get(place.regionId);
		if (region) {
			const hit = { regionId: region.id, island: region.island };
			this.applySelected(hit);
		}
		this.engine?.focusPoint(place.x, place.y, place.kind === 'photo' ? 8 : 6.5, {
			inset: this.focusInset(),
			ms: 790,
		});
	}

	detailBack(): void {
		if (this.priorPage === 'guide' && this.priorGuideKey) {
			this.showGuide(this.priorGuideKey);
		} else if (this.priorPage === 'saved') {
			this.library('saved');
		} else {
			this.fitIndonesia();
		}
	}

	library(tab: 'saved' | 'trips'): void {
		this.closePanelState();
		this.mode = tab;
		this.currentPlace = -1;
		this.sequence = tab === 'saved' ? [...this.saved] : [];
		this.highlightedStop = -1;
		this.townIndex = -1;
		this.applySelected(null);
		this.engine?.flyHome(640);
	}

	visitTown(index: number): void {
		const town: Town | undefined = towns[index];
		if (!town) return;
		this.closePanelState();
		const region = regionById.get(town.regionId);
		if (region) {
			this.applySelected({ regionId: region.id, island: region.island });
		}
		this.townIndex = index;
		this.engine?.focusPoint(town.x, town.y, 8, {
			inset: this.focusInset(),
			ms: 820,
		});
	}

	nextTown(): void {
		const current = this.townIndex;
		const next = towns[(current + 1 + towns.length) % towns.length];
		this.visitTown(towns.indexOf(next));
	}

	isSaved(index: number): boolean {
		return this.saved.includes(index);
	}

	isTrip(key: GuideKey): boolean {
		return this.trips.includes(key);
	}

	toggleSaved(index: number): void {
		if (!places[index]) return;
		const exists = this.saved.includes(index);
		this.saved = exists ? this.saved.filter((value) => value !== index) : [...this.saved, index];
		writeStore('saved', this.saved);
		this.notify(exists ? 'Removed from Saved' : 'Saved to your places');
	}

	addTrip(key: GuideKey): void {
		if (!(key in guides) || this.trips.includes(key)) return;
		this.trips = [key, ...this.trips];
		writeStore('trips', this.trips);
		this.notify('Added to My trips');
	}

	removeTrip(key: GuideKey): void {
		this.trips = this.trips.filter((value) => value !== key);
		writeStore('trips', this.trips);
	}

	toggleTrip(key: GuideKey): void {
		if (this.trips.includes(key)) {
			this.library('trips');
		} else {
			this.addTrip(key);
		}
	}

	toggleLayer(key: 'places' | 'labels'): void {
		this.layers = { ...this.layers, [key]: !this.layers[key] };
	}

	highlightStop(index: number): void {
		this.highlightedStop = index;
	}

	surprise(): void {
		const candidates = places.filter(
			(place) => place.kind === 'photo' && place.id !== this.currentPlace,
		);
		const pick = candidates[Math.floor(Math.random() * candidates.length)];
		if (pick) this.showDetail(pick.id);
	}

	ask(value: string): void {
		const q = value.trim().toLowerCase();
		if (!q) {
			this.requestAskFocus();
			this.notify('Try “A day in Bali”');
			return;
		}
		if (this.mode === 'guide' && this.guideKey && /save|add.*trip/.test(q)) {
			this.toggleTrip(this.guideKey);
			return;
		}
		if (/shorter|less time|skip|later start|afternoon/.test(q)) return this.showGuide('quick');
		if (/mornings?|quiet|half day|early/.test(q)) return this.showGuide('quiet');
		if (/surprise|random/.test(q)) return this.surprise();

		const place = places.find((candidate) => {
			const name = candidate.name.toLowerCase();
			if (q.includes(name)) return true;
			const first = name.split(' ')[0];
			return first.length >= 4 && q.includes(first);
		});
		if (place) return this.showDetail(place.id);
		if (/rice|paddy|jatiluwih/.test(q)) return this.showDetail(1);
		if (/beratan|ulun|bratan/.test(q)) return this.showDetail(0);
		if (/div(e|ing)|snorke|reef|turtle/.test(q)) return this.showGuide('diving');
		if (/beach|coast|islands|lagoon/.test(q)) return this.showGuide('shore');
		if (/walk|hik|trek/.test(q)) return this.showGuide('walks');
		if (/temple|heritage|cultur/.test(q)) return this.showGuide('temples');
		if (/bali|tabanan|day trip/.test(q)) return this.showGuide('bali');
		if (/saved|bookmark/.test(q)) return this.library('saved');
		if (/my trips/.test(q)) return this.library('trips');

		const townIndex = towns.findIndex((town) => q.includes(town.name.toLowerCase()));
		if (townIndex >= 0) return this.visitTown(townIndex);

		const region = [...regionById.values()]
			.filter((candidate) => {
				const shortName = candidate.shortName.toLowerCase();
				return (
					shortName.length > 2 &&
					(q.includes(shortName) || q.includes(candidate.name.toLowerCase()))
				);
			})
			.sort((a, b) => b.shortName.length - a.shortName.length)[0];
		if (region) {
			this.closePanelState();
			this.townIndex = -1;
			this.selected = { regionId: region.id, island: region.island };
			this.engine?.setSelected(this.selected);
			this.engine?.focusBounds(region.bbox, {
				inset: this.focusInset(),
				ms: 620,
				padding: 28,
			});
			return;
		}

		this.mode = 'unmatched';
		this.guideKey = null;
		this.currentPlace = -1;
		this.sequence = [];
		this.highlightedStop = -1;
		this.townIndex = -1;
		this.priorPage = 'home';
		this.priorGuideKey = null;
	}

	activateSearchResult(result: SearchResult): void {
		switch (result.kind) {
			case 'guide':
				this.showGuide(result.guideKey);
				break;
			case 'place':
				this.showDetail(result.placeIndex);
				break;
			case 'town':
				this.visitTown(result.townIndex);
				break;
			case 'region':
				this.selectRegion(result.region);
				break;
		}
	}

	/** Escape hierarchy: detail back, panel dismiss, then selection clear. */
	escape(): boolean {
		if (this.mode === 'detail') {
			this.detailBack();
			return true;
		}
		if (this.mode) {
			this.dismiss();
			return true;
		}
		if (this.selected) {
			this.clearSelection();
			return true;
		}
		return false;
	}
}

export const discovery = new DiscoveryState();
