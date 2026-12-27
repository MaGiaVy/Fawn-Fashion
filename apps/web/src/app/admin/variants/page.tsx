'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAdminAuth } from '@/components/admin/AdminShell';
import {
  addAdminProductVariant,
  fetchAdminAttributes,
  fetchAdminProductById,
  fetchAdminProducts,
  formatVnd,
  updateAdminProductVariant,
  type AdminAttributeItem,
  type AdminProductItem,
  type AdminProductVariant,
} from '@/lib/admin-api';

export default function AdminVariantsPage() {
  const { can } = useAdminAuth();
  const [products, setProducts] = useState<AdminProductItem[]>([]);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [productDetail, setProductDetail] = useState<AdminProductItem | null>(null);
  const [attributes, setAttributes] = useState<AdminAttributeItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Add variant form
  const [newSku, setNewSku] = useState('');
  const [newPriceOverride, setNewPriceOverride] = useState('');
  const [newWeight, setNewWeight] = useState('350');
  const [selectedAttrValues, setSelectedAttrValues] = useState<Record<string, string>>({});

  useEffect(() => {
    Promise.all([fetchAdminProducts({ page: 1, limit: 50 }), fetchAdminAttributes()])
      .then(([prodRes, attrs]) => {
        setProducts(prodRes.items);
        setAttributes(attrs);
        const urlId =
          typeof window !== 'undefined'
            ? new URLSearchParams(window.location.search).get('productId')
            : null;
        const initialId =
          (urlId && prodRes.items.some((p) => p.id === urlId) ? urlId : null) ??
          prodRes.items[0]?.id ??
          '';
        setSelectedProductId(initialId);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Không thể tải danh sách biến thể.');
      });
  }, []);

  const loadDetail = useCallback(async (prodId: string) => {
    if (!prodId) return;
    setError(null);
    try {
      setProductDetail(await fetchAdminProductById(prodId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải biến thể sản phẩm.');
    }
  }, []);

  useEffect(() => {
    if (selectedProductId) void loadDetail(selectedProductId);
  }, [selectedProductId, loadDetail]);

  const handleAddVariant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProductId) return;
    setError(null);
    setNotice(null);
    try {
      const attrIds = Object.values(selectedAttrValues).filter(Boolean);
      await addAdminProductVariant(selectedProductId, {
        sku: newSku.trim().toUpperCase(),
        attribute_value_ids: attrIds,
        price_override: newPriceOverride.trim() ? Number(newPriceOverride) : null,
        weight_grams: Number(newWeight) || 350,
        is_active: true,
      });
      setNewSku('');
      setNewPriceOverride('');
      setSelectedAttrValues({});
      setNotice('Đã thêm biến thể SKU mới và khởi tạo tồn kho 0/0.');
      await loadDetail(selectedProductId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể thêm biến thể.');
    }
  };

  const handleToggleVariant = async (v: AdminProductVariant) => {
    if (!selectedProductId) return;
    setError(null);
    setNotice(null);
    try {
      await updateAdminProductVariant(selectedProductId, v.id, {
        is_active: !v.is_active,
      });
      setNotice(`Đã ${v.is_active ? 'tắt' : 'bật'} kinh doanh SKU ${v.sku}.`);
      await loadDetail(selectedProductId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể cập nhật SKU.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-line pb-4">
        <p className="text-[11px] uppercase tracking-[0.18em] text-muted">
          CATALOG · QUẢN LÝ BIẾN THỂ & MÃ SKU
        </p>
        <h1 className="mt-1 font-headline text-2xl font-medium text-ink">
          Biến thể & SKU
        </h1>
      </div>

      {notice && (
        <div className="border border-ink bg-surface px-4 py-3 text-xs text-ink">{notice}</div>
      )}
      {error && (
        <div className="border border-ink bg-surface px-4 py-3 text-xs font-medium text-ink">
          Lỗi: {error}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <label className="text-xs uppercase tracking-[0.14em] text-muted">Chọn sản phẩm:</label>
        <select
          value={selectedProductId}
          onChange={(e) => setSelectedProductId(e.target.value)}
          className="min-w-[280px] border border-line bg-bg px-3 py-2 text-xs text-ink"
        >
          {products.map((p) => (
            <option key={p.id} value={p.id}>
              {p.style_code} — {p.name}
            </option>
          ))}
        </select>
      </div>

      {can('catalog.manage') && selectedProductId && (
        <form
          onSubmit={handleAddVariant}
          className="grid grid-cols-1 gap-3 border border-line bg-surface p-5 md:grid-cols-5"
        >
          <input
            type="text"
            required
            minLength={3}
            value={newSku}
            onChange={(e) => setNewSku(e.target.value)}
            placeholder="Mã SKU (vd: FWN-DEN-M) *"
            className="border border-line bg-bg px-3 py-2 font-mono text-xs uppercase text-ink"
          />
          <input
            type="number"
            min={1000}
            value={newPriceOverride}
            onChange={(e) => setNewPriceOverride(e.target.value)}
            placeholder="Giá riêng (VND, trống = giá SP)"
            className="border border-line bg-bg px-3 py-2 font-mono text-xs tabular-nums text-ink"
          />
          <input
            type="number"
            min={10}
            max={30000}
            value={newWeight}
            onChange={(e) => setNewWeight(e.target.value)}
            placeholder="Khối lượng (gram)"
            className="border border-line bg-bg px-3 py-2 font-mono text-xs tabular-nums text-ink"
          />
          {attributes.slice(0, 2).map((attr) => (
            <select
              key={attr.id}
              value={selectedAttrValues[attr.id] ?? ''}
              onChange={(e) =>
                setSelectedAttrValues((prev) => ({ ...prev, [attr.id]: e.target.value }))
              }
              className="border border-line bg-bg px-3 py-2 text-xs text-ink"
            >
              <option value="">— {attr.name} —</option>
              {attr.values
                .filter((val) => val.is_active)
                .map((val) => (
                  <option key={val.id} value={val.id}>
                    {val.value}
                  </option>
                ))}
            </select>
          ))}
          <button
            type="submit"
            className="bg-ink px-4 py-2 text-xs font-medium uppercase tracking-[0.14em] text-on-ink hover:bg-muted md:col-span-5 md:justify-self-end"
          >
            Thêm biến thể SKU
          </button>
        </form>
      )}

      <div className="overflow-x-auto border border-line">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-line bg-surface text-[11px] uppercase tracking-[0.12em] text-muted">
            <tr>
              <th className="px-4 py-3 font-medium">SKU</th>
              <th className="px-4 py-3 font-medium">Phân loại</th>
              <th className="px-4 py-3 font-medium">Giá bán</th>
              <th className="px-4 py-3 font-medium">Khối lượng</th>
              <th className="px-4 py-3 font-medium">Tồn kho (Avl / On-hand)</th>
              <th className="px-4 py-3 font-medium">Trạng thái</th>
              <th className="px-4 py-3 font-medium">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {(productDetail?.variants ?? []).length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-muted">
                  Chưa có biến thể nào cho sản phẩm này.
                </td>
              </tr>
            ) : (
              (productDetail?.variants ?? []).map((v) => (
                <tr key={v.id} className="hover:bg-surface/50">
                  <td className="px-4 py-3 font-mono font-medium text-ink">
                    {v.sku}
                    {v.is_default && (
                      <span className="ml-2 border border-line px-1.5 py-0.5 text-[10px] text-muted">
                        MẶC ĐỊNH
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-ink">{v.variant_label}</td>
                  <td className="px-4 py-3 font-mono tabular-nums text-ink">
                    {formatVnd(v.price_override ?? productDetail?.base_price ?? 0)}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-muted">
                    {v.weight_grams}g
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-ink">
                    {v.inventory
                      ? `${v.inventory.available_qty} / ${v.inventory.on_hand_qty}`
                      : '0 / 0'}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-block border px-2 py-0.5 font-mono text-[10px] uppercase ${
                        v.is_active
                          ? 'border-ink bg-ink text-on-ink'
                          : 'border-line bg-surface text-muted'
                      }`}
                    >
                      {v.is_active ? 'ĐANG BÁN' : 'TẠM TẮT'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {can('catalog.manage') && (
                      <button
                        type="button"
                        onClick={() => void handleToggleVariant(v)}
                        className="border border-line px-2.5 py-1 text-[11px] uppercase tracking-[0.1em] text-ink hover:border-ink"
                      >
                        {v.is_active ? 'Tắt' : 'Bật'}
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
