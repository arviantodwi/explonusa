<script lang="ts">
	import { onMount } from 'svelte';
	import { createMap, type MapEngine } from '$lib/engine';
	import { pickRegionByGeometry } from '$lib/data/regions';
	import { discovery } from '$lib/state/discovery.svelte';
	import Navigation from './Navigation.svelte';
	import IslandLabels from './IslandLabels.svelte';
	import PlacePins from './PlacePins.svelte';
	import TownLabels from './TownLabels.svelte';
	import GuideRoute from './GuideRoute.svelte';
	import ExploreDock from './ExploreDock.svelte';
	import Panel from './Panel.svelte';
	import MapTools from './MapTools.svelte';
	import MapPosition from './MapPosition.svelte';
	import CreditsButton from './CreditsButton.svelte';
	import Toast from './Toast.svelte';

	let canvasEl: HTMLCanvasElement | undefined = $state();
	let engine: MapEngine | null = null;

	const pinScale = $derived(
		discovery.mapView ? Math.min(Math.sqrt(Math.max(0, discovery.mapView.homeScale)), 1.2) : 1,
	);
	const cameraAttr = $derived(
		discovery.mapView
			? `${discovery.mapView.camera.x.toFixed(4)},${discovery.mapView.camera.y.toFixed(4)},${discovery.mapView.camera.z.toFixed(4)}`
			: '',
	);
	const homeScaleAttr = $derived(discovery.mapView ? discovery.mapView.homeScale.toFixed(4) : '');
	const zoomModeAttr = $derived(discovery.mapView?.zoomMode ?? 'responsive');
	const definitionAttr = $derived(
		discovery.mapView?.definition !== undefined
			? discovery.mapView.definition.toFixed(7)
			: '0.0000000',
	);
	const fieldSourceAttr = $derived(discovery.mapView?.fieldSource ?? 'home');
	const fieldZAttr = $derived(
		discovery.mapView?.fieldZ !== undefined ? discovery.mapView.fieldZ.toFixed(4) : '1.0000',
	);
	const fieldRevisionAttr = $derived(String(discovery.mapView?.fieldRevision ?? 0));
	const fieldRectAttr = $derived(
		(discovery.mapView?.fieldRect ?? [0, -64.8, 1920, 1152])
			.map((value) => value.toFixed(3))
			.join(','),
	);
	const terrainSourceAttr = $derived(discovery.mapView?.terrainSource ?? 'overview');
	const terrainZAttr = $derived(String(discovery.mapView?.terrainZ ?? 0));
	const terrainStepAttr = $derived(
		discovery.mapView?.terrainStep !== undefined
			? discovery.mapView.terrainStep.toFixed(6)
			: '1.000000',
	);
	const fieldAcceptedAttr = $derived(String(discovery.mapView?.fieldAccepted ?? 0));
	const fieldRequestedAttr = $derived(String(discovery.mapView?.fieldRequested ?? 0));
	const staleRepliesAttr = $derived(String(discovery.mapView?.staleMaskReplies ?? 0));
	const reducedMotionAttr = $derived(String(discovery.mapView?.reducedMotion ?? false));
	const stillTimeAttr = $derived(
		discovery.mapView?.stillTime !== undefined ? discovery.mapView.stillTime.toFixed(4) : '0.0000',
	);
	const resolveAttr = $derived(
		discovery.mapView?.resolve !== undefined ? discovery.mapView.resolve.toFixed(4) : '1.0000',
	);
	const priorActiveAttr = $derived(String(discovery.mapView?.priorActive ?? false));
	const detailAcceptedAttr = $derived(String(discovery.mapView?.detailAccepted ?? 0));
	const workerMidAttr = $derived(discovery.mapView?.workerMid ?? 'idle');
	const terrainErrorAttr = $derived(discovery.mapView?.terrainError ?? '');
	const workerErrorAttr = $derived(discovery.mapView?.workerError ?? '');
	const workerRejectedAttr = $derived(String(discovery.mapView?.workerRejected ?? 0));
	const workerRestartsAttr = $derived(String(discovery.mapView?.workerRestarts ?? 0));

	onMount(() => {
		if (!canvasEl) return;
		const map = createMap(canvasEl, {
			assetBase: `${import.meta.env.BASE_URL}shaders/textures`,
			pickFallback: pickRegionByGeometry,
			onHover: (hit) => discovery.onHover(hit),
			onSelect: (hit) => discovery.onMapSelect(hit),
			onView: (view) => discovery.onView(view),
			onReady: () => discovery.onReady(),
			onContextLost: () => discovery.onContextLost(),
			onError: (error) => discovery.onError(error),
		});
		engine = map;
		discovery.setEngine(map);
		if (discovery.selected) map.setSelected(discovery.selected);
		if (import.meta.env.DEV) {
			const devWindow = window as unknown as {
				__explonusaMap?: MapEngine;
				__explonusaTileCache?: {
					disable: () => void;
					disablePrefetch: () => void;
					setBudget: (mb: number) => void;
					stats: () => ReturnType<MapEngine['getTileCacheStats']>;
				};
			};
			devWindow.__explonusaMap = map;
			devWindow.__explonusaTileCache = {
				disable: () => map.setTileCacheEnabled(false),
				disablePrefetch: () => map.setTilePrefetchEnabled(false),
				setBudget: (mb: number) => map.setTileCacheBudgetBytes(Math.max(0, mb) * 1024 * 1024),
				stats: () => map.getTileCacheStats(),
			};
		}
		map.ready.catch(() => undefined);
		return () => {
			if (import.meta.env.DEV) {
				const devWindow = window as unknown as {
					__explonusaMap?: MapEngine;
					__explonusaTileCache?: unknown;
				};
				delete devWindow.__explonusaMap;
				delete devWindow.__explonusaTileCache;
			}
			discovery.setEngine(null);
			engine = null;
			map.destroy();
		};
	});

	function handleWindowKeydown(event: KeyboardEvent): void {
		if (event.defaultPrevented) return;
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		const target = event.target as HTMLElement | null;
		if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
		if (!engine) return;

		if (event.key === 'Escape') {
			if (document.querySelector('[data-popover-content]')) return;
			if (discovery.escape()) event.preventDefault();
			return;
		}
		if (event.key === 'Home') {
			event.preventDefault();
			discovery.fitIndonesia();
			return;
		}
		if (event.key === '+' || event.key === '=') {
			event.preventDefault();
			discovery.zoomBy(1.8);
			return;
		}
		if (event.key === '-') {
			event.preventDefault();
			discovery.zoomBy(1 / 1.8);
			return;
		}
		const index = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].indexOf(event.key);
		if (index >= 0) {
			event.preventDefault();
			const dx = [-0.16, 0.16, 0, 0][index];
			const dy = [0, 0, -0.16, 0.16][index];
			discovery.panByViewport(dx, dy);
		}
	}
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<main
	class="explore"
	class:panel-open={discovery.panelOpen}
	data-map-ready={discovery.mapReady}
	data-camera={cameraAttr}
	data-home-scale={homeScaleAttr}
	data-zoom-mode={zoomModeAttr}
	data-definition={definitionAttr}
	data-field-source={fieldSourceAttr}
	data-field-z={fieldZAttr}
	data-field-revision={fieldRevisionAttr}
	data-field-rect={fieldRectAttr}
	data-terrain-source={terrainSourceAttr}
	data-terrain-z={terrainZAttr}
	data-terrain-step={terrainStepAttr}
	data-field-accepted={fieldAcceptedAttr}
	data-field-requested={fieldRequestedAttr}
	data-stale-mask-replies={staleRepliesAttr}
	data-reduced-motion={reducedMotionAttr}
	data-still-time={stillTimeAttr}
	data-resolve={resolveAttr}
	data-prior-active={priorActiveAttr}
	data-detail-accepted={detailAcceptedAttr}
	data-worker-mid={workerMidAttr}
	data-terrain-error={terrainErrorAttr}
	data-worker-error={workerErrorAttr}
	data-worker-rejected={workerRejectedAttr}
	data-worker-restarts={workerRestartsAttr}
	style={`--pin-scale: ${pinScale.toFixed(5)}`}
>
	<canvas
		bind:this={canvasEl}
		class="map"
		tabindex="0"
		aria-label="Indonesia map. Hover to reveal a regency or city. Click to focus, drag to pan, scroll to zoom. Press slash to search or Home to reset."
	></canvas>

	<div class="ambient" aria-hidden="true">
		<div class="dawn"></div>
		<div class="ocean-depth"></div>
	</div>

	<div class="feature-layer">
		<IslandLabels />
		<PlacePins />
		<TownLabels />
		<GuideRoute />
	</div>

	<Navigation />

	{#if discovery.panelOpen}
		<Panel />
	{:else}
		<ExploreDock />
	{/if}

	<MapTools />
	<MapPosition />
	<CreditsButton />
	<Toast />

	{#if !discovery.mapReady && !discovery.mapError}
		<div class="map-status" role="status">Loading Indonesia…</div>
	{:else if discovery.mapError}
		<div class="map-status error" role="alert">
			<p>The map could not load.</p>
			<p class="detail">{discovery.mapError}</p>
			<p class="detail">Open it in a browser with WebGL enabled.</p>
		</div>
	{/if}
</main>

<style>
	.explore {
		position: relative;
		width: 100vw;
		height: 100vh;
		height: 100dvh;
		min-height: 100svh;
		overflow: hidden;
		background: var(--brand-midnight);
		isolation: isolate;
	}

	.map {
		position: absolute;
		inset: 0;
		display: block;
		width: 100%;
		height: 100%;
		touch-action: none;
		outline: none;
		background: var(--brand-midnight);
		-webkit-tap-highlight-color: transparent;
	}

	.map:focus-visible {
		box-shadow: inset 0 0 0 1px rgb(178 221 253 / 55%);
	}

	.ambient {
		position: absolute;
		inset: 0;
		z-index: 0;
		overflow: hidden;
		pointer-events: none;
	}

	.dawn {
		position: absolute;
		inset: 0 0 auto;
		height: clamp(130px, 20.2vh, 194px);
		background: linear-gradient(
			180deg,
			rgb(4 10 21 / 100%) 0%,
			rgb(4 10 21 / 96.5%) 21%,
			rgb(4 10 21 / 61%) 54%,
			rgb(4 10 21 / 0%) 100%
		);
	}

	.ocean-depth {
		position: absolute;
		inset: auto 0 0;
		height: clamp(130px, 24vh, 230px);
		background: linear-gradient(
			180deg,
			rgb(4 10 21 / 0%) 0%,
			rgb(4 10 21 / 57.6%) 36%,
			rgb(4 10 21 / 91.8%) 72%,
			rgb(4 10 21 / 100%) 100%
		);
	}

	.feature-layer {
		position: absolute;
		inset: 0;
		z-index: var(--z-features);
		overflow: hidden;
		pointer-events: none;
	}

	.map-status {
		position: absolute;
		top: 49%;
		left: 50%;
		z-index: var(--z-panel);
		max-width: min(450px, calc(100vw - 48px));
		transform: translate(-50%, -50%);
		color: var(--text-placeholder);
		font-family: var(--font-ui);
		font-size: 14px;
		font-weight: 500;
		letter-spacing: -0.05px;
		text-align: center;
		pointer-events: none;
		text-shadow: 0 1px 12px rgb(0 5 16 / 80%);
	}

	.map-status.error {
		padding: 18px 22px;
		border: 1px solid var(--line-control);
		border-radius: var(--radius-card);
		background: rgb(10 25 45 / 92%);
		color: var(--text-primary);
		pointer-events: auto;
	}

	.map-status .detail {
		margin-top: 6px;
		color: var(--text-placeholder);
		font-size: 12.5px;
		line-height: 1.45;
		word-break: break-word;
	}

	@media (min-width: 821px) {
		.dawn {
			height: 20.2vh;
		}

		.ocean-depth {
			height: 24vh;
		}
	}

	@media (max-height: 650px) and (min-width: 821px) {
		.dawn {
			height: 100px;
		}

		.ocean-depth {
			height: 130px;
		}
	}
</style>
