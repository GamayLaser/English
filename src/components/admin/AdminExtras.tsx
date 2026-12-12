import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { AdminInviteSummary, AdminUserSummary } from "@shared/schemas";
import { ALL_MENU_IDS, MENU_MODULES, resolveAllowedModules } from "@shared/menus";
import { EnglishButton } from "../english/EnglishUi";
import { Card, Modal } from "../ui";
import { uiFieldClassName, uiFieldStyle } from "../ui/styles";
import { api } from "../../lib/api";
import type { ThemeColors } from "../../types";

function fmt(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function describeMenus(user: { role: string; allowedMenus: string[] }): string {
  const granted = resolveAllowedModules(user);
  if (granted.size === ALL_MENU_IDS.length) return "全部模块";
  return `${granted.size}/${ALL_MENU_IDS.length} 个模块`;
}

function MenuChecklist({ c, value, onChange, disabled }: { c: ThemeColors; value: Set<string>; onChange: (next: Set<string>) => void; disabled?: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {MENU_MODULES.map((m) => {
        const checked = value.has(m.id);
        return (
          <label key={m.id} className="flex min-h-11 items-center gap-2 rounded-xl px-3 text-[13px] cursor-pointer" style={{ background: checked ? c.accentDim : c.inputBg, color: checked ? c.accent : c.fgSub, border: `1px solid ${checked ? c.accentDim : c.borderSub}` }}>
            <input
              type="checkbox"
              className="size-4 accent-[var(--accent-primary)]"
              checked={checked}
              disabled={disabled}
              onChange={() => {
                const next = new Set(value);
                if (checked) next.delete(m.id); else next.add(m.id);
                onChange(next);
              }}
            />
            {m.label}
          </label>
        );
      })}
    </div>
  );
}

export function CreateUserModal({ c, open, onClose, onCreated }: { c: ThemeColors; open: boolean; onClose: () => void; onCreated: (user: AdminUserSummary) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"member" | "admin">("member");
  const [menus, setMenus] = useState<Set<string>>(() => new Set(ALL_MENU_IDS));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setUsername(""); setPassword(""); setRole("member"); setMenus(new Set(ALL_MENU_IDS)); setError("");
  }, [open]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      const res = await api.admin.createUser({ username, password, role, allowedMenus: role === "admin" ? ["*"] : [...menus] });
      onCreated(res.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={() => { if (!busy) onClose(); }} label="新建账号" c={c}>
      <form onSubmit={submit} className="p-5 space-y-4">
        <div>
          <h3 className="text-base font-semibold" style={{ color: c.fg }}>直接创建账号</h3>
          <p className="mt-1 text-[13px]" style={{ color: c.fgMuted }}>创建后把用户名和初始密码告诉对方，对方即可登录。</p>
        </div>
        {error && <p role="alert" className="rounded-xl px-3.5 py-2.5 text-[13px]" style={{ background: c.dangerDim, color: c.danger }}>{error}</p>}
        <input aria-label="用户名" required minLength={3} maxLength={64} autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="用户名（至少 3 位）" className={uiFieldClassName()} style={uiFieldStyle(c)} />
        <input aria-label="初始密码" type="text" required minLength={8} maxLength={256} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="初始密码（至少 8 位）" className={uiFieldClassName()} style={uiFieldStyle(c)} />
        <div className="grid grid-cols-2 gap-2">
          {(["member", "admin"] as const).map((r) => (
            <button key={r} type="button" onClick={() => setRole(r)} className="min-h-11 rounded-xl text-[13px] font-medium cursor-pointer" style={role === r ? { background: c.accent, color: c.accentFg } : { background: c.inputBg, color: c.fgSub, border: `1px solid ${c.borderSub}` }}>
              {r === "member" ? "普通成员" : "管理员"}
            </button>
          ))}
        </div>
        {role === "member" && (
          <div className="space-y-2">
            <p className="text-[13px] font-medium" style={{ color: c.fgSub }}>可访问模块</p>
            <MenuChecklist c={c} value={menus} onChange={setMenus} disabled={busy} />
          </div>
        )}
        <div className="flex justify-end gap-2">
          <EnglishButton type="button" variant="ghost" c={c} disabled={busy} onClick={onClose}>取消</EnglishButton>
          <EnglishButton type="submit" variant="primary" c={c} disabled={busy || (role === "member" && menus.size === 0)}>{busy ? "正在创建…" : "创建账号"}</EnglishButton>
        </div>
      </form>
    </Modal>
  );
}

export function MenuPermissionModal({ c, target, onClose, onSaved }: { c: ThemeColors; target: AdminUserSummary | null; onClose: () => void; onSaved: (id: string, menus: string[]) => void }) {
  const [menus, setMenus] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (target) { setMenus(new Set(resolveAllowedModules(target))); setError(""); }
  }, [target]);

  async function save() {
    if (!target) return;
    setBusy(true); setError("");
    try {
      const list = menus.size === ALL_MENU_IDS.length ? ["*"] : [...menus];
      await api.admin.updateUser(target.id, { allowedMenus: list });
      onSaved(target.id, list);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={Boolean(target)} onClose={() => { if (!busy) onClose(); }} label="模块权限" c={c}>
      <div className="p-5 space-y-4">
        <div>
          <h3 className="text-base font-semibold" style={{ color: c.fg }}>模块权限 · {target?.username}</h3>
          <p className="mt-1 text-[13px]" style={{ color: c.fgMuted }}>
            {target?.role === "admin" ? "管理员始终拥有全部模块。" : "未勾选的模块会从导航中隐藏，直接访问也会被拦截。今日、错题、收藏和报告始终可用。"}
          </p>
        </div>
        {error && <p role="alert" className="rounded-xl px-3.5 py-2.5 text-[13px]" style={{ background: c.dangerDim, color: c.danger }}>{error}</p>}
        <MenuChecklist c={c} value={menus} onChange={setMenus} disabled={busy || target?.role === "admin"} />
        <div className="flex flex-wrap justify-between gap-2">
          <EnglishButton type="button" variant="ghost" c={c} disabled={busy || target?.role === "admin"} onClick={() => setMenus(new Set(ALL_MENU_IDS))}>全选</EnglishButton>
          <div className="flex gap-2">
            <EnglishButton type="button" variant="ghost" c={c} disabled={busy} onClick={onClose}>取消</EnglishButton>
            <EnglishButton type="button" variant="primary" c={c} disabled={busy || menus.size === 0 || target?.role === "admin"} onClick={() => void save()}>{busy ? "正在保存…" : "保存"}</EnglishButton>
          </div>
        </div>
      </div>
    </Modal>
  );
}

export function InvitePanel({ c }: { c: ThemeColors }) {
  const [invites, setInvites] = useState<AdminInviteSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [maxUses, setMaxUses] = useState(1);
  const [days, setDays] = useState(14);
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try { setInvites((await api.admin.listInvites()).invites); }
    catch (err) { setError(err instanceof Error ? err.message : "读取邀请码失败"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      const res = await api.admin.createInvites({ maxUses, expiresInDays: days, note });
      setInvites((prev) => [...res.invites, ...prev]);
      setNote("");
    } catch (err) { setError(err instanceof Error ? err.message : "生成失败"); }
    finally { setBusy(false); }
  }

  async function disable(code: string) {
    setBusy(true); setError("");
    try {
      await api.admin.disableInvite(code);
      setInvites((prev) => prev.map((i) => (i.code === code ? { ...i, disabled: true } : i)));
    } catch (err) { setError(err instanceof Error ? err.message : "停用失败"); }
    finally { setBusy(false); }
  }

  async function copy(code: string) {
    try { await navigator.clipboard.writeText(code); setCopied(code); window.setTimeout(() => setCopied(""), 1500); } catch { /* clipboard unavailable */ }
  }

  const statusOf = (i: AdminInviteSummary) => {
    if (i.disabled) return { label: "已停用", color: c.fgMuted, bg: c.inputBg };
    if (i.usedCount >= i.maxUses) return { label: "已用完", color: c.fgMuted, bg: c.inputBg };
    if (i.expiresAt && new Date(i.expiresAt).getTime() <= Date.now()) return { label: "已过期", color: c.warning, bg: c.warningDim };
    return { label: "可用", color: c.success, bg: c.successDim };
  };

  return (
    <Card c={c}>
      <div className="p-3.5 sm:p-5 space-y-4">
        <div>
          <h2 className="text-[15px] font-semibold" style={{ color: c.fg }}>邀请码</h2>
          <p className="mt-1 text-[13px]" style={{ color: c.fgMuted }}>新用户在注册页填写邀请码即可自助注册。设置 ALLOW_OPEN_REGISTRATION=0 后，注册只接受邀请码。</p>
        </div>
        <form onSubmit={create} className="grid grid-cols-2 sm:grid-cols-[110px_110px_1fr_auto] gap-2 items-center">
          <label className="text-[12px]" style={{ color: c.fgSub }}>可用次数
            <input type="number" min={1} max={500} value={maxUses} onChange={(e) => setMaxUses(Math.max(1, Math.min(500, Number(e.target.value) || 1)))} className={uiFieldClassName()} style={uiFieldStyle(c)} />
          </label>
          <label className="text-[12px]" style={{ color: c.fgSub }}>有效天数（0=永久）
            <input type="number" min={0} max={365} value={days} onChange={(e) => setDays(Math.max(0, Math.min(365, Number(e.target.value) || 0)))} className={uiFieldClassName()} style={uiFieldStyle(c)} />
          </label>
          <label className="col-span-2 sm:col-span-1 text-[12px]" style={{ color: c.fgSub }}>备注
            <input maxLength={120} value={note} onChange={(e) => setNote(e.target.value)} placeholder="例如：给小王" className={uiFieldClassName()} style={uiFieldStyle(c)} />
          </label>
          <EnglishButton type="submit" variant="primary" c={c} disabled={busy} className="col-span-2 sm:col-span-1 sm:self-end">生成邀请码</EnglishButton>
        </form>
        {error && <p role="alert" className="rounded-xl px-3.5 py-2.5 text-[13px]" style={{ background: c.dangerDim, color: c.danger }}>{error}</p>}
        {loading ? (
          <p className="py-6 text-center text-sm" style={{ color: c.fgMuted }}>正在读取邀请码…</p>
        ) : invites.length === 0 ? (
          <p className="py-6 text-center text-sm" style={{ color: c.fgMuted }}>还没有邀请码</p>
        ) : (
          <div className="space-y-2">
            {invites.map((i) => {
              const st = statusOf(i);
              const usable = st.label === "可用";
              return (
                <div key={i.code} className="rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2" style={{ background: c.bg, border: `1px solid ${c.borderSub}` }}>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="text-[14px] font-semibold tracking-wider" style={{ color: c.fg }}>{i.code}</code>
                      <span className="rounded-full px-2 py-0.5 text-[12px] font-medium" style={{ background: st.bg, color: st.color }}>{st.label}</span>
                      {i.note && <span className="text-[12px]" style={{ color: c.fgMuted }}>{i.note}</span>}
                    </div>
                    <p className="text-[12px] zen-tnum" style={{ color: c.fgMuted }}>已用 {i.usedCount}/{i.maxUses} · 到期 {i.expiresAt ? fmt(i.expiresAt) : "永久"} · 创建 {fmt(i.createdAt)}</p>
                  </div>
                  <div className="flex gap-2 shrink-0">
                    <EnglishButton variant="secondary" c={c} disabled={!usable} onClick={() => void copy(i.code)}>{copied === i.code ? "已复制" : "复制"}</EnglishButton>
                    <EnglishButton variant="ghost" c={c} disabled={busy || !usable} style={usable ? { color: c.danger } : undefined} onClick={() => void disable(i.code)}>停用</EnglishButton>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Card>
  );
}
