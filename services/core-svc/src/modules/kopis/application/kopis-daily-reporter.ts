// 공연예술통합전산망 1일 전송 일(ADR-0433 결정 1·4~7, docs/features/transfer-refund.md §2.4·§9 10번·§13, 계획 docs/review/plans/F-07-16.md '실패 확인' 빈칸 3~10).
// relay 프로세스의 정비 일 kopis-report(매일, 10분마다 깨어남)가 부른다. 한 번 돌 때:
//   1) 오늘(KST) N에 대해 N−7 ~ N−1을 오래된 날부터 돈다(다음 날 누락분을 함께 보낸다). 대사가 아직인 날은 건너뛴다.
//   2) 그날 SENT가 아닌 회차를 보낸다. 시도한 적 있는 날(기록이 있는 날)의 묶음은 대형·중형 온세일 창 안이면 시작하지 않는다(날짜마다 묶음 시작 때 시계를 다시 읽는다).
//   3) D+2 00:00 KST가 지났는데 SENT가 아닌 줄은 CS 처리함 건을 부르고, 성공하면 FAILED·overdue_raised_at과 SEV2 경보 로그를 한 번 남긴다.
//   4) 연속 실패 일수 지표를 기록 상태로 다시 센다.
// 끝난 뒤 전날(N−1) 대사가 아직이거나 범위 안에 SENT가 아닌 회차가 남으면 deferred다(정비 실행기가 그날 끝냈다고 적지 않고 다음 깨어남에 다시 부른다).
// 명령 9 멈춤(ADR-0445 결정 4): 실행 시작에 멈춤 포트를 한 번 본다. 멈춤이면 4)만 하고 deferred·paused로 끝난다. 시작한 실행은 끝까지 간다.
import type { Clock, MaintenanceTask } from '@peaket/platform';
import { buildDailyReport, KopisReportRejected, ledgerHash, type KopisDailyReport, type KopisEventFacts, type LedgerDayTotals } from '../domain/daily-report.js';
import { addDays, kstDateOf, kstDayStartMs } from '../domain/kst-dates.js';
import { KOPIS_DEFERRAL_MAX_MS, kopisDeferralOf, kopisOnsaleWindowAt, type KopisDeferral, type KopisDeferralDecision, type KopisOnsaleOpen } from '../domain/onsale-deferral.js';
import { kopisPauseVerdictOf } from '../domain/pause.js';
import type { KopisCatalogFacts, KopisFailureCode, KopisGateway, KopisOnsaleSchedule, KopisOverdueCases, KopisPause, KopisPauseVerdict, KopisReportRow, KopisReportStore, ReconciledLedger } from '../domain/ports.js';
import type { KopisLogger, KopisSignals } from './kopis-signals.js';

export const KOPIS_REPORT_TASK = 'kopis-report';
/** 지난 며칠을 다시 보는가 [가정](ADR-0433 결정 5) */
export const KOPIS_LOOKBACK_DAYS = 7;
/** 멈춤이 6일 [가정]을 넘었는지 재는 문턱. 다시 보는 범위(KOPIS_LOOKBACK_DAYS=7일 [가정], ADR-0433 결정 5)보다 하루 짧다(ADR-0448 결정 B2).
 * 정본: docs/features/transfer-refund.md §2.4 '오래 멈춤 경보' */
export const KOPIS_PAUSE_ALERT_AFTER_MS = (KOPIS_LOOKBACK_DAYS - 1) * 86_400_000;
/** 하루 넘김 경계: 보고 날짜 D의 D+2 00:00 KST */
const OVERDUE_AFTER_DAYS = 2;
/** 온세일 일정을 읽는 범위. 지금을 품는 창(겹쳐 이은 창 포함)과 지난 미룸의 창을 찾을 만큼 [가정] */
const SCHEDULE_BEHIND_MS = 6 * 3_600_000;
const SCHEDULE_AHEAD_MS = 3_600_000;
const SCHEDULE_LIMIT = 500;

export interface KopisReporterDeps {
  ledger: ReconciledLedger;
  catalog: KopisCatalogFacts;
  gateway: KopisGateway;
  store: KopisReportStore;
  cases: KopisOverdueCases;
  onsale: KopisOnsaleSchedule;
  clock: Clock;
  signals: KopisSignals;
  log: KopisLogger;
  /** 명령 9 멈춤(ADR-0445). 없으면 늘 실행한다 */
  pause?: KopisPause;
}

export interface KopisRunResult {
  deferred?: true;
  /** 명령 9로 멈춘 실행(보낸 것 없이 연속 실패 일수만 다시 셌다) */
  paused?: true;
  sent: number;
  failed: number;
}

interface DayOutcome {
  pending: boolean;
  sent: number;
  failed: number;
  /** 보낼 회차가 아직 남았다(실패·온세일 미룸) */
  remaining: boolean;
  rows: KopisReportRow[];
}

/** 한 실행 안에서 온세일 일정을 한 번만 읽는다. 읽지 못하면 마지막으로 읽은 목록을 쓰고 SEV3 로그 */
type ScheduleReader = () => Promise<readonly KopisOnsaleOpen[]>;

export class KopisDailyReporter {
  #lastOpens: readonly KopisOnsaleOpen[] = [];
  /** 직전 실행이 멈춤이었나(멈춤 시작·재개 로그를 바뀔 때 한 줄씩 남긴다). 처음은 멈춤이 아님 */
  #wasPaused = false;
  /** 6일 경보를 낸 판 번호 하나. 같은 판이면 다시 내지 않고, 새 판이면 그 판에서 시계를 다시 잰다(ADR-0448 결정 B4). 프로세스가 다시 뜨면 비어 같은 멈춤에 한 줄이 더 날 수 있다 */
  #alertedPauseVersion: number | undefined;

  constructor(private readonly deps: KopisReporterDeps) {}

  async run(signal?: AbortSignal): Promise<KopisRunResult> {
    if (this.deps.pause) {
      const verdict = await kopisPauseVerdictOf(this.deps.pause, signal);
      // 첫 읽기를 기다리는 중 종료 신호가 왔다: 아무것도 보내지 않고 끝낸다(그날 끝냈다고 적지 않게 미룸)
      if (signal?.aborted) return { deferred: true, sent: 0, failed: 0 };
      this.#notePause(verdict.paused);
      if (verdict.paused) {
        // 연속 실패 일수 다시 세기보다 먼저: 그 읽기가 실패해도 경보를 잃지 않게
        this.#raisePausedTooLong(verdict);
        await this.#updateFailedDays(kstDateOf(this.deps.clock.now()));
        return { deferred: true, paused: true, sent: 0, failed: 0 };
      }
    }
    const today = kstDateOf(this.deps.clock.now());
    const yesterday = addDays(today, -1);
    const first = addDays(today, -KOPIS_LOOKBACK_DAYS);
    const rowsByDate = groupByDate(await this.deps.store.rowsBetween(first, yesterday));
    const schedule = this.#scheduleReader();
    const total = { sent: 0, failed: 0 };
    let yesterdayPending = false;
    let remaining = false;
    for (let d = first; d <= yesterday; d = addDays(d, 1)) {
      if (signal?.aborted) break;
      const day = await this.#reportDay(d, rowsByDate.get(d) ?? [], schedule);
      total.sent += day.sent;
      total.failed += day.failed;
      remaining ||= day.remaining;
      if (day.pending && d === yesterday) yesterdayPending = true;
      await this.#raiseOverdue(d, day.rows);
    }
    await this.#updateFailedDays(today);
    return yesterdayPending || remaining ? { deferred: true, ...total } : total;
  }

  /** 멈춤 상태가 바뀔 때만 정보 로그 한 줄(10분마다 같은 줄을 되풀이하지 않는다, 계획 F-07-16-g3 §1의 7) */
  #notePause(paused: boolean): void {
    if (paused === this.#wasPaused) return;
    this.#wasPaused = paused;
    if (paused) this.deps.log.info({ kind: 'kopis-report-paused' }, `명령 9로 공연예술통합전산망 1일 전송을 멈췄다(다시 켜면 지난 ${KOPIS_LOOKBACK_DAYS}일 안의 밀린 날을 보낸다)`);
    else this.deps.log.info({ kind: 'kopis-report-resumed' }, '명령 9 멈춤이 풀려 공연예술통합전산망 1일 전송을 다시 한다');
  }

  /** 멈춘 지 6일 [가정]을 넘었으면 그 멈춤(판 번호)에 SEV2 로그 한 줄. 판 번호·명령 ID가 없는 옛 구현은 세지 않는다(ADR-0448 결정 B3~B5) */
  #raisePausedTooLong(verdict: KopisPauseVerdict): void {
    if (verdict.version === undefined || verdict.commandId === undefined) return; // 근거 없음: 세지 않는다
    if (verdict.version === this.#alertedPauseVersion) return; // 같은 판: 한 번
    const nowMs = this.deps.clock.now();
    const pausedMs = nowMs - verdict.version;
    if (pausedMs < KOPIS_PAUSE_ALERT_AFTER_MS) return; // 경계 −1ms는 내지 않는다
    this.#alertedPauseVersion = verdict.version;
    this.deps.log.error(
      {
        kind: 'kopis-report-paused-too-long',
        severity: 'SEV2',
        settingVersion: verdict.version, // 판 번호(occurredAt, ms). 배포 판 version과 헷갈리지 않게 이름을 가른다
        commandId: verdict.commandId,
        pausedHours: Math.floor(pausedMs / 3_600_000),
        firstLostDate: kstDateOf(verdict.version), // 가장 먼저 범위 밖으로 빠질 날 = 멈춤을 낸 KST 날짜(그날 전송은 이튿날 실행이 했을 것이다)
      },
      '명령 9로 공연예술통합전산망 1일 전송을 오래 멈췄다: 되돌리지 않으면 지난 범위 밖으로 빠지는 날이 생긴다',
    );
  }

  /** 하루치 묶음 하나 */
  async #reportDay(date: string, rows: KopisReportRow[], schedule: ScheduleReader): Promise<DayOutcome> {
    const idle = { sent: 0, failed: 0, remaining: false, rows };
    const ledger = await this.deps.ledger.day(date);
    if (ledger.status === 'PENDING') return { pending: true, ...idle };
    const sentIds = new Set(rows.filter((r) => r.status === 'SENT').map((r) => r.eventId));
    const todo = ledger.events.filter((t) => !sentIds.has(t.eventId));
    if (todo.length === 0) return { pending: false, ...idle };

    // 첫 전송은 미루지 않는다. 시도한 적 있는 날의 재전송만 온세일 창을 본다
    if (rows.length > 0) {
      const decision = await this.#onsaleDecision(rows, schedule);
      if (decision.defer) {
        await this.#markDeferred(date, rows, decision.deferral);
        return { pending: false, ...idle, remaining: true };
      }
    }

    const facts = await this.deps.catalog.facts(todo.map((t) => t.eventId));
    const byEvent = new Map(rows.map((r) => [r.eventId, r]));
    let sent = 0;
    let failed = 0;
    for (const t of todo) {
      const row = await this.#sendOne(date, t, facts.get(t.eventId));
      byEvent.set(row.eventId, row);
      if (row.status === 'SENT') sent++;
      else failed++;
    }
    return { pending: false, sent, failed, remaining: failed > 0, rows: [...byEvent.values()] };
  }

  async #sendOne(date: string, t: LedgerDayTotals, facts: KopisEventFacts | undefined): Promise<KopisReportRow> {
    const failure = await this.#deliver(date, t, facts);
    return this.deps.store.recordAttempt({ reportDate: date, eventId: t.eventId, payloadHash: ledgerHash(date, t), at: new Date(this.deps.clock.now()), failure });
  }

  /** 본문을 만들어 보낸다. 실패 code(성공이면 undefined) */
  async #deliver(date: string, t: LedgerDayTotals, facts: KopisEventFacts | undefined): Promise<KopisFailureCode | undefined> {
    if (!facts) return 'NO_FACTS';
    const report = reportOrRejected(date, t, facts);
    if (report instanceof KopisReportRejected) return report.code;
    const result = await this.deps.gateway.send(report);
    return result.ok ? undefined : result.code;
  }

  async #onsaleDecision(rows: readonly KopisReportRow[], schedule: ScheduleReader): Promise<KopisDeferralDecision> {
    const opens = await schedule();
    const nowMs = this.deps.clock.now();
    return kopisDeferralOf(previousDeferral(rows, opens), kopisOnsaleWindowAt(opens, nowMs), nowMs);
  }

  async #markDeferred(date: string, rows: readonly KopisReportRow[], deferral: KopisDeferral): Promise<void> {
    const unsent = rows.filter((r) => r.status !== 'SENT' && r.onsaleDeferredSince?.getTime() !== deferral.sinceMs);
    if (unsent.length === 0) return;
    await this.deps.store.markDeferred(
      date,
      unsent.map((r) => r.eventId),
      new Date(deferral.sinceMs),
    );
  }

  /** 하루 넘김 줄마다 CS 처리함 건을 부르고, 성공하면 표시와 경보를 한 번 남긴다. 실패하면 오류 로그만 남기고 다음 깨어남에 다시 한다 */
  async #raiseOverdue(date: string, rows: readonly KopisReportRow[]): Promise<void> {
    if (this.deps.clock.now() < kstDayStartMs(addDays(date, OVERDUE_AFTER_DAYS))) return;
    for (const row of rows) {
      if (row.status === 'SENT' || row.overdueRaisedAt !== null) continue;
      const where = { reportDate: date, eventId: row.eventId };
      try {
        await this.deps.cases.raise(where);
      } catch (err) {
        this.deps.log.error({ kind: 'kopis-report-case-failed', ...where, err: errorType(err) }, '공연예술통합전산망 하루 넘김을 CS 처리함에 올리지 못했다(다음 깨어남에 다시 한다)');
        continue;
      }
      await this.deps.store.markOverdue(date, row.eventId, new Date(this.deps.clock.now()));
      this.deps.log.error({ kind: 'kopis-report-overdue', severity: 'SEV2', ...where }, '공연예술통합전산망 1일 전송이 다음 날까지 끝나지 않았다');
    }
  }

  /** 연속 실패 일수: 하루 넘김(D ≤ N−2)인데 SENT가 아닌 날을 가장 최근 날에서 거꾸로 이어지는 만큼 */
  async #updateFailedDays(today: string): Promise<void> {
    const dates = await this.deps.store.unsentDatesThrough(addDays(today, -OVERDUE_AFTER_DAYS));
    let streak = 0;
    for (const [i, d] of dates.entries()) {
      if (i > 0 && d !== addDays(dates[i - 1]!, -1)) break;
      streak++;
    }
    this.deps.signals.failedDays.set(streak);
  }

  #scheduleReader(): ScheduleReader {
    let read: Promise<readonly KopisOnsaleOpen[]> | undefined;
    return () => {
      read ??= this.#readSchedule();
      return read;
    };
  }

  async #readSchedule(): Promise<readonly KopisOnsaleOpen[]> {
    const nowMs = this.deps.clock.now();
    try {
      this.#lastOpens = await this.deps.onsale.listOnsaleOpens(new Date(nowMs - SCHEDULE_BEHIND_MS), new Date(nowMs + SCHEDULE_AHEAD_MS), SCHEDULE_LIMIT);
    } catch (err) {
      this.deps.log.warn(
        { kind: 'kopis-onsale-schedule-unavailable', severity: 'SEV3', err: errorType(err) },
        '온세일 일정을 읽지 못해 마지막으로 읽은 목록으로 재전송 미루기를 판정한다',
      );
    }
    return this.#lastOpens;
  }
}

/** 정비 일 kopis-report(매일). 실행기는 deferred 결과면 그날 끝냈다고 적지 않는다 */
export function kopisReportTasks(deps: KopisReporterDeps): MaintenanceTask[] {
  const reporter = new KopisDailyReporter(deps);
  return [{ name: KOPIS_REPORT_TASK, when: 'daily', run: (signal) => reporter.run(signal) }];
}

/**
 * 그날 줄에 남은 미룸. 끝은 저장하지 않아 다시 센다: 첫 미룸 시작 + 70분과 그 시작을 품은 창 끝 가운데 이른 쪽
 * (창이 일정 목록에 없으면 + 70분). 새 창이 그 끝보다 뒤에 열리면 kopisDeferralOf가 시작을 새로 잡는다
 */
function previousDeferral(rows: readonly KopisReportRow[], opens: readonly KopisOnsaleOpen[]): KopisDeferral | undefined {
  const since = rows.filter((r) => r.status !== 'SENT' && r.onsaleDeferredSince !== null).map((r) => r.onsaleDeferredSince!.getTime());
  if (since.length === 0) return undefined;
  const sinceMs = Math.min(...since);
  const windowEnd = kopisOnsaleWindowAt(opens, sinceMs)?.endMs ?? Number.POSITIVE_INFINITY;
  return { sinceMs, untilMs: Math.min(windowEnd, sinceMs + KOPIS_DEFERRAL_MAX_MS) };
}

/** 상한을 넘는 본문은 보내지 않고 REJECTED 실패로 남긴다(계획 '실패 확인' 빈칸 2). 그 밖의 오류는 그대로 던진다 */
function reportOrRejected(date: string, t: LedgerDayTotals, facts: KopisEventFacts): KopisDailyReport | KopisReportRejected {
  try {
    return buildDailyReport(date, t, facts);
  } catch (err) {
    if (err instanceof KopisReportRejected) return err;
    throw err;
  }
}

function groupByDate(rows: readonly KopisReportRow[]): Map<string, KopisReportRow[]> {
  const out = new Map<string, KopisReportRow[]>();
  for (const r of rows) out.set(r.reportDate, [...(out.get(r.reportDate) ?? []), r]);
  return out;
}

/** 로그에는 오류 종류만 싣는다(메시지에 주소·본문이 들 수 있다) */
function errorType(err: unknown): string {
  return err instanceof Error ? err.name : typeof err;
}
