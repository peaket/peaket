// 공연예술통합전산망 1일 전송 시험의 짝 대역과 고정 값(R-T16, 계획 docs/review/plans/F-07-16.md §3.1·§5, ADR-0433).
// - 대역은 계획 §3.1의 포트 경계에서만 쓴다: 전산망 보내기(KopisGateway, 진짜 짝은 HTTP 어댑터 + test/kopis-simulator.ts, R-T16 ⑧·⑩),
//   공연 쪽 항목(KopisCatalogFacts), CS 처리함 건(KopisOverdueCases), 온세일 일정(catalog 판매 오픈 목록과 같은 listOnsaleOpens), 로그 면.
//   원장(ReconciledLedger)과 전송 기록(KopisReportStore)은 src의 메모리 어댑터를 쓴다(진짜 업무 로직 KopisDailyReporter는 대역으로 바꾸지 않는다).
// - 대역 타입은 KopisDailyReporter 생성자 인자 타입에 묶는다(타입 짝). 구현이 그 모양을 바꾸면 여기서 타입 검사가 깨진다.
import { fakeClock, type FakeClock } from '@peaket/platform';
import {
  KopisDailyReporter,
  KopisSignals,
  MemoryKopisReportStore,
  MemoryReconciledLedger,
  type KopisCatalogFacts,
  type KopisDailyReport,
  type KopisEventFacts,
  type KopisGateway,
  type KopisOverdueCases,
  type KopisSendResult,
  type LedgerDayTotals,
} from '../src/modules/kopis/index.js';

export type ReporterDeps = ConstructorParameters<typeof KopisDailyReporter>[0];

/** KST 벽시계 문자열(예 '2026-12-02T10:00') → 유닉스 ms */
export const kst = (local: string): number => Date.parse(`${local}+09:00`);

export const EVENT_A = '0193a5f0-0000-7000-8000-00000000000a';
export const EVENT_B = '0193a5f0-0000-7000-8000-00000000000b';
export const EVENT_C = '0193a5f0-0000-7000-8000-00000000000c';
/** 온세일 일정에만 나오는 다른 회차(보고 대상이 아니다) */
export const ONSALE_EVENT = '0193a5f0-0000-7000-8000-0000000000f1';
export const ONSALE_EVENT_2 = '0193a5f0-0000-7000-8000-0000000000f2';

/** 회차 하루치 원장 합. 숫자가 서로 달라 차례가 바뀌면 해시가 달라진다 */
export function totals(eventId: string, o: Partial<Omit<LedgerDayTotals, 'eventId'>> = {}): LedgerDayTotals {
  return { eventId, approvedCount: 3, ticketCount: 5, approvedAmount: 440_000, refundedCount: 1, refundedTicketCount: 1, refundedAmount: 88_000, ...o };
}

export function facts(eventId: string, o: Partial<Omit<KopisEventFacts, 'eventId'>> = {}): KopisEventFacts {
  return {
    eventId,
    title: '피켓 겨울 콘서트 "첫눈"',
    genre: '콘서트',
    periodStart: '2026-12-01',
    periodEnd: '2026-12-03',
    placeName: '피켓홀',
    startsAt: '2026-12-01T10:00:00.000Z',
    ageRating: '만 7세 이상',
    cast: ['김가수', '이연주'],
    producer: '(주)피켓프로덕션',
    promoterName: '(주)스텔라엔터테인먼트',
    tiers: [
      { name: 'VIP', price: 154_000 },
      { name: 'R', price: 132_000 },
    ],
    notice: '공연 시작 뒤 입장이 제한됩니다.',
    ...o,
  };
}

/** 공연 쪽 항목 대역(core DB 공연 표 읽기의 자리). 모르는 회차는 돌려주지 않는다 */
export class FixedCatalogFacts implements KopisCatalogFacts {
  readonly #facts = new Map<string, KopisEventFacts>();
  constructor(list: readonly KopisEventFacts[] = []) {
    for (const f of list) this.#facts.set(f.eventId, f);
  }
  set(f: KopisEventFacts): void {
    this.#facts.set(f.eventId, f);
  }
  async facts(eventIds: readonly string[]): Promise<Map<string, KopisEventFacts>> {
    return new Map(eventIds.flatMap((id) => (this.#facts.has(id) ? [[id, this.#facts.get(id)!] as const] : [])));
  }
}

/**
 * 전산망 보내기 대역(진짜 짝은 HttpKopisGateway ↔ kopis-simulator, 같은 계약 묶음 test/kopis-gateway-contract.ts, R-T16 ⑧). 받은 보고를 차례대로 남긴다.
 * failAll이 있으면 모두 그 code로 실패한다. down은 failAll = 'UNAVAILABLE'과 같다. fail에 회차 ID 또는 '날짜/회차 ID'를 넣으면 그것만 code로 실패한다.
 * onSend는 보낼 때마다 부른다(시계를 밀 때). 같은 보고(날짜·회차·해시)는 같은 receiptId다
 */
export class ScriptedGateway implements KopisGateway {
  readonly sent: KopisDailyReport[] = [];
  down = false;
  failAll: FailCode | undefined;
  readonly fail = new Map<string, FailCode>();
  onSend: ((r: KopisDailyReport) => void) | undefined;

  async send(report: KopisDailyReport): Promise<KopisSendResult> {
    this.sent.push(report);
    this.onSend?.(report);
    if (this.down) return { ok: false, code: 'UNAVAILABLE' };
    if (this.failAll) return { ok: false, code: this.failAll };
    const code = this.fail.get(`${report.reportDate}/${report.eventId}`) ?? this.fail.get(report.eventId);
    if (code) return { ok: false, code };
    return { ok: true, receiptId: `r-${report.reportDate}-${report.eventId}-${report.ledgerHash.slice(0, 8)}` };
  }

  /** 보낸 (날짜, 회차) 차례 */
  keys(): string[] {
    return this.sent.map((r) => `${r.reportDate}/${r.eventId}`);
  }
}

export type FailCode = Exclude<KopisSendResult, { ok: true }>['code'];

/** CS 처리함 건 대역(첫 구현은 로그 어댑터, 남긴 몫 G-2). 성공한 건을 차례대로 남긴다. failNext만큼 앞으로의 부름을 실패시킨다 */
export class RecordingCases implements KopisOverdueCases {
  readonly raised: { reportDate: string; eventId: string }[] = [];
  calls = 0;
  failNext = 0;
  async raise(o: { reportDate: string; eventId: string }): Promise<void> {
    this.calls++;
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error('cs case intake unavailable');
    }
    this.raised.push({ reportDate: o.reportDate, eventId: o.eventId });
  }
}

export interface OnsaleOpen {
  eventId: string;
  opensAtMs: number;
  scale: 'LARGE' | 'MEDIUM' | 'SMALL' | null;
}

/** 온세일 일정 대역(catalog 판매 오픈 목록 listOnsaleOpens와 같은 모양, ADR-0433 결정 7). failing이면 읽기가 실패한다 */
export class ScriptedOnsale {
  opens: OnsaleOpen[] = [];
  failing = false;
  calls = 0;
  async listOnsaleOpens(from: Date, to: Date, limit: number): Promise<readonly OnsaleOpen[]> {
    this.calls++;
    if (this.failing) throw new Error('onsale schedule unavailable');
    return this.opens
      .filter((o) => o.opensAtMs >= from.getTime() && o.opensAtMs < to.getTime())
      .sort((a, b) => a.opensAtMs - b.opensAtMs)
      .slice(0, limit);
  }
}

export interface LogLine {
  level: 'info' | 'warn' | 'error';
  obj: Record<string, unknown>;
  msg: string | undefined;
}

/** 로그 면 대역. 줄을 모두 남긴다 */
export class RecordingLog {
  readonly lines: LogLine[] = [];
  info(obj: object, msg?: string): void {
    this.lines.push({ level: 'info', obj: { ...obj }, msg });
  }
  warn(obj: object, msg?: string): void {
    this.lines.push({ level: 'warn', obj: { ...obj }, msg });
  }
  error(obj: object, msg?: string): void {
    this.lines.push({ level: 'error', obj: { ...obj }, msg });
  }
  of(kind: string): LogLine[] {
    return this.lines.filter((l) => l.obj.kind === kind);
  }
  severity(sev: string): LogLine[] {
    return this.lines.filter((l) => l.obj.severity === sev);
  }
}

export interface KopisHarness {
  clock: FakeClock;
  ledger: MemoryReconciledLedger;
  catalog: FixedCatalogFacts;
  gateway: ScriptedGateway;
  store: MemoryKopisReportStore;
  cases: RecordingCases;
  onsale: ScriptedOnsale;
  signals: KopisSignals;
  log: RecordingLog;
  deps: ReporterDeps;
  reporter: KopisDailyReporter;
  /** 시계를 그 KST 시각으로 옮기고 한 번 돈다 */
  runAt(local: string): ReturnType<KopisDailyReporter['run']>;
  /** kopis_report_failed_days 값(값이 없으면 0) */
  failedDays(): Promise<number>;
}

/** 시험마다 새로 만드는 진짜 KopisDailyReporter + 메모리 원장·기록 + 경계 대역 */
export function harness(o: { now?: number; facts?: readonly KopisEventFacts[] } = {}): KopisHarness {
  const clock = fakeClock({ now: o.now ?? kst('2026-12-02T10:00') });
  const ledger = new MemoryReconciledLedger();
  const catalog = new FixedCatalogFacts(o.facts ?? [facts(EVENT_A), facts(EVENT_B), facts(EVENT_C)]);
  const gateway = new ScriptedGateway();
  const store = new MemoryKopisReportStore();
  const cases = new RecordingCases();
  const onsale = new ScriptedOnsale();
  const signals = new KopisSignals();
  const log = new RecordingLog();
  const deps: ReporterDeps = {
    ledger,
    catalog,
    gateway,
    store,
    cases,
    onsale: onsale satisfies ReporterDeps['onsale'],
    clock,
    signals,
    log: log satisfies ReporterDeps['log'],
  };
  const reporter = new KopisDailyReporter(deps);
  return {
    clock,
    ledger,
    catalog,
    gateway,
    store,
    cases,
    onsale,
    signals,
    log,
    deps,
    reporter,
    runAt(local: string) {
      clock.advance(kst(local) - clock.now());
      return reporter.run();
    },
    async failedDays() {
      return (await signals.failedDays.get()).values[0]?.value ?? 0;
    },
  };
}
