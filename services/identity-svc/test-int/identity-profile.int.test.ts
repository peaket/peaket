// 계정 설정의 프로필·선택 동의 저장소(실제 PostgreSQL): DrizzleSessionStore.profileOf·saveConsent·deleteConsentsOf·clearPhone과
// DrizzleVerificationStore.claimsOf의 본인확인 일시(openapi GET /v1/identity/profile, PUT·DELETE /v1/identity/consents/{kind}, SCR-017 ①·④·⑦).
// 메모리 저장소 시험(test/identity-profile-http.test.ts)과 같은 규칙을 실제 어댑터에서도 본다.
import 'reflect-metadata';
import { createDatabase, type Database, systemClock } from '@peaket/platform';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateIdentity } from '../scripts/migrate.mjs';
import { DrizzleSessionStore } from '../src/modules/session/adapters/db/drizzle-session-store.js';
import { DrizzleVerificationStore } from '../src/modules/verification/adapters/db/drizzle-verification-store.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-11-22T00:00:00.000Z');
const NOTICE = '2026-11-01';
/** 처리방침의 시행일(개인정보 고지 둘) */
const PRIVACY_NOTICE = '2026-12-25';
let pg: PostgresContainer;
let db: Database;
let store: DrizzleSessionStore;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateIdentity(pg.url);
  db = createDatabase({ url: pg.url, applicationName: 'identity-profile-int', max: 2 });
  store = new DrizzleSessionStore(db, systemClock);
}, 180_000);
afterAll(async () => {
  await db?.close();
  pg?.stop();
});

let nicknameSeq = 0;

async function signedUp(): Promise<{ accountId: string; memberCode: string; nickname: string }> {
  const accountId = randomUUID();
  const memberCode = `PRF-${randomBytes(4).toString('hex').toUpperCase()}`;
  // 닉네임 키는 UNIQUE다(ADR-0203 결정 2). 시험마다 다른 값을 쓴다
  const nickname = `프로필팬${++nicknameSeq}`;
  await store.transaction(async (tx) => {
    await tx.createAccount({ id: accountId, email: 'profile@example.com', emailVerified: false }, NOW);
    await tx.completeSignup({
      accountId,
      nickname,
      nicknameKey: nickname,
      phone: '01012345678',
      memberCode,
      consents: [
        { kind: 'TERMS', noticeVersion: NOTICE, channels: null },
        { kind: 'PRIVACY_REQUIRED', noticeVersion: PRIVACY_NOTICE, channels: null },
        { kind: 'PRIVACY_PHONE', noticeVersion: PRIVACY_NOTICE, channels: null },
      ],
      now: NOW,
    });
  });
  return { accountId, memberCode, nickname };
}

describe('getIdentityProfile① 저장소(PostgreSQL)', () => {
  test('profileOf는 계정 칸과 동의 행을 읽고 이메일은 읽지 않으며, 없는 계정은 null이다', async () => {
    const { accountId, memberCode, nickname } = await signedUp();
    await db.pool.query('update account set saved_booker_name = $2, saved_booker_phone = $3 where id = $1', [accountId, '김민지', '01099998888']);

    const profile = await store.profileOf(accountId);
    expect({ ...profile, consents: [...(profile?.consents ?? [])].sort((a, b) => a.kind.localeCompare(b.kind)) }).toEqual({
      nickname,
      memberCode,
      phone: '01012345678',
      savedBookerName: '김민지',
      savedBookerPhone: '01099998888',
      consents: [
        { kind: 'PRIVACY_PHONE', noticeVersion: PRIVACY_NOTICE, channels: null, agreedAt: NOW },
        { kind: 'PRIVACY_REQUIRED', noticeVersion: PRIVACY_NOTICE, channels: null, agreedAt: NOW },
        { kind: 'TERMS', noticeVersion: NOTICE, channels: null, agreedAt: NOW },
      ],
    });
    expect(await store.profileOf(randomUUID())).toBeNull();
  });
});

describe('putIdentityConsent③ 저장소(PostgreSQL)', () => {
  test('saveConsent는 같은 계정·종류·판에서 처음 일시를 그대로 주고, 새 판이면 행을 더한다', async () => {
    const { accountId } = await signedUp();
    const first = await store.transaction((tx) => tx.saveConsent({ accountId, kind: 'MARKETING', noticeVersion: NOTICE, channels: 'EMAIL,PUSH', now: NOW }));
    expect(first).toEqual({ agreedAt: NOW, created: true });
    const again = await store.transaction((tx) => tx.saveConsent({ accountId, kind: 'MARKETING', noticeVersion: NOTICE, channels: 'EMAIL,PUSH', now: NOW + 60_000 }));
    expect(again).toEqual({ agreedAt: NOW, created: false });
    const other = await store.transaction((tx) => tx.saveConsent({ accountId, kind: 'MARKETING', noticeVersion: '2026-12-01', channels: 'EMAIL,PUSH', now: NOW + 120_000 }));
    expect(other).toEqual({ agreedAt: NOW + 120_000, created: true });

    const rows = await db.pool.query('select notice_version, channels, agreed_at from consent where account_id = $1 and kind = $2 order by notice_version', [accountId, 'MARKETING']);
    expect(rows.rows).toEqual([
      { notice_version: NOTICE, channels: 'EMAIL,PUSH', agreed_at: new Date(NOW) },
      { notice_version: '2026-12-01', channels: 'EMAIL,PUSH', agreed_at: new Date(NOW + 120_000) },
    ]);
    expect((await store.profileOf(accountId))!.consents.filter((c) => c.kind === 'MARKETING').map((c) => c.noticeVersion).sort()).toEqual([NOTICE, '2026-12-01']);
    // 없는 계정에는 쓰지 않는다(외래키 오류 대신 null)
    expect(await store.transaction((tx) => tx.saveConsent({ accountId: randomUUID(), kind: 'MARKETING', noticeVersion: NOTICE, channels: null, now: NOW }))).toBeNull();
  });
});

describe('getIdentityProfile② 본인확인 일시(PostgreSQL)', () => {
  test('claimsOf는 pid와 함께 본인확인 일시를 준다', async () => {
    const { accountId } = await signedUp();
    const verifications = new DrizzleVerificationStore(db);
    await verifications.transaction((tx) =>
      tx.saveVerification({ accountId, ciHmac: randomBytes(32), ciHmacKeyVersion: 1, pid: randomBytes(32), pidKeyVersion: 1, verifiedAt: NOW + 30_000, sourceRecord: 'int' }),
    );
    const claims = await verifications.claimsOf(accountId);
    expect(claims).toMatchObject({ verifiedAt: NOW + 30_000 });
    expect(typeof claims?.pid).toBe('string');
  });
});

describe('deleteIdentityConsent 철회 저장소(PostgreSQL)', () => {
  test('deleteConsentsOf는 그 계정·종류의 모든 판을 지우고 다른 계정은 남기며, clearPhone은 번호만 비운다', async () => {
    const a = await signedUp();
    const b = await signedUp();
    await store.transaction((tx) => tx.saveConsent({ accountId: a.accountId, kind: 'MARKETING', noticeVersion: NOTICE, channels: 'EMAIL,PUSH', now: NOW }));
    await store.transaction((tx) => tx.saveConsent({ accountId: a.accountId, kind: 'MARKETING', noticeVersion: '2026-12-01', channels: 'EMAIL,PUSH', now: NOW + 1_000 }));
    await store.transaction((tx) => tx.saveConsent({ accountId: b.accountId, kind: 'MARKETING', noticeVersion: NOTICE, channels: 'EMAIL,PUSH', now: NOW }));

    // 철회는 한 트랜잭션이다(부르는 쪽 유스케이스와 같은 차례)
    const removed = await store.transaction(async (tx) => {
      const n = await tx.deleteConsentsOf(a.accountId, 'MARKETING');
      await tx.clearPhone(a.accountId);
      return n;
    });
    expect(removed).toBe(2);
    const aProfile = await store.profileOf(a.accountId);
    expect(aProfile!.phone).toBeNull();
    expect(aProfile!.consents.filter((c) => c.kind === 'MARKETING')).toEqual([]);
    // 다른 종류(가입 마무리의 TERMS·PRIVACY_REQUIRED·PRIVACY_PHONE)는 남는다
    expect(aProfile!.consents.map((c) => c.kind).sort()).toEqual(['PRIVACY_PHONE', 'PRIVACY_REQUIRED', 'TERMS']);

    const bProfile = await store.profileOf(b.accountId);
    expect(bProfile!.phone).toBe('01012345678');
    expect(bProfile!.consents.filter((c) => c.kind === 'MARKETING').map((c) => c.noticeVersion)).toEqual([NOTICE]);
    // 없는 동의를 다시 지워도 0줄이다(멱등)
    expect(await store.transaction((tx) => tx.deleteConsentsOf(a.accountId, 'MARKETING'))).toBe(0);
  });
});

describe('updateIdentityProfile·putIdentityHumanCheckConsent 저장소(PostgreSQL, ADR-0590·0591)', () => {
  test('U-15 ⑤ updateProfile은 보낸 칸만 바꾸고, 같은 닉네임 키는 다른 계정에서만 쓰인 것으로 본다', async () => {
    const a = await signedUp();
    const b = await signedUp();
    await store.transaction(async (tx) => {
      expect(await tx.nicknameKeyTakenByOther(a.nickname, a.accountId)).toBe(false);
      expect(await tx.nicknameKeyTakenByOther(a.nickname, b.accountId)).toBe(true);
      await tx.updateProfile(a.accountId, { savedBookerName: '김민지' });
      await tx.updateProfile(a.accountId, {});
    });
    expect(await store.profileOf(a.accountId)).toMatchObject({ nickname: a.nickname, phone: '01012345678', savedBookerName: '김민지', savedBookerPhone: null });
    expect(await store.profileOf(b.accountId)).toMatchObject({ nickname: b.nickname, savedBookerName: null });
  });

  test('B-T30 ④ consent 표가 HUMAN_CHECK를 받고, 검사는 검증까지 끝나 있으며, 모르는 종류는 막는다', async () => {
    const { accountId } = await signedUp();
    expect(await store.transaction((tx) => tx.saveConsent({ accountId, kind: 'HUMAN_CHECK', noticeVersion: PRIVACY_NOTICE, channels: null, now: NOW }))).toEqual({ agreedAt: NOW, created: true });
    const check = await db.pool.query("select convalidated from pg_constraint where conname = 'consent_kind_check'");
    expect(check.rows).toEqual([{ convalidated: true }]);
    await expect(db.pool.query("insert into consent (id, account_id, kind, notice_version, agreed_at) values ($1, $2, 'OTHER', 'x', now())", [randomUUID(), accountId])).rejects.toMatchObject({ code: '23514' });
  });
});
