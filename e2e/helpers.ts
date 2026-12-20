import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import type { Page } from '@playwright/test';

const TORAJA_TERRARIUM_DIR = path.join(process.cwd(), 'e2e/fixtures/terrarium-toraja');

let tilePng: Buffer | null = null;

/** Deterministic synthetic 256x256 Terrarium tile (valid PNG encoding). */
export function terrariumTilePng(): Buffer {
	if (tilePng) return tilePng;
	const png = new PNG({ width: 256, height: 256 });
	for (let y = 0; y < 256; y++) {
		for (let x = 0; x < 256; x++) {
			const metres = Math.max(0, Math.round(650 + 420 * Math.sin(x / 23) * Math.cos(y / 29)));
			const encoded = metres + 32768;
			const o = (y * 256 + x) * 4;
			png.data[o] = Math.floor(encoded / 256) & 255;
			png.data[o + 1] = Math.floor(encoded) & 255;
			png.data[o + 2] = 0;
			png.data[o + 3] = 255;
		}
	}
	const out = PNG.sync.write(png);
	tilePng = out;
	return out;
}

/** Stub every Mapzen Terrarium tile request inside the page (including workers). */
export async function stubTerrarium(page: Page): Promise<void> {
	const body = terrariumTilePng();
	await page.route('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/**', (route) =>
		route.fulfill({ status: 200, contentType: 'image/png', body }),
	);
}

/**
 * Serve the kept real Mapzen Terrarium z8 tiles for the Tana Toraja 6.5x view
 * (28 PNGs covering tiles x 209..215, y 128..131) and record requested URLs.
 */
export async function stubTorajaTerrarium(page: Page): Promise<string[]> {
	const requested: string[] = [];
	await page.route('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/**', async (route) => {
		const url = route.request().url();
		const match = url.match(/terrarium\/(\d+)\/(\d+)\/(\d+)\.png$/);
		const file = match
			? path.join(TORAJA_TERRARIUM_DIR, match[1], match[2], `${match[3]}.png`)
			: '';
		if (!file || !fs.existsSync(file)) {
			await route.abort();
			return;
		}
		requested.push(url);
		await route.fulfill({ status: 200, contentType: 'image/png', path: file });
	});
	return requested;
}

/** Fail every Terrarium tile request without producing a console resource error. */
export async function breakTerrarium(page: Page): Promise<void> {
	await page.route('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/**', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/octet-stream',
			body: Buffer.from('not-a-png'),
		}),
	);
}

/** Break the runtime mid-relief texture request with a decode failure. */
export async function breakMidRelief(page: Page): Promise<void> {
	await page.route('**/shaders/textures/indonesia-big-2026-mid-relief.png', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/octet-stream',
			body: Buffer.from('not-a-png'),
		}),
	);
}
