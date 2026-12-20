<script lang="ts">
	import { discovery } from '$lib/state/discovery.svelte';
	import { guides, places, type GuideKey } from '$lib/data/places';
	import AskBar from './AskBar.svelte';
	import Icon from './Icon.svelte';
	import TideOrb from './TideOrb.svelte';

	const times = ['08:00', '11:00', '17:30'];

	const guide = $derived(discovery.currentGuide);
	const place = $derived(discovery.detailPlace);
	const panelTitle = $derived(
		discovery.mode === 'detail'
			? 'Place guide'
			: discovery.mode === 'saved' || discovery.mode === 'trips'
				? 'Your library'
				: 'Explonusa AI',
	);

	const backLabel = $derived.by(() => {
		if (discovery.priorPage === 'guide' && discovery.priorGuideKey) {
			return guides[discovery.priorGuideKey].title;
		}
		if (discovery.priorPage === 'saved') return 'Saved places';
		return 'Back to Indonesia';
	});

	function metaFor(plan: boolean, placeIndex: number, index: number): string {
		const item = places[placeIndex];
		if (!item) return '';
		if (!plan) return item.area;
		if (placeIndex < 3) {
			const time = guide?.key === 'quick' && index === 1 ? '13:30' : (times[index] ?? times[2]);
			return `${time} · ${item.tag}`;
		}
		return item.area;
	}

	function similarGuide(index: number): { key: GuideKey; label: string } {
		if (index < 3) return { key: 'bali', label: 'A day in Bali' };
		if (index === 4 || index === 7) return { key: 'diving', label: 'Explore similar places' };
		if (index === 6) return { key: 'temples', label: 'Explore similar places' };
		return { key: 'walks', label: 'Explore similar places' };
	}
</script>

<aside class="panel" aria-label="Explore with Explonusa">
	<header class="panel-top">
		<TideOrb size={32} />
		<h2>{panelTitle}</h2>
		<button
			type="button"
			class="icon-btn"
			aria-label="Ask a new question"
			title="New question"
			onclick={() => {
				discovery.dismiss();
				discovery.requestAskFocus();
			}}
		>
			<Icon name="new" size={18} />
		</button>
		<button
			type="button"
			class="icon-btn"
			aria-label="Close panel"
			title="Close"
			onclick={() => discovery.dismiss()}
		>
			<Icon name="close" size={18} />
		</button>
	</header>

	<div class="panel-scroll">
		{#if discovery.mode === 'guide' && guide}
			<div class="panel-enter">
				<h1>{guide.title}</h1>
				<p class="guide-copy">{guide.copy}</p>
				<div class="rows">
					{#each guide.ids as id, index (id)}
						{@const item = places[id]}
						{#if item}
							<div
								class="result"
								class:hero={index === 0}
								class:lit={discovery.highlightedStop === index}
								role="group"
								aria-label={`Stop ${index + 1}: ${item.name}`}
								onmouseenter={() => discovery.highlightStop(index)}
								onmouseleave={() => discovery.highlightStop(-1)}
							>
								<button type="button" class="row-main" onclick={() => discovery.showDetail(id)}>
									{#if item.src}
										<img src={item.src} alt="" loading="lazy" decoding="async" />
									{:else}
										<span class="thumb-placeholder"><Icon name="map" size={20} /></span>
									{/if}
									<span class="number">{index + 1}</span>
									<span class="row-text">
										<strong>{item.name}</strong>
										<small>{metaFor(true, id, index)}</small>
									</span>
								</button>
								<button
									type="button"
									class="save"
									class:on={discovery.isSaved(id)}
									aria-label={discovery.isSaved(id) ? `Unsave ${item.name}` : `Save ${item.name}`}
									aria-pressed={discovery.isSaved(id)}
									onclick={() => discovery.toggleSaved(id)}
								>
									<Icon name="bookmark" size={18} filled={discovery.isSaved(id)} />
								</button>
							</div>
						{/if}
					{/each}
				</div>
				<button
					type="button"
					class="cta"
					class:on={discovery.isTrip(guide.key)}
					onclick={() => discovery.toggleTrip(guide.key)}
				>
					<Icon name={discovery.isTrip(guide.key) ? 'check' : 'plus'} size={18} />
					{discovery.isTrip(guide.key) ? 'Added to My trips' : 'Add to My trips'}
				</button>
			</div>
		{:else if discovery.mode === 'detail' && place}
			{@const similar = similarGuide(place.id)}
			<div class="panel-enter">
				<button type="button" class="back" onclick={() => discovery.detailBack()}>
					<Icon name="left" size={16} />
					<span>{backLabel}</span>
				</button>
				<h1>{place.name}</h1>
				{#if place.src}
					<img class="detail-image" src={place.src} alt={place.name} decoding="async" />
				{/if}
				<p class="kicker">{place.area} &nbsp;·&nbsp; {place.tag}</p>
				<p class="detail-note">{place.note}</p>
				<button
					type="button"
					class="cta"
					class:on={discovery.isSaved(place.id)}
					onclick={() => discovery.toggleSaved(place.id)}
				>
					<Icon name="bookmark" size={18} filled={discovery.isSaved(place.id)} />
					{discovery.isSaved(place.id) ? 'Saved' : 'Save place'}
				</button>
				<button type="button" class="subtle" onclick={() => discovery.showGuide(similar.key)}>
					<Icon name="map" size={18} />
					{similar.label}
				</button>
			</div>
		{:else if discovery.mode === 'saved'}
			<div class="panel-enter">
				<h1>Saved</h1>
				{#if discovery.saved.length}
					<div class="rows">
						{#each discovery.saved as id, index (id)}
							{@const item = places[id]}
							{#if item}
								<div class="result">
									<button type="button" class="row-main" onclick={() => discovery.showDetail(id)}>
										{#if item.src}
											<img src={item.src} alt="" loading="lazy" decoding="async" />
										{:else}
											<span class="thumb-placeholder"><Icon name="map" size={20} /></span>
										{/if}
										<span class="row-text">
											<strong>{item.name}</strong>
											<small>{metaFor(false, id, index)}</small>
										</span>
									</button>
									<button
										type="button"
										class="save on"
										aria-label={`Unsave ${item.name}`}
										aria-pressed="true"
										onclick={() => discovery.toggleSaved(id)}
									>
										<Icon name="bookmark" size={18} filled />
									</button>
								</div>
							{/if}
						{/each}
					</div>
				{:else}
					<p class="empty-copy">
						Tap the bookmark on a place to keep it here. Start with a day trip through Tabanan.
					</p>
					<button type="button" class="cta" onclick={() => discovery.showGuide('bali')}>
						<Icon name="sunrise" size={18} />
						A day in Bali
					</button>
				{/if}
			</div>
		{:else if discovery.mode === 'trips'}
			<div class="panel-enter">
				<h1>My trips</h1>
				{#if discovery.trips.length}
					<div class="rows">
						{#each discovery.trips as key (key)}
							{@const trip = guides[key]}
							{@const first = places[trip.ids[0]]}
							<div class="result">
								<button type="button" class="row-main" onclick={() => discovery.showGuide(key)}>
									{#if first?.src}
										<img src={first.src} alt="" loading="lazy" decoding="async" />
									{:else}
										<span class="thumb-placeholder"><Icon name="map" size={20} /></span>
									{/if}
									<span class="row-text">
										<strong>{trip.title}</strong>
										<small>{trip.ids.length} places</small>
									</span>
								</button>
								<button
									type="button"
									class="save"
									aria-label={`Remove ${trip.title}`}
									onclick={() => discovery.removeTrip(key)}
								>
									<Icon name="close" size={17} />
								</button>
							</div>
						{/each}
					</div>
				{:else}
					<p class="empty-copy">
						Add a guide to keep its stops together. Start with a day trip through Tabanan.
					</p>
					<button type="button" class="cta" onclick={() => discovery.showGuide('bali')}>
						<Icon name="sunrise" size={18} />
						A day in Bali
					</button>
				{/if}
			</div>
		{:else if discovery.mode === 'unmatched'}
			<div class="panel-enter">
				<h1>Where to next?</h1>
				<p class="detail-note">
					This prototype has a few sample guides. Try a day in Bali, a dive trip or a temple visit.
					You can also ask for a city or regency by name.
				</p>
				<button type="button" class="menu-line" onclick={() => discovery.showGuide('bali')}>
					<Icon name="sunrise" size={18} /><span>A day in Bali</span><Icon name="right" size={16} />
				</button>
				<button type="button" class="menu-line" onclick={() => discovery.showGuide('diving')}>
					<Icon name="waves" size={18} /><span>Dive spots</span><Icon name="right" size={16} />
				</button>
				<button type="button" class="menu-line" onclick={() => discovery.showGuide('temples')}>
					<Icon name="temple" size={18} /><span>Temple trails</span><Icon name="right" size={16} />
				</button>
				<button
					type="button"
					class="menu-line"
					onclick={() => {
						discovery.dismiss();
						discovery.requestSearchFocus();
					}}
				>
					<Icon name="search" size={18} /><span>Find a city or regency</span><Icon
						name="right"
						size={16}
					/>
				</button>
			</div>
		{/if}
	</div>

	<div class="panel-ask">
		<AskBar variant="panel" />
	</div>
</aside>

<style>
	.panel {
		position: absolute;
		top: 102px;
		left: var(--inset-side);
		bottom: 32px;
		z-index: var(--z-panel);
		display: flex;
		flex-direction: column;
		width: clamp(370px, 26vw, 412px);
		max-height: calc(100% - 134px);
		border: 1px solid var(--line-control);
		border-radius: var(--radius-panel);
		background: rgb(11 27 48 / 93%);
		box-shadow: var(--shadow-panel);
		backdrop-filter: blur(26px) saturate(126%);
		overflow: hidden;
		animation: panel-in var(--dur-panel) cubic-bezier(0.22, 0.8, 0.24, 1) both;
	}

	@keyframes panel-in {
		from {
			opacity: 0;
			transform: translateX(-16px);
		}
		to {
			opacity: 1;
			transform: translateX(0);
		}
	}

	.panel-top {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 18px 16px 12px 20px;
		flex: none;
	}

	.panel-top :global(.orb) {
		width: 32px !important;
		height: 32px !important;
	}

	.panel-top h2 {
		margin-right: auto;
		color: var(--text-suggestion);
		font-family: var(--font-ui);
		font-size: 14px;
		font-weight: 600;
		letter-spacing: -0.1px;
		line-height: 1.2;
	}

	.icon-btn {
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		border-radius: 50%;
		color: var(--text-placeholder);
		transition:
			background var(--dur-hover) ease,
			color var(--dur-hover) ease;
	}

	.icon-btn:hover {
		background: rgb(126 181 253 / 14%);
		color: var(--text-primary);
	}

	.panel-scroll {
		flex: 1;
		min-height: 0;
		overflow: auto;
		overscroll-behavior: contain;
		padding: 6px 20px 16px;
		scrollbar-width: thin;
		scrollbar-color: rgb(186 220 255 / 20%) transparent;
	}

	.panel-enter {
		animation: content-in var(--dur-panel) ease both;
	}

	@keyframes content-in {
		from {
			opacity: 0;
			transform: translateY(8px);
		}
		to {
			opacity: 1;
			transform: translateY(0);
		}
	}

	h1 {
		margin: 0 0 12px;
		color: var(--text-primary);
		font-family: var(--font-display);
		font-size: 32px;
		font-weight: 700;
		letter-spacing: -1.1px;
		line-height: 1.1;
		text-wrap: balance;
	}

	.guide-copy,
	.detail-note,
	.empty-copy {
		margin: 0 0 18px;
		color: var(--text-suggestion);
		font-family: var(--font-ui);
		font-size: 15px;
		font-weight: 400;
		line-height: 1.5;
		letter-spacing: -0.12px;
	}

	.back {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		margin: 0 0 14px;
		color: var(--text-placeholder);
		font-family: var(--font-ui);
		font-size: 13.5px;
		font-weight: 500;
		letter-spacing: -0.1px;
		line-height: 1.2;
		transition: color var(--dur-hover) ease;
	}

	.back:hover {
		color: var(--text-primary);
	}

	.rows {
		display: flex;
		flex-direction: column;
		gap: 10px;
		margin-bottom: 18px;
	}

	.result {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 6px;
		border: 1px solid transparent;
		border-radius: var(--radius-card);
		background: rgb(16 35 59 / 58%);
		transition:
			background var(--dur-hover) ease,
			border-color var(--dur-hover) ease;
	}

	.result:hover,
	.result.lit,
	.result.hero {
		border-color: var(--line-control);
		background: rgb(24 53 84 / 72%);
	}

	.row-main {
		display: flex;
		align-items: center;
		flex: 1;
		min-width: 0;
		gap: 11px;
		text-align: left;
		border-radius: var(--radius-inset);
	}

	.row-main img,
	.thumb-placeholder {
		flex: none;
		width: 68px;
		height: 56px;
		object-fit: cover;
		border-radius: var(--radius-inset);
		background: linear-gradient(145deg, rgb(40 84 118 / 65%), rgb(10 27 48 / 80%));
	}

	.result.hero .row-main img {
		width: 78px;
		height: 64px;
	}

	.thumb-placeholder {
		display: grid;
		place-items: center;
		color: var(--icon-suggestion);
	}

	.number {
		display: grid;
		place-items: center;
		flex: none;
		width: 24px;
		height: 24px;
		border-radius: 50%;
		background: linear-gradient(202deg, var(--action-start), var(--action-end));
		color: var(--icon-on-action);
		font-family: var(--font-display);
		font-size: 12px;
		font-weight: 700;
		line-height: 1;
	}

	.row-text {
		display: flex;
		flex-direction: column;
		gap: 3px;
		min-width: 0;
	}

	.row-text strong {
		color: var(--text-primary);
		font-family: var(--font-ui);
		font-size: 15px;
		font-weight: 600;
		letter-spacing: -0.17px;
		line-height: 1.2;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.row-text small {
		color: var(--text-placeholder);
		font-family: var(--font-ui);
		font-size: 12.5px;
		font-weight: 400;
		letter-spacing: -0.05px;
		line-height: 1.25;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.save {
		display: grid;
		place-items: center;
		flex: none;
		width: 34px;
		height: 34px;
		border-radius: 50%;
		color: var(--text-placeholder);
		transition:
			color var(--dur-hover) ease,
			background var(--dur-hover) ease;
	}

	.save:hover {
		color: var(--text-primary);
		background: rgb(126 181 253 / 14%);
	}

	.save.on {
		color: var(--icon-suggestion);
	}

	.cta,
	.subtle {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		width: 100%;
		min-height: 46px;
		border-radius: 23px;
		font-family: var(--font-ui);
		font-size: 14px;
		font-weight: 600;
		letter-spacing: -0.12px;
		line-height: 1.2;
		transition:
			filter var(--dur-hover) ease,
			background var(--dur-hover) ease,
			color var(--dur-hover) ease,
			border-color var(--dur-hover) ease;
	}

	.cta {
		color: var(--icon-on-action);
		background: linear-gradient(202deg, var(--action-start) 0%, var(--action-end) 100%);
		box-shadow: 0 10px 26px rgb(36 139 196 / 22%);
	}

	.cta:hover {
		filter: brightness(1.06);
	}

	.cta.on {
		border: 1px solid var(--line-suggestion);
		background: var(--surface-suggestion);
		color: var(--text-suggestion);
		box-shadow: none;
	}

	.subtle {
		margin-top: 10px;
		border: 1px solid var(--line-suggestion);
		background: rgb(16 35 59 / 62%);
		color: var(--text-suggestion);
	}

	.subtle:hover {
		background: rgb(24 53 84 / 80%);
		border-color: rgb(186 238 255 / 36%);
		color: var(--text-primary);
	}

	.detail-image {
		width: 100%;
		aspect-ratio: 16 / 10;
		object-fit: cover;
		border-radius: var(--radius-card);
		margin-bottom: 16px;
		background: var(--relief-lowlands);
		box-shadow: 0 14px 34px rgb(0 5 16 / 50%);
	}

	.kicker {
		margin: 0 0 9px;
		color: var(--icon-suggestion);
		font-family: var(--font-ui);
		font-size: 11.5px;
		font-weight: 600;
		letter-spacing: 0.12em;
		line-height: 1.3;
		text-transform: uppercase;
	}

	.menu-line {
		display: flex;
		align-items: center;
		gap: 11px;
		width: 100%;
		min-height: 44px;
		margin-top: 8px;
		padding: 0 12px;
		border: 1px solid var(--line-control);
		border-radius: var(--radius-inset);
		background: rgb(16 35 59 / 52%);
		color: var(--text-suggestion);
		font-family: var(--font-ui);
		font-size: 14px;
		font-weight: 500;
		text-align: left;
		transition:
			background var(--dur-hover) ease,
			border-color var(--dur-hover) ease,
			color var(--dur-hover) ease;
	}

	.menu-line span {
		flex: 1;
	}

	.menu-line :global(svg) {
		color: var(--icon-suggestion);
	}

	.menu-line:hover {
		background: rgb(26 57 90 / 82%);
		border-color: rgb(186 238 255 / 36%);
		color: var(--text-primary);
	}

	.panel-ask {
		flex: none;
		padding: 10px 14px 14px;
		border-top: 1px solid rgb(166 203 233 / 12%);
	}

	@media (max-width: 820px) {
		.panel {
			top: auto;
			left: 12px;
			right: 12px;
			bottom: 12px;
			width: auto;
			max-height: min(46vh, 390px);
			max-height: min(46dvh, 390px);
			border-radius: var(--radius-panel);
			animation-name: sheet-in;
		}

		@keyframes sheet-in {
			from {
				opacity: 0;
				transform: translateY(18px);
			}
			to {
				opacity: 1;
				transform: translateY(0);
			}
		}

		.panel-top {
			padding: 14px 12px 8px 16px;
		}

		.panel-scroll {
			padding: 4px 16px 12px;
		}

		h1 {
			font-size: 25px;
			letter-spacing: -0.8px;
		}

		.panel-ask {
			padding: 8px 12px 12px;
		}
	}

	@media (max-height: 730px) and (min-width: 821px) {
		.panel {
			top: 86px;
			bottom: 20px;
			max-height: calc(100% - 106px);
		}
	}
</style>
