// 사건의 조사 원천 열람: 연결 그래프와 IP 원문(SCR-071).
import { FraudGraphExpiredError } from '../domain/fraud-graph.js';
import { activeMembers, problem, type FraudCaseRecord } from '../domain/investigation.js';
import type { FraudGraphScope, FraudGraphView, IpRevealLimiter } from '../domain/ports.js';
import { bareProblem } from './bare-problem.js';
import type { FraudActor, InvestigationsDeps } from './investigations.js';
import { sourceExpiresAt } from './case-schedule.js';
import type { InvestigationAccess } from './investigation-access.js';

/** 503 dependency-unavailable의 Retry-After(초). 원천·Redis 장애는 잠시 뒤 다시 부른다 */
const GRAPH_RETRY_AFTER_SECONDS = 2;
const graphUnavailable = (): ReturnType<typeof bareProblem> =>
  bareProblem('dependency-unavailable', 503, '연결 그래프 원천을 잠시 읽을 수 없습니다', GRAPH_RETRY_AFTER_SECONDS);
const graphExpired = (): ReturnType<typeof problem> => problem('investigation-source-expired', 410, '조사 원천 보존 기간이 끝났습니다');

export class CaseSources {
  readonly #access: InvestigationAccess;

  constructor(private readonly d: Pick<InvestigationsDeps, 'store' | 'schedule' | 'access' | 'now' | 'graph' | 'graphLimiter' | 'keepReduced'>, access: InvestigationAccess) {
    this.#access = access;
  }

  /** SCR-071 연결 그래프. IP는 가린 label만 주고 원문은 ipReveal로만 연다(IR-01). */
  async graph(actor: FraudActor, caseId: string): Promise<FraudGraphView> {
    await this.#access.authorize(actor, 'FRAUD_CASE_GRAPH', { caseId });
    const c = await this.d.store.getCase(caseId);
    if (!c) throw problem('not-found', 404, '사건을 찾을 수 없습니다');
    const schedule = await this.d.schedule.get(c.eventId);
    if (!schedule) throw problem('not-found', 404, '회차를 찾을 수 없습니다');
    // 보존은 판매 끝 + 31일이고 지나면 원천을 읽지 않고 410이다(계획 §3.1)
    if (this.d.now() >= sourceExpiresAt(schedule, this.d.keepReduced)) throw graphExpired();
    const scope = await this.#graphScope(c);
    let g: FraudGraphView;
    try {
      g = this.d.graph ? await this.d.graph.graph(scope) : { nodes: [], edges: [], truncated: false };
    } catch (error) {
      if (error instanceof FraudGraphExpiredError) throw graphExpired();
      throw graphUnavailable();
    }
    await this.#access.allow(actor, 'FRAUD_CASE_GRAPH', { caseId, eventId: c.eventId }, g.nodes.length, { audit: false, accounts: scope.accountIds.length });
    return g;
  }

  async ipReveal(actor: FraudActor, caseId: string, body: { nodeIds?: unknown; reason?: unknown }): Promise<{ items: readonly { nodeId: string; ip: string }[] }> {
    await this.#access.authorize(actor, 'FRAUD_CASE_IP_REVEAL', { caseId });
    const c = await this.d.store.getCase(caseId);
    if (!c) throw problem('not-found', 404, '사건을 찾을 수 없습니다');
    const schedule = await this.d.schedule.get(c.eventId);
    if (!schedule) throw problem('not-found', 404, '회차를 찾을 수 없습니다');
    if (this.d.now() >= sourceExpiresAt(schedule, this.d.keepReduced)) throw graphExpired();
    const nodeIds = Array.isArray(body.nodeIds) ? body.nodeIds.filter((x): x is string => typeof x === 'string') : [];
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (nodeIds.length < 1 || nodeIds.length > 50 || new Set(nodeIds).size !== nodeIds.length) throw problem('invalid-body', 400, 'IP 점을 1~50개 골라 주세요');
    if (reason.length < 5 || reason.length > 500) throw problem('invalid-body', 400, '사유는 5~500자여야 합니다');
    const scope = await this.#graphScope(c);
    if (scope.ipRemoved) throw problem('investigation-source-expired', 410, '원래 IP는 보존 기간이 지나 지웠습니다');
    // 그래프 IP 점 확인까지만 하고, 한도·원문은 그 뒤에 부른다(계획 §3.6)
    let g: FraudGraphView;
    try {
      g = this.d.graph ? await this.d.graph.graph(scope) : { nodes: [], edges: [], truncated: false };
    } catch (error) {
      if (error instanceof FraudGraphExpiredError) throw graphExpired();
      throw graphUnavailable();
    }
    const ips = new Set(g.nodes.filter((n) => n.kind === 'IP').map((n) => n.nodeId));
    if (nodeIds.some((id) => !ips.has(id))) throw problem('graph-node-not-ip', 422, '그 사건 그래프의 IP 점이 아닙니다');
    if (!this.d.graphLimiter) throw graphUnavailable();
    let verdict: Awaited<ReturnType<IpRevealLimiter['take']>>;
    try {
      verdict = await this.d.graphLimiter.take({ accountId: actor.accountId, points: nodeIds.length, nowMs: this.d.now() });
    } catch {
      throw graphUnavailable();
    }
    if (!verdict.allowed) {
      await this.d.access.record({
        accountId: actor.accountId,
        role: actor.role,
        action: 'GRAPH_IP_REVEAL',
        caseId,
        rows: 0,
        detail: { nodeCount: nodeIds.length, reason: 'ip-reveal-rate-limited', rateLimited: true },
        outcome: 'DENIED',
      });
      throw bareProblem('ip-reveal-rate-limited', 429, 'IP 원문 열람 하루 한도를 넘었습니다', verdict.retryAfterSeconds);
    }
    let items: readonly { nodeId: string; ip: string }[];
    try {
      items = this.d.graph ? await this.d.graph.revealIps(scope, nodeIds) : [];
    } catch (error) {
      if (error instanceof FraudGraphExpiredError) throw graphExpired();
      throw graphUnavailable();
    }
    await this.d.access.record({
      accountId: actor.accountId,
      role: actor.role,
      action: 'GRAPH_IP_REVEAL',
      caseId,
      rows: items.length,
      reason,
      detail: { nodeCount: items.length, reason },
      outcome: 'ALLOWED',
    });
    return { items };
  }

  /** 사건의 빼지 않은 계정(중복 없음). 응답·원천·IP 점 확인이 같은 범위를 쓴다 */
  async #graphScope(c: FraudCaseRecord): Promise<FraudGraphScope> {
    const snapshot = await this.d.store.latestSnapshot(c.eventId);
    return { caseId: c.caseId, eventId: c.eventId, accountIds: [...new Set(activeMembers(c).map((m) => m.accountId))], ...(snapshot?.reduced ? { ipRemoved: true } : {}) };
  }
}
