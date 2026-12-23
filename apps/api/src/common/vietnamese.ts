/**
 * Vietnamese normalization, slug generation, SKU normalization,
 * and canonical attribute_signature builder (BR-PRD-02, BR-PRD-03, BR-SRC-02).
 */

export function stripVietnameseAccents(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFC');
}

export function normalizeSearchText(parts: Array<string | null | undefined>): string {
  const joined = parts
    .filter((p): p is string => Boolean(p && p.trim()))
    .join(' ');
  return stripVietnameseAccents(joined)
    .toLowerCase()
    .replace(/[^a-z0-9\s-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function toSlug(input: string): string {
  return stripVietnameseAccents(input)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 150);
}

export function normalizeSku(sku: string): string {
  return sku.trim().toUpperCase().replace(/\s+/g, '-');
}

/**
 * Builds canonical attribute_signature for a ProductVariant:
 * - Color + Size (or N attributes): sorted unique UUIDs joined by '|'
 * - Color only (1 attribute): single UUID
 * - Single default variant (0 attributes): 'DEFAULT'
 */
export function buildAttributeSignature(attributeValueIds: string[] = []): string {
  const uniqueSorted = Array.from(
    new Set(attributeValueIds.map((id) => id.trim()).filter(Boolean)),
  ).sort();
  return uniqueSorted.length === 0 ? 'DEFAULT' : uniqueSorted.join('|');
}

export function isValidUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function sanitizeSearchQuery(raw?: string): string {
  if (!raw) return '';
  let cleaned = '';
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    cleaned += code < 32 || code === 127 ? ' ' : ch;
  }
  return cleaned.replace(/\s+/g, ' ').trim().slice(0, 100);
}
