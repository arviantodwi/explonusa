<script lang="ts">
	import { onMount } from 'svelte';
	import { getTideOrbDataUrl } from '$lib/engine/orb';

	let { size = 38 }: { size?: number } = $props();
	let image = $state('');

	onMount(() => {
		let alive = true;
		getTideOrbDataUrl().then((url) => {
			if (alive && url) image = url;
		});
		return () => {
			alive = false;
		};
	});
</script>

<span
	class="orb"
	aria-hidden="true"
	style:width={`${size}px`}
	style:height={`${size}px`}
	style:background-image={image ? `url(${image})` : undefined}
></span>

<style>
	.orb {
		display: inline-block;
		flex: none;
		border-radius: 50%;
		border: 1px solid #dcf6ff70;
		background-color: #0d3557;
		background-image: radial-gradient(
			circle at 42% 35%,
			#9ceeff 0%,
			#2f8fca 42%,
			#0b2c56 76%,
			#071c36 100%
		);
		background-position: center;
		background-size: cover;
		background-repeat: no-repeat;
		box-shadow: var(--shadow-orb);
	}
</style>
