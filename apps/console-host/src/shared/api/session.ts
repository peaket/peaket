// 관제 세션 읽기·끝내기(GET·DELETE /v1/ops/auth/sessions/me, openapi AdminSessionSelf, FR-028, ADR-0171 결정 7).
// 화면은 session-query.ts로만 세션을 얻는다. 토큰은 __Host-peaket_ops_at 쿠키로만 오고 본문에 없으며,
// 이 파일은 값을 저장소(localStorage·sessionStorage)에 쓰지 않는다(docs/frontend.md §4.1, ASVS 3.3.4).
// 서버 모양을 여기서 확인하고 화면 상태(보드 이름)로 옮기는 일은 pages/login/model/login.ts가 한다.
import { ensureConsoleApi } from './index';

/** GET /v1/ops/auth/sessions/me의 본문 가운데 이 앱이 쓰는 칸 */
export interface OpsSessionSelf {
  adminAccountId: string;
  /** 서버 값 그대로(콘솔 역할인지는 부르는 쪽이 본다) */
  role: string;
  displayName: string | null;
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
  if (role === '') throw Object.assign(new Error('세션 답의 모양이 다르다'), { status: r.status, type: 'invalid-session' });
  return {
    adminAccountId: text(v.adminAccountId),
    role,
    displayName: typeof v.displayName === 'string' ? v.displayName : null,
    designations: names(v.designations),
  };
}

/** 세션을 읽지 못한 까닭. 401이면 unauthorized(쿠키 없음·만료·끝난 세션) */
export function opsSessionFailureOf(e: unknown): Exclude<OpsSessionResult, { kind: 'session' }> {
  const failure = failureOf(e);
  return failure.status === 401 ? { kind: 'unauthorized' } : { kind: 'error', ...failure };
}

/**
 * 지금 세션을 끝낸다(DELETE /v1/ops/auth/sessions/me). 서버가 답하지 않아도 화면은 로그인으로 보낸다(쿠키는 만료된다).
 * 세션 종료 사건은 identity-svc가 내고, 이 앱의 쿠키 둘만 Max-Age=0으로 지운다(openapi).
 */
export async function endOpsSession(): Promise<void> {
  if (!ensureConsoleApi()) return;
  try {
    const { deleteMyOpsAuthSession } = await import('@peaket/api-client/endpoints/ops');
    await deleteMyOpsAuthSession();
  } catch {
    // 이미 끝난 세션·네트워크 오류는 화면 이동을 막지 않는다
  }
}
