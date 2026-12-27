'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAdminAuth } from '@/components/admin/AdminShell';
import {
  createAdminStaffUser,
  fetchAdminPermissions,
  fetchAdminRoles,
  fetchAdminUsers,
  updateAdminRolePermissions,
  updateAdminUser,
  type AdminPermissionItem,
  type AdminRoleItem,
  type AdminUserItem,
} from '@/lib/admin-api';

const STAFF_ROLE_OPTIONS = [
  'CS_STAFF',
  'ORDER_STAFF',
  'WAREHOUSE_MANAGER',
  'ADMIN',
  'SUPER_ADMIN',
];

export default function AdminUsersRbacPage() {
  const { user, can } = useAdminAuth();
  const [tab, setTab] = useState<'staff' | 'rbac'>('staff');
  const [staff, setStaff] = useState<AdminUserItem[]>([]);
  const [roles, setRoles] = useState<AdminRoleItem[]>([]);
  const [permissions, setPermissions] = useState<AdminPermissionItem[]>([]);
  const [selectedRoleId, setSelectedRoleId] = useState<string>('');
  const [selectedPerms, setSelectedPerms] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Create staff form
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newRole, setNewRole] = useState('ORDER_STAFF');

  // Lock modal
  const [lockTarget, setLockTarget] = useState<AdminUserItem | null>(null);
  const [lockReason, setLockReason] = useState('');

  const loadStaff = useCallback(async () => {
    if (!can('users.staff.read')) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminUsers({ scope: 'staff', q: q || undefined, limit: 50 });
      setStaff(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải danh sách nhân sự.');
    } finally {
      setLoading(false);
    }
  }, [can, q]);

  const loadRbac = useCallback(async () => {
    if (!can('rbac.read')) return;
    setLoading(true);
    setError(null);
    try {
      const [r, p] = await Promise.all([fetchAdminRoles(), fetchAdminPermissions()]);
      setRoles(r);
      setPermissions(p);
      if (r.length > 0) {
        const current = r.find((item) => item.id === selectedRoleId) ?? r[0];
        setSelectedRoleId(current.id);
        setSelectedPerms(new Set(current.permissions));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải ma trận RBAC.');
    } finally {
      setLoading(false);
    }
  }, [can, selectedRoleId]);

  useEffect(() => {
    if (tab === 'staff') void loadStaff();
    else void loadRbac();
  }, [tab, loadStaff, loadRbac]);

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await createAdminStaffUser({
        email: newEmail,
        full_name: newName,
        phone: newPhone || null,
        role_code: newRole,
      });
      setNewEmail('');
      setNewName('');
      setNewPhone('');
      setNotice('Đã tạo tài khoản nhân sự mới và ghi nhận Audit Log.');
      await loadStaff();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo nhân sự.');
    }
  };

  const handleRoleChange = async (target: AdminUserItem, nextRole: string) => {
    setError(null);
    setNotice(null);
    try {
      await updateAdminUser(target.id, { role_code: nextRole });
      setNotice(`Đã cập nhật vai trò của ${target.email} thành ${nextRole}.`);
      await loadStaff();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đổi vai trò.');
    }
  };

  const handleConfirmLock = async () => {
    if (!lockTarget) return;
    setError(null);
    setNotice(null);
    try {
      await updateAdminUser(lockTarget.id, {
        status: 'LOCKED',
        lock_reason: lockReason,
      });
      setNotice(`Đã khóa tài khoản ${lockTarget.email} và thu hồi toàn bộ phiên.`);
      setLockTarget(null);
      setLockReason('');
      await loadStaff();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể khóa tài khoản.');
    }
  };

  const handleUnlock = async (target: AdminUserItem) => {
    setError(null);
    setNotice(null);
    try {
      await updateAdminUser(target.id, { status: 'ACTIVE' });
      setNotice(`Đã mở khóa tài khoản ${target.email}.`);
      await loadStaff();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể mở khóa tài khoản.');
    }
  };

  const handleSavePermissions = async () => {
    if (!selectedRoleId) return;
    setError(null);
    setNotice(null);
    try {
      await updateAdminRolePermissions(selectedRoleId, Array.from(selectedPerms));
      setNotice('Đã lưu ma trận quyền và ghi nhận Audit Log.');
      await loadRbac();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu quyền.');
    }
  };

  const activeRole = roles.find((r) => r.id === selectedRoleId);
  const permsByModule = permissions.reduce<Record<string, AdminPermissionItem[]>>((acc, p) => {
    acc[p.module] = acc[p.module] ?? [];
    acc[p.module].push(p);
    return acc;
  }, {});

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.18em] text-muted">
            QUẢN TRỊ HỆ THỐNG · RBAC 6 VAI TRÒ
          </p>
          <h1 className="mt-1 font-headline text-2xl font-medium text-ink">
            Nhân sự & Ma trận Phân quyền
          </h1>
        </div>
        <div className="flex border border-line">
          <button
            type="button"
            onClick={() => setTab('staff')}
            className={`px-4 py-2 text-xs uppercase tracking-[0.14em] ${
              tab === 'staff' ? 'bg-ink text-on-ink' : 'bg-bg text-ink hover:bg-surface'
            }`}
          >
            Nhân sự
          </button>
          {can('rbac.read') && (
            <button
              type="button"
              onClick={() => setTab('rbac')}
              className={`border-l border-line px-4 py-2 text-xs uppercase tracking-[0.14em] ${
                tab === 'rbac' ? 'bg-ink text-on-ink' : 'bg-bg text-ink hover:bg-surface'
              }`}
            >
              Ma trận RBAC
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="border border-ink bg-surface px-4 py-3 text-xs text-ink">
          {notice}
        </div>
      )}
      {error && (
        <div className="border border-ink bg-surface px-4 py-3 text-xs font-medium text-ink">
          Lỗi: {error}
        </div>
      )}

      {tab === 'staff' ? (
        <div className="space-y-6">
          {can('users.staff.manage') && (
            <form
              onSubmit={handleCreateStaff}
              className="grid grid-cols-1 gap-3 border border-line bg-surface p-5 md:grid-cols-5"
            >
              <input
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="Email nhân sự"
                className="border border-line bg-bg px-3 py-2 text-xs text-ink focus:border-ink focus:outline-none"
              />
              <input
                type="text"
                required
                minLength={2}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Họ và tên"
                className="border border-line bg-bg px-3 py-2 text-xs text-ink focus:border-ink focus:outline-none"
              />
              <input
                type="text"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="Số điện thoại (tùy chọn)"
                className="border border-line bg-bg px-3 py-2 text-xs text-ink focus:border-ink focus:outline-none"
              />
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value)}
                className="border border-line bg-bg px-3 py-2 text-xs text-ink focus:border-ink focus:outline-none"
              >
                {STAFF_ROLE_OPTIONS.filter(
                  (r) =>
                    user.roles.includes('SUPER_ADMIN') ||
                    (r !== 'ADMIN' && r !== 'SUPER_ADMIN'),
                ).map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="bg-ink px-4 py-2 text-xs font-medium uppercase tracking-[0.14em] text-on-ink hover:bg-muted"
              >
                Thêm nhân sự
              </button>
            </form>
          )}

          <div className="flex items-center gap-3">
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Tìm theo email, họ tên, số điện thoại..."
              className="w-full max-w-sm border border-line bg-bg px-3 py-2 text-xs text-ink focus:border-ink focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void loadStaff()}
              className="border border-line bg-surface px-4 py-2 text-xs uppercase tracking-[0.14em] text-ink hover:border-ink"
            >
              Lọc
            </button>
          </div>

          <div className="overflow-x-auto border border-line">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-surface text-[11px] uppercase tracking-[0.12em] text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Nhân sự</th>
                  <th className="px-4 py-3 font-medium">Vai trò</th>
                  <th className="px-4 py-3 font-medium">Trạng thái</th>
                  <th className="px-4 py-3 font-medium">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {loading ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-muted">
                      Đang tải danh sách nhân sự...
                    </td>
                  </tr>
                ) : staff.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-muted">
                      Không có tài khoản nhân sự nào khớp điều kiện.
                    </td>
                  </tr>
                ) : (
                  staff.map((item) => {
                    const isSelf = item.id === user.id;
                    const actorIsSuperAdmin = user.roles.includes('SUPER_ADMIN');
                    const targetIsAdminOrAbove =
                      item.primary_role === 'ADMIN' || item.primary_role === 'SUPER_ADMIN';
                    const canManageTarget =
                      can('users.staff.manage') &&
                      !isSelf &&
                      (actorIsSuperAdmin || !targetIsAdminOrAbove);
                    const assignableRoles = STAFF_ROLE_OPTIONS.filter(
                      (r) =>
                        actorIsSuperAdmin ||
                        (r !== 'ADMIN' && r !== 'SUPER_ADMIN'),
                    );
                    return (
                      <tr key={item.id} className="hover:bg-surface/50">
                        <td className="px-4 py-3">
                          <p className="font-medium text-ink">
                            {item.full_name} {isSelf && <span className="text-muted">(Bạn)</span>}
                          </p>
                          <p className="font-mono text-[11px] text-muted">{item.email}</p>
                        </td>
                        <td className="px-4 py-3">
                          {canManageTarget ? (
                            <select
                              value={item.primary_role}
                              onChange={(e) => void handleRoleChange(item, e.target.value)}
                              className="border border-line bg-bg px-2 py-1 font-mono text-[11px] text-ink"
                            >
                              {assignableRoles.map((r) => (
                                <option key={r} value={r}>
                                  {r}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="font-mono text-[11px] text-ink">
                              {item.primary_role}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-block border px-2 py-0.5 font-mono text-[10px] uppercase ${
                              item.status === 'ACTIVE'
                                ? 'border-ink bg-ink text-on-ink'
                                : 'border-line bg-surface text-muted'
                            }`}
                          >
                            {item.status}
                          </span>
                          {item.lock_reason && (
                            <p className="mt-1 text-[11px] text-muted">{item.lock_reason}</p>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {canManageTarget && (
                            item.status === 'LOCKED' ? (
                              <button
                                type="button"
                                onClick={() => void handleUnlock(item)}
                                className="border border-line px-3 py-1 text-[11px] uppercase tracking-[0.12em] text-ink hover:border-ink"
                              >
                                Mở khóa
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setLockTarget(item);
                                  setLockReason('');
                                }}
                                className="border border-ink px-3 py-1 text-[11px] uppercase tracking-[0.12em] text-ink hover:bg-ink hover:text-on-ink"
                              >
                                Khóa tài khoản
                              </button>
                            )
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
          <div className="border border-line bg-surface">
            <p className="border-b border-line px-4 py-3 text-[11px] uppercase tracking-[0.14em] text-muted">
              6 Vai trò hệ thống
            </p>
            <ul className="divide-y divide-line">
              {roles.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedRoleId(r.id);
                      setSelectedPerms(new Set(r.permissions));
                    }}
                    className={`flex w-full items-center justify-between px-4 py-3 text-left text-xs ${
                      r.id === selectedRoleId ? 'bg-ink text-on-ink' : 'hover:bg-bg'
                    }`}
                  >
                    <div>
                      <p className="font-mono text-[11px] font-medium">{r.code}</p>
                      <p
                        className={`text-[11px] ${
                          r.id === selectedRoleId ? 'text-on-ink/75' : 'text-muted'
                        }`}
                      >
                        {r.name}
                      </p>
                    </div>
                    <span className="font-mono text-[11px] tabular-nums">
                      {r.users_count}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="border border-line bg-bg p-5">
            {activeRole ? (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
                  <div>
                    <h2 className="font-headline text-lg font-medium text-ink">
                      {activeRole.name} ({activeRole.code})
                    </h2>
                    <p className="text-xs text-muted">{activeRole.description}</p>
                  </div>
                  {can('rbac.manage') && activeRole.code !== 'SUPER_ADMIN' && (
                    <button
                      type="button"
                      onClick={() => void handleSavePermissions()}
                      className="bg-ink px-4 py-2 text-xs font-medium uppercase tracking-[0.14em] text-on-ink hover:bg-muted"
                    >
                      Lưu phân quyền
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {Object.entries(permsByModule).map(([mod, list]) => (
                    <div key={mod} className="border border-line bg-surface p-4">
                      <p className="mb-2 font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-ink">
                        {mod}
                      </p>
                      <div className="space-y-1.5">
                        {list.map((perm) => {
                          const checked =
                            activeRole.code === 'SUPER_ADMIN' ||
                            selectedPerms.has(perm.key);
                          const editable =
                            can('rbac.manage') && activeRole.code !== 'SUPER_ADMIN';
                          return (
                            <label
                              key={perm.id}
                              className="flex items-start gap-2 text-xs text-ink"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={!editable}
                                onChange={(e) => {
                                  const next = new Set(selectedPerms);
                                  if (e.target.checked) next.add(perm.key);
                                  else next.delete(perm.key);
                                  setSelectedPerms(next);
                                }}
                                className="mt-0.5 accent-ink"
                              />
                              <span>
                                <span className="font-mono text-[11px]">{perm.key}</span>
                                {perm.description && (
                                  <span className="block text-[11px] text-muted">
                                    {perm.description}
                                  </span>
                                )}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted">Chọn một vai trò để xem ma trận quyền.</p>
            )}
          </div>
        </div>
      )}

      {lockTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4">
          <div className="w-full max-w-md border border-ink bg-bg p-6">
            <h3 className="font-headline text-lg font-medium text-ink">
              Khóa tài khoản {lockTarget.email}
            </h3>
            <p className="mt-1 text-xs text-muted">
              Toàn bộ phiên đăng nhập của tài khoản sẽ bị thu hồi ngay lập tức. Nhập lý do (tối thiểu 10 ký tự).
            </p>
            <textarea
              rows={3}
              value={lockReason}
              onChange={(e) => setLockReason(e.target.value)}
              placeholder="Ví dụ: Nhân sự đã nghỉ việc từ ngày..."
              className="mt-4 w-full border border-line bg-surface p-3 text-xs text-ink focus:border-ink focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLockTarget(null)}
                className="border border-line px-4 py-2 text-xs uppercase tracking-[0.12em] text-ink"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={lockReason.trim().length < 10}
                onClick={() => void handleConfirmLock()}
                className="bg-ink px-4 py-2 text-xs uppercase tracking-[0.12em] text-on-ink disabled:opacity-40"
              >
                Xác nhận khóa
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
