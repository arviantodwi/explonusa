<script lang="ts">
	import { discovery } from '$lib/state/discovery.svelte';
	import { places, pins, type Pin } from '$lib/data/places';
	import Icon from './Icon.svelte';

	const activePlace = $derived(discovery.mode === 'detail' ? discovery.currentPlace : -1);
	const baliGuideActive = $derived(
		discovery.mode === 'guide' &&
			(discovery.guideKey === 'bali' ||
				discovery.guideKey === 'quick' ||
				discovery.guideKey === 'quiet'),
	);

	const placed = $derived.by(() => {
		if (!discovery.layers.places) return [];
		return pins.map((pin) => ({ ...pin, screen: discovery.project(pin.x, pin.y) }));
	});

	function activate(pin: Pin): void {
		if (pin.kind === 'featured-bali') {
			discovery.showGuide('bali');
			return;
		}
		if (pin.placeIndex !== undefined) discovery.showDetail(pin.placeIndex);
	}

	function isSelected(pin: Pin): boolean {
		if (pin.kind === 'featured-bali') return baliGuideActive;
		return pin.placeIndex === activePlace;
	}
</script>

<div class="pins" aria-label="Places to explore">
	{#each placed as pin (pin.id)}
		{@const place = pin.placeIndex !== undefined ? places[pin.placeIndex] : null}
		{#if pin.screen.visible}
			<div
				class="anchor"
				class:featured={pin.kind === 'featured-bali'}
				style:left={`${pin.screen.x}px`}
				style:top={`${pin.screen.y}px`}
			>
				<button
					type="button"
					class="pin"
					class:selected={isSelected(pin)}
					class:photo-pin={pin.kind === 'photo'}
					class:dot-pin={pin.kind === 'dot'}
					aria-label={pin.kind === 'featured-bali' ? 'Explore Bali' : (place?.name ?? pin.label)}
					onclick={() => activate(pin)}
				>
					<span class="ring"></span>
					<span class="dot"></span>
					<span class="tip" class:with-photo={pin.kind === 'photo' && Boolean(place?.src)}>
						{#if pin.kind === 'photo' && place?.src}
							<img src={place.src} alt="" loading="lazy" decoding="async" />
						{/if}
						<span class="tip-label">
							{pin.kind === 'featured-bali' ? 'Bali' : (place?.name ?? pin.label)}
							{#if pin.kind === 'featured-bali'}
								<Icon name="open" size={13} strokeWidth={1.8} />
							{/if}
						</span>
					</span>
				</button>
			</div>
		{/if}
	{/each}
</div>

<style>
	.pins {
		position: absolute;
		inset: 0;
		z-index: calc(var(--z-features) + 1);
		overflow: hidden;
		pointer-events: none;
	}

	.anchor {
		position: absolute;
		width: 0;
		height: 0;
		z-index: 1;
	}

	.anchor:hover,
	.anchor:focus-within {
		z-index: 6;
	}

	.pin {
		position: absolute;
		left: -22px;
		top: -22px;
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border-radius: 50%;
		pointer-events: auto;
		-webkit-tap-highlight-color: transparent;
	}

	.pin:focus-visible {
		outline-offset: 0;
		border-radius: 50%;
	}

	.ring {
		position: absolute;
		left: 50%;
		top: 50%;
		width: calc(18px * var(--pin-scale, 1));
		height: calc(18px * var(--pin-scale, 1));
		margin: calc(-9px * var(--pin-scale, 1)) 0 0 calc(-9px * var(--pin-scale, 1));
		border-radius: 50%;
		border: 1px solid var(--pin-ring);
		background: var(--pin-fill);
		box-shadow: var(--shadow-pin);
		transition:
			transform var(--dur-hover) cubic-bezier(0.2, 0.8, 0.2, 1),
			background var(--dur-hover) ease,
			box-shadow var(--dur-hover) ease;
	}

	.dot {
		position: absolute;
		left: 50%;
		top: 50%;
		width: calc(7px * var(--pin-scale, 1));
		height: calc(7px * var(--pin-scale, 1));
		margin: calc(-3.5px * var(--pin-scale, 1)) 0 0 calc(-3.5px * var(--pin-scale, 1));
		border-radius: 50%;
		background: var(--pin-center);
		box-shadow: var(--shadow-pin-core);
		transition: transform var(--dur-hover) ease;
	}

	.featured .ring {
		border-color: var(--brand-moonlight);
		background: rgb(160 242 255 / 32%);
	}

	.pin:hover .ring,
	.pin:focus-visible .ring,
	.pin.selected .ring {
		transform: scale(1.55);
		background: rgb(160 242 255 / 42%);
		box-shadow:
			0 0 20px var(--pin-outer-glow),
			0 0 36px rgb(115 237 255 / 55%);
	}

	.pin:hover .dot,
	.pin:focus-visible .dot,
	.pin.selected .dot {
		transform: scale(1.2);
	}

	.pin.selected .ring {
		border-color: var(--pin-center);
	}

	.tip {
		position: absolute;
		left: 50%;
		bottom: calc(50% + 18px * var(--pin-scale, 1));
		display: inline-flex;
		align-items: center;
		gap: 9px;
		max-width: 220px;
		padding: 7px 12px 7px 10px;
		border: 1px solid var(--line-control);
		border-radius: 14px;
		background: rgb(10 25 45 / 92%);
		box-shadow: 0 10px 30px rgb(0 7 20 / 55%);
		color: var(--text-primary);
		font-family: var(--font-ui);
		font-size: 13px;
		font-weight: 600;
		letter-spacing: -0.1px;
		white-space: nowrap;
		opacity: 0;
		visibility: hidden;
		transform: translate(-50%, 6px) scale(calc(var(--pin-scale, 1) * 0.92));
		transform-origin: 50% calc(100% + 18px * var(--pin-scale, 1));
		transition:
			opacity var(--dur-hover) ease,
			transform var(--dur-hover) ease,
			visibility var(--dur-hover) ease;
		pointer-events: none;
	}

	.tip.with-photo {
		padding: 6px 12px 6px 6px;
		border-radius: var(--radius-card);
	}

	.tip img {
		width: 62px;
		height: 46px;
		object-fit: cover;
		border-radius: 11px;
		flex: none;
	}

	.tip-label {
		display: inline-flex;
		align-items: center;
		gap: 5px;
	}

	.pin:hover .tip,
	.pin:focus-visible .tip {
		opacity: 1;
		visibility: visible;
		transform: translate(-50%, 0) scale(var(--pin-scale, 1));
	}

	/* Keep dense clusters readable on small screens. */
	@media (max-width: 820px) {
		.tip {
			display: none;
		}

		.ring {
			width: 16px;
			height: 16px;
			margin: -8px 0 0 -8px;
		}

		.featured .ring {
			width: 18px;
			height: 18px;
			margin: -9px 0 0 -9px;
		}

		.dot {
			width: 7px;
			height: 7px;
			margin: -3.5px 0 0 -3.5px;
		}
	}
</style>
