import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import type { MapEngine } from '../src/lib/engine';
import { paddedFieldRect, viewRectBig } from '../src/lib/engine/big-world';
import {
	cameraForPoint,
	cameraForZoomAt,
	limitCamera,
	viewForCamera,
	type Rect,
} from '../src/lib/engine/camera';
import {
	decodeTerrariumTile,
	decodeTilePixels,
	terrariumDetailLayout,
	terrariumNeighborRingTiles,
	terrariumParentTiles,
} from '../src/lib/engine/tiles';
import {
	breakMidRelief,
	breakTerrarium,
	stubTerrarium,
	stubTorajaTerrarium,
	terrariumTilePng,
} from './helpers';

const ROOT = process.cwd();
const QA_FIXTURE_DIR = path.join(ROOT, 'e2e/fixtures/zoom-qa');
const STATIC_TEXTURE_DIR = path.join(ROOT, 'static/shaders/textures');

interface QaCamera {
	L: number;
	T: number;
	w: number;
	h: number;
	z: number;
}

const KALBAR: QaCamera = { L: 501, T: 250, w: 480, h: 270, z: 4 };
const SINTANG: QaCamera = { L: 630, T: 315.5, w: 240, h: 135, z: 8 };
const BADUNG: QaCamera = { L: 819, T: 670.5, w: 80, h: 45, z: 24 };

function collectErrors(page: Page): string[] {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
	page.on('console', (message) => {
		if (message.type() === 'error') errors.push(`console.error: ${message.text()}`);
	});
	return errors;
}

async function attrs(page: Page): Promise<Record<string, string>> {
	return page.locator('main.explore').evaluate((node) => {
		const out: Record<string, string> = {};
		for (const attr of node.attributes) {
			if (attr.name.startsWith('data-')) out[attr.name] = attr.value;
		}
		return out;
	});
}

async function waitForAttrs(
	page: Page,
	predicate: (values: Record<string, string>) => boolean,
	timeout = 30_000,
): Promise<Record<string, string>> {
	await expect.poll(async () => predicate(await attrs(page)), { timeout }).toBe(true);
	return attrs(page);
}

async function openExplore(
	page: Page,
	options: { terrains?: 'stub' | 'break' | 'none'; breakMid?: boolean } = {},
): Promise<void> {
	const terrainMode = options.terrains ?? 'stub';
	if (terrainMode === 'stub') await stubTerrarium(page);
	else if (terrainMode === 'break') await breakTerrarium(page);
	if (options.breakMid) await breakMidRelief(page);
	await page.goto('/explore');
	await expect(page.locator('[data-map-ready="true"]')).toBeVisible({ timeout: 90_000 });
}

async function setQaCamera(page: Page, camera: QaCamera): Promise<void> {
	const cx = camera.L + camera.w / 2;
	const cy = camera.T + camera.h / 2;
	await page.evaluate(
		({ x, y, z }) => {
			const map = (
				window as unknown as {
					__explonusaMap: { flyToCamera: (camera: unknown, ms?: number) => void };
				}
			).__explonusaMap;
			map.flyToCamera({ x, y, z }, 0);
		},
		{ x: cx / 1.2, y: (cy + 64.8) / 1.2, z: camera.z },
	);
}

async function setQ4Camera(page: Page, camera: { x: number; y: number; z: number }): Promise<void> {
	await page.evaluate((value) => {
		const map = (
			window as unknown as {
				__explonusaMap: { flyToCamera: (camera: unknown, ms?: number) => void };
			}
		).__explonusaMap;
		map.flyToCamera(value, 0);
	}, camera);
}

/** Fail the first requested tile URL a bounded number of times with HTTP 503. */
async function stubFirstTileFailures(
	page: Page,
	maxFailures: number,
): Promise<{ counts: Map<string, number>; firstUrl: () => string }> {
	const body = terrariumTilePng();
	const counts = new Map<string, number>();
	let firstUrl = '';
	await page.route('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/**', async (route) => {
		const url = route.request().url();
		const count = (counts.get(url) ?? 0) + 1;
		counts.set(url, count);
		if (!firstUrl) firstUrl = url;
		if (url === firstUrl && count <= maxFailures) {
			await route.fulfill({
				status: 503,
				contentType: 'text/plain',
				body: 'temporarily unavailable',
			});
			return;
		}
		await route.fulfill({ status: 200, contentType: 'image/png', body });
	});
	return { counts, firstUrl: () => firstUrl };
}

async function waitQaCameraField(page: Page, camera: QaCamera, timeout = 35_000) {
	const cx = camera.L + camera.w / 2;
	const cy = camera.T + camera.h / 2;
	const expectedCamera = `${(cx / 1.2).toFixed(4)},${((cy + 64.8) / 1.2).toFixed(4)},${camera.z.toFixed(4)}`;
	const expectedField = [
		camera.L - camera.w * 0.055,
		camera.T - camera.h * 0.055,
		camera.w * 1.11,
		camera.h * 1.11,
	]
		.map((value) => value.toFixed(3))
		.join(',');
	return waitForAttrs(
		page,
		(values) =>
			values['data-camera'] === expectedCamera &&
			values['data-zoom-mode'] === 'zoom' &&
			values['data-field-source'] === 'worker' &&
			values['data-field-rect'] === expectedField,
		timeout,
	);
}

async function setQaCameraAndWait(page: Page, camera: QaCamera, timeout = 35_000) {
	await setQaCamera(page, camera);
	return waitQaCameraField(page, camera, timeout);
}

test.describe('Zoom QA fixture renders', () => {
	test('three approved presets match zoom-qa reference PNGs through the real shader pipeline', async ({
		page,
	}) => {
		test.setTimeout(120_000);
		const errors = collectErrors(page);
		await page.route('**/__zoomqa__/**', async (route) => {
			const url = new URL(route.request().url());
			const name = decodeURIComponent(url.pathname.split('/__zoomqa__/')[1]);
			let file: string;
			if (name === 'zoom-qa.json') file = path.join(QA_FIXTURE_DIR, 'zoom-qa.json');
			else if (name.startsWith('indonesia-big-2026-qa-')) {
				file = path.join(QA_FIXTURE_DIR, 'textures', name);
			} else file = path.join(STATIC_TEXTURE_DIR, name);
			await route.fulfill({ path: file });
		});
		await page.goto('/', { waitUntil: 'networkidle' });
		const cases = [
			{ id: 'BGhzu', reference: 'west-kalimantan-4x.png' },
			{ id: 'ObV6s', reference: 'sintang-8x.png' },
			{ id: 'zs9IT', reference: 'badung-24x.png' },
		];
		const metrics: Array<Record<string, number | string>> = [];
		for (const item of cases) {
			const result = await page.evaluate(async (frameId) => {
				const fixtureModule = ['/src/lib/engine', 'qa-fixture.ts'].join('/');
				const mod = (await import(/* @vite-ignore */ fixtureModule)) as {
					renderQaFixture: (id: string) => Promise<{
						dataUrl: string;
						width: number;
						height: number;
						glVersion: string;
					}>;
				};
				return mod.renderQaFixture(frameId);
			}, item.id);
			const actual = PNG.sync.read(Buffer.from(result.dataUrl.split(',')[1], 'base64'));
			const reference = PNG.sync.read(
				fs.readFileSync(path.join(QA_FIXTURE_DIR, 'references', item.reference)),
			);
			expect(actual.width).toBe(1920);
			expect(actual.height).toBe(1080);
			let maxChannel = 0;
			let maxPixel = 0;
			const sum = [0, 0, 0];
			let over5 = 0;
			let over10 = 0;
			const pixels = 1920 * 1080;
			for (let i = 0; i < pixels; i++) {
				const o = i * 4;
				let pixelMax = 0;
				for (let c = 0; c < 3; c++) {
					const diff = Math.abs(actual.data[o + c] - reference.data[o + c]);
					if (diff > maxChannel) maxChannel = diff;
					if (diff > pixelMax) pixelMax = diff;
					sum[c] += diff;
					if (diff > 5) over5++;
					if (diff > 10) over10++;
				}
				if (pixelMax > maxPixel) maxPixel = pixelMax;
			}
			const channels = pixels * 3;
			const mean = sum.map((value) => value / pixels);
			const entry = {
				frame: item.id,
				maxChannel,
				maxPixel,
				mean0: Number(mean[0].toFixed(4)),
				mean1: Number(mean[1].toFixed(4)),
				mean2: Number(mean[2].toFixed(4)),
				over5,
				over10,
			};
			metrics.push(entry);
			console.log('zoom-qa-fixture', JSON.stringify(entry));
			// SwiftShader differs from the Pen export by small floating-point/rounding
			// amounts on smooth gradients and high-frequency surf crests; guard both
			// global mean error and the share of large outlier channels.
			expect(Math.max(...mean)).toBeLessThanOrEqual(1);
			expect(over5 / channels).toBeLessThanOrEqual(0.0001);
			expect(maxChannel).toBeLessThanOrEqual(160);
		}
		expect(metrics).toHaveLength(3);
		expect(errors).toEqual([]);
	});

	test('Fit parity vs responsive stays within 2/255 at the five responsive sizes', async ({
		page,
	}) => {
		test.setTimeout(180_000);
		await page.goto('/', { waitUntil: 'networkidle' });
		const sizes: Array<[number, number]> = [
			[1600, 960],
			[1920, 1080],
			[2560, 1440],
			[3840, 2160],
			[3440, 1440],
		];
		for (const [width, height] of sizes) {
			const result = await page.evaluate(
				async ({ width, height }) => {
					const fixtureModule = ['/src/lib/engine', 'qa-fixture.ts'].join('/');
					const mod = (await import(/* @vite-ignore */ fixtureModule)) as {
						measureFitParity: (
							w: number,
							h: number,
						) => Promise<{
							maxDiff: number;
							meanDiff: number;
							channelsWithin2: number;
							channels: number;
						}>;
					};
					return mod.measureFitParity(width, height);
				},
				{ width, height },
			);
			console.log('fit-parity', JSON.stringify({ width, height, ...result }));
			expect(result.maxDiff, `${width}x${height}`).toBeLessThanOrEqual(2);
		}
	});
});

test.describe('Live zoom worker and terrain', () => {
	test.use({
		viewport: { width: 1920, height: 1080 },
		deviceScaleFactor: 1,
		reducedMotion: 'reduce',
	});

	test('West Kalimantan 4x uses mid z7, definition 0.8871542 and makes no tile requests', async ({
		page,
	}) => {
		test.setTimeout(120_000);
		const errors = collectErrors(page);
		const tileRequests: string[] = [];
		page.on('request', (request) => {
			if (request.url().includes('elevation-tiles-prod/terrarium'))
				tileRequests.push(request.url());
		});
		await openExplore(page);
		await setQaCamera(page, KALBAR);
		const values = await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === '617.5000,374.8333,4.0000' &&
				data['data-zoom-mode'] === 'zoom' &&
				data['data-field-source'] === 'worker' &&
				data['data-field-rect'] === '474.600,235.150,532.800,299.700' &&
				data['data-terrain-source'] === 'mid',
			35_000,
		);
		expect(values['data-definition']).toBe('0.8871542');
		expect(values['data-field-z']).toBe('4.0000');
		expect(values['data-terrain-z']).toBe('7');
		expect(values['data-terrain-step']).toBe('1.000000');
		expect(values['data-worker-mid']).toBe('ready');
		expect(tileRequests).toHaveLength(0);
		const pixel = await page.locator('canvas.map').evaluate((canvas) => {
			const element = canvas as HTMLCanvasElement;
			const gl = (element.getContext('webgl2') ?? element.getContext('webgl')) as
				| WebGL2RenderingContext
				| WebGLRenderingContext;
			const out = new Uint8Array(4);
			gl.readPixels(
				Math.floor(element.width / 2),
				Math.floor(element.height / 2),
				1,
				1,
				gl.RGBA,
				gl.UNSIGNED_BYTE,
				out,
			);
			return [...out];
		});
		expect(pixel[0] + pixel[1] + pixel[2]).toBeGreaterThan(20);
		expect(errors).toEqual([]);
	});

	test('Sintang 8x and Badung 24x stream local terrain and resolve pointer IDs', async ({
		page,
	}) => {
		test.setTimeout(120_000);
		const errors = collectErrors(page);
		await openExplore(page);
		await setQaCamera(page, SINTANG);
		const sintang = await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === '625.0000,373.1667,8.0000' &&
				data['data-field-source'] === 'worker' &&
				data['data-terrain-source'] === 'local',
			35_000,
		);
		expect(sintang['data-terrain-z']).toBe('8');
		expect(sintang['data-terrain-step']).toBe('0.500000');
		expect(sintang['data-definition']).toBe('1.0000000');
		await page.mouse.move(1150, 647);
		await expect(page.locator('.region-readout')).toContainText('Sintang');
		const sintangPick = await page.evaluate(() => {
			const map = (
				window as unknown as {
					__explonusaMap: { pickClient: (x: number, y: number) => unknown };
				}
			).__explonusaMap;
			return map.pickClient(1150, 647);
		});
		expect(sintangPick).toEqual({ regionId: 319, island: 1 });

		await setQaCamera(page, BADUNG);
		const badung = await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === '715.8333,631.5000,24.0000' &&
				data['data-field-rect'] === '814.600,668.025,88.800,49.950' &&
				data['data-field-source'] === 'worker' &&
				data['data-terrain-source'] === 'local',
			35_000,
		);
		expect(badung['data-terrain-z']).toBe('10');
		expect(badung['data-terrain-step']).toBe('0.125000');
		expect(badung['data-definition']).toBe('1.0000000');
		await page.mouse.move(979, 543);
		await expect(page.locator('.region-readout')).toContainText('Badung');
		const badungPick = await page.evaluate(() => {
			const map = (
				window as unknown as {
					__explonusaMap: { pickClient: (x: number, y: number) => unknown };
				}
			).__explonusaMap;
			return map.pickClient(979, 543);
		});
		expect(badungPick).toEqual({ regionId: 276, island: 15 });
		expect(errors).toEqual([]);
	});

	test('1.12x/5.6x definitions, 160x and back cover the full zoom range', async ({ page }) => {
		test.setTimeout(180_000);
		const errors = collectErrors(page);
		await openExplore(page);
		const center = { x: 625, y: 373 };
		await page.evaluate(
			({ x, y }) =>
				(
					window as unknown as {
						__explonusaMap: { flyToCamera: (camera: unknown, ms?: number) => void };
					}
				).__explonusaMap.flyToCamera({ x, y, z: 1.12 }, 0),
			center,
		);
		let values = await waitForAttrs(
			page,
			(data) =>
				data['data-zoom-mode'] === 'responsive' &&
				data['data-definition'] === '0.0000000' &&
				data['data-field-source'] === 'home',
		);
		expect(values['data-worker-mid']).toBe('idle');

		await page.evaluate(
			({ x, y }) =>
				(
					window as unknown as {
						__explonusaMap: { flyToCamera: (camera: unknown, ms?: number) => void };
					}
				).__explonusaMap.flyToCamera({ x, y, z: 1.13 }, 0),
			center,
		);
		values = await waitForAttrs(
			page,
			(data) =>
				data['data-zoom-mode'] === 'zoom' &&
				data['data-field-source'] === 'worker' &&
				Math.abs(Number(data['data-definition']) - 0.0000912) < 0.000001,
			25_000,
		);
		expect(Number(values['data-definition'])).toBeGreaterThan(0);
		expect(Number(values['data-definition'])).toBeLessThan(0.001);

		await page.evaluate(
			({ x, y }) =>
				(
					window as unknown as {
						__explonusaMap: { flyToCamera: (camera: unknown, ms?: number) => void };
					}
				).__explonusaMap.flyToCamera({ x, y, z: 5.6 }, 0),
			center,
		);
		values = await waitForAttrs(
			page,
			(data) =>
				data['data-field-z'] === '5.6000' &&
				data['data-field-source'] === 'worker' &&
				data['data-definition'] === '1.0000000',
			25_000,
		);
		expect(values['data-definition']).toBe('1.0000000');

		await page.evaluate(
			({ x, y }) =>
				(
					window as unknown as {
						__explonusaMap: { flyToCamera: (camera: unknown, ms?: number) => void };
					}
				).__explonusaMap.flyToCamera({ x, y, z: 160 }, 0),
			center,
		);
		values = await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === '625.0000,373.0000,160.0000' &&
				data['data-field-z'] === '160.0000' &&
				data['data-field-source'] === 'worker' &&
				data['data-definition'] === '1.0000000',
			25_000,
		);
		await expect(page.locator('.scale-label')).toHaveText('2 km');

		await page.getByRole('button', { name: 'Fit Indonesia' }).click();
		values = await waitForAttrs(
			page,
			(data) =>
				data['data-zoom-mode'] === 'responsive' &&
				data['data-field-source'] === 'home' &&
				data['data-camera'] === '800.0000,480.0000,1.0000',
			20_000,
		);
		expect(values['data-definition']).toBe('0.0000000');
		await expect(page.locator('.scale-label')).toHaveText('500 km');
		await expect(page.getByRole('button', { name: 'Zoom out' })).toBeDisabled();
		expect(errors).toEqual([]);
	});

	test('tile failure keeps mid relief and mid failure falls back to overview', async ({ page }) => {
		test.setTimeout(120_000);
		const errors = collectErrors(page);
		await openExplore(page, { terrains: 'break' });
		await setQaCamera(page, SINTANG);
		let values = await waitForAttrs(
			page,
			(data) =>
				data['data-field-source'] === 'worker' &&
				data['data-worker-mid'] === 'ready' &&
				data['data-terrain-error'] !== '',
			35_000,
		);
		expect(values['data-terrain-source']).toBe('mid');
		expect(values['data-terrain-z']).toBe('7');
		expect(values['data-terrain-step']).toBe('1.000000');
		expect(values['data-definition']).toBe('1.0000000');
		expect(values['data-detail-accepted']).toBe('0');
		await page.waitForTimeout(250);
		values = await attrs(page);
		expect(values['data-terrain-source']).toBe('mid');
		expect(values['data-detail-accepted']).toBe('0');

		const page2 = await page.context().newPage();
		const errors2 = collectErrors(page2);
		await openExplore(page2, { terrains: 'break', breakMid: true });
		await setQaCamera(page2, KALBAR);
		const values2 = await waitForAttrs(
			page2,
			(data) =>
				data['data-field-source'] === 'worker' &&
				data['data-worker-mid'] === 'failed' &&
				data['data-terrain-error'] !== '',
			35_000,
		);
		expect(values2['data-terrain-source']).toBe('overview');
		expect(values2['data-definition']).toBe('0.0000000');
		expect(values2['data-terrain-z']).toBe('0');
		expect(values2['data-detail-accepted']).toBe('0');
		await page2.close();
		expect(errors.filter((line) => !line.includes('image') && !line.includes('Image'))).toEqual([]);
		expect(errors2.filter((line) => !line.includes('image') && !line.includes('Image'))).toEqual(
			[],
		);
	});

	test('rapid pan rejects stale worker replies and accepts only the latest field', async ({
		page,
	}) => {
		test.setTimeout(120_000);
		const errors = collectErrors(page);
		await openExplore(page);
		await setQaCamera(page, SINTANG);
		await page.waitForFunction(
			() => document.querySelector('main.explore')?.getAttribute('data-field-requested') === '1',
			undefined,
			{ timeout: 10_000, polling: 10 },
		);
		// Move before the first field returns: the old reply must be discarded.
		await setQaCamera(page, BADUNG);
		const values = await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === '715.8333,631.5000,24.0000' &&
				data['data-field-source'] === 'worker' &&
				data['data-field-rect'] === '814.600,668.025,88.800,49.950' &&
				Number(data['data-stale-mask-replies']) >= 1 &&
				Number(data['data-field-requested']) >= 2,
			40_000,
		);
		expect(values['data-field-rect']).toBe('814.600,668.025,88.800,49.950');
		expect(Number(values['data-stale-mask-replies'])).toBeGreaterThanOrEqual(1);
		expect(Number(values['data-field-requested'])).toBeGreaterThanOrEqual(2);
		expect(errors).toEqual([]);
	});

	test('reduced motion freezes time at 1.78 and skips DEM transitions; normal motion fades DEMs', async ({
		page,
	}) => {
		test.setTimeout(120_000);
		const errors = collectErrors(page);
		await openExplore(page);
		// Non-zero duration flight snaps immediately under reduced motion.
		await page.evaluate(() => {
			const map = (
				window as unknown as {
					__explonusaMap: { flyToCamera: (camera: unknown, ms?: number) => void };
				}
			).__explonusaMap;
			map.flyToCamera({ x: 625, y: 373.1667, z: 8 }, 500);
		});
		const values = await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === '625.0000,373.1667,8.0000' &&
				data['data-field-source'] === 'worker' &&
				data['data-terrain-source'] === 'local',
			35_000,
		);
		expect(values['data-reduced-motion']).toBe('true');
		expect(values['data-still-time']).toBe('1.7800');
		expect(values['data-prior-active']).toBe('false');
		expect(values['data-resolve']).toBe('1.0000');

		// Normal motion observes the 420ms DEM fade via world-space prior resolve.
		await page.emulateMedia({ reducedMotion: 'no-preference' });
		await waitForAttrs(page, (data) => data['data-reduced-motion'] === 'false', 5000);
		const samples = await page.evaluate(async () => {
			const node = document.querySelector('main.explore') as HTMLElement;
			const out: Array<{ terrain: string; prior: string; resolve: number }> = [];
			// Software GL can block timers longer than the entire fade. Record
			// the first presented frame even when the next one has settled.
			const observer = new MutationObserver(() => {
				out.push({
					terrain: node.dataset.terrainSource ?? '',
					prior: node.dataset.priorActive ?? '',
					resolve: Number(node.dataset.resolve ?? '1'),
				});
			});
			observer.observe(node, {
				attributeFilter: ['data-prior-active', 'data-resolve', 'data-terrain-source'],
			});
			const map = (window as unknown as { __explonusaMap: MapEngine }).__explonusaMap;
			map.flyToCamera({ x: 617.5, y: 374.8333, z: 4 }, 0);
			const start = performance.now();
			while (performance.now() - start < 7000) {
				await new Promise(requestAnimationFrame);
				const last = out.at(-1);
				if (
					last?.prior === 'false' &&
					last.terrain === 'mid' &&
					out.some((s) => s.prior === 'true')
				)
					break;
			}
			observer.disconnect();
			return out;
		});
		expect(samples.some((sample) => sample.prior === 'true')).toBe(true);
		expect(samples.some((sample) => sample.prior === 'true' && sample.resolve < 1)).toBe(true);
		const last = samples[samples.length - 1];
		expect(last.prior).toBe('false');
		expect(last.resolve).toBe(1);
		expect(last.terrain).toBe('mid');
		expect(errors.filter((line) => !line.includes('image') && !line.includes('Image'))).toEqual([]);
	});

	test('resize preserves deep zoom selection and Fit on ultrawide returns responsive home', async ({
		page,
	}) => {
		test.setTimeout(120_000);
		const errors = collectErrors(page);
		await openExplore(page);
		await setQaCameraAndWait(page, SINTANG);
		await expect
			.poll(async () => (await attrs(page))['data-terrain-source'], { timeout: 30_000 })
			.toBe('local');
		const point = await page.evaluate(() => {
			const map = (
				window as unknown as {
					__explonusaMap: { project: (x: number, y: number) => { x: number; y: number } };
				}
			).__explonusaMap;
			return map.project(600, 390);
		});
		await page.mouse.click(point.x, point.y);
		const readout = page.locator('.region-readout');
		await expect(readout).toHaveClass(/visible/);
		await expect(readout).toContainText('Sintang');
		await page.mouse.move(5, 1050);
		await expect(readout).toHaveClass(/visible/);
		const before = await page.evaluate(() => {
			const map = (
				window as unknown as {
					__explonusaMap: { getView: () => { camera: { x: number; y: number; z: number } } };
				}
			).__explonusaMap;
			return map.getView().camera;
		});
		expect(before.z).toBeGreaterThan(8);
		const beforeAccepted = Number((await attrs(page))['data-field-accepted']);

		await page.setViewportSize({ width: 2560, height: 1440 });
		await expect(page.locator('main.explore')).toHaveAttribute('data-home-scale', '1.6000');
		const after = await page.evaluate(() => {
			const map = (
				window as unknown as {
					__explonusaMap: { getView: () => { camera: { x: number; y: number; z: number } } };
				}
			).__explonusaMap;
			return map.getView().camera;
		});
		expect(after.x).toBeCloseTo(before.x, 2);
		expect(after.y).toBeCloseTo(before.y, 2);
		expect(after.z).toBeCloseTo(before.z, 4);
		await expect(readout).toHaveClass(/visible/);
		await expect(readout).toContainText('Sintang');
		await expect
			.poll(async () => Number((await attrs(page))['data-field-accepted']), { timeout: 20_000 })
			.toBeGreaterThan(beforeAccepted);

		await page.setViewportSize({ width: 3440, height: 1440 });
		await page.getByRole('button', { name: 'Fit Indonesia' }).click();
		let values = await waitForAttrs(
			page,
			(data) =>
				data['data-zoom-mode'] === 'responsive' &&
				data['data-field-source'] === 'home' &&
				data['data-camera'] === '800.0000,480.0000,1.0000',
			20_000,
		);
		await expect(page.locator('.scale-label')).toHaveText('250 km');
		await expect(readout).not.toHaveClass(/visible/);
		const wing = await page.locator('canvas.map').evaluate((canvas) => {
			const element = canvas as HTMLCanvasElement;
			const gl = (element.getContext('webgl2') ?? element.getContext('webgl')) as
				| WebGL2RenderingContext
				| WebGLRenderingContext;
			const sample = (cssX: number, cssY: number) => {
				const sx = element.width / element.clientWidth;
				const sy = element.height / element.clientHeight;
				const out = new Uint8Array(4);
				gl.readPixels(
					Math.round(cssX * sx),
					element.height - 1 - Math.round(cssY * sy),
					1,
					1,
					gl.RGBA,
					gl.UNSIGNED_BYTE,
					out,
				);
				return [...out];
			};
			return { land: sample(3280, 1000), sea: sample(1720, 720) };
		});
		expect(wing.land).not.toEqual([4, 10, 21, 255]);
		expect(wing.land[0] + wing.land[1] + wing.land[2]).toBeGreaterThan(
			wing.sea[0] + wing.sea[1] + wing.sea[2] + 50,
		);
		values = await attrs(page);
		expect(values['data-field-source']).toBe('home');
		expect(errors).toEqual([]);
	});

	test('stale worker protocol reply is rejected and replayed on a fresh worker URL', async ({
		page,
	}) => {
		test.setTimeout(120_000);
		const errors = collectErrors(page);
		const workerRequests: string[] = [];
		// A stale/dev-cached worker answers with the old protocol version. The
		// pipeline must reject that reply, terminate the worker, respawn once with
		// `worker_retry=1`, and replay the latest mask job without accepting zeros.
		const staleWorkerScript = `self.onmessage = (event) => {
			const d = event.data;
			if (!d || d.type !== 'masks') return;
			const n = d.w * d.h * 3;
			const ids = new Uint8Array(n);
			const dist = new Uint8Array(n);
			self.postMessage({
				type: 'masks', protocol: 0, current: d.current, view: d.view,
				w: d.w, h: d.h, z: d.z, density: d.density, ids, dist
			}, [ids.buffer, dist.buffer]);
		};`;
		await page.route(/\/masks\.worker\.ts\?worker_file&type=module/, async (route) => {
			const url = route.request().url();
			workerRequests.push(url);
			if (!url.includes('worker_retry=')) {
				await route.fulfill({
					status: 200,
					contentType: 'text/javascript',
					body: staleWorkerScript,
				});
			} else {
				await route.continue();
			}
		});
		await stubTerrarium(page);
		await page.goto('/explore');
		await expect(page.locator('[data-map-ready="true"]')).toBeVisible({ timeout: 90_000 });
		await setQaCamera(page, SINTANG);
		const values = await waitForAttrs(
			page,
			(data) =>
				data['data-field-source'] === 'worker' &&
				data['data-field-rect'] === '616.800,308.075,266.400,149.850' &&
				data['data-worker-rejected'] === '1' &&
				data['data-worker-restarts'] === '1' &&
				data['data-field-accepted'] === '1' &&
				data['data-terrain-source'] === 'local',
			45_000,
		);
		expect(values['data-worker-error']).toBe('');
		expect(workerRequests.filter((url) => !url.includes('worker_retry='))).toHaveLength(1);
		expect(workerRequests.some((url) => url.includes('worker_retry=1'))).toBe(true);
		expect(errors).toEqual([]);
	});

	test('returning to the same view after a rejected in-flight field re-requests it', async ({
		page,
	}) => {
		test.setTimeout(120_000);
		const errors = collectErrors(page);
		await openExplore(page);
		await setQaCamera(page, SINTANG);
		await page.waitForFunction(
			() => document.querySelector('main.explore')?.getAttribute('data-field-requested') === '1',
			undefined,
			{ timeout: 10_000, polling: 10 },
		);
		// Leave before the first field arrives so the reply is rejected as stale,
		// then return to the exact same camera/buffer key.
		await page.evaluate(() => {
			(
				window as unknown as {
					__explonusaMap: { flyToCamera: (camera: unknown, ms?: number) => void };
				}
			).__explonusaMap.flyToCamera({ x: 800, y: 480, z: 1 }, 0);
		});
		await waitForAttrs(page, (data) => data['data-zoom-mode'] === 'responsive', 10_000);
		await setQaCamera(page, SINTANG);
		const values = await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === '625.0000,373.1667,8.0000' &&
				data['data-field-source'] === 'worker' &&
				data['data-field-rect'] === '616.800,308.075,266.400,149.850' &&
				Number(data['data-field-requested']) >= 2 &&
				Number(data['data-stale-mask-replies']) >= 1,
			40_000,
		);
		expect(Number(values['data-field-accepted'])).toBeGreaterThanOrEqual(1);
		expect(errors).toEqual([]);
	});

	test('Tana Toraja 6.5x real Terrarium tiles stay smooth through the live worker path', async ({
		page,
	}) => {
		test.setTimeout(150_000);
		const errors = collectErrors(page);
		await page.setViewportSize({ width: 1920, height: 1008 });
		const tileRequests = await stubTorajaTerrarium(page);
		await page.goto('/explore');
		await expect(page.locator('[data-map-ready="true"]')).toBeVisible({ timeout: 90_000 });
		await page.evaluate(() => {
			const map = (
				window as unknown as {
					__explonusaMap: {
						setSelected: (hit: { regionId: number; island: number }) => void;
						flyToCamera: (camera: unknown, ms?: number) => void;
					};
				}
			).__explonusaMap;
			map.setSelected({ regionId: 416, island: 4 });
			map.flyToCamera({ x: 830.68, y: 469.2474, z: 6.5 }, 0);
		});
		const values = await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === '830.6800,469.2474,6.5000' &&
				data['data-zoom-mode'] === 'zoom' &&
				data['data-field-source'] === 'worker' &&
				data['data-field-rect'] === '832.878,412.229,327.877,172.135' &&
				data['data-terrain-source'] === 'local' &&
				data['data-terrain-z'] === '8' &&
				data['data-terrain-step'] === '0.500000' &&
				data['data-definition'] === '1.0000000' &&
				data['data-prior-active'] === 'false' &&
				data['data-resolve'] === '1.0000',
			60_000,
		);
		expect(values['data-terrain-error']).toBe('');
		expect(values['data-worker-error']).toBe('');
		expect(tileRequests).toHaveLength(28);
		expect(tileRequests.some((url) => url.endsWith('/8/209/128.png'))).toBe(true);
		expect(tileRequests.some((url) => url.endsWith('/8/215/131.png'))).toBe(true);
		await page.mouse.move(5, 1000);
		await page.waitForTimeout(300);
		const dataUrl = await page
			.locator('canvas.map')
			.evaluate((node) => (node as HTMLCanvasElement).toDataURL('image/png'));
		const actual = PNG.sync.read(Buffer.from(dataUrl.split(',')[1], 'base64'));
		expect(actual.width).toBe(1920);
		expect(actual.height).toBe(1008);
		const width = actual.width;
		const height = actual.height;
		const luma = (index: number) =>
			0.2126 * actual.data[index * 4] +
			0.7152 * actual.data[index * 4 + 1] +
			0.0722 * actual.data[index * 4 + 2];
		const count = (width - 2) * (height - 2);
		const laplacians = new Float32Array(count);
		let cursor = 0;
		let sum = 0;
		let over40 = 0;
		for (let y = 1; y < height - 1; y++) {
			for (let x = 1; x < width - 1; x++) {
				const index = y * width + x;
				const value = Math.abs(
					4 * luma(index) -
						luma(index - 1) -
						luma(index + 1) -
						luma(index - width) -
						luma(index + width),
				);
				laplacians[cursor++] = value;
				sum += value;
				if (value > 40) over40++;
			}
		}
		laplacians.sort();
		const metrics = {
			laplacianMean: Number((sum / count).toFixed(3)),
			laplacianP95: Number(laplacians[Math.floor(count * 0.95)].toFixed(2)),
			fractionOver40: Number((over40 / count).toFixed(4)),
		};
		console.log('toraja-terrain-regression', JSON.stringify(metrics));
		// Clean SwiftShader render: mean ~9.8, p95 ~38.3, >40 fraction ~0.048.
		// The noisy stale-tab screenshot measured mean ~18.9-23.4, p95 ~101-115,
		// >40 fraction ~0.128-0.159; these bounds fail that speckled state.
		expect(metrics.laplacianMean).toBeLessThanOrEqual(14);
		expect(metrics.laplacianP95).toBeLessThanOrEqual(60);
		expect(metrics.fractionOver40).toBeLessThanOrEqual(0.09);
		expect(errors.filter((line) => !line.includes('image') && !line.includes('Image'))).toEqual([]);
	});

	test('ocean and out-of-home picks stay null with no ID wrapping', async ({ page }) => {
		test.setTimeout(120_000);
		const errors = collectErrors(page);
		await openExplore(page);
		await setQaCameraAndWait(page, SINTANG);
		const picks = await page.evaluate(() => {
			const map = (
				window as unknown as {
					__explonusaMap: {
						pickWorld: (x: number, y: number) => unknown;
						pickClient: (x: number, y: number) => unknown;
					};
				}
			).__explonusaMap;
			let ocean: { x: number; y: number } | null = null;
			for (let y = 120; y < 960 && !ocean; y += 120) {
				for (let x = 120; x < 1800; x += 120) {
					if (map.pickClient(x, y) === null) {
						ocean = { x, y };
						break;
					}
				}
			}
			return {
				leftWing: map.pickWorld(-5, 480),
				rightWing: map.pickWorld(1605, 480),
				farOcean: map.pickWorld(10, 900),
				sintang: map.pickWorld(600, 390),
				ocean,
			};
		});
		expect(picks.leftWing).toBeNull();
		expect(picks.rightWing).toBeNull();
		expect(picks.farOcean).toBeNull();
		expect(picks.sintang).toEqual({ regionId: 319, island: 1 });
		expect(picks.ocean).not.toBeNull();
		const readout = page.locator('.region-readout');
		const cameraBefore = (await attrs(page))['data-camera'];
		await page.mouse.move(picks.ocean?.x ?? 120, picks.ocean?.y ?? 120);
		await page.waitForTimeout(250);
		await expect(readout).not.toHaveClass(/visible/);
		await page.mouse.click(picks.ocean?.x ?? 120, picks.ocean?.y ?? 120);
		await page.waitForTimeout(400);
		expect((await attrs(page))['data-camera']).toBe(cameraBefore);
		expect(errors).toEqual([]);
	});
});

test.describe('Fixed-zoom pan continuity and terrain recovery', () => {
	test.use({
		viewport: { width: 1600, height: 960 },
		deviceScaleFactor: 1,
		reducedMotion: 'reduce',
	});

	const Z9_CAMERA = { x: 625, y: 373, z: 16.95 };
	const PAN_CAMERA = { x: 625, y: 373, z: 29.19 };
	const PAN_CAMERA_STRING = '625.0000,373.0000,29.1900';

	test('stationary z9 recovery after a transient tile failure keeps one mask rebuild', async ({
		page,
	}) => {
		test.setTimeout(120_000);
		const errors = collectErrors(page);
		const stub = await stubFirstTileFailures(page, 2);
		await openExplore(page, { terrains: 'none' });
		await setQ4Camera(page, Z9_CAMERA);
		const values = await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === '625.0000,373.0000,16.9500' &&
				data['data-zoom-mode'] === 'zoom' &&
				data['data-field-source'] === 'worker' &&
				data['data-terrain-source'] === 'local' &&
				data['data-terrain-z'] === '9' &&
				data['data-terrain-step'] === '0.250000' &&
				data['data-terrain-error'] === '' &&
				data['data-detail-accepted'] === '1' &&
				data['data-resolve'] === '1.0000' &&
				data['data-prior-active'] === 'false',
			40_000,
		);
		expect(values['data-field-requested']).toBe('1');
		expect(values['data-field-accepted']).toBe('1');
		const failingUrl = stub.firstUrl();
		expect(failingUrl).not.toBe('');
		expect(stub.counts.get(failingUrl)).toBeGreaterThanOrEqual(3);
		expect(errors).toEqual([]);
	});

	test('permanent tile failure stays bounded on mid relief without spinning', async ({ page }) => {
		test.setTimeout(120_000);
		const errors = collectErrors(page);
		const stub = await stubFirstTileFailures(page, Number.POSITIVE_INFINITY);
		await openExplore(page, { terrains: 'none' });
		await setQ4Camera(page, Z9_CAMERA);
		const initial = await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === '625.0000,373.0000,16.9500' &&
				data['data-field-source'] === 'worker' &&
				data['data-terrain-source'] === 'mid' &&
				data['data-terrain-z'] === '7' &&
				data['data-terrain-step'] === '1.000000' &&
				data['data-terrain-error'] !== '' &&
				data['data-detail-accepted'] === '0',
			40_000,
		);
		expect(initial['data-field-requested']).toBe('1');
		expect(initial['data-field-accepted']).toBe('1');
		expect(initial['data-definition']).toBe('1.0000000');
		const failingUrl = stub.firstUrl();
		expect(failingUrl).not.toBe('');
		const initialFailures = stub.counts.get(failingUrl) ?? 0;
		await page.waitForTimeout(4600);
		const boundedRequests = stub.counts.get(failingUrl) ?? 0;
		expect(boundedRequests).toBeGreaterThan(initialFailures);
		expect(boundedRequests).toBeLessThanOrEqual(10);
		await page.waitForTimeout(850);
		expect(stub.counts.get(failingUrl) ?? 0).toBe(boundedRequests);
		const values = await attrs(page);
		expect(values['data-terrain-source']).toBe('mid');
		expect(values['data-terrain-z']).toBe('7');
		expect(values['data-terrain-step']).toBe('1.000000');
		expect(values['data-field-source']).toBe('worker');
		expect(values['data-terrain-error']).not.toBe('');
		expect(values['data-detail-accepted']).toBe('0');
		expect(values['data-field-requested']).toBe('1');
		expect(values['data-field-accepted']).toBe('1');
		expect(errors).toEqual([]);
	});

	test('terrain-only retry survives a pointer drag and release on the same field', async ({
		page,
	}) => {
		test.setTimeout(120_000);
		const errors = collectErrors(page);
		await stubFirstTileFailures(page, 2);
		await openExplore(page, { terrains: 'none' });
		await setQ4Camera(page, Z9_CAMERA);
		await page.waitForFunction(
			() => {
				const node = document.querySelector('main.explore');
				return (
					node?.getAttribute('data-field-accepted') === '1' &&
					node?.getAttribute('data-terrain-error') !== ''
				);
			},
			undefined,
			{ timeout: 40_000, polling: 10 },
		);
		// A tiny drag stays inside the accepted field coverage; the bounded
		// terrain-only retry must not be cancelled by pointer/drag/release.
		await page.mouse.move(800, 480);
		await page.mouse.down();
		await page.mouse.move(806, 480, { steps: 2 });
		await page.mouse.up();
		const values = await waitForAttrs(
			page,
			(data) =>
				data['data-field-source'] === 'worker' &&
				data['data-terrain-source'] === 'local' &&
				data['data-terrain-z'] === '9' &&
				data['data-terrain-step'] === '0.250000' &&
				data['data-terrain-error'] === '' &&
				data['data-detail-accepted'] === '1' &&
				data['data-resolve'] === '1.0000' &&
				data['data-prior-active'] === 'false',
			40_000,
		);
		expect(values['data-field-requested']).toBe('1');
		expect(values['data-field-accepted']).toBe('1');
		expect(errors).toEqual([]);
	});

	test('fixed-zoom pan keeps partial local terrain across crop edges and refills', async ({
		page,
	}) => {
		test.setTimeout(150_000);
		const errors = collectErrors(page);
		await openExplore(page);
		await setQ4Camera(page, PAN_CAMERA);
		const initial = await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === PAN_CAMERA_STRING &&
				data['data-zoom-mode'] === 'zoom' &&
				data['data-field-source'] === 'worker' &&
				data['data-terrain-source'] === 'local' &&
				data['data-terrain-z'] === '10' &&
				data['data-terrain-step'] === '0.125000' &&
				data['data-resolve'] === '1.0000' &&
				data['data-prior-active'] === 'false',
			45_000,
		);
		const baseRequested = Number(initial['data-field-requested']);

		// Tiny pan (>5 px drag threshold) inside valid coverage must not refill.
		await page.mouse.move(800, 480);
		await page.mouse.down();
		await page.mouse.move(807, 480, { steps: 2 });
		await page.mouse.up();
		await page.waitForTimeout(450);
		const tiny = await attrs(page);
		expect(Number(tiny['data-field-requested'])).toBe(baseRequested);
		expect(tiny['data-terrain-source']).toBe('local');
		expect(tiny['data-field-source']).toBe('worker');
		await setQ4Camera(page, PAN_CAMERA);
		await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === PAN_CAMERA_STRING &&
				data['data-terrain-source'] === 'local' &&
				data['data-field-source'] === 'worker',
			20_000,
		);
		await page.waitForTimeout(250);
		const beforeH = await attrs(page);
		expect(Number(beforeH['data-field-requested'])).toBe(baseRequested);
		const beforeHRequested = Number(beforeH['data-field-requested']);
		const beforeHFieldRev = Number(beforeH['data-field-revision']);
		const beforeHDetail = Number(beforeH['data-detail-accepted']);

		// Horizontal drag across the padded crop edge (+87 then +89 px).
		await page.mouse.move(660, 415);
		await page.mouse.down();
		await page.mouse.move(747, 415, { steps: 4 });
		await page.waitForTimeout(120);
		const at87 = await attrs(page);
		expect(at87['data-terrain-source']).toBe('local');
		expect(at87['data-field-source']).toBe('worker');
		expect(at87['data-terrain-z']).toBe('10');
		expect(at87['data-terrain-step']).toBe('0.125000');
		await page.mouse.move(749, 415, { steps: 1 });
		const heldH = await waitForAttrs(
			page,
			(data) =>
				Number(data['data-field-requested']) > beforeHRequested &&
				data['data-terrain-source'] === 'local' &&
				data['data-field-source'] === 'worker' &&
				data['data-terrain-z'] === '10' &&
				data['data-terrain-step'] === '0.125000',
			15_000,
		);
		const heldHCamera = heldH['data-camera'];
		expect(heldHCamera).not.toBe(PAN_CAMERA_STRING);
		await page.mouse.up();
		const settledH = await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === heldHCamera &&
				data['data-terrain-source'] === 'local' &&
				data['data-field-source'] === 'worker' &&
				data['data-terrain-z'] === '10' &&
				data['data-terrain-step'] === '0.125000' &&
				Number(data['data-field-revision']) > beforeHFieldRev &&
				Number(data['data-detail-accepted']) > beforeHDetail &&
				data['data-resolve'] === '1.0000' &&
				data['data-prior-active'] === 'false',
			45_000,
		);
		expect(Number(settledH['data-field-requested'])).toBeGreaterThan(beforeHRequested);

		// Vertical drag across the padded crop edge (+52 then +54 px).
		const beforeV = await attrs(page);
		const beforeVRequested = Number(beforeV['data-field-requested']);
		const beforeVFieldRev = Number(beforeV['data-field-revision']);
		const beforeVDetail = Number(beforeV['data-detail-accepted']);
		await page.mouse.move(800, 430);
		await page.mouse.down();
		await page.mouse.move(800, 482, { steps: 4 });
		await page.waitForTimeout(120);
		const at52 = await attrs(page);
		expect(at52['data-terrain-source']).toBe('local');
		expect(at52['data-field-source']).toBe('worker');
		expect(at52['data-terrain-z']).toBe('10');
		expect(at52['data-terrain-step']).toBe('0.125000');
		await page.mouse.move(800, 484, { steps: 1 });
		const heldV = await waitForAttrs(
			page,
			(data) =>
				Number(data['data-field-requested']) > beforeVRequested &&
				data['data-terrain-source'] === 'local' &&
				data['data-field-source'] === 'worker' &&
				data['data-terrain-z'] === '10' &&
				data['data-terrain-step'] === '0.125000',
			15_000,
		);
		const heldVCamera = heldV['data-camera'];
		await page.mouse.up();
		const settledV = await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === heldVCamera &&
				data['data-terrain-source'] === 'local' &&
				data['data-field-source'] === 'worker' &&
				data['data-terrain-z'] === '10' &&
				data['data-terrain-step'] === '0.125000' &&
				Number(data['data-field-revision']) > beforeVFieldRev &&
				Number(data['data-detail-accepted']) > beforeVDetail &&
				data['data-resolve'] === '1.0000' &&
				data['data-prior-active'] === 'false',
			45_000,
		);
		expect(Number(settledV['data-field-requested'])).toBeGreaterThan(beforeVRequested);

		// Long drag more than one viewport and reverse settles local with no spin.
		const beforeLong = await attrs(page);
		const beforeLongFieldRev = Number(beforeLong['data-field-revision']);
		const beforeLongDetail = Number(beforeLong['data-detail-accepted']);
		await page.mouse.move(1200, 480);
		await page.mouse.down();
		await page.mouse.move(-500, 480, { steps: 4 });
		await page.waitForTimeout(80);
		await page.mouse.move(900, 480, { steps: 4 });
		await page.waitForTimeout(80);
		const heldLong = await attrs(page);
		const longCamera = heldLong['data-camera'];
		await page.mouse.up();
		const settledLong = await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === longCamera &&
				data['data-terrain-source'] === 'local' &&
				data['data-field-source'] === 'worker' &&
				data['data-terrain-z'] === '10' &&
				data['data-terrain-step'] === '0.125000' &&
				Number(data['data-field-revision']) > beforeLongFieldRev &&
				Number(data['data-detail-accepted']) > beforeLongDetail &&
				data['data-resolve'] === '1.0000' &&
				data['data-prior-active'] === 'false',
			45_000,
		);
		const longRequests = Number(settledLong['data-field-requested']);
		await page.waitForTimeout(650);
		expect(Number((await attrs(page))['data-field-requested'])).toBe(longRequests);
		expect(errors).toEqual([]);
	});

	test('rapid navigation under slow tiles aborts shared fetches and accepts only the latest field', async ({
		page,
	}) => {
		test.setTimeout(120_000);
		const errors = collectErrors(page);
		const body = terrariumTilePng();
		const tileUrls = new Map<string, number>();
		await page.route(
			'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/**',
			async (route) => {
				const url = route.request().url();
				tileUrls.set(url, (tileUrls.get(url) ?? 0) + 1);
				await new Promise((resolve) => setTimeout(resolve, 1300));
				try {
					await route.fulfill({ status: 200, contentType: 'image/png', body });
				} catch {
					// The worker aborted this shared tile fetch after a newer job started.
				}
			},
		);
		await openExplore(page, { terrains: 'none' });
		const camA = { x: 625, y: 373.1667, z: 8 };
		const camB = { x: 700, y: 373.1667, z: 8 };
		await setQ4Camera(page, camA);
		await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === '625.0000,373.1667,8.0000' &&
				Number(data['data-field-requested']) >= 1 &&
				Number(data['data-field-accepted']) >= 1,
			20_000,
		);
		// Let the first field reach tile fetching so later requests abort a shared tile.
		await expect.poll(() => tileUrls.size, { timeout: 20_000 }).toBeGreaterThan(0);
		await setQ4Camera(page, camB);
		await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === '700.0000,373.1667,8.0000' &&
				Number(data['data-field-requested']) >= 2 &&
				Number(data['data-field-accepted']) >= 2,
			30_000,
		);
		await setQ4Camera(page, camA);
		await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === '625.0000,373.1667,8.0000' &&
				Number(data['data-field-requested']) >= 3 &&
				Number(data['data-field-accepted']) >= 3,
			30_000,
		);
		await setQ4Camera(page, camB);
		const values = await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === '700.0000,373.1667,8.0000' &&
				data['data-zoom-mode'] === 'zoom' &&
				data['data-field-source'] === 'worker' &&
				data['data-field-rect'] === '706.800,303.080,266.400,159.840' &&
				data['data-field-z'] === '8.0000' &&
				data['data-terrain-source'] === 'local' &&
				data['data-terrain-z'] === '8' &&
				data['data-terrain-step'] === '0.500000' &&
				data['data-terrain-error'] === '' &&
				data['data-resolve'] === '1.0000' &&
				data['data-prior-active'] === 'false' &&
				Number(data['data-field-requested']) >= 4 &&
				Number(data['data-field-accepted']) >= 4,
			60_000,
		);
		expect(Number(values['data-field-accepted'])).toBeGreaterThanOrEqual(4);
		expect(Array.from(tileUrls.values()).some((count) => count > 0)).toBe(true);
		expect(Array.from(tileUrls.values()).some((count) => count > 1)).toBe(true);
		// Reduced-motion snap back to Fit still uses responsive home.
		await page.evaluate(() => {
			const map = (
				window as unknown as {
					__explonusaMap: { flyToCamera: (camera: unknown, ms?: number) => void };
				}
			).__explonusaMap;
			map.flyToCamera({ x: 800, y: 480, z: 1 }, 500);
		});
		const fit = await waitForAttrs(
			page,
			(data) =>
				data['data-zoom-mode'] === 'responsive' &&
				data['data-field-source'] === 'home' &&
				data['data-camera'] === '800.0000,480.0000,1.0000',
			10_000,
		);
		expect(fit['data-definition']).toBe('0.0000000');
		expect(errors).toEqual([]);
	});
});

test.describe('Tall-viewport vertical caps', () => {
	test.use({
		viewport: { width: 1200, height: 1600 },
		deviceScaleFactor: 1,
		reducedMotion: 'reduce',
	});

	test('tall viewport samples vertical context in caps and 16:9 ignores the caps texture', async ({
		page,
	}) => {
		test.setTimeout(120_000);
		// Synthetic vertical-context texture: bright north (top rows, high relief
		// luminance) and dark south (bottom rows). The relief shader maps cap.r/G/B
		// to coast, land coverage and relief luminance.
		const caps = new PNG({ width: 64, height: 64 });
		for (let y = 0; y < 64; y++) {
			for (let x = 0; x < 64; x++) {
				const o = (y * 64 + x) * 4;
				caps.data[o] = 200;
				caps.data[o + 1] = 255;
				caps.data[o + 2] = y < 32 ? 255 : 0;
				caps.data[o + 3] = 255;
			}
		}
		const capsPng = PNG.sync.write(caps);
		const context = page.context();
		const capture = async (
			width: number,
			height: number,
			syntheticCaps: boolean,
		): Promise<{ png: PNG; errors: string[]; capsRequests: number }> => {
			const tab = await context.newPage();
			await tab.setViewportSize({ width, height });
			const errors = collectErrors(tab);
			let capsRequests = 0;
			if (syntheticCaps) {
				await tab.route(
					'**/shaders/textures/indonesia-big-2026-vertical-context.png',
					async (route) => {
						capsRequests++;
						await route.fulfill({
							status: 200,
							contentType: 'image/png',
							body: capsPng,
						});
					},
				);
			}
			await tab.goto('/explore');
			await expect(tab.locator('[data-map-ready="true"]')).toBeVisible({ timeout: 90_000 });
			await tab.mouse.move(5, height - 5);
			await tab.waitForTimeout(200);
			const dataUrl = await tab
				.locator('canvas.map')
				.evaluate((node) => (node as HTMLCanvasElement).toDataURL('image/png'));
			await tab.close();
			return {
				png: PNG.sync.read(Buffer.from(dataUrl.split(',')[1], 'base64')),
				errors,
				capsRequests,
			};
		};
		const tall = await capture(1200, 1600, true);
		expect(tall.png.width).toBe(1200);
		expect(tall.png.height).toBe(1600);
		expect(tall.capsRequests).toBeGreaterThan(0);
		const landingError = (line: string) => !line.includes('image') && !line.includes('Image');
		expect(tall.errors.filter(landingError)).toEqual([]);
		const lumaBand = (image: PNG, y0: number, y1: number) => {
			let sum = 0;
			let count = 0;
			let min = Infinity;
			let max = -Infinity;
			for (let y = y0; y < y1; y += 4) {
				for (let x = 40; x < image.width - 40; x += 4) {
					const o = (y * image.width + x) * 4;
					const value =
						0.2126 * image.data[o] + 0.7152 * image.data[o + 1] + 0.0722 * image.data[o + 2];
					sum += value;
					count++;
					if (value < min) min = value;
					if (value > max) max = value;
				}
			}
			return { mean: sum / count, min, max };
		};
		// At 1200x1600 the north/south caps bands are ~440 CSS px tall and span
		// the full width; the synthetic texture makes north brighter than south.
		const top = lumaBand(tall.png, 20, 250);
		const bottom = lumaBand(tall.png, 1350, 1580);
		expect(top.mean).toBeGreaterThan(bottom.mean + 8);
		expect(top.max - top.min).toBeGreaterThan(4);
		// At 16:9 the caps branch is a no-op: replacing vertical-context.png must
		// not change any pixel.
		const wideBaseline = await capture(1600, 960, false);
		const wideSynthetic = await capture(1600, 960, true);
		expect(wideBaseline.errors.filter(landingError)).toEqual([]);
		expect(wideSynthetic.errors.filter(landingError)).toEqual([]);
		expect(wideSynthetic.capsRequests).toBeGreaterThan(0);
		let maxDiff = 0;
		for (let i = 0; i < wideBaseline.png.data.length; i++) {
			const diff = Math.abs(wideBaseline.png.data[i] - wideSynthetic.png.data[i]);
			if (diff > maxDiff) maxDiff = diff;
		}
		expect(maxDiff).toBe(0);
	});
});

test.describe('Terrarium PNG tile decoding', () => {
	test('exact decoder matches pngjs samples and heights for real RGB and synthetic RGBA tiles', async () => {
		const realPath = path.join(ROOT, 'e2e/fixtures/terrarium-toraja/8/209/128.png');
		const realBytes = new Uint8Array(fs.readFileSync(realPath));
		expect(realBytes[25]).toBe(2);
		const realPng = PNG.sync.read(fs.readFileSync(realPath));
		const realDecoded = await decodeTerrariumTile(realBytes);
		expect(realDecoded.width).toBe(256);
		expect(realDecoded.height).toBe(256);
		expect(Array.from(realDecoded.rgb.slice(0, 12))).toEqual([
			129, 137, 0, 129, 131, 0, 129, 115, 0, 129, 108, 0,
		]);
		const heightAt = (o: number) => {
			const metres =
				realPng.data[o] * 256 + realPng.data[o + 1] + realPng.data[o + 2] / 256 - 32768;
			return Math.min(255, Math.round(3.6 * Math.sqrt(Math.max(0, metres))));
		};
		let mismatches = 0;
		let minR = 255;
		let maxR = 0;
		let heightMismatches = 0;
		for (let i = 0; i < 256 * 256; i++) {
			const o = i * 3;
			const q = i * 4;
			for (let c = 0; c < 3; c++) {
				if (realDecoded.rgb[o + c] !== realPng.data[q + c]) mismatches++;
			}
			if (realPng.data[q] < minR) minR = realPng.data[q];
			if (realPng.data[q] > maxR) maxR = realPng.data[q];
			if (realDecoded.heights[i] !== heightAt(q)) heightMismatches++;
		}
		expect(mismatches).toBe(0);
		expect(heightMismatches).toBe(0);
		// The kept tile spans R=126..133, crossing the 127/128 high-byte step.
		expect(minR).toBeLessThanOrEqual(127);
		expect(maxR).toBeGreaterThanOrEqual(128);
		expect(decodeTilePixels(new Uint8Array([127, 255, 255]))[0]).toBe(0);
		expect(decodeTilePixels(new Uint8Array([128, 0, 0]))[0]).toBe(0);
		expect(decodeTilePixels(new Uint8Array([129, 0, 0]))[0]).toBe(58);

		const synthetic = terrariumTilePng();
		expect(synthetic[25]).toBe(6);
		const syntheticPng = PNG.sync.read(synthetic);
		const syntheticDecoded = await decodeTerrariumTile(
			new Uint8Array(synthetic.buffer, synthetic.byteOffset, synthetic.byteLength),
		);
		let syntheticMismatches = 0;
		for (let i = 0; i < 256 * 256; i++) {
			const o = i * 3;
			const q = i * 4;
			for (let c = 0; c < 3; c++) {
				if (syntheticDecoded.rgb[o + c] !== syntheticPng.data[q + c]) syntheticMismatches++;
			}
		}
		expect(syntheticMismatches).toBe(0);

		await expect(decodeTerrariumTile(new TextEncoder().encode('not-a-png'))).rejects.toThrow();
		await expect(
			decodeTerrariumTile(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0])),
		).rejects.toThrow();
		await expect(decodeTerrariumTile(realBytes.slice(0, realBytes.length - 24))).rejects.toThrow();
	});
});

test.describe('Persistent Terrarium tile cache', () => {
	test.use({
		viewport: { width: 1600, height: 960 },
		deviceScaleFactor: 1,
		reducedMotion: 'reduce',
	});

	const CACHE_CAMERA = { x: 625, y: 373, z: 16.95 };
	const CACHE_CAMERA_STRING = '625.0000,373.0000,16.9500';

	interface CacheStatsSnapshot {
		enabled: boolean;
		backend: string;
		entries: number;
		bytes: number;
		budgetBytes: number;
		prefetchEnabled: boolean;
	}

	interface ViewSnapshot {
		camera: { x: number; y: number; z: number };
		fieldRect: [number, number, number, number];
		fieldWidth: number;
		fieldHeight: number;
	}

	async function cacheStats(page: Page): Promise<CacheStatsSnapshot> {
		return page.evaluate(() => {
			const hook = (
				window as unknown as {
					__explonusaTileCache: { stats: () => Promise<CacheStatsSnapshot> };
				}
			).__explonusaTileCache;
			return hook.stats();
		});
	}

	async function viewSnapshot(page: Page): Promise<ViewSnapshot> {
		return page.evaluate(() => {
			const view = (
				window as unknown as {
					__explonusaMap: {
						getView: () => {
							camera: { x: number; y: number; z: number };
							fieldRect?: [number, number, number, number];
							fieldWidth?: number;
							fieldHeight?: number;
						};
					};
				}
			).__explonusaMap.getView();
			return {
				camera: view.camera,
				fieldRect: view.fieldRect ?? [0, 0, 1, 1],
				fieldWidth: view.fieldWidth ?? 0,
				fieldHeight: view.fieldHeight ?? 0,
			};
		});
	}

	function requestedTileKeys(urls: string[]): Set<string> {
		const keys = new Set<string>();
		for (const url of urls) {
			const key = tileKeyFromUrl(url);
			if (key) keys.add(key);
		}
		return keys;
	}

	function tileKeyFromUrl(url: string): string | null {
		const match = url.match(/terrarium\/(\d+)\/(\d+)\/(\d+)\.png$/);
		return match ? `${match[1]}/${match[2]}/${match[3]}` : null;
	}

	function fieldTargetDims(width = 1600, height = 960): { w: number; h: number } {
		const padding = 1.11;
		let w = Math.max(4, Math.round(width * padding));
		let h = Math.max(4, Math.round(height * padding));
		const cap = 2640;
		const max = Math.max(w, h);
		if (max > cap) {
			const factor = cap / max;
			w = Math.max(4, Math.round(w * factor));
			h = Math.max(4, Math.round(h * factor));
		}
		return { w, h };
	}

	function expectedFieldTiles(view: ViewSnapshot): {
		destination: string[];
		parent: string[];
		all: string[];
	} {
		return expectedFieldTilesFor(view.fieldRect, view.fieldWidth, view.fieldHeight);
	}

	function expectedFieldTilesFor(
		fieldRect: Rect,
		fieldWidth: number,
		fieldHeight: number,
	): {
		destination: string[];
		parent: string[];
		all: string[];
	} {
		const layout = terrariumDetailLayout(fieldRect, fieldWidth, fieldHeight);
		expect(layout).not.toBeNull();
		const destination = (layout?.tiles ?? []).map((tile) => `${tile.z}/${tile.x}/${tile.y}`);
		const parent = terrariumParentTiles(fieldRect, fieldWidth, fieldHeight, 66).map(
			(tile) => `${tile.z}/${tile.x}/${tile.y}`,
		);
		return { destination, parent, all: [...new Set([...destination, ...parent])] };
	}

	function focusedFieldRect(x: number, y: number, z: number): Rect {
		const width = 1600;
		const height = 960;
		const inset = { top: 92, right: 96, bottom: 112, left: 72 };
		const target = cameraForPoint(x, y, z, inset, width, height, 160);
		const limited = limitCamera(target, width, height, 160);
		const view = viewForCamera(limited, width, height, 160);
		return paddedFieldRect(viewRectBig(view), 0.055);
	}

	async function stubCountingTerrarium(
		page: Page,
		requests: string[],
		delay: { ms: number; predicate?: (url: string) => boolean },
	): Promise<void> {
		const body = terrariumTilePng();
		await page.route(
			'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/**',
			async (route) => {
				const url = route.request().url();
				requests.push(url);
				if (delay.ms > 0 && (!delay.predicate || delay.predicate(url))) {
					await new Promise((resolve) => setTimeout(resolve, delay.ms));
				}
				try {
					await route.fulfill({ status: 200, contentType: 'image/png', body });
				} catch {
					// The worker aborted this request after a newer focus superseded it.
				}
			},
		);
	}

	test('warm reloaded session serves local terrain from the persistent store without tile requests', async ({
		page,
	}) => {
		test.setTimeout(120_000);
		const errors = collectErrors(page);
		const tileRequests: string[] = [];
		await stubCountingTerrarium(page, tileRequests, { ms: 0 });
		await page.goto('/explore');
		await expect(page.locator('[data-map-ready="true"]')).toBeVisible({ timeout: 90_000 });
		await setQ4Camera(page, CACHE_CAMERA);
		await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === CACHE_CAMERA_STRING &&
				data['data-zoom-mode'] === 'zoom' &&
				data['data-field-source'] === 'worker' &&
				data['data-terrain-source'] === 'local' &&
				data['data-terrain-z'] === '9' &&
				data['data-terrain-step'] === '0.250000' &&
				data['data-terrain-error'] === '',
			40_000,
		);
		const firstKeys = requestedTileKeys(tileRequests);
		expect(firstKeys.size).toBeGreaterThan(0);
		await expect
			.poll(
				async () => {
					const stats = await cacheStats(page);
					return (
						stats.enabled &&
						stats.backend === 'indexeddb' &&
						stats.entries >= firstKeys.size &&
						stats.bytes > 0
					);
				},
				{ timeout: 15_000 },
			)
			.toBe(true);

		tileRequests.length = 0;
		await page.reload();
		await expect(page.locator('[data-map-ready="true"]')).toBeVisible({ timeout: 90_000 });
		await setQ4Camera(page, CACHE_CAMERA);
		const warm = await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === CACHE_CAMERA_STRING &&
				data['data-zoom-mode'] === 'zoom' &&
				data['data-field-source'] === 'worker' &&
				data['data-terrain-source'] === 'local' &&
				data['data-terrain-z'] === '9' &&
				data['data-terrain-step'] === '0.250000' &&
				data['data-terrain-error'] === '',
			40_000,
		);
		expect(warm['data-field-rect']).not.toBe('');
		expect(tileRequests).toEqual([]);
		console.log(
			'tile-cache-warm',
			JSON.stringify({ coldRequests: firstKeys.size, warmRequests: 0 }),
		);
		const warmStats = await cacheStats(page);
		expect(warmStats.enabled).toBe(true);
		expect(warmStats.backend).toBe('indexeddb');
		expect(warmStats.entries).toBeGreaterThanOrEqual(firstKeys.size);
		expect(warmStats.bytes).toBeGreaterThan(0);
		expect(errors).toEqual([]);
	});

	test('focus warms destination crop plus parent pyramid and a second focus supersedes the queue', async ({
		page,
	}) => {
		test.setTimeout(180_000);
		const errors = collectErrors(page);
		const tileRequests: string[] = [];
		const delay: { ms: number; predicate?: (url: string) => boolean } = { ms: 0 };
		await stubCountingTerrarium(page, tileRequests, delay);
		await page.goto('/explore');
		await expect(page.locator('[data-map-ready="true"]')).toBeVisible({ timeout: 90_000 });
		const focus = async (x: number, y: number, z: number) => {
			await page.evaluate(
				({ x, y, z }) => {
					(
						window as unknown as {
							__explonusaMap: {
								focusPoint: (x: number, y: number, z: number, options: { ms: number }) => void;
							};
						}
					).__explonusaMap.focusPoint(x, y, z, { ms: 0 });
				},
				{ x, y, z },
			);
		};
		const waitForRequested = async (keys: string[], timeout = 30_000) => {
			await expect
				.poll(() => keys.every((key) => requestedTileKeys(tileRequests).has(key)), {
					timeout,
					intervals: [100],
				})
				.toBe(true);
		};

		// Phase 1: focus A settles local terrain. The normal detail job fetches the
		// destination crop and the focus prefetch warms parent pyramid tiles.
		await focus(625, 373, 24);
		await waitForAttrs(
			page,
			(data) =>
				data['data-zoom-mode'] === 'zoom' &&
				data['data-field-source'] === 'worker' &&
				data['data-terrain-source'] === 'local' &&
				data['data-field-z'] === '24.0000' &&
				data['data-terrain-error'] === '',
			40_000,
		);
		const viewA = await viewSnapshot(page);
		const expectedA = expectedFieldTiles(viewA);
		expect(expectedA.destination.length).toBeGreaterThan(0);
		expect(expectedA.parent.length).toBeGreaterThan(0);
		expect(expectedA.all.length).toBeLessThanOrEqual(66);
		expect(
			expectedA.parent.every((key) => {
				const z = Number(key.split('/')[0]);
				return z >= 8 && z <= 12;
			}),
		).toBe(true);
		await waitForRequested(expectedA.all);
		const keysA = requestedTileKeys(tileRequests);
		expect(expectedA.all.every((key) => keysA.has(key))).toBe(true);
		expect(keysA.size).toBeLessThanOrEqual(66);

		// Phase 2: delay only B's tile URLs so B begins streaming, then focus C
		// supersedes it well before B's first wave can complete.
		const rectA = (await attrs(page))['data-field-rect'];
		const dims = fieldTargetDims();
		const bFieldRect = focusedFieldRect(715.8333, 631.5, 24);
		const expectedB = expectedFieldTilesFor(bFieldRect, dims.w, dims.h);
		expect(expectedB.all.length).toBeGreaterThan(0);
		const delayedB = new Set(expectedB.all);
		tileRequests.length = 0;
		delay.ms = 1600;
		delay.predicate = (url) => {
			const key = tileKeyFromUrl(url);
			return key !== null && delayedB.has(key);
		};
		await focus(715.8333, 631.5, 24);
		await expect
			.poll(() => requestedTileKeys(tileRequests).size, { timeout: 15_000, intervals: [20] })
			.toBeGreaterThan(0);
		await focus(830.68, 469.2474, 24);
		await waitForAttrs(
			page,
			(data) =>
				data['data-field-source'] === 'worker' &&
				data['data-field-rect'] !== rectA &&
				data['data-field-z'] === '24.0000' &&
				data['data-terrain-source'] === 'local' &&
				data['data-terrain-z'] === '9' &&
				data['data-terrain-step'] === '0.250000' &&
				data['data-terrain-error'] === '',
			45_000,
		);
		const viewC = await viewSnapshot(page);
		expect(viewC.fieldWidth).toBe(dims.w);
		expect(viewC.fieldHeight).toBe(dims.h);
		const expectedC = expectedFieldTiles(viewC);
		expect(viewC.camera.x).toBeGreaterThan(800);
		expect(expectedC.all.length).toBeLessThanOrEqual(66);
		await waitForRequested(expectedC.all);
		const keysPhase2 = requestedTileKeys(tileRequests);
		expect(expectedC.destination.every((key) => keysPhase2.has(key))).toBe(true);
		expect(expectedC.parent.every((key) => keysPhase2.has(key))).toBe(true);
		const bRequested = expectedB.all.filter((key) => keysPhase2.has(key));
		expect(bRequested.length).toBeGreaterThan(0);
		expect(bRequested.length).toBeLessThan(expectedB.all.length);
		expect(keysPhase2.size).toBeLessThanOrEqual(66);
		console.log(
			'tile-cache-focus',
			JSON.stringify({
				phaseA: {
					destination: expectedA.destination.length,
					parent: expectedA.parent.length,
					total: expectedA.all.length,
				},
				phaseB: {
					supersededExpected: expectedB.all.length,
					supersededRequested: bRequested.length,
					destination: expectedC.destination.length,
					parent: expectedC.parent.length,
					total: expectedC.all.length,
				},
				phase2Unique: keysPhase2.size,
			}),
		);
		const countAfterC = tileRequests.length;
		await page.waitForTimeout(600);
		expect(tileRequests.length).toBe(countAfterC);
		expect(errors).toEqual([]);
	});

	test('settled view fetches one neighbor ring after a real gesture and does not repeat', async ({
		page,
	}) => {
		test.setTimeout(120_000);
		const errors = collectErrors(page);
		const tileRequests: string[] = [];
		await stubCountingTerrarium(page, tileRequests, { ms: 0 });
		await page.goto('/explore');
		await expect(page.locator('[data-map-ready="true"]')).toBeVisible({ timeout: 90_000 });
		await setQ4Camera(page, { x: 625, y: 373, z: 29.19 });
		await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === '625.0000,373.0000,29.1900' &&
				data['data-zoom-mode'] === 'zoom' &&
				data['data-field-source'] === 'worker' &&
				data['data-terrain-source'] === 'local' &&
				data['data-terrain-z'] === '10' &&
				data['data-terrain-step'] === '0.125000' &&
				data['data-resolve'] === '1.0000' &&
				data['data-prior-active'] === 'false',
			45_000,
		);
		const view = await viewSnapshot(page);
		const layout = terrariumDetailLayout(view.fieldRect, view.fieldWidth, view.fieldHeight);
		expect(layout?.z).toBe(10);
		const expectedRing = terrariumNeighborRingTiles(
			view.fieldRect,
			view.fieldWidth,
			view.fieldHeight,
			66,
		);
		expect(expectedRing.length).toBeGreaterThan(0);
		const ringKeys = expectedRing.map((tile) => `${tile.z}/${tile.x}/${tile.y}`);
		console.log('tile-cache-idle-ring', JSON.stringify({ z: layout?.z, ring: ringKeys.length }));
		const before = requestedTileKeys(tileRequests);
		expect(ringKeys.some((key) => before.has(key))).toBe(false);
		const beforeCount = tileRequests.length;

		// A tiny >5 px drag inside valid coverage arms prefetch without a refill.
		await page.mouse.move(800, 480);
		await page.mouse.down();
		await page.mouse.move(807, 480, { steps: 2 });
		await page.mouse.up();
		await expect
			.poll(() => ringKeys.every((key) => requestedTileKeys(tileRequests).has(key)), {
				timeout: 15_000,
				intervals: [100],
			})
			.toBe(true);
		const afterRing = requestedTileKeys(tileRequests);
		const newKeys = [...afterRing].filter((key) => !before.has(key)).sort();
		expect(newKeys).toEqual([...ringKeys].sort());
		expect(tileRequests.length).toBe(beforeCount + ringKeys.length);
		const countAfterRing = tileRequests.length;
		await page.waitForTimeout(2500);
		expect(tileRequests.length).toBe(countAfterRing);
		const values = await attrs(page);
		expect(values['data-terrain-source']).toBe('local');
		expect(values['data-terrain-z']).toBe('10');
		expect(values['data-terrain-step']).toBe('0.125000');
		expect(values['data-field-requested']).toBe('1');
		expect(errors).toEqual([]);
	});

	test('tile store budget evicts oldest entries and dev hook setBudget evicts cached tiles', async ({
		page,
	}) => {
		test.setTimeout(120_000);
		const errors = collectErrors(page);
		const tileRequests: string[] = [];
		await stubCountingTerrarium(page, tileRequests, { ms: 0 });
		await page.goto('/explore');
		await expect(page.locator('[data-map-ready="true"]')).toBeVisible({ timeout: 90_000 });
		await setQ4Camera(page, CACHE_CAMERA);
		await waitForAttrs(
			page,
			(data) =>
				data['data-field-source'] === 'worker' &&
				data['data-terrain-source'] === 'local' &&
				data['data-terrain-z'] === '9' &&
				data['data-terrain-step'] === '0.250000',
			40_000,
		);
		const initial = await cacheStats(page);
		expect(initial.enabled).toBe(true);
		expect(initial.backend).toBe('indexeddb');
		expect(initial.entries).toBeGreaterThan(0);
		expect(initial.bytes).toBeGreaterThan(0);
		expect(initial.budgetBytes).toBe(500 * 1024 * 1024);
		await page.evaluate(() => {
			(
				window as unknown as {
					__explonusaTileCache: { setBudget: (mb: number) => void };
				}
			).__explonusaTileCache.setBudget(0);
		});
		await expect
			.poll(
				async () => {
					const stats = await cacheStats(page);
					return `${stats.enabled}:${stats.backend}:${stats.entries}:${stats.bytes}:${stats.budgetBytes}`;
				},
				{ timeout: 15_000 },
			)
			.toBe('true:indexeddb:0:0:0');

		const storePath = ['/src/lib/engine', 'tile-store.ts'].join('/');
		const direct = await page.evaluate(async (path) => {
			const store = (await import(/* @vite-ignore */ path)) as {
				configureTileStore: (config: { enabled?: boolean; budgetBytes?: number }) => void;
				writeTileToStore: (key: string, bytes: ArrayBuffer, size?: number) => Promise<void>;
				readTileFromStore: (key: string) => Promise<ArrayBuffer | null>;
				tileStoreStats: () => Promise<{
					enabled: boolean;
					backend: string;
					entries: number;
					bytes: number;
					budgetBytes: number;
				}>;
			};
			store.configureTileStore({ enabled: true, budgetBytes: 250 });
			const make = (fill: number) => {
				const buffer = new ArrayBuffer(100);
				new Uint8Array(buffer).fill(fill);
				return buffer;
			};
			const keys = ['budget/a', 'budget/b', 'budget/c', 'budget/d'];
			for (let i = 0; i < keys.length; i++) {
				await store.writeTileToStore(keys[i], make(i + 1), 100);
			}
			const stats = await store.tileStoreStats();
			const reads: Array<number | null> = [];
			for (const key of keys) {
				const value = await store.readTileFromStore(key);
				reads.push(value ? new Uint8Array(value)[0] : null);
			}
			return { stats, reads };
		}, storePath);
		expect(direct.stats).toEqual({
			enabled: true,
			backend: 'indexeddb',
			entries: 2,
			bytes: 200,
			budgetBytes: 250,
		});
		expect(direct.reads).toEqual([null, null, 3, 4]);
		console.log(
			'tile-cache-budget',
			JSON.stringify({
				initialEntries: initial.entries,
				initialBytes: initial.bytes,
				directEntries: direct.stats.entries,
				directBytes: direct.stats.bytes,
			}),
		);
		expect(errors).toEqual([]);
	});

	test('disabled cache skips persistence across reload and unavailable IndexedDB falls back to memory', async ({
		page,
	}) => {
		test.setTimeout(180_000);
		const errors = collectErrors(page);
		const tileRequests: string[] = [];
		await stubCountingTerrarium(page, tileRequests, { ms: 0 });
		await page.goto('/explore');
		await expect(page.locator('[data-map-ready="true"]')).toBeVisible({ timeout: 90_000 });
		await page.evaluate(() => {
			(
				window as unknown as {
					__explonusaTileCache: { disable: () => void };
				}
			).__explonusaTileCache.disable();
		});
		const disabledBeforeZoom = await cacheStats(page);
		expect(disabledBeforeZoom.enabled).toBe(false);
		expect(disabledBeforeZoom.entries).toBe(0);
		expect(disabledBeforeZoom.bytes).toBe(0);
		await setQ4Camera(page, CACHE_CAMERA);
		await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === CACHE_CAMERA_STRING &&
				data['data-zoom-mode'] === 'zoom' &&
				data['data-field-source'] === 'worker' &&
				data['data-terrain-source'] === 'local' &&
				data['data-terrain-z'] === '9' &&
				data['data-terrain-step'] === '0.250000' &&
				data['data-terrain-error'] === '',
			40_000,
		);
		const firstKeys = [...requestedTileKeys(tileRequests)].sort();
		expect(firstKeys.length).toBeGreaterThan(0);
		const disabledStats = await cacheStats(page);
		expect(disabledStats.enabled).toBe(false);
		expect(disabledStats.entries).toBe(0);
		expect(disabledStats.bytes).toBe(0);
		expect(errors).toEqual([]);

		tileRequests.length = 0;
		await page.reload();
		await expect(page.locator('[data-map-ready="true"]')).toBeVisible({ timeout: 90_000 });
		await setQ4Camera(page, CACHE_CAMERA);
		await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === CACHE_CAMERA_STRING &&
				data['data-zoom-mode'] === 'zoom' &&
				data['data-field-source'] === 'worker' &&
				data['data-terrain-source'] === 'local' &&
				data['data-terrain-z'] === '9' &&
				data['data-terrain-step'] === '0.250000' &&
				data['data-terrain-error'] === '',
			40_000,
		);
		const secondKeys = [...requestedTileKeys(tileRequests)].sort();
		expect(secondKeys).toEqual(firstKeys);
		expect(errors).toEqual([]);

		const tab = await page.context().newPage();
		const tabErrors = collectErrors(tab);
		const tabRequests: string[] = [];
		await stubCountingTerrarium(tab, tabRequests, { ms: 0 });
		await tab.route(/\/masks\.worker\.ts\?worker_file&type=module/, async (route) => {
			const response = await route.fetch();
			const body = await response.text();
			await route.fulfill({
				response,
				body: `Object.defineProperty(self, 'indexedDB', { value: undefined, configurable: true });\n${body}`,
			});
		});
		await tab.goto('/explore');
		await expect(tab.locator('[data-map-ready="true"]')).toBeVisible({ timeout: 90_000 });
		await setQ4Camera(tab, CACHE_CAMERA);
		await waitForAttrs(
			tab,
			(data) =>
				data['data-camera'] === CACHE_CAMERA_STRING &&
				data['data-zoom-mode'] === 'zoom' &&
				data['data-field-source'] === 'worker' &&
				data['data-terrain-source'] === 'local' &&
				data['data-terrain-z'] === '9' &&
				data['data-terrain-step'] === '0.250000' &&
				data['data-terrain-error'] === '',
			40_000,
		);
		await expect
			.poll(
				async () => {
					const stats = await cacheStats(tab);
					return `${stats.enabled}:${stats.backend}:${stats.entries > 0}:${stats.bytes > 0}`;
				},
				{ timeout: 15_000 },
			)
			.toBe('true:memory:true:true');
		const memoryStats = await cacheStats(tab);
		console.log(
			'tile-cache-disabled',
			JSON.stringify({
				tiles: firstKeys.length,
				reloadTiles: secondKeys.length,
				memoryEntries: memoryStats.entries,
				memoryBytes: memoryStats.bytes,
			}),
		);
		expect(tabRequests.length).toBeGreaterThan(0);
		expect(tabErrors).toEqual([]);
		await tab.close();
	});
});

test.describe('Wheel zoom', () => {
	test.use({ viewport: { width: 1600, height: 960 }, deviceScaleFactor: 1 });

	// Hold the real second mask until the next wheel frame. Controlling the
	// reply order keeps these races reproducible even on software WebGL.
	async function holdSecondMask(page: Page, fail = false) {
		await page.addInitScript((fail) => {
			window.Worker = class extends Worker {
				constructor(...args: ConstructorParameters<typeof Worker>) {
					super(...args);
					const hold = (event: MessageEvent) => {
						if (event.data.type !== 'masks' || event.data.current !== 2) return;
						this.removeEventListener('message', hold);
						event.stopImmediatePropagation();
						const data = fail
							? { ...event.data, type: 'error', message: 'failed projected crop' }
							: event.data;
						window.addEventListener(
							'release-mask',
							() => this.dispatchEvent(new MessageEvent('message', { data })),
							{ once: true },
						);
						document.documentElement.dataset.heldMask = String(event.data.z);
					};
					this.addEventListener('message', hold);
				}
			};
		}, fail);
	}

	test('pressing a retained zoom-out field picks the same regency as hover', async ({ page }) => {
		const errors = collectErrors(page);
		await openExplore(page);
		await setQ4Camera(page, { x: 715.0454, y: 637.809, z: 24 });
		await waitForAttrs(page, (v) => v['data-terrain-source'] === 'local');
		const picks = await page.evaluate(async () => {
			const map = (window as unknown as { __explonusaMap: MapEngine }).__explonusaMap;
			const canvas = document.querySelector('canvas.map')!;
			canvas.dispatchEvent(
				new WheelEvent('wheel', { clientX: 800, clientY: 480, deltaY: Math.LN2 / 0.0028 }),
			);
			await new Promise(requestAnimationFrame);
			const pointer = (type: string) =>
				canvas.dispatchEvent(
					new PointerEvent(type, {
						pointerType: 'mouse',
						pointerId: 1,
						clientX: 554,
						clientY: 270,
					}),
				);
			pointer('pointermove');
			const hover = map.pickClient(554, 270);
			pointer('pointerdown');
			const pressed = map.pickClient(554, 270);
			pointer('pointerup');
			return [hover?.regionId, pressed?.regionId];
		});
		expect(picks).toEqual([281, 281]);
		await expect(page.locator('.region-readout')).toContainText('Buleleng');
		expect(errors).toEqual([]);
	});

	test('hover uses the latest pointer position after the wheel camera commits', async ({
		page,
	}) => {
		const errors = collectErrors(page);
		await openExplore(page);
		const id = await page.evaluate(async () => {
			const map = (window as unknown as { __explonusaMap: MapEngine }).__explonusaMap;
			const canvas = document.querySelector('canvas.map')!;
			canvas.dispatchEvent(new WheelEvent('wheel', { clientX: 565, clientY: 390, deltaY: -240 }));
			for (const clientX of [600, 557]) {
				canvas.dispatchEvent(
					new PointerEvent('pointermove', { pointerType: 'mouse', clientX, clientY: 390 }),
				);
			}
			await new Promise(requestAnimationFrame);
			return map.pickClient(557, 390)?.regionId;
		});
		expect(id).toBe(317);
		await expect(page.locator('.region-readout')).toContainText('Sanggau');
		await page.evaluate(async () => {
			const canvas = document.querySelector('canvas.map')!;
			canvas.dispatchEvent(new WheelEvent('wheel', { clientX: 557, clientY: 390, deltaY: -8 }));
			canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: 557, clientY: 390 }));
			canvas.dispatchEvent(new PointerEvent('pointerleave'));
			await new Promise(requestAnimationFrame);
		});
		await expect(page.locator('.region-readout')).not.toHaveClass(/visible/);
		expect(errors).toEqual([]);
	});

	for (const fail of [false, true]) {
		test(
			fail
				? 'a projected mask error after the quiet timer still refines the landing'
				: 'sustained zoom-out widens only the moving crop and settles at exact resolution',
			async ({ page }) => {
				const errors = collectErrors(page);
				await page.emulateMedia({ reducedMotion: 'reduce' });
				await page.clock.install();
				await holdSecondMask(page, fail);
				await openExplore(page);
				await setQ4Camera(page, { x: 625, y: 373, z: 64 });
				await waitForAttrs(page, (v) => v['data-terrain-source'] === 'local');
				// Advance one input per frame even when software WebGL takes more than
				// the whole quiet interval to draw a frame in real time.
				await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1000));
				await page.evaluate(() => {
					const canvas = document.querySelector('canvas.map')!;
					let count = 0;
					function send() {
						const deltaY = count === 0 ? 50 : 8;
						canvas.dispatchEvent(new WheelEvent('wheel', { clientX: 800, clientY: 480, deltaY }));
						if (++count < 8) requestAnimationFrame(send);
					}
					send();
				});
				await page.clock.runFor(8 * 16);
				const expected = 64 * Math.exp(-(50 + 7 * 8) * 0.0028);
				await expect(page.locator('html')).toHaveAttribute('data-held-mask', /.+/);
				const projected = Number(await page.locator('html').getAttribute('data-held-mask'));
				expect(projected).toBeLessThan(expected);
				expect(projected).toBeGreaterThanOrEqual(expected / 2 - 1e-6);
				await page.clock.runFor(150);
				await page.evaluate(() => window.dispatchEvent(new Event('release-mask')));
				await page.clock.resume();
				const final = await waitForAttrs(
					page,
					(v) =>
						v['data-field-z'] === expected.toFixed(4) &&
						v['data-terrain-source'] === 'local' &&
						v['data-detail-accepted'] === '2',
				);
				expect(final['data-camera']).toBe(`625.0000,373.0000,${expected.toFixed(4)}`);
				expect(final['data-field-requested']).toBe('3');
				expect(final['data-field-accepted']).toBe('2');
				expect(final['data-worker-error']).toBe('');
				expect(errors).toEqual([]);
			},
		);
	}

	for (const reverse of [false, true]) {
		const scenario = reverse
			? 'reversal rejects a late coarse mask without reloading the sharp field'
			: 'expanding viewport accepts useful partial masks without speculative tiles';
		test(scenario, async ({ page }) => {
			const errors = collectErrors(page);
			await page.emulateMedia({ reducedMotion: 'reduce' });
			await holdSecondMask(page);
			await openExplore(page);
			await setQ4Camera(page, { x: 715.0454, y: 637.809, z: 24 });
			await waitForAttrs(page, (v) => v['data-terrain-source'] === 'local');
			const tiles: string[] = [];
			page.on('request', (request) => {
				if (request.url().includes('/terrarium/')) tiles.push(request.url());
			});
			await page.evaluate(() => {
				document
					.querySelector('canvas.map')!
					.dispatchEvent(
						new WheelEvent('wheel', { clientX: 800, clientY: 480, deltaY: Math.LN2 / 0.0028 }),
					);
			});
			await expect(page.locator('html')).toHaveAttribute('data-held-mask', '12');
			const during = await page.evaluate(async (reverse) => {
				const map = (window as unknown as { __explonusaMap: MapEngine }).__explonusaMap;
				const deltaY = (reverse ? -Math.LN2 : Math.LN2) / 0.0028;
				document
					.querySelector('canvas.map')!
					.dispatchEvent(new WheelEvent('wheel', { clientX: 800, clientY: 480, deltaY }));
				await new Promise(requestAnimationFrame);
				window.dispatchEvent(new Event('release-mask'));
				await new Promise(requestAnimationFrame);
				const v = map.getView();
				return { z: v.camera.z, field: v.fieldZ, accepted: v.fieldAccepted, terrain: v.terrainZ };
			}, reverse);
			expect(during).toEqual(
				reverse
					? { z: 24, field: 24, accepted: 1, terrain: 9 }
					: { z: 6, field: 12, accepted: 2, terrain: 9 },
			);
			if (reverse) {
				// Let the 110 ms quiet timer fire and check that it did not refill.
				await page.waitForTimeout(350);
				const settled = await attrs(page);
				expect(settled['data-field-requested']).toBe('2');
				expect(settled['data-field-accepted']).toBe('1');
			} else {
				const settled = await waitForAttrs(page, (v) => v['data-field-z'] === '6.0000');
				expect(settled['data-field-requested']).toBe('3');
				expect(settled['data-field-accepted']).toBe('3');
			}
			expect(tiles).toEqual([]);
			expect(errors).toEqual([]);
		});
	}

	for (const upload of [false, true]) {
		test(
			upload
				? 'a failed shore texture upload releases its request and recovers after Fit'
				: 'a failed wheel mask can be requested again after Fit without a retry loop',
			async ({ page }) => {
				const errors = collectErrors(page);
				await page.addInitScript((upload) => {
					if (upload) {
						const gl = WebGL2RenderingContext.prototype;
						const send = Reflect.get(gl, 'texImage2D');
						let raw = 0;
						gl.texImage2D = new Proxy(send, {
							apply(target, context, args) {
								if (args[2] === gl.RGB && args[8] instanceof Uint8Array && ++raw === 2) {
									throw new Error('one failed mask');
								}
								return Reflect.apply(target, context, args);
							},
						});
						return;
					}
					window.Worker = class extends Worker {
						constructor(...args: ConstructorParameters<typeof Worker>) {
							super(...args);
							this.addEventListener('message', (event) => {
								if (event.data.type === 'masks' && event.data.current === 1) {
									event.data.type = 'error';
									event.data.message = 'one failed mask';
								}
							});
						}
					};
				}, upload);
				await openExplore(page);
				const scroll = () =>
					page.evaluate(() => {
						document
							.querySelector('canvas.map')!
							.dispatchEvent(new WheelEvent('wheel', { clientX: 800, clientY: 480, deltaY: -240 }));
					});
				await scroll();
				await waitForAttrs(page, (v) => v['data-worker-error'] === 'one failed mask');
				await page.waitForTimeout(350);
				expect((await attrs(page))['data-field-requested']).toBe('1');
				await page.evaluate(async () => {
					(window as unknown as { __explonusaMap: MapEngine }).__explonusaMap.flyHome(0);
					await new Promise(requestAnimationFrame);
				});
				await scroll();
				const recovered = await waitForAttrs(page, (v) => v['data-field-source'] === 'worker');
				expect(recovered['data-field-requested']).toBe('2');
				expect(recovered['data-field-accepted']).toBe('1');
				expect(recovered['data-worker-error']).toBe('');
				expect(errors).toEqual([]);
			},
		);
	}

	for (const fail of [false, true]) {
		test(`a held mask ${fail ? 'error' : 'reply'} releases only the latest animated destination`, async ({
			page,
		}) => {
			await page.emulateMedia({ reducedMotion: 'no-preference' });
			await page.addInitScript((fail) => {
				const sent: number[] = [];
				window.Worker = class extends Worker {
					override postMessage(message: {
						type: string;
						current: number;
						protocol: number;
						z: number;
					}) {
						if (message.type === 'masks') {
							sent.push(message.z);
							document.documentElement.dataset.jobs = sent.join(',');
							if (sent.length === 1) {
								window.addEventListener(
									'start-job',
									() => {
										if (fail) {
											this.dispatchEvent(
												new MessageEvent('message', {
													data: {
														type: 'error',
														current: message.current,
														protocol: message.protocol,
														message: 'superseded',
													},
												}),
											);
										} else super.postMessage(message);
									},
									{ once: true },
								);
								return;
							}
						}
						super.postMessage(message);
					}
				};
			}, fail);
			await openExplore(page);
			await page.evaluate(() => {
				const map = (window as unknown as { __explonusaMap: MapEngine }).__explonusaMap;
				for (const z of [12, 24, 48, 16, 32]) map.flyToCamera({ x: 715.0454, y: 637.809, z }, 500);
			});
			const jobs = page.locator('html');
			await expect(jobs).toHaveAttribute('data-jobs', '12');
			await page.evaluate(() => window.dispatchEvent(new Event('start-job')));
			const v = await waitForAttrs(
				page,
				(data) => data['data-field-z'] === '32.0000' && data['data-terrain-source'] === 'local',
			);
			await expect(jobs).toHaveAttribute('data-jobs', '12,32');
			expect(v['data-field-requested']).toBe('2');
			expect(v['data-field-accepted']).toBe('1');
			expect(v['data-worker-error']).toBe('');
		});
	}

	test('equal wheel distances land on the next frame at the same off-centre anchor', async ({
		page,
	}) => {
		const errors = collectErrors(page);
		await openExplore(page);
		const samples = await page.evaluate(async () => {
			const map = (window as unknown as { __explonusaMap: MapEngine }).__explonusaMap;
			const canvas = document.querySelector('canvas.map')!;
			const frame = () => new Promise(requestAnimationFrame);
			const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
			const results = [];
			for (const [count, gap] of [
				[1, 0],
				[3, 75],
				[12, 16],
				[30, 8],
			]) {
				map.flyHome(0);
				await frame();
				for (const direction of [-1, 1]) {
					for (let i = 0; i < count; i++) {
						if (i) await pause(gap);
						canvas.dispatchEvent(
							new WheelEvent('wheel', {
								clientX: 650,
								clientY: 440,
								deltaY: (direction * 240) / count,
							}),
						);
					}
					await frame();
					const { x, y } = map.project(650, 440);
					const first = map.getView().camera.z;
					await pause(300);
					results.push({
						count,
						direction,
						first,
						settled: map.getView().camera.z,
						drift: Math.hypot(x - 650, y - 440),
					});
				}
			}
			return results;
		});
		for (const sample of samples) {
			const expected = sample.direction < 0 ? Math.exp(240 * 0.0028) : 1;
			expect(sample.first, JSON.stringify(sample)).toBeCloseTo(expected, 8);
			expect(sample.settled).toBe(sample.first);
			expect(sample.drift).toBeLessThan(1);
		}
		expect(errors).toEqual([]);
	});

	test('one frame preserves moving anchors, units, per-event caps and limit reversals', async ({
		page,
	}) => {
		const errors = collectErrors(page);
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await openExplore(page);
		// Delta, mode, Ctrl, canvas-local x/y and expected signed log zoom.
		const events = [
			[120, 0, false, 800, 480, -0.336],
			[-1200, 0, false, 650, 440, 0.85],
			[-1200, 0, false, 700, 300, 0.85],
			[2, 1, false, 850, 520, -0.13],
			[-0.125, 2, false, 520, 620, 0.336],
			[-8, 0, true, 980, 400, 0.112],
		] as const;
		const result = await page.evaluate(async (inputs) => {
			const map = (window as unknown as { __explonusaMap: MapEngine }).__explonusaMap;
			const canvas = document.querySelector('canvas.map') as HTMLCanvasElement;
			canvas.style.transform = 'translate(24px, 12px) scale(0.5)';
			const rect = canvas.getBoundingClientRect();
			const send = (deltaY: number, deltaMode = 0, ctrlKey = false, x = 800, y = 480) =>
				canvas.dispatchEvent(
					new WheelEvent('wheel', {
						clientX: rect.left + x / 2,
						clientY: rect.top + y / 2,
						deltaY,
						deltaMode,
						ctrlKey,
						cancelable: true,
						bubbles: true,
					}),
				);
			const ignored = send(0);
			const outside = document.body.dispatchEvent(
				new WheelEvent('wheel', { deltaY: 5, ctrlKey: true, cancelable: true, bubbles: true }),
			);
			const handled = inputs.map(([dy, mode, ctrl, x, y]) => !send(dy, mode, ctrl, x, y));
			const before = map.getView().camera.z;
			await new Promise(requestAnimationFrame);
			const composed = map.getView().camera;
			map.flyToCamera({ x: 800, y: 480, z: 150 }, 0);
			send(-120);
			send(-120);
			send(8);
			await new Promise(requestAnimationFrame);
			return { ignored, outside, handled, before, composed, reversed: map.getView().camera.z };
		}, events);
		expect(result.ignored && result.outside && result.handled.every(Boolean)).toBe(true);
		expect(result.before).toBe(1);
		let expected = { x: 800, y: 480, z: 1 };
		for (const [, , , x, y, logZoom] of events) {
			expected = cameraForZoomAt(
				viewForCamera(expected, 1600, 960),
				x,
				y,
				Math.exp(logZoom),
				false,
			);
		}
		expect(result.composed.x).toBeCloseTo(expected.x, 8);
		expect(result.composed.y).toBeCloseTo(expected.y, 8);
		expect(result.composed.z).toBeCloseTo(expected.z, 8);
		expect(result.reversed).toBeCloseTo(160 * Math.exp(-8 * 0.0028), 8);
		expect(errors).toEqual([]);
	});

	test('wheel interrupts focus, while competing commands and pinch discard queued input', async ({
		page,
	}) => {
		const errors = collectErrors(page);
		await openExplore(page);
		await page.mouse.click(600, 390);
		await expect(page.locator('.region-readout')).toContainText('Sintang');
		const interrupted = await page.evaluate(async () => {
			const map = (window as unknown as { __explonusaMap: MapEngine }).__explonusaMap;
			const canvas = document.querySelector('canvas.map')!;
			const frame = () => new Promise(requestAnimationFrame);
			const scroll = () =>
				canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -20, clientX: 650, clientY: 440 }));
			map.focusPoint(700, 460, 24, { ms: 800 });
			await frame();
			const before = map.getView().camera.z;
			scroll();
			await frame();
			const first = map.getView().camera.z;
			await new Promise((resolve) => setTimeout(resolve, 900));
			const settled = map.getView().camera.z;
			scroll();
			map.focusPoint(700, 460, 4, { ms: 0 });
			await frame();
			const focus = map.getView().camera.z;
			scroll();
			window.dispatchEvent(new Event('resize'));
			await frame();
			return { before, first, settled, focus, resize: map.getView().camera.z };
		});
		expect(interrupted.first).toBeCloseTo(interrupted.before * Math.exp(0.056), 8);
		expect(interrupted.settled).toBe(interrupted.first);
		expect(interrupted.focus).toBe(4);
		expect(interrupted.resize).toBe(4);
		await expect(page.locator('.region-readout')).toHaveClass(/visible/);
		await expect(page.locator('.region-readout')).toContainText('Sintang');
		const pinch = await page.evaluate(async () => {
			const map = (window as unknown as { __explonusaMap: MapEngine }).__explonusaMap;
			const canvas = document.querySelector('canvas.map')!;
			const scroll = () => canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -50 }));
			const touch = (type: string, pointerId: number, clientX: number) =>
				canvas.dispatchEvent(
					new PointerEvent(type, {
						pointerId,
						pointerType: 'touch',
						clientX,
						clientY: 480,
					}),
				);
			scroll();
			map.reset(0);
			await new Promise(requestAnimationFrame);
			const reset = map.getView().camera.z;
			scroll();
			touch('pointerdown', 10, 700);
			touch('pointerdown', 11, 900);
			touch('pointermove', 10, 600);
			touch('pointermove', 11, 1000);
			touch('pointerup', 10, 600);
			touch('pointerup', 11, 1000);
			await new Promise(requestAnimationFrame);
			return { reset, camera: map.getView().camera };
		});
		expect(pinch).toEqual({ reset: 1, camera: { x: 800, y: 480, z: 2 } });
		await page.keyboard.press('=');
		await expect(page.locator('main.explore')).toHaveAttribute('data-camera', /,3\.6000$/);
		await page.keyboard.press('-');
		await expect(page.locator('main.explore')).toHaveAttribute('data-camera', /,2\.0000$/);
		expect(errors).toEqual([]);
	});

	test('sustained wheel input queues only the latest view behind a slow mask', async ({ page }) => {
		const errors = collectErrors(page);
		const gate = Promise.withResolvers<void>();
		await page.route(/\/masks\.worker\.ts\?worker_file&type=module/, async (route) => {
			await gate.promise;
			await route.continue();
		});
		await openExplore(page);
		const moving = await page.evaluate(async () => {
			const canvas = document.querySelector('canvas.map')!;
			const node = document.querySelector('main.explore') as HTMLElement;
			const map = (window as unknown as { __explonusaMap: MapEngine }).__explonusaMap;
			let halfway = '';
			for (let i = 0; i < 60; i++) {
				canvas.dispatchEvent(
					new WheelEvent('wheel', {
						clientX: 650,
						clientY: 440,
						deltaY: i % 5 === 4 ? 10 : -20,
					}),
				);
				await new Promise((resolve) => setTimeout(resolve, 36));
				if (i === 29) halfway = node.dataset.fieldRequested!;
			}
			await new Promise(requestAnimationFrame);
			await new Promise((resolve) => setTimeout(resolve, 200));
			return { halfway, requested: node.dataset.fieldRequested, z: map.getView().camera.z };
		});
		gate.resolve();
		expect(moving.halfway).toBe('1');
		expect(moving.requested).toBe('1');
		expect(moving.z).toBeCloseTo(Math.exp(12 * 70 * 0.0028), 8);
		const settled = await waitForAttrs(
			page,
			(data) =>
				data['data-field-z'] === moving.z.toFixed(4) &&
				data['data-terrain-source'] === 'local' &&
				data['data-prior-active'] === 'false',
		);
		expect(settled['data-field-requested']).toBe('2');
		expect(settled['data-field-accepted']).toBe('1');
		expect(settled['data-worker-error']).toBe('');
		expect(errors).toEqual([]);
	});

	test('a browser wheel from 4x keeps the anchor and retains detail through a reversal', async ({
		page,
	}) => {
		const errors = collectErrors(page);
		await openExplore(page);
		await setQ4Camera(page, { x: 700, y: 460, z: 4 });
		const main = page.locator('main.explore');
		await expect(main).toHaveAttribute('data-field-z', '4.0000', { timeout: 30_000 });
		await page.mouse.move(650, 440);
		await page.mouse.wheel(0, -240);
		const target = 4 * Math.exp(240 * 0.0028);
		const zoomed = await waitForAttrs(
			page,
			(data) =>
				data['data-field-z'] === target.toFixed(4) && data['data-terrain-source'] === 'local',
		);
		expect(zoomed['data-field-requested']).toBe('2');
		const reversal = await page.evaluate(async () => {
			const map = (window as unknown as { __explonusaMap: MapEngine }).__explonusaMap;
			const { x, y } = map.project(662.5, 450);
			document
				.querySelector('canvas.map')!
				.dispatchEvent(new WheelEvent('wheel', { clientX: 650, clientY: 440, deltaY: 240 }));
			await new Promise(requestAnimationFrame);
			const view = map.getView();
			return { drift: Math.hypot(x - 650, y - 440), view };
		});
		expect(reversal.drift).toBeLessThan(1);
		expect(reversal.view.camera.z).toBeCloseTo(4, 8);
		expect(reversal.view.fieldZ).toBeCloseTo(target, 8);
		expect(reversal.view.terrainSource).toBe('local');
		await expect(main).toHaveAttribute('data-field-z', '4.0000', { timeout: 30_000 });
		await expect(main).toHaveAttribute('data-terrain-source', 'mid');
		expect(errors).toEqual([]);
	});

	test('horizontal and clamped wheel input leave a terrain retry at 160x intact', async ({
		page,
	}) => {
		const errors = collectErrors(page);
		await stubFirstTileFailures(page, 2);
		await openExplore(page, { terrains: 'none' });
		await setQ4Camera(page, { x: 625, y: 373, z: 160 });
		await page.waitForFunction(() =>
			document.querySelector('main.explore')?.getAttribute('data-terrain-error'),
		);
		await page.evaluate(() => {
			const canvas = document.querySelector('canvas.map')!;
			canvas.dispatchEvent(new WheelEvent('wheel', { deltaX: 30 }));
			canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -80 }));
		});
		const recovered = await waitForAttrs(page, (data) => data['data-terrain-source'] === 'local');
		expect(recovered['data-camera']).toBe('625.0000,373.0000,160.0000');
		expect(recovered['data-field-requested']).toBe('1');
		expect(recovered['data-detail-accepted']).toBe('1');
		expect(recovered['data-terrain-error']).toBe('');
		expect(errors).toEqual([]);
	});
});

test.describe('Barito terrain', () => {
	test.use({ viewport: { width: 1600, height: 960 }, deviceScaleFactor: 1 });

	async function selectTimur(page: Page) {
		await page.getByRole('combobox').fill('Barito Timur');
		await page.getByRole('option', { name: /Kabupaten Barito Timur/ }).click();
	}

	for (const interruption of ['Fit', 'a superseding field request']) {
		test(`reduced motion recovers Timur detail after ${interruption}`, async ({ page }) => {
			const errors = collectErrors(page);
			await page.emulateMedia({ reducedMotion: 'reduce' });
			await openExplore(page);
			const tile = '**/terrarium/10/836/515.png';
			const gate = Promise.withResolvers<void>();
			await page.route(
				tile,
				async (route) => {
					await gate.promise;
					await route.fulfill({ contentType: 'image/png', body: terrariumTilePng() });
				},
				{ times: 1 },
			);
			const pending = page.waitForRequest(tile);
			await selectTimur(page);
			await pending;
			const first = await waitForAttrs(page, (data) => data['data-field-accepted'] === '1');
			expect(first['data-detail-accepted']).toBe('0');

			if (interruption === 'Fit') {
				await page.getByRole('button', { name: /Fit Indonesia/ }).click();
				await waitForAttrs(page, (data) => data['data-zoom-mode'] === 'responsive');
				gate.resolve();
				await waitForAttrs(page, (data) => data['data-stale-mask-replies'] === '1');
				await selectTimur(page);
			} else {
				// Return as soon as Selatan supersedes the tile job, before its mask arrives.
				await page.evaluate(() => {
					const map = (window as unknown as { __explonusaMap: MapEngine }).__explonusaMap;
					const camera = map.getView().camera;
					const node = document.querySelector('main.explore') as HTMLElement;
					const observer = new MutationObserver(() => {
						if (node.dataset.fieldRequested !== '2') return;
						observer.disconnect();
						map.flyToCamera(camera, 0);
					});
					observer.observe(node, { attributeFilter: ['data-field-requested'] });
				});
				await page.mouse.click(420, 415);
				await waitForAttrs(page, (data) => Number(data['data-field-requested']) >= 2);
				gate.resolve();
			}

			const returned = await waitForAttrs(
				page,
				(data) =>
					data['data-camera'] === first['data-camera'] &&
					data['data-terrain-z'] === '10' &&
					data['data-field-source'] === 'worker',
				15_000,
			);
			expect(returned['data-field-accepted']).toBe('2');
			expect(returned['data-detail-accepted']).toBe('1');
			expect(returned['data-terrain-error']).toBe('');
			expect(returned['data-resolve']).toBe('1.0000');
			expect(errors).toEqual([]);
		});
	}

	test('normal motion keeps selected Timur texture sharp through a pan refill', async ({
		page,
	}) => {
		const errors = collectErrors(page);
		await page.emulateMedia({ reducedMotion: 'no-preference' });
		await openExplore(page);
		await selectTimur(page);
		await waitForAttrs(
			page,
			(data) =>
				data['data-camera'] === '716.5703,438.4575,29.1864' &&
				data['data-terrain-z'] === '10' &&
				data['data-prior-active'] === 'false',
		);
		const result = await page.evaluate(async () => {
			const map = (window as unknown as { __explonusaMap: MapEngine }).__explonusaMap;
			const canvas = document.querySelector('canvas.map') as HTMLCanvasElement;
			const gl = canvas.getContext('webgl2')!;
			const size = 128;
			const pixels = new Uint8Array(size * size * 4);
			// Track the same selected patch in world space, away from borders and UI.
			function sharpness(dx: number) {
				gl.readPixels(
					667 + dx,
					canvas.height - 330 - size,
					size,
					size,
					gl.RGBA,
					gl.UNSIGNED_BYTE,
					pixels,
				);
				const luma = (i: number) =>
					0.2126 * pixels[4 * i] + 0.7152 * pixels[4 * i + 1] + 0.0722 * pixels[4 * i + 2];
				let sum = 0;
				for (let y = 1; y < size - 1; y++) {
					for (let x = 1; x < size - 1; x++) {
						const i = y * size + x;
						sum += Math.abs(
							4 * luma(i) - luma(i - 1) - luma(i + 1) - luma(i - size) - luma(i + size),
						);
					}
				}
				return sum / (size - 2) ** 2;
			}
			const before = sharpness(0);
			map.panByViewport(-89 / canvas.width, 0, 0);
			const samples: number[] = [];
			const deadline = performance.now() + 20_000;
			while (performance.now() < deadline) {
				await new Promise(requestAnimationFrame);
				const view = map.getView();
				if (view.fieldRevision === 1) continue;
				if (view.priorActive) samples.push(sharpness(89));
				if (view.detailAccepted === 2 && !view.priorActive) {
					return { before, samples, after: sharpness(89) };
				}
			}
			throw new Error('Timur refill did not settle');
		});
		expect(result.before).toBeGreaterThan(0);
		expect(result.samples.length).toBeGreaterThan(0);
		expect(Math.min(...result.samples, result.after)).toBeGreaterThan(result.before * 0.8);
		expect(errors).toEqual([]);
	});
});
