'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { AuthApiError, resetPasswordRequest } from '@/lib/auth-api';

function computeStrength(password: string): { score: number; label: string } {
  const len = password.length;
  let score = 0;
  if (len >= 4) score = 1;
  if (len >= 7) score = 2;
  if (len >= 10 && /[0-9]/.test(password)) score = 3;
  if (len >= 10 && /[0-9]/.test(password) && /[A-Z]/.test(password)) score = 4;
  const labels = ['Chưa đạt', 'Yếu', 'Trung bình', 'Đạt chuẩn', 'Rất mạnh'];
  return { score, label: `${len}/10 ký tự · ${labels[score]}` };
}

export function ResetPasswordClient() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token')?.trim() ?? '';

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(
    token ? null : 'Thiếu mã đặt lại mật khẩu hợp lệ trong đường dẫn.',
  );
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const strength = computeStrength(newPassword);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!token) {
      setError('Liên kết đặt lại mật khẩu không hợp lệ.');
      return;
    }
    if (newPassword.length < 10) {
      setError('Mật khẩu mới cần tối thiểu 10 ký tự.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Mật khẩu xác nhận không trùng khớp.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await resetPasswordRequest({
        token,
        new_password: newPassword,
        confirm_password: confirmPassword,
      });
      setSuccessMsg(res.message);
    } catch (err) {
      setError(
        err instanceof AuthApiError
          ? err.message
          : 'Không thể đặt lại mật khẩu. Vui lòng yêu cầu liên kết mới.',
      );
    } finally {
      setSubmitting(false);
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
            ATELIER SECURITY · ĐẶT LẠI MẬT KHẨU
          </p>
          <h1 className="mt-2 font-headline text-headline-md text-ink">
            Thiết lập mật khẩu mới
          </h1>

          {successMsg ? (
            <div className="mt-5 flex flex-col gap-4">
              <div className="border border-ink bg-bg p-4 font-body text-body-md text-ink">
                {successMsg}
              </div>
              <Link
                href="/login"
                className="w-full bg-ink py-3 text-center font-label text-label-md uppercase tracking-widest text-on-ink transition-colors hover:bg-muted"
              >
                Đăng nhập bằng mật khẩu mới →
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-5 flex flex-col gap-4" noValidate>
              {error && (
                <div
                  role="alert"
                  className="border border-primary bg-foam p-3 font-body text-label-md text-primary"
                >
                  {error}
                </div>
              )}

              <div>
                <label
                  htmlFor="reset-new-pass"
                  className="mb-1 block font-label text-[11px] uppercase tracking-widest text-subtle"
                >
                  Mật khẩu mới (tối thiểu 10 ký tự)
                </label>
                <input
                  id="reset-new-pass"
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  autoComplete="new-password"
                  placeholder="Tối thiểu 10 ký tự"
                  className="w-full border border-ink/25 bg-bg px-3 py-2 font-mono text-body-md text-ink focus:border-ink focus:outline-none"
                />
                <div className="mt-2 flex items-center gap-2">
                  <div className="grid h-1 flex-1 grid-cols-4 gap-1">
                    {[1, 2, 3, 4].map((seg) => (
                      <div
                        key={seg}
                        className={
                          seg <= strength.score
                            ? strength.score <= 1
                              ? 'bg-primary'
                              : strength.score === 2
                                ? 'bg-crema'
                                : 'bg-ink'
                            : 'bg-media-bg'
                        }
                      />
                    ))}
                  </div>
                  <span className="font-mono text-[11px] text-subtle">
                    {strength.label}
                  </span>
                </div>
              </div>

              <div>
                <label
                  htmlFor="reset-confirm-pass"
                  className="mb-1 block font-label text-[11px] uppercase tracking-widest text-subtle"
                >
                  Xác nhận mật khẩu mới
                </label>
                <input
                  id="reset-confirm-pass"
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  placeholder="Nhập lại mật khẩu mới"
                  className="w-full border border-ink/25 bg-bg px-3 py-2 font-mono text-body-md text-ink focus:border-ink focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={submitting || !token}
                className="mt-2 w-full bg-ink py-3 font-label text-label-md uppercase tracking-widest text-on-ink transition-colors hover:bg-muted disabled:opacity-50"
              >
                {submitting ? 'Đang cập nhật...' : 'Xác nhận đặt lại mật khẩu'}
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
