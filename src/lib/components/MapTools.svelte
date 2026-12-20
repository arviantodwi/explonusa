<script lang="ts">
	import { Popover } from 'bits-ui';
	import Icon from './Icon.svelte';
	import { discovery } from '$lib/state/discovery.svelte';

	let layersOpen = $state(false);
	const zoom = $derived(discovery.mapView?.camera.z ?? 1);
	const canZoomIn = $derived(zoom < (discovery.mapView?.maxZoom ?? 8) - 0.02);
	const canZoomOut = $derived(zoom > 1.02);

	function closeAndToggle(key: 'places' | 'labels'): void {
		discovery.toggleLayer(key);
	}
</script>

<div class="tools" role="group" aria-label="Map tools">
	<Popover.Root bind:open={layersOpen}>
		<Popover.Trigger class="round-tool" aria-label="Map layers" title="Map layers">
			<Icon name="layers" size={22} />
		</Popover.Trigger>
		<Popover.Portal>
			<Popover.Content
				side="left"
				align="center"
				sideOffset={12}
				class="menu-panel layers-menu"
				data-popover-content="layers"
			>
				<h3>Map layers</h3>
				<button type="button" class="menu-line" onclick={() => closeAndToggle('places')}>
					<Icon name="compass" size={18} />
					<span>Place previews</span>
					{#if discovery.layers.places}<Icon name="check" size={17} />{/if}
				</button>
				<button type="button" class="menu-line" onclick={() => closeAndToggle('labels')}>
					<Icon name="globe" size={18} />
					<span>Map labels</span>
					{#if discovery.layers.labels}<Icon name="check" size={17} />{/if}
				</button>
			</Popover.Content>
		</Popover.Portal>
	</Popover.Root>

	<button
		type="button"
		class="round-tool"
		aria-label="Fit Indonesia"
		title="Fit Indonesia (Home)"
		onclick={() => discovery.fitIndonesia()}
	>
		<Icon name="fit" size={22} />
	</button>

	<div class="zoom" role="group" aria-label="Zoom">
		<button
			type="button"
			class="zoom-btn plus"
			aria-label="Zoom in"
			title="Zoom in (+)"
			disabled={!canZoomIn}
			onclick={() => discovery.zoomBy(1.8)}
		>
			<Icon name="plus" size={22} />
		</button>
		<span class="separator" aria-hidden="true"></span>
		<button
			type="button"
			class="zoom-btn minus"
			class:enabled={canZoomOut}
			aria-label="Zoom out"
			title="Zoom out (−)"
			disabled={!canZoomOut}
			onclick={() => discovery.zoomBy(1 / 1.8)}
		>
			<Icon name="minus" size={22} />
		</button>
	</div>
</div>

<style>
	.tools {
		position: absolute;
		right: var(--inset-side);
		bottom: calc(var(--bottom-inset) + 45px);
		z-index: var(--z-tools);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 10px;
	}

	:global(.tools .round-tool) {
		display: grid;
		place-items: center;
		width: 48px;
		height: 48px;
		border: 1px solid var(--line-control);
		border-radius: var(--radius-tool);
		background: var(--surface-tools);
		color: #d5e8f8;
		box-shadow: 0 8px 22px rgb(0 7 20 / 28%);
		backdrop-filter: blur(16px) saturate(126%);
		transition:
			background var(--dur-hover) ease,
			border-color var(--dur-hover) ease,
			color var(--dur-hover) ease,
			transform var(--dur-hover) ease;
	}

	:global(.tools .round-tool:hover) {
		background: rgb(24 54 84 / 96%);
		border-color: rgb(186 220 255 / 46%);
		color: var(--text-primary);
	}

	:global(.tools .round-tool:active) {
		transform: scale(0.96);
	}

	.zoom {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		width: 48px;
		height: 98px;
		overflow: hidden;
		border: 1px solid var(--line-control);
		border-radius: var(--radius-tool);
		background: var(--surface-tools);
		box-shadow: 0 8px 22px rgb(0 7 20 / 28%);
		backdrop-filter: blur(16px) saturate(126%);
	}

	.zoom-btn {
		display: grid;
		place-items: center;
		width: 100%;
		height: 48px;
		flex: none;
		transition:
			background var(--dur-hover) ease,
			color var(--dur-hover) ease,
			opacity var(--dur-hover) ease;
	}

	.zoom-btn.plus {
		color: var(--text-primary);
	}

	.zoom-btn.minus {
		height: 48px;
		color: #8b9fb5;
	}

	.zoom-btn.minus.enabled {
		color: var(--text-primary);
	}

	.zoom-btn:hover:not(:disabled) {
		background: rgb(126 181 253 / 16%);
	}

	.zoom-btn:disabled {
		opacity: 0.42;
	}

	.separator {
		display: block;
		flex: none;
		width: 28px;
		height: 1px;
		margin: 0 10px;
		background: var(--line-divider);
	}

	:global(.menu-panel) {
		z-index: var(--z-popover);
		padding: 8px;
		border: 1px solid var(--line-control);
		border-radius: var(--radius-card);
		background: rgb(10 25 45 / 96%);
		color: var(--text-primary);
		box-shadow: var(--shadow-panel);
		backdrop-filter: blur(22px) saturate(128%);
	}

	:global(.layers-menu) {
		width: 232px;
	}

	:global(.layers-menu) h3 {
		margin: 4px 8px 8px;
		color: var(--text-placeholder);
		font-family: var(--font-ui);
		font-size: 11.5px;
		font-weight: 600;
		letter-spacing: 0.12em;
		line-height: 1.2;
		text-transform: uppercase;
	}

	.menu-line {
		display: flex;
		align-items: center;
		gap: 11px;
		width: 100%;
		min-height: 40px;
		padding: 0 9px;
		border-radius: var(--radius-inset);
		color: var(--text-suggestion);
		font-family: var(--font-ui);
		font-size: 13.5px;
		font-weight: 500;
		letter-spacing: -0.1px;
		text-align: left;
		transition:
			background var(--dur-hover) ease,
			color var(--dur-hover) ease;
	}

	.menu-line span {
		flex: 1;
	}

	.menu-line :global(svg) {
		color: var(--icon-suggestion);
	}

	.menu-line:hover {
		background: rgb(126 181 253 / 16%);
		color: var(--text-primary);
	}

	@media (max-width: 820px) {
		.tools {
			top: 78px;
			right: var(--edge);
			bottom: auto;
			gap: 8px;
		}

		:global(.tools .round-tool),
		.zoom {
			width: 42px;
		}

		:global(.tools .round-tool) {
			height: 42px;
		}

		.zoom {
			height: 86px;
		}

		.zoom-btn {
			height: 42px;
		}

		.zoom-btn.minus {
			height: 42px;
		}
	}
</style>
