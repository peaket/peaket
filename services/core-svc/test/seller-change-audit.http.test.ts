// 판매자 정보 변경 결정을 ops 감사 체인에 보내기(J-T43 ①②③④⑥, F-07-9-audit).
// 정본: docs/features/settlement.md §8 '판매자 정보 변경 결정' 행·§11 지표·§12 ops 받기 무응답·거절·§13 J-T43,
// docs/api/guidelines.md §8.1 'ops-svc 감사 기록 받기(core-svc 판매자 정보 변경 결정 …)' 행, docs/data.md seller_profile_change 감사 칸·§5.
//
// 앞 두 묶음: 메모리 저장소 + 실제 Nest HTTP + ops 감사 받기 포트(SellerChangeAuditSink)의 짝 대역(ScriptedAuditSink).
// 대역이 내는 결과는 진짜 HTTP 어댑터가 내는 셋과 같다: 끝(202 accepted:true), 거절(SellerChangeAuditRefused), 그 밖의 Error(일시 실패).
// 진짜 어댑터가 ops 응답을 그 셋으로 나누는지는 마지막 묶음('HTTP 어댑터')이 로컬 node:http 대역 서버로 본다(행동 짝).
//
// 인터페이스 빈칸(계획 §5에 없어 이 시험이 고른 이름. 구현 담당은 이 이름으로 만들거나 계획 '시험 이의'에 적는다):
// - AppModule.register({ memory: true, …, sellerChangeAuditSink })의 칸 이름 `sellerChangeAuditSink`(opsApprovals·payoutRegistration과 같은 자리).
// - SellerChangeAudits는 Nest 공급자다(svc.app.get(SellerChangeAudits)). 저장소는 PROMOTER_STORE로 꺼낸다.
// - 메모리 저장소 행(MemoryCatalogRepository.sellerChanges의 원소)의 감사 칸 이름: auditSentAt·auditRefusedCount·auditFailedAt(data.md 칸 이름의 camelCase).
// - 거절 오류의 생성자: new SellerChangeAuditRefused(refusal).
// - HTTP 어댑터: new HttpSellerChangeAuditSink(opsBaseUrl, internalToken), 주소·토큰이 없을 때 new UnconfiguredSellerChangeAuditSink().
// - 로그 ops_intake_refused의 칸: target·eventKey·refusal·count(payment-svc settlement-approval-log.ts와 같은 이름).
import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createService, fakeClock, ProblemError } from '@peaket/platform';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository } from '../src/modules/catalog/index.js';
import type { OpsApprovalClient } from '../src/modules/catalog/index.js';
import { HttpSellerChangeAuditSink, UnconfiguredSellerChangeAuditSink } from '../src/modules/catalog/adapters/http-seller-change-audit.js';
import { SellerChangeAudits } from '../src/modules/catalog/application/seller-change-audits.js';
import { PROMOTER_STORE, SellerChangeAuditRefused, type PromoterStore, type SellerChangeAuditRefusal, type SellerChangeAuditSink } from '../src/modules/catalog/domain/promoter-ports.js';
import { sellerChangeAuditRecord, type SellerChangeAuditRecord } from '../src/modules/catalog/domain/seller-change-audit.js';
import { FakeIdentity, logSinkUnit, NOW_MS } from './support.js';
import { RecordingPayoutRegistration } from './payout-registration-double.js';

/** 재전송 고리 한 차례 간격(guidelines §8.1 'ops-svc 감사 기록 받기(core-svc …)' 행의 30분 [가정]) */
const RETRY_EVERY_MS = 30 * 60_000;

class NoApprovals implements OpsApprovalClient {
  async createContractTermsChange(): Promise<never> {
    throw new ProblemError({ type: 'dependency-unavailable', status: 503, title: '시험에서는 부르지 않는다' });
  }
}

/**
 * ops 감사 받기 포트의 짝 대역. 받은 본문을 JSON 문자열로 모두 남기고(바이트 비교용), 시험이 정한 결과를 낸다.
 * up: 끝(202 accepted:true) · down: 연결 거부 · timeout: 2초 [가정] 넘김(진짜 어댑터의 시간 초과 오류 모양) ·
 * gate: 시험이 풀 때까지 기다린 뒤 끝 · NOT_ACCEPTED·HTTP_400·HTTP_422: 거절
 */
type SinkMode = 'up' | 'down' | 'timeout' | 'gate' | SellerChangeAuditRefusal;
class ScriptedAuditSink implements SellerChangeAuditSink {
  mode: SinkMode = 'up';
  readonly bodies: string[] = [];
  readonly gates: Array<() => void> = [];

  async send(record: SellerChangeAuditRecord): Promise<void> {
    this.bodies.push(JSON.stringify(record));
    switch (this.mode) {
      case 'up':
        return;
      case 'down':
        throw Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:8080'), { code: 'ECONNREFUSED' });
      case 'timeout':
        throw Object.assign(new Error('ops-svc 2000ms 안에 답하지 않았다'), { name: 'TimeoutError' });
      case 'gate':
        await new Promise<void>((resolve) => this.gates.push(resolve));
        return;
      default:
        throw new SellerChangeAuditRefused(this.mode);
    }
  }

  /** 그 요청의 본문만 */
  bodiesOf(requestId: string): string[] {
    return this.bodies.filter((b) => (JSON.parse(b) as { recordId: string }).recordId === requestId);
  }
}

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;

const SEVEN = [
  { field: 'legalName', newValue: '(주)피켓공연 새이름' },
  { field: 'representative', newValue: '박대표' },
  { field: 'address', newValue: '서울시 성동구 새 주소 2' },
  { field: 'phone', newValue: '02-1111-2222' },
  { field: 'email', newValue: 'new-seller@example.test' },
  { field: 'businessRegNo', newValue: '111-22-33333' },
  { field: 'mailOrderReportNo', newValue: '2026-서울-9999' },
];
const EVIDENCE = '사업자등록증 2026-12';
/** SEVEN을 승인한 뒤 promoter에 남아야 할 7항목 */
const SEVEN_SELLER = Object.fromEntries(SEVEN.map((i) => [i.field, i.newValue]));

const opened: Array<Awaited<ReturnType<typeof createService>>> = [];
afterEach(async () => {
  for (const s of opened.splice(0)) await s.close();
});

async function harness() {
  const repo = new MemoryCatalogRepository();
  const sink = new ScriptedAuditSink();
  const clock = fakeClock({ now: NOW_MS });
  const logs = logSinkUnit();
  const identity = new FakeIdentity();
  const svc = await createService({
    name: 'core-svc-seller-change-audit',
    module: AppModule.register({ memory: true, catalog: repo, opsApprovals: new NoApprovals(), payoutRegistration: new RecordingPayoutRegistration(), sellerChangeAuditSink: sink }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: logs.stream,
    adminAuthz: identity,
  });
  opened.push(svc);
  const audits = svc.app.get(SellerChangeAudits);
  const store = svc.app.get<PromoterStore>(PROMOTER_STORE);

  /** 관제 등록으로 파트너 하나와 첫 계약을 만든 뒤 판매자 7항목을 채운다(seller-review.http.test.ts와 같은 준비) */
  const createPromoter = async (legalName = '(주)피켓공연'): Promise<string> => {
    const r = await svc.http.inject({
      method: 'POST',
      url: '/v1/ops/promoters',
      headers: { ...identity.ops('operator'), 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      payload: JSON.stringify({ legalName, business: { businessRegNo: '123-45-67891', representative: '김대표', address: '서울시 마포구 어딘가 1', phone: '02-0000-0001', email: 'seller@example.test', mailOrderReportNo: '2026-서울-0001', isVerified: false }, commissionRateBp: 1000, guaranteeRateBp: 1000, guaranteeKind: 'DEPOSIT' }),
    });
    expect(r.statusCode).toBe(201);
    const id = json(r).promoterId as string;
    const p = repo.promoters.get(id);
    if (!p) throw new Error('등록한 파트너가 메모리에 없다');
    Object.assign(p, { representative: '김대표', address: '서울시 마포구 어딘가 1', phone: '02-0000-0001', email: 'seller@example.test', businessRegNo: '123-45-67890', mailOrderReportNo: '2026-서울-0001' });
    return id;
  };
  const requestChange = async (promoterId: string, changes = SEVEN): Promise<string> => {
    const r = await svc.http.inject({
      method: 'POST',
      url: '/v1/partner/seller-profile/change-requests',
      headers: { ...identity.partner(promoterId), 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      payload: JSON.stringify({ changes, evidenceRef: EVIDENCE }),
    });
    expect(r.statusCode).toBe(202);
    return json(r).requestId as string;
  };
  const decide = (promoterId: string, requestId: string, body: { decision: string; reason: string; reasonCategory?: string }, reviewer: Record<string, string> = identity.ops('operator')) =>
    svc.http.inject({
      method: 'POST',
      url: `/v1/ops/promoters/${promoterId}/seller-profile-change-decisions/${requestId}`,
      headers: { ...reviewer, 'content-type': 'application/json' },
      payload: JSON.stringify(body),
    });
  /** 그 요청 행의 감사 칸(메모리 저장소). 칸이 아직 없으면 기본값(빈 시각·거절 0)으로 읽는다 */
  const auditState = (promoterId: string, requestId: string) => {
    const c = repo.sellerChanges.get(promoterId)?.find((x) => x.id === requestId);
    if (!c) throw new Error('요청 행이 메모리에 없다');
    return { sentAt: c.auditSentAt ?? null, refusedCount: c.auditRefusedCount ?? 0, failedAt: c.auditFailedAt ?? null };
  };
  /** 저장된 결정을 다시 읽는다(응답 본문이 아니라 저장소의 요청 상태와 promoter 판매자 7항목) */
  const stored = (promoterId: string, requestId: string) => {
    const c = repo.sellerChanges.get(promoterId)?.find((x) => x.id === requestId);
    const p = repo.promoters.get(promoterId);
    if (!c || !p) throw new Error('결정한 행이 메모리에 없다');
    return {
      status: c.status,
      seller: { legalName: p.legalName, representative: p.representative, address: p.address, phone: p.phone, email: p.email, businessRegNo: p.businessRegNo, mailOrderReportNo: p.mailOrderReportNo },
    };
  };
  const unsentIds = async () => (await store.listUnsentSellerChangeAudits(50)).map((r) => r.requestId);
  /** 관리 포트 /metrics의 그 이름 표본 합. 등록돼 있지 않으면 실패한다(0을 통과로 세지 않는다) */
  const metric = async (name: string): Promise<number> => {
    const text = String((await svc.management.inject({ method: 'GET', url: '/metrics' })).payload);
    const samples = text.split('\n').filter((l) => l.startsWith(`${name} `) || l.startsWith(`${name}{`));
    expect(samples.length, `${name}이 /metrics에 없다`).toBeGreaterThan(0);
    return samples.reduce((n, l) => n + Number(l.slice(l.lastIndexOf(' ') + 1)), 0);
  };
  return { svc, repo, sink, clock, logs, identity, audits, store, createPromoter, requestChange, decide, auditState, stored, unsentIds, metric };
}

describe('J-T43 ① 결정은 감사 보낼 거리를 하나 남기고, 결정이 아닌 요청은 남기지 않는다', () => {
  test('J-T43 ① 승인 결정 뒤 그 행은 결정 칸이 채워지고 보낸 시각·영구 실패 시각이 빈 미전송이다(ops 무응답일 때) [ASVS v5.0.0-16.3.3]', async () => {
    const h = await harness();
    h.sink.mode = 'down';
    const a = await h.createPromoter();
    const requestId = await h.requestChange(a);
    const reviewer = h.identity.ops('commander');
    const r = await h.decide(a, requestId, { decision: 'APPLIED', reason: '  사업자등록증과 대조했습니다  ' }, reviewer);
    expect(r.statusCode).toBe(200);

    expect(h.auditState(a, requestId)).toEqual({ sentAt: null, refusedCount: 0, failedAt: null });
    expect(await h.store.listUnsentSellerChangeAudits(50)).toEqual([
      {
        requestId,
        promoterId: a,
        status: 'APPLIED',
        changes: { items: SEVEN, evidenceRef: EVIDENCE },
        decidedAt: new Date(NOW_MS),
        decidedBy: reviewer['x-user-id'],
        decisionReason: '사업자등록증과 대조했습니다',
      },
    ]);
  });

  test('J-T43 ① 같은 결정 재요청·다른 결정 409·역할 밖 403·없는 요청 404는 감사를 보내지 않고 미전송을 늘리지 않는다', async () => {
    const h = await harness();
    h.sink.mode = 'down';
    const a = await h.createPromoter('(주)에이');
    const b = await h.createPromoter('(주)비');
    const reqA = await h.requestChange(a);
    const reqB = await h.requestChange(b, [{ field: 'phone', newValue: '02-3333-4444' }]);
    expect((await h.decide(a, reqA, { decision: 'APPLIED', reason: '승인' })).statusCode).toBe(200);
    expect(h.sink.bodies).toHaveLength(1);
    expect(await h.unsentIds()).toEqual([reqA]);

    const again = await h.decide(a, reqA, { decision: 'APPLIED', reason: '다시 보냄' }, h.identity.ops('commander'));
    expect(again.statusCode).toBe(200);
    expect((await h.decide(a, reqA, { decision: 'REJECTED', reason: '반려' })).statusCode).toBe(409);
    for (const role of ['cs_agent', 'cs_lead', 'viewer'] as const) {
      expect((await h.decide(b, reqB, { decision: 'APPLIED', reason: '승인' }, h.identity.ops(role))).statusCode, role).toBe(403);
    }
    expect((await h.decide(a, randomUUID(), { decision: 'APPLIED', reason: '승인' })).statusCode).toBe(404);
    expect((await h.decide(a, reqB, { decision: 'APPLIED', reason: '승인' })).statusCode).toBe(404);

    expect(h.sink.bodies).toHaveLength(1);
    expect(await h.unsentIds()).toEqual([reqA]);
    expect(h.auditState(b, reqB)).toEqual({ sentAt: null, refusedCount: 0, failedAt: null });
  });

  test('J-T43 ① 미전송 목록은 결정 시각 차례이고 같은 시각이면 요청 ID 차례이며 limit만큼만 준다', async () => {
    const h = await harness();
    h.sink.mode = 'down';
    // 먼저 만든 행의 요청 ID가 뒤에 만든 행보다 큰 짝을 고른다(만든 차례와 ID 차례가 어긋나야 ID로 가르는지 보인다).
    // 고르지 못한 나머지 행은 검토 중으로 남아 '검토 중은 목록에 없다'를 함께 본다.
    type Row = { promoterId: string; requestId: string };
    const made: Row[] = [];
    let pair: { early: Row; late: Row } | undefined;
    while (pair === undefined) {
      if (made.length >= 12) throw new Error('요청 ID 차례가 만든 차례와 어긋난 짝을 만들지 못했다');
      const promoterId = await h.createPromoter(`(주)순서${made.length}`);
      const late: Row = { promoterId, requestId: await h.requestChange(promoterId, [{ field: 'email', newValue: `order-${made.length}@example.test` }]) };
      const early = made.find((m) => m.requestId > late.requestId);
      made.push(late);
      if (early) pair = { early, late };
    }
    // 가장 먼저 결정할 행은 가장 나중에 만든다(만든 차례가 아니라 결정 시각 차례인지 본다)
    const firstPromoter = await h.createPromoter('(주)먼저결정');
    const first: Row = { promoterId: firstPromoter, requestId: await h.requestChange(firstPromoter, [{ field: 'email', newValue: 'first@example.test' }]) };

    await h.decide(first.promoterId, first.requestId, { decision: 'REJECTED', reason: '먼저 반려', reasonCategory: 'OTHER' });
    h.clock.advance(60_000);
    // 같은 시각에 결정한 둘: 요청 ID가 작은 쪽(뒤에 만든 행)이 먼저다
    await h.decide(pair.early.promoterId, pair.early.requestId, { decision: 'APPLIED', reason: '같은 시각 승인' });
    await h.decide(pair.late.promoterId, pair.late.requestId, { decision: 'APPLIED', reason: '같은 시각 승인' });

    expect(await h.unsentIds()).toEqual([first.requestId, pair.late.requestId, pair.early.requestId]);
    expect((await h.store.listUnsentSellerChangeAudits(2)).map((r) => r.requestId)).toEqual([first.requestId, pair.late.requestId]);
  });
});

describe('J-T43 ② 커밋 뒤 ops 감사 받기에 한 건을 보낸다', () => {
  test('J-T43 ② ops가 202 accepted:true면 결정 200과 함께 감사 한 건을 보내고 보낸 시각을 채운다(승인·반려 모두) [ASVS v5.0.0-16.3.3] [ASVS v5.0.0-16.2.5]', async () => {
    const h = await harness();
    const a = await h.createPromoter();
    const b = await h.createPromoter('(주)반려');
    const reqA = await h.requestChange(a);
    const reqB = await h.requestChange(b, [{ field: 'address', newValue: '부산시 해운대구 새 주소 5' }, { field: 'representative', newValue: '최대표' }]);
    const reviewer = h.identity.ops('operator');

    const applied = await h.decide(a, reqA, { decision: 'APPLIED', reason: ' 사업자등록증과 대조했습니다 ' }, reviewer);
    expect(applied.statusCode).toBe(200);
    expect(h.sink.bodies).toHaveLength(1);
    expect(JSON.parse(h.sink.bodies[0]!)).toEqual({
      eventKey: `seller-profile-change:${reqA}:decided`,
      recordType: 'SELLER_PROFILE_CHANGE_DECIDED',
      recordId: reqA,
      occurredAt: new Date(NOW_MS).toISOString(),
      payload: {
        promoterId: a,
        actorAccountId: reviewer['x-user-id'],
        decision: 'APPLIED',
        fields: SEVEN.map((i) => i.field),
        identityReviewRequired: true,
        reasonSha256: sha256('사업자등록증과 대조했습니다'),
      },
    });
    expect(h.auditState(a, reqA)).toEqual({ sentAt: new Date(NOW_MS), refusedCount: 0, failedAt: null });

    const rejected = await h.decide(b, reqB, { decision: 'REJECTED', reason: '대표자 확인 서류가 없습니다', reasonCategory: 'EVIDENCE_MISSING' }, reviewer);
    expect(rejected.statusCode).toBe(200);
    expect(h.sink.bodies).toHaveLength(2);
    expect(JSON.parse(h.sink.bodies[1]!)).toMatchObject({
      eventKey: `seller-profile-change:${reqB}:decided`,
      recordId: reqB,
      payload: { promoterId: b, decision: 'REJECTED', fields: ['address', 'representative'], identityReviewRequired: true, reasonSha256: sha256('대표자 확인 서류가 없습니다') },
    });
    expect(await h.unsentIds()).toEqual([]);

    // 본문에 판매자 7항목 값·사유 원문·근거 서류가 없다
    const sent = h.sink.bodies.join('\n');
    const leaked = [...SEVEN.map((i) => i.newValue), '부산시 해운대구 새 주소 5', '최대표', EVIDENCE, '사업자등록증과 대조했습니다', '대표자 확인 서류가 없습니다'].filter((v) => sent.includes(v));
    expect(leaked).toEqual([]);
  });
});

describe('J-T43 ③ ops가 답하지 않아도 결정 응답은 같고, 재전송 고리가 나중에 보낸다', () => {
  test.each([
    ['연결 거부', 'down'],
    ['2초 넘김', 'timeout'],
  ] as const)('J-T43 ③ %s면 결정 응답은 보내기가 성공한 때와 같은 200 본문이고 행은 미전송이며, 다음 차례가 같은 본문으로 보내 채운다', async (_label, mode) => {
    const h = await harness();
    const ok = await h.createPromoter();
    const down = await h.createPromoter();
    const reqOk = await h.requestChange(ok);
    const reqDown = await h.requestChange(down);
    const reason = '  사업자등록증과 대조했습니다 ';

    h.sink.mode = 'up';
    const good = await h.decide(ok, reqOk, { decision: 'APPLIED', reason });
    h.sink.mode = mode;
    const bad = await h.decide(down, reqDown, { decision: 'APPLIED', reason });
    expect([good.statusCode, bad.statusCode]).toEqual([200, 200]);
    const strip = (b: Record<string, unknown>) => ({ ...b, promoterId: 'x', requestId: 'x' });
    expect(strip(json(bad))).toEqual(strip(json(good)));
    expect(json(bad)).toMatchObject({ status: 'APPLIED', decidedAt: new Date(NOW_MS).toISOString(), seller: { legalName: '(주)피켓공연 새이름', phone: '02-1111-2222' } });

    // 일시 실패는 거절로 세지 않는다
    expect(h.auditState(down, reqDown)).toEqual({ sentAt: null, refusedCount: 0, failedAt: null });
    expect(await h.unsentIds()).toEqual([reqDown]);
    // 보내기가 실패해도 결정과 7항목 반영은 되돌리지 않는다(계획 §6 '되돌림', settlement §12): 저장소를 다시 읽는다
    expect(h.stored(down, reqDown)).toEqual({ status: 'APPLIED', seller: SEVEN_SELLER });

    // ops가 아직 답하지 않는 동안의 차례: 보내지 못하고 미룬다
    h.clock.advance(RETRY_EVERY_MS);
    expect(await h.audits.tick()).toEqual({ sent: 0, refused: 0, failed: 0, deferred: 1 });
    expect(h.auditState(down, reqDown)).toEqual({ sentAt: null, refusedCount: 0, failedAt: null });
    expect(h.stored(down, reqDown)).toEqual({ status: 'APPLIED', seller: SEVEN_SELLER });
    // 가장 오래된 미전송 결정의 나이(settlement §11 '미전송 1시간 넘음' 경보의 값): 결정 뒤 30분
    expect(await h.metric('seller_change_audit_unsent_oldest_seconds')).toBe(RETRY_EVERY_MS / 1000);

    // ops가 돌아온 뒤의 차례: 같은 본문으로 보내 채운다
    h.sink.mode = 'up';
    h.clock.advance(RETRY_EVERY_MS);
    expect(await h.audits.tick()).toEqual({ sent: 1, refused: 0, failed: 0, deferred: 0 });
    expect(h.auditState(down, reqDown)).toEqual({ sentAt: new Date(h.clock.now()), refusedCount: 0, failedAt: null });
    expect(await h.unsentIds()).toEqual([]);
    // 미전송이 없으면 0이다
    expect(await h.metric('seller_change_audit_unsent_oldest_seconds')).toBe(0);
    const bodies = h.sink.bodiesOf(reqDown);
    expect(bodies).toHaveLength(3);
    expect(new Set(bodies).size).toBe(1);
    // 일어난 시각은 재전송 시각이 아니라 결정 시각이다
    expect(JSON.parse(bodies[2]!)).toMatchObject({ occurredAt: new Date(NOW_MS).toISOString() });
  });
});

describe('J-T43 ④ 거절은 세고, 3번째 거절에 영구 실패로 남기며 더 보내지 않는다', () => {
  test.each(['NOT_ACCEPTED', 'HTTP_400', 'HTTP_422'] as const)('J-T43 ④ %s 거절 3번째에 영구 실패 시각이 차고 그 뒤 차례는 보내지 않으며, 로그 ops_intake_refused와 지표 두 값이 맞다 [ASVS v5.0.0-16.3.3] [ASVS v5.0.0-16.2.5]', async (refusal) => {
    const h = await harness();
    const a = await h.createPromoter();
    const requestId = await h.requestChange(a, [{ field: 'phone', newValue: '02-5555-6666' }, { field: 'email', newValue: 'refused@example.test' }]);
    h.sink.mode = refusal;
    const reason = '통신판매업 신고증과 대조했습니다';
    const r = await h.decide(a, requestId, { decision: 'APPLIED', reason });
    // 거절도 결정 응답을 바꾸지 않는다(결정은 이미 커밋됐다)
    expect(r.statusCode).toBe(200);
    expect(json(r)).toMatchObject({ status: 'APPLIED', decidedAt: new Date(NOW_MS).toISOString() });
    expect(h.auditState(a, requestId)).toEqual({ sentAt: null, refusedCount: 1, failedAt: null });
    expect(await h.unsentIds()).toEqual([requestId]);

    h.clock.advance(RETRY_EVERY_MS);
    await h.audits.tick();
    expect(h.auditState(a, requestId)).toEqual({ sentAt: null, refusedCount: 2, failedAt: null });
    expect(await h.unsentIds()).toEqual([requestId]);

    h.clock.advance(RETRY_EVERY_MS);
    await h.audits.tick();
    const failedAt = new Date(h.clock.now());
    expect(h.auditState(a, requestId)).toEqual({ sentAt: null, refusedCount: 3, failedAt });
    expect(await h.unsentIds()).toEqual([]);
    expect(h.sink.bodiesOf(requestId)).toHaveLength(3);

    // 영구 실패 뒤 차례는 ops를 부르지 않는다
    h.clock.advance(RETRY_EVERY_MS);
    expect(await h.audits.tick()).toEqual({ sent: 0, refused: 0, failed: 0, deferred: 0 });
    expect(h.sink.bodiesOf(requestId)).toHaveLength(3);
    expect(h.auditState(a, requestId)).toEqual({ sentAt: null, refusedCount: 3, failedAt });
    // 영구 실패 뒤에도 결정과 7항목 반영은 되돌리지 않는다(계획 §6 '되돌림', settlement §12): 저장소를 다시 읽는다
    expect(h.stored(a, requestId)).toEqual({
      status: 'APPLIED',
      seller: { legalName: '(주)피켓공연', representative: '김대표', address: '서울시 마포구 어딘가 1', phone: '02-5555-6666', email: 'refused@example.test', businessRegNo: '123-45-67890', mailOrderReportNo: '2026-서울-0001' },
    });

    // 로그: 사건 키·까닭·횟수만, 사유 원문·7항목 값 없음
    const refusedLines = h.logs.lines().filter((l) => l.event === 'ops_intake_refused');
    expect(refusedLines.some((l) => l.target === 'audit' && l.eventKey === `seller-profile-change:${requestId}:decided` && l.refusal === refusal && l.count === 3)).toBe(true);
    const refusedText = JSON.stringify(refusedLines);
    expect([reason, '02-5555-6666', 'refused@example.test'].filter((v) => refusedText.includes(v))).toEqual([]);

    // 지표: 거절마다 카운터, 영구 실패 행 수 게이지(settlement §11)
    expect(await h.metric('seller_change_audit_refused_total')).toBe(3);
    expect(await h.metric('seller_change_audit_failed')).toBe(1);
  });
});

describe('J-T43 ⑥ 바로 보내기와 재전송 고리가 겹쳐도 보낸 시각은 처음 값이고 본문은 같다', () => {
  test('J-T43 ⑥ sendOne과 tick이 같은 행을 함께 보내도 보낸 시각은 처음 채운 값 그대로이고 ops가 받은 본문은 바이트까지 같다', async () => {
    const h = await harness();
    const a = await h.createPromoter();
    const requestId = await h.requestChange(a);
    h.sink.mode = 'down';
    expect((await h.decide(a, requestId, { decision: 'REJECTED', reason: '사업자등록증 사본이 흐립니다', reasonCategory: 'EVIDENCE_MISSING' })).statusCode).toBe(200);
    expect(await h.unsentIds()).toEqual([requestId]);

    h.sink.mode = 'gate';
    h.clock.advance(RETRY_EVERY_MS);
    const firstAt = new Date(h.clock.now());
    let settled = 0;
    const one = h.audits.sendOne(requestId).then((v) => ((settled += 1), v));
    const tick = h.audits.tick().then((v) => ((settled += 1), v));
    await vi.waitFor(() => expect(h.sink.gates.length).toBeGreaterThanOrEqual(1));
    // 다른 쪽도 ops 앞까지 오게 한 차례 돌린다(오지 않는 구현도 있다: 겹침을 막았으면 그것도 맞다)
    await new Promise<void>((resolve) => setImmediate(resolve));
    h.sink.gates.shift()!();
    await vi.waitFor(() => expect(h.auditState(a, requestId).sentAt).toEqual(firstAt));

    // 뒤에 끝나는 쪽은 다른 시각에 끝난다: 조건 없이 덮으면 보낸 시각이 바뀐다
    h.clock.advance(60_000);
    await vi.waitFor(() => {
      for (const release of h.sink.gates.splice(0)) release();
      expect(settled).toBe(2);
    });
    await Promise.all([one, tick]);

    expect(h.auditState(a, requestId)).toEqual({ sentAt: firstAt, refusedCount: 0, failedAt: null });
    const bodies = h.sink.bodiesOf(requestId);
    expect(bodies.length).toBeGreaterThanOrEqual(2);
    expect(new Set(bodies).size).toBe(1);

    // 저장소 포트 자체도 처음 값을 지킨다(조건부 갱신)
    await h.store.markSellerChangeAuditSent(requestId, new Date(h.clock.now() + 3_600_000));
    expect(h.auditState(a, requestId).sentAt).toEqual(firstAt);
    expect(await h.unsentIds()).toEqual([]);
  });
});

// ---- HTTP 어댑터(행동 짝): ops 응답을 끝·거절·일시 실패로 나눈다(guidelines §8.1, settlement §12) ----

type OpsReply = { status: number; body?: unknown } | 'hang';
interface Received {
  method: string;
  url: string;
  token: string | undefined;
  contentType: string | undefined;
  body: string;
}

const servers: Server[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
});

// real-time: 진짜 어댑터가 실제 HTTP 응답·연결 거부·시간 초과를 나누는지 보려면 로컬 대역 서버가 필요하다(계획 §6 'core HTTP 어댑터' 행, http-payout-registration.test.ts 선례) F-07-9-audit
async function opsServer(reply: OpsReply): Promise<{ url: string; received: Received[] }> {
  const received: Received[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString('utf8')));
    req.on('end', () => {
      received.push({ method: req.method ?? '', url: req.url ?? '', token: req.headers['x-peaket-internal-token'] as string | undefined, contentType: req.headers['content-type'], body });
      if (reply === 'hang') return;
      res.writeHead(reply.status, { 'content-type': 'application/json' });
      res.end(reply.body === undefined ? '' : JSON.stringify(reply.body));
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, received };
}

const sampleRecord = (): SellerChangeAuditRecord =>
  sellerChangeAuditRecord({
    requestId: randomUUID(),
    promoterId: randomUUID(),
    status: 'REJECTED',
    changes: { items: [{ field: 'phone', newValue: '02-1111-2222' }], evidenceRef: EVIDENCE },
    decidedAt: new Date(NOW_MS),
    decidedBy: randomUUID(),
    decisionReason: '신고증이 확인되지 않았습니다',
  });

/** 거절이 아닌 오류로 끝나는지(일시 실패) */
async function expectTransient(p: Promise<void>): Promise<void> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(Error);
  expect(err).not.toBeInstanceOf(SellerChangeAuditRefused);
}

describe('J-T43 ②③④ HTTP 어댑터(HttpSellerChangeAuditSink)', () => {
  test('J-T43 ② 경로·내부 토큰 머리·본문 다섯 칸으로 보내고 202 accepted:true면 끝이다', async () => {
    const ops = await opsServer({ status: 202, body: { accepted: true, duplicate: false, seq: 7 } });
    const token = `it-${randomUUID()}`;
    const record = sampleRecord();
    await expect(new HttpSellerChangeAuditSink(ops.url, token).send(record)).resolves.toBeUndefined();
    expect(ops.received).toHaveLength(1);
    expect(ops.received[0]).toMatchObject({ method: 'POST', url: '/internal/v1/ops/audit-records', token });
    expect(ops.received[0]!.contentType).toMatch(/^application\/json/);
    expect(JSON.parse(ops.received[0]!.body)).toEqual({
      eventKey: record.eventKey,
      recordType: 'SELLER_PROFILE_CHANGE_DECIDED',
      recordId: record.recordId,
      payload: record.payload,
      occurredAt: new Date(NOW_MS).toISOString(),
    });
  });

  test('J-T43 ② 같은 사건 키를 이미 받았다는 202(duplicate:true)도 끝이다', async () => {
    const ops = await opsServer({ status: 202, body: { accepted: true, duplicate: true, seq: 3 } });
    await expect(new HttpSellerChangeAuditSink(ops.url, `it-${randomUUID()}`).send(sampleRecord())).resolves.toBeUndefined();
  });

  test.each([
    ['202 accepted:false', { status: 202, body: { accepted: false, duplicate: false, seq: 0 } }, 'NOT_ACCEPTED'],
    ['400', { status: 400, body: { type: 'validation', status: 400 } }, 'HTTP_400'],
    ['422', { status: 422, body: { type: 'unprocessable', status: 422 } }, 'HTTP_422'],
  ] as const)('J-T43 ④ %s는 거절(SellerChangeAuditRefused, %s)이다', async (_label, reply, refusal) => {
    const ops = await opsServer(reply);
    const err = await new HttpSellerChangeAuditSink(ops.url, `it-${randomUUID()}`).send(sampleRecord()).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(SellerChangeAuditRefused);
    expect(err).toMatchObject({ refusal });
  });

  test.each([401, 403, 429, 500, 503])('J-T43 ③ %i는 거절이 아닌 일시 실패다', async (status) => {
    const ops = await opsServer({ status, body: { status } });
    await expectTransient(new HttpSellerChangeAuditSink(ops.url, `it-${randomUUID()}`).send(sampleRecord()));
    expect(ops.received).toHaveLength(1);
  });

  test('J-T43 ③ 연결 거부는 거절이 아닌 일시 실패다', async () => {
    const ops = await opsServer({ status: 202, body: { accepted: true, duplicate: false, seq: 1 } });
    const closed = servers.pop()!;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    await expectTransient(new HttpSellerChangeAuditSink(ops.url, `it-${randomUUID()}`).send(sampleRecord()));
  });

  test(
    'J-T43 ③ 2초 [가정] 안에 답하지 않으면 그 무렵 거절이 아닌 일시 실패로 끝난다(3초 상한과 갈림)',
    async () => {
      const ops = await opsServer('hang');
      // real-time: 정본 상한 2초(guidelines §8.1·settlement §12)를 다른 상한(payment OPS_TIMEOUT_MS 3초 선례 등)과 가르려고 실제 걸린 시간을 잰다. 고정 대기는 없다 F-07-9-audit RV-02
      const started = performance.now();
      await expectTransient(new HttpSellerChangeAuditSink(ops.url, `it-${randomUUID()}`).send(sampleRecord()));
      const elapsedMs = performance.now() - started;
      expect(ops.received).toHaveLength(1);
      expect(elapsedMs).toBeGreaterThanOrEqual(1_500);
      expect(elapsedMs).toBeLessThan(2_900);
    },
    10_000,
  );

  test('J-T43 ③ ops 주소·내부 토큰이 없으면 미설정 어댑터가 늘 일시 실패를 낸다(행은 미전송으로 남는다)', async () => {
    await expectTransient(new UnconfiguredSellerChangeAuditSink().send(sampleRecord()));
  });
});
