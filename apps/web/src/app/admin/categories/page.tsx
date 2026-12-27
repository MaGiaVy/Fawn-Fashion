'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAdminAuth } from '@/components/admin/AdminShell';
import {
  createAdminCategory,
  deleteAdminCategory,
  fetchAdminCategories,
  updateAdminCategory,
  type AdminCategoryNode,
} from '@/lib/admin-api';

interface FlatCategoryRow {
  node: AdminCategoryNode;
  depth: number;
}

function flattenTree(nodes: AdminCategoryNode[], depth = 0): FlatCategoryRow[] {
  const rows: FlatCategoryRow[] = [];
  for (const node of nodes) {
    rows.push({ node, depth });
    if (node.children && node.children.length > 0) {
      rows.push(...flattenTree(node.children, depth + 1));
    }
  }
  return rows;
}

export default function AdminCategoriesPage() {
  const { can } = useAdminAuth();
  const [tree, setTree] = useState<AdminCategoryNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [parentId, setParentId] = useState('');
  const [sortOrder, setSortOrder] = useState('0');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setTree(await fetchAdminCategories());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải cây danh mục.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = flattenTree(tree);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await createAdminCategory({
        name,
        slug: slug.trim() || undefined,
        parent_id: parentId || null,
        sort_order: Number(sortOrder) || 0,
        is_active: true,
      });
      setName('');
      setSlug('');
      setParentId('');
      setSortOrder('0');
      setNotice('Đã tạo danh mục mới và ghi nhận Audit Log.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo danh mục.');
    }
  };

  const handleToggleActive = async (node: AdminCategoryNode) => {
    setError(null);
    setNotice(null);
    try {
      await updateAdminCategory(node.id, { is_active: !node.is_active });
      setNotice(`Đã ${node.is_active ? 'ẩn' : 'hiển thị'} danh mục "${node.name}".`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể cập nhật danh mục.');
    }
  };

  const handleDelete = async (node: AdminCategoryNode) => {
    setError(null);
    setNotice(null);
    try {
      await deleteAdminCategory(node.id);
      setNotice(`Đã xóa danh mục "${node.name}".`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xóa danh mục.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-line pb-4">
        <p className="text-[11px] uppercase tracking-[0.18em] text-muted">
          CATALOG · CÂY DANH MỤC CHA–CON ĐA CẤP
        </p>
        <h1 className="mt-1 font-headline text-2xl font-medium text-ink">
          Quản lý Danh mục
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

      {can('catalog.manage') && (
        <form
          onSubmit={handleCreate}
          className="grid grid-cols-1 gap-3 border border-line bg-surface p-5 md:grid-cols-5"
        >
          <input
            type="text"
            required
            minLength={2}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Tên danh mục *"
            className="border border-line bg-bg px-3 py-2 text-xs text-ink"
          />
          <input
            type="text"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="Slug SEO (tự sinh nếu trống)"
            className="border border-line bg-bg px-3 py-2 font-mono text-xs text-ink"
          />
          <select
            value={parentId}
            onChange={(e) => setParentId(e.target.value)}
            className="border border-line bg-bg px-3 py-2 text-xs text-ink"
          >
            <option value="">— Danh mục gốc (Root) —</option>
            {rows
              .filter((r) => r.depth < 2)
              .map((r) => (
                <option key={r.node.id} value={r.node.id}>
                  {'— '.repeat(r.depth)}
                  {r.node.name}
                </option>
              ))}
          </select>
          <input
            type="number"
            min={0}
            max={9999}
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value)}
            placeholder="Thứ tự"
            className="border border-line bg-bg px-3 py-2 font-mono text-xs text-ink"
          />
          <button
            type="submit"
            className="bg-ink px-4 py-2 text-xs font-medium uppercase tracking-[0.14em] text-on-ink hover:bg-muted"
          >
            Thêm danh mục
          </button>
        </form>
      )}

      <div className="overflow-x-auto border border-line">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-line bg-surface text-[11px] uppercase tracking-[0.12em] text-muted">
            <tr>
              <th className="px-4 py-3 font-medium">Cây danh mục</th>
              <th className="px-4 py-3 font-medium">Slug</th>
              <th className="px-4 py-3 font-medium">Thứ tự</th>
              <th className="px-4 py-3 font-medium">Sản phẩm</th>
              <th className="px-4 py-3 font-medium">Hiển thị</th>
              <th className="px-4 py-3 font-medium">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {loading ? (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-muted">
                  Đang tải cây danh mục...
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-muted">
                  Chưa có danh mục nào.
                </td>
              </tr>
            ) : (
              rows.map(({ node, depth }) => (
                <tr key={node.id} className="hover:bg-surface/50">
                  <td className="px-4 py-3 font-medium text-ink">
                    <span className="font-mono text-subtle">{'└─ '.repeat(depth)}</span>
                    {node.name}
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-muted">{node.slug}</td>
                  <td className="px-4 py-3 font-mono tabular-nums text-muted">
                    {node.sort_order}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-ink">
                    {node.total_product_count ?? node.direct_product_count ?? 0}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-block border px-2 py-0.5 font-mono text-[10px] uppercase ${
                        node.is_active
                          ? 'border-ink bg-ink text-on-ink'
                          : 'border-line bg-surface text-muted'
                      }`}
                    >
                      {node.is_active ? 'HIỆN' : 'ẨN'}
                    </span>
                  </td>
                  <td className="px-4 py-3 space-x-2">
                    {can('catalog.manage') && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleToggleActive(node)}
                          className="border border-line px-2.5 py-1 text-[11px] uppercase tracking-[0.1em] text-ink hover:border-ink"
                        >
                          {node.is_active ? 'Ẩn' : 'Hiện'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(node)}
                          className="border border-line px-2.5 py-1 text-[11px] uppercase tracking-[0.1em] text-muted hover:border-ink hover:text-ink"
                        >
                          Xóa
                        </button>
                      </>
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
