// Alertmanager 경보 목록 동기화(계획 §3.5, docs/observability.md:437). 억제된 경보를 기록하고 foldedUnder로 접으며,
// 목록에서 연달아 두 번 사라진 FIRING 행을 RESOLVED로 푼다. 읽기 실패는 아무것도 바꾸지 않고 실패 지표만 올린다.
import { maskPiiText } from '@peaket/platform';
import { alertRecordMissingLink, alertRecordOf, type AlertLinkPolicy, type AlertRecordStore } from '../domain/alert-record.js';
import { ALERT_ABSENT_POLLS_TO_RESOLVE, ALERT_SYNC_INTERVAL_MS, type AlertmanagerListedAlert, type AlertmanagerSource } from '../domain/alertmanager.js';

export class AlertmanagerSync {
  readonly #source: AlertmanagerSource;
  readonly #store: AlertRecordStore;
  readonly #links: AlertLinkPolicy;
  readonly #runbookMissing: { inc(): void };
  readonly #syncFailures: { inc(): void };
  readonly #now: () => number;
  /** 성공한 읽기에서 연달아 목록에 없던 횟수(지문 → 횟수) */
  readonly #absent = new Map<string, number>();
  #timer: ReturnType<typeof setInterval> | undefined;

  constructor(d: {
    readonly source: AlertmanagerSource;
    readonly store: AlertRecordStore;
    readonly links: AlertLinkPolicy;
    readonly runbookMissing: { inc(): void };
    readonly syncFailures: { inc(): void };
    readonly now: () => number;
  }) {
    this.#source = d.source;
    this.#store = d.store;
    this.#links = d.links;
    this.#runbookMissing = d.runbookMissing;
    this.#syncFailures = d.syncFailures;
    this.#now = d.now;
  }

  async tick(): Promise<void> {
    let listed: readonly AlertmanagerListedAlert[];
    try {
      listed = await this.#source.list();
    } catch {
      this.#syncFailures.inc();
      return;
    }
    const byFingerprint = new Map(listed.map((a) => [a.fingerprint, a]));
    const active = new Set(listed.filter((a) => a.status.state === 'active').map((a) => a.fingerprint));
    for (const alert of listed) {
      const input = alertRecordOf({ alertId: alert.fingerprint, startsAt: alert.startsAt, labels: alert.labels, annotations: alert.annotations }, this.#links, maskPiiText);
      if (input === undefined) continue;
      const { inserted } = await this.#store.upsertFiring({ ...input, receivedAtMs: this.#now() });
      if (inserted && alertRecordMissingLink(input, this.#links)) this.#runbookMissing.inc();
      await this.#store.setFold({ alertId: alert.fingerprint, foldedUnder: foldedUnderOf(alert, active) });
    }
    // 목록에서 사라진 FIRING 행: 성공한 읽기에서 연달아 ALERT_ABSENT_POLLS_TO_RESOLVE번 없으면 푼다
    for (const row of await this.#store.listFiring()) {
      if (byFingerprint.has(row.alertId)) {
        this.#absent.delete(row.alertId);
        continue;
      }
      const count = (this.#absent.get(row.alertId) ?? 0) + 1;
      if (count < ALERT_ABSENT_POLLS_TO_RESOLVE) {
        this.#absent.set(row.alertId, count);
        continue;
      }
      await this.#store.resolve({ alertId: row.alertId, endsAtMs: this.#now() });
      this.#absent.delete(row.alertId);
    }
  }

  start(intervalMs: number = ALERT_SYNC_INTERVAL_MS): void {
    if (this.#timer !== undefined) return;
    this.#timer = setInterval(() => {
      void this.tick().catch(() => {
        // tick이 스스로 읽기 실패를 셈한다. 그 밖의 실패가 다음 바퀴를 막지 않게 한다
      });
    }, intervalMs);
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#timer !== undefined) clearInterval(this.#timer);
    this.#timer = undefined;
  }
}

/**
 * 접힌 줄의 상위 지문: 억제(suppressed)이고 inhibitedBy가 있으면 정렬해 목록에서 active인 첫 지문(없으면 정렬 첫 값).
 * active·unprocessed이거나 침묵만 있으면 접지 않는다(null).
 */
function foldedUnderOf(alert: AlertmanagerListedAlert, active: ReadonlySet<string>): string | null {
  if (alert.status.state !== 'suppressed' || alert.status.inhibitedBy.length === 0) return null;
  const sorted = [...new Set(alert.status.inhibitedBy)].sort();
  return sorted.find((id) => active.has(id)) ?? sorted[0] ?? null;
}
