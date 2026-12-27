// 부정 예매 조사가 읽는 원천 어댑터(FR-072~074, forensic-replay §6.7.6~§6.7.8, ADR-0619).
// 가짜는 바깥 경계뿐이다: ClickHouse HTTP, core HTTP, ticket gRPC, identity 원천. 자료 요청과 CS 처리함은 진짜 유스케이스와 메모리 저장소다.
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { MemoryCsCaseStore, ReceiveCaseRequested } from '../src/modules/cases/index.js';
import { sha256Hex, type DataRequestScope, type EvidenceRow, type ExternalPostRecord } from '../src/modules/investigations/index.js';
import {
  ClickHouseEvidenceInventory,
  ClickHouseGraphReader,
  ComplianceEvidenceRequests,
  CoreFraudEventInfo,
  CsFraudCompensationCases,
  CsFraudInquiryReports,
  EvidenceSubmissionCsv,
  TicketFraudSeats,
  claimedSeatLabels,
} from '../src/modules/investigations/index.js';
import { authorityPosts } from '../src/modules/investigations/domain/fraud-evidence.js';
import { HOUR, NOW, P_FROM, P_TO, T1, X, actor, approve, iso, objectsOf, pod, requestExtraction, stage, statusOf, submissionDocs, type Pod, type Stage } from './data-request-retry-support.js';

const EVENT = randomUUID();
const CASE = randomUUID();
const TICKET = randomUUID();

describe('게시물이 말하는 좌석 대조(FX-T19)', () => {
  test('구역·열·번호가 모두 적힌 좌석만 꺼낸다', () => {
    expect(claimedSeatLabels('A구역 3열 14·15번 2연석')).toEqual(['A구역 3열 14번', 'A구역 3열 15번']);
    expect(claimedSeatLabels('a 구역 3열 14~16번, 4열 2번 팝니다')).toEqual(['A구역 3열 14번', 'A구역 3열 15번', 'A구역 3열 16번', 'A구역 4열 2번']);
    expect(claimedSeatLabels('A구역 3열 1번, 2번 / B구역 1열 7번')).toEqual(['A구역 3열 1번', 'A구역 3열 2번', 'B구역 1열 7번']);
    for (const vague of ['R석 2연석(구역 적지 않음)', '3열 14번', 'A구역 앞쪽', 'A구역 3열 1~900번', '']) expect(claimedSeatLabels(vague), vague).toEqual([]);
    expect(claimedSeatLabels('A구역 1열 1~20번 A구역 2열 1~20번')).toHaveLength(20);
  });

  test('맞은 표의 결제자를 돌려주고 환불·무효 표는 뺀다. 좌석을 모르는 글은 묻지 않는다', async () => {
    const asked: unknown[] = [];
    const row = (status: string) => ({ ticketId: `t-${status}`, payerAccountId: 'payer', holderAccountId: 'holder', status, entryRecorded: false, seatLabel: 'A구역 3열 14번' });
    const seats = new TicketFraudSeats({ listBySeatLabels: async (i) => (asked.push(i), ['ACTIVE', 'REFUNDED', 'VOIDED'].map(row)) });
    expect(await seats.match({ eventId: EVENT, claimedSeats: 'A구역 3열 14번' })).toEqual([{ ticketId: 't-ACTIVE', accountId: 'payer', seatLabel: 'A구역 3열 14번' }]);
    expect(await seats.match({ eventId: EVENT, claimedSeats: 'R석 2연석' })).toEqual([]);
    expect(asked).toEqual([{ eventId: EVENT, seatLabels: ['A구역 3열 14번'] }]);
  });
});

describe('회차 정보', () => {
  const info = (status: number, body?: unknown) => new CoreFraudEventInfo({ request: async () => new Response(body === undefined ? null : JSON.stringify(body), { status }) });

  test('판매 설정에서 이름·공연 시각·판매 시작을 읽고, 없는 회차는 null, 실패와 틀린 모양은 503이다', async () => {
    expect(await info(200, { title: 'BAM POP', startsAtMs: 20, opensAtMs: 10 }).get(EVENT)).toEqual({ eventName: 'BAM POP', showAtMs: 20, salesOpenedAtMs: 10 });
    expect(await info(404).get(EVENT)).toBeNull();
    for (const bad of [info(500), info(200, { startsAtMs: 20, opensAtMs: 10 }), new CoreFraudEventInfo({ request: async () => Promise.reject(new Error('down')) })]) {
      await expect(bad.get(EVENT)).rejects.toMatchObject({ status: 503, type: 'dependency-unavailable' });
    }
  });
});

describe('CS 처리함 연결', () => {
  const kit = () => {
    const store = new MemoryCsCaseStore();
    return { store, receive: new ReceiveCaseRequested(store) };
  };

  test('R-T35 이의 보상 건은 표마다 하나이고 3영업일 기한이 붙으며, 해결된 뒤 다시 불러도 새로 열지 않는다', async () => {
    const { store, receive } = kit();
    const cases = new CsFraudCompensationCases(() => receive, () => NOW);
    const input = { caseId: CASE, eventId: EVENT, accountId: randomUUID(), ticketId: TICKET, reason: 'NO_SEAT' as const, actorId: 'inv' };
    const first = await cases.open(input);
    const c = (await store.find(first.caseId))!;
    expect(c).toMatchObject({ kind: 'FRAUD_OBJECTION_COMPENSATION', targetRef: TICKET, category: 'NO_SEAT', status: 'OPEN' });
    expect(c.resultDueAtMs).not.toBeNull();
    expect(c.detail).toContain(CASE);
    expect(c.detail).not.toContain(input.accountId);
    await store.update({ ...c, status: 'RESOLVED', version: 2 }, 1);
    expect(await cases.open(input)).toEqual(first);
    expect((await cases.open({ ...input, ticketId: randomUUID(), reason: 'ENTRY_STARTED' })).caseId).not.toBe(first.caseId);
  });

  test('FX-T19 신고 건은 문의(INQUIRY)일 때만 유형을 주고, 다른 종류·없는 건·UUID가 아닌 번호는 null이다', async () => {
    const { store, receive } = kit();
    const open = async (kind: 'INQUIRY' | 'CONTENT_REPORT') =>
      (await receive.handle({ eventKey: randomUUID(), kind, sourceId: randomUUID(), category: 'RESALE_POST_REPORT', createdAt: iso(NOW) }, NOW)).case!.caseId;
    const reports = new CsFraudInquiryReports(store);
    const ask = (reportCaseId: string) => reports.publicPost({ reportCaseId, eventId: EVENT });
    expect(await ask(await open('INQUIRY'))).toEqual({ inquiryType: 'RESALE_POST_REPORT' });
    for (const other of [await open('CONTENT_REPORT'), randomUUID(), 'CS-2610-0418']) expect(await ask(other)).toBeNull();
  });
});

describe('기관 자료 요청 연결(FX-T20, C-T71)', () => {
  const register = async (p: Pod, s: Stage, o: { items?: ('BOOKINGS' | 'POSTS' | 'BUYER_INFO')[]; kind?: 'REPORT' | 'CDR'; warrant?: boolean } = {}) => {
    const items = o.items ?? ['BOOKINGS'];
    const warrant = o.warrant ?? false;
    const { requestId } = await p.dataRequests.create(
      {
        requester: warrant ? 'POLICE' : 'AGENCY',
        agencyName: '한국콘텐츠진흥원',
        kind: o.kind ?? 'REPORT',
        receivedAt: iso(s.clock.now() - HOUR),
        dueAt: iso(s.clock.now() + 48 * HOUR),
        legalBasis: '공연법 제4조의3',
        purpose: '암표 조사',
        subjects: [{ kind: 'ACCOUNT_ID', value: T1 }],
        dataItems: items,
        periodFrom: iso(P_FROM),
        periodTo: iso(P_TO),
        checklist: { legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: warrant },
      },
      actor('operator'),
      randomUUID(),
    );
    await requestExtraction(p, requestId, items);
    return requestId;
  };
  const link = (p: Pod, s: Stage) => new ComplianceEvidenceRequests(() => p.dataRequests, () => s.clock.now());
  const file = () => {
    const bytes = Buffer.from('증거');
    return { mediaType: 'text/csv', bytes, sha256: sha256Hex(bytes), rows: 1 };
  };

  test('승인된 요청의 항목·기간·대상 계정을 주고, 붙이면 EXTRACTED가 되며 두 번째는 409다', async () => {
    const s = stage();
    const p = pod(s);
    const id = await register(p, s, { items: ['BOOKINGS', 'POSTS'] });
    await expect(link(p, s).approvedScope({ dataRequestId: id, eventId: EVENT })).rejects.toMatchObject({ status: 409, type: 'data-request-not-approved' });
    await approve(p, id, 'EVIDENCE_BUNDLE');
    expect(p.signals).toEqual([]); // 자동 추출을 돌리지 않는다
    expect(await statusOf(s, id)).toBe('APPROVED');
    expect(await link(p, s).approvedScope({ dataRequestId: id, eventId: EVENT })).toEqual({
      dataRequestId: id,
      eventId: EVENT,
      status: 'APPROVED',
      warrant: false,
      legalBasis: 'PERFORMANCE_ACT',
      items: ['PURCHASE', 'POST'],
      fromMs: P_FROM,
      toMs: P_TO - 1,
      accountIds: [T1],
    });
    const attached = await link(p, s).attachSubmission({ dataRequestId: id, document: file() });
    expect(await statusOf(s, id)).toBe('EXTRACTED');
    expect(await submissionDocs(s, id)).toEqual([expect.objectContaining({ documentId: attached.documentId, sha256: file().sha256, mediaType: 'text/csv' })]);
    expect(objectsOf(s, id)).toHaveLength(1);
    await expect(link(p, s).attachSubmission({ dataRequestId: id, document: file() })).rejects.toMatchObject({ status: 409 });
  });

  test('없는 요청은 null, 구매자 정보가 든 요청은 422, 대상자 원천이 죽으면 503이다', async () => {
    const s = stage();
    const p = pod(s);
    expect(await link(p, s).approvedScope({ dataRequestId: randomUUID(), eventId: EVENT })).toBeNull();
    const buyer = await register(p, s, { items: ['BOOKINGS', 'BUYER_INFO'] });
    await expect(approve(p, buyer, 'EVIDENCE_BUNDLE')).rejects.toMatchObject({ status: 422, type: expect.stringContaining('data-request-scope-invalid') });
    expect(await statusOf(s, buyer)).toBe('PENDING_APPROVAL');
    const id = await register(p, s);
    await approve(p, id, 'EVIDENCE_BUNDLE');
    p.source.down = true;
    await expect(link(p, s).approvedScope({ dataRequestId: id, eventId: EVENT })).rejects.toMatchObject({ status: 503 });
  });

  test('자동 추출로 승인한 요청은 추출이 실패해 APPROVED에 남아도 증거 묶음을 붙일 수 없다', async () => {
    const s = stage();
    const p = pod(s);
    const id = await register(p, s);
    await approve(p, id); // 예매 원천이 배선되지 않아 추출은 실패한다
    expect([await statusOf(s, id), p.signals]).toEqual(['APPROVED', ['source-error']]);
    await expect(link(p, s).approvedScope({ dataRequestId: id, eventId: EVENT })).rejects.toMatchObject({ status: 409 });
    await expect(link(p, s).attachSubmission({ dataRequestId: id, document: file() })).rejects.toMatchObject({ status: 409 });
  });

  test('증거 묶음을 기다리는 요청은 다시 뽑기와 머문 건수에서 빠지고, 제출 기한 지표에는 남는다', async () => {
    const s = stage();
    const p = pod(s);
    const bundle = await register(p, s);
    await approve(p, bundle, 'EVIDENCE_BUNDLE');
    const stuck = await register(p, s);
    await approve(p, stuck);
    s.clock.advance(3 * HOUR);
    // 한 건씩 집어도 앞의 묶음 건에 막히지 않는다
    expect(await p.dataRequests.retryExtractions({ limit: 1 })).toEqual({ picked: 1, extracted: 0, failed: 1 });
    const due = (await s.records.findDataRequest(bundle))!.dueAtMs;
    expect(await s.records.approvedExtractionBacklog()).toEqual({ count: 1, oldestApprovedAtMs: NOW, earliestDueAtMs: due });
  });

  test('증거 묶음을 만들 수 없으면 요청자가 아닌 commander가 자동 추출로 바꾼다. 거꾸로는 못 바꾼다', async () => {
    const s = stage();
    const p = pod(s);
    const id = await register(p, s);
    await approve(p, id, 'EVIDENCE_BUNDLE');
    await expect(approve(p, id, 'EVIDENCE_BUNDLE')).rejects.toMatchObject({ status: 409 });
    const requester = (await s.records.findDataRequest(id))!.extraction!.requestedBy;
    await expect(p.dataRequests.approve(id, { accountId: requester, sessionId: randomUUID(), role: 'commander' }, requester)).rejects.toMatchObject({ status: 403 });
    await approve(p, id, 'EXTRACTION');
    expect(p.signals).toEqual(['source-error']);
    expect((await s.records.findDataRequest(id))!.extraction!.fileSource).toBe('EXTRACTION');
    await expect(approve(p, id, 'EVIDENCE_BUNDLE')).rejects.toMatchObject({ status: 409 });
  });

  test('파일을 저장하지 못하면 503이고 요청은 APPROVED에 남는다', async () => {
    const s = stage();
    const p = pod(s);
    const id = await register(p, s);
    await approve(p, id, 'EVIDENCE_BUNDLE');
    s.blobs.down = true;
    await expect(link(p, s).attachSubmission({ dataRequestId: id, document: file() })).rejects.toMatchObject({ status: 503 });
    expect(await statusOf(s, id)).toBe('APPROVED');
  });

  test('자료 제출의 영장만 연결 값·행동 요약을 열고, 통신사실 확인의 법원 허가는 열지 않는다', async () => {
    const s = stage();
    const p = pod(s);
    for (const [kind, warrant] of [['REPORT', true], ['CDR', false]] as const) {
      const id = await register(p, s, { kind, warrant: true });
      await approve(p, id, 'EVIDENCE_BUNDLE');
      expect((await link(p, s).approvedScope({ dataRequestId: id, eventId: EVENT }))?.warrant, kind).toBe(warrant);
    }
  });
});

const scopeOf = (o: Partial<DataRequestScope> = {}): DataRequestScope => ({ dataRequestId: 'req-1', eventId: EVENT, status: 'APPROVED', warrant: false, legalBasis: 'PERFORMANCE_ACT', items: ['PURCHASE', 'ACCESS_LOG'], fromMs: NOW - HOUR, toMs: NOW + HOUR, ...o });
const postOf = (o: Partial<ExternalPostRecord>): ExternalPostRecord => ({ postId: 'p', eventId: EVENT, url: 'https://resale.example/1', site: 'resale.example', capturedAtMs: NOW, postedAtMs: null, source: 'MANUAL', reportCaseId: null, claimedSeats: '=A구역 3열 14번', maskRegions: [], captureKey: 'k', captureSha256: 'a'.repeat(64), scanStatus: 'CLEAN', matchedTicketIds: [TICKET], registeredBy: 'inv', createdAtMs: NOW, ...o });
const ROWS: EvidenceRow[] = [
  { table: 'inv_step', accountId: T1, tsMs: NOW, values: { step: 'SALE', order_id: 'order-1', ticket_id: TICKET, seat_ids: ['s1', 's2'], card_bin: 'BIN-SECRET' } },
  { table: 'inv_request', accountId: T1, tsMs: NOW, values: { ip: '203.0.113.9', device_ref: 'dev-1', ja4: 'JA4-SECRET' } },
];

describe('제출 파일(FX-T20)', () => {
  test('영장이 없으면 승인 항목의 칸만 싣고 결제 수단·TLS 지문·연결 값 칸이 없다', async () => {
    const out = await new EvidenceSubmissionCsv(() => NOW).build({ scope: scopeOf(), rows: ROWS, posts: [postOf({})] });
    const csv = Buffer.from(out.bytes).toString('utf8');
    expect(csv.startsWith('\ufeff"PEAKET')).toBe(true);
    expect(csv).toContain('"구역","구매·판매 내역","행 수","1"');
    expect(csv).toContain(`"${T1}","2026-12-05T09:00:00.000+09:00","SALE","order-1","${TICKET}","s1 s2",""`);
    expect(csv).toContain('"203.0.113.9","dev-1"');
    expect(csv).not.toMatch(/SECRET|연결 값|화면 행동|resale\.example/);
    expect(out).toMatchObject({ rows: 2, sha256: sha256Hex(out.bytes), mediaType: 'text/csv' });
  });

  test('게시물이 승인됐으면 싣고 수식으로 읽힐 글을 막는다. 모르는 표의 행은 행 수에 세지 않는다', async () => {
    const out = await new EvidenceSubmissionCsv(() => NOW).build({ scope: scopeOf({ items: ['POST'] }), rows: [{ ...ROWS[0]!, table: 'other' }], posts: [postOf({})] });
    expect(Buffer.from(out.bytes).toString('utf8')).toContain(`"'=A구역 3열 14번"`);
    expect(out.rows).toBe(0);
  });

  test('게시물은 대상 계정이 산 표와 맞고 기간 안인 것만 고른다', () => {
    const pick = (o: { posts: ExternalPostRecord[]; accountIds?: string[]; items?: DataRequestScope['items'] }) => authorityPosts({ posts: o.posts, rows: ROWS, scope: scopeOf({ items: o.items ?? ['POST'] }), accountIds: o.accountIds ?? [T1] });
    expect(pick({ posts: [postOf({}), postOf({ matchedTicketIds: ['남의 표'] }), postOf({ postedAtMs: NOW - 2 * HOUR })] })).toEqual([postOf({})]);
    expect(pick({ posts: [postOf({})], accountIds: [X] })).toEqual([]);
    expect(pick({ posts: [postOf({})], items: ['PURCHASE'] })).toEqual([]);
  });
});

describe('조사 기록 읽기(FX-T13)', () => {
  const snapshot = { version: 3, invHash: 'h'.repeat(64), rowCounts: { inv_step: 9 } };
  const snapshots = { latestSnapshot: async () => snapshot as never };
  const http = (answer: (sql: string, url: URL) => Response) => {
    const sent: { sql: string; url: URL }[] = [];
    const reader = new ClickHouseGraphReader({
      baseUrl: 'http://ch.test',
      user: 'inv_reader',
      password: 'pw',
      fetch: (async (url: URL | string, init?: RequestInit) => {
        const one = { sql: String(init?.body), url: new URL(String(url)) };
        sent.push(one);
        return answer(one.sql, one.url);
      }) as typeof fetch,
    });
    return { reader, sent };
  };
  const input = { eventId: EVENT, accountIds: [T1, T1], fromMs: 0, toMs: NOW, snapshotVersions: [3] };

  test('묶음은 표 넷의 Arrow 바이트를 그대로 담고, 값은 문장이 아니라 매개변수로만 보낸다', async () => {
    const { reader, sent } = http((sql) => new Response(`ARROW:${/FROM inv\.(\w+) AS t/.exec(sql)![1]}`));
    const out = await new ClickHouseEvidenceInventory({ reader, snapshots }).read({ ...input, need: 'ARROW' });
    expect(out.files.map((f) => [f.name, Buffer.from(f.arrow).toString()])).toEqual(['inv_request', 'inv_step', 'inv_behavior', 'inv_link'].map((t) => [`records/${t}.arrow`, `ARROW:${t}`]));
    expect(out.snapshots).toEqual([{ version: 3, invHash: snapshot.invHash, tableRowCounts: { inv_step: 9 } }]);
    expect(sent).toHaveLength(4);
    for (const { sql, url } of sent) {
      expect(sql).toMatch(/FORMAT ArrowStream$/);
      expect(sql).not.toMatch(new RegExp(`${EVENT}|${T1}`));
      expect(url.searchParams.get('param_a0')).toBe(T1);
      expect(url.searchParams.get('param_a1')).toBeNull();
      expect(url.searchParams.get('wait_end_of_query')).toBe('1');
    }
  });

  test('제출용 행은 계정이 빈 행을 여정의 계정으로 잇고, 원문 계정 칸은 그대로 둔다', async () => {
    const { reader } = http((sql) => Response.json({ data: sql.includes('FROM inv.inv_request AS t') ? [{ account_id: '', journey_account_id: T1, row_at_ms: String(NOW), ip: '203.0.113.9' }] : [] }));
    const out = await new ClickHouseEvidenceInventory({ reader, snapshots }).read({ ...input, need: 'ROWS' });
    expect(out.files.flatMap((f) => f.rows)).toEqual([{ table: 'inv_request', accountId: T1, tsMs: NOW, values: { account_id: '', ip: '203.0.113.9' } }]);
  });

  test('행이 상한을 넘으면 자르지 않고 422, 원천이 죽거나 판이 바뀌면 503, 계정이 없으면 읽지 않는다', async () => {
    const many = http(() => Response.json({ data: [{ row_at_ms: 1 }, { row_at_ms: 2 }] }));
    await expect(new ClickHouseEvidenceInventory({ reader: many.reader, snapshots, rowLimit: 1 }).read({ ...input, need: 'ROWS' })).rejects.toMatchObject({ status: 422 });
    const down = http(() => new Response('Code: 60', { status: 500 }));
    const inventory = new ClickHouseEvidenceInventory({ reader: down.reader, snapshots });
    await expect(inventory.read(input)).rejects.toMatchObject({ status: 503 });
    await expect(inventory.read({ ...input, snapshotVersions: [2] })).rejects.toMatchObject({ status: 503 });
    const before = down.sent.length;
    expect((await inventory.read({ ...input, accountIds: [] })).files).toEqual([]);
    expect(down.sent.length).toBe(before);
  });
});
