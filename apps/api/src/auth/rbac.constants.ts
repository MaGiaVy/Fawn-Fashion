export const ROLE_CODES = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  ADMIN: 'ADMIN',
  WAREHOUSE_MANAGER: 'WAREHOUSE_MANAGER',
  ORDER_STAFF: 'ORDER_STAFF',
  CS_STAFF: 'CS_STAFF',
  CUSTOMER: 'CUSTOMER',
} as const;

export type RoleCode = (typeof ROLE_CODES)[keyof typeof ROLE_CODES];

export const PERMISSIONS = {
  CUSTOMER_SELF_READ: 'customer.self.read',
  CUSTOMER_SELF_WRITE: 'customer.self.write',
  UPLOADS_SIGN: 'uploads.sign',
  CATALOG_READ: 'catalog.read',
  CATALOG_MANAGE: 'catalog.manage',
  CATALOG_HARD_DELETE: 'catalog.hard_delete',
  INVENTORY_READ: 'inventory.read',
  INVENTORY_MANAGE: 'inventory.manage',
  INVENTORY_RESTOCK: 'inventory.restock',
  INVENTORY_EXPORT: 'inventory.export',
  WAREHOUSE_MANAGE: 'warehouse.manage',
  COUPONS_READ: 'coupons.read',
  COUPONS_MANAGE: 'coupons.manage',
  PAYMENTS_READ: 'payments.read',
  PAYMENTS_REFUND: 'payments.refund',
  PAYMENTS_RECONCILE: 'payments.reconcile',
  PAYMENTS_EXPORT: 'payments.export',
  SHIPPING_CONFIG: 'shipping.config',
  SHIPMENTS_READ: 'shipments.read',
  SHIPMENTS_MANAGE: 'shipments.manage',
  SYSTEM_JOBS_MANAGE: 'system.jobs.manage',
  SYSTEM_WEBHOOKS_SIMULATE: 'system.webhooks.simulate',
  USERS_CUSTOMER_READ: 'users.customer.read',
  USERS_CUSTOMER_LOCK: 'users.customer.lock',
  USERS_STAFF_READ: 'users.staff.read',
  USERS_STAFF_MANAGE: 'users.staff.manage',
  USERS_ADMIN_MANAGE: 'users.admin.manage',
  RBAC_READ: 'rbac.read',
  RBAC_MANAGE: 'rbac.manage',
  CMS_MANAGE: 'cms.manage',
  DASHBOARD_SALES_READ: 'dashboard.sales.read',
  DASHBOARD_ORDERS_READ: 'dashboard.orders.read',
  DASHBOARD_INVENTORY_READ: 'dashboard.inventory.read',
  AUDIT_LOGS_READ: 'audit_logs.read',
  AUDIT_LOGS_EXPORT: 'audit_logs.export',
} as const;

export type PermissionKey = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ALL_PERMISSION_KEYS: PermissionKey[] = Object.values(PERMISSIONS);

export const SYSTEM_ROLES: Array<{
  id: string;
  code: RoleCode;
  name: string;
  description: string;
}> = [
  {
    id: '01950000-0000-7000-7000-000000000001',
    code: ROLE_CODES.SUPER_ADMIN,
    name: 'Siêu quản trị viên',
    description: 'Toàn quyền hệ thống, quản lý Admin, RBAC và xóa cứng dữ liệu chưa phát sinh giao dịch.',
  },
  {
    id: '01950000-0000-7000-7000-000000000002',
    code: ROLE_CODES.ADMIN,
    name: 'Quản trị viên',
    description: 'Quản lý danh mục, sản phẩm, đơn hàng, nhân viên cấp dưới, khách hàng và CMS.',
  },
  {
    id: '01950000-0000-7000-7000-000000000003',
    code: ROLE_CODES.WAREHOUSE_MANAGER,
    name: 'Quản lý kho',
    description: 'Xem danh mục sản phẩm, quản lý tồn kho và cảnh báo hàng sắp hết.',
  },
  {
    id: '01950000-0000-7000-7000-000000000004',
    code: ROLE_CODES.ORDER_STAFF,
    name: 'Nhân viên đơn hàng',
    description: 'Xem danh mục, xử lý vận hành đơn hàng và tra cứu khách hàng cơ bản.',
  },
  {
    id: '01950000-0000-7000-7000-000000000005',
    code: ROLE_CODES.CS_STAFF,
    name: 'Chăm sóc khách hàng',
    description: 'Tra cứu sản phẩm, thông tin khách hàng và hỗ trợ xử lý đơn hàng.',
  },
  {
    id: '01950000-0000-7000-7000-000000000006',
    code: ROLE_CODES.CUSTOMER,
    name: 'Khách hàng',
    description: 'Mua sắm, quản lý hồ sơ cá nhân, sổ địa chỉ, wishlist và lịch sử đơn hàng.',
  },
];

export const PERMISSION_DEFINITIONS: Array<{
  id: string;
  key: PermissionKey;
  module: string;
  description: string;
}> = [
  { id: '01950000-0000-7000-7100-000000000001', key: PERMISSIONS.CUSTOMER_SELF_READ, module: 'customer', description: 'Xem hồ sơ, địa chỉ, wishlist và đơn hàng cá nhân' },
  { id: '01950000-0000-7000-7100-000000000002', key: PERMISSIONS.CUSTOMER_SELF_WRITE, module: 'customer', description: 'Cập nhật hồ sơ, địa chỉ và wishlist cá nhân' },
  { id: '01950000-0000-7000-7100-000000000003', key: PERMISSIONS.UPLOADS_SIGN, module: 'storage', description: 'Ký upload ảnh cá nhân (avatar/review)' },
  { id: '01950000-0000-7000-7100-000000000004', key: PERMISSIONS.CATALOG_READ, module: 'catalog', description: 'Xem danh mục, sản phẩm, thuộc tính trong Admin' },
  { id: '01950000-0000-7000-7100-000000000005', key: PERMISSIONS.CATALOG_MANAGE, module: 'catalog', description: 'Tạo/sửa danh mục, sản phẩm, biến thể, ảnh và thuộc tính' },
  { id: '01950000-0000-7000-7100-000000000006', key: PERMISSIONS.CATALOG_HARD_DELETE, module: 'catalog', description: 'Xóa cứng sản phẩm chưa có lịch sử giao dịch' },
  { id: '01950000-0000-7000-7100-000000000007', key: PERMISSIONS.USERS_CUSTOMER_READ, module: 'users', description: 'Xem danh sách và chi tiết khách hàng' },
  { id: '01950000-0000-7000-7100-000000000008', key: PERMISSIONS.USERS_CUSTOMER_LOCK, module: 'users', description: 'Khóa và mở khóa tài khoản khách hàng' },
  { id: '01950000-0000-7000-7100-000000000009', key: PERMISSIONS.USERS_STAFF_READ, module: 'users', description: 'Xem danh sách nhân viên' },
  { id: '01950000-0000-7000-7100-000000000010', key: PERMISSIONS.USERS_STAFF_MANAGE, module: 'users', description: 'Tạo/sửa/khóa nhân viên cấp dưới' },
  { id: '01950000-0000-7000-7100-000000000011', key: PERMISSIONS.USERS_ADMIN_MANAGE, module: 'users', description: 'Tạo/sửa/khóa tài khoản Admin' },
  { id: '01950000-0000-7000-7100-000000000012', key: PERMISSIONS.RBAC_READ, module: 'rbac', description: 'Xem danh sách vai trò và phân quyền' },
  { id: '01950000-0000-7000-7100-000000000013', key: PERMISSIONS.RBAC_MANAGE, module: 'rbac', description: 'Chỉnh sửa vai trò và gán quyền' },
  { id: '01950000-0000-7000-7100-000000000014', key: PERMISSIONS.CMS_MANAGE, module: 'cms', description: 'Quản lý banner và trang nội dung tĩnh' },
  { id: '01950000-0000-7000-7100-000000000015', key: PERMISSIONS.DASHBOARD_SALES_READ, module: 'dashboard', description: 'Xem thống kê doanh thu và bán chạy' },
  { id: '01950000-0000-7000-7100-000000000016', key: PERMISSIONS.DASHBOARD_ORDERS_READ, module: 'dashboard', description: 'Xem thống kê vận hành đơn hàng' },
  { id: '01950000-0000-7000-7100-000000000017', key: PERMISSIONS.DASHBOARD_INVENTORY_READ, module: 'dashboard', description: 'Xem thống kê tồn kho và cảnh báo thấp' },
  { id: '01950000-0000-7000-7100-000000000018', key: PERMISSIONS.AUDIT_LOGS_READ, module: 'audit', description: 'Xem nhật ký thao tác nhân viên' },
  { id: '01950000-0000-7000-7100-000000000019', key: PERMISSIONS.AUDIT_LOGS_EXPORT, module: 'audit', description: 'Xuất CSV nhật ký thao tác' },
  { id: '01950000-0000-7000-7100-000000000020', key: PERMISSIONS.INVENTORY_READ, module: 'inventory', description: 'Xem tồn kho, cảnh báo sắp hết và sổ cái kho' },
  { id: '01950000-0000-7000-7100-000000000021', key: PERMISSIONS.INVENTORY_MANAGE, module: 'inventory', description: 'Nhập kho, điều chỉnh tồn kho và cấu hình ngưỡng cảnh báo' },
  { id: '01950000-0000-7000-7100-000000000022', key: PERMISSIONS.INVENTORY_RESTOCK, module: 'inventory', description: 'Xác nhận hoàn kho hàng trả về đạt chuẩn' },
  { id: '01950000-0000-7000-7100-000000000023', key: PERMISSIONS.INVENTORY_EXPORT, module: 'inventory', description: 'Xuất CSV sổ cái biến động kho' },
  { id: '01950000-0000-7000-7100-000000000024', key: PERMISSIONS.WAREHOUSE_MANAGE, module: 'inventory', description: 'Tạo và cấu hình kho hàng' },
  { id: '01950000-0000-7000-7100-000000000025', key: PERMISSIONS.SYSTEM_JOBS_MANAGE, module: 'system', description: 'Kích hoạt thủ công tác vụ nền đến hạn' },
  { id: '01950000-0000-7000-7100-000000000026', key: PERMISSIONS.SHIPPING_CONFIG, module: 'shipping', description: 'Đồng bộ và cấu hình địa giới hành chính GHN' },
  { id: '01950000-0000-7000-7100-000000000027', key: PERMISSIONS.COUPONS_READ, module: 'coupons', description: 'Xem danh sách coupon và lịch sử sử dụng' },
  { id: '01950000-0000-7000-7100-000000000028', key: PERMISSIONS.COUPONS_MANAGE, module: 'coupons', description: 'Tạo, sửa, tạm ngưng và kết thúc coupon' },
  { id: '01950000-0000-7000-7100-000000000029', key: PERMISSIONS.PAYMENTS_READ, module: 'payments', description: 'Xem danh sách giao dịch thanh toán và nhật ký webhook' },
  { id: '01950000-0000-7000-7100-000000000030', key: PERMISSIONS.PAYMENTS_REFUND, module: 'payments', description: 'Khởi tạo và xử lý hoàn tiền cho đơn hàng' },
  { id: '01950000-0000-7000-7100-000000000031', key: PERMISSIONS.PAYMENTS_RECONCILE, module: 'payments', description: 'Đối soát giao dịch ZaloPay và xác nhận thu COD' },
  { id: '01950000-0000-7000-7100-000000000032', key: PERMISSIONS.PAYMENTS_EXPORT, module: 'payments', description: 'Xuất báo cáo đối soát thanh toán CSV' },
  { id: '01950000-0000-7000-7100-000000000033', key: PERMISSIONS.SYSTEM_WEBHOOKS_SIMULATE, module: 'system', description: 'Mô phỏng webhook ở môi trường demo/staging' },
  { id: '01950000-0000-7000-7100-000000000034', key: PERMISSIONS.SHIPMENTS_READ, module: 'shipping', description: 'Xem vận đơn và in tem giao hàng' },
  { id: '01950000-0000-7000-7100-000000000035', key: PERMISSIONS.SHIPMENTS_MANAGE, module: 'shipping', description: 'Tạo, hủy và đồng bộ vận đơn GHN' },
];

export const ROLE_PERMISSION_MATRIX: Record<RoleCode, PermissionKey[]> = {
  [ROLE_CODES.SUPER_ADMIN]: [...ALL_PERMISSION_KEYS],
  [ROLE_CODES.ADMIN]: [
    PERMISSIONS.CATALOG_READ,
    PERMISSIONS.CATALOG_MANAGE,
    PERMISSIONS.INVENTORY_READ,
    PERMISSIONS.INVENTORY_MANAGE,
    PERMISSIONS.INVENTORY_RESTOCK,
    PERMISSIONS.INVENTORY_EXPORT,
    PERMISSIONS.SHIPPING_CONFIG,
    PERMISSIONS.SHIPMENTS_READ,
    PERMISSIONS.SHIPMENTS_MANAGE,
    PERMISSIONS.SYSTEM_JOBS_MANAGE,
    PERMISSIONS.UPLOADS_SIGN,
    PERMISSIONS.USERS_CUSTOMER_READ,
    PERMISSIONS.USERS_CUSTOMER_LOCK,
    PERMISSIONS.USERS_STAFF_READ,
    PERMISSIONS.USERS_STAFF_MANAGE,
    PERMISSIONS.RBAC_READ,
    PERMISSIONS.CMS_MANAGE,
    PERMISSIONS.DASHBOARD_SALES_READ,
    PERMISSIONS.DASHBOARD_ORDERS_READ,
    PERMISSIONS.DASHBOARD_INVENTORY_READ,
    PERMISSIONS.AUDIT_LOGS_READ,
    PERMISSIONS.COUPONS_READ,
    PERMISSIONS.COUPONS_MANAGE,
    PERMISSIONS.PAYMENTS_READ,
    PERMISSIONS.PAYMENTS_REFUND,
    PERMISSIONS.PAYMENTS_RECONCILE,
    PERMISSIONS.PAYMENTS_EXPORT,
    PERMISSIONS.SYSTEM_WEBHOOKS_SIMULATE,
  ],
  [ROLE_CODES.WAREHOUSE_MANAGER]: [
    PERMISSIONS.CATALOG_READ,
    PERMISSIONS.INVENTORY_READ,
    PERMISSIONS.INVENTORY_MANAGE,
    PERMISSIONS.INVENTORY_RESTOCK,
    PERMISSIONS.INVENTORY_EXPORT,
    PERMISSIONS.SHIPMENTS_READ,
    PERMISSIONS.SHIPMENTS_MANAGE,
    PERMISSIONS.DASHBOARD_INVENTORY_READ,
  ],
  [ROLE_CODES.ORDER_STAFF]: [
    PERMISSIONS.CATALOG_READ,
    PERMISSIONS.INVENTORY_READ,
    PERMISSIONS.USERS_CUSTOMER_READ,
    PERMISSIONS.DASHBOARD_ORDERS_READ,
    PERMISSIONS.COUPONS_READ,
    PERMISSIONS.PAYMENTS_READ,
    PERMISSIONS.SHIPMENTS_READ,
    PERMISSIONS.SHIPMENTS_MANAGE,
  ],
  [ROLE_CODES.CS_STAFF]: [
    PERMISSIONS.CATALOG_READ,
    PERMISSIONS.INVENTORY_READ,
    PERMISSIONS.USERS_CUSTOMER_READ,
    PERMISSIONS.DASHBOARD_ORDERS_READ,
    PERMISSIONS.COUPONS_READ,
    PERMISSIONS.PAYMENTS_READ,
  ],
  [ROLE_CODES.CUSTOMER]: [
    PERMISSIONS.CUSTOMER_SELF_READ,
    PERMISSIONS.CUSTOMER_SELF_WRITE,
    PERMISSIONS.UPLOADS_SIGN,
  ],
};
