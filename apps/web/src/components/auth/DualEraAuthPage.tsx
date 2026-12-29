'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  AuthApiError,
  forgotPasswordRequest,
  getAccessToken,
  loginRequest,
  logoutRequest,
  refreshSessionRequest,
  registerRequest,
  resendVerificationRequest,
  sanitizeReturnUrl,
  type AuthUser,
} from '@/lib/auth-api';
import { EraTransitionOverlay } from '@/components/storefront/EraTransitionOverlay';
import { StorefrontProvider, useStorefront } from '@/components/storefront/StorefrontProvider';

export type AuthTab = 'login' | 'register' | 'forgot';

interface AlertState {
  type: 'error' | 'locked' | 'success';
  title: string;
  desc: string;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function computePasswordStrength(password: string): { score: number; label: string } {
  const len = password.length;
  let score = 0;
  if (len >= 4) score = 1;
  if (len >= 7) score = 2;
  if (len >= 10 && /[0-9]/.test(password)) score = 3;
  if (len >= 10 && /[0-9]/.test(password) && /[A-Z]/.test(password)) score = 4;
  const labels = ['Chưa đạt', 'Yếu', 'Trung bình', 'Đạt chuẩn', 'Rất mạnh'];
  return { score, label: `${len}/10 ký tự · ${labels[score]}` };
}

function EyeIcon({ open }: { open: boolean }) {
  return open ? (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  ) : (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M3 3l18 18" />
      <path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" />
      <path d="M9.9 5.2A10.6 10.6 0 0 1 12 5c6.5 0 10 7 10 7a17.4 17.4 0 0 1-3.2 4.3" />
      <path d="M6.6 6.6C4 8.4 2 12 2 12s3.5 7 10 7c1.6 0 3.1-.4 4.4-1" />
    </svg>
  );
}

function AuthPageInner({ initialTab }: { initialTab: AuthTab }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const returnUrl = sanitizeReturnUrl(searchParams.get('returnUrl'));

  const { era, switchEra, summary, refreshCart } = useStorefront();
  const isClassic = era === 'classic';

  const [tab, setTab] = useState<AuthTab>(initialTab);
  const [wipePct, setWipePct] = useState<number>(isClassic ? 0 : 100);
  const stageRef = useRef<HTMLElement | null>(null);
  const draggingRef = useRef(false);

  // Form states
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showLoginPass, setShowLoginPass] = useState(false);

  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regPassword2, setRegPassword2] = useState('');
  const [regTerms, setRegTerms] = useState(true);
  const [showRegPass, setShowRegPass] = useState(false);
  const [showRegPass2, setShowRegPass2] = useState(false);

  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotMessage, setForgotMessage] = useState<string | null>(null);
  const [pendingVerifyEmail, setPendingVerifyEmail] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resending, setResending] = useState(false);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<AlertState | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const id = setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(id);
  }, [resendCooldown]);

  // Sync Time Loupe wipe position when era toggles
  useEffect(() => {
    setWipePct(isClassic ? 0 : 100);
  }, [isClassic]);

  // Attempt silent session restore from HttpOnly refresh cookie on mount (only when session hint exists)
  useEffect(() => {
    const hasHint =
      Boolean(getAccessToken()) ||
      document.cookie.split('; ').includes('fawn_has_session=1');
    if (!hasHint) return;
    let active = true;
    refreshSessionRequest()
      .then((res) => {
        if (active) setCurrentUser(res.user);
      })
      .catch(() => {
        // No active session cookie — stay on login/register form
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSelectTab = useCallback(
    (next: AuthTab) => {
      const sharedEmail = loginEmail || regEmail || forgotEmail;
      if (sharedEmail) {
        if (!loginEmail) setLoginEmail(sharedEmail);
        if (!regEmail) setRegEmail(sharedEmail);
        if (!forgotEmail) setForgotEmail(sharedEmail);
      }
      setTab(next);
      setAlert(null);
      setFieldErrors({});
      setForgotMessage(null);
    },
    [forgotEmail, loginEmail, regEmail],
  );

  // Interactive Time Loupe (1968 sepia <-> 2026 true color)
  const updateWipeFromClientX = useCallback((clientX: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setWipePct(Math.max(0, Math.min(100, pct)));
  }, []);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (draggingRef.current) updateWipeFromClientX(e.clientX);
    };
    const onPointerUp = () => {
      draggingRef.current = false;
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [updateWipeFromClientX]);

  const handleLoupeKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setWipePct((p) => Math.max(0, p - 10));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setWipePct((p) => Math.min(100, p + 10));
    }
  };

  async function handleLoginSubmit(e: FormEvent) {
    e.preventDefault();
    setAlert(null);
    const errors: Record<string, string> = {};
    const trimmedEmail = loginEmail.trim();

    if (!EMAIL_REGEX.test(trimmedEmail)) {
      errors.loginEmail = 'Email chưa đúng định dạng (ví dụ: ten@fawn.vn).';
    }
    if (!loginPassword) {
      errors.loginPassword = 'Vui lòng nhập mật khẩu.';
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setAlert({
        type: 'error',
        title: 'Không thể đăng nhập',
        desc: 'Vui lòng kiểm tra lại email hoặc mật khẩu đã nhập.',
      });
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      const session = await loginRequest({
        email: trimmedEmail,
        password: loginPassword,
        remember_me: rememberMe,
      });
      setCurrentUser(session.user);
      await refreshCart();
      const mergeNotes =
        session.cart_merge_result?.warnings
          ?.map((w) => w.message)
          .join(' ') ?? '';
      setAlert({
        type: 'success',
        title: 'Đăng nhập thành công',
        desc: `Chào mừng ${session.user.full_name} trở lại Fawn Atelier.${mergeNotes ? ` ${mergeNotes}` : ''}`,
      });
      if (returnUrl !== '/login' && returnUrl !== '/register') {
        router.push(returnUrl);
      }
    } catch (err) {
      if (err instanceof AuthApiError) {
        if (err.code === 'AUTH_BRUTE_FORCE_LOCKED' || err.status === 429 || err.status === 423) {
          setAlert({
            type: 'locked',
            title: 'Tài khoản tạm khóa bảo vệ (15 phút)',
            desc: err.message,
          });
        } else if (err.code === 'AUTH_EMAIL_NOT_VERIFIED') {
          setPendingVerifyEmail(trimmedEmail);
          setAlert({
            type: 'error',
            title: 'Tài khoản chưa xác thực Email',
            desc: err.message,
          });
        } else {
          setAlert({
            type: 'error',
            title: 'Đăng nhập không thành công',
            desc: err.message,
          });
        }
      } else {
        setAlert({
          type: 'error',
          title: 'Lỗi kết nối',
          desc: 'Không thể kết nối máy chủ xác thực. Vui lòng thử lại.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRegisterSubmit(e: FormEvent) {
    e.preventDefault();
    setAlert(null);
    const errors: Record<string, string> = {};
    const trimmedName = regName.trim();
    const trimmedEmail = regEmail.trim();

    if (trimmedName.length < 2) {
      errors.regName = 'Vui lòng nhập họ và tên của bạn (tối thiểu 2 ký tự).';
    }
    if (!EMAIL_REGEX.test(trimmedEmail)) {
      errors.regEmail = 'Email chưa đúng định dạng.';
    }
    if (regPassword.length < 10) {
      errors.regPassword = 'Mật khẩu cần tối thiểu 10 ký tự để bảo vệ hồ sơ số đo.';
    }
    if (!regPassword2 || regPassword !== regPassword2) {
      errors.regPassword2 = 'Mật khẩu xác nhận chưa trùng khớp.';
    }
    if (!regTerms) {
      errors.regTerms = 'Bạn cần đồng ý điều khoản thành viên để tiếp tục.';
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setAlert({
        type: 'error',
        title: 'Thông tin chưa hoàn tất',
        desc: 'Vui lòng hoàn thiện các mục được đánh dấu bên dưới.',
      });
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      const result = await registerRequest({
        full_name: trimmedName,
        email: trimmedEmail,
        password: regPassword,
        accept_terms: regTerms,
      });
      setPendingVerifyEmail(result.user.email);
      setResendCooldown(60);
      setAlert({
        type: 'success',
        title: 'Đăng ký thành công · Chờ xác thực Email',
        desc: result.message,
      });
    } catch (err) {
      if (err instanceof AuthApiError) {
        setAlert({
          type: 'error',
          title: 'Không thể tạo tài khoản',
          desc: err.message,
        });
      } else {
        setAlert({
          type: 'error',
          title: 'Lỗi kết nối',
          desc: 'Không thể kết nối máy chủ. Vui lòng thử lại.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResendVerification() {
    if (!pendingVerifyEmail || resendCooldown > 0 || resending) return;
    setResending(true);
    setAlert(null);
    try {
      const res = await resendVerificationRequest(pendingVerifyEmail);
      setResendCooldown(res.cooldown_seconds || 60);
      setAlert({
        type: 'success',
        title: 'Đã gửi lại Email xác thực',
        desc: res.message,
      });
    } catch (err) {
      if (err instanceof AuthApiError) {
        const retrySec = Number(err.details?.[0]?.retry_after_seconds ?? 0);
        if (retrySec > 0) setResendCooldown(retrySec);
        setAlert({
          type: 'error',
          title: 'Chưa thể gửi lại Email',
          desc: err.message,
        });
      } else {
        setAlert({
          type: 'error',
          title: 'Lỗi kết nối',
          desc: 'Không thể gửi lại email xác thực lúc này.',
        });
      }
    } finally {
      setResending(false);
    }
  }

  async function handleForgotSubmit(e: FormEvent) {
    e.preventDefault();
    setAlert(null);
    setForgotMessage(null);
    const trimmedEmail = forgotEmail.trim();
    if (!EMAIL_REGEX.test(trimmedEmail)) {
      setFieldErrors({ forgotEmail: 'Vui lòng nhập đúng địa chỉ email đã đăng ký.' });
      return;
    }
    setFieldErrors({});
    setSubmitting(true);
    try {
      const res = await forgotPasswordRequest(trimmedEmail);
      setForgotMessage(res.message);
    } catch (err) {
      if (err instanceof AuthApiError) {
        setAlert({
          type: 'error',
          title: 'Không thể gửi yêu cầu khôi phục',
          desc: err.message,
        });
      } else {
        setAlert({
          type: 'error',
          title: 'Lỗi kết nối',
          desc: 'Không thể kết nối máy chủ. Vui lòng thử lại.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLogout(allDevices: boolean) {
    setSubmitting(true);
    try {
      await logoutRequest(allDevices);
      setCurrentUser(null);
      setAlert({
        type: 'success',
        title: allDevices ? 'Đã đăng xuất khỏi tất cả thiết bị' : 'Đã đăng xuất',
        desc: 'Phiên đăng nhập đã được thu hồi an toàn.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  const strength = computePasswordStrength(regPassword);
  const tabIndex = tab === 'login' ? 0 : tab === 'register' ? 1 : 2;
  const submitBtnClass = isClassic
    ? 'w-full bg-primary text-on-primary hover:bg-primary-deep py-4 font-label text-label-lg uppercase tracking-widest transition-colors disabled:opacity-50'
    : 'w-full bg-ink text-on-ink hover:bg-muted py-4 font-label text-label-lg uppercase tracking-widest transition-colors disabled:opacity-50';

  return (
    <div
      className={`flex min-h-screen flex-col transition-colors ${
        isClassic ? 'np-paper text-roast' : 'bg-bg text-ink'
      }`}
    >
      {/* Minimal Header Shell (Stitch node_10877815161159965386) */}
      <header
        className={`sticky top-0 z-40 transition-colors ${
          isClassic
            ? 'border-b-4 border-double border-roast bg-foam'
            : 'border-b border-surface bg-bg'
        }`}
      >
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-4 px-6">
          <Link
            href="/"
            className="flex items-center gap-1 font-label text-label-md uppercase text-muted transition-colors hover:text-ink"
          >
            <span>← Quay lại cửa hàng</span>
          </Link>

          <Link href="/" className="flex items-center gap-2">
            {isClassic ? (
              <img
                src="/images/fawn_logo_v7a_heritage_1968.jpg"
                alt="Logo Fawn 1968"
                className="h-9 w-auto border-2 border-roast object-contain"
              />
            ) : (
              <img
                src="/images/fawn_logo_v7b_modern_2026.jpg"
                alt="Logo Fawn 2026"
                className="h-8 w-auto border border-ink/20 object-contain"
              />
            )}
            <span
              className={`text-title-md uppercase tracking-widest ${
                isClassic ? 'font-display text-roast' : 'font-headline text-ink'
              }`}
            >
              FAWN
            </span>
          </Link>

          <button
            type="button"
            onClick={() => switchEra(isClassic ? 'modern' : 'classic')}
            className="font-label text-label-md uppercase text-primary transition-colors hover:text-primary-deep"
          >
            {isClassic ? '2026 FLAGSHIP →' : 'BÁO 1968 →'}
          </button>
        </div>
      </header>

      {/* Main Split-Screen Auth */}
      <main className="grid flex-1 grid-cols-1 pb-20 lg:grid-cols-12 lg:pb-0">
        {/* LEFT COLUMN (6 cols): Interactive Split-Wipe Time Loupe */}
        <section
          ref={stageRef}
          tabIndex={0}
          role="slider"
          aria-label="So sánh thời trang Fawn 1968 và 2026"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(wipePct)}
          onKeyDown={handleLoupeKeyDown}
          onPointerDown={(e) => {
            draggingRef.current = true;
            updateWipeFromClientX(e.clientX);
          }}
          onMouseMove={(e) => {
            if (!draggingRef.current) updateWipeFromClientX(e.clientX);
          }}
          className="relative min-h-[380px] cursor-ew-resize select-none overflow-hidden bg-ink lg:col-span-6 lg:min-h-[720px]"
        >
          {/* Base Layer: 1968 Sepia / Newsprint */}
          <img
            src="/images/look_blazer_sand.jpg"
            alt="Blazer Dạ Cát — Phiên bản Báo In 1968"
            className="newsprint pointer-events-none absolute inset-0 h-full w-full object-cover object-top"
          />

          {/* Reveal Layer: 2026 True Color Flagship */}
          <div
            className="pointer-events-none absolute inset-0 overflow-hidden"
            style={{ clipPath: `inset(0 ${100 - wipePct}% 0 0)` }}
          >
            <img
              src="/images/look_blazer_sand.jpg"
              alt="Blazer Dạ Cát — Phiên bản Flagship 2026"
              className="absolute inset-0 h-full w-full object-cover object-top"
            />
          </div>

          {/* Bottom Scrim for High-Contrast Editorial Copy */}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-ink/95 via-ink/55 to-ink/10" />

          {/* Split-Wipe Vertical Hairline & Handle */}
          <div
            className="pointer-events-none absolute bottom-0 top-0 z-20 w-px bg-bg"
            style={{ left: `${wipePct}%` }}
          >
            <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap border border-bg bg-ink px-2 py-1 font-mono text-label-md uppercase tracking-widest text-on-ink">
              68 | 26
            </div>
          </div>

          {/* Top-Left Hint Pill */}
          <div className="pointer-events-none absolute left-6 top-6 z-20 flex items-center gap-2 border border-on-ink/25 bg-ink/85 px-4 py-1 text-on-ink">
            <span className="font-mono text-[11px] uppercase tracking-widest">
              Rê hoặc kéo để soi 1968 ↔ 2026
            </span>
          </div>

          {/* Bottom Editorial Caption */}
          <div className="pointer-events-none relative z-10 flex h-full flex-col justify-end p-8 lg:p-12">
            <div className="flex max-w-lg flex-col gap-2">
              <div className="flex items-center gap-4">
                <span className="font-label text-label-md uppercase tracking-widest text-on-ink">
                  ATELIER FAWN
                </span>
                <span className="tabular-price font-mono text-label-md text-on-ink">
                  1968 — 2026
                </span>
              </div>
              <h1 className="vi-reveal-safe font-display text-display-lg-mobile leading-tight text-on-ink lg:text-display-lg">
                {isClassic
                  ? 'Sổ Thân Chủ & Thẻ Hội Viên 1968'
                  : 'Nghệ thuật may đo vượt thời gian'}
              </h1>
              <p className="max-w-prose font-body text-body-md text-on-ink/90">
                Lưu giữ số đo cá nhân tại Sài Gòn, đồng bộ giỏ hàng xuyên thiết bị và đón nhận phụ trương di sản mỗi mùa.
              </p>
            </div>
          </div>
        </section>

        {/* RIGHT COLUMN (6 cols): Quiet-Luxury 3-Mode Auth Form */}
        <section
          className={`flex flex-col justify-between px-6 py-10 transition-colors lg:col-span-6 lg:px-16 lg:py-14 ${
            isClassic ? 'np-paper' : 'bg-bg'
          }`}
        >
          <div className="mx-auto my-auto flex w-full max-w-md flex-col gap-6">
            {/* Active Session Card when logged in */}
            {currentUser && (
              <div
                className={`border p-5 ${
                  isClassic
                    ? 'border-roast bg-foam'
                    : 'border-ink/20 bg-surface'
                }`}
              >
                <p className="font-label text-label-md uppercase tracking-widest text-subtle">
                  Phiên đang hoạt động
                </p>
                <p className="mt-1 font-headline text-title-md text-ink">
                  {currentUser.full_name}
                </p>
                <p className="font-mono text-label-md text-muted">
                  {currentUser.email} · {currentUser.roles.join(', ')}
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Link
                    href="/account"
                    className="border border-ink bg-ink px-4 py-2 font-label text-label-md uppercase tracking-widest text-on-ink transition-colors hover:bg-muted"
                  >
                    Tài khoản &amp; Hồ sơ
                  </Link>
                  <Link
                    href="/catalog"
                    className="border border-ink/30 px-4 py-2 font-label text-label-md uppercase tracking-widest text-ink transition-colors hover:bg-bg"
                  >
                    Khám phá danh mục
                  </Link>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleLogout(false)}
                    className="border border-ink/30 px-4 py-2 font-label text-label-md uppercase tracking-widest text-ink transition-colors hover:bg-bg"
                  >
                    Đăng xuất
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleLogout(true)}
                    className="border border-primary px-4 py-2 font-label text-label-md uppercase tracking-widest text-primary transition-colors hover:bg-primary hover:text-on-primary"
                  >
                    Đăng xuất tất cả
                  </button>
                </div>
              </div>
            )}

            {/* Sliding Underline Tab Bar */}
            <div className="relative border-b border-ink/15" role="tablist" aria-label="Chế độ tài khoản">
              <div className="grid grid-cols-3">
                {(['login', 'register', 'forgot'] as const).map((mode) => {
                  const active = tab === mode;
                  const label =
                    mode === 'login'
                      ? 'Đăng nhập'
                      : mode === 'register'
                        ? 'Đăng ký'
                        : 'Quên mật khẩu';
                  return (
                    <button
                      key={mode}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => handleSelectTab(mode)}
                      className={`pb-2 text-center font-label text-label-md uppercase tracking-widest transition-colors ${
                        active ? 'text-ink' : 'text-subtle hover:text-ink'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <div
                className={`absolute bottom-0 left-0 h-0.5 transition-transform duration-300 ease-editorial ${
                  isClassic ? 'bg-primary' : 'bg-ink'
                }`}
                style={{
                  width: '33.3333%',
                  transform: `translateX(${tabIndex * 100}%)`,
                }}
              />
            </div>

            {/* Inline Alert Banner */}
            {alert && (
              <div
                role="alert"
                className={`border p-4 ${
                  alert.type === 'success'
                    ? 'border-ink bg-surface text-ink'
                    : 'border-primary bg-foam text-primary'
                }`}
              >
                <p className="font-label text-label-md uppercase tracking-widest">
                  {alert.title}
                </p>
                <p className="mt-1 font-body text-body-md">{alert.desc}</p>
                {pendingVerifyEmail && (
                  <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-ink/15 pt-3">
                    <span className="font-mono text-[11px] text-muted">
                      {pendingVerifyEmail}
                    </span>
                    <button
                      type="button"
                      disabled={resendCooldown > 0 || resending}
                      onClick={handleResendVerification}
                      className="border border-ink bg-bg px-3 py-1.5 font-label text-[11px] uppercase tracking-widest text-ink transition-colors hover:bg-ink hover:text-on-ink disabled:opacity-50"
                    >
                      {resending
                        ? 'Đang gửi lại...'
                        : resendCooldown > 0
                          ? `Gửi lại sau ${resendCooldown}s`
                          : 'Gửi lại Email xác thực'}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* MODE 1: ĐĂNG NHẬP */}
            {tab === 'login' && (
              <form onSubmit={handleLoginSubmit} className="flex flex-col gap-5" noValidate>
                <div>
                  <h2
                    className={`text-headline-md ${
                      isClassic ? 'font-display text-roast' : 'font-headline text-ink'
                    }`}
                  >
                    Chào mừng trở lại
                  </h2>
                  <p className="mt-1 font-body text-body-md text-muted">
                    Đăng nhập để truy cập sổ đo Atelier và theo dõi đơn hàng.
                  </p>
                </div>

                {summary.totalQty > 0 && (
                  <div className="border-l-2 border-ink bg-surface px-4 py-2 font-body text-label-md text-muted">
                    Giỏ hàng hiện tại của bạn ({summary.totalQty} sản phẩm) sẽ được{' '}
                    <strong className="font-medium text-ink">giữ nguyên và tự động gộp</strong> sau khi đăng nhập.
                  </div>
                )}

                <div>
                  <label
                    htmlFor="login-email"
                    className="mb-1 block font-label text-label-md uppercase tracking-widest text-subtle"
                  >
                    Email
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="minhthu@fawn.vn"
                    autoComplete="email"
                    className="w-full border-0 border-b border-ink/25 bg-transparent px-0 py-2 font-body text-body-md text-ink focus:border-ink focus:outline-none"
                  />
                  {fieldErrors.loginEmail && (
                    <p className="mt-1 font-body text-label-md text-primary">
                      {fieldErrors.loginEmail}
                    </p>
                  )}
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label
                      htmlFor="login-pass"
                      className="font-label text-label-md uppercase tracking-widest text-subtle"
                    >
                      Mật khẩu
                    </label>
                    <button
                      type="button"
                      onClick={() => handleSelectTab('forgot')}
                      className="font-label text-label-md uppercase text-primary hover:text-primary-deep"
                    >
                      Quên mật khẩu?
                    </button>
                  </div>
                  <div className="relative flex items-center">
                    <input
                      id="login-pass"
                      type={showLoginPass ? 'text' : 'password'}
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      autoComplete="current-password"
                      className="w-full border-0 border-b border-ink/25 bg-transparent py-2 pl-0 pr-10 font-mono text-body-md text-ink focus:border-ink focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPass((v) => !v)}
                      aria-label="Hiện hoặc ẩn mật khẩu"
                      className="absolute right-0 text-muted hover:text-ink"
                    >
                      <EyeIcon open={showLoginPass} />
                    </button>
                  </div>
                  {fieldErrors.loginPassword && (
                    <p className="mt-1 font-body text-label-md text-primary">
                      {fieldErrors.loginPassword}
                    </p>
                  )}
                </div>

                <label className="flex cursor-pointer items-center gap-2 font-body text-label-md text-muted">
                  <input
                    id="login-remember"
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="h-4 w-4 border border-ink/40 accent-ink"
                  />
                  <span>Ghi nhớ đăng nhập (30 ngày)</span>
                </label>

                <button type="submit" disabled={submitting} className={submitBtnClass}>
                  {submitting ? 'Đang xác thực...' : 'Đăng nhập'}
                </button>
              </form>
            )}

            {/* MODE 2: ĐĂNG KÝ */}
            {tab === 'register' && (
              <form onSubmit={handleRegisterSubmit} className="flex flex-col gap-4" noValidate>
                <div>
                  <h2
                    className={`text-headline-md ${
                      isClassic ? 'font-display text-roast' : 'font-headline text-ink'
                    }`}
                  >
                    Mở thẻ hội viên Fawn
                  </h2>
                  <p className="mt-1 font-body text-body-md text-muted">
                    Tạo tài khoản mới để lưu số đo may đo và quản lý danh sách yêu thích.
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="reg-name"
                    className="mb-1 block font-label text-label-md uppercase tracking-widest text-subtle"
                  >
                    Họ và tên
                  </label>
                  <input
                    id="reg-name"
                    type="text"
                    value={regName}
                    onChange={(e) => setRegName(e.target.value)}
                    placeholder="Nguyễn Minh Thư"
                    autoComplete="name"
                    className="w-full border-0 border-b border-ink/25 bg-transparent px-0 py-2 font-body text-body-md text-ink focus:border-ink focus:outline-none"
                  />
                  {fieldErrors.regName && (
                    <p className="mt-1 font-body text-label-md text-primary">
                      {fieldErrors.regName}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="reg-email"
                    className="mb-1 block font-label text-label-md uppercase tracking-widest text-subtle"
                  >
                    Email
                  </label>
                  <input
                    id="reg-email"
                    type="email"
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    placeholder="ten@fawn.vn"
                    autoComplete="email"
                    className="w-full border-0 border-b border-ink/25 bg-transparent px-0 py-2 font-body text-body-md text-ink focus:border-ink focus:outline-none"
                  />
                  {fieldErrors.regEmail && (
                    <p className="mt-1 font-body text-label-md text-primary">
                      {fieldErrors.regEmail}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="reg-pass"
                    className="mb-1 block font-label text-label-md uppercase tracking-widest text-subtle"
                  >
                    Mật khẩu (tối thiểu 10 ký tự)
                  </label>
                  <div className="relative flex items-center">
                    <input
                      id="reg-pass"
                      type={showRegPass ? 'text' : 'password'}
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      placeholder="Ít nhất 10 ký tự, hỗ trợ dán từ trình quản lý mật khẩu"
                      autoComplete="new-password"
                      className="w-full border-0 border-b border-ink/25 bg-transparent py-2 pl-0 pr-10 font-mono text-body-md text-ink focus:border-ink focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowRegPass((v) => !v)}
                      aria-label="Hiện hoặc ẩn mật khẩu"
                      className="absolute right-0 text-muted hover:text-ink"
                    >
                      <EyeIcon open={showRegPass} />
                    </button>
                  </div>
                  {/* 4-segment Password Strength Meter */}
                  <div className="mt-2 flex items-center gap-2">
                    <div className="grid h-1 flex-1 grid-cols-4 gap-1">
                      {[1, 2, 3, 4].map((seg) => {
                        const activeColor =
                          strength.score <= 1
                            ? 'bg-primary'
                            : strength.score === 2
                              ? 'bg-crema'
                              : 'bg-ink';
                        return (
                          <div
                            key={seg}
                            className={`transition-colors ${
                              seg <= strength.score ? activeColor : 'bg-media-bg'
                            }`}
                          />
                        );
                      })}
                    </div>
                    <span className="tabular-price font-mono text-[11px] text-subtle">
                      {strength.label}
                    </span>
                  </div>
                  {fieldErrors.regPassword && (
                    <p className="mt-1 font-body text-label-md text-primary">
                      {fieldErrors.regPassword}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="reg-pass2"
                    className="mb-1 block font-label text-label-md uppercase tracking-widest text-subtle"
                  >
                    Xác nhận mật khẩu
                  </label>
                  <div className="relative flex items-center">
                    <input
                      id="reg-pass2"
                      type={showRegPass2 ? 'text' : 'password'}
                      value={regPassword2}
                      onChange={(e) => setRegPassword2(e.target.value)}
                      placeholder="Nhập lại mật khẩu"
                      autoComplete="new-password"
                      className="w-full border-0 border-b border-ink/25 bg-transparent py-2 pl-0 pr-10 font-mono text-body-md text-ink focus:border-ink focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowRegPass2((v) => !v)}
                      aria-label="Hiện hoặc ẩn mật khẩu xác nhận"
                      className="absolute right-0 text-muted hover:text-ink"
                    >
                      <EyeIcon open={showRegPass2} />
                    </button>
                  </div>
                  {fieldErrors.regPassword2 && (
                    <p className="mt-1 font-body text-label-md text-primary">
                      {fieldErrors.regPassword2}
                    </p>
                  )}
                </div>

                <label className="flex cursor-pointer items-start gap-2 pt-1 font-body text-label-md text-muted">
                  <input
                    id="reg-terms"
                    type="checkbox"
                    checked={regTerms}
                    onChange={(e) => setRegTerms(e.target.checked)}
                    className="mt-0.5 h-4 w-4 border border-ink/40 accent-ink"
                  />
                  <span>Tôi đồng ý với điều khoản thành viên và chính sách bảo mật số đo của Fawn.</span>
                </label>
                {fieldErrors.regTerms && (
                  <p className="font-body text-label-md text-primary">{fieldErrors.regTerms}</p>
                )}

                <button type="submit" disabled={submitting} className={submitBtnClass}>
                  {submitting ? 'Đang tạo tài khoản...' : 'Tạo tài khoản'}
                </button>
              </form>
            )}

            {/* MODE 3: QUÊN MẬT KHẨU */}
            {tab === 'forgot' && (
              <form onSubmit={handleForgotSubmit} className="flex flex-col gap-5" noValidate>
                <div>
                  <h2
                    className={`text-headline-md ${
                      isClassic ? 'font-display text-roast' : 'font-headline text-ink'
                    }`}
                  >
                    Khôi phục mật khẩu
                  </h2>
                  <p className="mt-1 font-body text-body-md text-muted">
                    Nhập email đã đăng ký để nhận liên kết đặt lại mật khẩu có hiệu lực trong 15 phút.
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="forgot-email"
                    className="mb-1 block font-label text-label-md uppercase tracking-widest text-subtle"
                  >
                    Email tài khoản
                  </label>
                  <input
                    id="forgot-email"
                    type="email"
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    placeholder="minhthu@fawn.vn"
                    autoComplete="email"
                    className="w-full border-0 border-b border-ink/25 bg-transparent px-0 py-2 font-body text-body-md text-ink focus:border-ink focus:outline-none"
                  />
                  {fieldErrors.forgotEmail && (
                    <p className="mt-1 font-body text-label-md text-primary">
                      {fieldErrors.forgotEmail}
                    </p>
                  )}
                </div>

                <button type="submit" disabled={submitting} className={submitBtnClass}>
                  {submitting ? 'Đang gửi yêu cầu...' : 'Gửi liên kết đặt lại'}
                </button>

                {forgotMessage && (
                  <div className="border border-ink/25 bg-surface p-4" role="status">
                    <p className="font-label text-label-md uppercase text-ink">
                      Đã gửi yêu cầu khôi phục
                    </p>
                    <p className="mt-1 font-body text-label-md text-muted">
                      {forgotMessage}
                    </p>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => handleSelectTab('login')}
                  className="self-start border-b border-ink pb-0.5 font-label text-label-md uppercase text-ink transition-colors hover:text-primary"
                >
                  ← Quay lại Đăng nhập
                </button>
              </form>
            )}
          </div>

          <footer className="mx-auto mt-8 flex w-full max-w-md flex-wrap items-center justify-between gap-2 border-t border-ink/10 pt-4 font-mono text-label-md text-subtle">
            <span>FAWN ATELIER · 1968–2026</span>
            <Link
              href="/catalog"
              className="font-label uppercase text-ink transition-colors hover:text-primary"
            >
              Xem bộ sưu tập →
            </Link>
          </footer>
        </section>
      </main>

      {/* Persistent Era Switcher Dock */}
      <nav
        aria-label="Chuyển đổi thời đại Fawn"
        className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center border border-on-ink/20 bg-ink text-on-ink"
      >
        <button
          type="button"
          aria-pressed={isClassic}
          onClick={() => switchEra('classic')}
          className={`px-4 py-2 font-label text-label-md uppercase transition-colors ${
            isClassic
              ? 'bg-primary text-on-primary'
              : 'text-on-ink hover:bg-on-ink/10'
          }`}
        >
          1968 · Báo In
        </button>
        <button
          type="button"
          aria-pressed={!isClassic}
          onClick={() => switchEra('modern')}
          className={`px-4 py-2 font-label text-label-md uppercase transition-colors ${
            !isClassic
              ? 'bg-bg text-ink'
              : 'text-on-ink hover:bg-on-ink/10'
          }`}
        >
          2026 · Flagship
        </button>
      </nav>

      <EraTransitionOverlay />
    </div>
  );
}

export function DualEraAuthPage({ initialTab = 'login' }: { initialTab?: AuthTab }) {
  return (
    <StorefrontProvider initialEra="modern">
      <AuthPageInner initialTab={initialTab} />
    </StorefrontProvider>
  );
}
