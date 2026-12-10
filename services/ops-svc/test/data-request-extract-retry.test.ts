// 실패한 뽑기를 같은 승인으로 다시 뽑는 정비 작업 단위 시험(C-T78 ②③, docs/features/control-tower.md §9 '자료 요청의 상태' P7·§14,
// 계획 docs/review/plans/F-03-8-ops-retry.md §3.1·§3.2·§5, 감독 결정 R-1(판 번호 선점·선점 창)·R-2(5분·2분·20건)·R-3(결과 신호), 앞쪽 ★O-10).
//
// 약속(.claude/skills/peaket-test-antipatterns):
// - 가짜는 원천 포트·재인증·시계·파일 저장소 스위치뿐이다(test/data-request-retry-support.ts). DataRequests·AuthorityExtraction·메모리 저장소·감사 체인은 진짜다.
// - 파드 둘이 겹치는 순간은 원천 호출을 문(Gate)으로 붙잡아 만든다. '원천에 들어왔다'를 기다린 뒤 다른 파드를 끝까지 돌린다(고정 대기 없음, 결정적).
// - 기대 값은 계획에서 적는다(선점 창 2분, 한 바퀴 기본 20건, 주기 5분). 코드 상수를 기대 값으로 쓰지 않는다.
import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import { createPlatformLogger } from '@peaket/platform';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { DataRequestExtractRetryJob } from '../src/jobs/data-request-extract-retry.js';
import { DATA_REQUEST_EXTRACT_CLAIM_MS, MemoryComplianceRecords, type AuthorityExtractor, type DataRequestListQuery, type DataRequestListResult } from '../src/modules/compliance/index.js';
import {
  approve,
  approvedRequest,
  auditCounts,
  CLAIM_WINDOW_MS,
  FakeAccountSource,
  Gate,
  HOUR,
  MINUTE,
  objectsOf,
  outOfScopeRow,
  pod,
  receive,
  requestExtraction,
  SECOND,
  stage,
  statusOf,
  submissionDocs,
  T1,
  T1_PHONE,
  T2,
  actor,
} from './data-request-retry-support.js';
import { createHash } from 'node:crypto';

const sha256Hex = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const sorted = (xs: readonly string[]) => [...xs].sort();

describe('C-T78 ② 같은 승인으로 다시 뽑기', () => {
  test('C-T78 ② ⓐ 원천이 죽은 채 승인하면 APPROVED·파일 0이고, 원천을 살려 선점 창(2분)을 넘긴 뒤 다시 뽑기를 돌리면 EXTRACTED·파일 하나·SHA-256 같음·제출 파일 문서 하나이며 신호는 source-error 하나·ok 하나다', async () => {
    expect(DATA_REQUEST_EXTRACT_CLAIM_MS).toBe(120_000);
    const s = stage();
    const a = pod(s);
    a.source.down = true;
    const id = await approvedRequest(a, s, { dueInMs: 72 * HOUR });
    expect(await statusOf(s, id)).toBe('APPROVED');
    expect(objectsOf(s, id)).toEqual([]);
    expect(await submissionDocs(s, id)).toEqual([]);
    expect(a.signals).toEqual(['source-error']);

    a.source.down = false;
    s.clock.advance(CLAIM_WINDOW_MS + SECOND);
    expect(await a.dataRequests.retryExtractions()).toEqual({ picked: 1, extracted: 1, failed: 0 });

    const record = (await s.records.findDataRequest(id))!;
    expect(record.status).toBe('EXTRACTED');
    const keys = objectsOf(s, id);
    expect(keys).toHaveLength(1);
    const stored = s.blobs.objects.get(keys[0]!)!;
    const docs = await submissionDocs(s, id);
    expect(docs).toHaveLength(1);
    expect(docs[0]!.objectKey).toBe(keys[0]);
    expect(docs[0]!.sha256).toBe(sha256Hex(stored));
    expect(Buffer.from(record.submissionSha256!).toString('hex')).toBe(sha256Hex(stored));
    // 같은 승인으로 뽑았다: 승인 결정은 하나, 감사 EXTRACTED 하나, 선점은 감사 사건을 남기지 않는다(R3)
    expect((await s.records.decisionsOf(id)).map((d) => d.decision)).toEqual(['APPROVED']);
    expect(auditCounts(s, id)).toEqual({ DATA_REQUEST_CREATED: 1, DATA_REQUEST_EXTRACTION_REQUESTED: 1, DATA_REQUEST_APPROVED: 1, DATA_REQUEST_EXTRACTED: 1 });
    expect(sorted(a.signals)).toEqual(['ok', 'source-error']);
  });

  test('C-T78 ② ⓑ 선점 창 안의 건은 집지 않는다 — 승인 안 바로 뽑기가 원천을 기다리는 동안 다시 뽑기는 그 건을 건너뛰고, 승인 뒤 1분 59초에도 건너뛰며, 2분 1초에는 집는다', async () => {
    const s = stage();
    const a = pod(s);

    // 승인 안 바로 뽑기가 원천 앞에 붙잡혀 있는 동안(같은 시각) 다시 뽑기. 셈(추출 요청)은 붙잡지 않는다
    const id = await receive(a, s, { dueInMs: 72 * HOUR });
    await requestExtraction(a, id);
    const approving = new Gate();
    a.source.hold(approving);
    const approval = approve(a, id);
    await a.source.entered;
    const callsWhileApproving = a.source.calls;
    expect(await a.dataRequests.retryExtractions()).toEqual({ picked: 0, extracted: 0, failed: 0 });
    expect(a.source.calls).toBe(callsWhileApproving);
    approving.open();
    await approval;
    expect(await statusOf(s, id)).toBe('EXTRACTED');
    expect(auditCounts(s, id).DATA_REQUEST_EXTRACTED).toBe(1);
    expect(objectsOf(s, id)).toHaveLength(1);

    // 원천이 죽은 채 승인된 건: 1분 59초에는 건너뛰고 2분 1초에는 집는다
    const b = pod(s);
    b.source.down = true;
    const late = await approvedRequest(b, s, { dueInMs: 72 * HOUR });
    expect(await statusOf(s, late)).toBe('APPROVED');
    b.source.down = false;
    const before = b.source.calls;
    s.clock.advance(CLAIM_WINDOW_MS - SECOND);
    expect(await b.dataRequests.retryExtractions()).toEqual({ picked: 0, extracted: 0, failed: 0 });
    expect(b.source.calls).toBe(before);
    expect(await statusOf(s, late)).toBe('APPROVED');
    s.clock.advance(2 * SECOND);
    expect(await b.dataRequests.retryExtractions()).toEqual({ picked: 1, extracted: 1, failed: 0 });
    expect(await statusOf(s, late)).toBe('EXTRACTED');
  });

  test('C-T78 ② ⓒ RECEIVED·PENDING_APPROVAL·REFUSED·EXTRACTED·SUBMITTED 건은 집지 않고(원천 호출 0) 기한이 지난 APPROVED 건은 집으며, limit보다 많으면 기한 이른 차례로 limit건만 집는다', async () => {
    const s = stage();
    const a = pod(s);

    const received = await receive(a, s, { dueInMs: 72 * HOUR });
    const pending = await receive(a, s, { dueInMs: 72 * HOUR });
    await requestExtraction(a, pending);
    const refused = await receive(a, s, { dueInMs: 72 * HOUR });
    await requestExtraction(a, refused);
    await a.dataRequests.reject(refused, { outcome: 'DECLINE', reason: '요건 미비' }, actor('commander'));
    const extracted = await approvedRequest(a, s, { dueInMs: 72 * HOUR });
    const submitted = await approvedRequest(a, s, { dueInMs: 72 * HOUR });
    const submittedDoc = (await submissionDocs(s, submitted))[0]!;
    await a.dataRequests.submit(submitted, { submittedAt: new Date(s.clock.now()).toISOString(), recipient: '서울경찰청', channel: '암호화 파일', fileSha256: submittedDoc.sha256 }, actor('operator'));
    // 기한 1시간 뒤인 APPROVED 건(원천이 죽어 못 뽑음) → 2시간을 넘겨 기한이 지난다
    a.source.down = true;
    const overdue = await approvedRequest(a, s, { dueInMs: HOUR });
    a.source.down = false;
    s.clock.advance(2 * HOUR);

    const expected = { received: 'RECEIVED', pending: 'PENDING_APPROVAL', refused: 'REFUSED', extracted: 'EXTRACTED', submitted: 'SUBMITTED', overdue: 'APPROVED' };
    const statuses = async () => ({
      received: await statusOf(s, received),
      pending: await statusOf(s, pending),
      refused: await statusOf(s, refused),
      extracted: await statusOf(s, extracted),
      submitted: await statusOf(s, submitted),
      overdue: await statusOf(s, overdue),
    });
    expect(await statuses()).toEqual(expected);

    const seen = a.source.resolvedFor.length;
    expect(await a.dataRequests.retryExtractions()).toEqual({ picked: 1, extracted: 1, failed: 0 });
    // 원천에 간 것은 기한 지난 APPROVED 건 하나뿐이다
    expect(a.source.resolvedFor.slice(seen)).toEqual([overdue]);
    expect(await statuses()).toEqual({ ...expected, overdue: 'EXTRACTED' });
    // 이미 뽑은 건은 파일·감사가 그대로 하나다(R4)
    expect(objectsOf(s, extracted)).toHaveLength(1);
    expect(auditCounts(s, extracted).DATA_REQUEST_EXTRACTED).toBe(1);
    expect(objectsOf(s, submitted)).toHaveLength(1);

    // limit: 기한 3시간·1시간·2시간 뒤인 APPROVED 셋 → limit 2면 1시간·2시간 건만
    const t = stage();
    const b = pod(t);
    b.source.down = true;
    const due3 = await approvedRequest(b, t, { dueInMs: 3 * HOUR });
    const due1 = await approvedRequest(b, t, { dueInMs: HOUR });
    const due2 = await approvedRequest(b, t, { dueInMs: 2 * HOUR });
    b.source.down = false;
    t.clock.advance(CLAIM_WINDOW_MS + SECOND);
    expect(await b.dataRequests.retryExtractions({ limit: 2 })).toEqual({ picked: 2, extracted: 2, failed: 0 });
    expect({ due1: await statusOf(t, due1), due2: await statusOf(t, due2), due3: await statusOf(t, due3) }).toEqual({ due1: 'EXTRACTED', due2: 'EXTRACTED', due3: 'APPROVED' });
  });

  test('C-T78 ② ⓒ limit을 주지 않으면 한 바퀴에 20건까지 기한 이른 차례로 집는다', async () => {
    const s = stage();
    const a = pod(s);
    a.source.down = true;
    const ids: string[] = [];
    // 기한이 늦은 차례로 만들어 저장 차례와 기한 차례를 다르게 둔다
    for (let i = 21; i >= 1; i--) ids.push(await approvedRequest(a, s, { dueInMs: i * HOUR }));
    a.source.down = false;
    s.clock.advance(CLAIM_WINDOW_MS + SECOND);
    expect(await a.dataRequests.retryExtractions()).toEqual({ picked: 20, extracted: 20, failed: 0 });
    // 기한이 가장 늦은 건(처음 만든 것)만 남는다
    expect(await statusOf(s, ids[0]!)).toBe('APPROVED');
    for (const id of ids.slice(1)) expect({ id, status: await statusOf(s, id) }).toEqual({ id, status: 'EXTRACTED' });
  });

  test('C-T78 ② ⓓ 한 건의 실패가 다음 건을 막지 않는다 — 앞 건은 APPROVED에 남고 뒤 건은 EXTRACTED이며 신호는 source-error·ok다', async () => {
    const s = stage();
    const a = pod(s);
    a.source.down = true;
    const first = await approvedRequest(a, s, { dueInMs: HOUR });
    const second = await approvedRequest(a, s, { dueInMs: 2 * HOUR });
    a.source.down = false;
    a.source.failFor.add(first);
    a.signals.length = 0;
    s.clock.advance(CLAIM_WINDOW_MS + SECOND);
    expect(await a.dataRequests.retryExtractions()).toEqual({ picked: 2, extracted: 1, failed: 1 });
    expect({ first: await statusOf(s, first), second: await statusOf(s, second) }).toEqual({ first: 'APPROVED', second: 'EXTRACTED' });
    expect(objectsOf(s, first)).toEqual([]);
    expect(sorted(a.signals)).toEqual(['ok', 'source-error']);

    // ★O-10: 늘 실패하는 건도 다음 바퀴(선점 창 뒤)에 다시 집는다. 상태 전이는 없다
    s.clock.advance(CLAIM_WINDOW_MS + SECOND);
    expect(await a.dataRequests.retryExtractions()).toEqual({ picked: 1, extracted: 0, failed: 1 });
    expect(await statusOf(s, first)).toBe('APPROVED');
  });
});

describe('C-T78 ③ 파드 둘이 같은 건을 두 번 뽑지 않는다', () => {
  test('C-T78 ③ ⓐ 파드 A가 선점한 뒤 원천 앞에 붙잡혀 있는 동안 파드 B가 다시 뽑기를 끝까지 돌면 B는 그 건을 건너뛰고(원천 호출 0), 문을 열면 A가 EXTRACTED이며 전이·감사·파일이 각각 하나다', async () => {
    const s = stage();
    const a = pod(s);
    const b = pod(s);
    a.source.down = true;
    const id = await approvedRequest(a, s, { dueInMs: 72 * HOUR });
    a.source.down = false;
    s.clock.advance(CLAIM_WINDOW_MS + SECOND);

    const gate = new Gate();
    a.source.hold(gate);
    const runA = a.dataRequests.retryExtractions();
    await a.source.entered;
    // 선점은 상태를 바꾸지 않고 감사 사건도 남기지 않는다(R3)
    expect(await statusOf(s, id)).toBe('APPROVED');
    expect(auditCounts(s, id)).toEqual({ DATA_REQUEST_CREATED: 1, DATA_REQUEST_EXTRACTION_REQUESTED: 1, DATA_REQUEST_APPROVED: 1 });

    expect(await b.dataRequests.retryExtractions()).toEqual({ picked: 0, extracted: 0, failed: 0 });
    expect(b.source.calls).toBe(0);
    expect(b.signals).toEqual([]);

    gate.open();
    expect(await runA).toEqual({ picked: 1, extracted: 1, failed: 0 });
    expect(await statusOf(s, id)).toBe('EXTRACTED');
    expect(auditCounts(s, id)).toEqual({ DATA_REQUEST_CREATED: 1, DATA_REQUEST_EXTRACTION_REQUESTED: 1, DATA_REQUEST_APPROVED: 1, DATA_REQUEST_EXTRACTED: 1 });
    expect(objectsOf(s, id)).toHaveLength(1);
    expect(await submissionDocs(s, id)).toHaveLength(1);
    expect(sorted(a.signals)).toEqual(['ok', 'source-error']);
  });

  test('C-T78 ③ ⓑ 선점한 파드가 뽑기 전에 죽으면(원천 앞에서 멈춤) 선점 창 안에는 B가 건너뛰고, 창이 지나면 B가 집어 EXTRACTED이며, 늦게 깨어난 A는 파일·감사를 더하지 않는다', async () => {
    const s = stage();
    const a = pod(s);
    const b = pod(s);
    a.source.down = true;
    const id = await approvedRequest(a, s, { dueInMs: 72 * HOUR });
    a.source.down = false;
    s.clock.advance(CLAIM_WINDOW_MS + SECOND);

    const dead = new Gate();
    a.source.hold(dead);
    const runA = a.dataRequests.retryExtractions();
    await a.source.entered;

    expect(await b.dataRequests.retryExtractions()).toEqual({ picked: 0, extracted: 0, failed: 0 });
    s.clock.advance(CLAIM_WINDOW_MS - SECOND);
    expect(await b.dataRequests.retryExtractions()).toEqual({ picked: 0, extracted: 0, failed: 0 });
    expect(b.source.calls).toBe(0);
    s.clock.advance(2 * SECOND);
    expect(await b.dataRequests.retryExtractions()).toEqual({ picked: 1, extracted: 1, failed: 0 });
    expect(await statusOf(s, id)).toBe('EXTRACTED');
    expect(b.signals).toEqual(['ok']);

    // A가 깨어나 원천 오류로 끝난다(뽑기 예산 60초 < 선점 창 2분이라 실제로는 B보다 먼저 끝난다)
    dead.fail(new Error('CANARY-POD-A-TIMEOUT'));
    expect(await runA).toEqual({ picked: 1, extracted: 0, failed: 1 });
    expect(await statusOf(s, id)).toBe('EXTRACTED');
    expect(auditCounts(s, id).DATA_REQUEST_EXTRACTED).toBe(1);
    expect(objectsOf(s, id)).toHaveLength(1);
    expect(await submissionDocs(s, id)).toHaveLength(1);
  });

  test('C-T78 ③ ⓑ 결과 신호는 까닭대로다 — 범위 밖 out-of-scope, 상한 초과 over-limit, 원천 하나 빠짐(부분 실패)·추출기 배선 없음 source-error, 파일 저장소 실패와 문서 기록 판 비교 실패 storage-error이고 그때마다 APPROVED에 남는다', async () => {
    const s = stage();

    // 범위 밖 행
    const nasty = pod(s);
    nasty.source.extra = [outOfScopeRow()];
    const oos = await approvedRequest(nasty, s, { dueInMs: 72 * HOUR });
    expect({ status: await statusOf(s, oos), signals: nasty.signals }).toEqual({ status: 'APPROVED', signals: ['out-of-scope'] });

    // 상한 초과: 행 상한 1, 대상자 둘
    const limited = pod(s, { rowLimit: 1 });
    const over = await approvedRequest(limited, s, {
      dueInMs: 72 * HOUR,
      subjects: [
        { kind: 'ACCOUNT_ID', value: T1 },
        { kind: 'ACCOUNT_ID', value: T2 },
      ],
    });
    expect({ status: await statusOf(s, over), signals: limited.signals }).toEqual({ status: 'APPROVED', signals: ['over-limit'] });

    // 부분 실패: 통신이용자정보는 뽑히지만 관련 게시물 원천이 배선되지 않았다
    const partial = pod(s);
    const part = await approvedRequest(partial, s, { dueInMs: 72 * HOUR, items: ['SUBSCRIBER_INFO', 'POSTS'] });
    expect({ status: await statusOf(s, part), signals: partial.signals }).toEqual({ status: 'APPROVED', signals: ['source-error'] });

    // 추출기 배선 없음(undefined)
    const unwiredExtractor: AuthorityExtractor = { extract: async () => undefined };
    const unwired = pod(s, { extractor: unwiredExtractor });
    const none = await approvedRequest(unwired, s, { dueInMs: 72 * HOUR });
    expect({ status: await statusOf(s, none), signals: unwired.signals }).toEqual({ status: 'APPROVED', signals: ['source-error'] });

    // 파일 저장소 실패
    const blobsDown = pod(s);
    s.blobs.down = true;
    const noBlob = await approvedRequest(blobsDown, s, { dueInMs: 72 * HOUR });
    s.blobs.down = false;
    expect({ status: await statusOf(s, noBlob), signals: blobsDown.signals, objects: objectsOf(s, noBlob) }).toEqual({ status: 'APPROVED', signals: ['storage-error'], objects: [] });

    // 문서 기록 판 비교 실패: 원천이 답하기 전에 다른 쓰기가 판을 올린다
    const racer = pod(s);
    const gate = new Gate();
    const raced = await receive(racer, s, { dueInMs: 72 * HOUR });
    await requestExtraction(racer, raced);
    racer.source.hold(gate);
    const approval = approve(racer, raced);
    await racer.source.entered;
    const current = (await s.records.findDataRequest(raced))!;
    expect(current.status).toBe('APPROVED');
    expect(await s.records.saveDataRequest({ ...current, version: current.version + 1, updatedAtMs: s.clock.now() }, current.version)).toBe(true);
    gate.open();
    await approval;
    expect({ status: await statusOf(s, raced), signals: racer.signals, extracted: auditCounts(s, raced).DATA_REQUEST_EXTRACTED ?? 0 }).toEqual({ status: 'APPROVED', signals: ['storage-error'], extracted: 0 });

    // 양성 짝: 같은 무대에서 정직한 원천·살아 있는 저장소면 ok 하나
    const honest = pod(s);
    const good = await approvedRequest(honest, s, { dueInMs: 72 * HOUR });
    expect({ status: await statusOf(s, good), signals: honest.signals }).toEqual({ status: 'EXTRACTED', signals: ['ok'] });
  });
});

/** 줄 단위 JSON 로그를 모으는 목적지 */
function capturedLogger(s: ReturnType<typeof stage>) {
  const lines: Record<string, unknown>[] = [];
  const raw: string[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _enc, cb) {
      for (const line of chunk.toString('utf8').split('\n').filter(Boolean)) {
        raw.push(line);
        lines.push(JSON.parse(line) as Record<string, unknown>);
      }
      cb();
    },
  });
  const logger = createPlatformLogger({ service: 'ops-svc', env: 'ci', version: 'test', clock: s.clock, level: 'info', destination });
  return { logger, lines, raw };
}

/** 목록 읽기를 실패시킬 수 있는 메모리 저장소(저장소 포트 경계의 고장 흉내) */
class FlakyRecords extends MemoryComplianceRecords {
  failList = false;
  override async listDataRequests(q: DataRequestListQuery): Promise<DataRequestListResult> {
    if (this.failList) throw new Error('CANARY-DB-DOWN 010-1111-0000');
    return super.listDataRequests(q);
  }
}

describe('C-T78 ② ⓖ 정비 작업 DataRequestExtractRetryJob', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test('C-T78 ② ⓖ 기본 주기 5분마다 다시 뽑기를 돌고, stop 뒤에는 돌지 않는다', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    const s = stage();
    const a = pod(s);
    const { logger } = capturedLogger(s);
    a.source.down = true;
    const id = await approvedRequest(a, s, { dueInMs: 72 * HOUR });
    a.source.down = false;
    s.clock.advance(CLAIM_WINDOW_MS + SECOND);

    const job = new DataRequestExtractRetryJob(a.dataRequests, logger);
    job.start();
    try {
      const calls = a.source.calls;
      await vi.advanceTimersByTimeAsync(5 * MINUTE - 1);
      expect(a.source.calls).toBe(calls);
      expect(await statusOf(s, id)).toBe('APPROVED');
      await vi.advanceTimersByTimeAsync(1);
      await vi.waitFor(async () => expect(await statusOf(s, id)).toBe('EXTRACTED'));
    } finally {
      job.stop();
    }

    // 멈춘 뒤: 원천이 죽은 채 승인된 새 건은 시간이 흘러도 다시 뽑히지 않는다
    a.source.down = true;
    const later = await approvedRequest(a, s, { dueInMs: 72 * HOUR });
    a.source.down = false;
    s.clock.advance(CLAIM_WINDOW_MS + SECOND);
    const calls = a.source.calls;
    await vi.advanceTimersByTimeAsync(15 * MINUTE);
    expect(a.source.calls).toBe(calls);
    expect(await statusOf(s, later)).toBe('APPROVED');
  });

  test('C-T78 ② ⓖ 한 바퀴가 실패하면 runOnce는 던지지 않고 경고 한 줄(event 있음)만 남기며 그 줄에 오류 글·대상자 값이 없다', async () => {
    const records = new FlakyRecords();
    const s = stage({ records });
    const a = pod(s);
    const { logger, lines, raw } = capturedLogger(s);
    const job = new DataRequestExtractRetryJob(a.dataRequests, logger);

    records.failList = true;
    await expect(job.runOnce()).resolves.toBeUndefined();
    const warns = lines.filter((l) => l.level === 'warn');
    expect(warns).toHaveLength(1);
    expect(typeof warns[0]!.event).toBe('string');
    for (const secret of ['CANARY-DB-DOWN', T1_PHONE]) expect({ secret, found: raw.join('\n').includes(secret) }).toEqual({ secret, found: false });

    // 양성 짝: 저장소가 살아나면 같은 작업이 경고 없이 돈다
    records.failList = false;
    await job.runOnce();
    expect(lines.filter((l) => l.level === 'warn')).toHaveLength(1);
  });
});

const MAIN = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')
  .split('\n')
  .filter((l) => !l.trimStart().startsWith('//'))
  .join('\n');

/** open 위치의 여는 중괄호와 짝인 닫는 중괄호까지 */
function braceBlock(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(open, i + 1);
    }
  }
  throw new Error('닫는 중괄호가 없다');
}

describe('C-T78 ② ⓗ 시작 파일 경계(R11)', () => {
  test('C-T78 ② ⓗ main.ts가 DataRequestExtractRetryJob을 만들어 start하고 SIGTERM 처리기에서 stop한다', () => {
    const made = /const\s+(\w+)\s*=[^;]*?new\s+DataRequestExtractRetryJob\(/.exec(MAIN);
    expect(made).not.toBeNull();
    const name = made![1]!;
    expect(MAIN).toMatch(new RegExp(`\\b${name}\\??\\.start\\(\\)`));
    const sigterm = MAIN.indexOf("process.once('SIGTERM'");
    expect(sigterm).toBeGreaterThan(0);
    expect(braceBlock(MAIN, MAIN.indexOf('{', sigterm))).toMatch(new RegExp(`\\b${name}\\??\\.stop\\(\\)`));
  });
});
