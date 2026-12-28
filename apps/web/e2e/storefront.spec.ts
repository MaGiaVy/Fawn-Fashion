import { expect, test } from '@playwright/test';

test('storefront loads and switches between 2026 and 1968 eras', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(/Fawn/);

  const modernBtn = page.getByRole('button', { name: '2026 · Flagship' });
  const classicBtn = page.getByRole('button', { name: '1968 · Báo In' });

  await expect(modernBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(classicBtn).toHaveAttribute('aria-pressed', 'false');

  await classicBtn.click();

  await expect(classicBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(modernBtn).toHaveAttribute('aria-pressed', 'false');
});
