<script lang="ts">
	import { Popover } from 'bits-ui';
	import Icon from './Icon.svelte';
	import { discovery } from '$lib/state/discovery.svelte';

	const PX_PER_DEGREE_AT_HOME = 29.552;
	const KM_PER_DEGREE = 111.32;
	const RULER_MAX_WIDTH = 220;
	const DISTANCES = [500, 250, 200, 100, 50, 25, 20, 10, 5, 2, 1];

	let whereOpen = $state(false);

	const readout = $derived(discovery.activeReadout);

	const scale = $derived.by(() => {
		const view = discovery.mapView;
		if (!view)
			return {
				width: (500 * PX_PER_DEGREE_AT_HOME) / KM_PER_DEGREE,
				label: '500 km',
				distance: 500,
			};
		const pxPerKm = (PX_PER_DEGREE_AT_HOME * view.homeScale * view.camera.z) / KM_PER_DEGREE;
		const distance =
			DISTANCES.find((value) => value * pxPerKm <= RULER_MAX_WIDTH) ??
			DISTANCES[DISTANCES.length - 1];
		return {
			width: distance * pxPerKm,
			label: `${distance} km`,
			distance,
		};
	});

	function goWhere(action: 'home' | 'bali' | 'toba' | 'raja' | 'search'): void {
		whereOpen = false;
		if (action === 'home') discovery.fitIndonesia();
		else if (action === 'bali') discovery.showGuide('bali');
		else if (action === 'toba') discovery.showDetail(3);
		else if (action === 'raja') discovery.showDetail(4);
		else {
			discovery.dismiss();
			discovery.requestSearchFocus();
		}
	}
</script>

<div class="position-wrap" class:panel-open={discovery.panelOpen}>
	<div
		class="region-readout"
		class:visible={Boolean(readout)}
		aria-live="polite"
		aria-atomic="true"
	>
		{#if readout}
			<span class="readout-type">{readout.type} &nbsp;·&nbsp; {readout.sub}</span>
			<span class="readout-name">{readout.name}</span>
		{/if}
	</div>

	<div class="position">
		<Popover.Root bind:open={whereOpen}>
			<Popover.Trigger class="where-trigger" aria-label="Explore a place">
				<Icon name="earth" size={22} class="earth-icon" />
				<span class="where-label">Indonesia</span>
				<Icon name="down" size={17} class="chevron" />
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Content
					side="top"
					align="start"
					sideOffset={12}
					class="menu-panel where-menu"
					data-popover-content="where"
				>
					<h3>Explore a place</h3>
					<button type="button" class="menu-line" onclick={() => goWhere('home')}>
						<Icon name="globe" size={18} /><span>All of Indonesia</span>
					</button>
					<button type="button" class="menu-line" onclick={() => goWhere('bali')}>
						<Icon name="sunrise" size={18} /><span>Bali</span>
					</button>
					<button type="button" class="menu-line" onclick={() => goWhere('toba')}>
						<Icon name="map" size={18} /><span>Lake Toba</span>
					</button>
					<button type="button" class="menu-line" onclick={() => goWhere('raja')}>
						<Icon name="waves" size={18} /><span>Raja Ampat</span>
					</button>
					<button type="button" class="menu-line" onclick={() => goWhere('search')}>
						<Icon name="compass" size={18} /><span>Search places</span>
					</button>
				</Popover.Content>
			</Popover.Portal>
		</Popover.Root>

		<div class="scale" aria-label={`Scale: ${scale.label}`}>
			<div class="scale-bar" style:width={`${scale.width}px`}>
				<span class="scale-line"></span>
				<span class="tick start"></span>
				<span class="tick middle"></span>
				<span class="tick end"></span>
			</div>
			<span class="scale-label">{scale.label}</span>
		</div>
	</div>
</div>

<style>
	.position-wrap {
		position: absolute;
		left: calc(var(--inset-side) + 4px);
		bottom: calc(var(--bottom-inset) + 14px);
		z-index: var(--z-tools);
		width: 252px;
		pointer-events: none;
		transition:
			left var(--dur-readout) cubic-bezier(0.22, 0.8, 0.24, 1),
			opacity var(--dur-readout) ease,
			visibility var(--dur-readout) ease;
	}

	.position-wrap.panel-open {
		left: calc(var(--inset-side) + clamp(370px, 26vw, 412px) + 20px);
	}

	.position {
		display: flex;
		flex-direction: column;
		gap: 27px;
		width: 252px;
	}

	.region-readout {
		position: absolute;
		left: 0;
		bottom: calc(100% + 16px);
		display: flex;
		flex-direction: column;
		gap: 5px;
		max-width: min(360px, 80vw);
		opacity: 0;
		visibility: hidden;
		transform: translateY(10px);
		text-shadow:
			0 2px 12px rgb(2 9 22 / 95%),
			0 1px 3px rgb(0 0 0 / 85%);
		transition:
			opacity var(--dur-readout) ease,
			transform var(--dur-readout) cubic-bezier(0.22, 0.8, 0.24, 1),
			visibility var(--dur-readout) ease;
	}

	.region-readout.visible {
		opacity: 1;
		visibility: visible;
		transform: translateY(0);
	}

	.readout-type {
		color: var(--icon-suggestion);
		font-family: var(--font-ui);
		font-size: 11.5px;
		font-weight: 600;
		letter-spacing: 0.14em;
		line-height: 1.2;
		text-transform: uppercase;
	}

	.readout-name {
		color: var(--text-primary);
		font-family: var(--font-display);
		font-size: clamp(24px, 2vw, 30px);
		font-weight: 600;
		letter-spacing: -0.8px;
		line-height: 1.08;
	}

	:global(.position .where-trigger) {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: 24px;
		padding: 0;
		color: var(--text-primary);
		pointer-events: auto;
		border-radius: 8px;
		text-shadow: 0 1px 10px rgb(0 7 20 / 72%);
		transition: color var(--dur-hover) ease;
	}

	:global(.position .where-trigger:hover) {
		color: var(--brand-sea-mist);
	}

	:global(.position .earth-icon) {
		flex: none;
		color: #abeefc;
	}

	.where-label {
		font-family: var(--font-ui);
		font-size: 19px;
		font-weight: 550;
		letter-spacing: -0.5px;
		line-height: 1.26;
		white-space: nowrap;
	}

	:global(.position .chevron) {
		margin-left: 4px;
		color: var(--text-placeholder);
	}

	.scale {
		display: flex;
		align-items: flex-start;
		gap: 14px;
		height: 24px;
		color: var(--text-placeholder);
	}

	.scale-bar {
		position: relative;
		flex: none;
		height: 24px;
		min-width: 30px;
		max-width: 220px;
		transition: width var(--dur-zoom) ease;
	}

	.scale-line {
		position: absolute;
		left: 0;
		top: 15px;
		right: 0;
		height: 1px;
		background: var(--map-scale);
		opacity: 0.9;
	}

	.tick {
		position: absolute;
		top: 9px;
		width: 1px;
		height: 7px;
		background: var(--map-scale);
		opacity: 0.9;
	}

	.tick.start {
		left: 0;
	}

	.tick.middle {
		left: 50%;
	}

	.tick.end {
		right: 0;
	}

	.scale-label {
		padding-top: 3px;
		color: var(--text-placeholder);
		font-family: var(--font-ui);
		font-size: 12px;
		font-weight: 450;
		line-height: 1.26;
		white-space: nowrap;
		text-shadow: 0 1px 8px rgb(0 7 20 / 72%);
	}

	:global(.where-menu) {
		width: 244px;
	}

	:global(.where-menu) h3 {
		margin: 4px 8px 8px;
		color: var(--text-placeholder);
		font-family: var(--font-ui);
		font-size: 11.5px;
		font-weight: 600;
		letter-spacing: 0.12em;
		line-height: 1.2;
		text-transform: uppercase;
	}

	.menu-line {
		display: flex;
		align-items: center;
		gap: 11px;
		width: 100%;
		min-height: 40px;
		padding: 0 9px;
		border-radius: var(--radius-inset);
		color: var(--text-suggestion);
		font-family: var(--font-ui);
		font-size: 13.5px;
		font-weight: 500;
		letter-spacing: -0.1px;
		text-align: left;
		transition:
			background var(--dur-hover) ease,
			color var(--dur-hover) ease;
	}

	.menu-line span {
		flex: 1;
	}

	.menu-line :global(svg) {
		color: var(--icon-suggestion);
	}

	.menu-line:hover {
		background: rgb(126 181 253 / 16%);
		color: var(--text-primary);
	}

	@media (max-width: 1000px) and (min-width: 821px) {
		.position-wrap.panel-open {
			left: calc(var(--inset-side) + clamp(370px, 26vw, 412px) + 12px);
		}

		.position-wrap.panel-open .scale {
			display: none;
		}
	}

	@media (max-width: 820px) {
		.position-wrap {
			left: 22px;
			bottom: 186px;
		}

		.position-wrap.panel-open {
			left: 22px;
			opacity: 0;
			visibility: hidden;
		}

		.scale {
			display: none;
		}

		.region-readout {
			bottom: calc(100% + 8px);
		}

		.readout-name {
			font-size: 24px;
		}

		.where-label {
			font-size: 17px;
		}
	}
</style>
