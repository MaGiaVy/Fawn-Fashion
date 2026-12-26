import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const WEB_ROOT = path.resolve(import.meta.dirname, '..');

test('OrderTrackingPanel adheres to DESIGN.md: no 1968 color leak in 2026, no box-shadow, no sepia, no SHIPPED, no corrupted ?', () => {
  const source = fs.readFileSync(
    path.join(WEB_ROOT, 'src/components/shipping/OrderTrackingPanel.tsx'),
    'utf8',
  );

  // Zero box-shadow and zero SaaS rounded corners
  assert.doesNotMatch(source, /box-shadow|\bshadow-|rounded-2xl|rounded-3xl/);

  // True fabric color 100% on transactional screens (never apply sepia/newsprint)
  assert.doesNotMatch(source, /\bnewsprint\b|\bmenu-print\b/);

  // Never use SHIPPED in ORDER_STATUS_VI
  const orderStatusMap =
    source.match(/const ORDER_STATUS_VI:[\s\S]*?\};/)?.[0] ?? '';
  assert.doesNotMatch(orderStatusMap, /\bSHIPPED\b/);

  // No replacement character or corrupted '?' in UI copy (outside URL query '?era=1968' and JS ternary/optional chaining)
  assert.equal(source.includes('\uFFFD'), false, 'Must not contain U+FFFD replacement char');
  const stringLiterals = [...source.matchAll(/'([^'\\]*(\\.[^'\\]*)*)'/g)].map(
    (m) => m[1],
  );
  for (const literal of stringLiterals) {
    if (literal.startsWith('/catalog?')) continue;
    assert.equal(
      literal.includes('?'),
      false,
      `Unexpected '?' in UI string literal: "${literal}"`,
    );
  }

  // No unconditional 1968 heritage color tokens (text-primary, border-primary, bg-primary, bg-foam, bg-cream, border-roast, text-roast)
  const heritageTokenRe =
    /\b(?:text-primary|border-primary|bg-primary|bg-foam|bg-cream|border-roast|text-roast)\b/;

  // 1) Static className="..." attributes must never contain 1968 heritage tokens
  const staticClassNames = [...source.matchAll(/className="([^"]*)"/g)].map(
    (m) => m[1],
  );
  for (const cls of staticClassNames) {
    assert.equal(
      heritageTokenRe.test(cls),
      false,
      `Static className leaks 1968 token into 2026 era: "${cls}"`,
    );
  }

  // 2) Every isClassic ? <1968> : <2026> branch must keep 1968 tokens out of the 2026 branch
  const classicTernaries = [
    ...source.matchAll(/isClassic\s*\?\s*'([^']*)'\s*:\s*'([^']*)'/g),
  ];
  assert.ok(
    classicTernaries.length >= 9,
    'Expected dual-era isClassic ternaries in OrderTrackingPanel',
  );
  for (const [, , modernBranch] of classicTernaries) {
    assert.equal(
      heritageTokenRe.test(modernBranch),
      false,
      `2026 branch leaks 1968 token: "${modernBranch}"`,
    );
  }
});
