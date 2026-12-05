// F-04-21 관제 리포트 메모리 저장소(계획 §0·§4.5). local·CI와 단위 시험의 기본 저장소이고,
// 실제 S3·폴더 어댑터는 후속 슬라이스다. 키는 reports/{eventId}/{stage}.json·.md와 같은 (회차, 단계)다.
import type { ReportStore } from '../domain/ports.js';
import type { ReportStage, StoredReport } from '../domain/report.js';

const keyOf = (eventId: string, stage: string): string => `${eventId}/${stage}`;

export class MemoryReportStore implements ReportStore {
  readonly #items = new Map<string, StoredReport>();

  constructor(initial: readonly StoredReport[] = []) {
    for (const report of initial) this.#items.set(keyOf(report.eventId, report.stage), report);
  }

  async get(eventId: string, stage: ReportStage): Promise<StoredReport | null> {
    return this.#items.get(keyOf(eventId, stage)) ?? null;
  }

  async put(report: StoredReport): Promise<void> {
    this.#items.set(keyOf(report.eventId, report.stage), report);
  }
}
