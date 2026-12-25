import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');

test('Next.js config proxies /api/:path* for same-origin HttpOnly refresh cookies', () => {
  const nextConfig = fs.readFileSync(path.join(root, 'next.config.ts'), 'utf8');
  assert.match(nextConfig, /source:\s*['"]\/api\/:path\*['"]/);
  assert.match(nextConfig, /destination:\s*`\$\{apiUrl\}\/api\/:path\*`/);
});

test('auth-api.ts keeps access token in memory only (no localStorage/sessionStorage) and sends CSRF header', () => {
  const authApi = fs.readFileSync(path.join(root, 'src/lib/auth-api.ts'), 'utf8');
  assert.equal(/(localStorage|sessionStorage)\s*\./.test(authApi), false, 'Must never persist tokens in web storage');
  assert.match(authApi, /credentials:\s*['"]include['"]/);
  assert.match(authApi, /'X-Requested-With':\s*'XMLHttpRequest'/);
  assert.match(authApi, /sanitizeReturnUrl/);
});

test('DualEraAuthPage matches Stitch node_10877815161159965386 (Fawn brand, Time Loupe, 3 tabs, Vietnamese validation)', () => {
  const authUi = fs.readFileSync(
    path.join(root, 'src/components/auth/DualEraAuthPage.tsx'),
    'utf8',
  );
  assert.match(authUi, /FAWN/);
  assert.match(authUi, /fawn_logo_v7a_heritage_1968\.jpg/);
  assert.match(authUi, /fawn_logo_v7b_modern_2026\.jpg/);
  assert.match(authUi, /Rê hoặc kéo để soi 1968 ↔ 2026/);
  assert.match(authUi, /68 \| 26/);
  assert.match(authUi, /clipPath/);
  assert.match(authUi, /1968 · Báo In/);
  assert.match(authUi, /2026 · Flagship/);
  assert.match(authUi, /Đăng nhập/);
  assert.match(authUi, /Đăng ký/);
  assert.match(authUi, /tối thiểu 10 ký tự/);
  assert.equal(/DoeCapy/i.test(authUi), false, 'Must use brand Fawn, never DoeCapy');
});

test('/login, /register, /verify-email and /reset-password Next.js App Router pages exist', () => {
  const loginPage = fs.readFileSync(path.join(root, 'src/app/login/page.tsx'), 'utf8');
  const registerPage = fs.readFileSync(path.join(root, 'src/app/register/page.tsx'), 'utf8');
  const verifyPage = fs.readFileSync(path.join(root, 'src/app/verify-email/page.tsx'), 'utf8');
  const resetPage = fs.readFileSync(path.join(root, 'src/app/reset-password/page.tsx'), 'utf8');
  const authUi = fs.readFileSync(
    path.join(root, 'src/components/auth/DualEraAuthPage.tsx'),
    'utf8',
  );
  assert.match(loginPage, /DualEraAuthPage/);
  assert.match(registerPage, /initialTab="register"/);
  assert.match(verifyPage, /VerifyEmailClient/);
  assert.match(resetPage, /ResetPasswordClient/);
  assert.match(authUi, /forgotPasswordRequest/);
  assert.match(authUi, /resendVerificationRequest/);
  assert.equal(/tích hợp email Brevo ở giai đoạn #03B/i.test(authUi), false, 'Forgot tab must call real API');
});
