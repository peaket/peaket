// 연구 내보내기 실버 원천 통합 시험(LCH-330, F-04-19, ADR-0526).
// 실제 ClickHouse에 브론즈 사건을 넣고 dbt 모델 SQL로 실버를 만든 뒤, 읽기 사용자 an_forensic_reader로 내보내기 한 번을 끝까지 돌린다.
// 받은 파일은 화면(apps/forensics)의 해독·검증 코드로 연다. Docker가 없으면 건너뛰지 않고 실패한다.
import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { ClickHouseResearchSilverSource, FileResearchSeatLayouts, MemoryResearchExportBuffer, MemoryResearchExportStore, ResearchExports } from '../src/modules/research-exports/index.js';
import { type ClickHouseContainer, startClickHouse } from './clickhouse.js';
import { buildSilver, createBronze } from './silver-models.js';

const EVENT = randomUUID();
const OTHER_EVENT = randomUUID();
const NO_LAYOUT_EVENT = randomUUID();
const OPEN = Date.now() - 24 * 3_600_000;
const HALF_HOUR = 1_800_000;
const READER_PASSWORD = 'fr-Pa55word';
const NO_SEAT = 0xffffffff;
/** 적재가 만드는 회차 가명과 같은 꼴(16진수 64자) */
const ref = (name: string): string => createHash('sha256').update(`${EVENT}:${name}`).digest('hex');

// 좌석 1,200석(구역 둘). 화면 검증이 1,000석 이상을 요구한다
const seatIds = Array.from({ length: 1_200 }, () => randomUUID());
const seat = (index: number): string => seatIds[index]!;
const section = (sectionId: string, from: number, to: number) => ({
  sectionId,
  tierId: 'R',
  seatIndexRange: { from, to },
  seats: seatIds.slice(from, to + 1).map((seatId, i) => ({ seatId, index: from + i })),
});

let ch: ClickHouseContainer;
let layoutDir: string;
let offset = 0;

async function bronze(table: string, record: string, atMs: number, payload: Record<string, unknown>, o: { eventId?: string; key?: string } = {}): Promise<void> {
  offset += 1;
  const at = new Date(atMs).toISOString().replace('T', ' ').slice(0, 23);
  const row = {
    event_id: o.eventId ?? EVENT,
    event_key: o.key ?? randomUUID(),
    record,
    occurred_at: at,
    key_version: 'local-v1',
    schema_id: 1,
    payload: JSON.stringify(payload),
    kafka_topic: 't',
    kafka_partition: 0,
    kafka_offset: offset,
    kafka_ts: at,
  };
  await ch.exec(`INSERT INTO bronze.${table} FORMAT JSONEachRow\n${JSON.stringify(row)}`);
}

const queue = (name: string, o: { enteredAt: number; admittedAt?: number; session?: string }) =>
  bronze('brz_queue_entry', 'QueueEntryRecord', OPEN + (o.admittedAt ?? o.enteredAt), {
    queueEntryId: ref(name),
    pid: ref(`pid-${name}`),
    enteredAt: OPEN + o.enteredAt,
    ...(o.admittedAt === undefined ? {} : { admittedAt: OPEN + o.admittedAt }),
    ...(o.session === undefined ? {} : { admissionJti: ref(o.session) }),
  });
const session = (name: string, startedAt: number) =>
  bronze('brz_purchase_session', 'PurchaseSessionStarted', OPEN + startedAt, { purchaseSessionId: ref(name), admissionJti: ref(name), startedAt: OPEN + startedAt });
const hold = (name: string, at: number, result: string, seats: number[] | null, retryNo: number, latencyMs: number, key?: string) =>
  bronze(
    'brz_hold_attempt',
    'HoldAttempt',
    // 기록 시각은 응답 뒤라 잡은 시각(heldAt)보다 늦다
    OPEN + at + 30,
    { purchaseSessionId: ref(name), mode: 'PICK', tierId: 'R', seatIds: seats?.map(seat) ?? null, result, ...(result === 'HELD' ? { heldAt: OPEN + at } : {}), retryNo, latencyMs },
    key === undefined ? {} : { key },
  );
const seatEvent = (at: number, index: number, type: string, name?: string, eventId?: string) =>
  bronze(
    'brz_seat_event',
    'SeatEvent',
    OPEN + at,
    { seatId: seat(index), tierId: 'R', sectionId: 'A', type, ...(name === undefined ? {} : { purchaseSessionId: ref(name), accountId: ref(`account-${name}`) }) },
    eventId === undefined ? {} : { eventId },
  );
const label = (entry: string, at: number, category: string) =>
  bronze('brz_trust_verdict', 'TrustVerdict', OPEN + at, { queueEntryId: ref(entry), category, source: 'SAMPLE_REVIEW', shadow: false });

beforeAll(async () => {
  layoutDir = mkdtempSync(join(tmpdir(), 'peaket-research-'));
  const layout = JSON.stringify({ layout: { layoutVersion: 1, sections: [section('A', 0, 599), section('B', 600, 1_199)] } });
  for (const e of [EVENT, OTHER_EVENT]) writeFileSync(join(layoutDir, `${e}.json`), layout);

  ch = await startClickHouse();
  await createBronze(ch, { PEAKET_ANALYTICS_AN_FORENSIC_READER_PASSWORD: READER_PASSWORD });

  await queue('q-lobby', { enteredAt: -60_000 }); // 판매 시작 전이라 시간창 밖
  await queue('q1', { enteredAt: 1_000, admittedAt: 2_000, session: 's1' });
  await queue('q2', { enteredAt: 1_500 });
  await session('s1', 2_000);
  await session('s2', 3_000); // 대기 기록이 없는 세션
  await hold('s1', 5_000, 'CONFLICT', [1], 0, 40);
  const heldKey = randomUUID();
  await hold('s1', 6_000, 'HELD', [0, 1], 1, 70_000, heldKey);
  await hold('s1', 6_000, 'HELD', [0, 1], 1, 70_000, heldKey); // 같은 사건을 두 번 받음
  await seatEvent(6_000, 0, 'HELD', 's1');
  await seatEvent(6_000, 1, 'HELD', 's1');
  await hold('s2', 8_000, 'HELD', [700], 0, 55);
  await seatEvent(8_000, 700, 'HELD', 's2');
  await hold('s2', 8_500, 'LIMIT', null, 1, 12);
  await seatEvent(9_000, 700, 'EXPIRED', 's2');
  // 0번 좌석: 판매 사건에 세션이 비어 있어도 잡은 세션으로 잇는다
  await seatEvent(20_000, 0, 'PENDING');
  await seatEvent(25_000, 0, 'SOLD');
  // 1번 좌석: 결제 실패. 뒤따르는 RELEASED는 홀드가 끝난 것이 아니라 실패 뒤 정리라 싣지 않는다
  await seatEvent(20_000, 1, 'PENDING', 's1');
  await seatEvent(26_000, 1, 'AVAILABLE');
  await seatEvent(26_100, 1, 'RELEASED', 's1');
  // 우선 구매 보류: 구매 세션이 없다
  await seatEvent(10_000, 900, 'HELD');
  await seatEvent(11_000, 900, 'PENDING');
  await hold('s1', HALF_HOUR, 'CONFLICT', [5], 2, 10); // 시간창 끝은 넣지 않는다
  await seatEvent(7_000, 3, 'HELD', 's1', OTHER_EVENT);
  await label('q1', 100_000, 'LABELED_BOT');
  await label('q2', 100_000, 'LABELED_BOT');
  await label('q2', 200_000, 'LABELED_HUMAN'); // 나중 판정이 이긴다
  await buildSilver(ch);
}, 240_000);

afterAll(() => {
  ch?.stop();
  if (layoutDir) rmSync(layoutDir, { recursive: true, force: true });
});

const codes: string[] = [];
const source = (o: { password?: string } = {}) =>
  new ClickHouseResearchSilverSource({
    baseUrl: ch.url,
    user: 'an_forensic_reader',
    password: o.password ?? READER_PASSWORD,
    schedule: { get: async () => ({ opensAtMs: OPEN, saleEndsAtMs: OPEN + 48 * 3_600_000 }) },
    layouts: new FileResearchSeatLayouts(layoutDir),
    onError: (code) => void codes.push(code),
  });

/** 화면이 연구 메뉴에서 파일을 여는 길과 같은 함수들 */
async function openInViewer(bytes: Uint8Array): Promise<{ file: any; accepted: any }> {
  const app = (rel: string) => import(/* @vite-ignore */ new URL(`../../../apps/forensics/src/${rel}`, import.meta.url).href) as Promise<any>;
  const [{ decodeArrowIpc }, { validateFile }, { replayEnvelopeOf }] = await Promise.all([app('entities/replay/model/arrow-ipc.ts'), app('entities/replay/model/events.ts'), app('entities/replay/model/replay-export.ts')]);
  const envelope = replayEnvelopeOf(bytes);
  const decoded = decodeArrowIpc(bytes, envelope);
  if (!decoded.ok) throw new Error(JSON.stringify(decoded.reject));
  const { meta, schema, columns } = decoded.file;
  const accepted = validateFile({ meta, schema, columns, envelope: { fileName: 'research.arrow', byteLength: envelope.byteLength, magicHead: envelope.head, magicTail: envelope.tail }, openedSource: 'RESEARCH' });
  return { file: decoded.file, accepted };
}

describe('LCH-330 연구 내보내기 실버 원천', () => {
  test('FX-T10 ⑫ [ASVS v5.0.0-8.2.3] 만들기부터 받기까지 한 번에 지나가고, 화면 검증을 통과한 파일에 단계별 사건이 정본 매핑대로 실린다', async () => {
    const actor = { accountId: randomUUID(), sessionId: randomUUID(), role: 'commander', designations: [] };
    const usage: any[] = [];
    const service = new ResearchExports({
      store: new MemoryResearchExportStore(),
      buffer: new MemoryResearchExportBuffer(),
      silver: source(),
      audit: { append: async () => undefined },
      log: { append: async (row) => void usage.push(row) },
      config: { allowlistVersion: 'v1', approvedReviewVersions: ['v1'], keyVersion: 'local-v1' },
      alerts: { raise: async () => undefined },
      identity: { designations: async () => ['PSEUDONYM_HANDLER'] },
      schedule: { get: async () => ({ opensAtMs: OPEN, saleEndsAtMs: OPEN + 48 * 3_600_000 }) },
      now: () => Date.now(),
    });
    const { exportId } = await service.request(actor, { eventId: EVENT, fromMs: 0, toMs: HALF_HOUR, reason: '다음 회차 판정 규칙 개선' });
    expect(await service.buildDue(Date.now())).toBe(1);
    const { record, bytes } = await service.receive(actor, exportId, { mode: 'cors', site: 'same-origin' });

    const { file, accepted } = await openInViewer(bytes);
    expect(accepted).toMatchObject({ ok: true, dropped: 0 });
    expect(file.meta).toMatchObject({ source: 'RESEARCH', eventId: EVENT, seatCount: 1_200, sectionCount: 2, saleStart: new Date(OPEN).toISOString(), windowFromMs: 0, windowToMs: HALF_HOUR });

    const c = file.columns;
    const rows = Array.from(c.t_ms as Int32Array, (t, i) => [t, c.kind[i], c.seat[i], c.section[i], c.result[i], c.retry[i], c.latency_ms[i], c.first_hold_ms[i], c.bot_tier[i]]);
    // [시각, 단계, 좌석, 구역, 결과, 재시도, 지연, 첫 홀드까지, 봇 등급]. 단계 번호는 정본 §4.1
    const s1 = [
      [1_000, 7, NO_SEAT, 0, 0, 0, 0, 0, 1],
      [2_000, 1, NO_SEAT, 0, 0, 0, 0, 3_030, 1],
      [5_030, 2, 1, 0, 2, 0, 40, 3_030, 1],
      [6_000, 2, 0, 0, 1, 1, 65_535, 3_030, 1],
      [6_000, 2, 1, 0, 1, 1, 65_535, 3_030, 1],
      [20_000, 4, 0, 0, 0, 0, 0, 0, 1],
      [20_000, 4, 1, 0, 0, 0, 0, 0, 1],
      [25_000, 5, 0, 0, 5, 0, 0, 0, 1],
      [26_000, 6, 1, 0, 6, 0, 0, 0, 1],
    ];
    const s2 = [
      [3_000, 1, NO_SEAT, 0, 0, 0, 0, 5_000, 0],
      [8_000, 2, 700, 1, 1, 0, 55, 5_000, 0],
      [8_530, 2, NO_SEAT, 0, 3, 1, 12, 5_000, 0],
      [9_000, 3, 700, 1, 0, 0, 0, 0, 0],
    ];
    const q2 = [[1_500, 7, NO_SEAT, 0, 0, 0, 0, 0, 0]];
    const byRow = (a: number[], b: number[]) => a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!;
    expect([...rows].sort(byRow)).toEqual([...s1, ...s2, ...q2].sort(byRow));
    expect(record.rowCount).toBe(14);

    // 세션 번호는 세 사람 몫으로 갈리고, 한 세션의 행은 같은 번호다
    const numbersOf = (own: number[][]) => new Set(own.map((r) => c.session[rows.findIndex((x) => x.join() === r.join())]));
    const numbers = [s1, s2, q2].map(numbersOf);
    for (const n of numbers) expect(n.size).toBe(1);
    expect(new Set(numbers.flatMap((n) => [...n])).size).toBe(3);

    expect(usage.map((u) => u.usage.outcome)).toEqual(['REQUESTED', 'READY', 'RECEIVED']);
  });

  test('FX-T10 ⑬ [ASVS v5.0.0-14.2.4] 파일 바이트에 회차 가명·계정 가명·좌석 ID가 없다', async () => {
    const { bytes } = await source().build({ eventId: EVENT, fromMs: 0, toMs: HALF_HOUR });
    const text = Buffer.from(bytes).toString('latin1');
    const names = ['q1', 'q2', 's1', 's2', 'pid-q1', 'pid-q2', 'account-s1', 'account-s2'];
    // 원천에는 실제로 있는 값이다(시험이 없는 값을 찾고 통과하지 않게)
    expect(Number(await ch.exec(`SELECT count() FROM silver.slv_seat_change WHERE account_ref = '${ref('account-s1')}'`))).toBeGreaterThan(0);
    for (const n of names) expect(text.includes(ref(n)), n).toBe(false);
    expect(seatIds.some((id) => text.includes(id))).toBe(false);
  });

  test('FX-T17 ③ [ASVS v5.0.0-13.2.2] 읽기 사용자는 주문 표·브론즈·행동 신호를 읽지 못하고, 조회에는 회차가 기록된다', async () => {
    const asReader = async (sql: string) =>
      (await fetch(`${ch.url}/`, { method: 'POST', headers: { 'x-clickhouse-user': 'an_forensic_reader', 'x-clickhouse-key': READER_PASSWORD }, body: sql })).text();
    expect((await asReader('SELECT count() > 0 FROM silver.slv_seat_change')).trim()).toBe('1');
    for (const table of ['silver.slv_order', 'bronze.brz_order_event']) expect(await asReader(`SELECT count() FROM ${table}`), table).toMatch(/Code: 497/);
    // 읽기 전용 프로필이라 질의가 설정을 바꾸지 못한다. 압축 없음은 프로필 값과 같아서 통과한다(ADR-0526 결정 7)
    expect(await asReader("SELECT 1 SETTINGS output_format_arrow_compression_method = 'lz4_frame'")).toMatch(/Code: 164/);
    await source().build({ eventId: EVENT, fromMs: 0, toMs: HALF_HOUR });
    await ch.exec('SYSTEM FLUSH LOGS');
    const logged = await ch.exec(`SELECT count() FROM system.query_log WHERE type = 'QueryFinish' AND user = 'an_forensic_reader' AND log_comment = 'event_id=${EVENT}'`);
    expect(Number(logged)).toBeGreaterThan(0);
  });

  test('FX-T10 ⑭ [ASVS v5.0.0-16.5.1] 사건이 없는 시간창은 0행 파일이고, 비밀번호·좌석맵 판이 틀리면 코드만 남기고 실패한다', async () => {
    const empty = await source().build({ eventId: EVENT, fromMs: 1_000_000, toMs: 1_000_001 });
    expect(empty.rowCount).toBe(0);
    expect((await openInViewer(empty.bytes)).accepted).toMatchObject({ ok: true, rowCount: 0 });

    codes.length = 0;
    const window = { fromMs: 0, toMs: HALF_HOUR };
    await expect(source({ password: 'wrong-secret' }).build({ eventId: EVENT, ...window })).rejects.toThrow(/^research-silver-clickhouse-516$/);
    await expect(source().build({ eventId: NO_LAYOUT_EVENT, ...window })).rejects.toThrow(/^research-layout-unavailable$/);
    // 다른 판의 좌석맵: 사건의 좌석이 판에 없다
    writeFileSync(join(layoutDir, `${OTHER_EVENT}.json`), JSON.stringify({ layout: { layoutVersion: 1, sections: [{ ...section('A', 0, 0) }] } }));
    await ch.exec(`INSERT INTO silver.slv_seat_change SELECT * REPLACE (generateUUIDv4() AS event_key, 'PENDING' AS type) FROM silver.slv_seat_change WHERE event_id = '${OTHER_EVENT}'`);
    await expect(source().build({ eventId: OTHER_EVENT, ...window })).rejects.toThrow(/^research-layout-mismatch$/);
    expect(codes).toEqual(['research-silver-clickhouse-516', 'research-layout-unavailable', 'research-layout-mismatch']);
  });
});
