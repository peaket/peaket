// 대행사의 답을 모를 때 한 번 더 보내는 알림의 범위(notify §10). 본인이 하지 않았으면 알아채야 하는 계정 보안 통지는 모두 든다
import { describe, expect, test } from 'vitest';
import { needsDubiousRetry } from '../src/modules/notify/domain/fan-notify.js';

describe('결과를 모르는 실패의 다시 보내기', () => {
  test.each(['NEW_DEVICE_LOGIN', 'AD_CONSENT_RESULT', 'AD_CONSENT_RECONFIRM', 'IDENTITY_VERIFICATION_EXPIRING', 'LOGIN_METHOD_LINKED', 'LOGIN_METHOD_UNLINKED', 'ACCOUNT_MERGED'] as const)('N-T21 계정 보안·법정 통지 %s는 한 번 더 보낸다', (kind) => {
    expect(needsDubiousRetry(kind)).toBe(true);
  });

  test('N-T21 광고성·신청 알림은 두 번 가지 않게 다시 보내지 않는다', () => {
    expect(needsDubiousRetry('CANCELLATION_ALERT')).toBe(false);
  });
});
