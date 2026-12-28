// 가짜 API의 입장용 휴대폰 등록 경로. 처리기는 강제 실패 → 요청 읽기 → 규칙 실행 → 응답 순서로 쓴다(ADR-0634).
import { http, HttpResponse } from 'msw';
// 패키지 이름으로 가져오면 계약을 먼저 build해야 한다. 가짜 API는 build 없이 바로 뜨도록 원본을 읽는다
import { CreateTicketDeviceKeyBody } from '../../../../../packages/contracts/src/gen/openapi/tickets.ts';
import type { Feature } from '../shared/feature.ts';
import { answeringRejections, badRequest, problemsFrom } from '../shared/problem.ts';
import { fanOnly, type IsSignedIn, readJson } from '../shared/request.ts';
import { createDeviceKeys } from './rules.ts';

export type TicketOptions = {
  /** normal | mismatch(다른 keyId로 201) | FORCED_FAILURES의 이름 */
  deviceKey: string;
};
export const TICKET_DEFAULTS: TicketOptions = { deviceKey: 'normal' };

/** 화면 상태를 보려고 일부러 내는 실패(deviceKey 값 → 오류 이름) */
const FORCED_FAILURES: Record<string, string> = {
  down: 'dependency-unavailable',
  reauth: 'reauth-required',
  reissue: 'reissue-required',
  booth: 'reissue-at-booth',
  'not-found': 'not-found',
  invalid: 'invalid-device-key',
};

const problem = problemsFrom({
  'dependency-unavailable': [503, '잠시 후 다시 시도해 주세요', 1],
  'reauth-required': [403, '다시 인증해 주세요'],
  'reissue-required': [403, '이 티켓은 다른 기기에 입장 키가 있습니다. 다시 로그인한 뒤 이 휴대폰으로 받을 수 있습니다'],
  'reissue-at-booth': [403, '입장이 시작되어 현장 부스에서만 다시 받을 수 있습니다'],
  'not-found': [404, '찾을 수 없습니다'],
  'invalid-device-key': [422, '기기 공개키가 P-256 곡선 위의 점이 아닙니다'],
  'booth-not-authorized': [403, '부스 재발급 허용이 없거나 10분이 지났습니다'],
  'too-many-requests': [429, '24시간 안에 이미 다시 받았습니다', 86400],
});

export function createTicketsMock({ options, isSignedIn }: { options: TicketOptions; isSignedIn: IsSignedIn }): Feature {
  const deviceKeys = createDeviceKeys();

  const registerDeviceKey = answeringRejections<{ ticketId: string }>(problem, async ({ request, params }) => {
    const forcedFailure = FORCED_FAILURES[options.deviceKey];
    if (forcedFailure) return problem(forcedFailure);

    const body = CreateTicketDeviceKeyBody.safeParse(await readJson(request));
    if (!body.success) return badRequest();

    const keyId = deviceKeys.register({
      ticketId: params.ticketId,
      publicKey: body.data.publicKeyJwk,
      reason: body.data.reason,
      reauthenticated: Boolean(request.headers.get('x-reauth-token')),
    });
    return HttpResponse.json({ keyId: options.deviceKey === 'mismatch' ? differentKeyId(keyId) : keyId }, { status: 201 });
  });

  return {
    handlers: [http.post('/v1/tickets/:ticketId/device-keys', fanOnly(isSignedIn)(registerDeviceKey))],
    onStateChange: (query) => {
      if (query.get('deviceKeyReset')) deviceKeys.clear();
    },
  };
}

/** 첫 바이트를 뒤집은 keyId */
function differentKeyId(keyId: string) {
  const bytes = Buffer.from(keyId, 'base64url');
  bytes[0]! ^= 0xff;
  return bytes.toString('base64url');
}
