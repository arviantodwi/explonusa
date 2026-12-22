import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import islands from '../src/lib/data/islands.generated.json' with { type: 'json' };
import type { Camera, MapEngine } from '../src/lib/engine';
import { ISLAND_HEIGHT, ISLAND_WIDTH, writeMembership } from '../src/lib/engine/regional-tide';
import { stubTerrarium } from './helpers';

type Point = [number, number];
type MapWindow = typeof window & { __explonusaMap: MapEngine };

test('tide membership covers both land indexes and keeps the previous region separate', () => {
	const { byRegion, maxIslandId } = islands;
	const { regions } = JSON.parse(fs.readFileSync('src/lib/data/masks.generated.json', 'utf8')) as {
		regions: [number, number, number[], number[][]][];
	};
	const expected = Array.from({ length: 515 }, () => new Set<number>());
	for (const [region, island] of regions) {
		if (island > 0) expected[region].add(island);
	}
	const { data } = PNG.sync.read(
		fs.readFileSync('static/shaders/textures/indonesia-big-2026-index-20.png'),
	);
	for (let i = 0; i < data.length; i += 4) {
		const key = data[i] + data[i + 1] * 256 + data[i + 2] * 65536;
		const island = Math.floor((key + 16) / 576);
		const region = key - island * 576;
		if (region > 0 && region <= 514 && island > 0) expected[region].add(island);
	}
	expect(byRegion).toEqual(expected.map((ids) => [...ids].sort((a, b) => a - b)));
	expect(byRegion.filter((ids) => ids.length > 1)).toHaveLength(226);
	expect(byRegion[467]).toEqual([46, 69, 313, 700, 1408, 1714, 1821, 2436, 3762, 10025]);
	expect(byRegion[278]).toEqual([15, 110, 598, 1027, 10265, 19794]);
	expect(byRegion[511]).toHaveLength(363);
	expect(maxIslandId).toBe(Math.max(...byRegion.flat()));

	const pixels = new Uint8Array(ISLAND_WIDTH * ISLAND_HEIGHT * 4);
	writeMembership(pixels, 297, 366);
	expect(pixels[maxIslandId * 4]).toBe(255);
	expect(pixels[232 * 4 + 1]).toBe(255);
	writeMembership(pixels, 276, 278);
	expect([15, 110, 8168, 0].map((id) => [pixels[id * 4], pixels[id * 4 + 1]])).toEqual([
		[255, 255],
		[0, 255],
		[255, 0],
		[0, 0],
	]);
	writeMembership(pixels, 0, 0);
	expect(pixels.some(Boolean)).toBe(false);
});

async function openMap(page: Page, motion: 'reduce' | 'no-preference' = 'reduce'): Promise<void> {
	await stubTerrarium(page);
	await page.emulateMedia({ reducedMotion: motion });
	await page.goto('/explore');
	await expect(page.locator('main.explore')).toHaveAttribute('data-map-ready', 'true', {
		timeout: 30_000,
	});
}

async function fly(page: Page, camera: Camera): Promise<void> {
	await page.evaluate(
		(target) => (window as MapWindow).__explonusaMap.flyToCamera(target, 0),
		camera,
	);
	await page.waitForFunction(() => {
		const view = (window as MapWindow).__explonusaMap.getView();
		return (
			view.fieldZ === view.camera.z &&
			view.terrainSource === 'local' &&
			view.terrainRevision === view.fieldRevision
		);
	});
}

// Compare blue at fixed CSS pixel centres against the same camera with no selection.
// Read the presented map directly so labels and the dock cannot obscure small islands.
async function blue(page: Page, points: Point[], waitForFrame = true): Promise<number[]> {
	if (waitForFrame) await page.evaluate(() => new Promise(requestAnimationFrame));
	return page.evaluate((samples) => {
		const canvas = document.querySelector<HTMLCanvasElement>('canvas.map')!;
		const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl')!;
		const pixel = new Uint8Array(4);
		return samples.map(([x, y]) => {
			gl.readPixels(x, gl.drawingBufferHeight - 1 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
			return pixel[2];
		});
	}, points);
}

test('Fit lights Bulungan shores whose island IDs are absent from worker parts', async ({
	page,
}) => {
	await openMap(page);
	const coast: Point[] = [[783, 285]];
	const [clear] = await blue(page, coast);
	const result = await page.evaluate(() => {
		const map = (window as MapWindow).__explonusaMap;
		const hit = map.pickClient(781.5, 285.5);
		map.setHover(hit);
		return { hit, water: map.pickClient(783.5, 285.5) };
	});
	expect(result).toEqual({ hit: { regionId: 366, island: 232 }, water: null });
	const [lit] = await blue(page, coast);
	expect(lit - clear).toBeGreaterThan(20);
	await page.evaluate(() => {
		const map = (window as MapWindow).__explonusaMap;
		map.clearHover();
		map.setSelected({ regionId: 366, island: 1 });
	});
	expect(await blue(page, coast)).toEqual([lit]);
});

test('immediate focus interrupts an animated flight to the same bounds', async ({ page }) => {
	await openMap(page, 'no-preference');
	const { expected, before, after } = await page.evaluate(() => {
		const map = (window as MapWindow).__explonusaMap;
		const bounds: [number, number, number, number] = [1010, 430, 40, 30];
		map.focusBounds(bounds, { ms: 0 });
		const expected = map.getView().camera;
		map.flyHome(0);
		map.focusBounds(bounds, { ms: 1600 });
		const before = map.getView().camera;
		map.focusBounds(bounds, { ms: 0 });
		return { expected, before, after: map.getView().camera };
	});
	expect(before.z).toBe(1);
	expect(expected.z).toBeGreaterThan(1);
	expect(after).toEqual(expected);
	await page.evaluate(() => new Promise(requestAnimationFrame));
	expect(await page.evaluate(() => (window as MapWindow).__explonusaMap.getView().camera)).toEqual(
		expected,
	);
});

test('Sula search, hover and clicks light every member and refit only when displaced', async ({
	page,
}) => {
	await openMap(page);
	const map = page.locator('main.explore');
	const readout = page.locator('.region-readout');
	await page.getByRole('combobox').fill('Kepulauan Sula');
	await page.getByRole('option').first().click();
	await expect(map).toHaveAttribute('data-terrain-source', 'local', { timeout: 30_000 });
	const frame = await page.evaluate(() => (window as MapWindow).__explonusaMap.getView().camera);
	expect(frame.z).toBeCloseTo(31.667, 3);
	// Offshore points in ascending member ID order, then Pulau Taliabu.
	const coast: Point[] = [
		[981, 178],
		[878, 787],
		[1226, 205],
		[412, 135],
		[294, 248],
		[586, 123],
		[326, 252],
		[328, 142],
		[677, 160],
		[1116, 180],
		[146, 245],
	];
	const picks = await page.evaluate((samples) => {
		const engine = (window as MapWindow).__explonusaMap;
		return {
			water: samples.every(([x, y]) => engine.pickClient(x + 0.5, y + 0.5) === null),
			taliabu: engine.pickClient(147, 197),
		};
	}, coast);
	expect(picks).toEqual({ water: true, taliabu: { regionId: 470, island: 25 } });
	const search = await blue(page, coast);
	await page.mouse.click(1050, 590);
	await expect(readout).not.toHaveClass(/visible/);
	const clear = await blue(page, coast);
	for (let i = 0; i < 10; i++) expect(search[i] - clear[i]).toBeGreaterThan(20);
	expect(search[10]).toBe(clear[10]);
	await page.mouse.move(147, 197);
	expect((await blue(page, coast))[10] - clear[10]).toBeGreaterThan(20);
	await page.mouse.move(790, 435);
	await expect(readout).toContainText('Kepulauan Sula');
	expect(await blue(page, coast)).toEqual(search);
	await page.mouse.click(790, 435);
	await page.mouse.click(431, 137);
	await page.mouse.move(1050, 590);
	await expect(readout).toHaveClass(/visible/);
	expect(await blue(page, coast)).toEqual(search);

	const parts = [
		[720, 211, 46],
		[790, 435, 69],
		[1275, 188, 313],
		[431, 137, 700],
	];
	for (const [x, y, island] of parts) {
		await page.keyboard.press('Escape');
		const close = { x: frame.x + (x - 800) / frame.z, y: frame.y + (y - 480) / frame.z, z: 64 };
		await fly(page, close);
		expect(
			await page.evaluate(() => (window as MapWindow).__explonusaMap.pickClient(800, 480)),
		).toEqual({ regionId: 467, island });
		await page.mouse.click(800, 480);
		expect(
			await page.evaluate(() => (window as MapWindow).__explonusaMap.getView().camera),
		).toEqual(frame);
		await fly(page, close);
		await page.mouse.click(800, 480);
		await page.mouse.move(1050, 590);
		await expect(readout).toHaveClass(/visible/);
		expect(
			await page.evaluate(() => (window as MapWindow).__explonusaMap.getView().camera),
		).toEqual(frame);
	}
	await page.getByRole('button', { name: 'Fit Indonesia' }).click();
	await expect(readout).not.toHaveClass(/visible/);
	await expect(map).toHaveAttribute('data-zoom-mode', 'responsive');
});

test('Klungkung and Badung share Bali surf but keep distinct washes and detached coasts', async ({
	page,
}) => {
	await openMap(page);
	await fly(page, { x: 720, y: 632, z: 44 });
	// Bali's north coast, five Klungkung coasts, three Badung coasts, then
	// mainland interiors of Badung and Klungkung and the interior of Penida.
	const samples: Point[] = [
		[1102, 30],
		[1139, 792],
		[947, 635],
		[959, 644],
		[1210, 756],
		[972, 711],
		[640, 732],
		[550, 838],
		[520, 788],
		[625, 431],
		[902, 400],
		[1140, 750],
	];
	const clear = await blue(page, samples);
	await page.evaluate(() =>
		(window as MapWindow).__explonusaMap.setSelected({ regionId: 278, island: 110 }),
	);
	const klungkung = await blue(page, samples);
	await page.evaluate(() =>
		(window as MapWindow).__explonusaMap.setSelected({ regionId: 276, island: 15 }),
	);
	const badung = await blue(page, samples);
	for (let i = 0; i < samples.length; i++) {
		expect(klungkung[i] - clear[i] > 20).toBe(i < 6 || i >= 10);
		expect(badung[i] - clear[i] > 20).toBe(i === 0 || (i >= 6 && i <= 9));
	}
});

test('clearing or reversing a one-frame region switch preserves the visible mixture', async ({
	page,
}) => {
	await page.clock.install();
	await openMap(page, 'no-preference');
	await fly(page, { x: 720, y: 632, z: 44 });
	await page.waitForFunction(() => !(window as MapWindow).__explonusaMap.getView().priorActive);
	await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1000));
	// Interior pixels avoid the changing wave phase. Advance exactly one frame
	// even when a real SwiftShader frame takes longer than the crossfade.
	const interiors: Point[] = [
		[625, 431],
		[1140, 750],
	];
	const select = async (region: number, ms = 16) => {
		await page.evaluate((id) => {
			(window as MapWindow).__explonusaMap.setSelected(
				id ? { regionId: id, island: id === 278 ? 110 : 15 } : null,
			);
		}, region);
		await page.clock.runFor(ms);
		return blue(page, interiors, false);
	};
	const clear = await blue(page, interiors, false);
	const lit = await select(278, 560);
	expect(lit[1] - clear[1]).toBeGreaterThan(50);
	const switched = await select(276);
	expect(switched[0]).toBeLessThan(clear[0] + 10);
	expect(switched[1]).toBeGreaterThan(lit[1] - 10);
	const reversed = await select(278);
	expect(reversed[0]).toBeLessThan(clear[0] + 10);
	expect(reversed[1]).toBeGreaterThan(lit[1] - 10);
	await select(276);
	const fading = await select(0);
	expect(fading[0]).toBeLessThan(clear[0] + 10);
	expect(fading[1]).toBeGreaterThan(clear[1] + 50);
	await page.clock.runFor(640);
	expect(await blue(page, interiors, false)).toEqual(clear);

	await select(278, 560);
	const partial = await select(276, 112);
	expect(partial[0]).toBeGreaterThan(clear[0] + 15);
	expect(partial[1]).toBeGreaterThan(clear[1] + 30);
	const interrupted = await select(0);
	for (const [i, value] of interrupted.entries()) {
		expect(value).toBeGreaterThan(clear[i]);
		expect(value).toBeLessThanOrEqual(partial[i]);
	}
	await page.clock.runFor(640);
	expect(await blue(page, interiors, false)).toEqual(clear);
});

test('settled reduced-motion selections stop drawing at Fit and zoom', async ({ page }) => {
	await openMap(page);
	const draws = () =>
		page.evaluate(async () => {
			const gl = document.querySelector<HTMLCanvasElement>('canvas.map')!.getContext('webgl2')!;
			const draw = gl.drawArrays.bind(gl);
			let count = 0;
			gl.drawArrays = (...args) => {
				count++;
				draw(...args);
			};
			try {
				const map = (window as MapWindow).__explonusaMap;
				map.setSelected({ regionId: 278, island: 110 });
				await new Promise(requestAnimationFrame);
				const selected = count;
				count = 0;
				for (let i = 0; i < 8; i++) await new Promise(requestAnimationFrame);
				const idle = count;
				count = 0;
				map.setSelected(null);
				await new Promise(requestAnimationFrame);
				return { selected, idle, cleared: count };
			} finally {
				gl.drawArrays = draw;
			}
		});
	for (const zoom of [false, true]) {
		if (zoom) {
			await fly(page, { x: 720, y: 632, z: 44 });
			await page.waitForFunction(
				() => (window as MapWindow).__explonusaMap.getView().workerMid === 'ready',
			);
		}
		const { selected, idle, cleared } = await draws();
		expect(selected).toBeGreaterThan(0);
		expect(idle).toBe(0);
		expect(cleared).toBeGreaterThan(0);
	}
});

async function cycleContext(page: Page): Promise<void> {
	await page.evaluate(async () => {
		const canvas = document.querySelector<HTMLCanvasElement>('canvas.map')!;
		const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl')!;
		const ext = gl.getExtension('WEBGL_lose_context')!;
		await new Promise<void>((resolve) => {
			canvas.addEventListener('webglcontextlost', () => setTimeout(resolve, 0), { once: true });
			ext.loseContext();
		});
		if ((window as MapWindow).__explonusaMap.isReady()) throw new Error('Lost map is still ready');
		if (document.querySelector('main')?.dataset.mapReady !== 'false') {
			throw new Error('The loading state did not follow context loss');
		}
		await new Promise<void>((resolve) => {
			canvas.addEventListener('webglcontextrestored', () => resolve(), { once: true });
			ext.restoreContext();
		});
	});
}

test('Fit restores regional surf after WebGL context loss and clears it on reset', async ({
	page,
}) => {
	await openMap(page);
	const samples: Point[] = [
		[1042, 434],
		[1031, 447],
		[1047, 433],
		[1021, 430],
	];
	const clear = await blue(page, samples);
	await page.evaluate(() =>
		(window as MapWindow).__explonusaMap.setSelected({ regionId: 467, island: 69 }),
	);
	const lit = await blue(page, samples);
	for (const [i, value] of lit.entries()) expect(value - clear[i]).toBeGreaterThan(20);
	await cycleContext(page);
	await page.waitForFunction(() => (window as MapWindow).__explonusaMap.isReady());
	expect(await blue(page, samples)).toEqual(lit);
	await page.evaluate(() => (window as MapWindow).__explonusaMap.reset(0));
	expect(await blue(page, samples)).toEqual(clear);
});

for (const version of ['webgl', 'webgl2'] as const) {
	test(`${version} ignores obsolete image decodes during startup and overlapping restores`, async ({
		page,
	}) => {
		const errors: string[] = [];
		page.on('pageerror', (error) => errors.push(error.message));
		page.on('console', (message) => {
			if (message.text().includes('INVALID_OPERATION')) errors.push(message.text());
		});
		await page.addInitScript((api) => {
			if (api === 'webgl') {
				const getContext = Reflect.get(HTMLCanvasElement.prototype, 'getContext');
				HTMLCanvasElement.prototype.getContext = new Proxy(getContext, {
					apply(target, canvas, args) {
						return args[0] === 'webgl2' ? null : Reflect.apply(target, canvas, args);
					},
				});
			}
			// Hold the first overview and the next renderer's last optional image.
			// Unlike fetch, an already running decode cannot be cancelled by AbortSignal.
			let held = 0;
			window.createImageBitmap = new Proxy(window.createImageBitmap, {
				async apply(target, receiver, args) {
					const bitmap: ImageBitmap = await Reflect.apply(target, receiver, args);
					if (
						(held === 0 && bitmap.width === 2432 && bitmap.height === 1488) ||
						(held === 1 && bitmap.width === 1920 && bitmap.height === 2336)
					) {
						document.documentElement.dataset.heldDecode = String(++held);
						await new Promise<void>((resolve) =>
							window.addEventListener('release-decodes', () => resolve(), { once: true }),
						);
					}
					return bitmap;
				},
			});
		}, version);
		await stubTerrarium(page);
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await page.goto('/explore');
		const root = page.locator('html');
		await expect(root).toHaveAttribute('data-held-decode', '1', { timeout: 30_000 });
		await page.evaluate(() => {
			const map = (window as MapWindow).__explonusaMap;
			map.setSelected({ regionId: 467, island: 69 });
			void map.ready.then(
				() => (document.documentElement.dataset.firstReady = String(map.isReady())),
				() => (document.documentElement.dataset.firstReady = 'failed'),
			);
		});
		await cycleContext(page);
		await expect(root).toHaveAttribute('data-held-decode', '2', { timeout: 30_000 });
		expect(await root.getAttribute('data-first-ready')).toBeNull();
		await cycleContext(page);
		await expect(root).toHaveAttribute('data-first-ready', 'true', { timeout: 30_000 });
		const coast: Point[] = [
			[1042, 434],
			[1031, 447],
		];
		const before = await blue(page, coast);
		await page.evaluate(() => window.dispatchEvent(new Event('release-decodes')));
		expect(await blue(page, coast)).toEqual(before);
		await page.evaluate(() => (window as MapWindow).__explonusaMap.setSelected(null));
		const clear = await blue(page, coast);
		for (const [i, value] of before.entries()) expect(value - clear[i]).toBeGreaterThan(20);
		await page.evaluate(() =>
			(window as MapWindow).__explonusaMap.setSelected({ regionId: 467, island: 46 }),
		);
		expect(await blue(page, coast)).toEqual(before);
		expect(
			await page.evaluate((api) => {
				const gl = document
					.querySelector<HTMLCanvasElement>('canvas.map')!
					.getContext(api) as WebGLRenderingContext;
				return gl.getError();
			}, version),
		).toBe(0);
		await expect(page.getByRole('alert')).toHaveCount(0);
		expect(errors).toEqual([]);
	});
}
