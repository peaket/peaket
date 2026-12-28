// 관제 세션 읽기·끝내기(GET·DELETE /v1/ops/auth/sessions/me, openapi AdminSessionSelf, FR-028, ADR-0171 결정 7).
// 화면은 session-query.ts로만 세션을 얻는다. 토큰은 __Host-peaket_ops_at 쿠키로만 오고 본문에 없으며,
// 이 파일은 값을 저장소(localStorage·sessionStorage)에 쓰지 않는다(docs/frontend.md §4.1, ASVS 3.3.4).
// 서버 모양을 여기서 확인하고 화면 상태(보드 이름)로 옮기는 일은 pages/login/model/login.ts가 한다.
import { ACCESS_TOKEN_MS, markSessionTouched } from '@/shared/lib/session-clock';
import { ensureConsoleApi } from './index';
import { refreshOpsToken } from './refresh';

/** GET /v1/ops/auth/sessions/me의 본문 가운데 이 앱이 쓰는 칸 */
export interface OpsSessionSelf {
  adminAccountId: string;
  /** 서버 값 그대로(콘솔 역할인지는 부르는 쪽이 본다) */
  role: string;
  displayName: string | null;
  /** 서버가 가린 업무 이메일 */
  emailMasked: string;
  designations: string[];
}

export type OpsSessionResult =
  | { kind: 'session'; session: OpsSessionSelf }
  | { kind: 'unauthorized' }
  | { kind: 'error'; status: number; type: string };

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const names = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** 오류를 status·type으로. type이 있으면 그대로 쓰고, 없으면 status가 없거나 0일 때 network, 있으면 http-<status>를 type으로 둔다(서버 원문은 쓰지 않는다) */
const failureOf = (e: unknown): { status: number; type: string } => {
  const p = (typeof e === 'object' && e !== null ? e : {}) as { status?: unknown; type?: unknown };
  const status = typeof p.status === 'number' ? p.status : 0;
  return { status, type: typeof p.type === 'string' ? p.type : status === 0 ? 'network' : `http-${status}` };
};

/**
 * 내 관리 세션(역할·표시 이름·살아 있는 지정)을 서버에 묻는다. 실패는 던지고, 화면은 opsSessionFailureOf로 읽는다.
 * 화면은 이 함수를 바로 부르지 않고 session-query.ts의 캐시를 거친다(같은 때 여러 화면이 읽어도 요청은 한 번)
 */
export async function requestOpsSession(): Promise<OpsSessionSelf> {
  if (!ensureConsoleApi()) throw Object.assign(new Error('관제 API 주소가 없다'), { status: 0, type: 'config' });
  const { getMyOpsAuthSession } = await import('@peaket/api-client/endpoints/ops');
  const r = await getMyOpsAuthSession();
  const raw: unknown = r.data;
  const v = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const role = text(v.role);
  // 받은 토큰이 살아 있다. 초대 수락처럼 갱신 시각을 모르는 길로 온 세션도 유휴 시계가 옛 시각으로 세지 않게 한다
  markSessionTouched(Date.now() - ACCESS_TOKEN_MS);
  if (role === '') throw Object.assign(new Error('세션 답의 모양이 다르다'), { status: r.status, type: 'invalid-session' });
  return {
    adminAccountId: text(v.adminAccountId),
    role,
    displayName: typeof v.displayName === 'string' ? v.displayName : null,
    emailMasked: text(v.emailMasked),
    designations: names(v.designations),
  };
}

/** 세션을 읽지 못한 까닭. 401이면 unauthorized(쿠키 없음·만료·끝난 세션) */
export function opsSessionFailureOf(e: unknown): Exclude<OpsSessionResult, { kind: 'session' }> {
  const failure = failureOf(e);
  return failure.status === 401 ? { kind: 'unauthorized' } : { kind: 'error', ...failure };
}

/**
 * 지금 세션을 끝낸다(DELETE /v1/ops/auth/sessions/me). 서버에서 끝난 것을 확인하지 못하면 던진다(ADR-0508 결정 4):
 * 끝나지 않은 세션을 끝난 것처럼 보이지 않는다. 401은 접근 토큰만 끝난 것일 수 있어, 갱신도 거절될 때만 이미 끝난 세션으로 본다.
 */
export async function endOpsSession(): Promise<void> {
  if (!ensureConsoleApi()) return;
  const { deleteMyOpsAuthSession } = await import('@peaket/api-client/endpoints/ops');
  try {
    await deleteMyOpsAuthSession();
  } catch (e) {
    if (failureOf(e).status !== 401) throw e;
    const refreshed = await refreshOpsToken();
    if (refreshed === 'failed') throw e;
    if (refreshed === 'ok') await deleteMyOpsAuthSession();
  }
}
