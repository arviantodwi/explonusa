<script lang="ts">
	import { Popover } from 'bits-ui';
	import { attribution, photoCredits } from '$lib/data/places';
	import { discovery } from '$lib/state/discovery.svelte';

	let open = $state(false);
</script>

<div class="credits" class:panel-open={discovery.panelOpen}>
	<Popover.Root bind:open>
		<Popover.Trigger class="credits-trigger">
			<span class="credits-text"
				>BIG&nbsp;&nbsp;·&nbsp;&nbsp;Natural
				Earth&nbsp;&nbsp;·&nbsp;&nbsp;Mapzen&nbsp;&nbsp;·&nbsp;&nbsp;USGS&nbsp;&nbsp;·&nbsp;&nbsp;NOAA&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;/&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Credits</span
			>
		</Popover.Trigger>
		<Popover.Portal>
			<Popover.Content
				side="top"
				align="end"
				sideOffset={12}
				class="menu-panel credits-menu"
				data-popover-content="credits"
			>
				<h3>Map &amp; photography</h3>
				<p>
					<a
						href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md"
						target="_blank"
						rel="noopener noreferrer">Terrain Tiles by Mapzen</a
					>. SRTM and GMTED2010 courtesy of USGS. Global ETOPO1 from NOAA.
				</p>
				<p>
					Boundaries: {attribution.boundaries} Neighbors: {attribution.neighbors}
				</p>
				<p>{attribution.photos} {attribution.fonts}</p>
				<div class="credit-list">
					{#each photoCredits as credit (credit.placeIndex)}
						<p class="credit-row">
							<a href={credit.page} target="_blank" rel="noopener noreferrer">{credit.name}</a>
							by {credit.who} ·
							<a href={credit.license} target="_blank" rel="noopener noreferrer">{credit.rights}</a>
						</p>
					{/each}
				</div>
			</Popover.Content>
		</Popover.Portal>
	</Popover.Root>
</div>

<style>
	.credits {
		position: absolute;
		right: calc(var(--inset-side) - 4px);
		bottom: calc(var(--bottom-inset) - 9.5px);
		z-index: var(--z-tools);
	}

	:global(.credits-trigger) {
		display: inline-flex;
		align-items: center;
		padding: 2px 4px;
		border-radius: 6px;
		color: var(--text-credits);
		font-family: var(--font-ui);
		font-size: 11.5px;
		font-weight: 400;
		letter-spacing: 0;
		line-height: 1.26;
		white-space: nowrap;
		text-shadow: 0 1px 8px rgb(0 7 20 / 78%);
		transition: color var(--dur-hover) ease;
	}

	.credits-text {
		display: block;
		line-height: 1.26;
		white-space: nowrap;
	}

	:global(.credits-trigger:hover) {
		color: var(--text-suggestion);
	}

	:global(.credits-menu) {
		width: min(390px, calc(100vw - 28px));
		max-height: min(64vh, 520px);
		overflow: auto;
		padding: 16px 17px 15px;
		scrollbar-width: thin;
		scrollbar-color: rgb(186 220 255 / 20%) transparent;
	}

	:global(.credits-menu) h3 {
		margin: 0 0 10px;
		color: var(--text-primary);
		font-family: var(--font-display);
		font-size: 17px;
		font-weight: 700;
		letter-spacing: -0.3px;
		line-height: 1.2;
	}

	:global(.credits-menu) p {
		margin: 0 0 10px;
		color: var(--text-suggestion);
		font-family: var(--font-ui);
		font-size: 12.5px;
		font-weight: 400;
		line-height: 1.5;
		letter-spacing: -0.05px;
	}

	:global(.credits-menu) a {
		color: var(--icon-suggestion);
		text-decoration: none;
		text-underline-offset: 2px;
	}

	:global(.credits-menu) a:hover {
		color: var(--brand-sea-mist);
		text-decoration: underline;
	}

	.credit-list {
		display: flex;
		flex-direction: column;
		gap: 7px;
		margin-top: 12px;
		padding-top: 12px;
		border-top: 1px solid var(--line-divider);
	}

	:global(.credits-menu) .credit-row {
		margin: 0;
		font-size: 12px;
		line-height: 1.42;
	}

	@media (max-width: 820px) {
		.credits {
			right: 18px;
			bottom: 166px;
		}

		:global(.credits-trigger) {
			font-size: 9.5px;
		}

		.credits.panel-open {
			opacity: 0;
			visibility: hidden;
			pointer-events: none;
		}
	}
</style>
