'use client';

import { AnimatePresence, motion } from 'motion/react';
import Link from 'next/link';
import { useState } from 'react';
import {
  formatVnd,
  getProductById,
  SIZES,
  type ProductSize,
} from '@/lib/storefront-data';
import { useStorefront } from './StorefrontProvider';

export function QuickViewModal() {
  const {
    era,
    quickViewId,
    favs,
    closeQuickView,
    toggleFav,
    addToCart,
  } = useStorefront();

  const [size, setSize] = useState<ProductSize>('M');
  const product = quickViewId ? getProductById(quickViewId) : undefined;
  const isClassic = era === 'classic';

  return (
    <AnimatePresence>
      {product && (
        <motion.div
          key="qv-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) closeQuickView();
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="qv-title"
          className="fixed inset-0 z-[85] flex items-center justify-center bg-ink/50 p-gutter-md"
        >
          {/* 100% opaque panel, true fabric color 100% (no sepia filter) */}
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            className={`grid w-full max-w-3xl grid-cols-1 overflow-hidden border md:grid-cols-12 ${
              isClassic
                ? 'border-roast bg-foam text-roast'
                : 'border-ink bg-bg text-ink'
            }`}
          >
            <div className="bg-media-bg md:col-span-6">
              <img
                src={product.img}
                alt={product.name}
                className="h-full max-h-[440px] w-full object-cover"
              />
            </div>

            <div className="flex flex-col justify-between gap-gutter-md p-gutter-lg md:col-span-6">
              <div>
                <div className="mb-gutter-sm flex items-start justify-between gap-gutter-sm">
                  <p className="font-label text-label-md uppercase text-primary">
                    {product.num} · {product.badge} · MÀU VẢI THẬT
                  </p>
                  <button
                    type="button"
                    onClick={closeQuickView}
                    aria-label="Đóng chi tiết sản phẩm"
                    className="flex h-8 w-8 items-center justify-center border border-current hover:bg-ink hover:text-on-ink"
                  >
                    ✕
                  </button>
                </div>

                <h3
                  id="qv-title"
                  className={`mb-gutter-xs ${
                    isClassic
                      ? 'font-display text-headline-md'
                      : 'font-headline text-headline-md'
                  }`}
                >
                  {product.name}
                </h3>
                <p className="mb-gutter-md font-mono text-title-md tabular-price">
                  {formatVnd(product.price)}
                </p>
                <p className="mb-gutter-md font-body text-body-md text-muted">
                  {product.desc}
                </p>
                <p className="mb-gutter-xs font-body text-body-md">
                  <span className="text-subtle">Chất liệu:</span> {product.mat}
                </p>
                <p className="mb-gutter-md font-body text-body-md">
                  <span className="text-subtle">Phom dáng:</span> {product.fit}
                </p>

                <div>
                  <p className="mb-gutter-xs font-label text-label-md uppercase text-subtle">
                    Chọn kích thước
                  </p>
                  <div className="flex flex-wrap items-center gap-gutter-xs">
                    {SIZES.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setSize(s)}
                        className={`border px-gutter-md py-gutter-xs font-mono text-label-md transition-colors ${
                          size === s
                            ? isClassic
                              ? 'border-roast bg-roast text-on-roast'
                              : 'border-ink bg-ink text-on-ink'
                            : isClassic
                              ? 'border-roast/50 bg-transparent text-roast hover:border-roast'
                              : 'border-ink/40 bg-transparent text-ink hover:border-ink'
                        }`}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2">
                <div className="flex items-center gap-gutter-sm">
                  <button
                    type="button"
                    onClick={(e) => {
                      addToCart(product.id, size, e.currentTarget, {
                        slug: product.slug,
                        preferredColorSlug: product.preferredColorSlug,
                      });
                      closeQuickView();
                    }}
                    className={`flex-1 py-gutter-md font-label text-label-lg uppercase transition-colors ${
                      isClassic
                        ? 'bg-primary text-on-primary hover:bg-primary-deep'
                        : 'bg-ink text-on-ink hover:bg-muted'
                    }`}
                  >
                    Thêm vào giỏ · {size}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleFav(product.id)}
                    aria-label="Lưu yêu thích"
                    aria-pressed={favs.has(product.id)}
                    className="flex h-11 w-12 items-center justify-center border border-current hover:bg-surface"
                  >
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill={favs.has(product.id) ? '#b3261e' : 'none'}
                      stroke={favs.has(product.id) ? '#b3261e' : 'currentColor'}
                      strokeWidth="1.6"
                      aria-hidden="true"
                    >
                      <path d="M12 20.5s-7.5-4.7-9.5-9A5.4 5.4 0 0 1 12 6a5.4 5.4 0 0 1 9.5 5.5c-2 4.3-9.5 9-9.5 9Z" />
                    </svg>
                  </button>
                </div>
                <Link
                  href={`/products/${product.slug}${isClassic ? '?era=1968' : ''}`}
                  onClick={closeQuickView}
                  className={`block w-full border py-2.5 text-center font-label text-label-md uppercase tracking-wider transition-colors ${
                    isClassic
                      ? 'border-roast text-roast hover:bg-roast hover:text-on-roast'
                      : 'border-ink text-ink hover:bg-ink hover:text-on-ink'
                  }`}
                >
                  Xem trang chi tiết đầy đủ →
                </Link>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
