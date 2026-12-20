import { expect, test, type Page } from '@playwright/test';
import { stubTerrarium } from './helpers';

interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}

interface ReferenceFrame {
	id: string;
	name: string;
	width: number;
	height: number;
	scale: number;
	inset: number;
	composer: number;
	rulerLabel: '500 km' | '250 km';
	rulerWidth: number;
	islandFont: number;
	islandTracking: number;
	nav: Box;
	search: Box;
	dock: Box;
	ask: Box;
	tools: { x: number; y: number };
	position: { x: number; y: number };
	credits: { x: number; y: number };
	ambient: { dawn: number; oceanY: number; ocean: number };
	oldBar: number;
}

const PIN_WORLD: Record<string, [number, number]> = {
	'Lake Toba': [231, 302],
	Borobudur: [568.9, 603.5],
	Bunaken: [998.5, 330.6],
	'Padar Island': [845.2, 634.8],
	'Raja Ampat': [1161.9, 395.6],
	'Explore Bali': [714, 626],
	'Harau Valley': [287, 382],
	Belitung: [501, 462],
	'Tanjung Puting': [620, 460],
	Derawan: [806.46, 311.23],
	'Tana Toraja': [854.68, 468.35],
	Wakatobi: [975, 548.5],
	'Baliem Valley': [1418, 500],
	'Cenderawasih Bay': [1287, 453],
};

const ISLAND_WORLD: Record<string, [number, number]> = {
	SUMATRA: [326, 408.125],
	JAVA: [575, 634.125],
	KALIMANTAN: [660, 381.125],
	SULAWESI: [922, 442.125],
	PAPUA: [1383, 540.125],
};

const FRAMES: ReferenceFrame[] = [
	{
		id: 'D1JdwJ',
		name: 'Full HD 1920x1080',
		width: 1920,
		height: 1080,
		scale: 1.2,
		inset: 38,
		composer: 691,
		rulerLabel: '500 km',
		rulerWidth: 159,
		islandFont: 15,
		islandTracking: 3.84,
		nav: { x: 38, y: 25, w: 1844, h: 48 },
		search: { x: 1568, y: 27, w: 314, h: 44 },
		dock: { x: 614.5, y: 913, w: 691, h: 128 },
		ask: { x: 614.5, y: 967, w: 691, h: 68 },
		tools: { x: 1834, y: 782 },
		position: { x: 42, y: 952 },
		credits: { x: 1543, y: 1034 },
		ambient: { dawn: 218, oceanY: 821, ocean: 259 },
		oldBar: 60,
	},
	{
		id: 'PtrnB',
		name: 'QHD 2560x1440',
		width: 2560,
		height: 1440,
		scale: 1.6,
		inset: 51,
		composer: 760,
		rulerLabel: '500 km',
		rulerWidth: 212,
		islandFont: 18,
		islandTracking: 4.608,
		nav: { x: 51, y: 33, w: 2458, h: 48 },
		search: { x: 2195, y: 35, w: 314, h: 44 },
		dock: { x: 900, y: 1259, w: 760, h: 128 },
		ask: { x: 900, y: 1313, w: 760, h: 68 },
		tools: { x: 2461, y: 1128 },
		position: { x: 55, y: 1298 },
		credits: { x: 2170, y: 1380 },
		ambient: { dawn: 291, oceanY: 1095, ocean: 345 },
		oldBar: 80,
	},
	{
		id: 'fcLEM',
		name: '4K 3840x2160',
		width: 3840,
		height: 2160,
		scale: 2.4,
		inset: 64,
		composer: 760,
		rulerLabel: '250 km',
		rulerWidth: 159,
		islandFont: 18,
		islandTracking: 4.608,
		nav: { x: 64, y: 44, w: 3712, h: 48 },
		search: { x: 3462, y: 46, w: 314, h: 44 },
		dock: { x: 1540, y: 1968, w: 760, h: 128 },
		ask: { x: 1540, y: 2022, w: 760, h: 68 },
		tools: { x: 3728, y: 1837 },
		position: { x: 68, y: 2007 },
		credits: { x: 3437, y: 2089 },
		ambient: { dawn: 437, oceanY: 1642, ocean: 518 },
		oldBar: 120,
	},
	{
		id: 'k6Cz7l',
		name: 'Ultrawide 3440x1440',
		width: 3440,
		height: 1440,
		scale: 1.8,
		inset: 64,
		composer: 760,
		rulerLabel: '250 km',
		rulerWidth: 119,
		islandFont: 18,
		islandTracking: 4.608,
		nav: { x: 64, y: 33, w: 3312, h: 48 },
		search: { x: 3062, y: 35, w: 314, h: 44 },
		dock: { x: 1340, y: 1259, w: 760, h: 128 },
		ask: { x: 1340, y: 1313, w: 760, h: 68 },
		tools: { x: 3328, y: 1128 },
		position: { x: 68, y: 1298 },
		credits: { x: 3037, y: 1380 },
		ambient: { dawn: 291, oceanY: 1095, ocean: 345 },
		oldBar: 520,
	},
];

const FRAME_BY_ID: Record<string, ReferenceFrame> = Object.fromEntries(
	FRAMES.map((frame) => [frame.id, frame]),
);

function collectErrors(page: Page): string[] {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
	page.on('console', (message) => {
		if (message.type() === 'error') errors.push(`console.error: ${message.text()}`);
	});
	return errors;
}

function expectNear(actual: number, expected: number, tolerance: number, label: string): void {
	expect(
		Math.abs(actual - expected),
		`${label}: actual ${actual}, expected ${expected}`,
	).toBeLessThanOrEqual(tolerance);
}

function expectBoxNear(
	actual: Box,
	expected: Partial<Box> & { x: number; y: number },
	label: string,
	tolerance = 1.5,
): void {
	expectNear(actual.x, expected.x, tolerance, `${label}.x`);
	expectNear(actual.y, expected.y, tolerance, `${label}.y`);
	if (expected.w !== undefined) expectNear(actual.w, expected.w, tolerance, `${label}.w`);
	if (expected.h !== undefined) expectNear(actual.h, expected.h, tolerance, `${label}.h`);
}

function expectedPinCenter(frame: ReferenceFrame, label: string): { x: number; y: number } {
	const world = PIN_WORLD[label];
	return {
		x: frame.width / 2 + (world[0] - 800) * frame.scale,
		y: frame.height / 2 + (world[1] - 480) * frame.scale,
	};
}

function expectedIslandCenter(frame: ReferenceFrame, label: string): { x: number; y: number } {
	const world = ISLAND_WORLD[label];
	return {
		x: frame.width / 2 + (world[0] - 800) * frame.scale,
		y: frame.height / 2 + (world[1] - 480) * frame.scale,
	};
}

async function openExplore(page: Page): Promise<void> {
	await stubTerrarium(page);
	await page.goto('/explore');
	await expect(page.locator('[data-map-ready="true"]')).toBeVisible({ timeout: 90_000 });
	await expect(page.locator('[data-island-label]')).toHaveCount(5);
	await expect(page.locator('.pin')).toHaveCount(14);
}

async function box(page: Page, selector: string): Promise<Box> {
	return page
		.locator(selector)
		.first()
		.evaluate((node) => {
			const rect = node.getBoundingClientRect();
			return { x: rect.x, y: rect.y, w: rect.width, h: rect.height };
		});
}

interface PinMetrics {
	label: string;
	cx: number;
	cy: number;
	left: number;
	top: number;
	ringW: number;
	ringH: number;
	dotW: number;
	dotH: number;
	dotCx: number;
	dotCy: number;
}

async function readPins(page: Page): Promise<PinMetrics[]> {
	return page.evaluate(() =>
		[...document.querySelectorAll('.pin')].map((pin) => {
			const ring = pin.querySelector('.ring')?.getBoundingClientRect();
			const dot = pin.querySelector('.dot')?.getBoundingClientRect();
			if (!ring || !dot) throw new Error('Pin ring or core missing');
			return {
				label: pin.getAttribute('aria-label') ?? '',
				cx: ring.x + ring.width / 2,
				cy: ring.y + ring.height / 2,
				left: ring.x,
				top: ring.y,
				ringW: ring.width,
				ringH: ring.height,
				dotW: dot.width,
				dotH: dot.height,
				dotCx: dot.x + dot.width / 2,
				dotCy: dot.y + dot.height / 2,
			};
		}),
	);
}

async function assertPinsMatchFrame(
	page: Page,
	frame: ReferenceFrame,
	settle = false,
): Promise<number> {
	const pinScale = Math.min(Math.sqrt(frame.scale), 1.2);
	const ringSize = 18 * pinScale;
	const coreSize = 7 * pinScale;
	const measure = async (): Promise<number> => {
		const pins = await readPins(page);
		if (pins.length !== Object.keys(PIN_WORLD).length) return Number.POSITIVE_INFINITY;
		let maxDeviation = 0;
		for (const [label] of Object.entries(PIN_WORLD)) {
			const pin = pins.find((candidate) => candidate.label === label);
			if (!pin) return Number.POSITIVE_INFINITY;
			const expected = expectedPinCenter(frame, label);
			maxDeviation = Math.max(
				maxDeviation,
				Math.abs(pin.cx - expected.x),
				Math.abs(pin.cy - expected.y),
			);
		}
		return maxDeviation;
	};
	if (settle) {
		await expect.poll(measure, { timeout: 15_000 }).toBeLessThanOrEqual(1.5);
	}
	const pins = await readPins(page);
	expect(pins).toHaveLength(14);
	let maxDeviation = 0;
	for (const [label] of Object.entries(PIN_WORLD)) {
		const pin = pins.find((candidate) => candidate.label === label);
		expect(pin, `missing pin ${label}`).toBeDefined();
		if (!pin) continue;
		const expected = expectedPinCenter(frame, label);
		const dx = Math.abs(pin.cx - expected.x);
		const dy = Math.abs(pin.cy - expected.y);
		maxDeviation = Math.max(maxDeviation, dx, dy);
		expectNear(pin.cx, expected.x, 1.5, `${frame.name} ${label}.cx`);
		expectNear(pin.cy, expected.y, 1.5, `${frame.name} ${label}.cy`);
		expectNear(pin.left, expected.x - ringSize / 2, 1.5, `${frame.name} ${label}.left`);
		expectNear(pin.top, expected.y - ringSize / 2, 1.5, `${frame.name} ${label}.top`);
		expectNear(pin.ringW, ringSize, 0.2, `${frame.name} ${label}.ringW`);
		expectNear(pin.ringH, ringSize, 0.2, `${frame.name} ${label}.ringH`);
		expectNear(pin.dotW, coreSize, 0.2, `${frame.name} ${label}.dotW`);
		expectNear(pin.dotH, coreSize, 0.2, `${frame.name} ${label}.dotH`);
		expectNear(pin.dotCx, pin.cx, 0.6, `${frame.name} ${label}.dotCx`);
		expectNear(pin.dotCy, pin.cy, 0.6, `${frame.name} ${label}.dotCy`);
	}
	return maxDeviation;
}

interface CanvasProbe {
	version: string;
	lost: boolean;
	width: number;
	height: number;
	clientWidth: number;
	clientHeight: number;
	barA: number[];
	barB: number[];
	centerSea: number[];
	wingLand: number[];
	wingLeft: number[];
}

async function probeCanvas(
	page: Page,
	frame: ReferenceFrame,
	includeWings = false,
): Promise<CanvasProbe> {
	return page.evaluate(
		({ width, height, oldBar, includeWings }) => {
			const canvas = document.querySelector('canvas.map') as HTMLCanvasElement;
			const gl = (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) as
				| WebGL2RenderingContext
				| WebGLRenderingContext
				| null;
			if (!gl) throw new Error('WebGL context unavailable');
			const sx = canvas.width / canvas.clientWidth;
			const sy = canvas.height / canvas.clientHeight;
			const sample = (cssX: number, cssY: number): number[] => {
				const x = Math.min(canvas.width - 1, Math.max(0, Math.round(cssX * sx)));
				const yTop = Math.min(canvas.height - 1, Math.max(0, Math.round(cssY * sy)));
				const pixel = new Uint8Array(4);
				gl.readPixels(x, canvas.height - 1 - yTop, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
				return Array.from(pixel);
			};
			return {
				version: String(gl.getParameter(gl.VERSION)),
				lost: gl.isContextLost(),
				width: canvas.width,
				height: canvas.height,
				clientWidth: canvas.clientWidth,
				clientHeight: canvas.clientHeight,
				barA: sample(oldBar * 0.25, height * 0.45),
				barB: sample(width - oldBar * 0.5, height * 0.5),
				centerSea: sample(width * 0.5, height * 0.55),
				wingLand: includeWings ? sample(3280, 1000) : [0, 0, 0, 255],
				wingLeft: includeWings ? sample(100, 720) : [0, 0, 0, 255],
			};
		},
		{ width: frame.width, height: frame.height, oldBar: frame.oldBar, includeWings },
	);
}

function expectLiveCanvasPixels(probe: CanvasProbe, frame: ReferenceFrame, dpr = 1): void {
	expect(probe.lost).toBe(false);
	expect(probe.version).toContain('WebGL');
	expect(probe.width).toBe(Math.round(frame.width * dpr));
	expect(probe.height).toBe(Math.round(frame.height * dpr));
	expect(probe.clientWidth).toBe(frame.width);
	expect(probe.clientHeight).toBe(frame.height);
	for (const [name, pixel] of [
		['former bar A', probe.barA],
		['former bar B', probe.barB],
		['center sea', probe.centerSea],
	] as const) {
		expect(pixel, `${frame.name} ${name} still flat #040a15`).not.toEqual([4, 10, 21, 255]);
		expect(pixel[3]).toBe(255);
	}
	const wing = frame.id === 'k6Cz7l';
	if (wing) {
		const wingBrightness = probe.wingLand[0] + probe.wingLand[1] + probe.wingLand[2];
		const seaBrightness = probe.centerSea[0] + probe.centerSea[1] + probe.centerSea[2];
		expect(probe.wingLand, 'wing relief missing').not.toEqual([4, 10, 21, 255]);
		expect(wingBrightness, 'wing relief should be visibly brighter than open sea').toBeGreaterThan(
			seaBrightness + 50,
		);
		expect(probe.wingLeft).not.toEqual([4, 10, 21, 255]);
	}
}

async function cameraState(page: Page): Promise<{ x: number; y: number; z: number }> {
	const raw = await page.locator('main.explore').getAttribute('data-camera');
	const parts = (raw ?? '').split(',').map(Number);
	return { x: parts[0], y: parts[1], z: parts[2] };
}

for (const frame of FRAMES) {
	test.describe(`${frame.name} reference frame`, () => {
		test.use({ viewport: { width: frame.width, height: frame.height }, deviceScaleFactor: 1 });

		test(`matches Pen ${frame.id} geometry, ruler and live map`, async ({ page }) => {
			test.setTimeout(120_000);
			const errors = collectErrors(page);
			await openExplore(page);
			await expect(page.locator('.scale-label')).toHaveText(frame.rulerLabel);
			await expect
				.poll(async () => Math.abs((await box(page, '.scale-bar')).w - frame.rulerWidth))
				.toBeLessThanOrEqual(1.5);

			const metrics = await page.evaluate(() => {
				const rect = (selector: string): Box => {
					const node = document.querySelector(selector);
					if (!node) throw new Error(`Missing ${selector}`);
					const r = node.getBoundingClientRect();
					return { x: r.x, y: r.y, w: r.width, h: r.height };
				};
				const chips = [...document.querySelectorAll('.chip')].map((node) => {
					const r = node.getBoundingClientRect();
					return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom };
				});
				const labels = [...document.querySelectorAll('[data-island-label]')].map((node) => {
					const r = node.getBoundingClientRect();
					const style = getComputedStyle(node);
					return {
						text: node.textContent?.trim() ?? '',
						cx: r.x + r.width / 2,
						cy: r.y + r.height / 2,
						font: Number.parseFloat(style.fontSize),
						tracking: Number.parseFloat(style.letterSpacing),
					};
				});
				const roundTools = [...document.querySelectorAll('.round-tool')].map((node) => {
					const r = node.getBoundingClientRect();
					return { x: r.x, y: r.y, w: r.width, h: r.height };
				});
				return {
					nav: rect('.navigation'),
					search: rect('.bar'),
					dock: rect('.dock'),
					ask: rect('.dock form'),
					chipsBox: rect('.chips'),
					chips,
					tools: rect('.tools'),
					roundTools,
					zoom: rect('.zoom'),
					position: rect('.position-wrap'),
					scaleBar: rect('.scale-bar'),
					scaleLabel: rect('.scale-label'),
					credits: rect('.credits-text'),
					dawn: rect('.dawn'),
					ocean: rect('.ocean-depth'),
					labels,
					scaleText: document.querySelector('.scale-label')?.textContent?.trim(),
				};
			});

			expectBoxNear(metrics.nav, frame.nav, `${frame.name} navigation`);
			expectBoxNear(metrics.search, frame.search, `${frame.name} search`);
			expectBoxNear(metrics.dock, frame.dock, `${frame.name} composer`);
			expectBoxNear(metrics.ask, frame.ask, `${frame.name} ask bar`);
			expectNear(metrics.chipsBox.h, 38, 0.5, `${frame.name} chip row height`);
			expectNear(
				metrics.ask.y - (metrics.chipsBox.y + metrics.chipsBox.h),
				16,
				1.2,
				`${frame.name} prompt gap`,
			);
			const chipLeft = Math.min(...metrics.chips.map((chip) => chip.x));
			const chipRight = Math.max(...metrics.chips.map((chip) => chip.right));
			expectNear(
				(chipLeft + chipRight) / 2,
				metrics.dock.x + metrics.dock.w / 2,
				1,
				`${frame.name} prompt centering`,
			);
			for (const chip of metrics.chips) {
				expectNear(chip.y, metrics.dock.y, 1.2, `${frame.name} chip top`);
				expectNear(chip.h, 38, 0.5, `${frame.name} chip height`);
			}

			expectNear(metrics.tools.x, frame.tools.x, 1.2, `${frame.name} tools x`);
			expectNear(metrics.tools.y, frame.tools.y, 1.2, `${frame.name} tools y`);
			expectNear(metrics.tools.w, 48, 0.5, `${frame.name} tools width`);
			expect(metrics.roundTools).toHaveLength(2);
			expectBoxNear(
				metrics.roundTools[0],
				{ x: frame.tools.x, y: frame.tools.y, w: 48, h: 48 },
				`${frame.name} layers tool`,
			);
			expectBoxNear(
				metrics.roundTools[1],
				{ x: frame.tools.x, y: frame.tools.y + 58, w: 48, h: 48 },
				`${frame.name} fit tool`,
			);
			expectBoxNear(
				metrics.zoom,
				{ x: frame.tools.x, y: frame.tools.y + 116, w: 48, h: 98 },
				`${frame.name} zoom`,
			);

			expectNear(metrics.position.x, frame.position.x, 1.2, `${frame.name} position x`);
			expectNear(metrics.position.y, frame.position.y, 1.2, `${frame.name} position y`);
			expectNear(metrics.position.w, 252, 0.5, `${frame.name} position width`);
			expectNear(metrics.scaleBar.x, frame.position.x, 1.2, `${frame.name} ruler x`);
			expectNear(metrics.scaleBar.y, frame.position.y + 51, 1.2, `${frame.name} ruler y`);
			expectNear(metrics.scaleBar.w, frame.rulerWidth, 1.5, `${frame.name} ruler width`);
			expect(metrics.scaleText).toBe(frame.rulerLabel);

			expectNear(metrics.credits.x, frame.credits.x, 1.5, `${frame.name} credits x`);
			expectNear(metrics.credits.y, frame.credits.y, 1.5, `${frame.name} credits y`);
			expectNear(
				metrics.credits.x + metrics.credits.w,
				frame.width - frame.inset,
				1.5,
				`${frame.name} credits right edge`,
			);
			expectNear(metrics.dawn.h, frame.ambient.dawn, 1.5, `${frame.name} dawn height`);
			expectNear(metrics.ocean.y, frame.ambient.oceanY, 1.5, `${frame.name} ocean top`);
			expectNear(metrics.ocean.h, frame.ambient.ocean, 1.5, `${frame.name} ocean height`);

			expect(metrics.labels).toHaveLength(5);
			for (const [name] of Object.entries(ISLAND_WORLD)) {
				const label = metrics.labels.find((candidate) => candidate.text === name);
				expect(label, `missing island label ${name}`).toBeDefined();
				if (!label) continue;
				const expected = expectedIslandCenter(frame, name);
				expectNear(label.cx, expected.x, 1.5, `${frame.name} ${name}.cx`);
				expectNear(label.cy, expected.y, 1.5, `${frame.name} ${name}.cy`);
				expectNear(label.font, frame.islandFont, 0.1, `${frame.name} ${name} font-size`);
				expectNear(label.tracking, frame.islandTracking, 0.05, `${frame.name} ${name} tracking`);
			}

			const maxPinDeviation = await assertPinsMatchFrame(page, frame);
			expect(maxPinDeviation).toBeLessThanOrEqual(1.5);

			const probe = await probeCanvas(page, frame, frame.id === 'k6Cz7l');
			expectLiveCanvasPixels(probe, frame);
			expect(errors).toEqual([]);
		});
	});
}

test.describe('DPR scaled buffers', () => {
	test.describe('CSS 2560x1440 at 150%', () => {
		test.use({ viewport: { width: 2560, height: 1440 }, deviceScaleFactor: 1.5 });
		test('renders a 3840x2160 buffer and matches QHD layout', async ({ page }) => {
			test.setTimeout(120_000);
			const errors = collectErrors(page);
			await openExplore(page);
			expect(await page.evaluate(() => window.devicePixelRatio)).toBe(1.5);
			const frame = FRAME_BY_ID.PtrnB;
			const probe = await probeCanvas(page, frame);
			expectLiveCanvasPixels(probe, frame, 1.5);
			await assertPinsMatchFrame(page, frame);
			await expect(page.locator('.scale-label')).toHaveText('500 km');
			expect(errors).toEqual([]);
		});
	});

	test.describe('CSS 1920x1080 at 200%', () => {
		test.use({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
		test('renders a 3840x2160 buffer and matches Full HD layout', async ({ page }) => {
			test.setTimeout(120_000);
			const errors = collectErrors(page);
			await openExplore(page);
			expect(await page.evaluate(() => window.devicePixelRatio)).toBe(2);
			const frame = FRAME_BY_ID.D1JdwJ;
			const probe = await probeCanvas(page, frame);
			expectLiveCanvasPixels(probe, frame, 2);
			await assertPinsMatchFrame(page, frame);
			await expect(page.locator('.scale-label')).toHaveText('500 km');
			expect(errors).toEqual([]);
		});
	});
});

test.describe('Resize, fit and edge picking', () => {
	test.describe('Full HD resize flow', () => {
		test.use({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });

		test('resize while zoomed preserves centre, zoom and selection; Fit Indonesia returns home', async ({
			page,
		}) => {
			const errors = collectErrors(page);
			await openExplore(page);
			const qhd = FRAME_BY_ID.PtrnB;
			expect(await cameraState(page)).toEqual({ x: 800, y: 480, z: 1 });

			// World (600, 390) is Kabupaten Sintang; at 1920x1080 it projects to (720, 432).
			await page.mouse.click(720, 432);
			const readout = page.locator('.region-readout');
			await expect(readout).toHaveClass(/visible/);
			await expect(readout).toContainText('Sintang');
			await expect.poll(async () => (await cameraState(page)).z).toBeCloseTo(12.5971, 3);
			const before = await cameraState(page);
			await expect(page.locator('.scale-label')).toHaveText('50 km');

			await page.setViewportSize({ width: 2560, height: 1440 });
			await expect(page.locator('main.explore')).toHaveAttribute('data-home-scale', '1.6000');
			expect(
				await page
					.locator('canvas.map')
					.evaluate((node) => (node as HTMLCanvasElement).clientWidth),
			).toBe(2560);
			const after = await cameraState(page);
			expectNear(after.x, before.x, 0.01, 'preserved camera.x');
			expectNear(after.y, before.y, 0.01, 'preserved camera.y');
			expectNear(after.z, before.z, 0.0001, 'preserved camera.z');
			expect(
				await page
					.locator('canvas.map')
					.evaluate((node) => [
						(node as HTMLCanvasElement).width,
						(node as HTMLCanvasElement).height,
					]),
			).toEqual([2560, 1440]);

			// Move the pointer off the country so only selection can keep the readout visible.
			await page.mouse.move(10, 700);
			await expect(readout).toHaveClass(/visible/);
			await expect(readout).toContainText('Sintang');
			await expect(page.locator('.scale-label')).toHaveText('25 km');
			expect(errors).toEqual([]);

			await page.getByRole('button', { name: 'Fit Indonesia' }).click();
			await expect
				.poll(async () => {
					const camera = await cameraState(page);
					return Math.max(
						Math.abs(camera.x - 800),
						Math.abs(camera.y - 480),
						Math.abs(camera.z - 1),
					);
				})
				.toBeLessThan(0.0002);
			await expect(readout).not.toHaveClass(/visible/);
			await expect(page.locator('.scale-label')).toHaveText('500 km');
			await assertPinsMatchFrame(page, qhd, true);
		});

		test('resize at home refits the responsive home camera and pins to the new frame', async ({
			page,
		}) => {
			const errors = collectErrors(page);
			await openExplore(page);
			expect(await cameraState(page)).toEqual({ x: 800, y: 480, z: 1 });
			await assertPinsMatchFrame(page, FRAME_BY_ID.D1JdwJ);

			await page.setViewportSize({ width: 2560, height: 1440 });
			await expect(page.locator('main.explore')).toHaveAttribute('data-home-scale', '1.6000');
			await expect.poll(async () => await cameraState(page)).toEqual({ x: 800, y: 480, z: 1 });
			await assertPinsMatchFrame(page, FRAME_BY_ID.PtrnB, true);
			await expect(page.locator('.scale-label')).toHaveText('500 km');

			await page.setViewportSize({ width: 3440, height: 1440 });
			await expect(page.locator('main.explore')).toHaveAttribute('data-home-scale', '1.8000');
			await expect.poll(async () => await cameraState(page)).toEqual({ x: 800, y: 480, z: 1 });
			await assertPinsMatchFrame(page, FRAME_BY_ID.k6Cz7l, true);
			await expect(page.locator('.scale-label')).toHaveText('250 km');
			expect(errors).toEqual([]);
		});
	});

	test.describe('Ultrawide edge picking', () => {
		test.use({ viewport: { width: 3440, height: 1440 }, deviceScaleFactor: 1 });

		test('wings never wrap region ids; interior picking and CPU fallback still work', async ({
			page,
		}) => {
			const errors = collectErrors(page);
			await openExplore(page);
			const readout = page.locator('.region-readout');
			const home = '800.0000,480.0000,1.0000';

			for (const [x, y, name] of [
				[100, 720, 'left wing'],
				[3340, 720, 'right wing'],
			] as const) {
				await page.mouse.move(x, y);
				await page.waitForTimeout(250);
				await expect(readout, `${name} hover should not pick`).not.toHaveClass(/visible/);
				await page.mouse.click(x, y);
				await page.waitForTimeout(500);
				await expect(readout, `${name} click should not pick`).not.toHaveClass(/visible/);
				expect(await page.locator('main.explore').getAttribute('data-camera')).toBe(home);
			}

			// World (600, 390) at 3440x1440 home projects to (1360, 558).
			await page.mouse.move(1360, 558);
			await expect(readout).toHaveClass(/visible/);
			await expect(readout).toContainText('Sintang');
			await page.mouse.click(1360, 558);
			await expect.poll(async () => (await cameraState(page)).z).toBeCloseTo(12.1867, 3);
			await expect(readout).toHaveClass(/visible/);
			await expect(readout).toContainText('Sintang');

			const cpu = await page.evaluate(async () => {
				const path = '/src/lib/data/regions.ts';
				const mod = (await import(/* @vite-ignore */ path)) as {
					pickRegionByGeometry: (
						x: number,
						y: number,
					) => { regionId: number; island: number } | null;
				};
				return {
					leftWing: mod.pickRegionByGeometry(-5, 480),
					rightWing: mod.pickRegionByGeometry(1605, 480),
					sintang: mod.pickRegionByGeometry(600, 390),
				};
			});
			expect(cpu.leftWing).toBeNull();
			expect(cpu.rightWing).toBeNull();
			expect(cpu.sintang?.regionId).toBe(319);
			expect(errors).toEqual([]);
		});
	});
});
