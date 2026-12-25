export type Era = 'classic' | 'modern';

export type CategoryFilter = 'all' | 'blazer' | 'reissue' | 'bottom';

export type ProductSize = 'S' | 'M' | 'L' | 'May đo';

export interface StorefrontProduct {
  id: string;
  slug: string;
  preferredColorSlug?: string;
  num: string;
  name: string;
  price: number;
  cats: Exclude<CategoryFilter, 'all'>[];
  badge: string;
  img: string;
  mat: string;
  fit: string;
  sub: string;
  desc: string;
}

export interface CartItemMeta {
  name: string;
  price: number;
  img: string;
  sku?: string;
  variantLabel?: string;
  slug?: string;
  preferredColorSlug?: string;
}

export interface CartItem extends Partial<CartItemMeta> {
  productId: string;
  size: ProductSize;
  qty: number;
}

export interface DiptychSpot {
  key: 'blazer' | 'skirt' | 'ivory';
  num: '1' | '2' | '3';
  productId: string;
  tag: string;
  top: string;
  left: string;
}

export const FREESHIP_THRESHOLD = 3_000_000;

export const SIZES: ProductSize[] = ['S', 'M', 'L', 'May đo'];

export const CATEGORY_TABS: { id: CategoryFilter; label: string }[] = [
  { id: 'all', label: 'Tất cả (6)' },
  { id: 'blazer', label: 'Blazer' },
  { id: 'reissue', label: 'Tái bản 1968' },
  { id: 'bottom', label: 'Phối kèm' },
];

// shortcut: typed mock catalog for Issue #02; replace with real /api/v1/products adapter in Issue #04
export const FAWN_PRODUCTS: StorefrontProduct[] = [
  {
    id: 'p1',
    slug: 'blazer-da-cat',
    preferredColorSlug: 'cat',
    num: '01',
    name: 'Blazer Dạ Cát',
    price: 2_450_000,
    cats: ['blazer', 'reissue'],
    badge: 'Bán chạy',
    img: '/images/look_blazer_sand.jpg',
    mat: 'Len pha 320gsm',
    fit: 'Suông cổ điển',
    sub: 'Ve áo bản vừa, lót lụa habotai',
    desc: 'Thiết kế chủ lực của Fawn: phom vai rủ tự nhiên, hai hàng khuy sừng mài thủ công và đường chiết lưng tinh giản.',
  },
  {
    id: 'p2',
    slug: 'chan-vay-hoa-tiet',
    num: '02',
    name: 'Chân Váy Họa Tiết',
    price: 1_650_000,
    cats: ['bottom'],
    badge: 'Phối kèm',
    img: '/images/look_skirt_pattern.jpg',
    mat: 'Lụa tơ dệt nổi',
    fit: 'Chữ A midi',
    sub: 'Xếp ly nhẹ, cạp cao tôn dáng',
    desc: 'Chân váy midi dệt họa tiết chìm lấy cảm hứng từ hoa văn gạch bông Sài Gòn, chuyển động êm khi sải bước.',
  },
  {
    id: 'p3',
    slug: 'vest-nga-co-dien',
    num: '03',
    name: 'Vest Ngà Cổ Điển',
    price: 1_890_000,
    cats: ['blazer', 'reissue'],
    badge: 'Tái bản 1968',
    img: '/images/look_ivory_vest.jpg',
    mat: 'Linen thô Nhật 240gsm',
    fit: 'Ôm nhẹ eo',
    sub: 'Cổ chữ V sâu, 4 khuy ngà',
    desc: 'Mẫu tái bản từ sổ lưu trữ năm 1968, giữ nguyên tỷ lệ ve cổ điển nhưng xử lý đường may phẳng tối giản.',
  },
  {
    id: 'p4',
    slug: 'mang-to-di-san',
    num: '04',
    name: 'Măng-tô Di Sản',
    price: 3_290_000,
    cats: ['reissue'],
    badge: 'Flagship',
    img: '/images/look_trench_heritage.jpg',
    mat: 'Gabardine chống thấm nhẹ',
    fit: 'Dáng dài qua gối',
    sub: 'Đai lưng rời, túi chéo sâu',
    desc: 'Áo khoác dáng dài chuẩn mực phòng trưng bày 2026, đủ rộng để khoác ngoài blazer len mà vẫn gọn vai.',
  },
  {
    id: 'p5',
    slug: 'tui-tote-canvas-di-san',
    num: '05',
    name: 'Áo Sơ Mi Lụa Ngà',
    price: 1_350_000,
    cats: ['bottom'],
    badge: 'Cơ bản',
    img: '/images/blazer_flatlay.jpg',
    mat: 'Lụa tằm Bảo Lộc',
    fit: 'Thẳng thoải mái',
    sub: 'Cổ đức mềm, măng-séc gập',
    desc: 'Chất lụa tằm mờ dịu mắt, thoáng khí tuyệt đối dưới nắng Sài Gòn và dễ phối cùng blazer hoặc vest.',
  },
  {
    id: 'p6',
    slug: 'blazer-da-cat',
    preferredColorSlug: 'den',
    num: '06',
    name: 'Blazer Đen Tuyền',
    price: 2_590_000,
    cats: ['blazer'],
    badge: 'Giới hạn',
    img: '/images/blazer_front.jpg',
    mat: 'Wool twill 340gsm',
    fit: 'Cấu trúc sắc nét',
    sub: 'Vai thẳng, túi nắp ẩn',
    desc: 'Phiên bản dạ đen tuyền cho tủ đồ tối giản, giữ phom đứng suốt cả ngày dài.',
  },
];

export const RING_PRODUCTS: StorefrontProduct[] = FAWN_PRODUCTS.slice(0, 4);

export const DIPTYCH_SPOTS: Record<DiptychSpot['key'], DiptychSpot> = {
  blazer: {
    key: 'blazer',
    num: '1',
    productId: 'p1',
    tag: 'LOOK 01 · ĐANG CHỌN (1)',
    top: '44%',
    left: '56%',
  },
  skirt: {
    key: 'skirt',
    num: '2',
    productId: 'p2',
    tag: 'LOOK 02 · ĐANG CHỌN (2)',
    top: '76%',
    left: '52%',
  },
  ivory: {
    key: 'ivory',
    num: '3',
    productId: 'p3',
    tag: 'LOOK 03 · ĐANG CHỌN (3)',
    top: '54%',
    left: '54%',
  },
};

export function getProductById(id: string): StorefrontProduct | undefined {
  return FAWN_PRODUCTS.find((p) => p.id === id);
}

export function filterProductsByCategory(
  products: StorefrontProduct[],
  cat: CategoryFilter,
): StorefrontProduct[] {
  if (cat === 'all') return products;
  return products.filter((p) => p.cats.includes(cat));
}

export function formatVnd(amount: number): string {
  return `${amount.toLocaleString('vi-VN')}₫`;
}

export function computeCartSummary(
  cart: CartItem[],
  products: StorefrontProduct[] = FAWN_PRODUCTS,
): {
  totalQty: number;
  subtotal: number;
  freeshipProgressPct: number;
  freeshipRemaining: number;
  isFreeshipUnlocked: boolean;
} {
  let totalQty = 0;
  let subtotal = 0;
  for (const item of cart) {
    const product = products.find((p) => p.id === item.productId);
    const unitPrice = item.price ?? product?.price;
    if (unitPrice === undefined) continue;
    totalQty += item.qty;
    subtotal += unitPrice * item.qty;
  }
  const freeshipRemaining = Math.max(0, FREESHIP_THRESHOLD - subtotal);
  const freeshipProgressPct = Math.min(100, Math.round((subtotal / FREESHIP_THRESHOLD) * 100));
  return {
    totalQty,
    subtotal,
    freeshipProgressPct,
    freeshipRemaining,
    isFreeshipUnlocked: subtotal >= FREESHIP_THRESHOLD,
  };
}
