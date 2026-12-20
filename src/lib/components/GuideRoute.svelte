<script lang="ts">
	import { discovery } from '$lib/state/discovery.svelte';
	import { places } from '$lib/data/places';

	const route = $derived.by(() => {
		const guide = discovery.currentGuide;
		if (discovery.mode !== 'guide' || !guide) return [];
		if (!guide.ids.every((id) => id < 3)) return [];
		return guide.ids
			.map((id, index) => {
				const place = places[id];
				if (!place) return null;
				return {
					id,
					index,
					name: place.name,
					screen: discovery.project(place.x, place.y),
				};
			})
			.filter((entry): entry is NonNullable<typeof entry> => entry !== null);
	});

	const path = $derived.by(() => {
		if (route.length < 2) return '';
		const points = route.map((stop) => stop.screen);
		let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
		for (let i = 1; i < points.length; i++) {
			const prev = points[i - 1];
			const point = points[i];
			const midY = (prev.y + point.y) / 2;
			d += ` C ${(prev.x + 16).toFixed(1)} ${(prev.y + (midY - prev.y) * 0.2).toFixed(1)}, ${(point.x + 18).toFixed(1)} ${(midY + (point.y - midY) * 0.35).toFixed(1)}, ${point.x.toFixed(1)} ${point.y.toFixed(1)}`;
		}
		return d;
	});
</script>

{#if route.length}
	<div class="route" aria-label="Itinerary stops">
		{#if path}
			<svg class="linework" aria-hidden="true">
				<path d={path}></path>
			</svg>
		{/if}
		{#each route as stop (stop.id)}
			{#if stop.screen.visible}
				<button
					type="button"
					class="stop"
					class:lit={discovery.highlightedStop === stop.index}
					style:left={`${stop.screen.x}px`}
					style:top={`${stop.screen.y}px`}
					aria-label={`Stop ${stop.index + 1}: ${stop.name}`}
					onmouseenter={() => discovery.highlightStop(stop.index)}
					onmouseleave={() => discovery.highlightStop(-1)}
					onfocus={() => discovery.highlightStop(stop.index)}
					onblur={() => discovery.highlightStop(-1)}
					onclick={() => discovery.showDetail(stop.id)}
				>
					<span class="number">{stop.index + 1}</span>
					<span class="stop-label">{stop.name}</span>
				</button>
			{/if}
		{/each}
	</div>
{/if}

<style>
	.route {
		position: absolute;
		inset: 0;
		z-index: calc(var(--z-features) + 3);
		overflow: hidden;
		pointer-events: none;
	}

	.linework {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		overflow: visible;
		pointer-events: none;
	}

	.linework path {
		fill: none;
		stroke: rgb(188 248 255 / 78%);
		stroke-width: 2.4;
		stroke-linecap: round;
		stroke-dasharray: 6 7;
		filter: drop-shadow(0 0 6px rgb(117 216 249 / 45%));
	}

	.stop {
		position: absolute;
		display: inline-flex;
		align-items: center;
		gap: 7px;
		transform: translate(-50%, -50%);
		pointer-events: auto;
		color: var(--text-primary);
	}

	.number {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		border: 1px solid var(--pin-ring);
		border-radius: 50%;
		background: rgb(14 30 51 / 94%);
		color: var(--text-suggestion);
		font-family: var(--font-display);
		font-size: 12px;
		font-weight: 700;
		line-height: 1;
		box-shadow: 0 0 14px rgb(120 242 255 / 35%);
		transition:
			background var(--dur-hover) ease,
			transform var(--dur-hover) ease,
			color var(--dur-hover) ease;
	}

	.stop-label {
		padding: 4px 8px;
		border-radius: var(--radius-pill);
		background: rgb(7 21 39 / 82%);
		color: var(--text-suggestion);
		font-family: var(--font-ui);
		font-size: 12px;
		font-weight: 550;
		letter-spacing: -0.05px;
		line-height: 1.2;
		white-space: nowrap;
		backdrop-filter: blur(10px);
		transition:
			color var(--dur-hover) ease,
			background var(--dur-hover) ease;
	}

	.stop:hover .number,
	.stop.lit .number {
		background: linear-gradient(202deg, var(--action-start), var(--action-end));
		color: var(--icon-on-action);
		transform: scale(1.08);
	}

	.stop:hover .stop-label,
	.stop.lit .stop-label {
		color: var(--text-primary);
		background: rgb(18 44 74 / 94%);
	}

	@media (max-width: 600px) {
		.stop-label {
			display: none;
		}
	}
</style>
