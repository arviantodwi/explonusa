<script lang="ts">
	import Brand from '$lib/components/Brand.svelte';
	import TideOrb from '$lib/components/TideOrb.svelte';
</script>

<svelte:head>
	<title>Explonusa · Explore Indonesia</title>
	<meta
		name="description"
		content="Explonusa is an interactive atlas of Indonesia: 514 regencies and cities, curated places and local guides."
	/>
</svelte:head>

<main class="landing">
	<div class="atmosphere" aria-hidden="true">
		<span class="glow glow-a"></span>
		<span class="glow glow-b"></span>
		<span class="grain"></span>
	</div>

	<header class="top">
		<Brand />
	</header>

	<section class="hero">
		<span class="eyebrow"><TideOrb size={24} /> Indonesia · 514 regencies and cities</span>
		<h1>Explore the archipelago,<br />one place at a time.</h1>
		<p class="lede">
			A quiet, moonlit map of Indonesia with curated photography, local guides and an assistant that
			answers from the places in this atlas.
		</p>
		<div class="actions">
			<a class="primary" href="/explore">Explore Indonesia</a>
			<a class="secondary" href="/explore">Open the map</a>
		</div>
	</section>

	<footer class="foot">
		<span>BIG · Natural Earth · Mapzen · USGS · NOAA</span>
		<span>Prototype 2026</span>
	</footer>
</main>

<style>
	.landing {
		position: relative;
		display: flex;
		flex-direction: column;
		min-height: 100vh;
		min-height: 100dvh;
		padding: 26px var(--edge) 24px;
		overflow: hidden;
		background:
			radial-gradient(1100px 620px at 72% -10%, rgb(43 79 110 / 42%), transparent 65%),
			radial-gradient(900px 620px at 14% 112%, rgb(16 47 76 / 60%), transparent 68%),
			linear-gradient(180deg, #040a15 0%, #071425 58%, #031025 100%);
	}

	.atmosphere {
		position: absolute;
		inset: 0;
		pointer-events: none;
	}

	.glow {
		position: absolute;
		border-radius: 50%;
		filter: blur(10px);
	}

	.glow-a {
		width: min(58vw, 720px);
		aspect-ratio: 1;
		right: -14vw;
		top: 8vh;
		background: radial-gradient(circle, rgb(117 216 249 / 18%) 0%, transparent 62%);
	}

	.glow-b {
		width: min(48vw, 560px);
		aspect-ratio: 1;
		left: -18vw;
		bottom: -16vh;
		background: radial-gradient(circle, rgb(126 181 253 / 15%) 0%, transparent 64%);
	}

	.grain {
		position: absolute;
		inset: 0;
		opacity: 0.2;
		background-image: radial-gradient(rgb(190 226 255 / 20%) 0.5px, transparent 0.6px);
		background-size: 7px 7px;
		mask-image: linear-gradient(180deg, rgb(0 0 0 / 60%), transparent 70%);
	}

	.top {
		position: relative;
		z-index: 1;
	}

	.hero {
		position: relative;
		z-index: 1;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		justify-content: center;
		flex: 1;
		width: min(780px, 100%);
		padding: clamp(54px, 10vh, 126px) 0 clamp(44px, 8vh, 92px);
	}

	.eyebrow {
		display: inline-flex;
		align-items: center;
		gap: 9px;
		margin-bottom: 22px;
		padding: 6px 13px 6px 7px;
		border: 1px solid var(--line-suggestion);
		border-radius: var(--radius-pill);
		background: var(--surface-suggestion);
		color: var(--text-suggestion);
		font-family: var(--font-ui);
		font-size: 12.5px;
		font-weight: 500;
		letter-spacing: 0.01em;
		line-height: 1.2;
	}

	h1 {
		margin: 0 0 22px;
		color: var(--text-primary);
		font-family: var(--font-display);
		font-size: clamp(42px, 6.2vw, 88px);
		font-weight: 700;
		letter-spacing: clamp(-3.4px, -0.34vw, -1.4px);
		line-height: 1.02;
		text-wrap: balance;
	}

	.lede {
		max-width: 580px;
		margin: 0 0 34px;
		color: var(--text-suggestion);
		font-family: var(--font-ui);
		font-size: clamp(15px, 1.25vw, 18px);
		font-weight: 400;
		line-height: 1.58;
		letter-spacing: -0.2px;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
	}

	.primary,
	.secondary {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 48px;
		padding: 0 24px;
		border-radius: var(--radius-control);
		font-family: var(--font-ui);
		font-size: 14.5px;
		font-weight: 600;
		letter-spacing: -0.16px;
		text-decoration: none;
		transition:
			transform var(--dur-hover) ease,
			filter var(--dur-hover) ease,
			background var(--dur-hover) ease,
			border-color var(--dur-hover) ease;
	}

	.primary {
		background: linear-gradient(202deg, var(--action-start) 0%, var(--action-end) 100%);
		color: var(--icon-on-action);
		box-shadow: 0 14px 34px rgb(38 141 196 / 24%);
	}

	.primary:hover {
		filter: brightness(1.07);
		transform: translateY(-1px);
	}

	.secondary {
		border: 1px solid var(--line-suggestion);
		background: var(--surface-suggestion);
		color: var(--text-suggestion);
		backdrop-filter: blur(12px);
	}

	.secondary:hover {
		border-color: rgb(186 238 255 / 42%);
		background: rgb(20 45 76 / 92%);
		color: var(--text-primary);
		transform: translateY(-1px);
	}

	.foot {
		position: relative;
		z-index: 1;
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 10px;
		padding-top: 18px;
		border-top: 1px solid var(--line-divider);
		color: var(--text-credits);
		font-family: var(--font-ui);
		font-size: 11.5px;
		font-weight: 400;
		letter-spacing: 0.01em;
		line-height: 1.3;
	}

	@media (max-width: 600px) {
		.landing {
			padding-top: 20px;
		}

		.hero {
			padding-top: 48px;
		}

		h1 {
			font-size: clamp(36px, 11.4vw, 48px);
			letter-spacing: -1.8px;
		}

		.eyebrow {
			font-size: 11.5px;
		}

		.actions {
			width: 100%;
		}

		.primary,
		.secondary {
			flex: 1 1 140px;
		}
	}
</style>
