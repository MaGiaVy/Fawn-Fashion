import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');

test('Account & Profile page matches Stitch node_2585474440761418531 (Fawn brand, 5 tabs, GHN 2-level/3-level, avatar upload, sessions)', () => {
  const page = fs.readFileSync(path.join(root, 'src/app/account/page.tsx'), 'utf8');
  const client = fs.readFileSync(
    path.join(root, 'src/components/account/AccountPageClient.tsx'),
    'utf8',
  );

  assert.match(page, /AccountPageClient/);
  assert.equal(/DoeCapy/i.test(client), false, 'Must use brand Fawn, never DoeCapy');
  assert.match(client, /STUDIO MEMBER CARD/);
  assert.match(client, /Hồ sơ cá nhân/);
  assert.match(client, /Sổ địa chỉ \(GHN\)/);
  assert.match(client, /Yêu thích/);
  assert.match(client, /Bảo mật & Phiên/);
  assert.match(client, /Thông báo/);
  assert.match(client, /NEW_2_LEVEL/);
  assert.match(client, /LEGACY_3_LEVEL/);
  assert.match(client, /uploadAvatarFile/);
  assert.match(client, /changePasswordRequest/);
  assert.match(client, /revokeSessionRequest/);
  assert.match(client, /fawn_logo_v7a_heritage_1968\.jpg/);
  assert.match(client, /fawn_logo_v7b_modern_2026\.jpg/);
  assert.equal(/shadow-/.test(client), false, 'DESIGN.md forbids box-shadow');

  // Wishlist tab must read nested item.product.* matching WishlistService.list()
  const authApi = fs.readFileSync(path.join(root, 'src/lib/auth-api.ts'), 'utf8');
  assert.match(authApi, /export interface WishlistItemData[\s\S]*product:\s*\{/);
  assert.match(client, /item\.product\.slug/);
  assert.match(client, /item\.product\.name/);
  assert.match(client, /item\.product\.min_price/);
  assert.match(client, /item\.product\.primary_image_url/);
});
