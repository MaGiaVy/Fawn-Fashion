'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { useAdminAuth } from '@/components/admin/AdminShell';
import {
  changeAdminProductStatus,
  createAdminProduct,
  deleteAdminProductImage,
  fetchAdminBrands,
  fetchAdminCategories,
  fetchAdminProductById,
  fetchAdminProducts,
  fetchAdminSizeGuides,
  formatVnd,
  updateAdminProduct,
  uploadAdminProductImage,
  type AdminBrandItem,
  type AdminCategoryNode,
  type AdminProductItem,
  type AdminSizeGuideItem,
  type PaginationMeta,
} from '@/lib/admin-api';

function flattenCategories(
  nodes: AdminCategoryNode[],
  depth = 0,
): Array<{ id: string; label: string }> {
  const out: Array<{ id: string; label: string }> = [];
  for (const n of nodes) {
    out.push({ id: n.id, label: `${'— '.repeat(depth)}${n.name}` });
    if (n.children && n.children.length > 0) {
      out.push(...flattenCategories(n.children, depth + 1));
    }
  }
  return out;
}

function AdminProductsPageInner() {
  const { can } = useAdminAuth();
  const searchParams = useSearchParams();
  const editProductId = searchParams.get('edit');
  const [products, setProducts] = useState<AdminProductItem[]>([]);
  const [meta, setMeta] = useState<PaginationMeta | null>(null);
  const [categories, setCategories] = useState<Array<{ id: string; label: string }>>([]);
  const [brands, setBrands] = useState<AdminBrandItem[]>([]);
  const [sizeGuides, setSizeGuides] = useState<AdminSizeGuideItem[]>([]);

  const [statusFilter, setStatusFilter] = useState('');
  const [skuSearch, setSkuSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Selected product for editing / media upload
  const [selected, setSelected] = useState<AdminProductItem | null>(null);
  const [uploading, setUploading] = useState(false);

  // Create form
  const [showCreate, setShowCreate] = useState(false);
  const [formName, setFormName] = useState('');
  const [formStyleCode, setFormStyleCode] = useState('');
  const [formCategoryId, setFormCategoryId] = useState('');
  const [formBrandId, setFormBrandId] = useState('');
  const [formSizeGuideId, setFormSizeGuideId] = useState('');
  const [formMaterial, setFormMaterial] = useState('');
  const [formBasePrice, setFormBasePrice] = useState('590000');
  const [formDefaultSku, setFormDefaultSku] = useState('');

  // Edit price/name fields
  const [editName, setEditName] = useState('');
  const [editBasePrice, setEditBasePrice] = useState('');
  const [editMaterial, setEditMaterial] = useState('');

  const loadMeta = useCallback(async () => {
    try {
      const [catTree, brandList, sgList] = await Promise.all([
        fetchAdminCategories(),
        fetchAdminBrands(),
        fetchAdminSizeGuides(),
      ]);
      const flat = flattenCategories(catTree);
      setCategories(flat);
      if (!formCategoryId && flat.length > 0) setFormCategoryId(flat[0].id);
      setBrands(brandList);
      setSizeGuides(sgList);
    } catch {
      // ignore meta load errors
    }
  }, [formCategoryId]);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminProducts({
        page,
        limit: 20,
        status: statusFilter || undefined,
        sku: skuSearch || undefined,
      });
      setProducts(res.items);
      setMeta(res.meta);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải danh sách sản phẩm.');
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter, skuSearch]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  const openDetail = useCallback(async (id: string) => {
    setError(null);
    try {
      const detail = await fetchAdminProductById(id);
      setSelected(detail);
      setEditName(detail.name);
      setEditBasePrice(String(detail.base_price));
      setEditMaterial(detail.material ?? '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải chi tiết sản phẩm.');
    }
  }, []);

  useEffect(() => {
    if (editProductId) {
      void openDetail(editProductId);
    }
  }, [editProductId, openDetail]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const created = await createAdminProduct({
        name: formName,
        style_code: formStyleCode.toUpperCase(),
        category_id: formCategoryId,
        brand_id: formBrandId || null,
        size_guide_id: formSizeGuideId || null,
        material: formMaterial || null,
        base_price: Number(formBasePrice),
        status: 'DRAFT',
        variants: formDefaultSku.trim()
          ? [{ sku: formDefaultSku.trim().toUpperCase(), is_default: true, is_active: true }]
          : undefined,
      });
      setShowCreate(false);
      setFormName('');
      setFormStyleCode('');
      setFormDefaultSku('');
      setNotice(`Đã tạo sản phẩm ${created.style_code} (Audit Log đã ghi nhận).`);
      await loadProducts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo sản phẩm.');
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setError(null);
    setNotice(null);
    try {
      await updateAdminProduct(selected.id, {
        name: editName,
        base_price: Number(editBasePrice),
        material: editMaterial || null,
      });
      setNotice('Đã cập nhật thông tin & giá sản phẩm (Audit Log đã ghi nhận).');
      await openDetail(selected.id);
      await loadProducts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể cập nhật sản phẩm.');
    }
  };

  const handleStatusChange = async (
    id: string,
    nextStatus: 'DRAFT' | 'ACTIVE' | 'HIDDEN' | 'ARCHIVED',
  ) => {
    setError(null);
    setNotice(null);
    try {
      await changeAdminProductStatus(id, nextStatus);
      setNotice(`Đã chuyển trạng thái sản phẩm sang ${nextStatus}.`);
      if (selected?.id === id) await openDetail(id);
      await loadProducts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đổi trạng thái sản phẩm.');
    }
  };

  const handleUploadImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!selected || !e.target.files?.[0]) return;
    const file = e.target.files[0];
    setUploading(true);
    setError(null);
    setNotice(null);
    try {
      const isFirst = !selected.images || selected.images.length === 0;
      await uploadAdminProductImage(selected.id, file, { is_primary: isFirst });
      setNotice('Đã tải ảnh sản phẩm qua Cloudinary signed upload.');
      await openDetail(selected.id);
      await loadProducts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải ảnh sản phẩm.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleDeleteImage = async (mediaId: string) => {
    if (!selected) return;
    setError(null);
    try {
      await deleteAdminProductImage(selected.id, mediaId);
      setNotice('Đã xóa ảnh sản phẩm.');
      await openDetail(selected.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xóa ảnh.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.18em] text-muted">
            CATALOG · MÀU VẢI THẬT 100% · CLOUDINARY SIGNED UPLOAD
          </p>
          <h1 className="mt-1 font-headline text-2xl font-medium text-ink">
            Quản lý Sản phẩm
          </h1>
        </div>
        {can('catalog.manage') && (
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="bg-ink px-4 py-2 text-xs font-medium uppercase tracking-[0.14em] text-on-ink hover:bg-muted"
          >
            {showCreate ? 'Đóng form' : 'Tạo sản phẩm mới'}
          </button>
        )}
      </div>

      {notice && (
        <div className="border border-ink bg-surface px-4 py-3 text-xs text-ink">{notice}</div>
      )}
      {error && (
        <div className="border border-ink bg-surface px-4 py-3 text-xs font-medium text-ink">
          Lỗi: {error}
        </div>
      )}

      {showCreate && can('catalog.manage') && (
        <form
          onSubmit={handleCreate}
          className="grid grid-cols-1 gap-3 border border-line bg-surface p-5 md:grid-cols-4"
        >
          <input
            type="text"
            required
            minLength={3}
            value={formName}
            onChange={(e) => setFormName(e.target.value)}
            placeholder="Tên sản phẩm *"
            className="border border-line bg-bg px-3 py-2 text-xs text-ink"
          />
          <input
            type="text"
            required
            minLength={2}
            value={formStyleCode}
            onChange={(e) => setFormStyleCode(e.target.value)}
            placeholder="Mã mẫu (vd: FWN-BLZ-01) *"
            className="border border-line bg-bg px-3 py-2 font-mono text-xs uppercase text-ink"
          />
          <input
            type="number"
            required
            min={1000}
            value={formBasePrice}
            onChange={(e) => setFormBasePrice(e.target.value)}
            placeholder="Giá cơ sở (VND) *"
            className="border border-line bg-bg px-3 py-2 font-mono text-xs tabular-nums text-ink"
          />
          <input
            type="text"
            value={formDefaultSku}
            onChange={(e) => setFormDefaultSku(e.target.value)}
            placeholder="SKU mặc định (tùy chọn)"
            className="border border-line bg-bg px-3 py-2 font-mono text-xs uppercase text-ink"
          />
          <select
            required
            value={formCategoryId}
            onChange={(e) => setFormCategoryId(e.target.value)}
            className="border border-line bg-bg px-3 py-2 text-xs text-ink"
          >
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <select
            value={formBrandId}
            onChange={(e) => setFormBrandId(e.target.value)}
            className="border border-line bg-bg px-3 py-2 text-xs text-ink"
          >
            <option value="">— Thương hiệu —</option>
            {brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <select
            value={formSizeGuideId}
            onChange={(e) => setFormSizeGuideId(e.target.value)}
            className="border border-line bg-bg px-3 py-2 text-xs text-ink"
          >
            <option value="">— Bảng size —</option>
            {sizeGuides.map((sg) => (
              <option key={sg.id} value={sg.id}>
                {sg.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={formMaterial}
            onChange={(e) => setFormMaterial(e.target.value)}
            placeholder="Chất liệu (vd: Linen 100%)"
            className="border border-line bg-bg px-3 py-2 text-xs text-ink"
          />
          <div className="md:col-span-4 flex justify-end">
            <button
              type="submit"
              className="bg-ink px-5 py-2 text-xs font-medium uppercase tracking-[0.14em] text-on-ink hover:bg-muted"
            >
              Lưu sản phẩm (DRAFT)
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <input
          type="text"
          value={skuSearch}
          onChange={(e) => {
            setSkuSearch(e.target.value);
            setPage(1);
          }}
          placeholder="Tìm theo mã SKU..."
          className="w-full max-w-xs border border-line bg-bg px-3 py-2 font-mono text-xs text-ink"
        />
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="border border-line bg-bg px-3 py-2 text-xs text-ink"
        >
          <option value="">Tất cả trạng thái</option>
          <option value="DRAFT">DRAFT</option>
          <option value="ACTIVE">ACTIVE</option>
          <option value="HIDDEN">HIDDEN</option>
          <option value="ARCHIVED">ARCHIVED</option>
        </select>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="overflow-x-auto border border-line">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line bg-surface text-[11px] uppercase tracking-[0.12em] text-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Sản phẩm</th>
                <th className="px-4 py-3 font-medium">Giá cơ sở</th>
                <th className="px-4 py-3 font-medium">Trạng thái</th>
                <th className="px-4 py-3 font-medium">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading ? (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-muted">
                    Đang tải danh sách sản phẩm...
                  </td>
                </tr>
              ) : products.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-muted">
                    Chưa có sản phẩm nào.
                  </td>
                </tr>
              ) : (
                products.map((p) => (
                  <tr
                    key={p.id}
                    className={`hover:bg-surface/50 ${selected?.id === p.id ? 'bg-surface' : ''}`}
                  >
                    <td className="px-4 py-3">
                      <p className="font-medium text-ink">{p.name}</p>
                      <p className="font-mono text-[11px] text-muted">{p.style_code}</p>
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-ink">
                      {formatVnd(p.base_price)}
                    </td>
                    <td className="px-4 py-3">
                      {can('catalog.manage') ? (
                        <select
                          value={p.status}
                          onChange={(e) =>
                            void handleStatusChange(
                              p.id,
                              e.target.value as AdminProductItem['status'],
                            )
                          }
                          className="border border-line bg-bg px-2 py-1 font-mono text-[11px] text-ink"
                        >
                          <option value="DRAFT">DRAFT</option>
                          <option value="ACTIVE">ACTIVE</option>
                          <option value="HIDDEN">HIDDEN</option>
                          <option value="ARCHIVED">ARCHIVED</option>
                        </select>
                      ) : (
                        <span className="font-mono text-[11px]">{p.status}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 space-x-2">
                      <button
                        type="button"
                        onClick={() => void openDetail(p.id)}
                        className="border border-line px-2.5 py-1 text-[11px] uppercase tracking-[0.1em] text-ink hover:border-ink"
                      >
                        Chi tiết & Ảnh
                      </button>
                      <Link
                        href={`/admin/variants?productId=${encodeURIComponent(p.id)}`}
                        className="inline-block border border-line px-2.5 py-1 text-[11px] uppercase tracking-[0.1em] text-muted hover:border-ink hover:text-ink"
                      >
                        SKU
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Side Panel: Edit & Signed Cloudinary Media Upload */}
        <aside className="border border-line bg-surface p-5">
          {!selected ? (
            <p className="text-xs text-muted">
              Chọn một sản phẩm bên trái để chỉnh sửa giá, chất liệu hoặc tải ảnh lên Cloudinary.
            </p>
          ) : (
            <div className="space-y-5">
              <div className="border-b border-line pb-3">
                <p className="font-mono text-[11px] text-muted">{selected.style_code}</p>
                <h2 className="font-headline text-lg font-medium text-ink">{selected.name}</h2>
              </div>

              {can('catalog.manage') && (
                <form onSubmit={handleSaveEdit} className="space-y-3">
                  <div>
                    <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                      Tên sản phẩm
                    </label>
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="mt-1 w-full border border-line bg-bg px-3 py-2 text-xs text-ink"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                      Giá cơ sở (VND)
                    </label>
                    <input
                      type="number"
                      min={1000}
                      value={editBasePrice}
                      onChange={(e) => setEditBasePrice(e.target.value)}
                      className="mt-1 w-full border border-line bg-bg px-3 py-2 font-mono text-xs tabular-nums text-ink"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] uppercase tracking-[0.12em] text-muted">
                      Chất liệu
                    </label>
                    <input
                      type="text"
                      value={editMaterial}
                      onChange={(e) => setEditMaterial(e.target.value)}
                      className="mt-1 w-full border border-line bg-bg px-3 py-2 text-xs text-ink"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full bg-ink py-2 text-xs font-medium uppercase tracking-[0.14em] text-on-ink hover:bg-muted"
                  >
                    Cập nhật sản phẩm
                  </button>
                </form>
              )}

              <div className="border-t border-line pt-4">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] uppercase tracking-[0.14em] text-muted">
                    Ảnh sản phẩm ({selected.images?.length ?? 0})
                  </p>
                  {can('catalog.manage') && (
                    <label className="cursor-pointer border border-ink bg-bg px-3 py-1 text-[11px] uppercase tracking-[0.12em] text-ink hover:bg-ink hover:text-on-ink">
                      {uploading ? 'Đang tải...' : 'Tải ảnh'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        disabled={uploading}
                        onChange={(e) => void handleUploadImage(e)}
                        className="hidden"
                      />
                    </label>
                  )}
                </div>

                <div className="mt-3 grid grid-cols-3 gap-2">
                  {(selected.images ?? []).map((img) => (
                    <div key={img.id} className="border border-line bg-media-bg p-1">
                      <img
                        src={img.image_url}
                        alt={img.alt_text ?? selected.name}
                        className="aspect-[3/4] w-full object-cover"
                      />
                      <div className="mt-1 flex items-center justify-between text-[10px]">
                        <span className="font-mono text-muted">
                          {img.is_primary ? 'CHÍNH' : `#${img.sort_order}`}
                        </span>
                        {can('catalog.manage') && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteImage(img.id)}
                            className="text-ink underline"
                          >
                            Xóa
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </aside>
      </div>

      {meta && meta.total_pages > 1 && (
        <div className="flex items-center justify-between text-xs text-muted">
          <span>
            Trang {meta.page} / {meta.total_pages} ({meta.total_items} sản phẩm)
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={!meta.has_prev}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="border border-line px-3 py-1.5 disabled:opacity-40"
            >
              Trước
            </button>
            <button
              type="button"
              disabled={!meta.has_next}
              onClick={() => setPage((p) => p + 1)}
              className="border border-line px-3 py-1.5 disabled:opacity-40"
            >
              Sau
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function AdminProductsPage() {
  return (
    <Suspense
      fallback={
        <div className="border border-line bg-surface px-4 py-6 text-xs text-muted">
          Đang tải quản lý sản phẩm...
        </div>
      }
    >
      <AdminProductsPageInner />
    </Suspense>
  );
}
