// 소명 계정 링크(appeal_account, ops 0058) 파기 시험(F-06-4 남은 몫 2026-12-04, GAT-310, ADR-0422 결정 5).
// 정본: docs/data.md §6 '소명 본문'(처리를 마치고 3년)과 appeal_account 문단('정비 작업이 한다'), ADR-0415 결정 3, ADR-0422 결정 5
// (그 소명 ID의 소명 건(APPEAL, target_ref)이 해결되고 resolved_at + 3년이 지난 링크, 소명 건이 없는 링크는 created_at + 3년이 지난 것을 지운다.
//  열린 소명 건의 링크는 지우지 않는다. 3년은 PostgreSQL interval '3 years'(달력 해)로 센다. 1만 건 [가정]씩 나눠 지운다).
// 저장소는 실제 MemoryCsCaseStore(cs_case·appeal_account의 메모리 판)다. 같은 규칙의 PostgreSQL 판과 정비 목록(appeal-account-purge)은
// test-int/appeal-account-purge.int.test.ts가 본다. 링크가 남았는지는 저장소의 공개 읽기(appealHoldOf: 소명 건 → 링크된 계정)로 본다.
// 3년 경계: 2026-12-04 + 3년은 2029-12-04이고, 365일 × 3(1,095일)이면 윤년(2028-02-29) 때문에 하루 이른 2029-12-03이다. 둘을 가른다.
import 'reflect-metadata';
import { describe, expect, test } from 'vitest';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { MemoryCsCaseStore } from '../src/modules/cases/index.js';

const MS = 1;
const DAY = 86_400_000;
/** 링크를 적은 때(소명 접수) */
const LINKED = Date.parse('2026-12-04T06:00:00.000Z');
/** LINKED + 3년(달력 해) */
const LINKED_3Y = Date.parse('2029-12-04T06:00:00.000Z');
/** 소명 건을 해결한 때 */
const RESOLVED = Date.parse('2027-01-15T03:00:00.000Z');
/** RESOLVED + 3년(달력 해) */
const RESOLVED_3Y = Date.parse('2030-01-15T03:00:00.000Z');
const BATCH = 10_000;

const id = (n: number) => `0194b241-0000-7000-8000-${String(n).padStart(12, '0')}`;
const appealOf = (n: number) => id(100 + n);
const accountOf = (n: number) => id(200 + n);
const caseIdOf = (n: number) => id(300 + n);

const harness = () => {
  const store = new MemoryCsCaseStore(new MemoryAuditChain());
  const link = (n: number, nowMs = LINKED) => store.linkAppealAccount({ appealId: appealOf(n), accountId: accountOf(n), nowMs });
  /** 소명 건(APPEAL, 대상 = 소명 ID)을 연다 */
  const openCase = async (n: number, nowMs = LINKED + 60_000) => (await store.open({ caseId: caseIdOf(n), kind: 'APPEAL', targetRef: appealOf(n), nowMs, category: 'RESTRICTION' })).caseId;
  const resolve = async (caseId: string, atMs: number) => {
    const c = (await store.find(caseId))!;
    expect(await store.update({ ...c, status: 'RESOLVED', resultNote: '소명 처리 끝', resolvedAtMs: atMs, updatedAtMs: atMs, version: c.version + 1 }, c.version)).toBe(true);
  };
  /** 그 소명 건에 이어진 계정(링크가 지워졌으면 null) */
  const linkedAccount = async (caseId: string) => (await store.appealHoldOf(caseId))?.accountId;
  const purge = (nowMs: number, limit = BATCH) => store.purgeAppealAccounts({ nowMs, limit });
  return { store, link, openCase, resolve, linkedAccount, purge };
};

describe('R-T30 ① 세부 6 소명 계정 링크는 처리를 마치고 3년 뒤 지운다(ADR-0422 결정 5)', () => {
  test('R-T30 ① 세부 6 해결된 소명 건의 링크는 resolved_at + 3년 − 1ms에 남고(1,095일·created_at + 3년에도 남는다) 정각에 지운다', async () => {
    const h = harness();
    await h.link(1);
    const caseId = await h.openCase(1);
    await h.resolve(caseId, RESOLVED);
    // 건이 있으면 created_at이 아니라 resolved_at으로 센다
    expect(await h.purge(LINKED_3Y)).toBe(0);
    expect(await h.purge(RESOLVED + 1_095 * DAY)).toBe(0);
    expect(await h.purge(RESOLVED_3Y - MS)).toBe(0);
    expect(await h.linkedAccount(caseId)).toBe(accountOf(1));
    expect(await h.purge(RESOLVED_3Y)).toBe(1);
    expect(await h.linkedAccount(caseId)).toBeNull();
    // 이미 지운 것은 다시 세지 않는다
    expect(await h.purge(RESOLVED_3Y + DAY)).toBe(0);
  });

  test('R-T30 ① 세부 6 열린 소명 건의 링크는 5년이 지나도 남는다(진행 중인 건도 같다)', async () => {
    const h = harness();
    await h.link(2);
    const open = await h.openCase(2);
    await h.link(3);
    const inProgress = await h.openCase(3);
    const c = (await h.store.find(inProgress))!;
    expect(await h.store.update({ ...c, status: 'IN_PROGRESS', updatedAtMs: LINKED + DAY, version: c.version + 1 }, c.version)).toBe(true);
    expect(await h.purge(Date.parse('2031-12-04T06:00:00.000Z'))).toBe(0);
    expect([await h.linkedAccount(open), await h.linkedAccount(inProgress)]).toEqual([accountOf(2), accountOf(3)]);
  });

  test('R-T30 ① 세부 6 소명 건이 없는 링크는 created_at + 3년 − 1ms(와 1,095일)에 남고 정각에 지운다', async () => {
    const h = harness();
    await h.link(4);
    expect(await h.purge(LINKED + 1_095 * DAY)).toBe(0);
    expect(await h.purge(LINKED_3Y - MS)).toBe(0);
    expect(await h.purge(LINKED_3Y)).toBe(1);
    // 지운 뒤 그 소명 ID로 건이 열려도 이어진 계정이 없다
    const late = await h.openCase(4, LINKED_3Y + DAY);
    expect(await h.linkedAccount(late)).toBeNull();
  });

  test('R-T30 ① 세부 6 한 번에 지울 수만큼 나눠 지우고 지운 수를 돌려준다. 열린 건의 링크는 끝까지 남는다', async () => {
    const h = harness();
    // 건 없는 링크 둘, 해결된 건의 링크 하나, 열린 건의 링크 하나
    await h.link(5);
    await h.link(6);
    await h.link(7);
    await h.resolve(await h.openCase(7), RESOLVED);
    await h.link(8);
    const open = await h.openCase(8);
    const far = Date.parse('2031-01-01T00:00:00.000Z');
    expect(await h.purge(far, 2)).toBe(2);
    expect(await h.purge(far, 2)).toBe(1);
    expect(await h.purge(far, 2)).toBe(0);
    expect(await h.linkedAccount(open)).toBe(accountOf(8));
  });
});
