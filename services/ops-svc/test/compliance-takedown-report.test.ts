// 통보 조치 결과서(LCH-160 잔여 G-11, C-T16 '조치 결과서가 정상으로 출력된다', C-T22 '조치 결과서에 같은 내용 차단으로 나온다').
// 정본: docs/features/control-tower.md §9 '게시물 차단 및 증적 생성'(처리 결과를 공문으로 낼 증적 보고서를 자동으로 만들고,
// 같은 내용 새 게시물도 같은 보고서에 들어간다), openapi /v1/ops/compliance/notices/{noticeId}/action-reports·documents/{documentId}.
// 결과서 형식은 정본에 없어 계획 docs/review/plans/F-07-11.md '잔여 2026-12-03'과 ADR-0400 결정 5~7의 [가정]을 따른다.
// core-svc 내부 결과 조회는 짝 가짜(ComplianceCore를 satisfies)로 바꾼다(외부 서비스 경계). 저장소·파일 저장은 메모리 어댑터다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryComplianceRecords } from '../src/modules/compliance/adapters/memory-compliance-records.js';
import { buildTakedownReportCsv } from '../src/modules/compliance/domain/takedown-report.js';
import type { ComplianceCore, ComplianceNoticeReport } from '../src/modules/compliance/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-03T03:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const identity = new FakeIdentity();
const FP_A = 'a'.repeat(64);

type ReportRow = ComplianceNoticeReport['reviews'][number];

/** core-svc review 모듈의 통보 결과를 흉내 내는 짝 가짜(내부 GET /internal/v1/reviews/notice-takedowns/{noticeId}와 같은 모양) */
class FakeCore {
  readonly rows = new Map<string, ReportRow[]>();
  reportDown = false;
  async applyNotice(input: { noticeId: string; reviewIds: readonly string[]; receivedAt: string; deadline: 'H24' | 'H10'; reason: string }) {
    const at = new Date(NOW).toISOString();
    this.rows.set(
      input.noticeId,
      input.reviewIds.map((reviewId) => ({ reviewId, reason: 'NOTICE' as const, fingerprint: FP_A, hiddenAt: at, restoredAt: null })),
    );
    return { applied: input.reviewIds.length, skipped: 0, deadlineAt: new Date(Date.parse(input.receivedAt) + 24 * HOUR).toISOString() };
  }
  async withdrawNotice(input: { noticeId: string; reason: string }) {
    const at = new Date(NOW + HOUR).toISOString();
    const rows = (this.rows.get(input.noticeId) ?? []).map((r) => ({ ...r, restoredAt: r.restoredAt ?? at }));
    this.rows.set(input.noticeId, rows);
    return { restored: rows.length, sameContentRestored: rows.filter((r) => r.reason === 'SAME_CONTENT').length, fingerprintsCleared: 1 };
  }
  async noticeReport(noticeId: string): Promise<ComplianceNoticeReport | undefined> {
    if (this.reportDown) throw new Error('core down');
    const reviews = this.rows.get(noticeId);
    if (!reviews || reviews.length === 0) return undefined;
    return {
      noticeId,
      reviews,
      counts: {
        notice: reviews.filter((r) => r.reason === 'NOTICE').length,
        sameContent: reviews.filter((r) => r.reason === 'SAME_CONTENT').length,
        restored: reviews.filter((r) => r.restoredAt !== null).length,
        activeSameContent: reviews.filter((r) => r.reason === 'SAME_CONTENT' && r.restoredAt === null).length,
      },
    };
  }
  /** 같은 내용 새 후기가 저장 즉시 가려졌다(core review의 SAME_CONTENT 조치) */
  sameContent(noticeId: string, reviewId: string) {
    this.rows.get(noticeId)!.push({ reviewId, reason: 'SAME_CONTENT', fingerprint: FP_A, hiddenAt: new Date(NOW + 10 * 60 * 1000).toISOString(), restoredAt: null });
  }
}

class Audit {
  readonly events: { action: string; recordId: string; actorId: string; detail?: Record<string, unknown> }[] = [];
  async record() {}
  async event(input: { action: string; recordId: string; actorId: string; detail?: Record<string, unknown> }) {
    this.events.push(input);
  }
}

const opened: Awaited<ReturnType<typeof createService>>[] = [];
afterAll(async () => {
  for (const s of opened.splice(0)) await s.close();
});

async function harness() {
  const core = new FakeCore();
  const coreAsPort = core satisfies ComplianceCore;
  const audit = new Audit();
  const records = new MemoryComplianceRecords();
  const svc = await createService({
    name: 'ops-svc-takedown-report',
    module: AppModule.register({ memory: true, compliance: { core: coreAsPort, audit, records } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
  opened.push(svc);
  const post = (url: string, who: Record<string, string>, payload: unknown, key: string | null = randomUUID()) =>
    svc.http.inject({ method: 'POST', url, headers: { ...who, 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) }, payload: JSON.stringify(payload) });
  const get = (url: string, who: Record<string, string>) => svc.http.inject({ method: 'GET', url, headers: who });
  const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;
  const notice = async (operator: Record<string, string>, reviewIds: string[]) => {
    const r = await post('/v1/ops/compliance/notices', operator, {
      requester: 'AGENCY',
      agencyName: '한국콘텐츠진흥원',
      receivedAt: new Date(NOW - HOUR).toISOString(),
      deadline: 'H24',
      reviewIds,
      summary: '부정판매 게시물 통보 요약',
    });
    expect(r.statusCode, r.payload).toBe(201);
    return json(r).noticeId as string;
  };
  const reports = async (noticeId: string, operator: Record<string, string>) => {
    const detail = json(await get(`/v1/ops/compliance/notices/${noticeId}`, operator));
    return (detail.documents as Record<string, unknown>[]).filter((d) => d.kind === 'TAKEDOWN_REPORT');
  };
  const download = async (documentId: string, operator: Record<string, string>) => {
    const r = await get(`/v1/ops/compliance/documents/${documentId}`, operator);
    expect(r.statusCode, r.payload).toBe(200);
    return r;
  };
  return { core, audit, post, get, json, notice, reports, download };
}

/** CSV 한 줄을 칸으로 나눈다(모든 칸을 큰따옴표로 감싼 형식) */
const cellsOf = (line: string): string[] => [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1]!.replace(/""/g, '"'));
const linesOf = (csv: string): string[][] => csv.split('\r\n').filter((l) => l.length > 0).map(cellsOf);
const HEADER = ['구분', '통보 ID', '조치 ID', '조치 종류', '대상 게시물 ID', '조치 시각', '복원 시각', '처리자', '내용 지문'];

describe('LCH-160 통보 조치 결과서', () => {
  test('C-T16 ① 차단하면 조치 결과서(CSV)가 자동으로 생기고, 통보 상세에 실리며, 내려받은 파일의 SHA-256이 메타데이터와 같다', async () => {
    const h = await harness();
    const operator = identity.ops('operator');
    const reviewId = randomUUID();
    const noticeId = await h.notice(operator, [reviewId]);
    const down = await h.post(`/v1/ops/compliance/notices/${noticeId}/takedown`, operator, { reason: '공문에 따른 차단' });
    expect(down.statusCode, down.payload).toBe(200);

    const docs = await h.reports(noticeId, operator);
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ kind: 'TAKEDOWN_REPORT', mediaType: 'text/csv', scanStatus: 'CLEAN' });
    const file = await h.download(docs[0]!.documentId as string, operator);
    expect(file.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(file.headers['content-disposition']).toMatch(/^attachment; filename="TAKEDOWN-REPORT-[0-9a-f-]+-\d{8}\.csv"$/);
    expect(createHash('sha256').update(file.rawPayload).digest('hex')).toBe(docs[0]!.sha256);
    expect(docs[0]!.sizeBytes).toBe(file.rawPayload.byteLength);

    const rows = linesOf(file.payload);
    expect(rows[0]).toEqual(HEADER);
    expect(rows.find((r) => r[0] === '통보')).toEqual(['통보', noticeId, '', 'RECEIVED', '', new Date(NOW - HOUR).toISOString(), '', '', '']);
    const action = rows.find((r) => r[0] === '통보 조치')!;
    expect(action[3]).toBe('TAKEDOWN');
    expect(action[2]).toMatch(/^[0-9a-f-]{36}$/);
    expect(action[5]).toBe(new Date(NOW).toISOString());
    expect(action[7]).toBe(operator['x-user-id']);
    expect(rows.filter((r) => r[0] === '게시물 조치')).toEqual([['게시물 조치', noticeId, '', 'NOTICE', reviewId, new Date(NOW).toISOString(), '', operator['x-user-id'], FP_A]]);
    expect(h.audit.events.filter((e) => e.action === 'TAKEDOWN_REPORT_CREATED').map((e) => e.recordId)).toEqual([docs[0]!.documentId]);
  });

  test('C-T22 ⑦ 같은 내용 자동 숨김이 생긴 뒤 다시 만들면 새 결과서에 SAME_CONTENT 행(처리자 SYSTEM)이 있다', async () => {
    const h = await harness();
    const operator = identity.ops('operator');
    const noticeId = await h.notice(operator, [randomUUID()]);
    expect((await h.post(`/v1/ops/compliance/notices/${noticeId}/takedown`, operator, { reason: '차단' })).statusCode).toBe(200);
    const copy = randomUUID();
    h.core.sameContent(noticeId, copy);

    const again = await h.post(`/v1/ops/compliance/notices/${noticeId}/action-reports`, operator, {});
    expect(again.statusCode, again.payload).toBe(201);
    const doc = h.json(again);
    expect(doc).toMatchObject({ kind: 'TAKEDOWN_REPORT', mediaType: 'text/csv', scanStatus: 'CLEAN' });
    const rows = linesOf((await h.download(doc.documentId as string, operator)).payload);
    expect(rows.filter((r) => r[3] === 'SAME_CONTENT')).toEqual([['게시물 조치', noticeId, '', 'SAME_CONTENT', copy, new Date(NOW + 10 * 60 * 1000).toISOString(), '', 'SYSTEM', FP_A]]);
    expect((await h.reports(noticeId, operator)).map((d) => d.documentId)).toContain(doc.documentId);
    expect(await h.reports(noticeId, operator)).toHaveLength(2);
  });

  test('C-T22 ⑧ 통보 상세에 같은 내용으로 저절로 숨긴 글의 수가 있고, 차단 전이거나 core를 읽지 못하면 null이다', async () => {
    const h = await harness();
    const operator = identity.ops('operator');
    const noticeId = await h.notice(operator, [randomUUID()]);
    const hidden = async (headers = operator) => h.json(await h.get(`/v1/ops/compliance/notices/${noticeId}`, headers)).sameContentHidden;
    expect(await hidden()).toBeNull();
    await h.post(`/v1/ops/compliance/notices/${noticeId}/takedown`, operator, { reason: '차단' });
    expect(await hidden()).toBe(0);
    h.core.sameContent(noticeId, randomUUID());
    expect(await hidden()).toBe(1);
    expect(await hidden(identity.ops('cs_agent'))).toBeUndefined();
    h.core.reportDown = true;
    expect(await hidden()).toBeNull();
  });

  test('C-T16 ③ 철회 뒤 자동 결과서에 WITHDRAWAL 조치와 게시물의 복원 시각이 있다', async () => {
    const h = await harness();
    const operator = identity.ops('commander');
    const reviewId = randomUUID();
    const noticeId = await h.notice(operator, [reviewId]);
    expect((await h.post(`/v1/ops/compliance/notices/${noticeId}/takedown`, operator, { reason: '차단' })).statusCode).toBe(200);
    expect((await h.post(`/v1/ops/compliance/notices/${noticeId}/withdrawal`, operator, { reason: '통보 철회 공문' })).statusCode).toBe(200);

    const docs = await h.reports(noticeId, operator);
    expect(docs).toHaveLength(2);
    const rowsOf = async (d: Record<string, unknown>) => linesOf((await h.download(d.documentId as string, operator)).payload);
    const all = await Promise.all(docs.map(rowsOf));
    const latest = all.find((rows) => rows.some((r) => r[3] === 'WITHDRAWAL'))!;
    expect(latest.filter((r) => r[0] === '통보 조치').map((r) => r[3])).toEqual(['TAKEDOWN', 'WITHDRAWAL']);
    expect(latest.find((r) => r[0] === '게시물 조치')).toEqual(['게시물 조치', noticeId, '', 'NOTICE', reviewId, new Date(NOW).toISOString(), new Date(NOW + HOUR).toISOString(), operator['x-user-id'], FP_A]);
  });

  test('C-T16 ④ 아직 차단하지 않은 통보는 409, 없는 통보는 404, CS 역할은 403, 멱등 키가 없으면 400, 같은 키 재시도는 같은 문서다', async () => {
    const h = await harness();
    const operator = identity.ops('operator');
    const noticeId = await h.notice(operator, [randomUUID()]);
    const open = await h.post(`/v1/ops/compliance/notices/${noticeId}/action-reports`, operator, {});
    expect(open.statusCode, open.payload).toBe(409);
    expect(h.json(open).type).toContain('compliance-notice-conflict');
    expect((await h.post(`/v1/ops/compliance/notices/${randomUUID()}/action-reports`, operator, {})).statusCode).toBe(404);
    expect((await h.post(`/v1/ops/compliance/notices/${noticeId}/action-reports`, identity.ops('cs_lead'), {})).statusCode).toBe(403);
    expect((await h.post(`/v1/ops/compliance/notices/${noticeId}/takedown`, operator, { reason: '차단' })).statusCode).toBe(200);
    const noKey = await h.post(`/v1/ops/compliance/notices/${noticeId}/action-reports`, operator, {}, null);
    expect(noKey.statusCode).toBe(400);
    expect(h.json(noKey).type).toContain('idempotency-key-invalid');

    const key = randomUUID();
    const first = await h.post(`/v1/ops/compliance/notices/${noticeId}/action-reports`, operator, {}, key);
    const second = await h.post(`/v1/ops/compliance/notices/${noticeId}/action-reports`, operator, {}, key);
    expect(first.statusCode, first.payload).toBe(201);
    expect(second.statusCode, second.payload).toBe(201);
    expect(h.json(second).documentId).toBe(h.json(first).documentId);
    expect(await h.reports(noticeId, operator)).toHaveLength(2);
  });

  test('C-T16 ⑤ core 결과 조회가 실패해도 차단은 성공하고(결과서 없음), 다시 만들기는 503이며 core가 돌아오면 만든다', async () => {
    const h = await harness();
    const operator = identity.ops('operator');
    const noticeId = await h.notice(operator, [randomUUID()]);
    h.core.reportDown = true;
    const down = await h.post(`/v1/ops/compliance/notices/${noticeId}/takedown`, operator, { reason: '차단' });
    expect(down.statusCode, down.payload).toBe(200);
    expect(h.json(await h.get(`/v1/ops/compliance/notices/${noticeId}`, operator)).status).toBe('TAKEN_DOWN');
    expect(await h.reports(noticeId, operator)).toHaveLength(0);

    const failed = await h.post(`/v1/ops/compliance/notices/${noticeId}/action-reports`, operator, {});
    expect(failed.statusCode).toBe(503);
    expect(h.json(failed).type).toContain('compliance-core-unavailable');
    expect(await h.reports(noticeId, operator)).toHaveLength(0);

    h.core.reportDown = false;
    expect((await h.post(`/v1/ops/compliance/notices/${noticeId}/action-reports`, operator, {})).statusCode).toBe(201);
    expect(await h.reports(noticeId, operator)).toHaveLength(1);
  });

  test('C-T16 ⑥ 결과서에 기관 이름·통보 요약·사유를 싣지 않는다', async () => {
    const h = await harness();
    const operator = identity.ops('operator');
    const noticeId = await h.notice(operator, [randomUUID()]);
    expect((await h.post(`/v1/ops/compliance/notices/${noticeId}/takedown`, operator, { reason: '비공개 사유 메모' })).statusCode).toBe(200);
    const [doc] = await h.reports(noticeId, operator);
    const csv = (await h.download(doc!.documentId as string, operator)).payload;
    expect(csv).not.toContain('한국콘텐츠진흥원');
    expect(csv).not.toContain('부정판매 게시물 통보 요약');
    expect(csv).not.toContain('비공개 사유 메모');
  });
});

describe('LCH-160 조치 결과서 CSV 칸 가드', () => {
  test('C-T16 ⑥ 칸 값이 =·+·-·@·탭·CR로 시작하면 작은따옴표를 붙이고, 큰따옴표는 두 번 쓴다', () => {
    const csv = buildTakedownReportCsv({
      notice: { noticeId: 'n-1', receivedAtMs: NOW },
      actions: [{ actionId: '=1+1', action: 'TAKEDOWN', createdAtMs: NOW, actorRef: '@admin' }],
      reviews: [
        { reviewId: '-r', reason: 'NOTICE', fingerprint: '+x"y', hiddenAt: new Date(NOW).toISOString(), restoredAt: null },
        { reviewId: '\tr2', reason: 'SAME_CONTENT', fingerprint: '\rz', hiddenAt: new Date(NOW).toISOString(), restoredAt: null },
      ],
    });
    const rows = linesOf(new TextDecoder().decode(csv));
    expect(rows[0]).toEqual(HEADER);
    expect(rows.find((r) => r[0] === '통보 조치')!.slice(2, 8)).toEqual(["'=1+1", 'TAKEDOWN', '', new Date(NOW).toISOString(), '', "'@admin"]);
    const notice = rows.find((r) => r[0] === '게시물 조치' && r[3] === 'NOTICE')!;
    const same = rows.find((r) => r[0] === '게시물 조치' && r[3] === 'SAME_CONTENT')!;
    expect(notice.slice(4)).toEqual(["'-r", new Date(NOW).toISOString(), '', "'@admin", `'+x"y`]);
    expect(same[4]).toBe("'\tr2");
    expect(same[7]).toBe('SYSTEM');
    expect(same[8]).toBe("'\rz");
  });
});
