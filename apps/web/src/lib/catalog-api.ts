export interface CatalogColorSwatch {
  slug: string;
  name: string;
  hex: string | null;
}

export interface CatalogProductCard {
  id: string;
  name: string;
  slug: string;
  style_code: string;
  material: string | null;
  fit_style: string | null;
  category: { id: string; name: string; slug: string };
  brand: { id: string; name: string; slug: string } | null;
  primary_image_url: string | null;
  secondary_image_url: string | null;
  min_price: number;
  max_price: number;
  compare_at_price: number | null;
  discount_percent: number;
  avg_rating: number;
  review_count: number;
  in_stock: boolean;
  available_colors: CatalogColorSwatch[];
}

export interface CatalogFacets {
  price_range: { min: number; max: number };
  colors: Array<{ slug: string; name: string; hex: string | null; count: number }>;
  sizes: Array<{ slug: string; name: string; count: number }>;
  brands: Array<{ slug: string; name: string; count: number }>;
  materials?: Array<{ value: string; count: number }>;
}

export interface BrandOption {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total_items: number;
  total_pages: number;
  has_next: boolean;
  has_prev: boolean;
}

export interface CatalogSearchResponse {
  items: CatalogProductCard[];
  facets: CatalogFacets;
  meta: PaginationMeta;
}

export interface CategoryNode {
  id: string;
  parent_id: string | null;
  name: string;
  slug: string;
  level: number;
  sort_order: number;
  children: CategoryNode[];
}

export interface AttributeFilterGroup {
  id: string;
  code: string;
  name: string;
  display_type: 'COLOR_SWATCH' | 'TEXT_PILL';
  values: Array<{
    id: string;
    value: string;
    slug: string;
    code: string;
    hex_color: string | null;
    sort_order: number;
  }>;
}

export interface ProductDetailVariant {
  id: string;
  sku: string;
  variant_label: string;
  attribute_signature: string;
  effective_price: number;
  compare_at_price: number | null;
  weight_grams: number;
  is_default: boolean;
  is_active: boolean;
  available_qty: number;
  attributes: Array<{
    attribute_code: string;
    attribute_name: string;
    display_type: string;
    value_id: string;
    value: string;
    slug: string;
    code: string;
    hex_color: string | null;
    sort_order: number;
  }>;
}

export interface ProductDetailImage {
  id: string;
  object_key: string;
  image_url: string;
  alt_text: string | null;
  color_attribute_value_id: string | null;
  sort_order: number;
  is_primary: boolean;
}

export interface ProductDetailData {
  id: string;
  style_code: string;
  name: string;
  slug: string;
  description: string | null;
  material: string | null;
  fit_style: string | null;
  care_instructions: string | null;
  video_url: string | null;
  base_price: number;
  base_compare_at_price: number | null;
  min_price: number;
  max_price: number;
  total_sold: number;
  avg_rating: number;
  review_count: number;
  category: { id: string; name: string; slug: string };
  brand: { id: string; name: string; slug: string } | null;
  size_guide: {
    id: string;
    name: string;
    chart_data: { columns?: string[]; rows?: string[][] } | null;
    image_url: string | null;
    notes: string | null;
  } | null;
  breadcrumb: Array<{ id: string; name: string; slug: string }>;
  colors: Array<{
    id: string;
    value: string;
    slug: string;
    hex_color: string | null;
    sort_order: number;
  }>;
  sizes: Array<{
    id: string;
    value: string;
    slug: string;
    sort_order: number;
  }>;
  images: ProductDetailImage[];
  variants: ProductDetailVariant[];
}

export interface SearchSuggestResponse {
  products: CatalogProductCard[];
  categories: Array<{ id: string; name: string; slug: string }>;
}

export interface CatalogQueryParams {
  q?: string;
  category?: string;
  brand?: string;
  color?: string;
  size?: string;
  material?: string;
  min_price?: string;
  max_price?: string;
  in_stock_only?: boolean;
  sort?: string;
  page?: number;
  limit?: number;
}

function getApiBase(): string {
  if (typeof window !== 'undefined') return '';
  return process.env.API_URL ?? 'http://localhost:4000';
}

export async function fetchCatalogProducts(
  params: CatalogQueryParams,
): Promise<CatalogSearchResponse> {
  const qs = new URLSearchParams();
  if (params.q) qs.set('q', params.q);
  if (params.category) qs.set('category', params.category);
  if (params.brand) qs.set('brand', params.brand);
  if (params.color) qs.set('color', params.color);
  if (params.size) qs.set('size', params.size);
  if (params.material) qs.set('material', params.material);
  if (params.min_price) qs.set('min_price', params.min_price);
  if (params.max_price) qs.set('max_price', params.max_price);
  if (params.in_stock_only) qs.set('in_stock_only', 'true');
  if (params.sort) qs.set('sort', params.sort);
  if (params.page && params.page > 1) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));

  const url = `${getApiBase()}/api/v1/products${qs.toString() ? `?${qs.toString()}` : ''}`;
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Catalog API error: ${res.status}`);
  }
  const json = (await res.json()) as {
    success: boolean;
    data: { items: CatalogProductCard[]; facets: CatalogFacets };
    meta: PaginationMeta;
  };
  return {
    items: json.data.items,
    facets: json.data.facets,
    meta: json.meta,
  };
}

export async function fetchProductDetail(slug: string): Promise<ProductDetailData | null> {
  const res = await fetch(`${getApiBase()}/api/v1/products/${encodeURIComponent(slug)}`, {
    cache: 'no-store',
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Product detail API error: ${res.status}`);
  const json = (await res.json()) as { success: boolean; data: ProductDetailData };
  return json.data;
}

export async function fetchCategories(): Promise<CategoryNode[]> {
  const res = await fetch(`${getApiBase()}/api/v1/categories`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Categories API error: ${res.status}`);
  const json = (await res.json()) as { success: boolean; data: CategoryNode[] };
  return json.data;
}

export async function fetchAttributes(): Promise<AttributeFilterGroup[]> {
  const res = await fetch(`${getApiBase()}/api/v1/attributes`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Attributes API error: ${res.status}`);
  const json = (await res.json()) as { success: boolean; data: AttributeFilterGroup[] };
  return json.data;
}

export async function fetchBrands(): Promise<BrandOption[]> {
  const res = await fetch(`${getApiBase()}/api/v1/brands`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Brands API error: ${res.status}`);
  const json = (await res.json()) as { success: boolean; data: BrandOption[] };
  return json.data;
}

export async function fetchSearchSuggestions(q: string): Promise<SearchSuggestResponse> {
  const res = await fetch(
    `${getApiBase()}/api/v1/search/suggest?q=${encodeURIComponent(q)}`,
    { cache: 'no-store' },
  );
  if (!res.ok) return { products: [], categories: [] };
  const json = (await res.json()) as { success: boolean; data: SearchSuggestResponse };
  return json.data;
}

export async function addToWishlistApi(productId: string): Promise<boolean> {
  try {
    const res = await fetch(`${getApiBase()}/api/v1/wishlists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ product_id: productId }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function removeFromWishlistApi(productId: string): Promise<boolean> {
  try {
    const res = await fetch(
      `${getApiBase()}/api/v1/wishlists/${encodeURIComponent(productId)}`,
      {
        method: 'DELETE',
        credentials: 'include',
      },
    );
    return res.ok;
  } catch {
    return false;
  }
}
