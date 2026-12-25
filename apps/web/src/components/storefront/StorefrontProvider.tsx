'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  addCartItem,
  applyCoupon as applyCouponApi,
  bulkRemoveCartItems,
  changeCartItemVariant,
  fetchCart,
  removeCartItemApi,
  removeCoupon as removeCouponApi,
  updateCartItem,
  type CartData,
} from '@/lib/cart-api';
import {
  fetchProductDetail,
  type ProductDetailData,
  type ProductDetailVariant,
} from '@/lib/catalog-api';
import {
  FREESHIP_THRESHOLD,
  getProductById,
  type CartItem,
  type CartItemMeta,
  type CategoryFilter,
  type Era,
  type ProductSize,
} from '@/lib/storefront-data';

const ERA_STORAGE_KEY = 'fawn_active_era';

export interface FlightItem {
  id: number;
  era: Era;
  productId: string;
  productImg: string;
  size: ProductSize;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  durationMs: number;
}

export interface TransitionState {
  targetEra: Era;
  shutterFlash: boolean;
  preservedCount: number;
}

interface StorefrontContextValue {
  era: Era;
  activeCat: CategoryFilter;
  cart: CartItem[];
  cartData: CartData | null;
  cartLoading: boolean;
  favs: Set<string>;
  cartOpen: boolean;
  quickViewId: string | null;
  toastMsg: string | null;
  dockBumpSeq: number;
  inkStampSeq: number;
  flights: FlightItem[];
  transitionState: TransitionState | null;
  recentlyAddedIds: Record<string, boolean>;
  cartDockRef: RefObject<HTMLButtonElement | null>;
  summary: {
    totalQty: number;
    subtotal: number;
    freeshipProgressPct: number;
    freeshipRemaining: number;
    isFreeshipUnlocked: boolean;
    productDiscount: number;
    shippingDiscount: number;
    estimatedTotal: number;
  };
  setActiveCat: (cat: CategoryFilter) => void;
  setCartOpen: (open: boolean) => void;
  openQuickView: (id: string) => void;
  closeQuickView: () => void;
  toggleFav: (productId: string) => void;
  addToCart: (
    productId: string,
    size?: ProductSize,
    originEl?: HTMLElement | null,
    meta?: Partial<CartItemMeta> & { skuId?: string; quantity?: number },
  ) => void;
  updateCartQty: (index: number, delta: number) => void;
  removeCartItem: (index: number) => void;
  toggleCartLineSelected: (itemId: string, isSelected: boolean) => Promise<void>;
  capCartLineToAvailable: (itemId: string, availableQty: number) => Promise<void>;
  clearInvalidCartLines: () => Promise<void>;
  changeCartVariant: (itemId: string, targetSkuId: string) => Promise<void>;
  switchEra: (target: Era) => void;
  showToast: (msg: string) => void;
  refreshCart: () => Promise<void>;
  applyCouponCode: (code: string) => Promise<void>;
  removeCouponCode: (code?: string) => Promise<void>;
}

const StorefrontContext = createContext<StorefrontContextValue | null>(null);

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function readStoredEra(): Era | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(ERA_STORAGE_KEY);
    return raw === 'classic' || raw === 'modern' ? raw : null;
  } catch {
    return null;
  }
}

function writeStoredEra(next: Era): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(ERA_STORAGE_KEY, next);
  } catch {
    // ignore storage quota/privacy restrictions
  }
}

function pickBestVariant(
  detail: ProductDetailData,
  size: ProductSize,
  preferredColorSlug?: string,
): ProductDetailVariant | null {
  const activeInStock = detail.variants.filter(
    (v) => v.is_active && v.available_qty > 0,
  );
  if (activeInStock.length === 0) return null;

  const hasSize = (v: ProductDetailVariant) =>
    v.attributes.some(
      (a) =>
        a.attribute_code === 'size' &&
        a.value.toLowerCase() === size.toLowerCase(),
    );
  const hasColor = (v: ProductDetailVariant) =>
    preferredColorSlug
      ? v.attributes.some(
          (a) =>
            a.attribute_code === 'color' &&
            a.slug.toLowerCase() === preferredColorSlug.toLowerCase(),
        )
      : false;

  if (preferredColorSlug) {
    const exactBoth = activeInStock.find((v) => hasColor(v) && hasSize(v));
    if (exactBoth) return exactBoth;
    const colorOnly = activeInStock.find((v) => hasColor(v));
    if (colorOnly) return colorOnly;
  }

  const bySize = activeInStock.find((v) => hasSize(v));
  if (bySize) return bySize;

  const defaultVar = activeInStock.find((v) => v.is_default);
  return defaultVar ?? activeInStock[0] ?? null;
}

function mapCartDataToItems(data: CartData | null): CartItem[] {
  if (!data) return [];
  return data.items.map((line) => {
    const safeLabel = line.variant_label || 'Mặc định';
    return {
      productId: line.product_id,
      size: ((safeLabel.split('/').pop()?.trim() as ProductSize) || 'M') as ProductSize,
      qty: line.quantity,
      name: line.product_name,
      price: line.current_price,
      img: line.thumbnail_url ?? '/images/look_blazer_sand.jpg',
      sku: line.sku,
      variantLabel: safeLabel,
    };
  });
}

function computeSummaryFromCartData(data: CartData | null) {
  const subtotal = data?.summary.subtotal ?? 0;
  const productDiscount = data?.summary.product_discount ?? 0;
  const shippingDiscount = data?.summary.shipping_discount ?? 0;
  const estimatedTotal = data?.summary.estimated_total ?? 0;
  const totalQty =
    data?.items.reduce((s, i) => s + i.quantity, 0) ??
    data?.summary.selected_total_qty ??
    0;
  const freeshipRemaining = Math.max(0, FREESHIP_THRESHOLD - subtotal);
  const freeshipProgressPct = Math.min(
    100,
    Math.round((subtotal / FREESHIP_THRESHOLD) * 100),
  );
  return {
    totalQty,
    subtotal,
    freeshipProgressPct,
    freeshipRemaining,
    isFreeshipUnlocked: subtotal >= FREESHIP_THRESHOLD,
    productDiscount,
    shippingDiscount,
    estimatedTotal,
  };
}

export function StorefrontProvider({
  initialEra = 'modern',
  children,
}: {
  initialEra?: Era;
  children: ReactNode;
}) {
  const [era, setEra] = useState<Era>(initialEra);
  const [activeCat, setActiveCat] = useState<CategoryFilter>('all');
  const [cartData, setCartData] = useState<CartData | null>(null);
  const [cartLoading, setCartLoading] = useState(false);
  const [favs, setFavs] = useState<Set<string>>(() => new Set(['p1']));
  const [cartOpen, setCartOpen] = useState(false);
  const [quickViewId, setQuickViewId] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [dockBumpSeq, setDockBumpSeq] = useState(0);
  const [inkStampSeq, setInkStampSeq] = useState(0);
  const [flights, setFlights] = useState<FlightItem[]>([]);
  const [transitionState, setTransitionState] =
    useState<TransitionState | null>(null);
  const [recentlyAddedIds, setRecentlyAddedIds] = useState<
    Record<string, boolean>
  >({});

  const cartDockRef = useRef<HTMLButtonElement | null>(null);
  const flightIdRef = useRef(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const transitionTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const addedTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map(),
  );
  const detailCacheRef = useRef<Map<string, ProductDetailData>>(new Map());

  const cart = useMemo(() => mapCartDataToItems(cartData), [cartData]);
  const summary = useMemo(
    () => computeSummaryFromCartData(cartData),
    [cartData],
  );

  // Sync Era across page navigations (1968 <-> 2026) when URL has no explicit ?era= param
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const urlEra = new URLSearchParams(window.location.search).get('era');
    if (urlEra === '1968' || urlEra === 'classic') {
      setEra('classic');
      writeStoredEra('classic');
      return;
    }
    if (urlEra === '2026' || urlEra === 'modern') {
      setEra('modern');
      writeStoredEra('modern');
      return;
    }
    const stored = readStoredEra();
    if (stored) {
      setEra(stored);
    } else {
      writeStoredEra(initialEra);
    }
  }, [initialEra]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 2600);
  }, []);

  const refreshCart = useCallback(async () => {
    try {
      setCartLoading(true);
      const data = await fetchCart();
      setCartData(data);
    } catch {
      // Keep existing cart on transient failures.
    } finally {
      setCartLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshCart();
  }, [refreshCart]);

  useEffect(() => {
    const timers = transitionTimersRef.current;
    const addedTimers = addedTimersRef.current;
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      timers.forEach((t) => clearTimeout(t));
      addedTimers.forEach((t) => clearTimeout(t));
      addedTimers.clear();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCartOpen(false);
        setQuickViewId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const toggleFav = useCallback(
    (productId: string) => {
      setFavs((prev) => {
        const next = new Set(prev);
        const existed = next.has(productId);
        if (existed) next.delete(productId);
        else next.add(productId);
        showToast(
          existed
            ? 'Đã bỏ khỏi danh sách yêu thích'
            : 'Đã lưu vào danh sách yêu thích',
        );
        return next;
      });
    },
    [showToast],
  );

  const resolveSkuForQuickAdd = useCallback(
    async (
      slug: string,
      size: ProductSize,
      preferredColorSlug?: string,
    ): Promise<{ skuId: string; variantLabel: string } | null> => {
      let detail = detailCacheRef.current.get(slug) ?? null;
      if (!detail) {
        detail = await fetchProductDetail(slug);
        if (detail) detailCacheRef.current.set(slug, detail);
      }
      if (!detail) return null;
      const picked = pickBestVariant(detail, size, preferredColorSlug);
      if (!picked) return null;
      return { skuId: picked.id, variantLabel: picked.variant_label };
    },
    [],
  );

  const addToCart = useCallback(
    (
      productId: string,
      size: ProductSize = 'M',
      originEl?: HTMLElement | null,
      meta?: Partial<CartItemMeta> & { skuId?: string; quantity?: number },
    ) => {
      const product = getProductById(productId);
      const resolvedName = meta?.name ?? product?.name ?? 'Sản phẩm';
      const resolvedImg =
        meta?.img ?? product?.img ?? '/images/look_blazer_sand.jpg';
      const resolvedSlug = meta?.slug ?? product?.slug;
      const preferredColor =
        meta?.preferredColorSlug ?? product?.preferredColorSlug;

      if (!meta?.skuId && !resolvedSlug) {
        showToast('Vui lòng chọn màu/size tại trang sản phẩm để thêm vào giỏ.');
        return;
      }

      const prevTimer = addedTimersRef.current.get(productId);
      if (prevTimer) clearTimeout(prevTimer);
      setRecentlyAddedIds((prev) => ({ ...prev, [productId]: true }));
      const timer = setTimeout(() => {
        addedTimersRef.current.delete(productId);
        setRecentlyAddedIds((prev) => {
          const next = { ...prev };
          delete next[productId];
          return next;
        });
      }, 1600);
      addedTimersRef.current.set(productId, timer);

      const reduced = prefersReducedMotion();
      const dockRect = cartDockRef.current?.getBoundingClientRect();

      const doAdd = async () => {
        try {
          let targetSkuId = meta?.skuId;
          let targetLabel = meta?.variantLabel ?? `Size ${size}`;
          if (!targetSkuId && resolvedSlug) {
            const resolved = await resolveSkuForQuickAdd(
              resolvedSlug,
              size,
              preferredColor,
            );
            if (!resolved) {
              showToast('Sản phẩm hiện đã hết hàng hoặc chưa mở bán.');
              return;
            }
            targetSkuId = resolved.skuId;
            targetLabel = resolved.variantLabel;
          }
          if (!targetSkuId) return;

          const next = await addCartItem({
            sku_id: targetSkuId,
            quantity: meta?.quantity ?? 1,
          });
          setCartData(next);
          setDockBumpSeq((n) => n + 1);
          if (era === 'classic') setInkStampSeq((n) => n + 1);
          if (reduced || !dockRect) {
            showToast(`Đã thêm ${resolvedName} (${targetLabel})`);
          }
        } catch (err: unknown) {
          const message =
            err instanceof Error
              ? err.message
              : 'Không thể thêm sản phẩm vào giỏ hàng.';
          showToast(message);
        }
      };

      if (reduced || !dockRect) {
        void doAdd();
        return;
      }

      const originRect = originEl?.getBoundingClientRect();
      const startX = originRect
        ? originRect.left + originRect.width / 2
        : window.innerWidth / 2;
      const startY = originRect
        ? originRect.top + originRect.height / 2
        : window.innerHeight * 0.45;
      const endX = dockRect.left + dockRect.width / 2;
      const endY = dockRect.top + dockRect.height / 2;
      const id = ++flightIdRef.current;
      const durationMs = era === 'classic' ? 1350 : 1100;
      const flightEra = era;

      setFlights((prev) => [
        ...prev,
        {
          id,
          era: flightEra,
          productId,
          productImg: resolvedImg,
          size,
          startX,
          startY,
          endX,
          endY,
          durationMs,
        },
      ]);

      setTimeout(() => {
        void doAdd();
        setFlights((prev) => prev.filter((f) => f.id !== id));
      }, durationMs);
    },
    [era, resolveSkuForQuickAdd, showToast],
  );

  const updateCartQty = useCallback(
    (index: number, delta: number) => {
      const line = cartData?.items[index];
      if (!line) return;
      const nextQty = line.quantity + delta;
      void (async () => {
        try {
          const next = await updateCartItem(line.id, { quantity: nextQty });
          setCartData(next);
        } catch (err: unknown) {
          const message =
            err instanceof Error
              ? err.message
              : 'Không thể cập nhật số lượng.';
          showToast(message);
          void refreshCart();
        }
      })();
    },
    [cartData, refreshCart, showToast],
  );

  const removeCartItem = useCallback(
    (index: number) => {
      const line = cartData?.items[index];
      if (!line) return;
      void (async () => {
        try {
          const next = await removeCartItemApi(line.id);
          setCartData(next);
        } catch (err: unknown) {
          const message =
            err instanceof Error
              ? err.message
              : 'Không thể xóa sản phẩm khỏi giỏ.';
          showToast(message);
          void refreshCart();
        }
      })();
    },
    [cartData, refreshCart, showToast],
  );

  const toggleCartLineSelected = useCallback(
    async (itemId: string, isSelected: boolean) => {
      try {
        const next = await updateCartItem(itemId, { is_selected: isSelected });
        setCartData(next);
      } catch (err: unknown) {
        const message =
          err instanceof Error ? err.message : 'Không thể cập nhật lựa chọn.';
        showToast(message);
      }
    },
    [showToast],
  );

  const capCartLineToAvailable = useCallback(
    async (itemId: string, availableQty: number) => {
      try {
        const next = await updateCartItem(itemId, {
          quantity: Math.max(0, availableQty),
          is_selected: availableQty > 0,
        });
        setCartData(next);
        showToast(`Đã điều chỉnh số lượng về ${availableQty}.`);
      } catch (err: unknown) {
        const message =
          err instanceof Error ? err.message : 'Không thể điều chỉnh số lượng.';
        showToast(message);
      }
    },
    [showToast],
  );

  const clearInvalidCartLines = useCallback(async () => {
    try {
      const next = await bulkRemoveCartItems({ invalid_only: true });
      setCartData(next);
      showToast('Đã dọn các sản phẩm hết hàng / ngừng bán.');
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Không thể dọn giỏ hàng.';
      showToast(message);
    }
  }, [showToast]);

  const changeCartVariant = useCallback(
    async (itemId: string, targetSkuId: string) => {
      try {
        const next = await changeCartItemVariant(itemId, targetSkuId);
        setCartData(next);
        showToast('Đã cập nhật phân loại sản phẩm.');
      } catch (err: unknown) {
        const message =
          err instanceof Error
            ? err.message
            : 'Không thể đổi phân loại sản phẩm.';
        showToast(message);
      }
    },
    [showToast],
  );

  const applyCouponCode = useCallback(
    async (code: string) => {
      try {
        const next = await applyCouponApi(code.trim());
        setCartData(next);
        showToast(`Đã áp dụng mã ${code.trim().toUpperCase()}.`);
      } catch (err: unknown) {
        const message =
          err instanceof Error
            ? err.message
            : 'Không thể áp dụng mã giảm giá.';
        showToast(message);
      }
    },
    [showToast],
  );

  const removeCouponCode = useCallback(
    async (code?: string) => {
      try {
        const next = await removeCouponApi(code);
        setCartData(next);
        showToast(code ? `Đã gỡ mã ${code}.` : 'Đã gỡ mã giảm giá.');
      } catch (err: unknown) {
        const message =
          err instanceof Error ? err.message : 'Không thể gỡ mã giảm giá.';
        showToast(message);
      }
    },
    [showToast],
  );

  const switchEra = useCallback(
    (target: Era) => {
      if (target === era || transitionState) return;
      setCartOpen(false);
      setQuickViewId(null);
      writeStoredEra(target);

      if (prefersReducedMotion()) {
        setEra(target);
        window.scrollTo({ top: 0 });
        return;
      }

      const preservedCount = summary.totalQty;
      transitionTimersRef.current.forEach((t) => clearTimeout(t));
      transitionTimersRef.current = [];

      if (target === 'classic') {
        setTransitionState({
          targetEra: 'classic',
          shutterFlash: false,
          preservedCount,
        });
        const t1 = setTimeout(() => {
          setEra('classic');
          window.scrollTo({ top: 0 });
        }, 520);
        const t2 = setTimeout(() => {
          setTransitionState(null);
        }, 1060);
        transitionTimersRef.current.push(t1, t2);
      } else {
        setTransitionState({
          targetEra: 'modern',
          shutterFlash: false,
          preservedCount,
        });
        const t1 = setTimeout(() => {
          setTransitionState((prev) =>
            prev ? { ...prev, shutterFlash: true } : null,
          );
        }, 380);
        const t2 = setTimeout(() => {
          setEra('modern');
          window.scrollTo({ top: 0 });
          setTransitionState((prev) =>
            prev ? { ...prev, shutterFlash: false } : null,
          );
        }, 520);
        const t3 = setTimeout(() => {
          setTransitionState(null);
        }, 860);
        transitionTimersRef.current.push(t1, t2, t3);
      }
    },
    [era, summary.totalQty, transitionState],
  );

  const openQuickView = useCallback((id: string) => setQuickViewId(id), []);
  const closeQuickView = useCallback(() => setQuickViewId(null), []);

  const value = useMemo<StorefrontContextValue>(
    () => ({
      era,
      activeCat,
      cart,
      cartData,
      cartLoading,
      favs,
      cartOpen,
      quickViewId,
      toastMsg,
      dockBumpSeq,
      inkStampSeq,
      flights,
      transitionState,
      recentlyAddedIds,
      cartDockRef,
      summary,
      setActiveCat,
      setCartOpen,
      openQuickView,
      closeQuickView,
      toggleFav,
      addToCart,
      updateCartQty,
      removeCartItem,
      toggleCartLineSelected,
      capCartLineToAvailable,
      clearInvalidCartLines,
      changeCartVariant,
      switchEra,
      showToast,
      refreshCart,
      applyCouponCode,
      removeCouponCode,
    }),
    [
      era,
      activeCat,
      cart,
      cartData,
      cartLoading,
      favs,
      cartOpen,
      quickViewId,
      toastMsg,
      dockBumpSeq,
      inkStampSeq,
      flights,
      transitionState,
      recentlyAddedIds,
      summary,
      openQuickView,
      closeQuickView,
      toggleFav,
      addToCart,
      updateCartQty,
      removeCartItem,
      toggleCartLineSelected,
      capCartLineToAvailable,
      clearInvalidCartLines,
      changeCartVariant,
      switchEra,
      showToast,
      refreshCart,
      applyCouponCode,
      removeCouponCode,
    ],
  );

  return (
    <StorefrontContext.Provider value={value}>
      {children}
    </StorefrontContext.Provider>
  );
}

export function useStorefront(): StorefrontContextValue {
  const ctx = useContext(StorefrontContext);
  if (!ctx) {
    throw new Error('useStorefront must be used inside StorefrontProvider');
  }
  return ctx;
}
