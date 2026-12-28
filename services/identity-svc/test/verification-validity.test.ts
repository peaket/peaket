// I-T98 본인확인의 1년 유효기간과 안내(ADR-0631). 저장소 규칙은 verification-validity-contract.ts를 메모리로 본다. PostgreSQL은 test-int/verification-validity.int.test.ts.
import { describe, expect, test } from 'vitest';
import { MemorySessionStore } from '../src/modules/session/adapters/memory-session-store.js';
import { CreateSession } from '../src/modules/session/application/create-session.js';
import { MemoryVerificationStore } from '../src/modules/verification/adapters/memory-verification-store.js';
import { NotifyVerificationRenewal } from '../src/modules/verification/application/notify-verification-renewal.js';
import { kit, newKey, testDeviceRefs } from './support.js';
import { verificationValidityContract } from './verification-validity-contract.js';

verificationValidityContract('메모리', () => {
  const verifications = new MemoryVerificationStore();
  return {
    sessions: new MemorySessionStore(),
    verifications,
    events: async (accountId) =>
      verifications.outbox.filter((m) => m.topic === 'identity.verifications-expiring' && m.key === accountId).map((m) => JSON.parse(Buffer.from(m.payload).toString('utf8')) as Record<string, unknown>),
  };
});

describe('I-T98 로그인한 뒤의 확인(ADR-0631 결정 6)', () => {
  const login = { provider: 'kakao' as const, providerUserId: 'renewal-login', email: null, deviceId: null };

  test('I-T98 ⑥ 가입한 로그인과 다시 보내기에는 보지 않고, 다음 로그인에는 본다. 확인이 실패하거나 끝나지 않아도 로그인은 된다', async () => {
    const store = new MemorySessionStore();
    const k = await kit(store);
    const asked: string[] = [];
    let answer: () => Promise<boolean> = async () => true;
    const create = new CreateSession(store, k.signer, testDeviceRefs(), k.signals, { of: async () => ({ scopes: [] }) }, k.clock, undefined, undefined, undefined, {
      notifyIfDue: (accountId) => {
        asked.push(accountId);
        return answer();
      },
    });
    const first = await create.run({ ...login, idempotencyKey: newKey() });
    expect(asked).toEqual([]);

    const key = newKey();
    answer = () => Promise.reject(new Error('DB 장애'));
    expect((await create.run({ ...login, idempotencyKey: key })).accountId).toBe(first.accountId);
    await create.run({ ...login, idempotencyKey: key });
    answer = () => new Promise(() => undefined);
    expect((await create.run({ ...login, idempotencyKey: newKey() })).accountId).toBe(first.accountId);
    expect(asked).toEqual([first.accountId, first.accountId]);
  });
});

describe('I-T98 정비 verification-renewal', () => {
  test('I-T98 ⑥ 한 계정이 실패해도 나머지를 끝까지 다루고 끝에 실패를 알린다', async () => {
    const tried: string[] = [];
    const store = {
      renewalCandidates: async () => ['bad', 'good'],
      transaction: async () => {
        tried.push('x');
        if (tried.length === 1) throw new Error('잠금 실패');
        return true;
      },
    };
    const k = await kit(new MemorySessionStore());
    await expect(new NotifyVerificationRenewal(store as never, k.clock).runAll()).rejects.toThrow('1건(적음 1)');
    expect(tried).toHaveLength(2);
  });
});
