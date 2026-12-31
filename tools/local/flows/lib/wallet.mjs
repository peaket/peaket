// 팬의 마이 티켓: 이 휴대폰을 입장용으로 등록하고 회전 QR을 만든다. 키와 QR은 웹 화면의 코드를 그대로 부른다.
import { generateDeviceKey } from '../../../../apps/web/src/features/wallet-device-key/device-key.ts';
import { createQrFrame, qrTimeSeconds } from '../../../../apps/web/src/features/wallet-device-key/frame.ts';

/** 새 휴대폰의 입장 키. 한 휴대폰은 여러 표에 같은 키를 쓴다 */
export const newPhone = () => generateDeviceKey();

/**
 * '이 휴대폰을 입장용으로 등록'
 * @param {{ reason?: 'ISSUE' | 'REISSUE' | 'TRANSFER' | 'BOOTH', reauthToken?: string, expected?: number[] }} [o]
 */
export function registerPhone(fan, ticketId, phone, { reason = 'ISSUE', reauthToken, expected = [201] } = {}) {
  const { kty, crv, x, y } = phone.publicKeyJwk;
  return fan.client.call('입장용 휴대폰 등록', `POST /v1/tickets/${ticketId}/device-keys`, {
    body: { publicKeyJwk: { kty, crv, x, y }, reason },
    headers: reauthToken === undefined ? {} : { 'x-reauth-token': reauthToken },
    expected,
  });
}

/** 지금 화면에 보일 QR의 글자 */
export const qrTextOf = async (phone, ticketId, nowMs = Date.now()) => (await createQrFrame(phone, ticketId, qrTimeSeconds(nowMs))).text;
