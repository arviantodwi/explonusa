<script lang="ts">
	import '@fontsource-variable/inter/wght.css';
	import '@fontsource-variable/manrope/wght.css';
	import '$lib/styles/tokens.css';
	import '../app.css';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

{@render children()}
