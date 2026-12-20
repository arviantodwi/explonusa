<script lang="ts">
	import Brand from './Brand.svelte';
	import SearchCombobox from './SearchCombobox.svelte';
	import { discovery } from '$lib/state/discovery.svelte';
</script>

<header class="navigation">
	<button
		type="button"
		class="home"
		aria-label="Explonusa home"
		onclick={() => discovery.fitIndonesia()}
	>
		<Brand />
	</button>
	<SearchCombobox />
</header>

<style>
	.navigation {
		position: absolute;
		top: var(--header-top);
		left: var(--inset-side);
		right: var(--inset-side);
		z-index: var(--z-nav);
		display: flex;
		align-items: center;
		justify-content: space-between;
		height: 48px;
		pointer-events: none;
	}

	.home {
		display: inline-flex;
		align-items: center;
		height: 44px;
		border-radius: 12px;
		pointer-events: auto;
		transition: opacity var(--dur-hover) ease;
	}

	.home:hover {
		opacity: 0.86;
	}

	@media (max-width: 820px) {
		.navigation {
			top: 16px;
			left: var(--edge);
			right: var(--edge);
			height: 44px;
		}
	}
</style>
