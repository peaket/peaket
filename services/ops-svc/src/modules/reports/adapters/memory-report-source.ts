// F-04-21 관제 리포트 메모리 원천(계획 §0·§4.5). local·CI와 단위 시험이 쓰는 기본 원천이고,
// 실제 ClickHouse dbt gold 어댑터는 후속 슬라이스다. 넣어 둔 값만 돌려주고 없으면 빈 배열·null이다.
import type { ReportSource } from '../domain/ports.js';
import type { ReportPayload, StageRun } from '../domain/report.js';

export interface MemoryReportSourceSeed {
  readonly runs?: Readonly<Record<string, readonly StageRun[]>>;
  readonly current?: Readonly<Record<string, ReportPayload | null>>;
}

export class MemoryReportSource implements ReportSource {
  readonly #runs = new Map<string, readonly StageRun[]>();
  readonly #current = new Map<string, ReportPayload | null>();

  constructor(seed: MemoryReportSourceSeed = {}) {
    for (const [eventId, runs] of Object.entries(seed.runs ?? {})) this.#runs.set(eventId, [...runs]);
    for (const [eventId, payload] of Object.entries(seed.current ?? {})) this.#current.set(eventId, payload);
  }

  setRuns(eventId: string, runs: readonly StageRun[]): void {
    this.#runs.set(eventId, [...runs]);
  }

  setCurrent(eventId: string, payload: ReportPayload | null): void {
    this.#current.set(eventId, payload);
  }

  async stageRuns(eventId: string): Promise<readonly StageRun[]> {
    return this.#runs.get(eventId) ?? [];
  }

  async current(eventId: string): Promise<ReportPayload | null> {
    return this.#current.get(eventId) ?? null;
  }
}
