// I-T98 본인확인의 1년 유효기간과 안내(ADR-0631): 메모리(test/)와 PostgreSQL(test-int/)이 같은 규칙인지 함께 본다.
import { randomUUID } from 'node:crypto';
import { VerificationExpiring } from '@peaket/contracts/asyncapi';
import { fakeClock } from '@peaket/platform';
import { decodeJwt } from 'jose';
import { describe, expect, test } from 'vitest';
import type { SessionStore } from '../src/modules/session/domain/ports.js';
import { HmacIdentityHashers } from '../src/modules/verification/adapters/hmac-identity-hashers.js';
import { VerificationClaims } from '../src/modules/verification/adapters/verification-claims.js';
import { ConfirmVerification } from '../src/modules/verification/application/confirm-verification.js';
import { NotifyVerificationRenewal } from '../src/modules/verification/application/notify-verification-renewal.js';
import { StartVerification } from '../src/modules/verification/application/start-verification.js';
import type { VerificationStore } from '../src/modules/verification/domain/ports.js';
import { agencyResult, kit, newKey, noClosure, testAgency } from './support.js';

const START = Date.parse('2026-12-28T03:00:00.000Z');
const EXPIRES = Date.parse('2027-12-28T03:00:00.000Z');
const DAY = 86_400_000;

export interface ValidityStage {
  sessions: SessionStore;
  verifications: VerificationStore;
  /** 그 계정의 identity.verifications-expiring 사건(적은 차례) */
  events(accountId: string): Promise<Record<string, unknown>[]>;
}

export function verificationValidityContract(name: string, stage: () => ValidityStage): void {
  async function setup() {
    const { sessions, verifications, events } = stage();
    const clock = fakeClock({ now: START });
    const claims = new VerificationClaims(verifications, noClosure, clock);
    const k = await kit(sessions, { claims, clock });
    const provider = testAgency(clock);
    const hashers = HmacIdentityHashers.single(Buffer.alloc(32, 4), Buffer.alloc(32, 5));
    const renewal = new NotifyVerificationRenewal(verifications, clock);
    const s = await k.create.run({ idempotencyKey: newKey(), provider: 'kakao', providerUserId: `validity-${randomUUID()}`, email: null, deviceId: null });
    const verify = async (purpose: 'FIRST' | 'CONTACT' | 'REVERIFY', phone = '010-1234-5678') => {
      const st = await new StartVerification(verifications, provider, noClosure, clock).run({ accountId: s.accountId, sessionId: null, purpose, next: '/' });
      return new ConfirmVerification(verifications, provider, hashers, noClosure, clock).run({ accountId: s.accountId, verificationId: st.verificationId, providerResult: agencyResult(clock, st.verificationId, { person: `person-${s.accountId}`, phone }) });
    };
    const scope = async () => decodeJwt((await k.signer.access({ accountId: s.accountId, sessionId: s.sessionId, ...(await claims.of(s.accountId)) }, clock.now())).token).scope;
    return { accountId: s.accountId, clock, claims, renewal, verify, scope, events: () => events(s.accountId) };
  }

  describe(`I-T98 본인확인 유효기간(${name})`, () => {
    test('I-T98 ③ 끝나는 시각부터 ticket:buy에 idv:expired가 붙고, 그 전에는 붙지 않는다', async () => {
      const t = await setup();
      await t.verify('CONTACT');
      expect(await t.claims.of(t.accountId)).toMatchObject({ verificationExpiresAt: EXPIRES });
      t.clock.advance(EXPIRES - START - 1);
      expect(await t.scope()).toBe('ticket:buy');
      t.clock.advance(1);
      expect(await t.scope()).toBe('ticket:buy idv:expired');
    });

    test('I-T98 ②④ CONTACT를 다시 마치면 그때부터 1년이고, FIRST·REVERIFY는 유효기간을 만들거나 늘리지 않는다', async () => {
      const t = await setup();
      await t.verify('FIRST');
      expect(await t.claims.of(t.accountId)).toMatchObject({ verificationExpiresAt: null });
      expect(await t.scope()).toBe('ticket:buy idv:expired');
      await t.verify('CONTACT');
      t.clock.advance(10 * DAY);
      await t.verify('REVERIFY');
      expect(await t.claims.of(t.accountId)).toMatchObject({ verificationExpiresAt: EXPIRES });
      await t.verify('CONTACT', '010-9999-0000');
      expect(await t.claims.of(t.accountId)).toMatchObject({ verificationExpiresAt: Date.parse('2028-01-07T03:00:00.000Z') });
    });

    test('I-T98 ⑥ 끝나기 30일 전부터 한 번만 알리고, 다시 확인하면 다음 유효기간에 또 알린다', async () => {
      const t = await setup();
      expect(await t.renewal.notifyIfDue(t.accountId)).toBe(false);
      await t.verify('CONTACT');
      t.clock.advance(EXPIRES - START - 31 * DAY);
      expect(await t.renewal.notifyIfDue(t.accountId)).toBe(false);
      t.clock.advance(DAY);
      // 로그인 여럿과 정비가 겹쳐도 한 번이다
      const raced = await Promise.all([t.renewal.notifyIfDue(t.accountId), t.renewal.notifyIfDue(t.accountId)]);
      expect(raced.filter(Boolean)).toHaveLength(1);
      await t.renewal.runAll();
      const events = await t.events();
      expect(events).toEqual([{ eventKey: expect.any(String), accountId: t.accountId, expiresAt: '2027-12-28T03:00:00.000Z', occurredAt: '2027-11-28T03:00:00.000Z' }]);
      expect(VerificationExpiring.safeParse(events[0]).success).toBe(true);

      await t.verify('CONTACT');
      expect(await t.renewal.notifyIfDue(t.accountId)).toBe(false);
      t.clock.advance(400 * DAY);
      await t.renewal.runAll();
      await t.renewal.runAll();
      expect(await t.events()).toHaveLength(2);
    });
  });
}
