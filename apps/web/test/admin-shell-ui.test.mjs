import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const webRoot = resolve(import.meta.dirname, '..');

const ADMIN_FILES = [
  'src/lib/admin-api.ts',
  'src/components/admin/admin-nav.ts',
  'src/components/admin/AdminShell.tsx',
  'src/app/admin/layout.tsx',
  'src/app/admin/page.tsx',
  'src/app/admin/users/page.tsx',
  'src/app/admin/customers/page.tsx',
  'src/app/admin/audit-logs/page.tsx',
  'src/app/admin/products/page.tsx',
  'src/app/admin/categories/page.tsx',
  'src/app/admin/variants/page.tsx',
  'src/app/admin/catalog-meta/page.tsx',
  'src/app/admin/[section]/page.tsx',
];

test('Admin Shell & all /admin/* screens strictly enforce 2026 Flagship only (no 1968 toggle, no box-shadow, no red 1968 accent, no sepia, no SUSPENDED, no mojibake)', () => {
  for (const rel of ADMIN_FILES) {
    const src = readFileSync(resolve(webRoot, rel), 'utf8');

    assert.equal(
      src.includes('EraSwitcherDock') || src.includes('WorldClassic1968') || src.includes('1968'),
      false,
      `${rel} must NOT include any 1968 era toggle or 1968 reference`,
    );

    assert.equal(
      /\bshadow-(sm|md|lg|xl|2xl)\b|box-shadow/i.test(src),
      false,
      `${rel} must NOT use box-shadow (DESIGN.md)`,
    );

    assert.equal(
      /#b3261e|\bbg-primary\b|\btext-primary\b/i.test(src),
      false,
      `${rel} must NOT use 1968 crimson #b3261e / primary accent`,
    );

    assert.equal(
      /\bsepia\b/i.test(src),
      false,
      `${rel} must keep 100% real fabric colors (no sepia)`,
    );

    assert.equal(
      src.includes('SUSPENDED'),
      false,
      `${rel} must NEVER reference SUSPENDED user status (ACTIVE/LOCKED only)`,
    );

    assert.equal(
      src.includes('\uFFFD'),
      false,
      `${rel} must not contain replacement character mojibake`,
    );
  }
});

test('AdminShell implements 1440px grid, Fawn V7B 2026 logo, ⌘K Command Palette, and 13 RBAC-filtered modules', () => {
  const shellSrc = readFileSync(
    resolve(webRoot, 'src/components/admin/AdminShell.tsx'),
    'utf8',
  );
  const navSrc = readFileSync(
    resolve(webRoot, 'src/components/admin/admin-nav.ts'),
    'utf8',
  );

  assert.ok(shellSrc.includes('max-w-[1440px]'), 'AdminShell must cap layout at 1440px');
  assert.ok(
    shellSrc.includes('/images/fawn_logo_v7b_modern_2026.jpg'),
    'AdminShell must use Fawn V7B 2026 logo',
  );
  assert.ok(shellSrc.includes('⌘K'), 'AdminShell must provide ⌘K Command Palette trigger');
  assert.ok(
    shellSrc.includes("(e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k'"),
    'AdminShell must bind Cmd/Ctrl+K keyboard shortcut',
  );

  const moduleMatches = navSrc.match(/href:\s*'\/admin/g) ?? [];
  assert.equal(moduleMatches.length, 13, 'ADMIN_NAV_ITEMS must define all 13 modules');
});

test('Admin sidebar 13 modules filter accurately across all 6 RBAC roles', () => {
  const navSrc = readFileSync(
    resolve(webRoot, 'src/components/admin/admin-nav.ts'),
    'utf8',
  );
  const rbacSrc = readFileSync(
    resolve(webRoot, '../api/src/auth/rbac.constants.ts'),
    'utf8',
  );

  // Extract ADMIN_NAV_ITEMS entries (id + requiredAnyPermissions) from admin-nav.ts (Node 20 compatible)
  const navEntries = [];
  const entryRegex =
    /id:\s*'([^']+)'[\s\S]*?requiredAnyPermissions:\s*\[([^\]]*)\]/g;
  for (const match of navSrc.matchAll(entryRegex)) {
    const reqPerms = Array.from(match[2].matchAll(/'([^']+)'/g)).map((m) => m[1]);
    navEntries.push({ id: match[1], requiredAnyPermissions: reqPerms });
  }
  assert.equal(navEntries.length, 13, 'Must parse all 13 modules from admin-nav.ts');

  // Verify staff role list in admin-nav.ts excludes CUSTOMER
  const staffRolesMatch = navSrc.match(/ADMIN_STAFF_ROLES\s*=\s*\[([^\]]+)\]/);
  assert.ok(staffRolesMatch, 'ADMIN_STAFF_ROLES must be declared');
  const staffRoles = Array.from(staffRolesMatch[1].matchAll(/'([^']+)'/g)).map((m) => m[1]);
  assert.equal(staffRoles.includes('CUSTOMER'), false);
  assert.deepEqual(
    staffRoles.sort(),
    ['ADMIN', 'CS_STAFF', 'ORDER_STAFF', 'SUPER_ADMIN', 'WAREHOUSE_MANAGER'],
  );

  // Build role -> permission set map from backend ROLE_PERMISSION_MATRIX
  const permMap = new Map(
    Array.from(rbacSrc.matchAll(/([A-Z0-9_]+):\s*'([^']+)'/g)).map((m) => [m[1], m[2]]),
  );
  const extractRolePerms = (roleName) => {
    const start = rbacSrc.indexOf(`[ROLE_CODES.${roleName}]:`);
    assert.ok(start !== -1, `ROLE_PERMISSION_MATRIX must define ${roleName}`);
    const slice = rbacSrc.slice(start, rbacSrc.indexOf('],', start) + 1);
    return Array.from(slice.matchAll(/PERMISSIONS\.([A-Z0-9_]+)/g))
      .map((m) => permMap.get(m[1]))
      .filter(Boolean);
  };

  // Mirror hasAnyPermission() from admin-nav.ts
  const hasAny = (roles, perms, required) => {
    if (roles.includes('SUPER_ADMIN')) return true;
    if (required.length === 0) return true;
    return required.some((p) => perms.includes(p));
  };

  const visibleFor = (role) => {
    const perms = role === 'SUPER_ADMIN' ? [] : extractRolePerms(role);
    return navEntries
      .filter((item) => hasAny([role], perms, item.requiredAnyPermissions))
      .map((item) => item.id);
  };

  // 1. SUPER_ADMIN sees all 13 modules
  assert.equal(visibleFor('SUPER_ADMIN').length, 13);

  // 2. ADMIN sees all 13 modules
  const adminVisible = visibleFor('ADMIN');
  assert.equal(adminVisible.length, 13);
  assert.ok(adminVisible.includes('users'));
  assert.ok(adminVisible.includes('audit-logs'));
  assert.ok(adminVisible.includes('products'));

  // 3. WAREHOUSE_MANAGER sees inventory/catalog/orders/returns/overview (8), NOT users/audit-logs/customers/coupons/reviews
  const whVisible = visibleFor('WAREHOUSE_MANAGER');
  assert.equal(whVisible.length, 8);
  assert.ok(whVisible.includes('inventory'));
  assert.ok(whVisible.includes('products'));
  assert.equal(whVisible.includes('users'), false);
  assert.equal(whVisible.includes('audit-logs'), false);
  assert.equal(whVisible.includes('customers'), false);
  assert.equal(whVisible.includes('coupons'), false);
  assert.equal(whVisible.includes('reviews'), false);

  // 4. ORDER_STAFF sees orders/customers/coupons/inventory/overview (10), NOT users/audit-logs/reviews
  const ordVisible = visibleFor('ORDER_STAFF');
  assert.equal(ordVisible.length, 10);
  assert.ok(ordVisible.includes('orders'));
  assert.ok(ordVisible.includes('customers'));
  assert.ok(ordVisible.includes('coupons'));
  assert.equal(ordVisible.includes('users'), false);
  assert.equal(ordVisible.includes('audit-logs'), false);
  assert.equal(ordVisible.includes('reviews'), false);

  // 5. CS_STAFF sees customers/returns/reviews (11), NOT users/audit-logs
  const csVisible = visibleFor('CS_STAFF');
  assert.equal(csVisible.length, 11);
  assert.ok(csVisible.includes('customers'));
  assert.ok(csVisible.includes('returns'));
  assert.ok(csVisible.includes('reviews'));
  assert.equal(csVisible.includes('users'), false);
  assert.equal(csVisible.includes('audit-logs'), false);

  // 6. CUSTOMER sees 0 admin modules
  assert.equal(visibleFor('CUSTOMER').length, 0);
});
