import type { AdminUserSummary, UserProfile } from "@shared/schemas";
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

type HealthInfo = { status: string; runtime: string; cardsCdnUrl: string; mediaCdnUrl?: string };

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
    register: async (username: string, password: string) => {
      const res = await requestJson<{ user: UserProfile; token?: string }>("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({ username, password }),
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
    updateUser: (id: string, body: { isEnabled?: boolean; role?: "admin" | "member"; password?: string }) =>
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
