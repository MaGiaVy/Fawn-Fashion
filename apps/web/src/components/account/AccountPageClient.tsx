'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  AuthApiError,
  changePasswordRequest,
  createAddressRequest,
  deleteAddressRequest,
  fetchAddressesRequest,
  fetchProfileRequest,
  fetchSessionsRequest,
  fetchShippingLocations,
  fetchWishlistRequest,
  logoutRequest,
  removeWishlistItemRequest,
  revokeSessionRequest,
  setDefaultAddressRequest,
  updateAddressRequest,
  updateProfileRequest,
  uploadAvatarFile,
  type ActiveSessionData,
  type GhnAddressMode,
  type ShippingLocationItem,
  type UserAddressData,
  type UserProfileData,
  type WishlistItemData,
} from '@/lib/auth-api';
import { CartDrawer } from '@/components/storefront/CartDrawer';
import { OrderTrackingPanel } from '@/components/shipping/OrderTrackingPanel';
import { NotificationsPanel } from '@/components/account/NotificationsPanel';
import { fetchUnreadNotificationCount } from '@/lib/notifications-api';
import { EraSwitcherDock } from '@/components/storefront/EraSwitcherDock';
import { EraTransitionOverlay } from '@/components/storefront/EraTransitionOverlay';
import {
  StorefrontProvider,
  useStorefront,
} from '@/components/storefront/StorefrontProvider';

type AccountTab =
  | 'profile'
  | 'orders'
  | 'addresses'
  | 'wishlist'
  | 'security'
  | 'notifications';

const TABS: Array<{ id: AccountTab; label: string }> = [
  { id: 'profile', label: 'Hồ sơ cá nhân' },
  { id: 'orders', label: 'Đơn hàng & Vận chuyển' },
  { id: 'addresses', label: 'Sổ địa chỉ (GHN)' },
  { id: 'wishlist', label: 'Yêu thích' },
  { id: 'security', label: 'Bảo mật & Phiên' },
  { id: 'notifications', label: 'Thông báo' },
];

const VN_PHONE_REGEX = /^(03|05|07|08|09)\d{8}$/;

function getInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'FW';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatDateVi(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function formatVnd(amount: number): string {
  return `${new Intl.NumberFormat('vi-VN').format(amount)}₫`;
}

function computePasswordStrength(password: string): {
  score: number;
  label: string;
} {
  const len = password.length;
  if (len === 0) return { score: 0, label: 'Chưa nhập' };
  let score = 1;
  if (len >= 7) score = 2;
  if (len >= 10 && /[0-9]/.test(password)) score = 3;
  if (len >= 10 && /[0-9]/.test(password) && /[A-Z]/.test(password)) score = 4;
  const labels = ['Chưa nhập', 'Yếu', 'Trung bình', 'Đạt chuẩn', 'Rất mạnh'];
  return { score, label: `${len}/10 ký tự · ${labels[score]}` };
}

function AccountPageInner() {
  const router = useRouter();
  const { era, switchEra, summary, setCartOpen } = useStorefront();
  const isClassic = era === 'classic';

  const [activeTab, setActiveTab] = useState<AccountTab>('profile');
  const tabRefs = useRef<Record<AccountTab, HTMLButtonElement | null>>({
    profile: null,
    orders: null,
    addresses: null,
    wishlist: null,
    security: null,
    notifications: null,
  });
  const [indicatorStyle, setIndicatorStyle] = useState({ left: 0, width: 0 });

  // Auth / loading state
  const [loading, setLoading] = useState(true);
  const [unauthenticated, setUnauthenticated] = useState(false);
  const [profile, setProfile] = useState<UserProfileData | null>(null);

  // Profile form state
  const [pfName, setPfName] = useState('');
  const [pfPhone, setPfPhone] = useState('');
  const [pfDob, setPfDob] = useState('');
  const [pfGender, setPfGender] = useState<'' | 'MALE' | 'FEMALE' | 'OTHER'>('');
  const [pfStatus, setPfStatus] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [pfSaving, setPfSaving] = useState(false);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  // Addresses & GHN location state
  const [addressMode, setAddressMode] = useState<GhnAddressMode>('NEW_2_LEVEL');
  const [maxAddresses, setMaxAddresses] = useState(10);
  const [addresses, setAddresses] = useState<UserAddressData[]>([]);
  const [addrFormOpen, setAddrFormOpen] = useState(false);
  const [editingAddrId, setEditingAddrId] = useState<string | null>(null);
  const [afName, setAfName] = useState('');
  const [afPhone, setAfPhone] = useState('');
  const [afProvinceId, setAfProvinceId] = useState<string>('');
  const [afDistrictId, setAfDistrictId] = useState<string>('');
  const [afWardCode, setAfWardCode] = useState<string>('');
  const [afStreet, setAfStreet] = useState('');
  const [afType, setAfType] = useState<'HOME' | 'OFFICE'>('HOME');
  const [afDefault, setAfDefault] = useState(false);
  const [addrStatus, setAddrStatus] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [addrSaving, setAddrSaving] = useState(false);

  const [provinces, setProvinces] = useState<ShippingLocationItem[]>([]);
  const [districts, setDistricts] = useState<ShippingLocationItem[]>([]);
  const [wards, setWards] = useState<ShippingLocationItem[]>([]);

  // Wishlist state
  const [wishlist, setWishlist] = useState<WishlistItemData[]>([]);

  // Security & sessions state
  const [sessions, setSessions] = useState<ActiveSessionData[]>([]);
  const [pwCurrent, setPwCurrent] = useState('');
  const [pwNew, setPwNew] = useState('');
  const [pwConfirm, setPwConfirm] = useState('');
  const [pwStatus, setPwStatus] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [pwSaving, setPwSaving] = useState(false);
  const [confirmLogoutAll, setConfirmLogoutAll] = useState(false);

  // Notifications unread badge (60s visibility-aware polling)
  const [unreadCount, setUnreadCount] = useState(0);
  const [unreadBadge, setUnreadBadge] = useState('0');

  const refreshUnreadCount = useCallback(async () => {
    try {
      const res = await fetchUnreadNotificationCount();
      setUnreadCount(res.unread_count);
      setUnreadBadge(res.display_badge);
    } catch {
      // Ignore transient polling errors
    }
  }, []);

  useEffect(() => {
    if (!profile) return;
    void refreshUnreadCount();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshUnreadCount();
      }
    }, 60_000);
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void refreshUnreadCount();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [profile, refreshUnreadCount]);

  const syncIndicator = useCallback((tab: AccountTab) => {
    const el = tabRefs.current[tab];
    if (!el) return;
    setIndicatorStyle({ left: el.offsetLeft, width: el.offsetWidth });
  }, []);

  useEffect(() => {
    syncIndicator(activeTab);
    const onResize = () => syncIndicator(activeTab);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [activeTab, syncIndicator, profile]);

  const hydrateProfileFields = useCallback((data: UserProfileData) => {
    setProfile(data);
    setPfName(data.full_name);
    setPfPhone(data.phone ?? '');
    setPfDob(data.date_of_birth ?? '');
    setPfGender(data.gender ?? '');
  }, []);

  const loadAccountData = useCallback(async () => {
    setLoading(true);
    setUnauthenticated(false);
    try {
      const me = await fetchProfileRequest();
      hydrateProfileFields(me);

      const [provRes, sessRes] = await Promise.all([
        fetchShippingLocations({ level: 'province' }).catch(() => null),
        fetchSessionsRequest().catch(() => []),
      ]);

      if (provRes) {
        setAddressMode(provRes.address_mode);
        setProvinces(provRes.items);
      }
      setSessions(sessRes);

      // Addresses & wishlist require CUSTOMER role permissions; degrade gracefully for staff accounts
      if (me.permissions.includes('customer.self.read')) {
        const [addrRes, wishRes] = await Promise.all([
          fetchAddressesRequest().catch(() => null),
          fetchWishlistRequest().catch(() => []),
        ]);
        if (addrRes) {
          setAddressMode(addrRes.address_mode);
          setMaxAddresses(addrRes.max_addresses);
          setAddresses(addrRes.items);
        }
        setWishlist(wishRes);
      }
    } catch {
      setUnauthenticated(true);
    } finally {
      setLoading(false);
    }
  }, [hydrateProfileFields]);

  useEffect(() => {
    void loadAccountData();
  }, [loadAccountData]);

  // Cascading GHN location fetches when province/district changes inside address form
  useEffect(() => {
    if (!afProvinceId) {
      setDistricts([]);
      setWards([]);
      return;
    }
    const provId = Number(afProvinceId);
    if (!Number.isInteger(provId) || provId <= 0) return;

    let active = true;
    if (addressMode === 'LEGACY_3_LEVEL') {
      fetchShippingLocations({ level: 'district', province_id: provId })
        .then((res) => {
          if (active) setDistricts(res.items);
        })
        .catch(() => {
          if (active) setDistricts([]);
        });
    } else {
      fetchShippingLocations({ level: 'ward', province_id: provId })
        .then((res) => {
          if (active) setWards(res.items);
        })
        .catch(() => {
          if (active) setWards([]);
        });
    }

    return () => {
      active = false;
    };
  }, [afProvinceId, addressMode]);

  useEffect(() => {
    if (addressMode !== 'LEGACY_3_LEVEL' || !afDistrictId) return;
    const distId = Number(afDistrictId);
    if (!Number.isInteger(distId) || distId <= 0) return;

    let active = true;
    fetchShippingLocations({
      level: 'ward',
      province_id: afProvinceId ? Number(afProvinceId) : undefined,
      district_id: distId,
    })
      .then((res) => {
        if (active) setWards(res.items);
      })
      .catch(() => {
        if (active) setWards([]);
      });
    return () => {
      active = false;
    };
  }, [addressMode, afDistrictId, afProvinceId]);

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    setPfStatus(null);
    const trimmedName = pfName.trim();
    const trimmedPhone = pfPhone.trim();

    if (trimmedName.length < 2) {
      setPfStatus({ type: 'err', text: 'Họ và tên phải có tối thiểu 2 ký tự.' });
      return;
    }
    if (trimmedPhone && !VN_PHONE_REGEX.test(trimmedPhone)) {
      setPfStatus({
        type: 'err',
        text: 'Số điện thoại Việt Nam phải gồm 10 chữ số (03/05/07/08/09).',
      });
      return;
    }

    setPfSaving(true);
    try {
      const updated = await updateProfileRequest({
        full_name: trimmedName,
        phone: trimmedPhone || null,
        date_of_birth: pfDob.trim() || null,
        gender: pfGender || null,
      });
      hydrateProfileFields(updated);
      setPfStatus({ type: 'ok', text: 'Đã cập nhật hồ sơ cá nhân.' });
    } catch (err) {
      setPfStatus({
        type: 'err',
        text:
          err instanceof AuthApiError
            ? err.message
            : 'Không thể cập nhật hồ sơ lúc này.',
      });
    } finally {
      setPfSaving(false);
    }
  }

  async function handleAvatarChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setPfStatus({
        type: 'err',
        text: 'Ảnh đại diện chỉ hỗ trợ định dạng JPG, PNG hoặc WebP.',
      });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setPfStatus({
        type: 'err',
        text: 'Ảnh đại diện vượt quá giới hạn tối đa 5MB.',
      });
      return;
    }

    setAvatarUploading(true);
    setPfStatus(null);
    try {
      const updated = await uploadAvatarFile(file);
      hydrateProfileFields(updated);
      setPfStatus({ type: 'ok', text: 'Đã cập nhật ảnh đại diện Cloudinary.' });
    } catch (err) {
      setPfStatus({
        type: 'err',
        text:
          err instanceof AuthApiError
            ? err.message
            : 'Không thể tải ảnh đại diện lên.',
      });
    } finally {
      setAvatarUploading(false);
    }
  }

  function openNewAddressForm() {
    setEditingAddrId(null);
    setAfName(profile?.full_name ?? '');
    setAfPhone(profile?.phone ?? '');
    setAfProvinceId('');
    setAfDistrictId('');
    setAfWardCode('');
    setAfStreet('');
    setAfType('HOME');
    setAfDefault(addresses.length === 0);
    setAddrStatus(null);
    setAddrFormOpen(true);
  }

  function openEditAddressForm(addr: UserAddressData) {
    setEditingAddrId(addr.id);
    setAfName(addr.recipient_name);
    setAfPhone(addr.recipient_phone);
    setAfProvinceId(String(addr.province_id));
    setAfDistrictId(addr.district_id ? String(addr.district_id) : '');
    setAfWardCode(addr.ward_code);
    setAfStreet(addr.street_address);
    setAfType(addr.address_type);
    setAfDefault(addr.is_default);
    setAddrStatus(null);
    setAddrFormOpen(true);
  }

  async function handleSaveAddress(e: FormEvent) {
    e.preventDefault();
    setAddrStatus(null);

    if (afName.trim().length < 2) {
      setAddrStatus({ type: 'err', text: 'Vui lòng nhập họ tên người nhận.' });
      return;
    }
    if (!VN_PHONE_REGEX.test(afPhone.trim())) {
      setAddrStatus({
        type: 'err',
        text: 'SĐT nhận hàng không hợp lệ (10 chữ số Việt Nam).',
      });
      return;
    }
    if (!afProvinceId || !afWardCode) {
      setAddrStatus({
        type: 'err',
        text: 'Vui lòng chọn đầy đủ Tỉnh/Thành phố và Phường/Xã GHN.',
      });
      return;
    }
    if (addressMode === 'LEGACY_3_LEVEL' && !afDistrictId) {
      setAddrStatus({
        type: 'err',
        text: 'Chế độ 3 cấp yêu cầu chọn Quận/Huyện.',
      });
      return;
    }
    if (afStreet.trim().length < 5) {
      setAddrStatus({
        type: 'err',
        text: 'Vui lòng nhập địa chỉ chi tiết tối thiểu 5 ký tự.',
      });
      return;
    }

    setAddrSaving(true);
    try {
      const payload = {
        recipient_name: afName.trim(),
        recipient_phone: afPhone.trim(),
        province_id: Number(afProvinceId),
        ...(addressMode === 'LEGACY_3_LEVEL'
          ? { district_id: Number(afDistrictId) }
          : {}),
        ward_code: afWardCode,
        street_address: afStreet.trim(),
        address_type: afType,
        is_default: afDefault,
      };

      if (editingAddrId) {
        await updateAddressRequest(editingAddrId, payload);
      } else {
        await createAddressRequest(payload);
      }

      const refreshed = await fetchAddressesRequest();
      setAddresses(refreshed.items);
      setAddressMode(refreshed.address_mode);
      setAddrFormOpen(false);
      setEditingAddrId(null);
      setAddrStatus({
        type: 'ok',
        text: editingAddrId
          ? 'Đã cập nhật địa chỉ giao hàng.'
          : 'Đã thêm địa chỉ giao hàng mới.',
      });
    } catch (err) {
      setAddrStatus({
        type: 'err',
        text:
          err instanceof AuthApiError
            ? err.message
            : 'Không thể lưu địa chỉ lúc này.',
      });
    } finally {
      setAddrSaving(false);
    }
  }

  async function handleSetDefaultAddress(id: string) {
    setAddrStatus(null);
    try {
      await setDefaultAddressRequest(id);
      const refreshed = await fetchAddressesRequest();
      setAddresses(refreshed.items);
    } catch (err) {
      setAddrStatus({
        type: 'err',
        text:
          err instanceof AuthApiError
            ? err.message
            : 'Không thể đặt địa chỉ mặc định.',
      });
    }
  }

  async function handleDeleteAddress(id: string) {
    setAddrStatus(null);
    try {
      await deleteAddressRequest(id);
      const refreshed = await fetchAddressesRequest();
      setAddresses(refreshed.items);
      setAddrStatus({ type: 'ok', text: 'Đã xóa địa chỉ khỏi sổ lưu trữ.' });
    } catch (err) {
      setAddrStatus({
        type: 'err',
        text:
          err instanceof AuthApiError
            ? err.message
            : 'Không thể xóa địa chỉ lúc này.',
      });
    }
  }

  async function handleRemoveWishlist(productId: string) {
    try {
      await removeWishlistItemRequest(productId);
      setWishlist((prev) => prev.filter((item) => item.product_id !== productId));
    } catch {
      // Keep UI consistent
    }
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    setPwStatus(null);
    if (profile?.has_password && !pwCurrent) {
      setPwStatus({ type: 'err', text: 'Vui lòng nhập mật khẩu hiện tại.' });
      return;
    }
    if (pwNew.length < 10) {
      setPwStatus({
        type: 'err',
        text: 'Mật khẩu mới cần tối thiểu 10 ký tự.',
      });
      return;
    }
    if (pwNew !== pwConfirm) {
      setPwStatus({
        type: 'err',
        text: 'Mật khẩu xác nhận không trùng khớp.',
      });
      return;
    }

    setPwSaving(true);
    try {
      await changePasswordRequest({
        ...(profile?.has_password ? { current_password: pwCurrent } : {}),
        new_password: pwNew,
        confirm_password: pwConfirm,
      });
      setPwCurrent('');
      setPwNew('');
      setPwConfirm('');
      const refreshedSessions = await fetchSessionsRequest().catch(() => sessions);
      setSessions(refreshedSessions);
      setPwStatus({
        type: 'ok',
        text: 'Đổi mật khẩu thành công. Các phiên trên thiết bị khác đã được thu hồi.',
      });
    } catch (err) {
      setPwStatus({
        type: 'err',
        text:
          err instanceof AuthApiError
            ? err.message
            : 'Không thể đổi mật khẩu lúc này.',
      });
    } finally {
      setPwSaving(false);
    }
  }

  async function handleRevokeSession(sessionId: string) {
    try {
      await revokeSessionRequest(sessionId);
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
    } catch {
      // Keep current list on error
    }
  }

  async function handleLogout(allDevices: boolean) {
    await logoutRequest(allDevices);
    router.push('/login');
  }

  const pwStrength = computePasswordStrength(pwNew);
  const memberCode = profile
    ? `FAWN-1968-${profile.id.replace(/-/g, '').slice(-4).toUpperCase()}`
    : 'FAWN-1968-0000';

  return (
    <div
      className={`min-h-screen transition-colors ${
        isClassic ? 'np-paper text-roast' : 'bg-bg text-ink'
      }`}
    >
      {/* 2026 HEADER SHELL */}
      {!isClassic && (
        <header className="sticky top-0 z-40 border-b border-surface bg-bg">
          <div className="mx-auto grid h-14 max-w-7xl grid-cols-3 items-center px-6">
            <nav
              className="flex items-center gap-5"
              aria-label="Điều hướng chính 2026"
            >
              <Link
                href="/#md-lookbook"
                className="hidden font-label text-label-md uppercase text-muted transition-colors hover:text-ink md:inline"
              >
                LOOKBOOK
              </Link>
              <Link
                href="/catalog"
                className="font-label text-label-md uppercase text-muted transition-colors hover:text-ink"
              >
                DANH MỤC
              </Link>
              <button
                type="button"
                onClick={() => switchEra('classic')}
                className="hidden font-label text-label-md uppercase text-primary transition-colors hover:text-primary-deep sm:inline"
              >
                BÁO 1968
              </button>
            </nav>

            <Link
              href="/"
              className="flex items-center gap-2 justify-self-center"
            >
              <img
                src="/images/fawn_logo_v7b_modern_2026.jpg"
                alt="Biểu trưng Fawn"
                className="h-8 w-auto border border-ink/20 object-contain"
              />
              <span className="font-headline text-title-md uppercase tracking-widest text-ink">
                FAWN
              </span>
            </Link>

            <div className="flex items-center gap-5 justify-self-end">
              <button
                type="button"
                onClick={() => setActiveTab('notifications')}
                className="inline-flex items-center gap-1.5 whitespace-nowrap font-label text-label-md uppercase text-ink transition-colors hover:text-muted"
                aria-label={`Thông báo (${unreadCount} chưa đọc)`}
              >
                <span>THÔNG BÁO</span>
                {unreadCount > 0 && (
                  <span className="border border-ink bg-ink px-1.5 py-0.5 font-mono text-[10px] leading-none text-on-ink">
                    {unreadBadge}
                  </span>
                )}
              </button>
              <span className="hidden whitespace-nowrap border-b border-ink pb-0.5 font-label text-label-md uppercase text-ink sm:inline">
                TÀI KHOẢN
              </span>
              <button
                type="button"
                onClick={() => setCartOpen(true)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap font-label text-label-md uppercase text-ink transition-colors hover:text-muted"
              >
                <span>GIỎ ({summary.totalQty})</span>
              </button>
            </div>
          </div>
        </header>
      )}

      {/* 1968 HEADER SHELL */}
      {isClassic && (
        <header className="border-b-4 border-double border-roast bg-foam">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
            <Link href="/" className="flex items-center gap-3">
              <img
                src="/images/fawn_logo_v7a_heritage_1968.jpg"
                alt="Logo Fawn 1968"
                className="h-10 w-auto border-2 border-roast object-contain"
              />
              <div>
                <span className="block font-display text-headline-md leading-none text-roast">
                  FAWN
                </span>
                <span className="font-mono text-label-md text-crema">
                  Ấn bản 1968 · Thẻ Khách Hàng Lưu Trữ
                </span>
              </div>
            </Link>
            <div className="flex flex-wrap items-center gap-4">
              <Link
                href="/catalog"
                className="font-label text-label-lg uppercase text-roast hover:text-primary"
              >
                ← Danh mục
              </Link>
              <button
                type="button"
                onClick={() => setCartOpen(true)}
                className="border border-roast bg-cream px-3 py-1 font-label text-label-md uppercase text-roast transition-colors hover:bg-roast hover:text-on-roast"
              >
                HÓA ĐƠN ({summary.totalQty})
              </button>
              <button
                type="button"
                onClick={() => switchEra('modern')}
                className="bg-primary px-4 py-1.5 font-label text-label-lg uppercase text-on-primary"
              >
                2026 Flagship →
              </button>
            </div>
          </div>
        </header>
      )}

      {/* MAIN ACCOUNT DOSSIER */}
      <main className="mx-auto max-w-7xl px-6 pb-32 pt-10">
        {/* Page Title & Quick Sign Out */}
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-ink/15 pb-4">
          <div>
            <nav
              aria-label="Breadcrumb"
              className="mb-1 font-label text-label-md uppercase text-subtle"
            >
              <Link href="/" className="hover:text-ink">
                Trang chủ
              </Link>{' '}
              / <span className="text-ink">Thẻ khách hàng &amp; Hồ sơ</span>
            </nav>
            <p className="mb-1 font-mono text-[11px] uppercase tracking-widest text-subtle">
              ATELIER MEMBER DOSSIER · HỒ SƠ LƯU TRỮ
            </p>
            <h1
              className={`text-headline-lg ${
                isClassic ? 'font-display text-roast' : 'font-headline text-ink'
              }`}
            >
              Tài khoản &amp; Hồ sơ
            </h1>
          </div>
          {profile ? (
            <button
              type="button"
              onClick={() => handleLogout(false)}
              className="border-b border-primary pb-0.5 font-label text-label-md uppercase text-primary hover:text-primary-deep"
            >
              Đăng xuất phiên này →
            </button>
          ) : (
            <Link
              href="/login?returnUrl=/account"
              className="border-b border-primary pb-0.5 font-label text-label-md uppercase text-primary hover:text-primary-deep"
            >
              Đăng nhập tài khoản →
            </Link>
          )}
        </div>

        {loading && (
          <div className="border border-ink/15 bg-surface p-8 font-mono text-label-md text-muted">
            Đang tải thẻ khách hàng lưu trữ...
          </div>
        )}

        {!loading && unauthenticated && (
          <div className="mx-auto max-w-xl border border-ink bg-surface p-8">
            <p className="font-mono text-[11px] uppercase tracking-widest text-subtle">
              YÊU CẦU XÁC THỰC
            </p>
            <h2 className="mt-2 font-headline text-headline-md text-ink">
              Đăng nhập để mở Thẻ Khách Hàng Lưu Trữ
            </h2>
            <p className="mt-2 font-body text-body-md text-muted">
              Quản lý hồ sơ cá nhân, ảnh đại diện, sổ địa chỉ giao hàng chuẩn GHN và các thiết bị đang đăng nhập.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link
                href="/login?returnUrl=/account"
                className="bg-ink px-6 py-3 font-label text-label-md uppercase tracking-widest text-on-ink transition-colors hover:bg-muted"
              >
                Đăng nhập ngay →
              </Link>
              <Link
                href="/register"
                className="border border-ink px-6 py-3 font-label text-label-md uppercase tracking-widest text-ink transition-colors hover:bg-ink hover:text-on-ink"
              >
                Mở thẻ hội viên mới
              </Link>
            </div>
          </div>
        )}

        {!loading && profile && (
          <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
            {/* LEFT COLUMN (4 cols): Editorial Member Dossier Card */}
            <aside className="lg:sticky lg:top-20 lg:col-span-4">
              <div
                className={`flex flex-col gap-5 border p-6 ${
                  isClassic
                    ? 'border-2 border-roast bg-foam'
                    : 'border-ink bg-surface'
                }`}
              >
                <div className="flex items-start justify-between gap-2 border-b border-ink/15 pb-3">
                  <div>
                    <span className="block font-mono text-[11px] uppercase tracking-widest text-subtle">
                      {isClassic
                        ? 'THẺ THÂN CHỦ LƯU TRỮ 1968'
                        : 'STUDIO MEMBER CARD'}
                    </span>
                    <span className="tabular-price font-mono text-[12px] font-semibold text-ink">
                      {memberCode}
                    </span>
                  </div>
                  <span
                    className={`border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-widest ${
                      isClassic
                        ? 'border-primary text-primary'
                        : 'border-ink text-ink'
                    }`}
                  >
                    {profile.email_verified_at ? 'ĐÃ XÁC THỰC' : 'CHỜ XÁC THỰC'}
                  </span>
                </div>

                <div className="flex items-center gap-4">
                  <div className="relative h-16 w-16 shrink-0 overflow-hidden border border-ink bg-bg flex items-center justify-center">
                    {profile.avatar_url ? (
                      <img
                        src={profile.avatar_url}
                        alt={profile.full_name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="font-headline text-headline-md tracking-wider text-ink">
                        {getInitials(profile.full_name)}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <h2 className="truncate font-headline text-title-md text-ink">
                      {profile.full_name}
                    </h2>
                    <p className="truncate font-mono text-[12px] text-muted">
                      {profile.email}
                    </p>
                    <p className="mt-0.5 tabular-price font-mono text-[11px] text-subtle">
                      Tham gia: {formatDateVi(profile.created_at)}
                    </p>
                  </div>
                </div>

                {/* Avatar Upload Control */}
                <div className="flex items-center justify-between gap-2 border-t border-ink/15 pt-3">
                  <span className="font-label text-[11px] uppercase text-subtle">
                    Ảnh đại diện (Cloudinary)
                  </span>
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleAvatarChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={avatarUploading}
                    onClick={() => avatarInputRef.current?.click()}
                    className="border border-ink bg-bg px-3 py-1 font-label text-[11px] uppercase text-ink transition-colors hover:bg-ink hover:text-on-ink disabled:opacity-50"
                  >
                    {avatarUploading ? 'Đang tải...' : 'Đổi ảnh'}
                  </button>
                </div>

                {/* 3 Aligned Tabular Metrics */}
                <div className="grid grid-cols-3 divide-x divide-ink/15 border border-ink/15 bg-bg text-center">
                  <div className="px-1 py-3">
                    <span className="block font-label text-[10px] uppercase text-subtle">
                      Phiên bật
                    </span>
                    <span className="tabular-price font-mono text-title-md font-semibold text-ink">
                      {String(sessions.length).padStart(2, '0')}
                    </span>
                  </div>
                  <div className="px-1 py-3">
                    <span className="block font-label text-[10px] uppercase text-subtle">
                      Đã lưu
                    </span>
                    <span className="tabular-price font-mono text-title-md font-semibold text-ink">
                      {wishlist.length}
                    </span>
                  </div>
                  <div className="px-1 py-3">
                    <span className="block font-label text-[10px] uppercase text-subtle">
                      Địa chỉ
                    </span>
                    <span className="tabular-price font-mono text-title-md font-semibold text-ink">
                      {addresses.length}/{maxAddresses}
                    </span>
                  </div>
                </div>

                <Link
                  href="/catalog"
                  className="w-full border border-ink bg-bg py-2.5 text-center font-label text-label-md uppercase text-ink transition-colors hover:bg-ink hover:text-on-ink"
                >
                  Khám phá Bộ sưu tập Fawn →
                </Link>
              </div>
            </aside>

            {/* RIGHT COLUMN (8 cols): 5-Tab Workspace */}
            <div className="flex min-w-0 flex-col gap-6 lg:col-span-8">
              {/* 5 Navigation Tabs with Sliding Indicator */}
              <div className="relative overflow-x-auto pb-1">
                <div
                  className="relative inline-flex items-center gap-1 border-b border-ink/15"
                  role="tablist"
                  aria-label="Mục quản lý tài khoản"
                >
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute bottom-0 left-0 h-0.5 transition-all duration-300 ease-editorial ${
                      isClassic ? 'bg-primary' : 'bg-ink'
                    }`}
                    style={{
                      transform: `translateX(${indicatorStyle.left}px)`,
                      width: `${indicatorStyle.width}px`,
                    }}
                  />
                  {TABS.map((t) => {
                    const selected = activeTab === t.id;
                    return (
                      <button
                        key={t.id}
                        ref={(el) => {
                          tabRefs.current[t.id] = el;
                        }}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => setActiveTab(t.id)}
                        className={`whitespace-nowrap px-4 py-2 font-label text-label-md uppercase transition-colors ${
                          selected
                            ? 'font-semibold text-ink'
                            : 'text-muted hover:text-ink'
                        }`}
                      >
                        {t.id === 'wishlist'
                          ? `${t.label} (${wishlist.length})`
                          : t.id === 'notifications' && unreadCount > 0
                            ? `${t.label} (${unreadBadge})`
                            : t.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* PANEL 1: HỒ SƠ CÁ NHÂN */}
              {activeTab === 'profile' && (
                <section className="flex flex-col gap-6 border border-ink/15 bg-bg p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink/10 pb-3">
                    <h2 className="font-headline text-headline-md text-ink">
                      Thông tin cá nhân
                    </h2>
                    <span className="font-mono text-[11px] text-subtle">
                      Email đã xác thực · Không thể tự đổi
                    </span>
                  </div>

                  <form
                    onSubmit={handleSaveProfile}
                    className="flex flex-col gap-5"
                    noValidate
                  >
                    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="pf-name"
                          className="mb-1 block font-label text-[11px] uppercase text-subtle"
                        >
                          Họ và tên *
                        </label>
                        <input
                          id="pf-name"
                          type="text"
                          value={pfName}
                          onChange={(e) => setPfName(e.target.value)}
                          className="w-full border border-ink/25 bg-bg px-3 py-2 font-body text-body-md text-ink focus:border-ink focus:outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="pf-phone"
                          className="mb-1 block font-label text-[11px] uppercase text-subtle"
                        >
                          Số điện thoại Việt Nam
                        </label>
                        <input
                          id="pf-phone"
                          type="tel"
                          value={pfPhone}
                          onChange={(e) => setPfPhone(e.target.value)}
                          placeholder="0908412680"
                          className="tabular-price w-full border border-ink/25 bg-bg px-3 py-2 font-mono text-body-md text-ink focus:border-ink focus:outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="pf-dob"
                          className="mb-1 block font-label text-[11px] uppercase text-subtle"
                        >
                          Ngày sinh
                        </label>
                        <input
                          id="pf-dob"
                          type="date"
                          value={pfDob}
                          onChange={(e) => setPfDob(e.target.value)}
                          className="tabular-price w-full border border-ink/25 bg-bg px-3 py-2 font-mono text-body-md text-ink focus:border-ink focus:outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="pf-gender"
                          className="mb-1 block font-label text-[11px] uppercase text-subtle"
                        >
                          Giới tính
                        </label>
                        <select
                          id="pf-gender"
                          value={pfGender}
                          onChange={(e) =>
                            setPfGender(
                              e.target.value as '' | 'MALE' | 'FEMALE' | 'OTHER',
                            )
                          }
                          className="w-full border border-ink/25 bg-bg px-3 py-2 font-body text-body-md text-ink focus:border-ink focus:outline-none"
                        >
                          <option value="">Chưa chọn</option>
                          <option value="FEMALE">Nữ</option>
                          <option value="MALE">Nam</option>
                          <option value="OTHER">Khác</option>
                        </select>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                      {pfStatus && (
                        <span
                          role="status"
                          className={`font-mono text-[12px] ${
                            pfStatus.type === 'err' ? 'text-primary' : 'text-ink'
                          }`}
                        >
                          {pfStatus.text}
                        </span>
                      )}
                      <button
                        type="submit"
                        disabled={pfSaving}
                        className={`ml-auto px-6 py-2.5 font-label text-label-md uppercase transition-colors disabled:opacity-50 ${
                          isClassic
                            ? 'bg-primary text-on-primary hover:bg-primary-deep'
                            : 'bg-ink text-on-ink hover:bg-muted'
                        }`}
                      >
                        {pfSaving ? 'Đang lưu...' : 'Lưu thay đổi'}
                      </button>
                    </div>
                  </form>
                </section>
              )}

              {/* PANEL 2: SỔ ĐỊA CHỈ (GHN MODE-AWARE) */}
              {activeTab === 'addresses' && (
                <section className="flex flex-col gap-6 border border-ink/15 bg-bg p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink/10 pb-3">
                    <div>
                      <h2 className="font-headline text-headline-md text-ink">
                        Sổ địa chỉ GHN (
                        <span className="tabular-price">
                          {addresses.length}/{maxAddresses}
                        </span>
                        )
                      </h2>
                      <p className="font-mono text-[11px] text-subtle">
                        Chế độ địa giới hiện hành:{' '}
                        <strong className="text-ink">{addressMode}</strong>{' '}
                        {addressMode === 'NEW_2_LEVEL'
                          ? '(2 cấp: Tỉnh/TP → Phường/Xã)'
                          : '(3 cấp dự phòng: Tỉnh/TP → Quận/Huyện → Phường/Xã)'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={addresses.length >= maxAddresses}
                      onClick={openNewAddressForm}
                      className="border border-ink px-4 py-1.5 font-label text-label-md uppercase text-ink transition-colors hover:bg-ink hover:text-on-ink disabled:opacity-40"
                    >
                      + Thêm địa chỉ mới
                    </button>
                  </div>

                  {addrStatus && (
                    <div
                      role="status"
                      className={`border p-3 font-mono text-[12px] ${
                        addrStatus.type === 'err'
                          ? 'border-primary bg-foam text-primary'
                          : 'border-ink/20 bg-surface text-ink'
                      }`}
                    >
                      {addrStatus.text}
                    </div>
                  )}

                  {addrFormOpen && (
                    <form
                      onSubmit={handleSaveAddress}
                      className="flex flex-col gap-4 border border-ink bg-surface p-5"
                      noValidate
                    >
                      <div className="flex items-center justify-between border-b border-ink/15 pb-2">
                        <span className="font-label text-label-md font-semibold uppercase text-ink">
                          {editingAddrId
                            ? 'Chỉnh sửa địa chỉ giao nhận'
                            : `Thêm địa chỉ giao nhận (${
                                addressMode === 'NEW_2_LEVEL' ? '2 cấp' : '3 cấp'
                              })`}
                        </span>
                        <button
                          type="button"
                          onClick={() => setAddrFormOpen(false)}
                          className="font-mono text-[11px] text-subtle hover:text-ink"
                        >
                          Đóng ×
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="af-name"
                            className="mb-1 block font-label text-[11px] uppercase text-subtle"
                          >
                            Người nhận *
                          </label>
                          <input
                            id="af-name"
                            type="text"
                            value={afName}
                            onChange={(e) => setAfName(e.target.value)}
                            placeholder="Nguyễn Minh Thư"
                            className="w-full border border-ink/25 bg-bg px-3 py-1.5 font-body text-[13px] text-ink focus:border-ink focus:outline-none"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="af-phone"
                            className="mb-1 block font-label text-[11px] uppercase text-subtle"
                          >
                            SĐT nhận hàng *
                          </label>
                          <input
                            id="af-phone"
                            type="tel"
                            value={afPhone}
                            onChange={(e) => setAfPhone(e.target.value)}
                            placeholder="0908412680"
                            className="w-full border border-ink/25 bg-bg px-3 py-1.5 font-mono text-[13px] text-ink focus:border-ink focus:outline-none"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="af-province"
                            className="mb-1 block font-label text-[11px] uppercase text-subtle"
                          >
                            Tỉnh / Thành phố (Cấp 1) *
                          </label>
                          <select
                            id="af-province"
                            value={afProvinceId}
                            onChange={(e) => {
                              setAfProvinceId(e.target.value);
                              setAfDistrictId('');
                              setAfWardCode('');
                            }}
                            className="w-full border border-ink/25 bg-bg px-3 py-1.5 font-body text-[13px] text-ink focus:border-ink focus:outline-none"
                          >
                            <option value="">-- Chọn Tỉnh / Thành phố --</option>
                            {provinces.map((p) => (
                              <option key={p.id} value={String(p.id)}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        {addressMode === 'LEGACY_3_LEVEL' && (
                          <div>
                            <label
                              htmlFor="af-district"
                              className="mb-1 block font-label text-[11px] uppercase text-subtle"
                            >
                              Quận / Huyện (Cấp 2 · Legacy) *
                            </label>
                            <select
                              id="af-district"
                              value={afDistrictId}
                              onChange={(e) => {
                                setAfDistrictId(e.target.value);
                                setAfWardCode('');
                              }}
                              disabled={!afProvinceId}
                              className="w-full border border-ink/25 bg-bg px-3 py-1.5 font-body text-[13px] text-ink focus:border-ink focus:outline-none disabled:opacity-50"
                            >
                              <option value="">-- Chọn Quận / Huyện --</option>
                              {districts.map((d) => (
                                <option key={d.id} value={String(d.id)}>
                                  {d.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        <div>
                          <label
                            htmlFor="af-ward"
                            className="mb-1 block font-label text-[11px] uppercase text-subtle"
                          >
                            Phường / Xã (
                            {addressMode === 'NEW_2_LEVEL' ? 'Cấp 2' : 'Cấp 3'}) *
                          </label>
                          <select
                            id="af-ward"
                            value={afWardCode}
                            onChange={(e) => setAfWardCode(e.target.value)}
                            disabled={
                              !afProvinceId ||
                              (addressMode === 'LEGACY_3_LEVEL' && !afDistrictId)
                            }
                            className="w-full border border-ink/25 bg-bg px-3 py-1.5 font-body text-[13px] text-ink focus:border-ink focus:outline-none disabled:opacity-50"
                          >
                            <option value="">-- Chọn Phường / Xã --</option>
                            {wards.map((w) => (
                              <option key={w.code} value={String(w.code)}>
                                {w.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor="af-type"
                            className="mb-1 block font-label text-[11px] uppercase text-subtle"
                          >
                            Loại địa chỉ
                          </label>
                          <select
                            id="af-type"
                            value={afType}
                            onChange={(e) =>
                              setAfType(e.target.value as 'HOME' | 'OFFICE')
                            }
                            className="w-full border border-ink/25 bg-bg px-3 py-1.5 font-body text-[13px] text-ink focus:border-ink focus:outline-none"
                          >
                            <option value="HOME">Nhà riêng</option>
                            <option value="OFFICE">Văn phòng / Atelier</option>
                          </select>
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="af-street"
                          className="mb-1 block font-label text-[11px] uppercase text-subtle"
                        >
                          Số nhà, tên đường *
                        </label>
                        <input
                          id="af-street"
                          type="text"
                          value={afStreet}
                          onChange={(e) => setAfStreet(e.target.value)}
                          placeholder="48 Đồng Khởi"
                          className="w-full border border-ink/25 bg-bg px-3 py-1.5 font-body text-[13px] text-ink focus:border-ink focus:outline-none"
                        />
                      </div>

                      <label className="inline-flex cursor-pointer items-center gap-2 font-mono text-[11px] text-muted">
                        <input
                          type="checkbox"
                          checked={afDefault}
                          onChange={(e) => setAfDefault(e.target.checked)}
                          className="h-4 w-4 border border-ink accent-ink"
                        />
                        <span>Đặt làm địa chỉ giao hàng mặc định</span>
                      </label>

                      <div className="flex justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setAddrFormOpen(false)}
                          className="border border-ink/30 px-4 py-1.5 font-label text-[11px] uppercase text-ink"
                        >
                          Hủy
                        </button>
                        <button
                          type="submit"
                          disabled={addrSaving}
                          className="bg-ink px-5 py-1.5 font-label text-[11px] uppercase text-on-ink disabled:opacity-50"
                        >
                          {addrSaving ? 'Đang lưu...' : 'Lưu địa chỉ'}
                        </button>
                      </div>
                    </form>
                  )}

                  {addresses.length === 0 ? (
                    <div className="border border-ink/15 bg-surface p-6 text-center font-body text-body-md text-muted">
                      Bạn chưa lưu địa chỉ giao hàng nào. Hãy thêm địa chỉ đầu tiên để sẵn sàng cho bước thanh toán.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {addresses.map((addr) => (
                        <article
                          key={addr.id}
                          className={`flex flex-col justify-between gap-3 border p-4 ${
                            addr.is_default
                              ? 'border-ink bg-surface'
                              : 'border-ink/15 bg-bg'
                          }`}
                        >
                          <div>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-headline text-title-sm text-ink">
                                {addr.recipient_name}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <span className="border border-ink/30 px-1.5 py-0.5 font-mono text-[10px] uppercase text-muted">
                                  {addr.address_type === 'OFFICE'
                                    ? 'Văn phòng'
                                    : 'Nhà riêng'}
                                </span>
                                {addr.is_default && (
                                  <span className="bg-ink px-1.5 py-0.5 font-mono text-[10px] uppercase text-on-ink">
                                    MẶC ĐỊNH
                                  </span>
                                )}
                              </div>
                            </div>
                            <p className="mt-1 tabular-price font-mono text-[12px] text-muted">
                              {addr.recipient_phone}
                            </p>
                            <p className="mt-2 font-body text-[13px] text-ink">
                              {addr.street_address}
                            </p>
                            <p className="font-body text-[12px] text-subtle">
                              {[
                                addr.ward_name,
                                addr.district_name,
                                addr.province_name,
                              ]
                                .filter(Boolean)
                                .join(', ')}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-3 border-t border-ink/10 pt-2">
                            <button
                              type="button"
                              onClick={() => openEditAddressForm(addr)}
                              className="font-label text-[11px] uppercase text-ink hover:text-primary"
                            >
                              Chỉnh sửa
                            </button>
                            {!addr.is_default && (
                              <button
                                type="button"
                                onClick={() => handleSetDefaultAddress(addr.id)}
                                className="font-label text-[11px] uppercase text-ink hover:text-primary"
                              >
                                Đặt mặc định
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDeleteAddress(addr.id)}
                              className="ml-auto font-label text-[11px] uppercase text-primary hover:text-primary-deep"
                            >
                              Xóa
                            </button>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* PANEL 3: YÊU THÍCH (WISHLIST) */}
              {activeTab === 'wishlist' && (
                <section className="flex flex-col gap-6 border border-ink/15 bg-bg p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink/10 pb-3">
                    <h2 className="font-headline text-headline-md text-ink">
                      Thiết kế đã lưu (
                      <span className="tabular-price">{wishlist.length}</span>)
                    </h2>
                    <Link
                      href="/catalog"
                      className="border-b border-ink pb-0.5 font-label text-label-md uppercase text-ink hover:text-muted"
                    >
                      Khám phá thêm →
                    </Link>
                  </div>

                  {wishlist.length === 0 ? (
                    <p className="font-body text-body-md text-muted">
                      Danh sách yêu thích đang trống. Lưu các thiết kế ưng ý tại trang Danh mục để theo dõi tồn kho.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                      {wishlist.map((item) => (
                        <article
                          key={item.product_id}
                          className="flex flex-col border border-ink/15 bg-bg"
                        >
                          <Link
                            href={`/products/${item.product.slug}`}
                            className="aspect-[3/4] w-full overflow-hidden bg-media-bg"
                          >
                            {item.product.primary_image_url && (
                              <img
                                src={item.product.primary_image_url}
                                alt={item.product.name}
                                className="h-full w-full object-cover"
                              />
                            )}
                          </Link>
                          <div className="flex flex-1 flex-col gap-1 p-3">
                            <Link
                              href={`/products/${item.product.slug}`}
                              className="font-headline text-body-md text-ink hover:underline"
                            >
                              {item.product.name}
                            </Link>
                            <span className="tabular-price font-mono text-[12px] text-ink">
                              {formatVnd(item.product.min_price)}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handleRemoveWishlist(item.product_id)
                              }
                              className="mt-auto pt-2 text-left font-label text-[11px] uppercase text-primary hover:text-primary-deep"
                            >
                              Bỏ lưu
                            </button>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* PANEL 4: BẢO MẬT & PHIÊN */}
              {activeTab === 'security' && (
                <section className="flex flex-col gap-6 border border-ink/15 bg-bg p-6">
                  <div className="border-b border-ink/10 pb-3">
                    <h2 className="font-headline text-headline-md text-ink">
                      Bảo mật &amp; Phiên đăng nhập
                    </h2>
                  </div>

                  {/* Password Change Form */}
                  <form
                    onSubmit={handleChangePassword}
                    className="flex flex-col gap-4 border border-ink/15 bg-surface p-5"
                    noValidate
                  >
                    <span className="font-label text-label-md font-semibold uppercase text-ink">
                      Đổi mật khẩu (tối thiểu 10 ký tự)
                    </span>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                      {profile.has_password && (
                        <div>
                          <label
                            htmlFor="pw-current"
                            className="mb-1 block font-label text-[11px] uppercase text-subtle"
                          >
                            Mật khẩu hiện tại
                          </label>
                          <input
                            id="pw-current"
                            type="password"
                            value={pwCurrent}
                            onChange={(e) => setPwCurrent(e.target.value)}
                            autoComplete="current-password"
                            className="w-full border border-ink/25 bg-bg px-3 py-1.5 font-mono text-[13px] text-ink focus:border-ink focus:outline-none"
                          />
                        </div>
                      )}

                      <div>
                        <label
                          htmlFor="pw-new"
                          className="mb-1 block font-label text-[11px] uppercase text-subtle"
                        >
                          Mật khẩu mới (≥ 10 ký tự)
                        </label>
                        <input
                          id="pw-new"
                          type="password"
                          value={pwNew}
                          onChange={(e) => setPwNew(e.target.value)}
                          autoComplete="new-password"
                          className="w-full border border-ink/25 bg-bg px-3 py-1.5 font-mono text-[13px] text-ink focus:border-ink focus:outline-none"
                        />
                        <div
                          className="mt-1.5 grid grid-cols-4 gap-1"
                          aria-hidden="true"
                        >
                          {[1, 2, 3, 4].map((seg) => (
                            <span
                              key={seg}
                              className={`h-1 ${
                                seg <= pwStrength.score
                                  ? pwStrength.score <= 1
                                    ? 'bg-primary'
                                    : pwStrength.score === 2
                                      ? 'bg-crema'
                                      : 'bg-ink'
                                  : 'bg-media-bg'
                              }`}
                            />
                          ))}
                        </div>
                        <p className="mt-1 font-mono text-[11px] text-subtle">
                          Độ mạnh: {pwStrength.label}
                        </p>
                      </div>

                      <div>
                        <label
                          htmlFor="pw-confirm"
                          className="mb-1 block font-label text-[11px] uppercase text-subtle"
                        >
                          Xác nhận mật khẩu mới
                        </label>
                        <input
                          id="pw-confirm"
                          type="password"
                          value={pwConfirm}
                          onChange={(e) => setPwConfirm(e.target.value)}
                          autoComplete="new-password"
                          className="w-full border border-ink/25 bg-bg px-3 py-1.5 font-mono text-[13px] text-ink focus:border-ink focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      {pwStatus && (
                        <span
                          role="status"
                          className={`font-mono text-[12px] ${
                            pwStatus.type === 'err' ? 'text-primary' : 'text-ink'
                          }`}
                        >
                          {pwStatus.text}
                        </span>
                      )}
                      <button
                        type="submit"
                        disabled={pwSaving}
                        className="ml-auto bg-ink px-5 py-2 font-label text-[11px] uppercase text-on-ink transition-colors hover:bg-muted disabled:opacity-50"
                      >
                        {pwSaving ? 'Đang cập nhật...' : 'Cập nhật mật khẩu'}
                      </button>
                    </div>
                  </form>

                  {/* Google OAuth2 Link Status */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border border-ink/15 p-4">
                    <div>
                      <span className="block font-label text-label-md uppercase text-ink">
                        Liên kết Google OAuth2
                      </span>
                      <span className="font-mono text-[12px] text-muted">
                        {profile.google_linked
                          ? `Đã liên kết với ${profile.email}`
                          : 'Chưa liên kết tài khoản Google'}
                      </span>
                    </div>
                    <span className="border border-ink px-2 py-0.5 font-mono text-[11px] uppercase text-ink">
                      {profile.google_linked ? 'ĐÃ LIÊN KẾT' : 'CHƯA LIÊN KẾT'}
                    </span>
                  </div>

                  {/* Active Sessions */}
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-label text-label-md font-semibold uppercase text-ink">
                        Thiết bị đang đăng nhập ({sessions.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => setConfirmLogoutAll(true)}
                        className="border-b border-primary pb-0.5 font-label text-[11px] uppercase text-primary hover:text-primary-deep"
                      >
                        Đăng xuất tất cả thiết bị
                      </button>
                    </div>

                    {confirmLogoutAll && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border border-primary bg-foam p-3">
                        <span className="font-body text-[13px] text-ink">
                          Thu hồi toàn bộ phiên đăng nhập trên mọi thiết bị?
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleLogout(true)}
                            className="bg-primary px-3 py-1 font-label text-[11px] uppercase text-on-primary"
                          >
                            Xác nhận
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmLogoutAll(false)}
                            className="border border-ink/30 px-3 py-1 font-label text-[11px] uppercase text-ink"
                          >
                            Hủy
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="divide-y divide-ink/10 border border-ink/15">
                      {sessions.map((s) => (
                        <div
                          key={s.id}
                          className="flex flex-wrap items-center justify-between gap-3 p-4"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-body text-[13px] text-ink">
                              {s.user_agent || 'Trình duyệt web'}
                            </p>
                            <p className="tabular-price font-mono text-[11px] text-subtle">
                              IP: {s.ip_address || '—'} · Tạo lúc:{' '}
                              {formatDateVi(s.created_at)}
                            </p>
                          </div>
                          {s.is_current ? (
                            <span className="border border-ink px-2 py-0.5 font-mono text-[10px] uppercase text-ink">
                              THIẾT BỊ HIỆN TẠI
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleRevokeSession(s.id)}
                              className="border border-primary px-3 py-1 font-label text-[11px] uppercase text-primary hover:bg-primary hover:text-on-primary"
                            >
                              Thu hồi
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </section>
              )}

              {/* PANEL: ĐƠN HÀNG & VẬN CHUYỂN */}
              {activeTab === 'orders' && (
                <OrderTrackingPanel isClassic={isClassic} />
              )}

              {/* PANEL 5: THÔNG BÁO */}
              {activeTab === 'notifications' && (
                <NotificationsPanel
                  isClassic={isClassic}
                  onUnreadChange={() => void refreshUnreadCount()}
                />
              )}
            </div>
          </div>
        )}
      </main>

      <EraSwitcherDock />
      <CartDrawer />
      <EraTransitionOverlay />
    </div>
  );
}

export function AccountPageClient() {
  return (
    <StorefrontProvider initialEra="modern">
      <AccountPageInner />
    </StorefrontProvider>
  );
}
