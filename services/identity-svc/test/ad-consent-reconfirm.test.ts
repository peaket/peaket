// I-T97 메모리 저장소. 규칙은 ad-consent-reconfirm-contract.ts에 있다.
import { beforeEach, expect, test } from 'vitest';
import { MemorySessionStore } from '../src/modules/session/adapters/memory-session-store.js';
import { adConsentReconfirmBefore } from '../src/modules/session/domain/signup.js';
import { ReconfirmAdConsents } from '../src/modules/session/index.js';
import { fakeClock } from '@peaket/platform';
import { adConsentReconfirmContract } from './ad-consent-reconfirm-contract.js';

let store: MemorySessionStore;
beforeEach(() => {
  store = new MemorySessionStore();
});
adConsentReconfirmContract('메모리', () => ({
  store,
  events: async (accountId) =>
    store
      .outboxMessages()
      .filter((m) => m.topic === 'identity.ad-consents-changed' && m.key === accountId)
      .map((m) => JSON.parse(Buffer.from(m.payload).toString('utf8')) as Record<string, unknown>),
}));

test('I-T97 ④ 확인하는 때는 늘 2년이 되기 전이다(윤일에 동의해도)', () => {
  for (const agreed of ['2028-02-29T00:00:00.000Z', '2026-12-31T23:59:59.000Z', '2027-01-01T00:00:00.000Z']) {
    const at = Date.parse(agreed);
    const limit = new Date(at).setUTCFullYear(new Date(at).getUTCFullYear() + 2);
    // 2년째 날의 하루 전에는 이미 확인할 때가 됐다
    expect(at).toBeLessThanOrEqual(adConsentReconfirmBefore(limit - 86_400_000));
  }
});

test('I-T97 ⑤ 한 계정이 실패해도 나머지는 적고, 끝에 실패를 알린다', async () => {
  const marked: string[] = [];
  const broken = {
    adConsentsToReconfirm: async () => ['a', 'b', 'c'],
    transaction: async (fn: (tx: never) => Promise<unknown>) =>
      fn({
        markAdConsentReconfirmed: async (id: string) => {
          if (id === 'b') throw new Error('DB 오류');
          return { agreedAt: 0 };
        },
        recordAdConsentChanged: async (e: { accountId: string }) => void marked.push(e.accountId),
      } as never),
  };
  await expect(new ReconfirmAdConsents(broken as never, fakeClock({ now: 0 })).run()).rejects.toThrow('실패 1건(보냄 2)');
  expect(marked).toEqual(['a', 'c']);
});
