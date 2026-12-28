// BAT-455 N-T24: identity-svc RecipientQueryService.BatchGetRecipients(받는 사람 묶음 조회).
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { GetRecipients } from '../src/modules/session/application/get-recipients.js';
import { WithdrawAdConsent } from '../src/modules/session/application/withdraw-ad-consent.js';
import { MemorySessionStore } from '../src/modules/session/adapters/memory-session-store.js';

const NOW = Date.parse('2026-11-05T00:00:00.000Z');

describe('N-T24 받는 사람 묶음 조회', () => {
  test('N-T24 ① 상태·본인확인·언어를 주고 이메일은 요청할 때만 준다', async () => {
    const store = new MemorySessionStore();
    const a = '01900000-0000-7000-8000-000000000001';
    const b = '01900000-0000-7000-8000-000000000002';
    const merged = '01900000-0000-7000-8000-000000000003';
    await store.transaction((tx) => tx.createAccount({ id: a, email: 'a@example.com', emailVerified: true }, NOW));
    store.markVerified(a);
    await store.transaction((tx) => tx.createAccount({ id: b, email: 'b@example.com', emailVerified: false }, NOW));
    await store.transaction((tx) => tx.createAccount({ id: merged, email: 'm@example.com', emailVerified: true }, NOW));
    await store.transaction((tx) =>
      tx.mergeAccounts({ mergeId: 'm1', primaryAccountId: a, absorbedAccountId: merged, mergedProvider: 'google', moved: {}, requestedAt: NOW - 1000, now: NOW }),
    );

    const get = new GetRecipients(store);
    const withEmail = await get.run({ accountIds: [a, b, merged, '01900000-0000-7000-8000-000000000099'], includeEmail: true });
    expect(withEmail.map((r) => r.accountId)).toEqual([a, b, merged, '01900000-0000-7000-8000-000000000099']);
    expect(withEmail[0]).toMatchObject({ status: 'ACTIVE', verified: true, locale: 'ko', email: 'a@example.com' });
    expect(withEmail[1]).toMatchObject({ status: 'ACTIVE', verified: false, locale: 'ko', email: 'b@example.com' });
    expect(withEmail[2]).toMatchObject({ status: 'MERGED', email: null });
    expect(withEmail[3]).toMatchObject({ status: 'NOT_FOUND', email: null });

    const noEmail = await get.run({ accountIds: [a], includeEmail: false });
    expect(noEmail[0]!.email).toBeUndefined();
  });

  // 정보통신망법 §50①·②(2026-12-24): 옛 문구('마케팅 알림 받기')의 동의는 광고 동의로 세지 않는다
  test('N-T24 ④ 지금 판의 광고 동의 둘이 모두 있을 때만 adConsent를 참으로 주고, 로그인 없는 거부는 그 계정의 동의를 모두 지운다', async () => {
    const store = new MemorySessionStore();
    const a = '01900000-0000-7000-8000-000000000021';
    await store.transaction((tx) => tx.createAccount({ id: a, email: 'a@example.com', emailVerified: true }, NOW));
    const get = new GetRecipients(store);
    const consentOf = async () => (await get.run({ accountIds: [a], includeEmail: false }))[0]!.adConsent;
    expect(await consentOf()).toBe(false);
    await store.transaction((tx) => tx.saveConsent({ accountId: a, kind: 'MARKETING', noticeVersion: '2026-11-01', channels: 'EMAIL,PUSH', now: NOW }));
    expect(await consentOf()).toBe(false);
    await store.transaction((tx) => tx.saveConsent({ accountId: a, kind: 'MARKETING', noticeVersion: '2026-12-24', channels: 'EMAIL,PUSH', now: NOW }));
    // 받는 동의만으로는 부족하다. 광고에 개인정보를 쓰는 동의(MARKETING_USE)도 있어야 한다(ADR-0550)
    expect(await consentOf()).toBe(false);
    await store.transaction((tx) => tx.saveConsent({ accountId: a, kind: 'MARKETING_USE', noticeVersion: '2026-12-24', channels: null, now: NOW }));
    expect(await consentOf()).toBe(true);
    const withdraw = new WithdrawAdConsent(store, fakeClock({ now: NOW }));
    await withdraw.run(a);
    expect(await consentOf()).toBe(false);
    expect(store.consentsOf(a)).toEqual([]);
    await withdraw.run(a);
  });

  test('N-T24 ② 500개를 넘으면 INVALID이고 빈 목록은 빈 응답이다', async () => {
    const get = new GetRecipients(new MemorySessionStore());
    expect(await get.run({ accountIds: [], includeEmail: false })).toEqual([]);
    await expect(get.run({ accountIds: Array.from({ length: 501 }, (_, i) => `id-${i}`), includeEmail: false })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  test('N-T24 ③ includePhone일 때만 전화번호를 주고, 병합 계정은 비운다 [ASVS v5.0.0-14.3.2]', async () => {
    const store = new MemorySessionStore();
    const a = '01900000-0000-7000-8000-000000000011';
    const merged = '01900000-0000-7000-8000-000000000012';
    await store.transaction((tx) => tx.createAccount({ id: a, email: 'a@example.com', emailVerified: true }, NOW));
    await store.transaction((tx) =>
      tx.completeSignup({ accountId: a, nickname: '가온', nicknameKey: '가온', memberCode: 'AAA-0001', consents: [], now: NOW }),
    );
    store.setVerifiedPhone(a, '+821012345678', NOW);
    await store.transaction((tx) => tx.createAccount({ id: merged, email: 'm@example.com', emailVerified: true }, NOW));
    await store.transaction((tx) =>
      tx.mergeAccounts({ mergeId: 'm-phone', primaryAccountId: a, absorbedAccountId: merged, mergedProvider: 'google', moved: {}, requestedAt: NOW - 1000, now: NOW }),
    );

    const get = new GetRecipients(store);
    const withPhoneInput = { accountIds: [a, merged], includeEmail: true, includePhone: true };
    const withPhone = await get.run(withPhoneInput);
    expect(withPhone[0]).toMatchObject({ status: 'ACTIVE', email: 'a@example.com', phone: '+821012345678' });
    expect(withPhone[1]).toMatchObject({ status: 'MERGED', email: null });
    expect(JSON.stringify(withPhone[1])).not.toContain('+821012345678');

    // 워커의 문자 조회와 같은 includeEmail=false·includePhone=true 갈래
    const phoneOnlyInput = { accountIds: [a, merged], includeEmail: false, includePhone: true };
    const phoneOnly = await get.run(phoneOnlyInput);
    expect(phoneOnly[0]).toMatchObject({ phone: '+821012345678' });
    expect(JSON.stringify(phoneOnly[0])).not.toContain('a@example.com');
    expect(JSON.stringify(phoneOnly[1])).not.toContain('+821012345678');

    const withoutInput = { accountIds: [a], includeEmail: false, includePhone: false };
    const without = await get.run(withoutInput);
    expect(JSON.stringify(without[0])).not.toContain('"phone"');
  });
});
