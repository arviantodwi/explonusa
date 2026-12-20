<script lang="ts">
	import AskBar from './AskBar.svelte';
	import Icon from './Icon.svelte';
	import { discovery } from '$lib/state/discovery.svelte';
</script>

<section class="dock" aria-label="Explore with AI">
	<div class="chips">
		<button type="button" class="chip" onclick={() => discovery.showGuide('bali')}>
			<Icon name="sunrise" size={18} />
			<span>A day in Bali</span>
		</button>
		<button type="button" class="chip" onclick={() => discovery.showGuide('diving')}>
			<Icon name="waves" size={18} />
			<span>Dive spots</span>
		</button>
		<button type="button" class="chip" onclick={() => discovery.showGuide('temples')}>
			<Icon name="temple" size={18} />
			<span>Temple trails</span>
		</button>
		<button type="button" class="chip" onclick={() => discovery.surprise()}>
			<Icon name="shuffle" size={18} />
			<span>Surprise me</span>
		</button>
	</div>
	<div class="ask-wrap">
		<AskBar variant="dock" />
	</div>
</section>

<style>
	.dock {
		position: absolute;
		left: 50%;
		bottom: var(--bottom-inset);
		z-index: var(--z-dock);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 16px;
		width: var(--composer-width);
		max-width: calc(100vw - 2 * var(--inset-side));
		padding-bottom: 6px;
		transform: translateX(-50%);
		pointer-events: none;
	}

	.chips {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 10px;
		width: 100%;
		pointer-events: auto;
	}

	.chip {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: 38px;
		padding: 0 16px 0 15px;
		border: 1px solid var(--line-suggestion);
		border-radius: var(--radius-suggestion);
		background: var(--surface-suggestion);
		color: var(--text-suggestion);
		font-family: var(--font-ui);
		font-size: 13.5px;
		font-weight: 500;
		letter-spacing: -0.17px;
		line-height: 1.26;
		white-space: nowrap;
		backdrop-filter: blur(14px);
		transition:
			border-color var(--dur-hover) ease,
			background var(--dur-hover) ease,
			color var(--dur-hover) ease,
			transform var(--dur-hover) ease;
	}

	.chip :global(svg) {
		color: var(--icon-suggestion);
		stroke-width: 1.7;
	}

	.chip:hover {
		border-color: rgb(186 238 255 / 42%);
		background: rgb(20 45 76 / 94%);
		color: var(--text-primary);
		transform: translateY(-1px);
	}

	.chip:active {
		transform: translateY(0) scale(0.98);
	}

	.ask-wrap {
		width: 100%;
		pointer-events: auto;
	}

	@media (max-width: 820px) {
		.dock {
			bottom: clamp(18px, 4.27vh, 41px);
			width: min(636px, calc(100vw - 2 * var(--edge)));
			max-width: none;
			padding-bottom: 0;
		}
	}

	@media (max-width: 680px) {
		.dock {
			bottom: 18px;
			gap: 10px;
			width: calc(100vw - 32px);
		}

		.chips {
			gap: 7px;
		}

		.chip {
			height: 34px;
			padding: 0 12px 0 11px;
			gap: 6px;
			font-size: 12.5px;
		}

		.chip :global(svg) {
			width: 15px;
			height: 15px;
		}
	}
</style>
