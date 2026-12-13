// LongDrive — typed client for the existing Cloudflare Worker, the same
// requests the browser game sends (js/core/identity.js, cloud.js,
// leaderboard.js). Pure TypeScript: no React, no Expo, so it is tested in
// Node against the real Worker code (tests/mobile_client_test.mjs).
//
// Security: a PIN is only ever sent in the one request that needs it and is
// never stored; the sign-in token is passed in by the caller, which keeps it
// in the device keychain (expo-secure-store), never in the save.
export interface Reply<T = Record<string, unknown>> { status: number; body: T }
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface Health { ok: boolean; ready: boolean; pin?: boolean; db?: string; version?: string }
export interface Auth { playerId: string; token: string }
export interface RunSubmission {
  id: string; distance: number; score: number; timeSec: number; nearMisses: number; bestCombo: number;
  endedAt: number; car: string; careerRuns: number;
}
export interface Standing { distance: number; score: number; runs: number; car: string; rank: number }
export interface RunReply {
  accepted?: boolean; duplicate?: boolean; before?: Partial<Standing> | null; after?: Standing;
  improvedDistance?: boolean; improvedScore?: boolean; top100?: boolean; worldRecord?: boolean; total?: number;
  reason?: string; error?: string; retryAfterSec?: number;
}
export interface BoardRow { rank: number; name: string; distance: number; score: number; runs: number; car: string }

export function createClient(baseUrl: string, timeoutMs = 8000, fetchImpl: Fetch = (u, i) => fetch(u, i)) {
  async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Reply<T>> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetchImpl(baseUrl + path, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: ctl.signal,
      });
      let j: unknown = null;
      try { j = await r.json(); } catch (_) { /* empty body */ }
      return { status: r.status, body: ((j && typeof j === 'object' ? j : {}) as T) };
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    health: () => call<Health>('GET', '/v1/health'),
    checkHandle: (handle: string) => call<{ available?: boolean; reason?: string }>('GET', `/v1/handles/${encodeURIComponent(handle)}`),
    claim: (handle: string, playerId: string, pin: string) => call<{ token?: string; handle?: string; error?: string }>('POST', '/v1/handles', { handle, playerId, pin }),
    rename: (a: Auth, handle: string) => call<{ handle?: string; error?: string }>('POST', '/v1/handles/rename', { ...a, handle }),
    restore: (handle: string, pin: string) => call<{ playerId?: string; token?: string; handle?: string; error?: string; retryAfterSec?: number }>('POST', '/v1/restore', { handle, pin }),
    changePin: (a: Auth, pin: string) => call('POST', '/v1/pin', { ...a, pin }),
    deleteAccount: (a: Auth, pin: string) => call('POST', '/v1/account/delete', { ...a, pin }),
    save: (a: Auth, bundle: string, progress: number, baseRev: number) => call<{ rev?: number; error?: string }>('POST', '/v1/save', { ...a, bundle, progress, baseRev }),
    load: (a: Auth) => call<{ bundle?: string | null; rev?: number }>('POST', '/v1/load', a),
    submitRun: (a: Auth, run: RunSubmission) => call<RunReply>('POST', '/v1/runs', { ...a, run }),
    leaderboard: (offset = 0, limit = 100) => call<{ rows?: BoardRow[]; total?: number; at?: number }>('GET', `/v1/leaderboard?offset=${offset}&limit=${limit}`),
    leaderboardMe: (a: Auth) => call<{ total?: number; me?: BoardRow | null; around?: BoardRow[] }>('POST', '/v1/leaderboard/me', a),
  };
}
export type Client = ReturnType<typeof createClient>;
