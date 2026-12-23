import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const webRoot = resolve(import.meta.dirname, '..');

test('Fawn V7A/V7B logos and 12 curated images exist in apps/web/public/images', () => {
  const required = [
    'fawn_logo_v7a_heritage_1968.jpg',
    'fawn_logo_v7b_modern_2026.jpg',
    'hero_1968_editorial.jpg',
    'hero_luxury_backdrop.jpg',
    'blazer_front.jpg',
    'blazer_buttons.jpg',
    'blazer_fabric.jpg',
    'blazer_flatlay.jpg',
    'look_blazer_sand.jpg',
    'look_ivory_vest.jpg',
    'look_skirt_pattern.jpg',
    'look_trench_heritage.jpg',
  ];

  for (const filename of required) {
    assert.equal(
      existsSync(resolve(webRoot, 'public/images', filename)),
      true,
      `Missing asset: public/images/${filename}`,
    );
  }
});

test('Tailwind config enforces Fawn 1968/2026 tokens, 0px/2px radius, and zero box-shadow', () => {
  const configSource = readFileSync(resolve(webRoot, 'tailwind.config.ts'), 'utf8');
  for (const token of ['#efe7d4', '#f7f1e3', '#1b1712', '#b3261e', '#f6f5f2', '#0e0e0e']) {
    assert.ok(configSource.includes(token), `Missing color token ${token}`);
  }
  assert.ok(configSource.includes("none: 'none'"), 'boxShadow must be disabled');
  assert.ok(configSource.includes("xs: '2px'"), '2px radius token required');
  assert.ok(configSource.includes("DEFAULT: '0px'"), '0px default radius required');
});

test('RootLayout loads all 6 Vietnamese Google Fonts', () => {
  const layoutSource = readFileSync(resolve(webRoot, 'src/app/layout.tsx'), 'utf8');
  for (const font of [
    'Playfair_Display',
    'Lora',
    'Oswald',
    'IBM_Plex_Mono',
    'Space_Grotesk',
    'Plus_Jakarta_Sans',
  ]) {
    assert.ok(layoutSource.includes(font), `Missing Google Font import: ${font}`);
  }
  assert.ok(layoutSource.includes("'vietnamese'"), 'Vietnamese subset required');
});
