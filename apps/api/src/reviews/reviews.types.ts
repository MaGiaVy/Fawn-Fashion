export const REVIEW_WINDOW_DAYS = 30;
export const REVIEW_WINDOW_MS = REVIEW_WINDOW_DAYS * 24 * 60 * 60 * 1000;
export const REVIEW_EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;
export const MAX_REVIEW_IMAGES = 5;
export const REVIEW_SHOP_REPLIED_JOB_TYPE = 'review.shop_replied';

export type ReviewStatus = 'VISIBLE' | 'HIDDEN' | 'DELETED';
export type ReviewAnalysisStatus = 'PENDING_AI' | 'SKIPPED' | 'ANALYZED';

export interface ReviewMediaInput {
  object_key?: string;
  public_id?: string;
  image_url?: string;
  secure_url?: string;
}

export interface ReviewImageResponse {
  id: string;
  object_key: string;
  image_url: string;
  sort_order: number;
}

export interface ReviewResponse {
  id: string;
  product_id: string;
  variant_id: string;
  order_id: string;
  user_id?: string;
  reviewer_name: string;
  is_anonymous: boolean;
  verified_buyer: boolean;
  variant_snapshot: string;
  rating: number;
  comment: string | null;
  has_images: boolean;
  images: ReviewImageResponse[];
  edit_count: number;
  edited_at: string | null;
  can_edit?: boolean;
  status: ReviewStatus;
  moderation_reason?: string | null;
  shop_reply: string | null;
  replied_at: string | null;
  analysis_status: ReviewAnalysisStatus;
  created_at: string;
  updated_at: string;
}

export interface PendingReviewItemResponse {
  order_id: string;
  order_code: string;
  delivered_at: string;
  days_remaining: number;
  product_id: string;
  product_name: string;
  sku_id: string;
  sku: string;
  variant_label: string;
  image_url: string;
}

export function computeAnalysisStatus(
  comment: string | null | undefined,
): ReviewAnalysisStatus {
  if (comment && comment.trim().length >= 10) {
    return 'PENDING_AI';
  }
  return 'SKIPPED';
}

export function maskReviewerName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'K***';
  return parts
    .map((part) => {
      if (part.length <= 1) return part;
      if (part.length === 2) return `${part[0]}*`;
      return `${part[0]}***${part[part.length - 1]}`;
    })
    .join(' ');
}

export function isWithinReviewWindow(
  deliveredAt: Date | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!deliveredAt) return false;
  const elapsed = now.getTime() - deliveredAt.getTime();
  return elapsed >= 0 && elapsed <= REVIEW_WINDOW_MS;
}

export function isWithinReviewEditWindow(
  createdAt: Date,
  now: Date = new Date(),
): boolean {
  const elapsed = now.getTime() - createdAt.getTime();
  return elapsed >= 0 && elapsed <= REVIEW_EDIT_WINDOW_MS;
}
