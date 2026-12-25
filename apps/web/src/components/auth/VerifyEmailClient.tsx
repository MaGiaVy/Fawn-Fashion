'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import {
  AuthApiError,
  resendVerificationRequest,
  verifyEmailRequest,
} from '@/lib/auth-api';

export function VerifyEmailClient() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token')?.trim() ?? '';

  const [status, setStatus] = useState<'loading' | 'success' | 'error'>(
    token ? 'loading' : 'error',
  );
  const [message, setMessage] = useState<string>(
    token
      ? 'Đang xác thực liên kết của bạn...'
      : 'Thiếu mã xác thực email trong đường dẫn.',
  );

  const [resendEmail, setResendEmail] = useState('');
  const [resendMsg, setResendMsg] = useState<string | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [resending, setResending] = useState(false);

  useEffect(() => {
    if (!token) return;
    let active = true;
    verifyEmailRequest(token)
      .then((res) => {
        if (!active) return;
        setStatus('success');
        setMessage(res.message);
      })
      .catch((err) => {
        if (!active) return;
        setStatus('error');
        setMessage(
          err instanceof AuthApiError
            ? err.message
            : 'Liên kết xác thực không hợp lệ hoặc đã hết hạn.',
        );
      });
    return () => {
      active = false;
    };
  }, [token]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(id);
  }, [cooldown]);

  async function handleResend(e: FormEvent) {
    e.preventDefault();
    setResendMsg(null);
    setResendError(null);
    const trimmed = resendEmail.trim();
    if (!trimmed) {
      setResendError('Vui lòng nhập email đã đăng ký.');
      return;
    }
    setResending(true);
    try {
      const res = await resendVerificationRequest(trimmed);
      setResendMsg(res.message);
      setCooldown(res.cooldown_seconds || 60);
    } catch (err) {
      if (err instanceof AuthApiError) {
        const retrySec = Number(err.details?.[0]?.retry_after_seconds ?? 0);
        if (retrySec > 0) setCooldown(retrySec);
        setResendError(err.message);
      } else {
        setResendError('Không thể gửi lại email xác thực lúc này.');
      }
    } finally {
      setResending(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-bg text-ink">
      <header className="border-b border-surface bg-bg">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-6">
          <Link
            href="/"
            className="font-label text-label-md uppercase text-muted hover:text-ink"
          >
            ← Cửa hàng Fawn
          </Link>
          <Link href="/" className="flex items-center gap-2">
            <img
              src="/images/fawn_logo_v7b_modern_2026.jpg"
              alt="Logo Fawn 2026"
              className="h-8 w-auto border border-ink/20 object-contain"
            />
            <span className="font-headline text-title-md uppercase tracking-widest text-ink">
              FAWN
            </span>
          </Link>
          <Link
            href="/login"
            className="font-label text-label-md uppercase text-ink hover:text-primary"
          >
            Đăng nhập →
          </Link>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center px-6 py-12">
        <div className="border border-ink bg-surface p-8">
          <p className="font-mono text-[11px] uppercase tracking-widest text-subtle">
            ATELIER VERIFICATION · XÁC THỰC EMAIL
          </p>
          <h1 className="mt-2 font-headline text-headline-md text-ink">
            {status === 'loading'
              ? 'Đang kiểm tra liên kết...'
              : status === 'success'
                ? 'Email đã được xác thực'
                : 'Liên kết xác thực không hợp lệ'}
          </h1>
          <p className="mt-3 font-body text-body-md text-muted">{message}</p>

          {status === 'success' && (
            <div className="mt-6">
              <Link
                href="/login"
                className="inline-block w-full bg-ink py-3 text-center font-label text-label-md uppercase tracking-widest text-on-ink transition-colors hover:bg-muted"
              >
                Tiến hành đăng nhập →
              </Link>
            </div>
          )}

          {status === 'error' && (
            <form
              onSubmit={handleResend}
              className="mt-6 flex flex-col gap-3 border-t border-ink/15 pt-5"
              noValidate
            >
              <label
                htmlFor="resend-email"
                className="font-label text-[11px] uppercase tracking-widest text-subtle"
              >
                Gửi lại liên kết xác thực mới
              </label>
              <input
                id="resend-email"
                type="email"
                value={resendEmail}
                onChange={(e) => setResendEmail(e.target.value)}
                placeholder="minhthu@fawn.vn"
                className="w-full border border-ink/25 bg-bg px-3 py-2 font-body text-body-md text-ink focus:border-ink focus:outline-none"
              />
              {resendError && (
                <p className="font-mono text-[11px] text-primary">{resendError}</p>
              )}
              {resendMsg && (
                <p className="font-mono text-[11px] text-ink">{resendMsg}</p>
              )}
              <button
                type="submit"
                disabled={resending || cooldown > 0}
                className="w-full bg-ink py-3 font-label text-label-md uppercase tracking-widest text-on-ink transition-colors hover:bg-muted disabled:opacity-50"
              >
                {resending
                  ? 'Đang gửi...'
                  : cooldown > 0
                    ? `Gửi lại sau ${cooldown}s`
                    : 'Gửi lại Email xác thực'}
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
