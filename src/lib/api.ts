import type { AdminInviteSummary, AdminUserSummary, AuthConfig, UserProfile } from "@shared/schemas";
import { postAiChat } from "../features/ai/chatRequest";
import { nativeAuthHeaders, resolveApiUrl, setNativeAuthToken } from "../features/native/nativeApp";

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(resolveApiUrl(url), {
    credentials: "include",
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...nativeAuthHeaders(),
      ...init?.headers,
    },
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(err?.error || `请求失败 (${res.status})`);
  }
  return (await res.json()) as T;
}

type HealthInfo = { status: string; runtime: string; cardsCdnUrl: string; mediaCdnUrl?: string; authRequired?: boolean; mediaAuthRequired?: boolean };

let cachedHealth: HealthInfo | null = null;
let healthPromise: Promise<HealthInfo> | null = null;

export const api = {
  auth: {
    me: () => requestJson<{ user: UserProfile | null }>("/api/auth/me"),
    login: async (username: string, password: string) => {
      const res = await requestJson<{ user: UserProfile; token?: string }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
      if (res.token) setNativeAuthToken(res.token);
      return { user: res.user };
    },
    config: () => requestJson<AuthConfig>("/api/auth/config"),
    register: async (username: string, password: string, inviteCode?: string) => {
      const res = await requestJson<{ user: UserProfile; token?: string }>("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({ username, password, ...(inviteCode?.trim() ? { inviteCode: inviteCode.trim() } : {}) }),
      });
      if (res.token) setNativeAuthToken(res.token);
      return { user: res.user };
    },
    logout: async () => {
      try {
        return await requestJson<{ ok: boolean }>("/api/auth/logout", { method: "POST" });
      } finally {
        setNativeAuthToken(null);
      }
    },
  },
  health: () => {
    if (cachedHealth) return Promise.resolve(cachedHealth);
    if (!healthPromise) {
      healthPromise = requestJson<HealthInfo>("/api/health")
        .then((res) => {
          cachedHealth = res;
          return res;
        })
        .catch((err) => {
          healthPromise = null;
          throw err;
        });
    }
    return healthPromise;
  },
  ai: {
    chat: (body: string) => postAiChat(body),
  },
  admin: {
    listUsers: () => requestJson<{ users: AdminUserSummary[] }>("/api/admin/users"),
    createUser: (body: { username: string; password: string; role?: "admin" | "member"; allowedMenus?: string[] }) =>
      requestJson<{ user: AdminUserSummary }>("/api/admin/users", { method: "POST", body: JSON.stringify(body) }),
    listInvites: () => requestJson<{ invites: AdminInviteSummary[] }>("/api/admin/invites"),
    createInvites: (body: { maxUses?: number; expiresInDays?: number; note?: string; count?: number }) =>
      requestJson<{ invites: AdminInviteSummary[] }>("/api/admin/invites", { method: "POST", body: JSON.stringify(body) }),
    disableInvite: (code: string) =>
      requestJson<{ ok: boolean }>(`/api/admin/invites/${encodeURIComponent(code)}`, { method: "DELETE" }),
    updateUser: (id: string, body: { isEnabled?: boolean; role?: "admin" | "member"; password?: string; allowedMenus?: string[] }) =>
      requestJson<{ ok: boolean }>(`/api/admin/users/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    deleteUser: (id: string) =>
      requestJson<{ ok: boolean }>(`/api/admin/users/${encodeURIComponent(id)}`, {
        method: "DELETE",
      }),
  },
};
