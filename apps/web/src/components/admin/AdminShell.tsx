'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  fetchAdminProducts,
  fetchAdminUsers,
  formatVnd,
  type AdminProductItem,
  type AdminUserItem,
} from '@/lib/admin-api';
import {
  fetchProfileRequest,
  logoutRequest,
  type UserProfileData,
} from '@/lib/auth-api';
import {
  ADMIN_NAV_ITEMS,
  ADMIN_SECTION_LABELS,
  hasAnyPermission,
  hasPermission,
  isStaffAccount,
  type AdminNavItem,
} from './admin-nav';

interface AdminAuthContextValue {
  user: UserProfileData;
  can: (permission: string) => boolean;
  canAny: (permissions: string[]) => boolean;
}

const AdminAuthContext = createContext<AdminAuthContextValue | null>(null);

export function useAdminAuth(): AdminAuthContextValue {
  const ctx = useContext(AdminAuthContext);
  if (!ctx) {
    throw new Error('useAdminAuth must be used inside AdminShell');
  }
  return ctx;
}

interface PaletteEntry {
  key: string;
  label: string;
  meta: string;
  href: string;
  group: 'Phân hệ' | 'Sản phẩm' | 'Người dùng';
}

export function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();

  const [user, setUser] = useState<UserProfileData | null>(null);
  const [authState, setAuthState] = useState<'loading' | 'ready' | 'unauth' | 'forbidden'>('loading');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Command Palette (⌘K / Ctrl+K)
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [paletteActiveIdx, setPaletteActiveIdx] = useState(0);
  const [searchProducts, setSearchProducts] = useState<AdminProductItem[]>([]);
  const [searchUsers, setSearchUsers] = useState<AdminUserItem[]>([]);
  const [searching, setSearching] = useState(false);
  const paletteInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    fetchProfileRequest()
      .then((profile) => {
        if (!active) return;
        if (!isStaffAccount(profile.roles)) {
          setUser(profile);
          setAuthState('forbidden');
          return;
        }
        setUser(profile);
        setAuthState('ready');
      })
      .catch(() => {
        if (!active) return;
        setAuthState('unauth');
      });
    return () => {
      active = false;
    };
  }, []);

  const can = useCallback(
    (perm: string) => (user ? hasPermission(user.roles, user.permissions, perm) : false),
    [user],
  );

  const canAny = useCallback(
    (perms: string[]) =>
      user ? hasAnyPermission(user.roles, user.permissions, perms) : false,
    [user],
  );

  const visibleNavItems = useMemo(
    () =>
      user
        ? ADMIN_NAV_ITEMS.filter((item) =>
            hasAnyPermission(user.roles, user.permissions, item.requiredAnyPermissions),
          )
        : [],
    [user],
  );

  const groupedNav = useMemo(() => {
    const sections: Array<{ key: AdminNavItem['section']; label: string; items: AdminNavItem[] }> = [];
    const order: AdminNavItem['section'][] = ['core', 'catalog', 'governance', 'operations'];
    for (const sec of order) {
      const items = visibleNavItems.filter((item) => item.section === sec);
      if (items.length > 0) {
        sections.push({ key: sec, label: ADMIN_SECTION_LABELS[sec], items });
      }
    }
    return sections;
  }, [visibleNavItems]);

  // Global ⌘K / Ctrl+K listener
  useEffect(() => {
    if (authState !== 'ready') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [authState]);

  useEffect(() => {
    if (paletteOpen) {
      setPaletteQuery('');
      setPaletteActiveIdx(0);
      setSearchProducts([]);
      setSearchUsers([]);
      setTimeout(() => paletteInputRef.current?.focus(), 20);
    }
  }, [paletteOpen]);

  // Debounced live search in Command Palette
  useEffect(() => {
    if (!paletteOpen || !user) return;
    const q = paletteQuery.trim();
    if (q.length < 2) {
      setSearchProducts([]);
      setSearchUsers([]);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      const tasks: Promise<void>[] = [];
      if (can('catalog.read')) {
        tasks.push(
          fetchAdminProducts({ sku: q, limit: 5 })
            .then((res) => {
              if (!cancelled) setSearchProducts(res.items);
            })
            .catch(() => {
              if (!cancelled) setSearchProducts([]);
            }),
        );
      }
      if (canAny(['users.staff.read', 'users.customer.read'])) {
        tasks.push(
          fetchAdminUsers({ q, limit: 5 })
            .then((res) => {
              if (!cancelled) setSearchUsers(res.items);
            })
            .catch(() => {
              if (!cancelled) setSearchUsers([]);
            }),
        );
      }
      Promise.all(tasks).finally(() => {
        if (!cancelled) setSearching(false);
      });
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [paletteOpen, paletteQuery, user, can, canAny]);

  const paletteEntries = useMemo<PaletteEntry[]>(() => {
    const q = paletteQuery.trim().toLowerCase();
    const navMatches: PaletteEntry[] = visibleNavItems
      .filter((item) => {
        if (!q) return true;
        return (
          item.label.toLowerCase().includes(q) ||
          item.href.toLowerCase().includes(q) ||
          item.keywords.some((kw) => kw.includes(q))
        );
      })
      .map((item) => ({
        key: `nav:${item.id}`,
        label: item.label,
        meta: item.href,
        href: item.href,
        group: 'Phân hệ',
      }));

    const prodMatches: PaletteEntry[] = searchProducts.map((p) => ({
      key: `prod:${p.id}`,
      label: `${p.name} (${p.style_code})`,
      meta: `${formatVnd(p.base_price)} · ${p.status}`,
      href: `/admin/products?edit=${encodeURIComponent(p.id)}`,
      group: 'Sản phẩm',
    }));

    const userMatches: PaletteEntry[] = searchUsers.map((u) => ({
      key: `user:${u.id}`,
      label: `${u.full_name} — ${u.email}`,
      meta: `${u.primary_role} · ${u.status}`,
      href: u.primary_role === 'CUSTOMER' ? '/admin/customers' : '/admin/users',
      group: 'Người dùng',
    }));

    return [...navMatches, ...prodMatches, ...userMatches];
  }, [paletteQuery, visibleNavItems, searchProducts, searchUsers]);

  const handlePaletteKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (paletteEntries.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setPaletteActiveIdx((i) => (i + 1) % paletteEntries.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setPaletteActiveIdx((i) => (i - 1 + paletteEntries.length) % paletteEntries.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = paletteEntries[paletteActiveIdx] ?? paletteEntries[0];
      if (target) {
        setPaletteOpen(false);
        router.push(target.href);
      }
    }
  };

  const handleLogout = async () => {
    await logoutRequest(false);
    router.push('/login?returnUrl=/admin');
  };

  if (authState === 'loading') {
    return (
      <div className="min-h-screen bg-bg text-ink flex items-center justify-center font-sans">
        <div className="border border-line bg-surface px-8 py-6 text-center">
          <p className="text-xs uppercase tracking-[0.18em] text-muted">
            FAWN ADMIN · 2026
          </p>
          <p className="mt-2 text-sm text-ink">Đang xác thực phiên quản trị...</p>
        </div>
      </div>
    );
  }

  if (authState === 'unauth') {
    return (
      <div className="min-h-screen bg-bg text-ink flex items-center justify-center px-6 font-sans">
        <div className="w-full max-w-md border border-line bg-surface p-8">
          <p className="text-xs uppercase tracking-[0.18em] text-muted">
            FAWN ADMIN · 2026
          </p>
          <h1 className="mt-2 font-headline text-2xl font-medium tracking-tight text-ink">
            Yêu cầu đăng nhập quản trị
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            Vui lòng đăng nhập bằng tài khoản nhân viên hoặc quản trị viên để truy cập bảng điều khiển Fawn.
          </p>
          <div className="mt-6 flex items-center gap-3">
            <Link
              href={`/login?returnUrl=${encodeURIComponent(pathname || '/admin')}`}
              className="inline-flex items-center justify-center bg-ink px-5 py-2.5 text-xs font-medium uppercase tracking-[0.14em] text-on-ink transition-colors hover:bg-muted"
            >
              Đăng nhập
            </Link>
            <Link
              href="/"
              className="inline-flex items-center justify-center border border-line bg-bg px-5 py-2.5 text-xs font-medium uppercase tracking-[0.14em] text-ink hover:bg-surface"
            >
              Về cửa hàng
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (authState === 'forbidden' || !user) {
    return (
      <div className="min-h-screen bg-bg text-ink flex items-center justify-center px-6 font-sans">
        <div className="w-full max-w-md border border-line bg-surface p-8">
          <p className="text-xs uppercase tracking-[0.18em] text-muted">
            HTTP 403 · AUTH_FORBIDDEN
          </p>
          <h1 className="mt-2 font-headline text-2xl font-medium tracking-tight text-ink">
            Không có quyền truy cập Admin
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            Tài khoản hiện tại không thuộc vai trò quản trị viên hoặc nhân viên vận hành Fawn.
          </p>
          <div className="mt-6 flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center justify-center bg-ink px-5 py-2.5 text-xs font-medium uppercase tracking-[0.14em] text-on-ink"
            >
              Quay lại cửa hàng
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center justify-center border border-line bg-bg px-5 py-2.5 text-xs font-medium uppercase tracking-[0.14em] text-ink"
            >
              Đổi tài khoản
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <AdminAuthContext.Provider value={{ user, can, canAny }}>
      <div className="min-h-screen bg-bg text-ink font-sans">
        {/* Top Bar — 2026 Quiet-Luxury Admin */}
        <header className="sticky top-0 z-30 border-b border-line bg-bg">
          <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-4 px-4 lg:px-7">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => setMobileNavOpen((v) => !v)}
                className="border border-line px-2.5 py-1.5 text-xs uppercase tracking-[0.12em] text-ink lg:hidden"
                aria-label="Mở menu quản trị"
              >
                Menu
              </button>
              <Link href="/admin" className="flex items-center gap-3">
                <Image
                  src="/images/fawn_logo_v7b_modern_2026.jpg"
                  alt="Fawn 2026 Logo"
                  width={108}
                  height={32}
                  className="h-8 w-auto object-contain"
                  priority
                />
                <span className="hidden border-l border-line pl-3 text-[11px] font-medium uppercase tracking-[0.18em] text-muted sm:inline">
                  ADMIN · 2026
                </span>
              </Link>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                className="flex items-center gap-3 border border-line bg-surface px-3.5 py-2 text-xs text-muted transition-colors hover:border-ink hover:text-ink"
                aria-label="Mở Command Palette"
              >
                <span className="hidden sm:inline">Nhảy nhanh phân hệ, SKU, nhân sự...</span>
                <span className="sm:hidden">Tìm nhanh</span>
                <kbd className="border border-line bg-bg px-1.5 py-0.5 font-mono text-[11px] text-ink">
                  ⌘K
                </kbd>
              </button>

              <div className="hidden border-l border-line pl-3 text-right md:block">
                <p className="text-xs font-medium text-ink">{user.full_name}</p>
                <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-muted">
                  {user.roles[0]}
                </p>
              </div>

              <button
                type="button"
                onClick={handleLogout}
                className="border border-line bg-bg px-3 py-2 text-[11px] font-medium uppercase tracking-[0.14em] text-ink transition-colors hover:bg-ink hover:text-on-ink"
              >
                Đăng xuất
              </button>
            </div>
          </div>
        </header>

        {/* Main 1440px Grid */}
        <div className="mx-auto grid max-w-[1440px] grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)]">
          {/* Sidebar (13 RBAC-filtered modules) */}
          <aside
            className={`${
              mobileNavOpen ? 'block' : 'hidden'
            } border-b border-line bg-surface lg:block lg:min-h-[calc(100vh-4rem)] lg:border-b-0 lg:border-r`}
          >
            <nav aria-label="Điều hướng quản trị Fawn" className="p-4">
              {groupedNav.map((section) => (
                <div key={section.key} className="mb-6 last:mb-0">
                  <p className="mb-2 px-2 text-[10px] font-medium uppercase tracking-[0.18em] text-subtle">
                    {section.label}
                  </p>
                  <ul className="space-y-0.5">
                    {section.items.map((item) => {
                      const active =
                        item.href === '/admin'
                          ? pathname === '/admin'
                          : pathname === item.href || pathname.startsWith(`${item.href}/`);
                      return (
                        <li key={item.id}>
                          <Link
                            href={item.href}
                            onClick={() => setMobileNavOpen(false)}
                            className={`flex items-center justify-between px-3 py-2 text-xs transition-colors ${
                              active
                                ? 'bg-ink font-medium text-on-ink'
                                : 'text-ink hover:bg-bg'
                            }`}
                          >
                            <span>{item.label}</span>
                            {item.phase === '11B' && (
                              <span
                                className={`font-mono text-[10px] ${
                                  active ? 'text-on-ink/70' : 'text-subtle'
                                }`}
                              >
                                11B
                              </span>
                            )}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </nav>
          </aside>

          {/* Content Workspace */}
          <main className="min-w-0 bg-bg p-5 lg:p-8">{children}</main>
        </div>

        {/* Command Palette Modal (⌘K / Ctrl+K) */}
        {paletteOpen && (
          <div
            className="fixed inset-0 z-50 flex items-start justify-center bg-ink/40 px-4 pt-20"
            role="dialog"
            aria-modal="true"
            aria-label="Command Palette điều hướng nhanh"
            onClick={() => setPaletteOpen(false)}
          >
            <div
              className="w-full max-w-xl border border-ink bg-bg"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-line px-4 py-3">
                <input
                  ref={paletteInputRef}
                  type="text"
                  value={paletteQuery}
                  onChange={(e) => {
                    setPaletteQuery(e.target.value);
                    setPaletteActiveIdx(0);
                  }}
                  onKeyDown={handlePaletteKeyDown}
                  placeholder="Nhập tên phân hệ, mã SKU, email người dùng..."
                  className="w-full bg-bg text-sm text-ink placeholder:text-subtle focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setPaletteOpen(false)}
                  className="ml-3 border border-line px-2 py-0.5 font-mono text-[11px] text-muted hover:text-ink"
                >
                  ESC
                </button>
              </div>

              <div className="max-h-96 overflow-y-auto divide-y divide-line">
                {searching && (
                  <p className="px-4 py-2.5 text-xs text-muted">
                    Đang tìm kiếm dữ liệu thực tế...
                  </p>
                )}
                {paletteEntries.length === 0 ? (
                  <p className="px-4 py-6 text-center text-xs text-muted">
                    Không tìm thấy kết quả phù hợp trong phạm vi quyền của bạn.
                  </p>
                ) : (
                  paletteEntries.map((entry, idx) => {
                    const selected = idx === paletteActiveIdx;
                    return (
                      <button
                        key={entry.key}
                        type="button"
                        onClick={() => {
                          setPaletteOpen(false);
                          router.push(entry.href);
                        }}
                        onMouseEnter={() => setPaletteActiveIdx(idx)}
                        className={`flex w-full items-center justify-between px-4 py-3 text-left text-xs transition-colors ${
                          selected ? 'bg-ink text-on-ink' : 'bg-bg text-ink hover:bg-surface'
                        }`}
                      >
                        <div className="min-w-0 pr-3">
                          <p className="truncate font-medium">{entry.label}</p>
                          <p
                            className={`truncate font-mono text-[11px] ${
                              selected ? 'text-on-ink/75' : 'text-muted'
                            }`}
                          >
                            {entry.meta}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 border px-1.5 py-0.5 text-[10px] uppercase tracking-[0.12em] ${
                            selected ? 'border-on-ink/40 text-on-ink' : 'border-line text-subtle'
                          }`}
                        >
                          {entry.group}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              <div className="flex items-center justify-between border-t border-line bg-surface px-4 py-2 text-[11px] text-muted">
                <span>↑↓ Di chuyển · Enter Mở</span>
                <span className="font-mono">⌘K / Ctrl+K</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </AdminAuthContext.Provider>
  );
}
