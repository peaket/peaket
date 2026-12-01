// F-04-15 화면용 소명 사본의 실제 Redis(Valkey 8.1) 통합 시험(동결 로컬, LCH-310, C-T70 ④·FX-T19 ⑫).
// 정본: docs/data.md `sup:far:{account}`, docs/features/forensic-replay.md §6.7.5, 계획 §2.3·§2.6·§15.2.
// 필드별 TTL은 계획 범위 밖이다(해시에 필드 TTL이 없어 결정된 사본은 읽을 때 updatedAtMs로 거른다). 이 시험은 실제 Redis에서
// 판 덮기·해시 모양·30일 읽기 경계를 본다. Docker가 없으면 건너뛰지 않고 실패한다.
import { createHotRedis, type HotRedis } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { MemorySupportAppealStore, RedisFraudAppealViews, SupportAppeals, applyFraudAppealView } from '../src/modules/support/index.js';
import type { FraudAppealViewRecord } from '../src/modules/support/index.js';
import { startValkey, type ValkeyContainer } from '../../queue-svc/test-int/valkey.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-01T00:00:00.000Z');
const ACCOUNT = '0194b410-0000-7000-8000-000000000001';
const CASE_A = '0194b410-0000-7000-8000-000000000101';
const CASE_B = '0194b410-0000-7000-8000-000000000102';
const EVENT = '0194b410-0000-7000-8000-000000000201';
const key = `sup:far:${ACCOUNT}`;

let valkey: ValkeyContainer | undefined;
let redis: HotRedis;
let views: RedisFraudAppealViews;

beforeAll(async () => {
  valkey = await startValkey();
  redis = await createHotRedis({ url: valkey.url });
  views = new RedisFraudAppealViews(redis);
});

afterAll(async () => {
  await redis?.close();
  valkey?.stop();
});

const view = (o: Partial<FraudAppealViewRecord> & Pick<FraudAppealViewRecord, 'caseId' | 'state' | 'version' | 'updatedAtMs'>): FraudAppealViewRecord => ({
  accountId: ACCOUNT,
  eventId: EVENT,
  party: 'PAYER',
  reasonCategories: ['MACRO_BOT'],
  dueAtMs: NOW + DAY,
  lockedTicketIds: ['t-1'],
  heldTicketIds: [],
  excludedTicketIds: [],
  lockActive: true,
  lockExpiresAtMs: NOW + 14 * DAY,
  objectionDueAtMs: null,
  objectionState: 'NONE',
  objectionNote: null,
  actionResult: null,
  priorityPurchases: [],
  ...o,
});

describe('F-04-15 소명 사본 실제 Redis(Valkey)', () => {
  test('C-T70 ④ [ASVS v5.0.0-2.3.3] 실제 Valkey에서 같은 계정·사건 사본은 더 큰 판만 덮고 해시 필드는 사건 ID다', async () => {
    await views.set(view({ caseId: CASE_A, state: 'ACCEPTED', version: 2, updatedAtMs: NOW }));
    await views.set(view({ caseId: CASE_A, state: 'OPEN', version: 1, updatedAtMs: NOW + 1_000 }));

    const listed = await views.list(ACCOUNT);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ caseId: CASE_A, version: 2, state: 'ACCEPTED', accountId: ACCOUNT });

    const keyType = await redis.command(['TYPE', key], { key, deadlineMs: 1_000 });
    expect(String(keyType)).toBe('hash');
    const raw = await redis.command(['HGET', key, CASE_A], { key, deadlineMs: 1_000 });
    expect((JSON.parse(String(raw)) as { version: number }).version).toBe(2);

    // 다른 사건은 같은 해시의 다른 필드다
    await views.set(view({ caseId: CASE_B, state: 'OPEN', version: 1, updatedAtMs: NOW }));
    expect((await views.list(ACCOUNT)).map((v) => v.caseId).sort()).toEqual([CASE_A, CASE_B]);
    // 필드별 TTL은 계획 범위 밖이다. 키 자체 수명은 두지 않는다(정비는 운영 절차 몫)
    const ttl = await redis.command(['TTL', key], { key, deadlineMs: 1_000 });
    expect(Number(ttl)).toBe(-1);
  });

  test('FX-T19 ⑫ 실제 Valkey 사본도 결정된 지 30일이 지나면 조회에서 빠지고 30일과 같으면 남는다', async () => {
    await redis.command(['DEL', key], { key, deadlineMs: 1_000 });
    const decided = 30 * DAY;
    for (const v of [
      view({ caseId: '0194b410-0000-7000-8000-000000000301', state: 'OPEN', version: 1, updatedAtMs: NOW - 60 * DAY }),
      view({ caseId: '0194b410-0000-7000-8000-000000000302', state: 'SUBMITTED', version: 2, updatedAtMs: NOW - 60 * DAY }),
      view({ caseId: '0194b410-0000-7000-8000-000000000303', state: 'ACCEPTED', version: 3, updatedAtMs: NOW - decided }),
      view({ caseId: '0194b410-0000-7000-8000-000000000304', state: 'REJECTED', version: 4, updatedAtMs: NOW - decided - 1 }),
      view({ caseId: '0194b410-0000-7000-8000-000000000305', state: 'EXPIRED', version: 5, updatedAtMs: NOW - 90 * DAY }),
      view({ caseId: '0194b410-0000-7000-8000-000000000306', state: 'OPEN', version: 6, updatedAtMs: NOW, caseStatus: 'CLEARED' }),
    ]) {
      await views.set(v);
    }

    const appeals = new SupportAppeals({ store: new MemorySupportAppealStore(), views, now: () => NOW });
    const out = await appeals.fraudViews({ accountId: ACCOUNT });
    expect(out.items.map((i) => i.caseId)).toEqual([
      '0194b410-0000-7000-8000-000000000301',
      '0194b410-0000-7000-8000-000000000302',
      '0194b410-0000-7000-8000-000000000303',
    ]);
    // HOLDER 정규화는 사본을 쓰는 입구(applyFraudAppealView)에서 한다. Redis에 저장된 값도 그 모양이어야 한다.
    await redis.command(['DEL', key], { key, deadlineMs: 1_000 });
    const stored = await applyFraudAppealView(
      views,
      {
        accountId: ACCOUNT,
        caseId: CASE_A,
        eventId: EVENT,
        party: 'HOLDER',
        reasonCategories: ['MACRO_BOT'],
        lockedTicketIds: ['t-9'],
        heldTicketIds: ['t-7'],
        lockActive: true,
        version: 7,
        updatedAtMs: NOW,
      },
      NOW,
    );
    expect(stored).toMatchObject({ party: 'HOLDER', reasonCategories: [], lockedTicketIds: [], lockActive: false, heldTicketIds: ['t-7'] });
    const [holder] = await views.list(ACCOUNT);
    expect(holder).toMatchObject({ party: 'HOLDER', reasonCategories: [], lockedTicketIds: [], lockActive: false, heldTicketIds: ['t-7'] });
  });
});
