import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

const webRoot = resolve(import.meta.dirname, '..');
const srcRoot = resolve(webRoot, 'src');

function collectTsFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...collectTsFiles(full));
    else if (/\.(ts|tsx|css)$/.test(entry)) out.push(full);
  }
  return out;
}

test('Brand is Fawn across all apps/web/src files (zero leftover DoeCapy)', () => {
  const files = collectTsFiles(srcRoot);
  for (const file of files) {
    const content = readFileSync(file, 'utf8');
    assert.equal(
      /doecapy/i.test(content),
      false,
      `Found leftover DoeCapy reference in ${file}`,
    );
  }
});

test('1968 Báo In uses static sepia editorial hero and V7A logo, with zero 3D ring', () => {
  const classic = readFileSync(
    resolve(srcRoot, 'components/storefront/WorldClassic1968.tsx'),
    'utf8',
  );
  assert.ok(classic.includes('fawn_logo_v7a_heritage_1968.jpg'), 'Must use V7A logo');
  assert.ok(classic.includes('hero_1968_editorial.jpg'), 'Must use static sepia editorial hero');
  assert.ok(classic.includes('MẪU ĐẶC BIỆT'), 'Must include crimson stamp');
  assert.ok(classic.includes('np-dropcap'), 'Must include 2-col drop-cap article');
  assert.equal(classic.includes('md-ring-stage'), false, '1968 must NOT render 3D ring');
});

test('2026 Flagship uses V7B logo, 3D ring, and Lookbook Diptych with items-start + min-w-0', () => {
  const modern = readFileSync(
    resolve(srcRoot, 'components/storefront/WorldModern2026.tsx'),
    'utf8',
  );
  assert.ok(modern.includes('fawn_logo_v7b_modern_2026.jpg'), 'Must use V7B logo');
  assert.ok(modern.includes('md-ring-stage'), 'Must include 3D lookbook ring');
  assert.ok(modern.includes('items-start'), 'Lookbook Diptych must enforce align-items: start');
  assert.ok(modern.includes('min-w-0'), 'Lookbook Diptych grid children must have min-width: 0');
  assert.ok(modern.includes('ĐÃ THÊM ✓'), '2026 add button must show ĐÃ THÊM ✓ feedback');
});

test('Cart Drawer is 100% opaque, displays true fabric color, and tracks 3.000.000₫ freeship', () => {
  const drawer = readFileSync(
    resolve(srcRoot, 'components/storefront/CartDrawer.tsx'),
    'utf8',
  );
  const data = readFileSync(resolve(srcRoot, 'lib/storefront-data.ts'), 'utf8');
  assert.ok(drawer.includes('bg-bg') && drawer.includes('bg-foam'), 'Must use solid opaque bg');
  assert.equal(/className="[^"]*(newsprint|menu-print|sepia)/.test(drawer), false, 'Cart drawer must not apply sepia/newsprint classes');
  assert.ok(data.includes('FREESHIP_THRESHOLD = 3_000_000'), 'Freeship threshold must be 3.000.000₫');
});

test('Motion transitions & concurrent flights match Issue #2 timings and motion/react', () => {
  const transition = readFileSync(
    resolve(srcRoot, 'components/storefront/EraTransitionOverlay.tsx'),
    'utf8',
  );
  const flight = readFileSync(
    resolve(srcRoot, 'components/storefront/CartFlightLayer.tsx'),
    'utf8',
  );
  const provider = readFileSync(
    resolve(srcRoot, 'components/storefront/StorefrontProvider.tsx'),
    'utf8',
  );
  assert.ok(transition.includes("from 'motion/react'"), 'EraTransitionOverlay must use motion/react');
  assert.ok(transition.includes('ẤN BẢN 1968'), '2026 -> 1968 must stamp ẤN BẢN 1968');
  assert.ok(
    transition.includes('AF-S · 50MM · F/1.8 · ISO 100 · FAWN 2026'),
    '1968 -> 2026 must display camera viewfinder metadata',
  );
  assert.ok(flight.includes("from 'motion/react'"), 'CartFlightLayer must use motion/react');
  assert.ok(provider.includes('1350') && provider.includes('1100'), 'Must use 1350ms (1968) and 1100ms (2026) flight durations');
  assert.ok(provider.includes('prefers-reduced-motion'), 'Must respect prefers-reduced-motion');
});

test('Landing Page (node_14297005726619174207) at /story links into both eras and store', () => {
  const landing = readFileSync(
    resolve(srcRoot, 'components/landing/ScrollWorldLanding.tsx'),
    'utf8',
  );
  assert.ok(landing.includes('Fawn Atelier'), 'Scene I masthead required');
  assert.ok(landing.includes('Bỏ qua → Vào cửa hàng'), 'Skip to store CTA required');
  assert.ok(landing.includes('/?era=1968'), 'Must link to 1968 era storefront');
  assert.ok(landing.includes('/?era=2026'), 'Must link to 2026 era storefront');
  assert.ok(landing.includes('fawn_logo_v7a_heritage_1968.jpg'), 'Must include V7A logo');
  assert.ok(landing.includes('fawn_logo_v7b_modern_2026.jpg'), 'Must include V7B logo');
});
