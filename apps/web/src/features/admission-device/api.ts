// 계정 입장 기기 API 호출(docs/api/openapi.yaml /v1/admission-devices). api-client를 거치지 않는 손 호출이다(월렛 기기 키 등록과 같은 규칙).
// 401이면 창끼리 하나씩(Web Locks `peaket.refresh`) 토큰을 한 번 갱신하고 다시 보낸다. 409 admission-device-limit은 상한 초과로 가른다.
import { contractPublicKeyJwk, type AdmissionDevicePlatform, type AdmissionDeviceView } from '../../entities/admission-device/index.ts';
import { ORIGINS } from '../../shared/config/origins.ts';
import { refreshLock } from '../../shared/lib/refresh-lock.ts';
import { fetchOnce } from '../../shared/lib/timed-fetch.ts';
import { refreshOnce } from '../../shared/lib/token-refresh.ts';

export interface AdmissionDeviceApiOptions {
  origin?: string;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
}

export interface AdmissionDeviceRegisterPayload {
  publicKeyJwk: JsonWebKey;
  name: string;
  platform: AdmissionDevicePlatform;
  clientDeviceId?: string;
  replaceDeviceId?: string;
}

export interface AdmissionDeviceRegisterView {
  device: AdmissionDeviceView;
  replacedDeviceId: string | null;
  reboundTicketCount: number;
  frozenTicketCount: number;
}

export interface AdmissionDeviceActivateView {
  device: AdmissionDeviceView;
  reboundTicketCount: number;
  frozenTicketCount: number;
}

export interface AdmissionDeviceRemoveView {
  removedDeviceId: string;
  activeDevice: AdmissionDeviceView | null;
  revokedTicketCount: number;
}

export type AdmissionDeviceApiResult<T> =
  | { kind: 'ok'; data: T }
  | { kind: 'limit' }
  | { kind: 'not-found' }
  | { kind: 'invalid' }
  | { kind: 'login' }
  | { kind: 'error'; status?: number; reason?: 'network' | 'server' | 'bad-response' };

const UNAUTHORIZED = Symbol('401');
type ProblemLike = { type?: unknown };

function problemName(body: unknown): string {
  const t = (body as ProblemLike | null)?.type;
  return typeof t === 'string' ? (t.split('/').filter(Boolean).pop() ?? 'about:blank') : 'about:blank';
}

async function readProblemName(r: Response): Promise<string> {
  try {
    return problemName(await r.json());
  } catch {
    return 'about:blank';
  }
}

function isDeviceView(v: unknown): v is AdmissionDeviceView {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return typeof o.deviceId === 'string' && typeof o.keyId === 'string' && typeof o.name === 'string' && (o.platform === 'mobile' || o.platform === 'tablet' || o.platform === 'desktop') && typeof o.active === 'boolean' && typeof o.createdAt === 'string' && typeof o.lastUsedAt === 'string';
}

async function parseJson(r: Response): Promise<unknown> {
  try {
    return await r.json();
  } catch {
    return undefined;
  }
}

function classifyStatus<T>(status: number, problem: string, body: unknown): AdmissionDeviceApiResult<T> | undefined {
  if (status === 409 && problem === 'admission-device-limit') return { kind: 'limit' };
  if (status === 404) return { kind: 'not-found' };
  if (status === 422) return { kind: 'invalid' };
  if (status >= 500) return { kind: 'error', status, reason: 'server' };
  if (status >= 400) return { kind: 'error', status, reason: 'server' };
  return undefined;
}

async function withRefresh<T>(o: AdmissionDeviceApiOptions, url: string, init: RequestInit, parse: (r: Response) => Promise<AdmissionDeviceApiResult<T>>): Promise<AdmissionDeviceApiResult<T>> {
  const origin = o.origin ?? ORIGINS.api;
  if (origin === '') return { kind: 'error', reason: 'network' };
  const call = o.fetch ?? ((u: string, i?: RequestInit) => fetch(u, i));
  const send = () =>
    fetchOnce(call, `${origin}${url}`, { credentials: 'include', cache: 'no-store', redirect: 'error', ...init }, async (r) => (r.status === 401 ? UNAUTHORIZED : parse(r)));
  try {
    const first = await send();
    if (first !== UNAUTHORIZED) return first;
    const refreshed = await refreshLock(() => refreshOnce(call, `${origin}/v1/identity/access-tokens`));
    if (refreshed === 'rejected') return { kind: 'login' };
    if (refreshed !== 'ok') return { kind: 'error', reason: 'network' };
    const second = await send();
    return second === UNAUTHORIZED ? { kind: 'login' } : second;
  } catch {
    return { kind: 'error', reason: 'network' };
  }
}

const jsonHeaders = { accept: 'application/json', 'content-type': 'application/json' };

export async function listAdmissionDevices(o: AdmissionDeviceApiOptions = {}): Promise<AdmissionDeviceApiResult<{ items: AdmissionDeviceView[] }>> {
  return withRefresh(o, '/v1/admission-devices', { method: 'GET', headers: { accept: 'application/json' } }, async (r) => {
    const body = await parseJson(r);
    if (r.status === 200 && typeof body === 'object' && body !== null && Array.isArray((body as { items?: unknown }).items)) {
      const items = (body as { items: unknown[] }).items;
      if (items.every(isDeviceView)) return { kind: 'ok', data: { items } };
      return { kind: 'error', reason: 'bad-response' };
    }
    if (r.status >= 400) return classifyStatus<{ items: AdmissionDeviceView[] }>(r.status, await readProblemNameFromBody(body, r), body) ?? { kind: 'error', status: r.status, reason: 'server' };
    return { kind: 'error', reason: 'bad-response' };
  });
}

async function readProblemNameFromBody(body: unknown, r: Response): Promise<string> {
  if (body !== undefined) return problemName(body);
  return readProblemName(r);
}

export async function registerAdmissionDevice(input: AdmissionDeviceRegisterPayload, o: AdmissionDeviceApiOptions = {}): Promise<AdmissionDeviceApiResult<AdmissionDeviceRegisterView>> {
  const payload = {
    publicKeyJwk: contractPublicKeyJwk(input.publicKeyJwk),
    name: input.name,
    platform: input.platform,
    ...(input.clientDeviceId !== undefined ? { clientDeviceId: input.clientDeviceId } : {}),
    ...(input.replaceDeviceId !== undefined ? { replaceDeviceId: input.replaceDeviceId } : {}),
  };
  return withRefresh(o, '/v1/admission-devices', { method: 'POST', headers: jsonHeaders, body: JSON.stringify(payload) }, async (r) => {
    const body = await parseJson(r);
    if (r.status === 201 && typeof body === 'object' && body !== null) {
      const b = body as Record<string, unknown>;
      if (isDeviceView(b.device) && typeof b.reboundTicketCount === 'number' && typeof b.frozenTicketCount === 'number') {
        return {
          kind: 'ok',
          data: { device: b.device, replacedDeviceId: typeof b.replacedDeviceId === 'string' ? b.replacedDeviceId : null, reboundTicketCount: b.reboundTicketCount, frozenTicketCount: b.frozenTicketCount },
        };
      }
      return { kind: 'error', reason: 'bad-response' };
    }
    if (r.status >= 400) return classifyStatus<AdmissionDeviceRegisterView>(r.status, await readProblemNameFromBody(body, r), body) ?? { kind: 'error', status: r.status, reason: 'server' };
    return { kind: 'error', reason: 'bad-response' };
  });
}

export async function activateAdmissionDevice(deviceId: string, o: AdmissionDeviceApiOptions = {}): Promise<AdmissionDeviceApiResult<AdmissionDeviceActivateView>> {
  return withRefresh(o, `/v1/admission-devices/${encodeURIComponent(deviceId)}/activation`, { method: 'POST', headers: { accept: 'application/json' } }, async (r) => {
    const body = await parseJson(r);
    if (r.status === 200 && typeof body === 'object' && body !== null) {
      const b = body as Record<string, unknown>;
      if (isDeviceView(b.device) && typeof b.reboundTicketCount === 'number' && typeof b.frozenTicketCount === 'number') {
        return { kind: 'ok', data: { device: b.device, reboundTicketCount: b.reboundTicketCount, frozenTicketCount: b.frozenTicketCount } };
      }
      return { kind: 'error', reason: 'bad-response' };
    }
    if (r.status >= 400) return classifyStatus<AdmissionDeviceActivateView>(r.status, await readProblemNameFromBody(body, r), body) ?? { kind: 'error', status: r.status, reason: 'server' };
    return { kind: 'error', reason: 'bad-response' };
  });
}

export async function removeAdmissionDevice(deviceId: string, o: AdmissionDeviceApiOptions = {}): Promise<AdmissionDeviceApiResult<AdmissionDeviceRemoveView>> {
  return withRefresh(o, `/v1/admission-devices/${encodeURIComponent(deviceId)}`, { method: 'DELETE', headers: { accept: 'application/json' } }, async (r) => {
    const body = await parseJson(r);
    if (r.status === 200 && typeof body === 'object' && body !== null) {
      const b = body as Record<string, unknown>;
      const active = b.activeDevice === null || isDeviceView(b.activeDevice);
      if (typeof b.removedDeviceId === 'string' && active && typeof b.revokedTicketCount === 'number') {
        return { kind: 'ok', data: { removedDeviceId: b.removedDeviceId, activeDevice: b.activeDevice as AdmissionDeviceView | null, revokedTicketCount: b.revokedTicketCount } };
      }
      return { kind: 'error', reason: 'bad-response' };
    }
    if (r.status >= 400) return classifyStatus<AdmissionDeviceRemoveView>(r.status, await readProblemNameFromBody(body, r), body) ?? { kind: 'error', status: r.status, reason: 'server' };
    return { kind: 'error', reason: 'bad-response' };
  });
}
