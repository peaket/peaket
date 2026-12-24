// F-04-21-close 결정 기록 HTTP(A-T20 ③, OPS-250-C ①~⑤).
// 정본: docs/features/analytics.md §10.3(결정 기록·API 세부 [가정]), docs/api/openapi.yaml listOpsDecisions·createOpsDecision·updateOpsDecision
// (+ 구현 1단계가 더할 getOpsDecision, 계획 §3.1), docs/api/guidelines.md §4(멱등 키)·§12(ETag·If-Match), docs/data.md decision_record.
// 계획: docs/review/plans/F-04-21-close.md §3.1·§3.2·§4.1.
//
// 약속(.claude/skills/peaket-test-antipatterns):
// - 가짜는 리포트 원천·저장소(짝 가짜, test/decision-support.ts)와 시계·관리자 인가뿐이다. 결정 도메인·응용·컨트롤러·감사 체인·계약 검사는 진짜다.
// - 기대 값은 정본·계획에서 적는다(limit 기본 20·상한 100, 글 상한 4000자, ETag "판", 문제 이름). 코드 상수를 가져오지 않는다.
// - OPS-250-C ⑤(상태 전이 표·판·감사 원문 없음)는 계획 §4.1이 도메인 시험 파일로 두었으나, 도메인 함수 이름을 계획이 정하지 않아
//   바깥 경계(HTTP + 진짜 감사 체인)에서 본다(계획 '실패 확인' 절의 '계획과 다르게 한 것').
// 구현 전 기준 트리에서는 /v1/ops/decisions 경로가 없어 201·200 기대가 404로 실패한다.
import { CreateOpsDecisionResponse, ListOpsDecisionsResponse, UpdateOpsDecisionResponse } from '@peaket/contracts/openapi/ops';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  decisionInput,
  decisionWorld,
  EVENT_A,
  EVENT_B,
  MINUTE,
  RULE_HIT,
  RULE_HOLD,
  RULE_MISS,
  SECRET_DECISION,
  SECRET_REVERT,
  SECRET_SUMMARY,
  T0,
  typeOf,
  type DecisionWorld,
  type Res,
} from './decision-support.js';

let w: DecisionWorld;

beforeEach(async () => {
  w = await decisionWorld();
  await w.seedTrigger(EVENT_A, 'R1');
  await w.seedTrigger(EVENT_B, 'R1');
});

afterEach(async () => {
  await w?.close();
});

const created = (r: Res): string => {
  expect(r.status, r.raw).toBe(201);
  return String(r.body.decisionId);
};

async function make(o: Record<string, unknown> = {}): Promise<string> {
  return created(await w.create(decisionInput(o)));
}

describe('A-T20 ③ 판정 보류 계기는 저장하지 않는다', () => {
  test('A-T20 ③ 판정 보류 규칙을 계기로 한 결정 기록은 409 trigger-deferred로 저장하지 않는다', async () => {
    // 판 R1: RULE_HOLD는 품질 실패로 판정 보류(analytics §10.3 '판정 보류면 저장하지 않는다')
    const deferred = await w.create(decisionInput({ triggerRule: RULE_HOLD }));
    expect(deferred.status, deferred.raw).toBe(409);
    expect(typeOf(deferred)).toMatch(/\/trigger-deferred$/);
    expect((await w.list()).body).toEqual({ items: [], nextCursor: null });

    // 걸림은 저장한다
    const ok = await w.create(decisionInput());
    expect(ok.status, ok.raw).toBe(201);

    // 안 걸림·규칙 없음·판 없음(R2 판이 없다)은 422 decision-input-invalid다(§10.3 [가정])
    for (const [label, body] of [
      ['안 걸림', decisionInput({ triggerRule: RULE_MISS })],
      ['규칙 없음', decisionInput({ triggerRule: 'no_such_rule' })],
      ['판 없음', decisionInput({ triggerStage: 'R2' })],
    ] as const) {
      const r = await w.create(body);
      expect(r.status, `${label} ${r.raw}`).toBe(422);
      expect(typeOf(r), label).toMatch(/\/decision-input-invalid$/);
    }

    // 저장소를 읽지 못하면 503과 Retry-After
    w.store.down = true;
    const down = await w.create(decisionInput());
    expect(down.status, down.raw).toBe(503);
    expect(Number(down.headers['retry-after'])).toBeGreaterThan(0);
    w.store.down = false;

    // 저장된 것은 걸림 하나뿐이다
    const all = await w.list();
    expect(all.body.items.map((d: { triggerRule: string }) => d.triggerRule)).toEqual([RULE_HIT]);
  });
});

describe('OPS-250-C ① 결정 작성', () => {
  test('OPS-250-C ① 결정 작성은 commander만 하고 Idempotency-Key·입력 규칙을 지킨다', async () => {
    const r = await w.create(decisionInput());
    expect(r.status, r.raw).toBe(201);
    expect(CreateOpsDecisionResponse.safeParse(r.body).success).toBe(true);
    const id = String(r.body.decisionId);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(r.headers.location).toBe(`/v1/ops/decisions/${id}`);
    expect(r.headers.etag).toBe('"1"');
    expect(r.body).toMatchObject({
      eventId: EVENT_A,
      triggerRule: RULE_HIT,
      triggerStage: 'R1',
      kind: 'PRODUCT',
      summary: SECRET_SUMMARY,
      decision: SECRET_DECISION,
      evidenceStrength: 'MEDIUM',
      expectedEffect: { metric: RULE_HIT, target: '>=0.93', checkAfterEvents: 2 },
      revertCondition: SECRET_REVERT,
      ref: 'POL-040',
      status: 'AWAITING_CHECK',
      decidedBy: w.commander['x-user-id'],
      decidedAt: new Date(T0).toISOString(),
    });
    expect(r.body.checkResult).toBeUndefined();

    // viewer·operator는 403
    for (const role of ['viewer', 'operator'] as const) {
      const denied = await w.create(decisionInput(), w.identity.ops(role));
      expect(denied.status, role).toBe(403);
    }

    // 같은 키·같은 본문은 같은 201·같은 본문, 기록은 하나
    const key = '6f1d3f0e-2b7a-4c55-9a3e-0d4c2b1a9e77';
    const first = await w.create(decisionInput({ ref: 'ADR-0052' }), w.commander, key);
    const again = await w.create(decisionInput({ ref: 'ADR-0052' }), w.commander, key);
    expect(first.status).toBe(201);
    expect(again.status).toBe(201);
    expect(again.body).toEqual(first.body);
    // 같은 키·다른 본문은 422 idempotency-key-reused
    const reused = await w.create(decisionInput({ ref: 'ADR-0099' }), w.commander, key);
    expect(reused.status, reused.raw).toBe(422);
    expect(typeOf(reused)).toMatch(/\/idempotency-key-reused$/);
    // 키 없음은 400 idempotency-key-invalid(openapi IdempotencyKey)
    const noKey = await w.create(decisionInput(), w.commander, null);
    expect(noKey.status, noKey.raw).toBe(400);
    expect(typeOf(noKey)).toMatch(/\/idempotency-key-invalid$/);

    // 서버가 채우는 칸은 받지 않는다(DecisionRecordInput additionalProperties: false)
    for (const extra of [{ status: 'CHECKED' }, { decisionId: '0194f041-0000-7000-8000-0000000000ff' }, { checkResult: 'MET' }]) {
      const bad = await w.create(decisionInput(extra));
      expect(bad.status, JSON.stringify(extra)).toBe(400);
    }
    // 글 상한 4000자: 4000은 받고 4001은 400
    expect((await w.create(decisionInput({ summary: '가'.repeat(4000) }))).status).toBe(201);
    expect((await w.create(decisionInput({ summary: '가'.repeat(4001) }))).status).toBe(400);
    expect((await w.create(decisionInput({ decision: 'x'.repeat(4001) }))).status).toBe(400);
    expect((await w.create(decisionInput({ revertCondition: 'x'.repeat(4001) }))).status).toBe(400);
    // 동결은 계기가 아니다
    expect((await w.create(decisionInput({ triggerStage: 'FROZEN' }))).status).toBe(400);
    // 서버가 요구하는 칸(계획 §3.1 [가정])이 하나라도 빠지면 400
    for (const field of ['eventId', 'triggerRule', 'triggerStage', 'kind', 'summary', 'decision', 'evidenceStrength', 'expectedEffect']) {
      const body = decisionInput();
      delete body[field];
      const r2 = await w.create(body);
      expect(r2.status, `${field} 빠짐 ${r2.raw}`).toBe(400);
    }
    for (const effect of [{ target: '>=0.93' }, { metric: RULE_HIT }]) {
      const r2 = await w.create(decisionInput({ expectedEffect: effect }));
      expect(r2.status, JSON.stringify(effect)).toBe(400);
    }
    // 회차 ID는 UUID다
    expect((await w.create(decisionInput({ eventId: 'not-a-uuid' }))).status).toBe(400);

    // 만들어진 것은 첫 201, 같은 키 한 번, 4000자 하나 = 3건
    const all = await w.list();
    expect(all.body.items).toHaveLength(3);
  });
});

describe('OPS-250-C ② 결정 단건', () => {
  test('OPS-250-C ① [ASVS v5.0.0-1.3.3] 글은 칸마다 4,000자까지만 받고, 제어 문자와 글 방향을 바꾸는 문자는 지워 저장한다(줄바꿈과 탭은 남긴다)', async () => {
    const kept = await w.create(decisionInput({ summary: '첫 줄\r\n둘째\u0000\u001b[31m 줄\t끝\u202e', decision: '가'.repeat(4_000) }));
    expect(kept.status, kept.raw).toBe(201);
    expect(kept.body).toMatchObject({ summary: '첫 줄\n둘째[31m 줄\t끝', decision: '가'.repeat(4_000) });
    for (const over of [{ summary: '가'.repeat(4_001) }, { decision: '가'.repeat(4_001) }, { revertCondition: '가'.repeat(4_001) }, { ref: '가'.repeat(4_001) }, { decision: '\u0000\u0007' }]) expect((await w.create(decisionInput(over))).status, Object.keys(over)[0]).toBe(400);
  });

  test('OPS-250-C ② 결정 단건은 view 이상이 읽고 ETag는 판이다', async () => {
    const id = await make();
    for (const role of ['viewer', 'operator', 'commander'] as const) {
      const r = await w.getOne(id, w.identity.ops(role));
      expect(r.status, `${role} ${r.raw}`).toBe(200);
      expect(r.headers.etag).toBe('"1"');
      expect(CreateOpsDecisionResponse.safeParse(r.body).success).toBe(true);
      expect(r.body).toMatchObject({ decisionId: id, eventId: EVENT_A, status: 'AWAITING_CHECK' });
    }
    for (const role of ['cs_agent', 'cs_lead'] as const) {
      expect((await w.getOne(id, w.identity.ops(role))).status, role).toBe(403);
    }
    const patched = await w.patch(id, { partnerResponse: 'ACCEPTED' }, '"1"');
    expect(patched.status, patched.raw).toBe(200);
    const after = await w.getOne(id, w.identity.ops('viewer'));
    expect(after.headers.etag).toBe('"2"');
    expect(after.body.partnerResponse).toBe('ACCEPTED');

    expect((await w.getOne('0194f041-0000-7000-8000-0000000000ee')).status).toBe(404);
    const notUuid = await w.getOne('not-a-uuid');
    expect(notUuid.status).toBe(404);
    expect(typeOf(notUuid)).toMatch(/\/not-found$/);
  });
});

describe('OPS-250-C ③ 결정 고치기', () => {
  test('OPS-250-C ③ 결정 고치기는 If-Match를 지키고 확인 대기에서만 간다', async () => {
    const id = await make();

    const noMatch = await w.patch(id, { checkResult: 'MET' }, null);
    expect(noMatch.status, noMatch.raw).toBe(428);
    expect(typeOf(noMatch)).toMatch(/\/precondition-required$/);
    for (const stale of ['"2"', 'W/"1"']) {
      const r = await w.patch(id, { checkResult: 'MET' }, stale);
      expect(r.status, `${stale} ${r.raw}`).toBe(412);
      expect(typeOf(r)).toMatch(/\/precondition-failed$/);
    }
    // operator는 403(commander만)
    expect((await w.patch(id, { checkResult: 'MET' }, '"1"', w.identity.ops('operator'))).status).toBe(403);
    // 빈 본문, 확인 결과와 철회를 함께는 422 decision-input-invalid
    for (const body of [{}, { checkResult: 'MET', status: 'WITHDRAWN' }]) {
      const r = await w.patch(id, body, '"1"');
      expect(r.status, JSON.stringify(body)).toBe(422);
      expect(typeOf(r)).toMatch(/\/decision-input-invalid$/);
    }
    // 412·422·403 뒤에도 저장값은 그대로다
    const still = await w.getOne(id);
    expect(still.headers.etag).toBe('"1"');
    expect(still.body.status).toBe('AWAITING_CHECK');
    expect(still.body.checkResult).toBeUndefined();

    const checked = await w.patch(id, { checkResult: 'MET' }, '"1"');
    expect(checked.status, checked.raw).toBe(200);
    expect(UpdateOpsDecisionResponse.safeParse(checked.body).success).toBe(true);
    expect(checked.headers.etag).toBe('"2"');
    expect(checked.body).toMatchObject({ decisionId: id, status: 'CHECKED', checkResult: 'MET' });

    // 끝난 기록은 409 decision-state-conflict, 판이 그대로다
    const conflict = await w.patch(id, { partnerResponse: 'DECLINED' }, '"2"');
    expect(conflict.status, conflict.raw).toBe(409);
    expect(typeOf(conflict)).toMatch(/\/decision-state-conflict$/);
    expect((await w.getOne(id)).headers.etag).toBe('"2"');

    const id2 = await make({ triggerRule: RULE_HIT, ref: 'ADR-0052' });
    const withdrawn = await w.patch(id2, { status: 'WITHDRAWN' }, '"1"');
    expect(withdrawn.status, withdrawn.raw).toBe(200);
    expect(withdrawn.body).toMatchObject({ status: 'WITHDRAWN' });
    expect(withdrawn.body.checkResult).toBeUndefined();
    expect(withdrawn.headers.etag).toBe('"2"');
    // 상태 enum 밖은 400(요청 스키마)
    expect((await w.patch(id2, { status: 'CHECKED' }, '"2"')).status).toBe(400);

    // 시험 리뷰 FR-6: 없는 결정 고치기는 404 not-found다(412가 아니다, 계획 §3.2·§3.3 'null이면 다시 읽어 가른다')
    for (const missing of ['0194f041-0000-7000-8000-0000000000ee', 'not-a-uuid']) {
      const r = await w.patch(missing, { checkResult: 'MET' }, '"1"');
      expect(r.status, `${missing} ${r.raw}`).toBe(404);
      expect(typeOf(r)).toMatch(/\/not-found$/);
    }
  });
});

describe('OPS-250-C ④ 결정 목록', () => {
  test('OPS-250-C ④ 결정 목록은 필터·정렬·커서가 계약대로다', async () => {
    // 일곱 건: A 넷(그중 둘은 같은 시각), B 셋. 시각이 늦은 것이 먼저, 같으면 ID 내림차순
    const ids: { id: string; at: number; event: string }[] = [];
    const add = async (event: string, advance: number) => {
      w.clock.advance(advance);
      const id = await make({ eventId: event });
      ids.push({ id, at: w.clock.now(), event });
      return id;
    };
    await add(EVENT_A, MINUTE);
    await add(EVENT_B, MINUTE);
    await add(EVENT_A, MINUTE);
    await add(EVENT_A, 0); // 같은 decidedAt
    await add(EVENT_B, MINUTE);
    const checkedId = await add(EVENT_A, MINUTE);
    const withdrawnId = await add(EVENT_B, MINUTE);
    expect((await w.patch(checkedId, { checkResult: 'NOT_MET' }, '"1"')).status).toBe(200);
    expect((await w.patch(withdrawnId, { status: 'WITHDRAWN' }, '"1"')).status).toBe(200);

    const expected = [...ids].sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)).map((x) => x.id);

    // limit 3 → 세 쪽(3·3·1), 마지막 nextCursor null
    const pages: string[][] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 4; i += 1) {
      const r = await w.list(`?limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, w.identity.ops('viewer'));
      expect(r.status, r.raw).toBe(200);
      expect(ListOpsDecisionsResponse.safeParse(r.body).success).toBe(true);
      pages.push(r.body.items.map((d: { decisionId: string }) => d.decisionId));
      cursor = r.body.nextCursor;
      if (cursor === null) break;
    }
    expect(pages.map((p) => p.length)).toEqual([3, 3, 1]);
    expect(pages.flat()).toEqual(expected);

    // 필터 각각·조합
    const only = async (q: string) => ((await w.list(q)).body.items as { decisionId: string }[]).map((d) => d.decisionId);
    expect(await only(`?eventId=${EVENT_B}`)).toEqual(expected.filter((id) => ids.find((x) => x.id === id)!.event === EVENT_B));
    expect(await only('?status=CHECKED')).toEqual([checkedId]);
    expect(await only('?status=WITHDRAWN')).toEqual([withdrawnId]);
    expect(await only('?status=AWAITING_CHECK')).toEqual(expected.filter((id) => id !== checkedId && id !== withdrawnId));
    expect(await only('?checkResult=NOT_MET')).toEqual([checkedId]);
    expect(await only('?checkResult=MET')).toEqual([]);
    expect(await only(`?eventId=${EVENT_A}&status=CHECKED`)).toEqual([checkedId]);
    expect(await only(`?eventId=${EVENT_B}&status=CHECKED`)).toEqual([]);

    // limit 경계: 1·100은 통과, 0·101은 400
    const one = await w.list('?limit=1');
    expect(one.status).toBe(200);
    expect(one.body.items).toHaveLength(1);
    expect(one.body.nextCursor).not.toBeNull();
    expect((await w.list('?limit=100')).body.items).toHaveLength(7);
    expect((await w.list('?limit=0')).status).toBe(400);
    expect((await w.list('?limit=101')).status).toBe(400);
    // 깨진 커서·열거 밖 값은 400
    expect((await w.list('?cursor=%%%not-a-cursor')).status).toBe(400);
    expect((await w.list('?cursor=bm90LWEtY3Vyc29y')).status).toBe(400);
    expect((await w.list('?status=BOGUS')).status).toBe(400);
    expect((await w.list('?checkResult=MAYBE')).status).toBe(400);
    // CS 역할은 403
    expect((await w.list('', w.identity.ops('cs_agent'))).status).toBe(403);
  });

  test('OPS-250-C ④ limit을 빼면 20건이고 21건째는 다음 쪽이다', async () => {
    const made: string[] = [];
    for (let i = 0; i < 21; i += 1) {
      w.clock.advance(MINUTE);
      made.push(await make());
    }
    const first = await w.list();
    expect(first.status).toBe(200);
    expect(first.body.items).toHaveLength(20);
    expect(first.body.items[0].decisionId).toBe(made[20]);
    expect(first.body.nextCursor).toEqual(expect.any(String));
    const second = await w.list(`?cursor=${encodeURIComponent(first.body.nextCursor)}`);
    expect(second.body.items.map((d: { decisionId: string }) => d.decisionId)).toEqual([made[0]]);
    expect(second.body.nextCursor).toBeNull();
  });
});

describe('OPS-250-C ⑤ 상태 전이·판·감사', () => {
  test('OPS-250-C ⑤ 결정 도메인은 상태 전이와 판을 정본대로 바꾼다', async () => {
    const patches = [
      { name: 'checkResult', body: { checkResult: 'INCONCLUSIVE' }, next: { status: 'CHECKED', checkResult: 'INCONCLUSIVE' } },
      { name: 'withdraw', body: { status: 'WITHDRAWN' }, next: { status: 'WITHDRAWN' } },
      { name: 'partnerResponse', body: { partnerResponse: 'NONE' }, next: { status: 'AWAITING_CHECK', partnerResponse: 'NONE' } },
    ] as const;

    // 확인 대기에서: 세 칸 모두 간다, 판 1 → 2
    for (const p of patches) {
      const id = await make({ ref: `awaiting-${p.name}` });
      const r = await w.patch(id, p.body, '"1"');
      expect(r.status, `${p.name} ${r.raw}`).toBe(200);
      expect(r.body, p.name).toMatchObject(p.next);
      expect(r.headers.etag).toBe('"2"');
      // 확인 대기에 남는 partnerResponse는 한 번 더 고칠 수 있고 판이 3이 된다
      if (p.name === 'partnerResponse') {
        const r3 = await w.patch(id, { partnerResponse: 'ACCEPTED' }, '"2"');
        expect(r3.status).toBe(200);
        expect(r3.headers.etag).toBe('"3"');
      }
    }
    // 확인 완료·철회에서: 세 칸 모두 409, 판이 그대로
    for (const end of [{ checkResult: 'MET' }, { status: 'WITHDRAWN' }] as const) {
      for (const p of patches) {
        const id = await make({ ref: `end-${JSON.stringify(end)}-${p.name}` });
        expect((await w.patch(id, end, '"1"')).status).toBe(200);
        const r = await w.patch(id, p.body, '"2"');
        expect(r.status, `${JSON.stringify(end)} → ${p.name}`).toBe(409);
        expect(typeOf(r)).toMatch(/\/decision-state-conflict$/);
        expect((await w.getOne(id)).headers.etag).toBe('"2"');
      }
    }
  });

  test('OPS-250-C ⑤ 작성·고치기마다 감사 체인에 한 줄이고 글 원문은 싣지 않는다', async () => {
    const id = await make();
    expect((await w.patch(id, { partnerResponse: 'ACCEPTED' }, '"1"')).status).toBe(200);
    // 실패한 고치기(412·422)는 감사를 남기지 않는다
    expect((await w.patch(id, { checkResult: 'MET' }, '"1"')).status).toBe(412);
    expect((await w.patch(id, {}, '"2"')).status).toBe(422);
    expect((await w.patch(id, { checkResult: 'MET' }, '"2"')).status).toBe(200);

    const mine = w.audit.entries.filter((e) => e.recordId === id);
    expect(mine).toHaveLength(3);
    expect(new Set(mine.map((e) => e.recordType)).size).toBe(2); // 작성 종류 하나 + 고치기 종류 하나
    const text = JSON.stringify(mine.map((e) => e.payload));
    for (const secret of [SECRET_SUMMARY, SECRET_DECISION, SECRET_REVERT, 'ZQX1', 'ZQX2', 'ZQX3']) expect(text).not.toContain(secret);
  });
});
