import { expect, test } from '@playwright/test';

test('renders the landing page and links to the map', async ({ page }) => {
	await page.goto('/');

	await expect(page).toHaveTitle(/Explonusa/);
	await expect(
		page.getByRole('heading', { level: 1, name: /Explore the archipelago/ }),
	).toBeVisible();
	const link = page.getByRole('link', { name: 'Explore Indonesia' });
	await expect(link).toBeVisible();
	await expect(link).toHaveAttribute('href', '/explore');
	await expect(page.locator('.brand .word').first()).toHaveText('Explonusa');
});
