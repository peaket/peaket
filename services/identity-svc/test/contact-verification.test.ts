// I-T94 주문서 [휴대폰 인증](본인확인 목적 CONTACT, ADR-0503): 이 계정의 본인으로 끝나면 기관이 준 번호를 계정 연락처로 남기고,
// 다른 사람·중복·번호 없음·다른 목적은 남기지 않는다. 메모리 저장소와 시험 기관으로 본다.
import * as grpc from '@grpc/grpc-js';
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { CloseAccount } from '../src/modules/session/application/close-account.js';
import { recipientQueryHandlers } from '../src/modules/session/inbound/recipient-query.grpc.js';
import { MemorySessionStore } from '../src/modules/session/adapters/memory-session-store.js';
import { HmacIdentityHashers } from '../src/modules/verification/adapters/hmac-identity-hashers.js';
import { MemoryVerificationStore } from '../src/modules/verification/adapters/memory-verification-store.js';
import { ConfirmVerification, contactPhoneOf } from '../src/modules/verification/application/confirm-verification.js';
import { StartVerification } from '../src/modules/verification/application/start-verification.js';
import { agencyResult, testAgency } from './support.js';

function setup() {
  const clock = fakeClock({ now: Date.parse('2026-12-21T00:00:00Z') });
  const sessions = new MemorySessionStore();
  const verifications = new MemoryVerificationStore();
  const closure = new CloseAccount(sessions, clock);
  const provider = testAgency(clock);
  const hashers = HmacIdentityHashers.single(Buffer.alloc(32, 4), Buffer.alloc(32, 5));
  const verify = async (accountId: string, purpose: 'FIRST' | 'REVERIFY' | 'CONTACT', o: { person: string; phone?: string }) => {
    const st = await new StartVerification(verifications, provider, closure, clock).run({ accountId, sessionId: null, purpose, next: '/' });
    const r = await new ConfirmVerification(verifications, provider, hashers, closure, clock).run({
      accountId,
      verificationId: st.verificationId,
      providerResult: agencyResult(clock, st.verificationId, { person: o.person, ...(o.phone === undefined ? {} : { phone: o.phone }) }),
    });
    clock.advance(1_000);
    return r;
  };
  return { verifications, verify };
}

describe('I-T94 주문서 휴대폰 인증으로 계정 연락처 등록(ADR-0503)', () => {
  test('I-T94 ① 기관 번호를 숫자만 남긴 국내 휴대폰 꼴로 맞추고, 꼴이 아니면 없음이다', () => {
    expect(contactPhoneOf('010-1234-5678')).toBe('01012345678');
    expect(contactPhoneOf('+82 10-1234-5678')).toBe('01012345678');
    expect(contactPhoneOf('0082 010 1234 5678')).toBe('01012345678');
    expect(contactPhoneOf('011-123-4567')).toBe('0111234567');
    expect(contactPhoneOf('02-123-4567')).toBeUndefined();
    expect(contactPhoneOf(undefined)).toBeUndefined();
  });

  test('I-T94 ② 아직 본인확인하지 않은 계정의 CONTACT는 첫 본인확인처럼 기록을 만들고 번호를 계정 연락처로 남긴다', async () => {
    const t = setup();
    const r = await t.verify('acc-new', 'CONTACT', { person: 'p-1', phone: '010-1111-2222' });
    expect(r.status).toBe('VERIFIED');
    expect(await t.verifications.isVerified('acc-new')).toBe(true);
    expect(t.verifications.contactPhoneOf('acc-new')).toBe('01011112222');
  });

  test('I-T94 ③ 본인확인한 계정의 CONTACT는 같은 사람일 때만 번호를 남기고, 다른 사람이면 FAILED로 남기지 않는다', async () => {
    const t = setup();
    await t.verify('acc-a', 'FIRST', { person: 'p-a', phone: '010-0000-0001' });
    expect(t.verifications.contactPhoneOf('acc-a')).toBeUndefined();
    const other = await t.verify('acc-a', 'CONTACT', { person: 'p-other', phone: '010-9999-9999' });
    expect(other.status).toBe('FAILED');
    expect(t.verifications.contactPhoneOf('acc-a')).toBeUndefined();
    const same = await t.verify('acc-a', 'CONTACT', { person: 'p-a', phone: '010-3333-4444' });
    expect(same.status).toBe('VERIFIED');
    expect(t.verifications.contactPhoneOf('acc-a')).toBe('01033334444');
  });

  test('I-T94 ④ 기관이 번호를 주지 않거나 국내 휴대폰 꼴이 아니면 CONTACT는 FAILED이고, 다른 계정의 사람(중복)이면 남기지 않는다', async () => {
    const t = setup();
    expect((await t.verify('acc-b', 'CONTACT', { person: 'p-b' })).status).toBe('FAILED');
    expect((await t.verify('acc-b', 'CONTACT', { person: 'p-b', phone: '02-123-4567' })).status).toBe('FAILED');
    expect(t.verifications.contactPhoneOf('acc-b')).toBeUndefined();
    await t.verify('acc-c', 'FIRST', { person: 'p-c' });
    // 다른 계정의 사람은 409(DUPLICATE_ACCOUNT)로 답한다
    await expect(t.verify('acc-d', 'CONTACT', { person: 'p-c', phone: '010-5555-6666' })).rejects.toMatchObject({ code: 'DUPLICATE_ACCOUNT' });
    expect(t.verifications.contactPhoneOf('acc-d')).toBeUndefined();
  });

  test('I-T94 ⑤ 다른 목적(FIRST·REVERIFY)의 번호는 지금처럼 계정 연락처로 남기지 않는다', async () => {
    const t = setup();
    await t.verify('acc-e', 'FIRST', { person: 'p-e', phone: '010-7777-8888' });
    await t.verify('acc-e', 'REVERIFY', { person: 'p-e', phone: '010-7777-8888' });
    expect(t.verifications.contactPhoneOf('acc-e')).toBeUndefined();
  });
});

describe('I-T94 ⑥ 계정 번호 읽기 호출자(ADR-0503)', () => {
  test('I-T94 ⑥ 내부 토큰이 설정되면 BatchGetRecipients는 core-svc·purchase-svc만 받고 다른 호출자는 PERMISSION_DENIED다', async () => {
    const h = recipientQueryHandlers({ recipients: { run: async () => [] } } as never, undefined, { internalToken: 'contact-token' });
    const call = (caller: string) =>
      new Promise<grpc.ServiceError | null>((done) => {
        const md = new grpc.Metadata();
        md.set('x-peaket-internal-grpc-token', 'contact-token');
        md.set('x-peaket-internal-grpc-caller', caller);
        (h.BatchGetRecipients as unknown as (c: object, cb: (e: grpc.ServiceError | null) => void) => void)({ request: { account_ids: [], include_phone: true }, metadata: md }, (e) => done(e ?? null));
      });
    expect(await call('core-svc')).toBeNull();
    expect(await call('purchase-svc')).toBeNull();
    expect((await call('ticket-svc'))?.code).toBe(grpc.status.PERMISSION_DENIED);
  });
});
