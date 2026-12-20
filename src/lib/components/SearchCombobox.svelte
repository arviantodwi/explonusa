<script lang="ts">
	import { tick } from 'svelte';
	import Icon from './Icon.svelte';
	import { discovery } from '$lib/state/discovery.svelte';
	import { searchResults, type SearchResult } from '$lib/data/search';

	let open = $state(false);
	let activeIndex = $state(0);
	let inputEl: HTMLInputElement | undefined = $state();
	let rootEl: HTMLDivElement | undefined = $state();
	let listEl: HTMLDivElement | undefined = $state();
	let lastFocusTick = 0;

	const results = $derived(searchResults(discovery.searchQuery));

	$effect(() => {
		if (discovery.searchFocusTick > 0 && discovery.searchFocusTick !== lastFocusTick) {
			lastFocusTick = discovery.searchFocusTick;
			open = true;
			inputEl?.focus();
			inputEl?.select();
		}
	});

	$effect(() => {
		if (activeIndex >= results.length) activeIndex = Math.max(0, results.length - 1);
	});

	function optionId(index: number): string {
		return `search-option-${index}`;
	}

	async function scrollActive(): Promise<void> {
		await tick();
		const node = listEl?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
		node?.scrollIntoView({ block: 'nearest' });
	}

	function showList(): void {
		open = true;
		if (activeIndex >= results.length) activeIndex = 0;
	}

	function handleFocus(): void {
		showList();
		activeIndex = 0;
	}

	function handleInput(): void {
		open = true;
		activeIndex = 0;
	}

	function close(clear = false): void {
		open = false;
		activeIndex = 0;
		if (clear) discovery.searchQuery = '';
	}

	function pick(result: SearchResult): void {
		close(true);
		inputEl?.blur();
		discovery.activateSearchResult(result);
	}

	function handleKeydown(event: KeyboardEvent): void {
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			if (!open) open = true;
			if (results.length) {
				activeIndex = (activeIndex + 1) % results.length;
				void scrollActive();
			}
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			if (!open) open = true;
			if (results.length) {
				activeIndex = (activeIndex - 1 + results.length) % results.length;
				void scrollActive();
			}
		} else if (event.key === 'Enter') {
			const result = results[activeIndex];
			if (open && result) {
				event.preventDefault();
				pick(result);
			}
		} else if (event.key === 'Escape') {
			if (open) {
				event.preventDefault();
				event.stopPropagation();
				close(false);
				inputEl?.blur();
			}
		} else if (event.key === 'Tab') {
			open = false;
		}
	}

	function handleOutside(event: PointerEvent): void {
		if (!open) return;
		const target = event.target as Node | null;
		if (rootEl && target && !rootEl.contains(target)) open = false;
	}

	function handleWindowKeydown(event: KeyboardEvent): void {
		if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
			event.preventDefault();
			open = true;
			inputEl?.focus();
			inputEl?.select();
			return;
		}
		if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey) {
			const target = event.target as HTMLElement | null;
			if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
			event.preventDefault();
			open = true;
			inputEl?.focus();
			inputEl?.select();
		}
	}
</script>

<svelte:window onpointerdown={handleOutside} onkeydown={handleWindowKeydown} />

<div class="lookup" bind:this={rootEl}>
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="bar" class:open onclick={() => inputEl?.focus()}>
		<Icon name="search" size={20} class="search-icon" />
		<input
			bind:this={inputEl}
			bind:value={discovery.searchQuery}
			type="text"
			placeholder="Search places"
			aria-label="Search places"
			role="combobox"
			aria-autocomplete="list"
			aria-controls="search-listbox"
			aria-expanded={open}
			aria-activedescendant={open && results.length ? optionId(activeIndex) : undefined}
			autocomplete="off"
			autocapitalize="off"
			spellcheck="false"
			onfocus={handleFocus}
			oninput={handleInput}
			onkeydown={handleKeydown}
		/>
		{#if discovery.searchQuery}
			<button
				class="clear"
				type="button"
				aria-label="Clear search"
				onclick={(event) => {
					event.stopPropagation();
					discovery.searchQuery = '';
					activeIndex = 0;
					open = true;
					inputEl?.focus();
				}}
			>
				<Icon name="clear" size={16} />
			</button>
		{:else}
			<kbd class="shortcut" aria-hidden="true">⌘ K</kbd>
		{/if}
	</div>

	{#if open}
		<div
			class="matches"
			id="search-listbox"
			role="listbox"
			aria-label="Cities and regencies"
			bind:this={listEl}
		>
			{#if results.length === 0}
				<div class="empty" role="presentation">No matching place. Try Bali or Tabanan.</div>
			{:else}
				{#each results as result, index (result.key)}
					<button
						type="button"
						id={optionId(index)}
						class="option"
						role="option"
						aria-selected={index === activeIndex}
						data-index={index}
						data-result-kind={result.kind}
						onpointerdown={(event) => {
							event.preventDefault();
							pick(result);
						}}
						onmouseenter={() => (activeIndex = index)}
					>
						<span class="name">{result.name}</span>
						<small class="type">{result.type}</small>
					</button>
				{/each}
			{/if}
		</div>
	{/if}
</div>

<style>
	.lookup {
		position: relative;
		width: 314px;
		max-width: 100%;
		pointer-events: auto;
	}

	.bar {
		display: flex;
		align-items: center;
		height: 44px;
		padding: 0 13px 0 16px;
		border: 1px solid var(--line-control);
		border-radius: var(--radius-search);
		background: var(--surface-search);
		box-shadow: 0 8px 28px rgb(0 7 20 / 28%);
		backdrop-filter: blur(18px) saturate(130%);
		transition:
			border-color var(--dur-hover) ease,
			background var(--dur-hover) ease;
	}

	.bar:hover,
	.bar.open,
	.bar:focus-within {
		border-color: rgb(186 220 255 / 46%);
		background: #12243bf0;
	}

	:global(.search-icon) {
		flex: none;
		color: var(--text-placeholder);
		margin-right: 11px;
	}

	input {
		flex: 1;
		min-width: 0;
		height: 100%;
		padding: 0;
		border: 0;
		outline: none;
		background: transparent;
		color: var(--text-primary);
		font-family: var(--font-ui);
		font-size: 14px;
		font-weight: 400;
		letter-spacing: -0.05px;
		line-height: 1.26;
	}

	input::placeholder {
		color: var(--text-placeholder);
		opacity: 1;
	}

	input:focus-visible {
		outline: none;
	}

	.shortcut {
		flex: none;
		display: grid;
		place-items: center;
		width: 40px;
		height: 24px;
		margin-left: 8px;
		border: 1px solid rgb(188 223 255 / 20%);
		border-radius: var(--radius-shortcut);
		background: var(--surface-shortcut);
		color: var(--text-shortcut);
		font-family: var(--font-ui);
		font-size: 12px;
		font-weight: 500;
		letter-spacing: -0.2px;
		line-height: 1;
		white-space: nowrap;
	}

	.clear {
		flex: none;
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		margin-left: 4px;
		border-radius: 50%;
		color: var(--text-placeholder);
	}

	.clear:hover {
		color: var(--text-primary);
		background: rgb(126 181 253 / 14%);
	}

	.matches {
		position: absolute;
		top: calc(100% + 8px);
		left: 0;
		right: 0;
		z-index: 20;
		max-height: min(380px, 52svh);
		overflow: auto;
		overscroll-behavior: contain;
		padding: 6px;
		border: 1px solid var(--line-control);
		border-radius: var(--radius-card);
		background: rgb(10 25 45 / 96%);
		box-shadow: var(--shadow-panel);
		backdrop-filter: blur(22px) saturate(130%);
	}

	.option {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 14px;
		width: 100%;
		padding: 10px 12px;
		border-radius: var(--radius-inset);
		text-align: left;
		color: var(--text-suggestion);
		font-size: 14px;
		font-weight: 500;
		line-height: 1.35;
	}

	.option:hover,
	.option[aria-selected='true'] {
		background: rgb(126 181 253 / 18%);
		color: var(--text-primary);
	}

	.name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.type {
		flex: none;
		color: var(--text-placeholder);
		font-size: 12px;
		font-weight: 400;
	}

	.empty {
		padding: 14px 12px;
		color: var(--text-placeholder);
		font-size: 13px;
	}

	@media (max-width: 820px) {
		.lookup {
			width: min(314px, calc(100vw - 86px));
		}
	}

	@media (max-width: 600px) {
		.bar {
			height: 42px;
			padding: 0 10px 0 13px;
		}

		input {
			font-size: 15px;
		}

		.shortcut {
			display: none;
		}
	}
</style>
