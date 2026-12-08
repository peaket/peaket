// 설정이 없을 때의 리포트 원천·저장소(staging·prod·demo, analytics §8.2 '생성 작업' [가정]).
// 읽을 때마다 던져 리포트 경로가 503 dependency-unavailable로 닫힌다. 시작은 막지 않는다(배포 값 주입은 T4, 계획 §7 6).
import type { GeneratingReportSource, RecentStageRun, ReportStore } from '../domain/ports.js';
import type { ReportPayload, StageRun, StoredReport } from '../domain/report.js';

export class ReportNotConfiguredError extends Error {
  constructor(readonly missing: readonly string[]) {
    super(`리포트 설정이 없다: ${missing.join(', ')}`);
    this.name = 'ReportNotConfiguredError';
  }
}

export class UnavailableReportSource implements GeneratingReportSource {
  constructor(private readonly missing: readonly string[]) {}

  async stageRuns(): Promise<readonly StageRun[]> {
    throw new ReportNotConfiguredError(this.missing);
  }

  async current(): Promise<ReportPayload | null> {
    throw new ReportNotConfiguredError(this.missing);
  }

  async recentStageRuns(): Promise<readonly RecentStageRun[]> {
    throw new ReportNotConfiguredError(this.missing);
  }
}

export class UnavailableReportStore implements ReportStore {
  constructor(private readonly missing: readonly string[]) {}

  async get(): Promise<StoredReport | null> {
    throw new ReportNotConfiguredError(this.missing);
  }

  async put(): Promise<void> {
    throw new ReportNotConfiguredError(this.missing);
  }
}
