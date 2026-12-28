const SENSITIVE_KEY_PATTERN =
  /(key1|key2|secret|password|passwd|pwd|token|authorization|cookie|mac|signature|card|pan|cvv|cvc|pin|otp|connection[_-]?string|database[_-]?url|direct[_-]?url|api[_-]?key)/i;

const EMAIL_KEY_PATTERN = /(^|_)email$/i;
const PHONE_KEY_PATTERN = /(^|_)(phone|mobile|tel|recipient_phone)$/i;
const ADDRESS_KEY_PATTERN = /(^|_)(address_line|street|street_address|full_address)$/i;

const INLINE_EMAIL_REGEX =
  /\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;
const INLINE_VN_PHONE_REGEX = /(?:\+84|84|0)(?:[35789])\d{8}\b/g;
const INLINE_JWT_REGEX = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
const INLINE_CONN_STR_REGEX = /\bpostgres(?:ql)?:\/\/[^\s,'"]+/gi;
const INLINE_SECRET_KV_REGEX =
  /(bearer\s+|api[_-]?key[=:\s]+|token[=:\s]+|password[=:\s]+|secret[=:\s]+|key[12][=:\s]+|mac[=:\s]+)[^\s,;'"]+/gi;

export function maskEmail(email: string): string {
  const trimmed = email.trim();
  const at = trimmed.indexOf('@');
  if (at <= 0 || at === trimmed.length - 1) return '***';
  return `${trimmed[0]}***${trimmed.slice(at)}`;
}

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length <= 3) return '***';
  return `${'*'.repeat(digits.length - 3)}${digits.slice(-3)}`;
}

/** Redacts secrets, JWTs, DB URLs, emails, and VN phone numbers from free-form log strings. */
export function redactString(input: string): string {
  return input
    .replace(INLINE_CONN_STR_REGEX, 'postgresql://[REDACTED]')
    .replace(INLINE_JWT_REGEX, '[REDACTED_JWT]')
    .replace(INLINE_SECRET_KV_REGEX, '$1[REDACTED]')
    .replace(INLINE_EMAIL_REGEX, (_match, firstChar: string, domain: string) => `${firstChar}***@${domain}`)
    .replace(INLINE_VN_PHONE_REGEX, (match) => maskPhone(match));
}

export function redactError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return redactString(msg).slice(0, 1000);
}

/** Recursively redacts secrets, masks email/phone, and scrubs string values for safe logging/storage. */
export function redactObject(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactString(value);
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== 'object') return value;

  if (Array.isArray(value)) {
    return value.map((item) => redactObject(item, depth + 1));
  }

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = '[REDACTED]';
    } else if (EMAIL_KEY_PATTERN.test(key) && typeof val === 'string') {
      out[key] = maskEmail(val);
    } else if (PHONE_KEY_PATTERN.test(key) && typeof val === 'string') {
      out[key] = maskPhone(val);
    } else if (ADDRESS_KEY_PATTERN.test(key) && typeof val === 'string') {
      out[key] = '[REDACTED_ADDRESS]';
    } else {
      out[key] = redactObject(val, depth + 1);
    }
  }
  return out;
}
