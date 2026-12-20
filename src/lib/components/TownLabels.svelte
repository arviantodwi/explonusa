<script lang="ts">
	import { discovery } from '$lib/state/discovery.svelte';
	import { towns } from '$lib/data/places';

	const show = $derived.by(() => {
		const zoom = discovery.mapView?.camera.z ?? 1;
		if (!discovery.layers.labels || zoom < 4.4) return false;
		if (discovery.mode === 'guide' || discovery.mode === 'detail') return false;
		return true;
	});

	const placed = $derived(
		show
			? towns.map((town, index) => ({
					...town,
					index,
					screen: discovery.project(town.x, town.y),
				}))
			: [],
	);
</script>

<div class="towns" aria-label="Bali towns">
	{#each placed as town (town.name)}
		{#if town.screen.visible}
			<button
				type="button"
				class="town"
				class:active={discovery.townIndex === town.index}
				style:left={`${town.screen.x}px`}
				style:top={`${town.screen.y}px`}
				aria-label={`Visit ${town.name}`}
				onclick={() => discovery.visitTown(town.index)}
			>
				<span class="town-dot"></span>
				{town.name}
			</button>
		{/if}
	{/each}
</div>

<style>
	.towns {
		position: absolute;
		inset: 0;
		z-index: calc(var(--z-features) + 2);
		overflow: hidden;
		pointer-events: none;
	}

	.town {
		position: absolute;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 5px 9px 5px 7px;
		border: 1px solid var(--line-suggestion);
		border-radius: var(--radius-pill);
		background: rgb(13 28 48 / 88%);
		color: var(--text-suggestion);
		font-family: var(--font-ui);
		font-size: 12.5px;
		font-weight: 500;
		letter-spacing: -0.1px;
		line-height: 1;
		white-space: nowrap;
		transform: translate(-50%, -50%);
		box-shadow: 0 6px 18px rgb(0 7 20 / 45%);
		backdrop-filter: blur(12px);
		pointer-events: auto;
		transition:
			color var(--dur-hover) ease,
			border-color var(--dur-hover) ease,
			background var(--dur-hover) ease;
	}

	.town:hover,
	.town.active {
		color: var(--text-primary);
		border-color: rgb(186 238 255 / 58%);
		background: rgb(22 50 80 / 94%);
	}

	.town-dot {
		width: 5px;
		height: 5px;
		border-radius: 50%;
		background: var(--brand-current);
		box-shadow: 0 0 7px var(--brand-current);
	}
</style>
