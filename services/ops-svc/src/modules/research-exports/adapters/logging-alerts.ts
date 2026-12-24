// 연구 내보내기 거절 경보. 관제 경보(ops_alert)에 남기고 표준 출력에 한 줄을 쓴다.
// 표준 출력은 플랫폼 로거의 가림을 거치지 않으므로 계정 ID 원문 대신 로그 가명(accountRef)만 쓴다(ADR-0053 결정 1).
import { RecordOpsAlert, type OpsAlertStore } from '../../alerts/index.js';
import type { ResearchAlerts } from '../domain/ports.js';

const DAY_MS = 86_400_000;
const KST_OFFSET_MS = 9 * 3_600_000;

export class LoggingResearchAlerts implements ResearchAlerts {
  readonly #record: RecordOpsAlert | undefined;

  constructor(
    private readonly o: {
      /** 계정 ID를 로그 가명으로 바꾸는 함수(LogPseudonymizer.ref) */
      readonly ref: (accountId: string) => string;
      /** 관제 경보 표. 없으면 줄만 남긴다 */
      readonly store?: OpsAlertStore;
      readonly write?: (line: string) => void;
    },
  ) {
    this.#record = o.store ? new RecordOpsAlert(o.store, () => Date.now()) : undefined;
  }

  async raise(i: { kind: 'RESEARCH_EXPORT_DENIALS'; accountId: string; count: number; atMs: number; severity: 'SEV2' | 'SEV3' }): Promise<void> {
    const accountRef = this.o.ref(i.accountId);
    const write = this.o.write ?? ((line: string) => void process.stdout.write(line));
    write(`${JSON.stringify({ level: 'info', service: 'ops-svc', kind: 'research_export_alert', alertKind: i.kind, severity: i.severity, count: i.count, atMs: i.atMs, accountRef })}\n`);
    // 같은 사람의 같은 날(KST) 거절은 한 건이다
    await this.#record?.handle({
      eventKey: `${accountRef}:${Math.floor((i.atMs + KST_OFFSET_MS) / DAY_MS)}`,
      kind: 'research-export-denials',
      severity: i.severity,
      source: 'research-exports',
      reason: '연구 내보내기 거절이 되풀이됐습니다',
      detail: { accountRef, count: i.count },
      createdAt: new Date(i.atMs).toISOString(),
    });
  }
}
