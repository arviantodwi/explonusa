<script lang="ts">
	import { onMount } from 'svelte';
	import { discovery } from '$lib/state/discovery.svelte';
	import Icon from './Icon.svelte';
	import TideOrb from './TideOrb.svelte';

	let { variant = 'dock' }: { variant?: 'dock' | 'panel' } = $props();
	let value = $state('');
	let inputEl: HTMLInputElement | undefined = $state();
	let lastTick = 0;
	let narrow = $state(false);

	const placeholder = $derived(
		variant === 'panel'
			? discovery.mode === 'guide'
				? 'Ask a follow-up…'
				: 'Ask Explonusa…'
			: narrow
				? 'Ask Explonusa…'
				: 'Ask Explonusa about a place or a trip…',
	);

	onMount(() => {
		const media = window.matchMedia('(max-width: 600px)');
		const update = () => (narrow = media.matches);
		update();
		media.addEventListener('change', update);
		return () => media.removeEventListener('change', update);
	});

	$effect(() => {
		if (discovery.askFocusTick > 0 && discovery.askFocusTick !== lastTick) {
			lastTick = discovery.askFocusTick;
			inputEl?.focus();
		}
	});

	function submit(event: SubmitEvent) {
		event.preventDefault();
		const text = value;
		if (!text.trim()) {
			discovery.ask('');
			return;
		}
		value = '';
		discovery.ask(text);
	}
</script>

<form class="ask" class:panel={variant === 'panel'} onsubmit={submit}>
	<TideOrb size={38} />
	<input
		bind:this={inputEl}
		bind:value
		type="text"
		name="question"
		maxlength="200"
		{placeholder}
		aria-label="Ask Explonusa"
		autocomplete="off"
	/>
	<button type="submit" class="send" aria-label="Send question">
		<Icon name="arrow-up" size={24} strokeWidth={1.9} />
	</button>
</form>

<style>
	.ask {
		display: flex;
		align-items: center;
		gap: 17px;
		width: 100%;
		height: 68px;
		padding: 0 12px 0 17px;
		border: 1.3px solid transparent;
		border-radius: var(--radius-ask);
		background:
			linear-gradient(180deg, var(--prompt-top), var(--prompt-bottom)) padding-box,
			linear-gradient(
					249deg,
					var(--prompt-edge-start) 0%,
					var(--prompt-edge-middle) 50%,
					var(--prompt-edge-end) 100%
				)
				border-box;
		box-shadow: var(--shadow-ask);
	}

	.ask.panel {
		height: 62px;
		gap: 12px;
		padding: 0 10px 0 12px;
		border-radius: 31px;
	}

	input {
		flex: 1;
		min-width: 0;
		height: 100%;
		padding: 0;
		border: 0;
		outline: none;
		background: transparent;
		color: var(--text-prompt);
		font-family: var(--font-ui);
		font-size: 17px;
		font-weight: 400;
		letter-spacing: -0.25px;
		line-height: 1.26;
	}

	.panel input {
		font-size: 15px;
		letter-spacing: -0.15px;
	}

	input::placeholder {
		color: var(--text-prompt);
		opacity: 0.92;
	}

	input:focus-visible {
		outline: none;
	}

	.ask:focus-within {
		filter: brightness(1.06);
	}

	.send {
		flex: none;
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border-radius: 50%;
		color: var(--icon-on-action);
		background: linear-gradient(202deg, var(--action-start) 0%, var(--action-end) 100%);
		transition:
			transform var(--dur-hover) ease,
			filter var(--dur-hover) ease;
	}

	.panel .send {
		width: 40px;
		height: 40px;
	}

	.send:hover {
		filter: brightness(1.08);
	}

	.send:active {
		transform: scale(0.95);
	}

	@media (max-width: 600px) {
		.ask {
			gap: 10px;
			height: 58px;
			padding: 0 8px 0 12px;
			border-radius: 29px;
		}

		input {
			font-size: 15px;
		}

		.send {
			width: 40px;
			height: 40px;
		}
	}
</style>
