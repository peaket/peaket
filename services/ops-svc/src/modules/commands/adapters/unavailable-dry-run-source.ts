// 미리 보기의 원천 주소가 없는 조립(시험, 일부 로컬)의 어댑터. 모든 값을 세지 못함(source-not-wired)으로 돌려준다. 빈 결과를 0으로 적지 않는다.
import type { DryRunCountResult, DryRunSource, DryRunTarget } from '../domain/dry-run.js';

export const DRY_RUN_SOURCE_NOT_WIRED = 'source-not-wired';

export class UnavailableDryRunSource implements DryRunSource {
  constructor(private readonly source: string = 'not-wired') {}

  async count(_target: DryRunTarget, keys: readonly string[]): Promise<DryRunCountResult> {
    return { counted: [], unavailable: keys.map((key) => ({ key, source: this.source, reason: DRY_RUN_SOURCE_NOT_WIRED })) };
  }
}
