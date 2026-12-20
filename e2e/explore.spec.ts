import { expect, test, type Page } from '@playwright/test';
import { stubTerrarium } from './helpers';

function collectErrors(page: Page): string[] {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
	page.on('console', (message) => {
		if (message.type() === 'error') errors.push(`console.error: ${message.text()}`);
	});
	return errors;
}

async function openExplore(page: Page): Promise<void> {
	await stubTerrarium(page);
	await page.goto('/explore');
	await expect(page.locator('[data-map-ready="true"]')).toBeVisible({ timeout: 30_000 });
	// Let the first presented frame settle and overlays project into place.
	await expect(page.locator('[data-island-label]')).toHaveCount(5);
}

test('/explore loads with a live WebGL map and all overlays, without errors', async ({ page }) => {
	const errors = collectErrors(page);
	await openExplore(page);

	await expect(page.getByRole('combobox', { name: 'Search places' })).toBeVisible();
	await expect(page.getByRole('region', { name: 'Explore with AI' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'A day in Bali' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Dive spots' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Temple trails' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Surprise me' })).toBeVisible();
	await expect(page.getByRole('group', { name: 'Map tools' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Map layers' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Fit Indonesia' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Zoom in' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Zoom out' })).toBeVisible();
	await expect(page.locator('.credits-trigger')).toContainText('BIG');
	await expect(page.locator('.credits-trigger')).toContainText('Credits');
	await expect(page.locator('.scale-label')).toHaveText('500 km');

	for (const name of ['SUMATRA', 'JAVA', 'KALIMANTAN', 'SULAWESI', 'PAPUA']) {
		await expect(page.locator(`[data-island-label="${name}"]`)).toBeVisible();
	}
	await expect(page.locator('.pin')).toHaveCount(14);

	const gl = await page.locator('canvas.map').evaluate((canvas) => {
		const element = canvas as HTMLCanvasElement;
		const context =
			(element.getContext('webgl2') as WebGL2RenderingContext | null) ??
			(element.getContext('webgl') as WebGLRenderingContext | null);
		if (!context) return null;
		const pixel = new Uint8Array(4);
		context.readPixels(
			Math.floor(element.width / 2),
			Math.floor(element.height / 2),
			1,
			1,
			context.RGBA,
			context.UNSIGNED_BYTE,
			pixel,
		);
		return {
			lost: context.isContextLost(),
			width: element.width,
			height: element.height,
			pixel: Array.from(pixel),
		};
	});
	expect(gl).not.toBeNull();
	expect(gl?.lost).toBe(false);
	expect(gl?.width).toBeGreaterThanOrEqual(1600);
	expect(gl?.height).toBeGreaterThanOrEqual(960);
	expect(gl?.pixel.slice(0, 3).some((value) => value > 0)).toBe(true);
	expect(errors).toEqual([]);
});

test('searching for Bali returns results and selecting opens the Bali guide', async ({ page }) => {
	const errors = collectErrors(page);
	await openExplore(page);

	const search = page.getByRole('combobox', { name: 'Search places' });
	await search.click();
	await search.fill('Bali');
	await expect(search).toHaveAttribute('aria-expanded', 'true');
	const listbox = page.getByRole('listbox', { name: 'Cities and regencies' });
	await expect(listbox).toBeVisible();
	const options = page.getByRole('option');
	expect(await options.count()).toBeGreaterThan(1);
	await expect(options.first()).toContainText('Bali');
	await expect(options.first()).toContainText('Island');
	await expect(options.first()).toHaveAttribute('aria-selected', 'true');

	await options.first().click();
	await expect(page.getByRole('heading', { level: 1, name: 'A day in Bali' })).toBeVisible();
	await expect(page.locator('.stop')).toHaveCount(3);
	await expect(search).toHaveValue('');

	// Region results over the same 514-place index focus and name the region.
	await page.getByRole('button', { name: 'Close panel' }).click();
	await page.getByRole('button', { name: 'Fit Indonesia' }).click();
	await search.click();
	await search.fill('Sintang');
	await expect(options.first()).toContainText('Kabupaten Sintang');
	await options.first().click();
	await expect(page.locator('.region-readout')).toContainText('Sintang');
	await expect(page.locator('.region-readout')).toHaveCSS('visibility', 'visible');
	await expect(page.locator('.scale-label')).toHaveText('50 km', { timeout: 4000 });
	expect(errors).toEqual([]);
});

test('hovering and picking a region drives the veil and readout, then fit resets it', async ({
	page,
}) => {
	const errors = collectErrors(page);
	await openExplore(page);

	const readout = page.locator('.region-readout');
	await expect(readout).not.toHaveClass(/visible/);

	// At 1600x960 home framing, (600, 390) is inside Kabupaten Sintang (index id 319).
	await page.mouse.move(600, 390);
	await expect(readout).toHaveClass(/visible/);
	await expect(readout).toContainText('Sintang');
	await expect(readout).toContainText('Regency');
	await expect(readout).toHaveCSS('opacity', '1');
	await expect(page.locator('.scale-label')).toHaveText('500 km');

	await page.mouse.click(600, 390);
	await expect(readout).toContainText('Sintang');
	await expect(page.locator('.scale-label')).toHaveText('50 km', { timeout: 4000 });
	await expect(page.getByRole('button', { name: 'Zoom out' })).toBeEnabled();

	await page.getByRole('button', { name: 'Fit Indonesia' }).click();
	await expect(page.locator('.scale-label')).toHaveText('500 km', { timeout: 4000 });
	await expect(page.getByRole('button', { name: 'Zoom out' })).toBeDisabled();
	await expect(readout).not.toHaveClass(/visible/);
	expect(errors).toEqual([]);
});

test('zoom controls zoom in, update the scale bar, and zoom back out', async ({ page }) => {
	const errors = collectErrors(page);
	await openExplore(page);

	const scale = page.locator('.scale-label');
	const zoomOut = page.getByRole('button', { name: 'Zoom out' });
	await expect(scale).toHaveText('500 km');
	await expect(zoomOut).toBeDisabled();

	await page.getByRole('button', { name: 'Zoom in' }).click();
	await expect(scale).toHaveText('250 km', { timeout: 3000 });
	await expect(zoomOut).toBeEnabled();

	await zoomOut.click();
	await expect(scale).toHaveText('500 km', { timeout: 3000 });
	await expect(zoomOut).toBeDisabled();
	expect(errors).toEqual([]);
});

test('Explore with AI answers locally and opens the matching guide', async ({ page }) => {
	const errors = collectErrors(page);
	await openExplore(page);

	const ask = page.getByRole('textbox', { name: 'Ask Explonusa' });
	await ask.fill('dive spots');
	await ask.press('Enter');
	await expect(page.getByRole('heading', { level: 1, name: 'Dive spots' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Add to My trips' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Close panel' })).toBeVisible();
	expect(errors).toEqual([]);
});
