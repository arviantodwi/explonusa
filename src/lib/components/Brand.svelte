<script lang="ts">
	let { markOnly = false }: { markOnly?: boolean } = $props();
</script>

<span class="brand" class:mark-only={markOnly}>
	<svg class="mark" viewBox="0 0 38 38" aria-hidden="true" focusable="false">
		<g transform="translate(15.736 0.370)">
			<path fill="#f0fbff" d="M7.91 0l2.34 14.43 11.64 8.84-13.04-3.25-4.19-6.98-4.66-1.16z"></path>
		</g>
		<g transform="translate(14.355 15.736)">
			<path fill="#75d8f9" d="M23.27 7.91l-14.43 2.34-8.84 11.64 3.25-13.04 6.98-4.19 1.17-4.66z"
			></path>
		</g>
		<g transform="translate(0.370 14.355)">
			<path fill="#daf8ff" d="M13.98 23.27l-2.33-14.43-11.65-8.84 13.04 3.25 4.2 6.98 4.65 1.17z"
			></path>
		</g>
		<g transform="translate(0.370 0.370)">
			<path fill="#7eb5fd" d="M0 13.98l14.43-2.33 8.84-11.65-3.25 13.04-6.98 4.2-1.16 4.65z"></path>
		</g>
	</svg>
	{#if !markOnly}
		<span class="word">Explonusa</span>
	{/if}
</span>

<style>
	.brand {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		line-height: 1;
		user-select: none;
	}

	.mark {
		width: 38px;
		height: 38px;
		flex: none;
	}

	.word {
		font-family: var(--font-display);
		font-size: 24px;
		font-weight: 700;
		letter-spacing: -1px;
		color: var(--text-primary);
		white-space: nowrap;
	}

	@media (max-width: 520px) {
		.brand:not(.mark-only) .word {
			display: none;
		}
	}
</style>
