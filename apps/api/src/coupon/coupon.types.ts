export type CouponDiscountType = 'PERCENTAGE' | 'FIXED_AMOUNT' | 'FREE_SHIPPING';
export type CouponScopeType = 'ALL_SHOP' | 'SPECIFIC_CATEGORIES' | 'SPECIFIC_PRODUCTS';
export type CouponStatus =
  | 'DRAFT'
  | 'SCHEDULED'
  | 'ACTIVE'
  | 'PAUSED'
  | 'DEPLETED'
  | 'EXPIRED'
  | 'CANCELLED';

export interface CouponScopeInput {
  target_type: 'CATEGORY' | 'PRODUCT';
  target_id: string;
}

export interface CouponPreviewItemInput {
  sku_id: string;
  quantity: number;
}

export interface CouponPreviewInput {
  codes: string[];
  items: CouponPreviewItemInput[];
  shipping_fee: number;
}

export interface CouponLineForPricing {
  skuId: string;
  productId: string;
  categoryIds: string[];
  quantity: number;
  unitPrice: number;
}

export interface AppliedCouponResult {
  coupon_id: string;
  code: string;
  type: CouponDiscountType;
  discount_value?: number;
  max_discount_amount?: number | null;
  discount_amount: number;
  min_order_amount: number;
  scope_type: CouponScopeType;
  eligible_subtotal: number;
  eligible_sku_ids?: string[];
}

export interface CouponPreviewResult {
  subtotal: number;
  eligible_subtotal_by_code: Record<string, number>;
  applied_coupons: AppliedCouponResult[];
  total_product_discount: number;
  total_shipping_discount: number;
  estimated_grand_total: number;
}

export interface CouponBeginUsageInput {
  couponCode: string;
  userId: string;
  orderId: string;
  items: CouponPreviewItemInput[];
  shippingFee?: number;
}

export interface CouponReleaseResult {
  released_count: number;
  coupon_ids: string[];
}

export interface PublicAvailableCouponView {
  id: string;
  code: string;
  name: string;
  description: string | null;
  discount_type: CouponDiscountType;
  discount_value: number;
  max_discount_amount: number | null;
  min_order_amount: number;
  scope_type: CouponScopeType;
  max_uses_per_customer: number;
  is_eligible: boolean;
  remaining_to_min_order: number;
  starts_at: Date;
  ends_at: Date;
}

export interface CreateCouponInput {
  code: string;
  name: string;
  description?: string | null;
  discount_type: CouponDiscountType;
  discount_value: number;
  max_discount_amount?: number | null;
  min_order_amount?: number;
  scope_type?: CouponScopeType;
  scopes?: CouponScopeInput[];
  max_uses?: number | null;
  max_uses_per_customer?: number;
  is_public?: boolean;
  status?: 'DRAFT' | 'SCHEDULED' | 'ACTIVE';
  starts_at: string;
  ends_at: string;
}

export interface UpdateCouponInput {
  code?: string;
  name?: string;
  description?: string | null;
  discount_type?: CouponDiscountType;
  discount_value?: number;
  max_discount_amount?: number | null;
  min_order_amount?: number;
  scope_type?: CouponScopeType;
  scopes?: CouponScopeInput[];
  max_uses?: number | null;
  max_uses_per_customer?: number;
  is_public?: boolean;
  starts_at?: string;
  ends_at?: string;
}
