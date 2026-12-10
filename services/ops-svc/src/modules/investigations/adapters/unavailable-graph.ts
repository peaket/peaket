// F-04-15-graph-source의 닫힌 대역. staging·prod·demo에서 ClickHouse 자격·Redis가 없으면 200 빈 그래프가 아니라
// 503 dependency-unavailable로 닫는다(빈 그래프가 조사관을 오해하게 둘 수 있다, 계획 §3.8).
import { FraudGraphUnavailableError } from '../domain/fraud-graph.js';
import type { FraudGraphScope, FraudGraphSource, FraudGraphView, IpRevealDecision, IpRevealLimiter } from '../domain/ports.js';

export class UnavailableFraudGraphSource implements FraudGraphSource {
  async graph(_scope: FraudGraphScope): Promise<FraudGraphView> {
    throw new FraudGraphUnavailableError();
  }

  async revealIps(_scope: FraudGraphScope, _nodeIds: readonly string[]): Promise<readonly { nodeId: string; ip: string }[]> {
    throw new FraudGraphUnavailableError();
  }
}

export class UnavailableIpRevealLimiter implements IpRevealLimiter {
  async take(_i: { accountId: string; points: number; nowMs: number }): Promise<IpRevealDecision> {
    throw new FraudGraphUnavailableError();
  }
}
