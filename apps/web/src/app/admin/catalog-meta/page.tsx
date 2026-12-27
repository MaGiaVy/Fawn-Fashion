'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAdminAuth } from '@/components/admin/AdminShell';
import {
  createAdminAttribute,
  createAdminAttributeValue,
  createAdminBrand,
  createAdminSizeGuide,
  fetchAdminAttributes,
  fetchAdminBrands,
  fetchAdminSizeGuides,
  updateAdminBrand,
  type AdminAttributeItem,
  type AdminBrandItem,
  type AdminSizeGuideItem,
} from '@/lib/admin-api';

export default function AdminCatalogMetaPage() {
  const { can } = useAdminAuth();
  const [tab, setTab] = useState<'brands' | 'attributes' | 'size-guides'>('brands');
  const [brands, setBrands] = useState<AdminBrandItem[]>([]);
  const [attributes, setAttributes] = useState<AdminAttributeItem[]>([]);
  const [sizeGuides, setSizeGuides] = useState<AdminSizeGuideItem[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Forms
  const [brandName, setBrandName] = useState('');
  const [attrCode, setAttrCode] = useState('');
  const [attrName, setAttrName] = useState('');
  const [attrDisplayType, setAttrDisplayType] = useState<'COLOR_SWATCH' | 'TEXT_PILL'>('TEXT_PILL');
  const [valTargetAttrId, setValTargetAttrId] = useState('');
  const [valLabel, setValLabel] = useState('');
  const [valHex, setValHex] = useState('');
  const [sgName, setSgName] = useState('');
  const [sgNotes, setSgNotes] = useState('');

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const [b, a, sg] = await Promise.all([
        fetchAdminBrands(),
        fetchAdminAttributes(),
        fetchAdminSizeGuides(),
      ]);
      setBrands(b);
      setAttributes(a);
      setSizeGuides(sg);
      if (!valTargetAttrId && a.length > 0) setValTargetAttrId(a[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải dữ liệu danh mục phụ trợ.');
    }
  }, [valTargetAttrId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCreateBrand = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await createAdminBrand({ name: brandName, is_active: true });
      setBrandName('');
      setNotice('Đã tạo thương hiệu mới.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo thương hiệu.');
    }
  };

  const handleCreateAttr = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await createAdminAttribute({
        code: attrCode.toLowerCase(),
        name: attrName,
        display_type: attrDisplayType,
        is_filterable: true,
      });
      setAttrCode('');
      setAttrName('');
      setNotice('Đã tạo nhóm thuộc tính mới.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo thuộc tính.');
    }
  };

  const handleCreateAttrValue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valTargetAttrId) return;
    setError(null);
    setNotice(null);
    try {
      await createAdminAttributeValue(valTargetAttrId, {
        value: valLabel,
        hex_color: valHex.trim() || null,
      });
      setValLabel('');
      setValHex('');
      setNotice('Đã thêm giá trị thuộc tính.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể thêm giá trị thuộc tính.');
    }
  };

  const handleCreateSizeGuide = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await createAdminSizeGuide({
        name: sgName,
        notes: sgNotes || null,
        chart_data: { columns: ['Size', 'Ngực (cm)', 'Eo (cm)'], rows: [] },
      });
      setSgName('');
      setSgNotes('');
      setNotice('Đã tạo bảng hướng dẫn chọn size mới.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo bảng size.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.18em] text-muted">
            CATALOG · THƯƠNG HIỆU, THUỘC TÍNH & BẢNG SIZE
          </p>
          <h1 className="mt-1 font-headline text-2xl font-medium text-ink">
            Thuộc tính, Thương hiệu & Size Guide
          </h1>
        </div>
        <div className="flex border border-line">
          {(
            [
              ['brands', 'Thương hiệu'],
              ['attributes', 'Thuộc tính'],
              ['size-guides', 'Bảng Size'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`border-l border-line px-4 py-2 text-xs uppercase tracking-[0.14em] first:border-l-0 ${
                tab === key ? 'bg-ink text-on-ink' : 'bg-bg text-ink hover:bg-surface'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {notice && (
        <div className="border border-ink bg-surface px-4 py-3 text-xs text-ink">{notice}</div>
      )}
      {error && (
        <div className="border border-ink bg-surface px-4 py-3 text-xs font-medium text-ink">
          Lỗi: {error}
        </div>
      )}

      {tab === 'brands' && (
        <div className="space-y-5">
          {can('catalog.manage') && (
            <form
              onSubmit={handleCreateBrand}
              className="flex flex-wrap gap-3 border border-line bg-surface p-4"
            >
              <input
                type="text"
                required
                minLength={2}
                value={brandName}
                onChange={(e) => setBrandName(e.target.value)}
                placeholder="Tên thương hiệu mới *"
                className="min-w-[240px] flex-1 border border-line bg-bg px-3 py-2 text-xs text-ink"
              />
              <button
                type="submit"
                className="bg-ink px-5 py-2 text-xs font-medium uppercase tracking-[0.14em] text-on-ink"
              >
                Thêm thương hiệu
              </button>
            </form>
          )}
          <div className="border border-line divide-y divide-line">
            {brands.map((b) => (
              <div key={b.id} className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <p className="font-medium text-ink">{b.name}</p>
                  <p className="font-mono text-[11px] text-muted">{b.slug}</p>
                </div>
                {can('catalog.manage') && (
                  <button
                    type="button"
                    onClick={async () => {
                      await updateAdminBrand(b.id, { is_active: !b.is_active });
                      await loadAll();
                    }}
                    className="border border-line px-3 py-1 text-[11px] uppercase tracking-[0.12em] text-ink hover:border-ink"
                  >
                    {b.is_active ? 'Đang hiện' : 'Đang ẩn'}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'attributes' && (
        <div className="space-y-5">
          {can('catalog.manage') && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <form
                onSubmit={handleCreateAttr}
                className="space-y-3 border border-line bg-surface p-4"
              >
                <p className="text-[11px] uppercase tracking-[0.14em] text-muted">
                  Tạo nhóm thuộc tính
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    required
                    value={attrCode}
                    onChange={(e) => setAttrCode(e.target.value)}
                    placeholder="Mã (vd: color)"
                    className="border border-line bg-bg px-3 py-2 font-mono text-xs text-ink"
                  />
                  <input
                    type="text"
                    required
                    value={attrName}
                    onChange={(e) => setAttrName(e.target.value)}
                    placeholder="Tên hiển thị"
                    className="border border-line bg-bg px-3 py-2 text-xs text-ink"
                  />
                  <select
                    value={attrDisplayType}
                    onChange={(e) =>
                      setAttrDisplayType(e.target.value as 'COLOR_SWATCH' | 'TEXT_PILL')
                    }
                    className="border border-line bg-bg px-3 py-2 text-xs text-ink"
                  >
                    <option value="TEXT_PILL">TEXT_PILL</option>
                    <option value="COLOR_SWATCH">COLOR_SWATCH</option>
                  </select>
                </div>
                <button
                  type="submit"
                  className="bg-ink px-4 py-2 text-xs uppercase tracking-[0.14em] text-on-ink"
                >
                  Thêm nhóm
                </button>
              </form>

              <form
                onSubmit={handleCreateAttrValue}
                className="space-y-3 border border-line bg-surface p-4"
              >
                <p className="text-[11px] uppercase tracking-[0.14em] text-muted">
                  Thêm giá trị thuộc tính
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <select
                    value={valTargetAttrId}
                    onChange={(e) => setValTargetAttrId(e.target.value)}
                    className="border border-line bg-bg px-3 py-2 text-xs text-ink"
                  >
                    {attributes.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    required
                    value={valLabel}
                    onChange={(e) => setValLabel(e.target.value)}
                    placeholder="Giá trị (vd: Kem, XL)"
                    className="border border-line bg-bg px-3 py-2 text-xs text-ink"
                  />
                  <input
                    type="text"
                    value={valHex}
                    onChange={(e) => setValHex(e.target.value)}
                    placeholder="HEX (#0e0e0e)"
                    className="border border-line bg-bg px-3 py-2 font-mono text-xs text-ink"
                  />
                </div>
                <button
                  type="submit"
                  className="bg-ink px-4 py-2 text-xs uppercase tracking-[0.14em] text-on-ink"
                >
                  Thêm giá trị
                </button>
              </form>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {attributes.map((attr) => (
              <div key={attr.id} className="border border-line bg-bg p-4">
                <div className="flex items-center justify-between border-b border-line pb-2">
                  <h2 className="font-headline text-base font-medium text-ink">{attr.name}</h2>
                  <span className="font-mono text-[11px] text-muted">
                    {attr.code} · {attr.display_type}
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {attr.values.map((v) => (
                    <span
                      key={v.id}
                      className="inline-flex items-center gap-1.5 border border-line bg-surface px-2.5 py-1 text-xs text-ink"
                    >
                      {v.hex_color && (
                        <span
                          className="inline-block h-3 w-3 border border-line"
                          style={{ backgroundColor: v.hex_color }}
                        />
                      )}
                      {v.value}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'size-guides' && (
        <div className="space-y-5">
          {can('catalog.manage') && (
            <form
              onSubmit={handleCreateSizeGuide}
              className="grid grid-cols-1 gap-3 border border-line bg-surface p-4 md:grid-cols-3"
            >
              <input
                type="text"
                required
                minLength={2}
                value={sgName}
                onChange={(e) => setSgName(e.target.value)}
                placeholder="Tên bảng size *"
                className="border border-line bg-bg px-3 py-2 text-xs text-ink"
              />
              <input
                type="text"
                value={sgNotes}
                onChange={(e) => setSgNotes(e.target.value)}
                placeholder="Ghi chú form dáng / độ co giãn"
                className="border border-line bg-bg px-3 py-2 text-xs text-ink"
              />
              <button
                type="submit"
                className="bg-ink px-4 py-2 text-xs uppercase tracking-[0.14em] text-on-ink"
              >
                Thêm bảng size
              </button>
            </form>
          )}
          <div className="border border-line divide-y divide-line">
            {sizeGuides.map((sg) => (
              <div key={sg.id} className="px-4 py-3 text-xs">
                <p className="font-medium text-ink">{sg.name}</p>
                {sg.notes && <p className="mt-1 text-muted">{sg.notes}</p>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
