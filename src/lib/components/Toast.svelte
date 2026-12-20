<script lang="ts">
	import { discovery } from '$lib/state/discovery.svelte';
</script>

<div class="toast-wrap" aria-live="polite" aria-atomic="true">
	{#if discovery.toast}
		<div class="toast" role="status">{discovery.toast}</div>
	{/if}
</div>

<style>
	.toast-wrap {
		position: absolute;
		left: 50%;
		bottom: clamp(168px, 22vh, 212px);
		z-index: var(--z-toast);
		transform: translateX(-50%);
		pointer-events: none;
	}

	.toast {
		padding: 10px 16px;
		border: 1px solid var(--line-control);
		border-radius: var(--radius-pill);
		background: rgb(8 22 41 / 94%);
		color: var(--text-primary);
		font-family: var(--font-ui);
		font-size: 13px;
		font-weight: 500;
		letter-spacing: -0.05px;
		line-height: 1.3;
		white-space: nowrap;
		box-shadow: 0 12px 32px rgb(0 5 16 / 55%);
		backdrop-filter: blur(18px);
		animation: toast-in var(--dur-hover) ease both;
	}

	@keyframes toast-in {
		from {
			opacity: 0;
			transform: translateY(6px);
		}
		to {
			opacity: 1;
			transform: translateY(0);
		}
	}

	@media (max-width: 820px) {
		.toast-wrap {
			bottom: auto;
			top: 76px;
		}

		.toast {
			max-width: calc(100vw - 100px);
			overflow: hidden;
			text-overflow: ellipsis;
		}
	}
</style>
