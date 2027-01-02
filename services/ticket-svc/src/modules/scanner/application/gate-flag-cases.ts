// 현장 확인 결과와 예외 통과의 사후 검토를 CS 처리함 건으로 보내는 배경 작업(GAT-310, ADR-0532 결정 1, offline-gate §7.2·§9.1, R-T56 ①, O-T34 ③).
// 1분 [가정]마다 아직 보내지 않은 것을 기한을 세는 차례로 보낸다. ops-svc가 받았다고 답한 행에만 보낸 시각을 적으므로
// 끊기면 다음 차례에 다시 보내고, 표시마다 eventKey가 하나라 여러 파드가 함께 보내도 건은 하나다.
import type { Clock } from '@peaket/platform';
import { gateFlagCaseEventKey } from '../domain/gate-flag-review.js';
import type { ScannerCaseSink, ScannerGateStore } from '../domain/ports.js';

export const GATE_FLAG_CASES_EVERY_MS = 60_000;
/** 한 차례에 보내는 수 [가정] */
export const GATE_FLAG_CASES_LIMIT = 100;
/** ops-svc에 이만큼 닿지 못하면 그 차례를 멈춘다(멈춘 서버를 100번 기다리지 않는다) [가정] */
const UNREACHABLE_MAX = 3;

export interface GateFlagCasesDeps {
  readonly store: Pick<ScannerGateStore, 'pendingFlagCases' | 'markFlagCaseOpened'>;
  readonly cases: ScannerCaseSink;
  readonly clock: Clock;
  readonly log?: { warn?(o: object, msg: string): void };
  readonly sendFailed?: (kind: 'FLAGGED') => void;
}

export class GateFlagCases {
  constructor(private readonly d: GateFlagCasesDeps) {}

  /** 한 차례. 연 건 수를 돌려준다 */
  async run(): Promise<number> {
    let opened = 0;
    let unreachable = 0;
    for (const c of await this.d.store.pendingFlagCases(GATE_FLAG_CASES_LIMIT)) {
      const at = new Date(c.dueBaseAtMs).toISOString();
      let ok = false;
      try {
        ok = await this.d.cases.open({ eventKey: gateFlagCaseEventKey(c.flagId), kind: 'FLAGGED', sourceId: c.flagId, category: c.category, createdAt: at, dueBaseAt: at, eventId: c.eventId });
      } catch {
        unreachable++;
      }
      if (!ok) {
        this.d.sendFailed?.('FLAGGED');
        this.d.log?.warn?.({ kind: 'gate-flag-review.case-failed', flagId: c.flagId }, 'gate-flag-review.case-failed');
        if (unreachable >= UNREACHABLE_MAX) break;
        continue;
      }
      await this.d.store.markFlagCaseOpened(c.flagId, this.d.clock.now());
      opened++;
    }
    return opened;
  }
}
