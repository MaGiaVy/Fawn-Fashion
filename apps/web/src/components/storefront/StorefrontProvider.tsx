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
  computeCartSummary,
  getProductById,
  type CartItem,
  type CartItemMeta,
  type CategoryFilter,
  type Era,
  type ProductSize,
} from '@/lib/storefront-data';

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
  summary: ReturnType<typeof computeCartSummary>;
  setActiveCat: (cat: CategoryFilter) => void;
  setCartOpen: (open: boolean) => void;
  openQuickView: (id: string) => void;
  closeQuickView: () => void;
  toggleFav: (productId: string) => void;
  addToCart: (
    productId: string,
    size?: ProductSize,
    originEl?: HTMLElement | null,
    meta?: CartItemMeta,
  ) => void;
  updateCartQty: (index: number, delta: number) => void;
  removeCartItem: (index: number) => void;
  switchEra: (target: Era) => void;
  showToast: (msg: string) => void;
}

const StorefrontContext = createContext<StorefrontContextValue | null>(null);

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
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
  const [cart, setCart] = useState<CartItem[]>([]);
  const [favs, setFavs] = useState<Set<string>>(() => new Set(['p1']));
  const [cartOpen, setCartOpen] = useState(false);
  const [quickViewId, setQuickViewId] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [dockBumpSeq, setDockBumpSeq] = useState(0);
  const [inkStampSeq, setInkStampSeq] = useState(0);
  const [flights, setFlights] = useState<FlightItem[]>([]);
  const [transitionState, setTransitionState] = useState<TransitionState | null>(null);
  const [recentlyAddedIds, setRecentlyAddedIds] = useState<Record<string, boolean>>({});

  const cartDockRef = useRef<HTMLButtonElement | null>(null);
  const flightIdRef = useRef(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const transitionTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const addedTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const summary = useMemo(() => computeCartSummary(cart), [cart]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 2200);
  }, []);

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
        showToast(existed ? 'Đã bỏ khỏi danh sách yêu thích' : 'Đã lưu vào danh sách yêu thích');
        return next;
      });
    },
    [showToast],
  );

  const commitCartItem = useCallback(
    (productId: string, size: ProductSize, meta?: CartItemMeta) => {
      setCart((prev) => {
        const keySku = meta?.sku;
        const idx = prev.findIndex((i) =>
          keySku ? i.sku === keySku : i.productId === productId && i.size === size,
        );
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = { ...copy[idx], qty: copy[idx].qty + 1 };
          return copy;
        }
        return [
          ...prev,
          {
            productId,
            size,
            qty: 1,
            ...(meta ?? {}),
          },
        ];
      });
    },
    [],
  );

  const addToCart = useCallback(
    (
      productId: string,
      size: ProductSize = 'M',
      originEl?: HTMLElement | null,
      meta?: CartItemMeta,
    ) => {
      const product = getProductById(productId);
      const resolvedName = meta?.name ?? product?.name;
      const resolvedImg = meta?.img ?? product?.img;
      if (!resolvedName || !resolvedImg) return;

      // Mark "ĐÃ THÊM ✓" feedback for 1.6s in 2026 Flagship (DESIGN.md)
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

      if (reduced || !dockRect) {
        commitCartItem(productId, size, meta);
        setDockBumpSeq((n) => n + 1);
        if (era === 'classic') setInkStampSeq((n) => n + 1);
        showToast(`Đã thêm ${resolvedName} (${meta?.variantLabel ?? `Size ${size}`})`);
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

      // Commit item immediately when flight lands on the Dock button
      setTimeout(() => {
        commitCartItem(productId, size, meta);
        setDockBumpSeq((n) => n + 1);
        if (flightEra === 'classic') setInkStampSeq((n) => n + 1);
        setFlights((prev) => prev.filter((f) => f.id !== id));
      }, durationMs);
    },
    [commitCartItem, era, showToast],
  );

  const updateCartQty = useCallback((index: number, delta: number) => {
    setCart((prev) => {
      const target = prev[index];
      if (!target) return prev;
      const nextQty = target.qty + delta;
      if (nextQty <= 0) return prev.filter((_, i) => i !== index);
      const copy = [...prev];
      copy[index] = { ...target, qty: nextQty };
      return copy;
    });
  }, []);

  const removeCartItem = useCallback((index: number) => {
    setCart((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const switchEra = useCallback(
    (target: Era) => {
      if (target === era || transitionState) return;
      setCartOpen(false);
      setQuickViewId(null);

      if (prefersReducedMotion()) {
        setEra(target);
        window.scrollTo({ top: 0 });
        return;
      }

      const preservedCount = summary.totalQty;
      transitionTimersRef.current.forEach((t) => clearTimeout(t));
      transitionTimersRef.current = [];

      if (target === 'classic') {
        // 2026 -> 1968: newspaper sheet slides in -> crimson stamp "ẤN BẢN 1968" -> lifts up
        setTransitionState({ targetEra: 'classic', shutterFlash: false, preservedCount });
        const t1 = setTimeout(() => {
          setEra('classic');
          window.scrollTo({ top: 0 });
        }, 520);
        const t2 = setTimeout(() => {
          setTransitionState(null);
        }, 1060);
        transitionTimersRef.current.push(t1, t2);
      } else {
        // 1968 -> 2026: white viewfinder -> 140ms black shutter flash -> reveals 2026 Flagship
        setTransitionState({ targetEra: 'modern', shutterFlash: false, preservedCount });
        const t1 = setTimeout(() => {
          setTransitionState((prev) => (prev ? { ...prev, shutterFlash: true } : null));
        }, 380);
        const t2 = setTimeout(() => {
          setEra('modern');
          window.scrollTo({ top: 0 });
          setTransitionState((prev) => (prev ? { ...prev, shutterFlash: false } : null));
        }, 520); // 140ms black shutter flash (380ms -> 520ms)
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
      switchEra,
      showToast,
    }),
    [
      era,
      activeCat,
      cart,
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
      switchEra,
      showToast,
    ],
  );

  return <StorefrontContext.Provider value={value}>{children}</StorefrontContext.Provider>;
}

export function useStorefront(): StorefrontContextValue {
  const ctx = useContext(StorefrontContext);
  if (!ctx) {
    throw new Error('useStorefront must be used inside StorefrontProvider');
  }
  return ctx;
}
