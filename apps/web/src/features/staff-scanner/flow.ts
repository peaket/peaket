// 현장 스태프가 휴대폰에서 자기 스캐너 세션을 보고 끝낸다(SCR-061, docs/features/identity.md §6.1 '스태프 화면의 스캐너 로그아웃', d5 §5.35, ADR-0541, I-T90).
// 브라우저 기능(fetch·sessionStorage·양식 제출)은 밖에서 넣는다(browser.ts). 그래서 이 파일은 node 시험(flow.test.mjs)으로 본다.
// ① GET /v1/identity/scanner-sessions로 본인이 로그인한 스캐너와 대리로 켠 스캐너를 받는다 ② [로그아웃]은 토큰을 갱신하고 탭 저장소에 할 일을 남긴 뒤 재인증으로 떠난다
// ③ 돌아오면 할 일이 있을 때만 재인증 토큰을 한 번 받아 DELETE /v1/identity/scanner-sessions/{sessionId}(X-Reauth-Token)를 보낸다
import { authedCall, problemType } from '../../shared/lib/authed-call.ts';
import { REAUTH_EXPIRED, REAUTH_START_UNAVAILABLE, reauthFailureOf, reauthFailureText } from '../../shared/lib/reauth-failure.ts';
import { refreshOnce, type RefreshResult } from '../../shared/lib/token-refresh.ts';

export const STAFF_REFRESH_URL = '/v1/staff/identity/access-tokens';
const LIST_URL = '/v1/identity/scanner-sessions';
export const REAUTH_TOKEN_URL = '/staff/auth/reauth/token';
/** 탭 저장소의 '스캐너 로그아웃 재인증 중' 표시. 값은 끝낼 세션 ID·스캐너 이름·떠난 시각이고 토큰은 넣지 않는다(docs/frontend.md §3.12) */
export const PENDING_KEY = 'peaket.staff.scanner-logout';
/** 표시를 믿는 시간 [가정]: 팬의 원격 로그아웃 표시와 같다 */
export const PENDING_TTL_MS = 10 * 60_000;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
export interface StorageLike {
  get(k: string): string | null;
  set(k: string, v: string): void;
  remove(k: string): void;
}

/** openapi ScannerSessionSelf에서 화면이 쓰는 칸 */
export interface ScannerRow {
  sessionId: string;
  /** 스캐너 이름(예 동문-03). 모르면 null(화면은 '현장 스캐너') */
  deviceName: string | null;
  eventId: string;
  /** 휴대폰이 없는 스태프 대신 켜 준 스캐너인가 */
  proxy: boolean;
}
export type ScannerListAnswer = { kind: 'ok'; scanners: ScannerRow[] } | { kind: 'login' } | { kind: 'error' };
/** done 204, gone 404 session-not-found, reauth 403 reauth-required */
export type EndAnswer = { kind: 'done' | 'gone' | 'reauth' | 'login' | 'error' };
export type PickupAnswer = { kind: 'token'; token: string } | { kind: 'failed'; text: string };

export interface ScannerSessionApi {
  current(): Promise<ScannerListAnswer>;
  refresh(): Promise<RefreshResult>;
  /** 재인증 결과를 한 번 받는다 */
  pickup(): Promise<PickupAnswer>;
  end(sessionId: string, reauthToken: string): Promise<EndAnswer>;
}

const isRow = (v: unknown): v is ScannerRow => {
  const r = v as Partial<ScannerRow> | null;
  return !!r && typeof r.sessionId === 'string' && (r.deviceName === null || typeof r.deviceName === 'string') && typeof r.eventId === 'string' && typeof r.proxy === 'boolean';
};

/** 스태프 호스트는 API와 같은 출처라 상대 주소로 부른다. lock: 토큰 갱신을 창끼리 하나씩 */
export function createScannerSessionApi(o: { fetch: FetchLike; lock?: <T>(fn: () => Promise<T>) => Promise<T> }): ScannerSessionApi {
  const lock = o.lock ?? (<T>(fn: () => Promise<T>) => fn());
  const refresh = () => lock(() => refreshOnce(o.fetch, STAFF_REFRESH_URL));
  const via = { fetch: o.fetch, refresh };
  return {
    refresh,
    async current() {
      try {
        const r = await authedCall(via, LIST_URL, { method: 'GET', headers: { accept: 'application/json' } }, async (res): Promise<ScannerListAnswer> => {
          if (res.status !== 200) return { kind: 'error' };
          const b = (await res.json()) as { items?: unknown };
          return Array.isArray(b.items) && b.items.every(isRow) ? { kind: 'ok', scanners: b.items } : { kind: 'error' };
        });
        if (r === 'login') return { kind: 'login' };
        return r === 'unavailable' ? { kind: 'error' } : r;
      } catch {
        // 연결 실패·시간 초과·본문이 JSON이 아님
        return { kind: 'error' };
      }
    },
    async pickup() {
      try {
        const r = await o.fetch(REAUTH_TOKEN_URL, { method: 'POST', credentials: 'same-origin', cache: 'no-store' });
        if (r.status !== 200) return { kind: 'failed', text: reauthFailureText(reauthFailureOf(await problemType(r))) };
        const b = (await r.json()) as { reauthToken?: unknown };
        if (typeof b.reauthToken === 'string' && b.reauthToken) return { kind: 'token', token: b.reauthToken };
      } catch {
        // 아래에서 실패로 답한다
      }
      return { kind: 'failed', text: reauthFailureText('failed') };
    },
    async end(sessionId, reauthToken) {
      try {
        const r = await authedCall(via, `${LIST_URL}/${encodeURIComponent(sessionId)}`, { method: 'DELETE', headers: { accept: 'application/json', 'x-reauth-token': reauthToken } }, async (res): Promise<EndAnswer> => {
          if (res.status === 204) return { kind: 'done' };
          const type = await problemType(res);
          if (res.status === 404 && type === 'session-not-found') return { kind: 'gone' };
          if (res.status === 403 && type === 'reauth-required') return { kind: 'reauth' };
          return { kind: 'error' };
        });
        if (r === 'login') return { kind: 'login' };
        return r === 'unavailable' ? { kind: 'error' } : r;
      } catch {
        return { kind: 'error' };
      }
    },
  };
}

/** 화면에 보일 스캐너 이름 */
export const scannerNameOf = (r: Pick<ScannerRow, 'deviceName'>): string => r.deviceName ?? '현장 스캐너';

export interface PendingScannerLogout {
  sessionId: string;
  name: string;
  at: number;
}

/** 돌아왔을 때 할 일이 10분 안이면 돌려준다. 늘 지운다(새로고침 뒤 다시 보내지 않게). 모양이 틀리면 버린다 */
export function takePending(storage: StorageLike, now: number): PendingScannerLogout | null {
  const v = storage.get(PENDING_KEY);
  storage.remove(PENDING_KEY);
  if (v === null) return null;
  try {
    const p = JSON.parse(v) as Partial<PendingScannerLogout> | null;
    if (!p || typeof p.sessionId !== 'string' || typeof p.name !== 'string' || typeof p.at !== 'number') return null;
    return p.at <= now && now - p.at <= PENDING_TTL_MS ? { sessionId: p.sessionId, name: p.name, at: p.at } : null;
  } catch {
    return null;
  }
}

/** 재인증으로 떠나기: 액세스 토큰을 갱신한 뒤(만료된 토큰이면 앱 서버가 시작하지 못한다) 표시를 남기고 양식을 보낸다 */
export async function leaveForReauth(o: {
  api: Pick<ScannerSessionApi, 'refresh'>;
  storage: StorageLike;
  now: () => number;
  scanner: ScannerRow;
  submit: () => void;
  cancelled: () => boolean;
}): Promise<{ kind: 'left' | 'cancelled' | 'login' } | { kind: 'failed'; text: string }> {
  const r = await o.api.refresh();
  if (o.cancelled()) return { kind: 'cancelled' };
  if (r === 'rejected') return { kind: 'login' };
  if (r !== 'ok') return { kind: 'failed', text: REAUTH_START_UNAVAILABLE };
  const p: PendingScannerLogout = { sessionId: o.scanner.sessionId, name: scannerNameOf(o.scanner), at: o.now() };
  o.storage.set(PENDING_KEY, JSON.stringify(p));
  o.submit();
  return { kind: 'left' };
}

export type LogoutOutcome = { kind: 'login' } | { kind: 'notice'; tone: 'success' | 'info' | 'danger'; text: string };

/** 돌아와 재인증 토큰을 한 번 받아 그 스캐너 세션을 끝낸다. 토큰을 받지 못하면 끝내지 않는다 */
export async function finishLogout(api: Pick<ScannerSessionApi, 'pickup' | 'end'>, pending: PendingScannerLogout): Promise<LogoutOutcome> {
  const t = await api.pickup();
  if (t.kind === 'failed') return { kind: 'notice', tone: 'danger', text: t.text };
  const r = await api.end(pending.sessionId, t.token);
  switch (r.kind) {
    case 'done':
      return { kind: 'notice', tone: 'success', text: `${pending.name}에서 로그아웃했습니다` };
    case 'gone':
      return { kind: 'notice', tone: 'info', text: '이미 로그아웃된 스캐너입니다' };
    case 'login':
      return { kind: 'login' };
    case 'reauth':
      return { kind: 'notice', tone: 'danger', text: `${REAUTH_EXPIRED}. 다시 시도해 주세요` };
    case 'error':
      return { kind: 'notice', tone: 'danger', text: '지금은 로그아웃할 수 없습니다. 잠시 뒤 다시 시도해 주세요' };
  }
}
