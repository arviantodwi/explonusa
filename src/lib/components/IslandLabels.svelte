<script lang="ts">
	import { discovery } from '$lib/state/discovery.svelte';
	import { islandLabels } from '$lib/data/places';

	const placed = $derived(
		discovery.layers.labels
			? islandLabels.map((label) => ({ ...label, screen: discovery.project(label.x, label.y) }))
			: [],
	);
	const faded = $derived((discovery.mapView?.camera.z ?? 1) > 4.1);
</script>

<div class="island-labels" class:faded aria-hidden={!discovery.layers.labels}>
	{#each placed as label (label.name)}
		{#if label.screen.visible}
			<span
				class="island-label label-{label.name.toLowerCase()}"
				style:left={`${label.screen.x}px`}
				style:top={`${label.screen.y}px`}
				data-island-label={label.name}>{label.name}</span
			>
		{/if}
	{/each}
</div>

<style>
	.island-labels {
		position: absolute;
		inset: 0;
		z-index: var(--z-features);
		overflow: hidden;
		pointer-events: none;
		transition: opacity var(--dur-readout) ease;
	}

	.island-labels.faded {
		opacity: 0;
	}

	.island-label {
		position: absolute;
		transform: translate(-50%, -50%);
		padding-left: 0.22em;
		color: var(--map-island);
		font-family: var(--font-ui);
		font-size: clamp(8.5px, 0.78125vw, 12.5px);
		font-weight: 550;
		letter-spacing: clamp(1.5px, 0.2vw, 3.2px);
		line-height: 1;
		white-space: nowrap;
		text-transform: uppercase;
		text-shadow: 0 1px 10px rgb(2 10 22 / 78%);
		user-select: none;
	}

	@media (max-width: 820px) {
		.island-label {
			font-size: 8px;
			letter-spacing: 1.3px;
		}
	}

	@media (max-width: 600px) {
		.label-java,
		.label-kalimantan,
		.label-sulawesi {
			display: none;
		}
	}
</style>
