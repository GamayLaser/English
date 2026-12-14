import { searchText } from "../components/ui/searchText";
import { ResetFilters } from "../components/ui/SearchField";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import type { AdminUserSummary, UserProfile } from "@shared/schemas";
import { EnglishButton, EnglishEmptyState, EnglishFilterTabs, EnglishPageHeader } from "../components/english/EnglishUi";
import { Card, Modal, SearchField } from "../components/ui";
import { uiFieldClassName, uiFieldStyle } from "../components/ui/styles";
import { api } from "../lib/api";
import type { ThemeColors } from "../types";
import { CreateUserModal, InvitePanel, MenuPermissionModal, describeMenus } from "../components/admin/AdminExtras";

type UserFilter = "all" | "enabled" | "disabled" | "admin";

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

export default function AdminUsersPage({ c, user, onSessionEnded }: {
  c: ThemeColors;
  user: UserProfile | null;
  onSessionEnded: () => Promise<void>;
}) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<AdminUserSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<UserFilter>("all");

  const [passwordTarget, setPasswordTarget] = useState<AdminUserSummary | null>(null);
  const [nextPassword, setNextPassword] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<AdminUserSummary | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [menuTarget, setMenuTarget] = useState<AdminUserSummary | null>(null);

  const isAdmin = user?.role === "admin";
  const busy = busyId !== null;
  const closePasswordModal = useCallback(() => {
    if (busyId !== null) return;
    setPasswordTarget(null);
    setNextPassword("");
  }, [busyId]);
  const closeDeleteModal = useCallback(() => {
    if (busyId !== null) return;
    setDeleteTarget(null);
  }, [busyId]);

  const loadUsers = useCallback(async () => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await api.admin.listUsers();
      setRows(res.users);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载用户列表失败");
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const counts = useMemo(() => {
    let enabled = 0;
    let disabled = 0;
    let admins = 0;
    for (const r of rows) {
      if (r.isEnabled) enabled++;
      else disabled++;
      if (r.role === "admin") admins++;
    }
    return { total: rows.length, enabled, disabled, admins };
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = searchText(query);
    return rows.filter((row) => {
      if (filter === "enabled" && !row.isEnabled) return false;
      if (filter === "disabled" && row.isEnabled) return false;
      if (filter === "admin" && row.role !== "admin") return false;
      if (q && !searchText(row.username).includes(q)) return false;
      return true;
    });
  }, [rows, filter, query]);

  async function toggleEnabled(target: AdminUserSummary) {
    setBusyId(target.id);
    setError("");
    setNotice("");
    try {
      const next = !target.isEnabled;
      await api.admin.updateUser(target.id, { isEnabled: next });
      setRows((prev) => prev.map((r) => (r.id === target.id ? { ...r, isEnabled: next } : r)));
      setNotice(`已${next ? "启用" : "禁用"}账号「${target.username}」`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setBusyId(null);
    }
  }

  async function toggleRole(target: AdminUserSummary) {
    setBusyId(target.id);
    setError("");
    setNotice("");
    try {
      const nextRole = target.role === "admin" ? "member" : "admin";
      await api.admin.updateUser(target.id, { role: nextRole });
      setRows((prev) => prev.map((r) => (r.id === target.id ? { ...r, role: nextRole } : r)));
      setNotice(`已将「${target.username}」设为${nextRole === "admin" ? "管理员" : "普通成员"}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "修改权限失败");
    } finally {
      setBusyId(null);
    }
  }

  async function submitResetPassword(e: FormEvent) {
    e.preventDefault();
    if (!passwordTarget) return;
    const target = passwordTarget;
    setBusyId(target.id);
    setError("");
    setNotice("");
    try {
      await api.admin.updateUser(target.id, { password: nextPassword });
      setPasswordTarget(null);
      setNextPassword("");
      if (target.id === user?.id) {
        await onSessionEnded();
        return;
      }
      setNotice(`已重置「${target.username}」的登录密码，对方需重新登录`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "重置密码失败");
    } finally {
      setBusyId(null);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id);
    setError("");
    setNotice("");
    try {
      await api.admin.deleteUser(deleteTarget.id);
      setRows((prev) => prev.filter((r) => r.id !== deleteTarget.id));
      setNotice(`已删除账号「${deleteTarget.username}」`);
      setDeleteTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
    } finally {
      setBusyId(null);
    }
  }

  if (!user) {
    return (
      <div className="max-w-3xl mx-auto py-8 zen-page-enter">
        <EnglishEmptyState
          c={c}
          title="请先登录管理员账号"
          description="用户管理仅对管理员开放。请使用管理员账号登录后查看注册用户列表。"
          action={
            <EnglishButton variant="primary" c={c} onClick={() => navigate("/login?redirect=%2Fadmin")}>
              前往登录
            </EnglishButton>
          }
        />
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="max-w-3xl mx-auto py-8 zen-page-enter">
        <EnglishEmptyState
          c={c}
          title="无管理员权限"
          description={`当前登录账号「${user.username}」为普通成员，不能查看或管理其他注册用户。`}
          action={
            <EnglishButton variant="secondary" c={c} onClick={() => navigate("/today")}>
              返回学习工作台
            </EnglishButton>
          }
        />
      </div>
    );
  }

  return (
    <div className="container-page space-y-4 pb-8 zen-page-enter">
      <EnglishPageHeader
        c={c}
        title="注册用户管理"
        aside={
          <div className="flex flex-wrap gap-2">
            <EnglishButton variant="primary" c={c} disabled={busy} onClick={() => setCreateOpen(true)}>
              新建账号
            </EnglishButton>
            <EnglishButton variant="secondary" c={c} disabled={loading || busy} onClick={() => void loadUsers()}>
              {loading ? "刷新中…" : "刷新列表"}
            </EnglishButton>
          </div>
        }
      >
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
          {[
            { label: "总注册用户", value: counts.total, color: c.fg },
            { label: "正常启用", value: counts.enabled, color: c.success },
            { label: "已禁用", value: counts.disabled, color: c.danger },
            { label: "管理员", value: counts.admins, color: c.accent },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl px-3 py-2.5"
              style={{ background: c.bg, border: `1px solid ${c.borderSub}` }}
            >
              <p className="text-xs" style={{ color: c.fgMuted }}>{stat.label}</p>
              <p className="mt-0.5 text-xl font-bold zen-tnum" style={{ color: stat.color }}>{stat.value}</p>
            </div>
          ))}
        </div>
      </EnglishPageHeader>

      {error && (
        <p className="rounded-xl px-3.5 py-2.5 text-xs" style={{ background: c.dangerDim, color: c.danger }}>
          {error}
        </p>
      )}
      {notice && (
        <p className="rounded-xl px-3.5 py-2.5 text-xs" style={{ background: c.successDim, color: c.success }}>
          {notice}
        </p>
      )}

      <Card c={c}>
        <div className="p-3.5 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <EnglishFilterTabs
              c={c}
              ariaLabel="用户状态筛选"
              value={filter}
              onChange={(v) => setFilter(v as UserFilter)}
              tabs={[
                { id: "all", label: `全部 (${counts.total})` },
                { id: "enabled", label: `正常 (${counts.enabled})` },
                { id: "disabled", label: `已禁用 (${counts.disabled})` },
                { id: "admin", label: `管理员 (${counts.admins})` },
              ]}
            />
            <SearchField
              c={c}
              value={query}
              onChange={setQuery}
              label="搜索用户名"
              placeholder="搜索用户名…"
              className="sm:max-w-[260px]"
            />
            {(query || filter !== "all") && <ResetFilters onClick={()=>{setQuery("");setFilter("all");}} />}
          </div>

          {loading ? (
            <p className="py-10 text-center text-sm" style={{ color: c.fgMuted }}>正在读取注册用户…</p>
          ) : filteredRows.length === 0 ? (
            <p className="py-10 text-center text-sm" style={{ color: c.fgMuted }}>没有符合条件的注册用户</p>
          ) : (
            <div className="space-y-2.5">
              {filteredRows.map((row) => {
                const isSelf = row.id === user.id;
                return (
                  <div
                    key={row.id}
                    aria-busy={busyId === row.id}
                    className="rounded-xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                    style={{ background: c.bg, border: `1px solid ${c.borderSub}` }}
                  >
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold break-all" style={{ color: c.fg }}>
                          {row.username}
                        </span>
                        <span
                          className="rounded-full px-2 py-0.5 text-xs font-medium"
                          style={
                            row.role === "admin"
                              ? { background: c.accentDim, color: c.accent }
                              : { background: c.inputBg, color: c.fgMuted }
                          }
                        >
                          {row.role === "admin" ? "管理员" : "成员"}
                        </span>
                        <span
                          className="rounded-full px-2 py-0.5 text-xs font-medium"
                          style={
                            row.isEnabled
                              ? { background: c.successDim, color: c.success }
                              : { background: c.dangerDim, color: c.danger }
                          }
                        >
                          {row.isEnabled ? "正常" : "已禁用"}
                        </span>
                        {isSelf && (
                          <span className="text-xs" style={{ color: c.fgMuted }}>
                            （当前登录）
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs zen-tnum" style={{ color: c.fgMuted }}>
                        <span>注册：{formatDateTime(row.createdAt)}</span>
                        <span>活跃：{formatDateTime(row.lastActiveAt)}</span>
                        <span>云端记录：{row.recordCount} 条</span>
                        <span>最近同步：{formatDateTime(row.lastSyncAt)}</span>
                        <span>权限：{describeMenus({ role: row.role, allowedMenus: row.allowedMenus ?? [] })}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <EnglishButton
                        variant="secondary"
                        c={c}
                        disabled={isSelf || busy}
                        onClick={() => void toggleEnabled(row)}
                      >
                        {row.isEnabled ? "禁用" : "启用"}
                      </EnglishButton>
                      <EnglishButton
                        variant="secondary"
                        c={c}
                        disabled={isSelf || busy}
                        onClick={() => void toggleRole(row)}
                      >
                        {row.role === "admin" ? "设为成员" : "设为管理员"}
                      </EnglishButton>
                      <EnglishButton
                        variant="secondary"
                        c={c}
                        disabled={busy}
                        onClick={() => {
                          setNextPassword("");
                          setPasswordTarget(row);
                        }}
                      >
                        重置密码
                      </EnglishButton>
                      <EnglishButton
                        variant="secondary"
                        c={c}
                        disabled={busy || row.role === "admin"}
                        onClick={() => setMenuTarget(row)}
                      >
                        模块权限
                      </EnglishButton>
                      <EnglishButton
                        variant="ghost"
                        c={c}
                        disabled={isSelf || busy}
                        style={isSelf ? undefined : { color: c.danger }}
                        onClick={() => setDeleteTarget(row)}
                      >
                        删除
                      </EnglishButton>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Card>

      <InvitePanel c={c} />

      <CreateUserModal
        c={c}
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(created) => {
          setRows((prev) => [created, ...prev]);
          setNotice(`已创建账号「${created.username}」`);
        }}
      />
      <MenuPermissionModal
        c={c}
        target={menuTarget}
        onClose={() => setMenuTarget(null)}
        onSaved={(id, menus) => {
          setRows((prev) => prev.map((r) => (r.id === id ? { ...r, allowedMenus: menus } : r)));
          setNotice("已更新模块权限，对方刷新页面后生效");
        }}
      />

      <Modal
        open={Boolean(passwordTarget)}
        onClose={closePasswordModal}
        label="重置用户密码"
        c={c}
      >
        <form onSubmit={submitResetPassword} className="p-5 space-y-4">
          <div>
            <h3 className="text-base font-semibold" style={{ color: c.fg }}>
              重置密码 · {passwordTarget?.username}
            </h3>
            <p className="mt-1 text-xs" style={{ color: c.fgMuted }}>
              设置新密码后，该用户所有已登录会话将自动失效，需使用新密码重新登录。
            </p>
          </div>
          <input
            type="password"
            aria-label="新密码"
            autoComplete="new-password"
            disabled={busy}
            required
            minLength={8}
            maxLength={256}
            value={nextPassword}
            onChange={(e) => setNextPassword(e.target.value)}
            placeholder="请输入新密码（至少 8 位）"
            className={uiFieldClassName()}
            style={uiFieldStyle(c)}
          />
          <div className="flex justify-end gap-2">
            <EnglishButton type="button" variant="ghost" c={c} disabled={busy} onClick={closePasswordModal}>
              取消
            </EnglishButton>
            <EnglishButton type="submit" variant="primary" c={c} disabled={busy}>
              {busy ? "正在重置…" : "确认重置"}
            </EnglishButton>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={closeDeleteModal}
        label="确认删除账号"
        c={c}
      >
        <div className="p-5 space-y-4">
          <div>
            <h3 className="text-base font-semibold" style={{ color: c.fg }}>
              删除账号「{deleteTarget?.username}」？
            </h3>
            <p className="mt-1 text-xs leading-relaxed" style={{ color: c.fgMuted }}>
              删除后无法恢复，该账号在云端同步的 {deleteTarget?.recordCount ?? 0} 条学习记录也会一并清空。
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <EnglishButton type="button" variant="ghost" c={c} disabled={busy} onClick={closeDeleteModal}>
              取消
            </EnglishButton>
            <EnglishButton
              type="button"
              variant="primary"
              c={c}
              disabled={busy}
              style={{ background: c.danger, color: "#fff" }}
              onClick={() => void confirmDelete()}
            >
              {busy ? "正在删除…" : "确认删除"}
            </EnglishButton>
          </div>
        </div>
      </Modal>
    </div>
  );
}
