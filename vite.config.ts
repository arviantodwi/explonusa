import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite-plus';

export default defineConfig({
	plugins: [
		sveltekit({
			adapter: adapter({ fallback: 'index.html' }),
		}),
	],
	build: {
		// The explore route intentionally bundles the generated 514-region dataset and geometry.
		chunkSizeWarningLimit: 900,
	},
	lint: {
		ignorePatterns: ['.svelte-kit/**', 'build/**', 'playwright-report/**', 'test-results/**'],
		options: {
			typeAware: true,
			typeCheck: true,
		},
	},
	fmt: {
		singleQuote: true,
		useTabs: true,
		svelte: true,
		ignorePatterns: [
			'.svelte-kit/**',
			'.openchamber/**',
			'build/**',
			'playwright-report/**',
			'test-results/**',
			'pnpm-lock.yaml',
			'src/lib/data/*.generated.json',
		],
	},
});
