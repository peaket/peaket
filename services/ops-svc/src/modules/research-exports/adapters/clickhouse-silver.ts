// 연구 갈래 실버 원천(ADR-0526, docs/features/forensic-replay.md §4.1·§6.3).
// - 읽기 사용자 an_forensic_reader로 고정 문장 하나를 보내고, ArrowStream 답을 배치마다 읽어 파일 형식으로 바꾼다.
// - wait_end_of_query=1이라 질의가 도중에 실패하면 200이 아니라 오류 상태로 온다(잘린 파일을 성공으로 보지 않는다).
// - 회차 ID를 log_comment에 싣는다. 실버 조회 기록(audit.silver_read)이 그 값으로 회차를 찾는다(data/clickhouse/analytics/README.md).
// - 오류에는 코드만 싣고 주소·비밀번호·답 원문은 싣지 않는다.
import { Readable } from 'node:stream';
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import { RecordBatchReader } from 'apache-arrow';
import { RESEARCH_MAX_EVENTS, researchOutputColumns, researchQuery, type ResearchColumn } from '../domain/research-export.js';
import type { ResearchSchedule, ResearchSilverSource } from '../domain/ports.js';
import { encodeResearchFile } from './arrow-file.js';
import type { ResearchSeatLayouts } from './seat-layout-file.js';

export const RESEARCH_CLICKHOUSE_READER = 'an_forensic_reader';
/** 프로필 an_forensic_profile의 질의 상한 60초에 답을 받는 시간을 더한 값 [가정] */
export const RESEARCH_CLICKHOUSE_TIMEOUT_MS = 90_000;
const NO_SEAT = 0xffffffff;

export interface ClickHouseResearchSilverOptions {
  readonly baseUrl: string;
  readonly user: string;
  readonly password: string;
  readonly schedule: ResearchSchedule;
  readonly layouts: ResearchSeatLayouts;
  readonly timeoutCapMs?: number;
  /** 실패 까닭의 코드만 받는다(내보내기 기록에는 SILVER_ERROR만 남는다) */
  readonly onError?: (code: string) => void;
}

const NUMERIC = ['t_ms', 'kind', 'session', 'result', 'retry', 'latency_ms', 'first_hold_ms', 'bot_tier'] as const;
type Numeric = (typeof NUMERIC)[number];

class Failure extends Error {}

export class ClickHouseResearchSilverSource implements ResearchSilverSource {
  readonly #client: ExternalHttpClient;

  constructor(private readonly o: ClickHouseResearchSilverOptions) {
    this.#client = createExternalHttpClient({ provider: 'clickhouse', baseUrl: o.baseUrl, timeoutCapMs: o.timeoutCapMs ?? RESEARCH_CLICKHOUSE_TIMEOUT_MS });
  }

  async build(i: { eventId: string; fromMs: number; toMs: number }): Promise<{ bytes: Uint8Array; rowCount: number; columns: readonly ResearchColumn[] }> {
    try {
      return await this.#build(i);
    } catch (e) {
      const code = e instanceof Failure || (e instanceof Error && e.message.startsWith('research-')) ? e.message : `research-silver-${e instanceof Error ? e.name : 'unknown'}`;
      this.o.onError?.(code);
      throw new Failure(code);
    }
  }

  async #build(i: { eventId: string; fromMs: number; toMs: number }): Promise<{ bytes: Uint8Array; rowCount: number; columns: readonly ResearchColumn[] }> {
    const schedule = await this.o.schedule.get(i.eventId);
    if (!schedule) throw new Failure('research-schedule-missing');
    const layout = await this.o.layouts.load(i.eventId);
    const { sql, params } = researchQuery({ ...i, saleStartMs: schedule.opensAtMs });

    const res = await this.#client.request({
      method: 'POST',
      path: '/',
      query: {
        ...Object.fromEntries(Object.entries(params).map(([k, v]) => [`param_${k}`, v])),
        log_comment: `event_id=${i.eventId}`,
        wait_end_of_query: 1,
      },
      headers: { 'x-clickhouse-user': this.o.user, 'x-clickhouse-key': this.o.password, 'content-type': 'text/plain; charset=utf-8' },
      body: sql,
    });
    if (!res.ok || !res.body) {
      const code = /\bCode:\s*(\d+)/.exec(await res.text())?.[1] ?? String(res.status);
      throw new Failure(`research-silver-clickhouse-${code}`);
    }

    const parts: { numbers: Record<Numeric, Float64Array>; seat: Uint32Array; section: Uint16Array }[] = [];
    let rowCount = 0;
    const reader = await RecordBatchReader.from(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]));
    for await (const batch of reader) {
      const n = batch.numRows;
      rowCount += n;
      if (rowCount > RESEARCH_MAX_EVENTS) throw new Failure('research-silver-too-many-events');
      const numbers = {} as Record<Numeric, Float64Array>;
      for (const name of NUMERIC) {
        const vector = batch.getChild(name);
        if (!vector) throw new Failure('research-silver-columns');
        const values = new Float64Array(n);
        for (let r = 0; r < n; r += 1) values[r] = Number(vector.get(r) ?? 0);
        numbers[name] = values;
      }
      const seatIds = batch.getChild('seat_id');
      if (!seatIds) throw new Failure('research-silver-columns');
      const seat = new Uint32Array(n).fill(NO_SEAT);
      const section = new Uint16Array(n);
      for (let r = 0; r < n; r += 1) {
        // 판에 따라 String이 Utf8이나 Binary로 온다
        const raw: unknown = seatIds.get(r);
        const seatId = raw instanceof Uint8Array ? Buffer.from(raw).toString('utf8') : String(raw ?? '');
        if (seatId === '') continue;
        const at = layout.seats.get(seatId);
        // 판매 중에는 배치가 잠기므로 모르는 좌석은 다른 판의 파일을 읽었다는 뜻이다. 틀린 번호로 싣지 않는다
        if (!at) throw new Failure('research-layout-mismatch');
        seat[r] = at.index;
        section[r] = at.section;
      }
      parts.push({ numbers, seat, section });
    }

    const joined = <T extends Int32Array | Uint8Array | Uint16Array | Uint32Array>(out: T, pick: (p: (typeof parts)[number]) => ArrayLike<number>): T => {
      let at = 0;
      for (const p of parts) {
        const values = pick(p);
        out.set(values, at);
        at += values.length;
      }
      return out;
    };
    const bytes = encodeResearchFile(
      {
        seatCount: layout.seatCount,
        sectionCount: layout.sectionCount,
        saleStartMs: schedule.opensAtMs,
        eventId: i.eventId,
        windowFromMs: i.fromMs,
        windowToMs: i.toMs,
      },
      {
        t_ms: joined(new Int32Array(rowCount), (p) => p.numbers.t_ms),
        kind: joined(new Uint8Array(rowCount), (p) => p.numbers.kind),
        seat: joined(new Uint32Array(rowCount), (p) => p.seat),
        section: joined(new Uint16Array(rowCount), (p) => p.section),
        session: joined(new Uint32Array(rowCount), (p) => p.numbers.session),
        result: joined(new Uint8Array(rowCount), (p) => p.numbers.result),
        retry: joined(new Uint8Array(rowCount), (p) => p.numbers.retry),
        latency_ms: joined(new Uint16Array(rowCount), (p) => p.numbers.latency_ms),
        first_hold_ms: joined(new Uint32Array(rowCount), (p) => p.numbers.first_hold_ms),
        bot_tier: joined(new Uint8Array(rowCount), (p) => p.numbers.bot_tier),
      },
    );
    return { bytes, rowCount, columns: researchOutputColumns() };
  }
}
