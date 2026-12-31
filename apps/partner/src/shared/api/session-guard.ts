// 파트너 화면의 401 다루기(docs/frontend.md §4.2.5 '파트너 콘솔 문 접근', ADR-0505, ADR-0079 결정 11, ADR-0065 결정 11).
// 모든 파트너 API 호출은 partnerApi() 하나를 지나므로 여기서 한 번에 다룬다. 화면마다 401을 따로 다루지 않는다.
// - 세션이 끝난 401: 지난 갱신 뒤 사람 입력(누르기·키 입력)이 있었으면 토큰을 한 번 갱신하고 원래 요청을 한 번 다시 보낸다.
//   갱신이 401로 거절되거나 다시 보낸 요청도 401이면 세션이 끝난 것이다 → 지금 주소를 next로 로그인 화면에 보낸다.
// - 사람 입력이 없었으면(조회 주기·자동 저장만 돌았다) 갱신하지 않는다. 유휴 1시간을 자동 요청이 늘리지 않게 하려는 것이다.
//   그 요청은 401 그대로 실패하고, 다음 사람 입력 때 갱신해 본다. 거절되면 그때 로그인 화면으로 보낸다.
// - 갱신이 일시 장애(연결 끊김·5xx·시간 초과)면 로그인 화면으로 보내지 않고 503 refresh-unavailable을 던진다(화면의 '잠시 뒤 다시').
// - 401이 업무 답인 호출(로그인·재인증·잠금 해제·초대 수락 등, 아래 목록)은 건드리지 않는다.
//   비밀번호 바꾸기는 여기 들지 않는다. 지금 비밀번호가 틀린 것은 422라 401은 세션이 끝난 것이다(ADR-0519 결정 3).
// 경로 별칭 없이 상대 경로·타입만 가져와 node 시험이 바로 읽는다.
import type { ApiClient, Operation } from '@peaket/api-client';

export type RefreshResult = 'ok' | 'rejected' | 'unavailable';

/** 401이 '자격 증명이 틀렸다'는 업무 답인 작업. 세션 끝남으로 보지 않는다 */
export const AUTH_ANSWER_OPERATIONS: ReadonlySet<string> = new Set([
  'createPartnerAuthSession',
  'createPartnerAuthAccessToken',
  'createPartnerAuthReauthentication',
  'createPartnerAuthUnlock',
  'createPartnerAuthUnlockLink',
  'createPartnerAuthInvitationAcceptance',
  'createPartnerAuthInvitationCompletion',
  'createPartnerAuthInvitationPasskey',
  'createPartnerAuthInvitationPasskeyRegistration',
  'createPartnerAuthInvitationPassword',
  'createPartnerAuthInvitationTotpConfirmation',
  'createPartnerAuthInvitationTotpEnrollment',
  'deleteMyPartnerAuthSession',
]);

export interface SessionGuardDeps {
  /** 토큰 갱신 한 번(POST /v1/partner/auth/access-tokens). 탭 사이 잠금은 부르는 쪽이 씌운다 */
  refresh(): Promise<RefreshResult>;
  /** 지난 갱신 뒤 사람 입력이 있었는가 */
  humanActiveSinceRefresh(): boolean;
  /** 마지막으로 갱신에 성공한 때(유닉스 밀리초). 이 탭이 아직 갱신하지 않았으면 0 */
  lastRefreshAt(): number;
  /** 갱신이 성공했다(사람 입력 기준점을 옮긴다) */
  markRefreshed(): void;
  /** 다음 사람 입력 때 한 번 부른다(이미 걸어 둔 것이 있으면 겹치지 않는다) */
  onNextHumanInput(fn: () => void): void;
  /** 로그인 화면으로 보낸다(지금 주소를 next로) */
  goLogin(): void;
}

function operationIdOf(op: Operation): string | undefined {
  const id = (op as { operationId?: unknown }).operationId;
  return typeof id === 'string' ? id : undefined;
}

/** 세션이 끝났을 수 있는 401인가(업무 답인 작업은 뺀다) */
export function isSessionUnauthorized(op: Operation, e: unknown): boolean {
  if (typeof e !== 'object' || e === null || (e as { status?: unknown }).status !== 401) return false;
  const id = operationIdOf(op);
  return id === undefined || !AUTH_ANSWER_OPERATIONS.has(id);
}

/** 갱신이 일시 장애로 끝났을 때 던지는 오류(401이 아니다. 화면은 '잠시 뒤 다시') */
export function refreshUnavailableError(): Error & { status: 503; type: string } {
  return Object.assign(new Error('파트너 토큰 갱신이 일시 장애로 끝났다'), {
    status: 503 as const,
    type: 'https://peaket.example/problems/refresh-unavailable',
  });
}

/** 로그인 화면 주소. 지금 경로·쿼리를 next로 싣는다(로그인 화면 자신과 루트는 싣지 않는다) */
export function loginHrefFor(pathname: string, search: string): string {
  const next = `${pathname}${search}`;
  if (next === '/' || pathname === '/login') return '/login';
  return `/login?next=${encodeURIComponent(next)}`;
}

/**
 * 클라이언트의 request·send를 감싼다. 같은 창의 동시 갱신은 하나로 묶는다.
 */
export function guardSession(client: ApiClient, deps: SessionGuardDeps): ApiClient {
  let refreshing: Promise<RefreshResult> | null = null;
  let sentToLogin = false;

  const goLoginOnce = () => {
    if (sentToLogin) return;
    sentToLogin = true;
    deps.goLogin();
  };

  const refreshShared = (): Promise<RefreshResult> => {
    refreshing ??= deps.refresh().finally(() => {
      refreshing = null;
    });
    return refreshing;
  };

  /** 사람 입력 없이 받은 401: 다음 입력 때 갱신해 보고, 거절이면 로그인으로 보낸다 */
  const checkOnNextInput = () => {
    deps.onNextHumanInput(() => {
      void refreshShared().then((r) => {
        if (r === 'ok') deps.markRefreshed();
        else if (r === 'rejected') goLoginOnce();
      });
    });
  };

  async function withGuard<T>(op: Operation, call: () => Promise<T>): Promise<T> {
    const sentAt = Date.now();
    try {
      return await call();
    } catch (e) {
      if (!isSessionUnauthorized(op, e)) throw e;
      // 이 요청을 보낸 뒤 다른 요청이 이미 갱신했으면 옛 토큰의 401이다. 갱신 없이 새 토큰으로 다시 보낸다
      if (deps.lastRefreshAt() < sentAt) {
        if (!deps.humanActiveSinceRefresh()) {
          checkOnNextInput();
          throw e;
        }
        const r = await refreshShared();
        if (r === 'rejected') {
          goLoginOnce();
          throw e;
        }
        if (r !== 'ok') throw refreshUnavailableError();
        deps.markRefreshed();
      }
      try {
        return await call();
      } catch (again) {
        if (isSessionUnauthorized(op, again)) goLoginOnce();
        throw again;
      }
    }
  }

  const request: ApiClient['request'] = <T>(op: Operation, o?: Parameters<ApiClient['request']>[1]) => withGuard(op, () => client.request<T>(op, o));
  const send: ApiClient['send'] = <T>(op: Operation, o?: Parameters<ApiClient['send']>[1]) => withGuard(op, () => client.send<T>(op, o));
  return { request, send };
}
