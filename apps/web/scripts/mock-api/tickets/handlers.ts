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
  'dependency-unavailable': 1,
  'reauth-required': null,
  'reissue-required': null,
  'reissue-at-booth': null,
  'not-found': null,
  'invalid-device-key': null,
  'booth-not-authorized': null,
  'too-many-requests': 86400,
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
