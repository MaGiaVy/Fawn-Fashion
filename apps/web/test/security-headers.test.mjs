import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const nextConfigSource = readFileSync(
  resolve(process.cwd(), 'next.config.ts'),
  'utf8',
);

test('next.config.ts configures CSP Report-Only and core security headers (#21)', () => {
  assert.match(nextConfigSource, /Content-Security-Policy-Report-Only/);
  assert.match(nextConfigSource, /X-Content-Type-Options/);
  assert.match(nextConfigSource, /nosniff/);
  assert.match(nextConfigSource, /X-Frame-Options/);
  assert.match(nextConfigSource, /DENY/);
  assert.match(nextConfigSource, /Referrer-Policy/);
  assert.match(nextConfigSource, /res\.cloudinary\.com/);
  assert.match(nextConfigSource, /frame-ancestors 'none'/);
});

test('next.config.ts rewrites /api/:path* to backend API_URL for same-origin HttpOnly cookies', () => {
  assert.match(nextConfigSource, /source:\s*['"]\/api\/:path\*['"]/);
  assert.match(nextConfigSource, /destination:\s*`\$\{apiUrl\}\/api\/:path\*`/);
});
