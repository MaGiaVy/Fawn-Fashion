export interface AdminNavItem {
  id: string;
  label: string;
  href: string;
  section: 'core' | 'catalog' | 'governance' | 'operations';
  requiredAnyPermissions: string[];
  keywords: string[];
  phase?: '11A' | '11B';
}

export const ADMIN_STAFF_ROLES = [
  'SUPER_ADMIN',
  'ADMIN',
  'WAREHOUSE_MANAGER',
  'ORDER_STAFF',
  'CS_STAFF',
] as const;

export const ADMIN_NAV_ITEMS: AdminNavItem[] = [
  {
    id: 'overview',
    label: 'Tổng quan',
    href: '/admin',
    section: 'core',
    requiredAnyPermissions: [
      'dashboard.sales.read',
      'dashboard.orders.read',
      'dashboard.inventory.read',
    ],
    keywords: ['dashboard', 'tong quan', 'kpi', 'home'],
    phase: '11A',
  },
  {
    id: 'products',
    label: 'Sản phẩm',
    href: '/admin/products',
    section: 'catalog',
    requiredAnyPermissions: ['catalog.read'],
    keywords: ['products', 'san pham', 'catalog', 'cloudinary', 'gia'],
    phase: '11A',
  },
  {
    id: 'categories',
    label: 'Danh mục',
    href: '/admin/categories',
    section: 'catalog',
    requiredAnyPermissions: ['catalog.read'],
    keywords: ['categories', 'danh muc', 'cay', 'tree'],
    phase: '11A',
  },
  {
    id: 'variants',
    label: 'Biến thể & SKU',
    href: '/admin/variants',
    section: 'catalog',
    requiredAnyPermissions: ['catalog.read'],
    keywords: ['variants', 'sku', 'bien the', 'mau', 'size'],
    phase: '11A',
  },
  {
    id: 'catalog-meta',
    label: 'Thuộc tính, Thương hiệu & Size',
    href: '/admin/catalog-meta',
    section: 'catalog',
    requiredAnyPermissions: ['catalog.read'],
    keywords: ['attributes', 'brands', 'size guides', 'thuoc tinh', 'thuong hieu', 'bang size'],
    phase: '11A',
  },
  {
    id: 'users',
    label: 'Nhân sự & RBAC',
    href: '/admin/users',
    section: 'governance',
    requiredAnyPermissions: ['users.staff.read', 'rbac.read'],
    keywords: ['staff', 'nhan su', 'rbac', 'roles', 'permissions', 'phan quyen'],
    phase: '11A',
  },
  {
    id: 'customers',
    label: 'Khách hàng',
    href: '/admin/customers',
    section: 'governance',
    requiredAnyPermissions: ['users.customer.read'],
    keywords: ['customers', 'khach hang', 'khoa tai khoan'],
    phase: '11A',
  },
  {
    id: 'audit-logs',
    label: 'Nhật ký Audit',
    href: '/admin/audit-logs',
    section: 'governance',
    requiredAnyPermissions: ['audit_logs.read'],
    keywords: ['audit', 'nhat ky', 'logs', 'before', 'after', 'json'],
    phase: '11A',
  },
  {
    id: 'inventory',
    label: 'Kho hàng',
    href: '/admin/inventory',
    section: 'operations',
    requiredAnyPermissions: ['inventory.read'],
    keywords: ['inventory', 'kho', 'ton kho', 'nhap kho'],
    phase: '11B',
  },
  {
    id: 'orders',
    label: 'Đơn hàng & Vận chuyển',
    href: '/admin/orders',
    section: 'operations',
    requiredAnyPermissions: ['orders.read', 'shipments.read'],
    keywords: ['orders', 'don hang', 'ghn', 'van don'],
    phase: '11B',
  },
  {
    id: 'returns',
    label: 'Trả hàng & Hoàn tiền',
    href: '/admin/returns',
    section: 'operations',
    requiredAnyPermissions: ['returns.read', 'payments.read'],
    keywords: ['returns', 'tra hang', 'hoan tien', 'refund'],
    phase: '11B',
  },
  {
    id: 'coupons',
    label: 'Khuyến mãi (Coupon)',
    href: '/admin/coupons',
    section: 'operations',
    requiredAnyPermissions: ['coupons.read'],
    keywords: ['coupons', 'khuyen mai', 'ma giam gia'],
    phase: '11B',
  },
  {
    id: 'reviews',
    label: 'Đánh giá & Thông báo',
    href: '/admin/reviews',
    section: 'operations',
    requiredAnyPermissions: ['reviews.read', 'notifications.logs.read', 'cms.manage'],
    keywords: ['reviews', 'danh gia', 'notifications', 'thong bao', 'dlq', 'cms'],
    phase: '11B',
  },
];

export const ADMIN_SECTION_LABELS: Record<AdminNavItem['section'], string> = {
  core: 'Điều hành',
  catalog: 'Danh mục & Sản phẩm',
  governance: 'Nhân sự, Khách hàng & Audit',
  operations: 'Vận hành',
};

export function hasAnyPermission(
  roles: string[],
  permissions: string[],
  required: string[],
): boolean {
  if (roles.includes('SUPER_ADMIN')) return true;
  if (required.length === 0) return true;
  return required.some((perm) => permissions.includes(perm));
}

export function hasPermission(
  roles: string[],
  permissions: string[],
  perm: string,
): boolean {
  return roles.includes('SUPER_ADMIN') || permissions.includes(perm);
}

export function isStaffAccount(roles: string[]): boolean {
  return roles.some((r) =>
    (ADMIN_STAFF_ROLES as readonly string[]).includes(r),
  );
}
