<script lang="ts">
	interface Props {
		name: string;
		size?: number;
		strokeWidth?: number;
		filled?: boolean;
		class?: string;
	}

	let {
		name,
		size = 20,
		strokeWidth = 1.65,
		filled = false,
		class: className = '',
	}: Props = $props();

	const icons: Record<string, string> = {
		search: '<circle cx="11" cy="11" r="7"/><path d="m16.2 16.2 4.8 4.8"/>',
		clear: '<path d="m6 6 12 12M18 6 6 18"/>',
		close: '<path d="m6 6 12 12M18 6 6 18"/>',
		sunrise:
			'<path d="M2 17h20M4 21h16M7 17a5 5 0 0 1 10 0M12 9V2m-3 3 3-3 3 3M4 10l1 1m14 0 1-1"/>',
		waves:
			'<path d="M2 6q2.5-3 5 0t5 0 5 0 5 0M2 12q2.5-3 5 0t5 0 5 0 5 0M2 18q2.5-3 5 0t5 0 5 0 5 0"/>',
		temple: '<path d="M2 8 12 3l10 5H2Zm3 3v6m5-6v6m4-6v6m5-6v6M2 21h20M5 17h14"/>',
		shuffle: '<path d="M3 6c7 0 9 12 17 12m-3-3 3 3-3 3M3 18q4 0 6-3m6-7q2-2 5-2m-3-3 3 3-3 3"/>',
		globe:
			'<circle cx="12" cy="12" r="9.6"/><path d="M3 9h3l3 3v2l2 2v4M11 3v3l3 2v3l-3 1m3-1h4l2 3v4M5 6l3 2"/>',
		earth:
			'<circle cx="12" cy="12" r="9.5"/><path d="M3 9.5h3.4l2.7 2.6v2l1.8 1.8v4.2M10.9 2.6v3l3 2v2.8l-2.8.9m2.8-.9h3.7l1.9 2.7v4M5.2 5.8l2.8 1.8"/>',
		down: '<path d="m6 9 6 6 6-6"/>',
		right: '<path d="m9 6 6 6-6 6"/>',
		left: '<path d="m15 6-6 6 6 6"/>',
		layers: '<path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5"/>',
		fit: '<path d="M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5"/>',
		plus: '<path d="M5 12h14M12 5v14"/>',
		minus: '<path d="M5 12h14"/>',
		up: '<path d="M5 12 12 5l7 7M12 5v15"/>',
		'arrow-up': '<path d="M12 19V5M5 12l7-7 7 7"/>',
		open: '<path d="M6 18 18 6M6 6h12v12"/>',
		check: '<path d="m4 13 5 5 11-12"/>',
		new: '<path d="M11 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-6M9 15l1-4 9-9 3 3-9 9z"/>',
		compass: '<circle cx="12" cy="12" r="9.5"/><path d="m16.5 7.5-2.9 6.1-6.1 2.9 2.9-6.1z"/>',
		map: '<path d="m2 5 6-2 8 3 6-2v15l-6 2-8-3-6 2zM8 3v15m8-12v15"/>',
		bookmark: '<path d="M7 3h10a1.8 1.8 0 0 1 1.8 1.8V21L12 16.8 5.2 21V4.8A1.8 1.8 0 0 1 7 3Z"/>',
		sound: '<path d="M3 10v4M7.5 5v14M12 8v8M16.5 3v18M21 9v6"/>',
		refresh: '<path d="M20 7v5h-5M4 17v-5h5M6.1 8.5A7 7 0 0 1 19 10M5 14a7 7 0 0 0 12.9 1.5"/>',
	};

	const markup = $derived(icons[name] ?? icons.globe);
</script>

<svg
	class={className}
	width={size}
	height={size}
	viewBox="0 0 24 24"
	fill={filled ? 'currentColor' : 'none'}
	stroke="currentColor"
	stroke-width={strokeWidth}
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
	focusable="false"
>
	{@html markup}
</svg>
