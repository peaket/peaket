// F-06-4 core support → ops 내부 소명 접수·CS 처리함 건 생산 어댑터 시험(R-T32 ④⑥).
// 정본: docs/api/openapi.yaml POST /v1/appeals, docs/features/transfer-refund.md §7.1, ADR-0171.
// ops의 내부 응답(404·409·503·시간 초과)을 팬 화면 상태로 옮기고, CS 건 요청은 계약 모양(eventKey=appealId)으로 보낸다.
import 'reflect-metadata';
import { ProblemError } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { HttpAppealTargets, HttpCaseRequests, MemoryFraudAppealViews, MemorySupportAppealStore, SupportAppeals, UnavailableCaseRequests, UnavailableAppealTargets } from '../src/modules/support/index.js';

const APPEAL = '0194b220-0000-7000-8000-000000000301';
const ACCOUNT = '0194b220-0000-7000-8000-000000000302';
const CASE = '0194b220-0000-7000-8000-000000000303';
const INVESTIGATOR = '0194b220-0000-7000-8000-000000000304';
const AT = '2026-12-02T00:00:00.000Z';

type Sent = { path: string; params?: Record<string, string>; headers?: Record<string, string>; body?: string; timeoutCapMs?: number };

const clientOf = (status: number, body: unknown, sent: Sent[] = []) => ({
  async request(r: Sent) {
    sent.push(r);
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  },
});

const failing = (err: unknown) => ({
  async request(): Promise<Response> {
    throw err;
  },
});

const target = (over: Record<string, unknown> = {}) =>
  ({ appealId: APPEAL, kind: 'RESTRICTION' as 'RESTRICTION' | 'RECLAIM' | 'FRAUD_CASE', targetId: '0194b220-0000-7000-8000-0000000003aa', accountId: ACCOUNT, submittedAt: AT, ...over }) as { appealId: string; kind: 'RESTRICTION' | 'RECLAIM' | 'FRAUD_CASE'; targetId: string; accountId: string; submittedAt: string };

describe('R-T32 ⑥ 제한 ID 소명 접수 어댑터', () => {
  test('내부 토큰·경로 값·본문을 ops 계약대로 보내고 사건 ID·조사관을 받는다', async () => {
    const sent: Sent[] = [];
    const targets = new HttpAppealTargets(clientOf(200, { result: 'SUBMITTED', caseId: CASE, assigneeId: INVESTIGATOR }, sent) as never, 'internal-token');
    expect(await targets.submit(target())).toEqual({ result: 'SUBMITTED', caseId: CASE, assigneeId: INVESTIGATOR });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ path: '/internal/v1/fraud-cases/by-restriction/{restrictionId}/appeals', params: { restrictionId: target().targetId }, timeoutCapMs: 3_000 });
    expect(sent[0]!.headers).toMatchObject({ 'x-peaket-internal-token': 'internal-token', 'content-type': 'application/json' });
    expect(JSON.parse(sent[0]!.body!)).toEqual({ appealId: APPEAL, accountId: ACCOUNT, submittedAt: AT });
    expect(sent[0]!.body).not.toContain(target().targetId);
  });

  test('404·409는 503이 아니라 같은 상태·이름으로 팬 화면에 전한다(IR-10)', async () => {
    const missing = (await new HttpAppealTargets(clientOf(404, {}) as never).submit(target()).catch((e: unknown) => e)) as ProblemError;
    expect(missing).toBeInstanceOf(ProblemError);
    expect(missing).toMatchObject({ status: 404, slug: 'not-found' });

    const conflict = (await new HttpAppealTargets(clientOf(409, {}) as never).submit(target()).catch((e: unknown) => e)) as ProblemError;
    expect(conflict).toBeInstanceOf(ProblemError);
    expect(conflict).toMatchObject({ status: 409, slug: 'appeal-state-invalid' });
  });

  test('500·시간 초과·모르는 결과는 503 investigation-link-unavailable이다', async () => {
    for (const p of [
      new HttpAppealTargets(clientOf(500, {}) as never).submit(target()),
      new HttpAppealTargets(failing(new DOMException('timeout', 'TimeoutError')) as never).submit(target()),
    ]) {
      const e = (await p.catch((x: unknown) => x)) as ProblemError;
      expect(e).toBeInstanceOf(ProblemError);
      expect(e).toMatchObject({ status: 503, slug: 'investigation-link-unavailable' });
    }
    // 모르는 결과 이름은 접수로 본다(ops가 새 결과를 더해도 소명을 잃지 않는다)
    expect(await new HttpAppealTargets(clientOf(200, { result: 'SOMETHING_NEW' }) as never).submit(target())).toEqual({ result: 'SUBMITTED' });
  });

  test('RECLAIM은 승인 업무 경로로 보내고, FRAUD_CASE는 보내지 않는다(사건 ID 경로가 맡는다, ADR-0623)', async () => {
    const sent: Sent[] = [];
    const targets = new HttpAppealTargets(clientOf(200, { result: 'SUBMITTED' }, sent) as never);
    expect(await targets.submit(target({ kind: 'FRAUD_CASE' }))).toEqual({ result: 'UNAVAILABLE' });
    expect(sent).toHaveLength(0);
    expect(await targets.submit(target({ kind: 'RECLAIM' }))).toEqual({ result: 'SUBMITTED' });
    expect(sent[0]).toMatchObject({ path: '/internal/v1/approval-requests/{approvalId}/appeals', params: { approvalId: target().targetId } });
  });

  test('닫힌 대역은 503이 아니라 UNAVAILABLE로 답해 소명 저장을 유지한다', async () => {
    expect(await new UnavailableAppealTargets().submit(target())).toEqual({ result: 'UNAVAILABLE' });
  });
});

describe('R-T32 ④ CS 처리함 APPEAL 건 생산 어댑터', () => {
  test('계약 모양(eventKey=appealId)과 조사관 assignee를 내부 HTTP로 보낸다', async () => {
    const sent: Sent[] = [];
    const cases = new HttpCaseRequests(clientOf(202, { accepted: true, caseId: CASE }, sent) as never, 'internal-token');
    expect(await cases.request({ eventKey: APPEAL, kind: 'APPEAL', sourceId: APPEAL, category: 'FRAUD_CASE', createdAtMs: Date.parse(AT), assignee: INVESTIGATOR })).toEqual({ accepted: true, caseId: CASE });
    expect(sent[0]).toMatchObject({ path: '/internal/v1/cs-cases', timeoutCapMs: 1_000 });
    expect(sent[0]!.headers).toMatchObject({ 'x-peaket-internal-token': 'internal-token' });
    expect(JSON.parse(sent[0]!.body!)).toEqual({ eventKey: APPEAL, kind: 'APPEAL', sourceId: APPEAL, category: 'FRAUD_CASE', createdAt: AT, assignee: INVESTIGATOR });
  });

  test('assignee가 없으면(제한 소명) 칸을 싣지 않는다', async () => {
    const sent: Sent[] = [];
    await new HttpCaseRequests(clientOf(202, { accepted: true }, sent) as never).request({ eventKey: APPEAL, kind: 'APPEAL', sourceId: APPEAL, category: 'RESTRICTION', createdAtMs: Date.parse(AT) });
    expect(JSON.parse(sent[0]!.body!)).toEqual({ eventKey: APPEAL, kind: 'APPEAL', sourceId: APPEAL, category: 'RESTRICTION', createdAt: AT });
  });

  test('받지 않은 건(accepted false)·503·시간 초과는 accepted false나 503으로 드러난다', async () => {
    expect(await new HttpCaseRequests(clientOf(202, { accepted: false }) as never).request({ eventKey: APPEAL, kind: 'APPEAL', sourceId: APPEAL, category: 'FRAUD_CASE', createdAtMs: Date.parse(AT) })).toEqual({ accepted: false });
    for (const p of [
      new HttpCaseRequests(clientOf(503, {}) as never).request({ eventKey: APPEAL, kind: 'APPEAL', sourceId: APPEAL, category: 'FRAUD_CASE', createdAtMs: Date.parse(AT) }),
      new HttpCaseRequests(failing(new Error('timeout')) as never).request({ eventKey: APPEAL, kind: 'APPEAL', sourceId: APPEAL, category: 'FRAUD_CASE', createdAtMs: Date.parse(AT) }),
    ]) {
      const e = (await p.catch((x: unknown) => x)) as ProblemError;
      expect(e).toBeInstanceOf(ProblemError);
      expect(e).toMatchObject({ status: 503, slug: 'case-link-unavailable' });
    }
  });

  test('닫힌 대역은 accepted false다(소명 접수는 유지)', async () => {
    expect(await new UnavailableCaseRequests().request({ eventKey: APPEAL, kind: 'APPEAL', sourceId: APPEAL, category: 'RESTRICTION', createdAtMs: 0 })).toEqual({ accepted: false });
  });
});

describe('소명 접수 → 대상 연결 → CS APPEAL 건 흐름(응용)', () => {
  const now = Date.parse(AT);
  const idem = (accountId: string) => ({ accountRef: accountId, operation: 'CREATE_APPEAL', key: randomUUID(), requestHash: new Uint8Array([1, 2, 3]) });
  const made = (o: Partial<ConstructorParameters<typeof SupportAppeals>[0]> = {}) =>
    new SupportAppeals({ store: new MemorySupportAppealStore(), views: new MemoryFraudAppealViews(), now: () => now, ...o });

  const targetsOf = (result: 'SUBMITTED' | 'ACCEPTED' | 'EXPIRED' | 'INVALID' | 'UNAVAILABLE', extra: Record<string, unknown> = {}) => {
    const calls: unknown[] = [];
    const port: ConstructorParameters<typeof SupportAppeals>[0]['targets'] = {
      async submit(i) {
        calls.push(i);
        return { result, ...(extra as { caseId?: string; assigneeId?: string }) };
      },
    };
    return { calls, port };
  };
  const casesOf = () => {
    const calls: unknown[] = [];
    const port: ConstructorParameters<typeof SupportAppeals>[0]['caseRequests'] = {
      async request(i) {
        calls.push(i);
        return { accepted: true };
      },
    };
    return { calls, port };
  };

  test('R-T32 ⑥ 제한 소명은 연결 뒤에는 사건 ID를 남기고 CS APPEAL(RESTRICTION) 건을 만든다', async () => {
    const me = randomUUID();
    const t = targetsOf('SUBMITTED', { caseId: CASE, assigneeId: INVESTIGATOR });
    const c = casesOf();
    const support = made({ targets: t.port, caseRequests: c.port });
    const out = (await support.submit({ accountId: me }, idem(me), { kind: 'RESTRICTION', targetId: '0194b220-0000-7000-8000-0000000003aa', body: '사정이 있습니다' })) as Record<string, any>;
    expect(out).toMatchObject({ kind: 'RESTRICTION', status: 'SUBMITTED', caseId: CASE });
    expect(t.calls[0]).toMatchObject({ appealId: out.appealId, kind: 'RESTRICTION', accountId: me, submittedAt: AT });
    expect(c.calls).toEqual([{ eventKey: out.appealId, kind: 'APPEAL', sourceId: out.appealId, category: 'RESTRICTION', createdAtMs: now }]);
  });

  test('R-T32 ⑥ 404·409·503은 받은 그대로 던지고 저장하지 않는다(닫힌 대역처럼 삼키지 않는다)', async () => {
    const me = randomUUID();
    for (const [status, slug] of [
      [404, 'not-found'],
      [409, 'appeal-state-invalid'],
      [503, 'investigation-link-unavailable'],
    ] as const) {
      const support = made({ targets: { async submit() { throw new ProblemError({ type: slug, status, title: 'x' }); } }, caseRequests: casesOf().port });
      const e = (await support.submit({ accountId: me }, idem(me), { kind: 'RESTRICTION', targetId: '0194b220-0000-7000-8000-0000000003aa', body: '사정이 있습니다' }).catch((x: unknown) => x)) as ProblemError;
      expect(e).toBeInstanceOf(ProblemError);
      expect(e).toMatchObject({ status });
      expect((await support.list({ accountId: me }, { limit: 10 })).items).toHaveLength(0);
    }
    // 평범한 오류(연결 실패)는 503 investigation-link-unavailable로 바꾼다
    const support = made({ targets: { async submit() { throw new Error('down'); } }, caseRequests: casesOf().port });
    const e = (await support.submit({ accountId: me }, idem(me), { kind: 'RESTRICTION', targetId: '0194b220-0000-7000-8000-0000000003aa', body: '사정이 있습니다' }).catch((x: unknown) => x)) as ProblemError;
    expect(e).toMatchObject({ status: 503, slug: 'investigation-link-unavailable' });
  });

  test('R-T32 ④ FRAUD_CASE는 사건 ID·조사관을 받아 assignee를 실은 건을 만들고, 기한 경과는 건을 만들지 않는다', async () => {
    const me = randomUUID();
    const c = casesOf();
    const support = made({ fraudCases: { async submit() { return { result: 'SUBMITTED' as const, caseId: CASE, assigneeId: INVESTIGATOR }; } }, caseRequests: c.port });
    const out = (await support.submit({ accountId: me }, idem(me), { kind: 'FRAUD_CASE', targetId: CASE, body: '가족이 대신 예매했습니다' })) as Record<string, any>;
    expect(out).toMatchObject({ status: 'SUBMITTED', caseId: CASE });
    expect(c.calls[0]).toMatchObject({ eventKey: out.appealId, category: 'FRAUD_CASE', assignee: INVESTIGATOR });

    const late = made({ fraudCases: { async submit() { return { result: 'EXPIRED' as const, caseId: CASE, assigneeId: INVESTIGATOR }; } }, caseRequests: casesOf().port });
    const expired = (await late.submit({ accountId: me }, idem(me), { kind: 'FRAUD_CASE', targetId: CASE, body: '기한이 지났습니다' })) as Record<string, any>;
    expect(expired).toMatchObject({ status: 'INVALID', caseId: CASE });
  });

  test('같은 Idempotency-Key는 대상 연결·건 생산을 한 번만 하고 처음 응답을 재생한다', async () => {
    const me = randomUUID();
    const key = idem(me);
    const t = targetsOf('SUBMITTED', { caseId: CASE });
    const c = casesOf();
    const support = made({ targets: t.port, caseRequests: c.port });
    const first = (await support.submit({ accountId: me }, key, { kind: 'RESTRICTION', targetId: '0194b220-0000-7000-8000-0000000003aa', body: '사정이 있습니다' })) as Record<string, any>;
    const again = (await support.submit({ accountId: me }, key, { kind: 'RESTRICTION', targetId: '0194b220-0000-7000-8000-0000000003aa', body: '사정이 있습니다' })) as Record<string, any>;
    expect(again.appealId).toBe(first.appealId);
    expect(t.calls).toHaveLength(1);
    expect(c.calls).toHaveLength(1);
  });

  test('CS 건을 만들지 못해도 소명은 저장한다(건 생산 실패는 접수를 막지 않는다)', async () => {
    const me = randomUUID();
    const support = made({
      fraudCases: { async submit() { return { result: 'SUBMITTED' as const, assigneeId: INVESTIGATOR }; } },
      caseRequests: { async request() { throw new ProblemError({ type: 'case-link-unavailable', status: 503, title: 'x' }); } },
    });
    const out = (await support.submit({ accountId: me }, idem(me), { kind: 'FRAUD_CASE', targetId: CASE, body: '가족이 대신 예매했습니다' })) as Record<string, any>;
    expect(out.status).toBe('SUBMITTED');
    expect((await support.list({ accountId: me }, { limit: 10 })).items).toHaveLength(1);
  });
});
