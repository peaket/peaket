// 가짜 API의 티켓 경로. 처리기는 강제 실패 → 요청 읽기 → 규칙 실행 → 응답 순서로 쓴다(ADR-0632).
import { http, HttpResponse } from 'msw';
// 패키지 이름으로 가져오면 계약을 먼저 build해야 한다. 가짜 API는 build 없이 바로 뜨도록 원본을 읽는다
import { CreateTicketDeviceKeyBody } from '../../../../../packages/contracts/src/gen/openapi/tickets.ts';
import { badRequest, problem, unauthorized } from '../shared/problem.ts';
import { createDeviceKeys, type DeviceKeyRejection } from './rules.ts';

export type TicketOptions = {
  isSignedIn: () => boolean;
  /** /__mock/state의 deviceKey 값: normal, mismatch(다른 keyId로 201), 그 밖은 FORCED_FAILURES의 이름 */
  deviceKeyMode: () => string;
};

const reissueRequired = () => problem('reissue-required', { status: 403, title: '이 티켓은 다른 기기에 입장 키가 있습니다. 다시 로그인한 뒤 이 휴대폰으로 받을 수 있습니다' });
const invalidDeviceKey = () => problem('invalid-device-key', { status: 422, title: '기기 공개키가 P-256 곡선 위의 점이 아닙니다' });

/** 화면 상태를 보려고 일부러 내는 실패 */
const FORCED_FAILURES: Record<string, () => Response> = {
  down: () => problem('dependency-unavailable', { status: 503, title: '잠시 후 다시 시도해 주세요', headers: { 'retry-after': '1' } }),
  reauth: () => problem('reauth-required', { status: 403, title: '다시 인증해 주세요' }),
  reissue: reissueRequired,
  booth: () => problem('reissue-at-booth', { status: 403, title: '입장이 시작되어 현장 부스에서만 다시 받을 수 있습니다' }),
  'not-found': () => problem('not-found', { status: 404, title: '찾을 수 없습니다' }),
  invalid: invalidDeviceKey,
};

const REJECTIONS: Record<DeviceKeyRejection, () => Response> = {
  'invalid-device-key': invalidDeviceKey,
  'booth-not-authorized': () => problem('booth-not-authorized', { status: 403, title: '부스 재발급 허용이 없거나 10분이 지났습니다' }),
  'reissue-required': reissueRequired,
  'too-many-requests': () => problem('too-many-requests', { status: 429, title: '24시간 안에 이미 다시 받았습니다', headers: { 'retry-after': '86400' } }),
};

export function createTicketsMock({ isSignedIn, deviceKeyMode }: TicketOptions) {
  const deviceKeys = createDeviceKeys();

  const registerDeviceKey = http.post<{ ticketId: string }>('/v1/tickets/:ticketId/device-keys', async ({ request, params }) => {
    if (!isSignedIn()) return unauthorized();
    const forcedFailure = FORCED_FAILURES[deviceKeyMode()];
    if (forcedFailure) return forcedFailure();

    const body = CreateTicketDeviceKeyBody.safeParse(await request.json().catch(() => undefined));
    if (!body.success) return badRequest();

    const result = deviceKeys.register({
      ticketId: params.ticketId,
      publicKey: body.data.publicKeyJwk,
      reason: body.data.reason,
      reauthenticated: Boolean(request.headers.get('x-reauth-token')),
    });
    if ('rejected' in result) return REJECTIONS[result.rejected]();

    const keyId = deviceKeyMode() === 'mismatch' ? differentKeyId(result.keyId) : result.keyId;
    return HttpResponse.json({ keyId }, { status: 201 });
  });

  return { handlers: [registerDeviceKey], forgetDeviceKeys: deviceKeys.clear };
}

/** 첫 바이트를 뒤집은 keyId */
function differentKeyId(keyId: string) {
  const bytes = Buffer.from(keyId, 'base64url');
  bytes[0]! ^= 0xff;
  return bytes.toString('base64url');
}
