// LongDrive — client for the existing Cloudflare Worker (the same API the
// browser game uses). No PINs, tokens or secrets are stored in this file
// or in the app bundle; the base URL is public.
import Constants from 'expo-constants';
import { CONFIG } from '../engine/config.generated';

export const API_URL: string = (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl
  ?? 'https://longdrive.tamanitadiwa.workers.dev';

export interface BoardRow { rank: number; name: string; distance: number; score: number; runs: number; car: string }
export interface Board { rows: BoardRow[]; total: number; at: number }

export class ApiError extends Error {
  constructor(public kind: 'offline' | 'server', message: string) { super(message); }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), CONFIG.online.timeoutMs);
  let res: Response;
  try {
    res = await fetch(API_URL + path, { ...init, signal: ctl.signal, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  } catch (_) {
    throw new ApiError('offline', 'No connection');
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new ApiError('server', `HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** The public Top 100 (names and stats only — the Worker never returns ids). */
export async function getLeaderboard(limit = 100): Promise<Board> {
  const b = await call<Partial<Board>>(`/v1/leaderboard?offset=0&limit=${limit}`);
  const rows = Array.isArray(b.rows) ? b.rows.filter((r) => r && typeof r.rank === 'number' && typeof r.name === 'string') : [];
  return { rows, total: Number(b.total) || rows.length, at: Number(b.at) || Date.now() };
}
