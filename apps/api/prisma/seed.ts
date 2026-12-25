import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../src/auth/password-policy';
import {
  PERMISSION_DEFINITIONS,
  ROLE_CODES,
  ROLE_PERMISSION_MATRIX,
  SYSTEM_ROLES,
} from '../src/auth/rbac.constants';
import {
  buildAttributeSignature,
  normalizeSearchText,
} from '../src/common/vietnamese';

const prisma = new PrismaClient();

// Deterministic UUIDs so seed is idempotent across re-runs
const IDS = {
  warehouseDefault: '01950000-0000-7000-8000-000000000099',
  catRootWear: '01950000-0000-7000-8000-000000000001',
  catBlazer: '01950000-0000-7000-8000-000000000002',
  catBottom: '01950000-0000-7000-8000-000000000003',
  catAccessories: '01950000-0000-7000-8000-000000000004',
  brandFawn: '01950000-0000-7000-8000-000000000010',
  sizeGuideBlazer: '01950000-0000-7000-8000-000000000020',
  attrColor: '01950000-0000-7000-8000-000000000100',
  attrSize: '01950000-0000-7000-8000-000000000101',
  colorSand: '01950000-0000-7000-8000-000000000201',
  colorIvory: '01950000-0000-7000-8000-000000000202',
  colorObsidian: '01950000-0000-7000-8000-000000000203',
  colorCrimson: '01950000-0000-7000-8000-000000000204',
  sizeS: '01950000-0000-7000-8000-000000000301',
  sizeM: '01950000-0000-7000-8000-000000000302',
  sizeL: '01950000-0000-7000-8000-000000000303',
  sizeTailored: '01950000-0000-7000-8000-000000000304',
  prodBlazerSand: '01950000-0000-7000-8000-000000001001',
  prodSkirtPattern: '01950000-0000-7000-8000-000000001002',
  prodIvoryVest: '01950000-0000-7000-8000-000000001003',
  prodTrenchHeritage: '01950000-0000-7000-8000-000000001004',
  prodToteCanvas: '01950000-0000-7000-8000-000000001005',
  prodSilkScarf: '01950000-0000-7000-8000-000000001006',
  couponFawn1968: '01950000-0000-7000-b000-000000001968',
  couponFawn10: '01950000-0000-7000-b000-000000002026',
};

async function seedRbacAndUsers() {
  for (const role of SYSTEM_ROLES) {
    await prisma.role.upsert({
      where: { code: role.code },
      update: { name: role.name, description: role.description, isSystem: true },
      create: {
        id: role.id,
        code: role.code,
        name: role.name,
        description: role.description,
        isSystem: true,
      },
    });
  }

  for (const perm of PERMISSION_DEFINITIONS) {
    await prisma.permission.upsert({
      where: { key: perm.key },
      update: { module: perm.module, description: perm.description },
      create: {
        id: perm.id,
        key: perm.key,
        module: perm.module,
        description: perm.description,
      },
    });
  }

  const roleByCode = new Map(
    (await prisma.role.findMany()).map((r) => [r.code, r.id]),
  );
  const permByKey = new Map(
    (await prisma.permission.findMany()).map((p) => [p.key, p.id]),
  );

  for (const [roleCode, permKeys] of Object.entries(ROLE_PERMISSION_MATRIX)) {
    const roleId = roleByCode.get(roleCode);
    if (!roleId) continue;
    for (const key of permKeys) {
      const permissionId = permByKey.get(key);
      if (!permissionId) continue;
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId, permissionId } },
        update: {},
        create: { roleId, permissionId },
      });
    }
  }

  const demoPasswordHash = await hashPassword('FawnAtelier1968');
  const demoUsers = [
    {
      id: '01950000-0000-7000-7200-000000000001',
      email: 'superadmin@fawn.vn',
      fullName: 'Quản trị tối cao Fawn',
      roleCode: ROLE_CODES.SUPER_ADMIN,
    },
    {
      id: '01950000-0000-7000-7200-000000000002',
      email: 'admin@fawn.vn',
      fullName: 'Quản trị viên Fawn',
      roleCode: ROLE_CODES.ADMIN,
    },
    {
      id: '01950000-0000-7000-7200-000000000003',
      email: 'minhthu@fawn.vn',
      fullName: 'Nguyễn Minh Thư',
      roleCode: ROLE_CODES.CUSTOMER,
    },
  ];

  for (const u of demoUsers) {
    const existing = await prisma.user.findFirst({
      where: { email: u.email, deletedAt: null },
    });
    const userId = existing?.id ?? u.id;
    if (!existing) {
      await prisma.user.create({
        data: {
          id: userId,
          email: u.email,
          passwordHash: demoPasswordHash,
          fullName: u.fullName,
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
        },
      });
    }
    const roleId = roleByCode.get(u.roleCode);
    if (roleId) {
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId, roleId } },
        update: {},
        create: { userId, roleId },
      });
    }
  }
}

async function seedShippingLocations() {
  const provinces = [
    { id: 202, name: 'TP. Hồ Chí Minh', code: 'HCM' },
    { id: 201, name: 'Hà Nội', code: 'HN' },
    { id: 203, name: 'Đà Nẵng', code: 'DN' },
  ];
  for (const p of provinces) {
    await prisma.shippingProvince.upsert({
      where: { id: p.id },
      update: { name: p.name, code: p.code, isActive: true, syncedAt: new Date() },
      create: { id: p.id, name: p.name, code: p.code, isActive: true },
    });
  }

  const districts = [
    { id: 1442, provinceId: 202, name: 'Quận 1' },
    { id: 1444, provinceId: 202, name: 'Quận 3' },
    { id: 1482, provinceId: 201, name: 'Quận Hoàn Kiếm' },
    { id: 1484, provinceId: 201, name: 'Quận Ba Đình' },
    { id: 1526, provinceId: 203, name: 'Quận Hải Châu' },
  ];
  for (const d of districts) {
    await prisma.shippingDistrict.upsert({
      where: { id: d.id },
      update: { provinceId: d.provinceId, name: d.name, isActive: true, syncedAt: new Date() },
      create: { id: d.id, provinceId: d.provinceId, name: d.name, isActive: true },
    });
  }

  const wards = [
    { code: '20101', provinceId: 202, districtId: 1442, name: 'Phường Bến Nghé' },
    { code: '20102', provinceId: 202, districtId: 1442, name: 'Phường Bến Thành' },
    { code: '20301', provinceId: 202, districtId: 1444, name: 'Phường Võ Thị Sáu' },
    { code: '1A0101', provinceId: 201, districtId: 1482, name: 'Phường Hàng Trống' },
    { code: '1A0201', provinceId: 201, districtId: 1484, name: 'Phường Điện Biên' },
    { code: '40101', provinceId: 203, districtId: 1526, name: 'Phường Hải Châu 1' },
  ];
  for (const w of wards) {
    await prisma.shippingWard.upsert({
      where: { code: w.code },
      update: {
        provinceId: w.provinceId,
        districtId: w.districtId,
        name: w.name,
        isActive: true,
        syncedAt: new Date(),
      },
      create: {
        code: w.code,
        provinceId: w.provinceId,
        districtId: w.districtId,
        name: w.name,
        isActive: true,
      },
    });
  }
}

async function main() {
  // 0. RBAC 6 roles, permissions & demo users
  await seedRbacAndUsers();
  // 0.5. Baseline GHN master locations (NEW_2_LEVEL + LEGACY_3_LEVEL fallback)
  await seedShippingLocations();

  // 1. Categories (2-level hierarchy)
  const categories = [
    {
      id: IDS.catRootWear,
      parentId: null,
      name: 'Trang phục Fawn',
      slug: 'trang-phuc',
      level: 0,
      materializedPath: `/${IDS.catRootWear}/`,
      sortOrder: 10,
    },
    {
      id: IDS.catBlazer,
      parentId: IDS.catRootWear,
      name: 'Blazer & Áo khoác',
      slug: 'blazer',
      level: 1,
      materializedPath: `/${IDS.catRootWear}/${IDS.catBlazer}/`,
      sortOrder: 20,
    },
    {
      id: IDS.catBottom,
      parentId: IDS.catRootWear,
      name: 'Chân váy & Phối kèm',
      slug: 'phoi-kem',
      level: 1,
      materializedPath: `/${IDS.catRootWear}/${IDS.catBottom}/`,
      sortOrder: 30,
    },
    {
      id: IDS.catAccessories,
      parentId: null,
      name: 'Phụ kiện Di sản',
      slug: 'phu-kien',
      level: 0,
      materializedPath: `/${IDS.catAccessories}/`,
      sortOrder: 40,
    },
  ];

  for (const c of categories) {
    await prisma.category.upsert({
      where: { id: c.id },
      update: { name: c.name, slug: c.slug, materializedPath: c.materializedPath, level: c.level },
      create: c,
    });
  }

  // 2. Brand & Size Guide
  await prisma.brand.upsert({
    where: { id: IDS.brandFawn },
    update: {},
    create: { id: IDS.brandFawn, name: 'Fawn Atelier', slug: 'fawn-atelier' },
  });

  await prisma.sizeGuide.upsert({
    where: { id: IDS.sizeGuideBlazer },
    update: {},
    create: {
      id: IDS.sizeGuideBlazer,
      name: 'Bảng thông số Blazer & Trang phục Fawn',
      notes: 'Phom vai rủ cổ điển. Nếu thích mặc ôm gọn vai, chọn lùi 1 cỡ.',
      chartData: {
        columns: ['Size', 'Chiều cao (cm)', 'Cân nặng (kg)', 'Ngực (cm)', 'Vai (cm)'],
        rows: [
          ['S', '155 – 163', '45 – 53', '82 – 86', '38'],
          ['M', '160 – 168', '52 – 60', '87 – 92', '40'],
          ['L', '166 – 175', '60 – 70', '93 – 98', '42'],
          ['May đo', 'Theo số đo', 'Theo số đo', 'Tùy chỉnh', 'Tùy chỉnh'],
        ],
      },
    },
  });

  // 3. Attributes & Values
  await prisma.attribute.upsert({
    where: { id: IDS.attrColor },
    update: {},
    create: {
      id: IDS.attrColor,
      code: 'color',
      name: 'Màu sắc',
      displayType: 'COLOR_SWATCH',
      sortOrder: 1,
    },
  });
  await prisma.attribute.upsert({
    where: { id: IDS.attrSize },
    update: {},
    create: {
      id: IDS.attrSize,
      code: 'size',
      name: 'Kích thước',
      displayType: 'TEXT_PILL',
      sortOrder: 2,
    },
  });

  const attrValues = [
    { id: IDS.colorSand, attributeId: IDS.attrColor, value: 'Cát Sa Mạc', slug: 'cat', code: 'CAT', hexColor: '#C8B89A', sortOrder: 1 },
    { id: IDS.colorIvory, attributeId: IDS.attrColor, value: 'Trắng Ngà', slug: 'nga', code: 'NGA', hexColor: '#F3EFE7', sortOrder: 2 },
    { id: IDS.colorObsidian, attributeId: IDS.attrColor, value: 'Đen Tuyền', slug: 'den', code: 'DEN', hexColor: '#0E0E0E', sortOrder: 3 },
    { id: IDS.colorCrimson, attributeId: IDS.attrColor, value: 'Đỏ Son', slug: 'do-son', code: 'DOS', hexColor: '#B3261E', sortOrder: 4 },
    { id: IDS.sizeS, attributeId: IDS.attrSize, value: 'S', slug: 's', code: 'S', hexColor: null, sortOrder: 1 },
    { id: IDS.sizeM, attributeId: IDS.attrSize, value: 'M', slug: 'm', code: 'M', hexColor: null, sortOrder: 2 },
    { id: IDS.sizeL, attributeId: IDS.attrSize, value: 'L', slug: 'l', code: 'L', hexColor: null, sortOrder: 3 },
    { id: IDS.sizeTailored, attributeId: IDS.attrSize, value: 'May đo', slug: 'may-do', code: 'MD', hexColor: null, sortOrder: 4 },
  ];

  for (const av of attrValues) {
    await prisma.attributeValue.upsert({
      where: { id: av.id },
      update: {},
      create: av,
    });
  }

  // 4. Products covering all 3 Variant shapes:
  // (a) Color + Size: Blazer Dạ Cát, Vest Ngà Cổ Điển, Chân Váy Họa Tiết, Măng-tô Di Sản
  // (b) Color only: Túi Tote Canvas Di Sản
  // (c) Single Default Variant: Khăn Lụa Tơ Tằm 1968
  const products = [
    {
      id: IDS.prodBlazerSand,
      categoryId: IDS.catBlazer,
      brandId: IDS.brandFawn,
      sizeGuideId: IDS.sizeGuideBlazer,
      styleCode: 'FW-BLZ-01',
      name: 'Blazer Dạ Cát',
      slug: 'blazer-da-cat',
      description:
        'Thiết kế chủ lực của Fawn: phom vai rủ tự nhiên, hai hàng khuy sừng mài thủ công và đường chiết lưng tinh giản.',
      material: 'Len pha 320gsm',
      fitStyle: 'Suông cổ điển',
      careInstructions: 'Giặt khô chuyên dụng, ủi hơi nước nhiệt độ thấp.',
      basePrice: 2_450_000n,
      baseCompareAtPrice: 2_890_000n,
      totalSold: 128,
      images: [
        { key: 'fawn/products/blz-01-model', url: '/images/look_blazer_sand.jpg', colorId: IDS.colorSand, primary: true, sort: 0, alt: 'Blazer Dạ Cát mẫu mặc' },
        { key: 'fawn/products/blz-01-front', url: '/images/blazer_front.jpg', colorId: IDS.colorObsidian, primary: false, sort: 1, alt: 'Blazer mặt trước' },
        { key: 'fawn/products/blz-01-flatlay', url: '/images/blazer_flatlay.jpg', colorId: null, primary: false, sort: 2, alt: 'Blazer bố cục phẳng' },
        { key: 'fawn/products/blz-01-fabric', url: '/images/blazer_fabric.jpg', colorId: null, primary: false, sort: 3, alt: 'Cận cảnh thớ vải len pha 320gsm' },
        { key: 'fawn/products/blz-01-buttons', url: '/images/blazer_buttons.jpg', colorId: null, primary: false, sort: 4, alt: 'Chi tiết khuy sừng thủ công' },
      ],
      variants: [
        { sku: 'FW-BLZ-01-CAT-S', label: 'Cát Sa Mạc / S', attrIds: [IDS.colorSand, IDS.sizeS], isDefault: false },
        { sku: 'FW-BLZ-01-CAT-M', label: 'Cát Sa Mạc / M', attrIds: [IDS.colorSand, IDS.sizeM], isDefault: true },
        { sku: 'FW-BLZ-01-CAT-L', label: 'Cát Sa Mạc / L', attrIds: [IDS.colorSand, IDS.sizeL], isDefault: false },
        { sku: 'FW-BLZ-01-DEN-M', label: 'Đen Tuyền / M', attrIds: [IDS.colorObsidian, IDS.sizeM], priceOverride: 2_590_000n, isDefault: false },
        { sku: 'FW-BLZ-01-DEN-L', label: 'Đen Tuyền / L', attrIds: [IDS.colorObsidian, IDS.sizeL], priceOverride: 2_590_000n, isDefault: false },
      ],
    },
    {
      id: IDS.prodSkirtPattern,
      categoryId: IDS.catBottom,
      brandId: IDS.brandFawn,
      sizeGuideId: IDS.sizeGuideBlazer,
      styleCode: 'FW-SKT-02',
      name: 'Chân Váy Họa Tiết',
      slug: 'chan-vay-hoa-tiet',
      description:
        'Chân váy midi dệt họa tiết chìm lấy cảm hứng từ hoa văn gạch bông Sài Gòn, chuyển động êm khi sải bước.',
      material: 'Lụa tơ dệt nổi',
      fitStyle: 'Chữ A midi',
      careInstructions: 'Giặt tay nước lạnh, phơi trong bóng râm.',
      basePrice: 1_650_000n,
      baseCompareAtPrice: null,
      totalSold: 74,
      images: [
        { key: 'fawn/products/skt-02-model', url: '/images/look_skirt_pattern.jpg', colorId: IDS.colorIvory, primary: true, sort: 0, alt: 'Chân Váy Họa Tiết mẫu mặc' },
        { key: 'fawn/products/skt-02-fabric', url: '/images/blazer_fabric.jpg', colorId: null, primary: false, sort: 1, alt: 'Bề mặt lụa dệt nổi' },
      ],
      variants: [
        { sku: 'FW-SKT-02-NGA-S', label: 'Trắng Ngà / S', attrIds: [IDS.colorIvory, IDS.sizeS], isDefault: false },
        { sku: 'FW-SKT-02-NGA-M', label: 'Trắng Ngà / M', attrIds: [IDS.colorIvory, IDS.sizeM], isDefault: true },
        { sku: 'FW-SKT-02-NGA-L', label: 'Trắng Ngà / L', attrIds: [IDS.colorIvory, IDS.sizeL], isDefault: false },
      ],
    },
    {
      id: IDS.prodIvoryVest,
      categoryId: IDS.catBlazer,
      brandId: IDS.brandFawn,
      sizeGuideId: IDS.sizeGuideBlazer,
      styleCode: 'FW-VST-03',
      name: 'Vest Ngà Cổ Điển',
      slug: 'vest-nga-co-dien',
      description:
        'Mẫu tái bản từ sổ lưu trữ năm 1968, giữ nguyên tỷ lệ ve cổ điển nhưng xử lý đường may phẳng tối giản.',
      material: 'Linen thô Nhật 240gsm',
      fitStyle: 'Ôm nhẹ eo',
      careInstructions: 'Giặt nhẹ nước lạnh, ủi ẩm mặt trái.',
      basePrice: 1_890_000n,
      baseCompareAtPrice: 2_150_000n,
      totalSold: 96,
      images: [
        { key: 'fawn/products/vst-03-model', url: '/images/look_ivory_vest.jpg', colorId: IDS.colorIvory, primary: true, sort: 0, alt: 'Vest Ngà Cổ Điển' },
        { key: 'fawn/products/vst-03-buttons', url: '/images/blazer_buttons.jpg', colorId: null, primary: false, sort: 1, alt: 'Khuy ngà cổ điển' },
      ],
      variants: [
        { sku: 'FW-VST-03-NGA-S', label: 'Trắng Ngà / S', attrIds: [IDS.colorIvory, IDS.sizeS], isDefault: true },
        { sku: 'FW-VST-03-NGA-M', label: 'Trắng Ngà / M', attrIds: [IDS.colorIvory, IDS.sizeM], isDefault: false },
      ],
    },
    {
      id: IDS.prodTrenchHeritage,
      categoryId: IDS.catBlazer,
      brandId: IDS.brandFawn,
      sizeGuideId: IDS.sizeGuideBlazer,
      styleCode: 'FW-TRN-04',
      name: 'Măng-tô Di Sản',
      slug: 'mang-to-di-san',
      description:
        'Áo khoác dáng dài chuẩn mực phòng trưng bày 2026, đủ rộng để khoác ngoài blazer len mà vẫn gọn vai.',
      material: 'Gabardine chống thấm nhẹ',
      fitStyle: 'Dáng dài qua gối',
      careInstructions: 'Giặt khô, treo móc gỗ bản rộng.',
      basePrice: 3_290_000n,
      baseCompareAtPrice: null,
      totalSold: 51,
      images: [
        { key: 'fawn/products/trn-04-model', url: '/images/look_trench_heritage.jpg', colorId: IDS.colorSand, primary: true, sort: 0, alt: 'Măng-tô Di Sản' },
      ],
      variants: [
        { sku: 'FW-TRN-04-CAT-M', label: 'Cát Sa Mạc / M', attrIds: [IDS.colorSand, IDS.sizeM], isDefault: true },
        { sku: 'FW-TRN-04-CAT-L', label: 'Cát Sa Mạc / L', attrIds: [IDS.colorSand, IDS.sizeL], isDefault: false },
      ],
    },
    {
      id: IDS.prodToteCanvas,
      categoryId: IDS.catAccessories,
      brandId: IDS.brandFawn,
      sizeGuideId: null,
      styleCode: 'FW-BAG-05',
      name: 'Túi Tote Canvas Di Sản',
      slug: 'tui-tote-canvas-di-san',
      description:
        'Phụ kiện chỉ phân loại theo màu sắc: vải bố dệt dày 16oz, quai da thuộc thực vật khâu tay.',
      material: 'Canvas 16oz & da thuộc',
      fitStyle: 'Freesize',
      careInstructions: 'Lau sạch bằng khăn ẩm, tránh ngâm nước.',
      basePrice: 890_000n,
      baseCompareAtPrice: null,
      totalSold: 62,
      images: [
        { key: 'fawn/products/bag-05-flat', url: '/images/blazer_flatlay.jpg', colorId: IDS.colorIvory, primary: true, sort: 0, alt: 'Túi Tote Canvas Di Sản' },
      ],
      // Case (b): Color only, no Size
      variants: [
        { sku: 'FW-BAG-05-NGA', label: 'Trắng Ngà', attrIds: [IDS.colorIvory], isDefault: true },
        { sku: 'FW-BAG-05-DEN', label: 'Đen Tuyền', attrIds: [IDS.colorObsidian], isDefault: false },
        { sku: 'FW-BAG-05-DOS', label: 'Đỏ Son', attrIds: [IDS.colorCrimson], isDefault: false },
      ],
    },
    {
      id: IDS.prodSilkScarf,
      categoryId: IDS.catAccessories,
      brandId: IDS.brandFawn,
      sizeGuideId: null,
      styleCode: 'FW-SCF-06',
      name: 'Khăn Lụa Tơ Tằm 1968',
      slug: 'khan-lua-to-tam-1968',
      description:
        'Phiên bản đơn lẻ (1 biến thể mặc định): lụa tằm Bảo Lộc viền cuộn tay thủ công.',
      material: 'Lụa tằm Bảo Lộc 100%',
      fitStyle: '90 × 90 cm',
      careInstructions: 'Giặt tay bằng dầu gội dịu nhẹ.',
      basePrice: 650_000n,
      baseCompareAtPrice: 790_000n,
      totalSold: 85,
      images: [
        { key: 'fawn/products/scf-06-fabric', url: '/images/blazer_fabric.jpg', colorId: null, primary: true, sort: 0, alt: 'Khăn Lụa Tơ Tằm 1968' },
      ],
      // Case (c): Single Default Variant (empty attribute list -> attribute_signature = 'DEFAULT')
      variants: [
        { sku: 'FW-SCF-06-DEF', label: 'Mặc định', attrIds: [], isDefault: true },
      ],
    },
  ];

  for (const p of products) {
    const prices = p.variants.map((v) => Number(('priceOverride' in v && v.priceOverride) ? v.priceOverride : p.basePrice));
    const searchText = normalizeSearchText([
      p.name,
      p.styleCode,
      p.material,
      p.fitStyle,
      'Fawn Atelier',
      ...p.variants.map((v) => v.sku),
    ]);

    await prisma.product.upsert({
      where: { id: p.id },
      update: { searchText, status: 'ACTIVE', minPrice: BigInt(Math.min(...prices)), maxPrice: BigInt(Math.max(...prices)) },
      create: {
        id: p.id,
        categoryId: p.categoryId,
        brandId: p.brandId,
        sizeGuideId: p.sizeGuideId,
        styleCode: p.styleCode,
        name: p.name,
        slug: p.slug,
        description: p.description,
        material: p.material,
        fitStyle: p.fitStyle,
        careInstructions: p.careInstructions,
        basePrice: p.basePrice,
        baseCompareAtPrice: p.baseCompareAtPrice,
        minPrice: BigInt(Math.min(...prices)),
        maxPrice: BigInt(Math.max(...prices)),
        totalSold: p.totalSold,
        status: 'ACTIVE',
        searchText,
      },
    });

    // Replace images idempotently
    await prisma.productImage.deleteMany({ where: { productId: p.id } });
    for (let i = 0; i < p.images.length; i++) {
      const img = p.images[i];
      await prisma.productImage.create({
        data: {
          id: `01950000-0000-7000-8000-${p.id.slice(-8)}${String(i + 1).padStart(4, '0')}`.slice(0, 36),
          productId: p.id,
          colorAttributeValueId: img.colorId,
          objectKey: img.key,
          imageUrl: img.url,
          altText: img.alt,
          sortOrder: img.sort,
          isPrimary: img.primary,
          mimeType: 'image/jpeg',
          isEmbeddingIndexed: false,
        },
      });
    }

    for (let i = 0; i < p.variants.length; i++) {
      const v = p.variants[i];
      const signature = buildAttributeSignature(v.attrIds);
      const existingVar = await prisma.productVariant.findFirst({
        where: { productId: p.id, sku: v.sku },
      });
      if (!existingVar) {
        const varId = `01950000-0000-7000-9000-${p.id.slice(-8)}${String(i + 1).padStart(4, '0')}`.slice(0, 36);
        await prisma.productVariant.create({
          data: {
            id: varId,
            productId: p.id,
            sku: v.sku,
            variantLabel: v.label,
            attributeSignature: signature,
            priceOverride: 'priceOverride' in v && v.priceOverride ? v.priceOverride : null,
            isDefault: v.isDefault,
            isActive: true,
            ...(v.attrIds.length > 0
              ? {
                  attributeValues: {
                    create: v.attrIds.map((attributeValueId) => ({ attributeValueId })),
                  },
                }
              : {}),
          },
        });
      }
    }
  }

  // 5. Default Warehouse + Initial Inventory Items & STOCK_IN ledger (Issue #6)
  await prisma.warehouse.upsert({
    where: { id: IDS.warehouseDefault },
    update: { isDefault: true, isActive: true },
    create: {
      id: IDS.warehouseDefault,
      code: 'WH-HCM-01',
      name: 'Kho Trung Tâm TP.HCM — Fawn Atelier',
      contactName: 'Quản lý kho Fawn',
      contactPhone: '0901234568',
      provinceId: 202,
      districtId: 1442,
      wardCode: '20101',
      streetAddress: '48 Đồng Khởi, Phường Bến Nghé, TP. Hồ Chí Minh',
      isDefault: true,
      isActive: true,
    },
  });

  const allVariants = await prisma.productVariant.findMany({
    where: { deletedAt: null },
    select: { id: true, sku: true },
  });
  for (const v of allVariants) {
    const existingInv = await prisma.inventoryItem.findUnique({
      where: {
        warehouseId_variantId: {
          warehouseId: IDS.warehouseDefault,
          variantId: v.id,
        },
      },
    });
    if (!existingInv) {
      const initialQty = 15;
      await prisma.inventoryItem.create({
        data: {
          id: `01950000-0000-7000-a000-${v.id.slice(-12)}`,
          warehouseId: IDS.warehouseDefault,
          variantId: v.id,
          onHandQty: initialQty,
          reservedQty: 0,
          soldQty: 0,
          lowStockThreshold: 5,
          version: 1,
        },
      });
      await prisma.inventoryTransaction.create({
        data: {
          warehouseId: IDS.warehouseDefault,
          variantId: v.id,
          type: 'STOCK_IN',
          qtyChange: initialQty,
          onHandBefore: 0,
          onHandAfter: initialQty,
          reservedBefore: 0,
          reservedAfter: 0,
          referenceType: 'PURCHASE_RECEIPT',
          referenceCode: 'PN-SEED-2026-001',
          note: `Khởi tạo tồn kho mẫu cho ${v.sku}`,
        },
      });
    }
  }

  // 6. Baseline Coupons (Issue #7: FAWN1968 freeship + FAWN10 percentage discount)
  const coupons = [
    {
      id: IDS.couponFawn1968,
      code: 'FAWN1968',
      name: 'Miễn phí giao hàng Di sản Fawn 1968',
      description: 'Hỗ trợ phí vận chuyển tối đa 50.000₫ cho đơn từ 500.000₫ (có thể cộng dồn với 1 mã giảm giá hàng).',
      discountType: 'FREE_SHIPPING' as const,
      discountValue: 0n,
      maxDiscountAmount: 50_000n,
      minOrderAmount: 500_000n,
      scopeType: 'ALL_SHOP' as const,
      maxUses: 1000,
      maxUsesPerCustomer: 3,
      isPublic: true,
      status: 'ACTIVE' as const,
      startsAt: new Date('2026-01-01T00:00:00.000Z'),
      endsAt: new Date('2028-12-31T23:59:59.000Z'),
    },
    {
      id: IDS.couponFawn10,
      code: 'FAWN10',
      name: 'Ưu đãi 10% Bộ sưu tập Hai Thời Đại',
      description: 'Giảm 10% tối đa 250.000₫ cho đơn hàng từ 1.000.000₫ trên toàn cửa hàng.',
      discountType: 'PERCENTAGE' as const,
      discountValue: 10n,
      maxDiscountAmount: 250_000n,
      minOrderAmount: 1_000_000n,
      scopeType: 'ALL_SHOP' as const,
      maxUses: 500,
      maxUsesPerCustomer: 2,
      isPublic: true,
      status: 'ACTIVE' as const,
      startsAt: new Date('2026-01-01T00:00:00.000Z'),
      endsAt: new Date('2028-12-31T23:59:59.000Z'),
    },
  ];

  for (const cp of coupons) {
    const existingCoupon = await prisma.coupon.findFirst({
      where: { code: cp.code, deletedAt: null },
    });
    if (!existingCoupon) {
      await prisma.coupon.create({ data: cp });
    } else {
      await prisma.coupon.update({
        where: { id: existingCoupon.id },
        data: {
          name: cp.name,
          description: cp.description,
          maxDiscountAmount: cp.maxDiscountAmount,
          minOrderAmount: cp.minOrderAmount,
          isPublic: cp.isPublic,
          status: cp.status,
          endsAt: cp.endsAt,
        },
      });
    }
  }

  console.log('Seeded Fawn catalog, RBAC, default warehouse inventory & FAWN1968 coupons.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
