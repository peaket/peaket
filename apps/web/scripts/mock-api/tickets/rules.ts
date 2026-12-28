// 입장용 휴대폰 등록 규칙(offline-gate §2 '서버 등록 잇기'·'같은 키 다시 등록', ADR-0336·0363). HTTP도 MSW도 모른다.
// ticket-svc와 같은 식과 같은 거절 이름을 쓴다.
import { createHash, createPublicKey } from 'node:crypto';

export type DeviceKeyRejection = 'invalid-device-key' | 'booth-not-authorized' | 'reissue-required' | 'too-many-requests';
export type Registration = {
  ticketId: string;
  publicKey: { x: string; y: string };
  reason: 'ISSUE' | 'REISSUE' | 'TRANSFER' | 'BOOTH';
  /** 다시 로그인한 증거를 실었는가. 가짜 API는 그 토큰을 확인하지 않는다 */
  reauthenticated: boolean;
};

export function createDeviceKeys() {
  /** 티켓 ID → 지금 유효한 keyId */
  const active = new Map<string, string>();
  /** 24시간 안에 이미 교체한 티켓. 가짜 API는 시각을 보지 않으므로 clear 전까지 남는다 */
  const replaced = new Set<string>();

  return {
    register({ ticketId, publicKey, reason, reauthenticated }: Registration): { keyId: string } | { rejected: DeviceKeyRejection } {
      const keyId = deviceKeyIdOf(publicKey);
      if (!keyId) return { rejected: 'invalid-device-key' };
      if (reason === 'BOOTH') return { rejected: 'booth-not-authorized' };

      const current = active.get(ticketId);
      if (current !== undefined && current !== keyId) {
        if (!reauthenticated) return { rejected: 'reissue-required' };
        if (replaced.has(ticketId)) return { rejected: 'too-many-requests' };
        replaced.add(ticketId);
      }
      active.set(ticketId, keyId);
      return { keyId };
    },
    clear() {
      active.clear();
      replaced.clear();
    },
  };
}

/** P-256 공개키의 keyId: SPKI DER의 SHA-256 앞 8바이트(base64url). 곡선 밖의 점이면 undefined */
function deviceKeyIdOf({ x, y }: { x: string; y: string }) {
  try {
    const spki = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x, y }, format: 'jwk' }).export({ type: 'spki', format: 'der' });
    return createHash('sha256').update(spki).digest().subarray(0, 8).toString('base64url');
  } catch {
    return undefined;
  }
}
