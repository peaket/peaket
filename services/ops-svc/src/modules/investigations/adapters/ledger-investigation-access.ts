// 조사 화면 열람을 법정 접속기록 admin_data_access에 남긴다(target_kind FRAUD_CASE, ADR-0578, ADR-0171 결정 7, forensic-replay §6.4).
// - 남기는 것: 보기·내려받기, 외부 게시물 등록, 승인자의 사건 요약 열람, 그리고 거절된 시도 모두. 사건을 고치는 쓰기는 사건 기록(fraud_case_event)과 감사 체인이 맡는다.
// - 남기지 못하면 던진다(503). 부르는 쪽은 응답을 만들기 전에 부르므로 기록 없이 보여 주지 않는다.
// - filter에는 한 일과 대상 ID만 둔다. 계정 ID·IP 원문·연결 값은 넣지 않는다.
import { ProblemError, uuidv7, type Clock } from '@peaket/platform';
import { accessLogRetainUntil, type AdminDataAccessAction, type AdminDataAccessRow, type AdminDataAccessStore } from '../../audit/index.js';
import type { InvestigationAccessLog } from '../domain/ports.js';

type Entry = Parameters<InvestigationAccessLog['record']>[0];

/** 한 일(InvestigationAccessLog.action, 외부 게시물은 detail.operation을 붙인다) → 접속기록의 행동 */
const RECORDED: Readonly<Record<string, AdminDataAccessAction>> = {
  FRAUD_OVERVIEW: 'LIST',
  FRAUD_CLUSTER_LIST: 'LIST',
  FRAUD_CASE_LIST: 'LIST',
  EXTERNAL_POST_LIST: 'LIST',
  FRAUD_CLUSTER_GET: 'VIEW_UNMASKED',
  FRAUD_CASE_GET: 'VIEW_UNMASKED',
  FRAUD_CASE_APPEALS: 'VIEW_UNMASKED',
  FRAUD_CASE_GRAPH: 'VIEW_UNMASKED',
  GRAPH_IP_REVEAL: 'VIEW_UNMASKED',
  FRAUD_CASE_STEP_TIMES: 'VIEW_UNMASKED',
  FRAUD_MEMBER_JOURNEYS: 'VIEW_UNMASKED',
  FRAUD_RULE_TRIAL_LIST: 'LIST',
  FRAUD_RULE_TRIAL_CLUSTERS: 'VIEW_UNMASKED',
  EVIDENCE: 'VIEW_UNMASKED',
  EXTERNAL_POST_VIEW: 'VIEW_UNMASKED',
  EXTERNAL_POST_REGISTER: 'VIEW_UNMASKED',
  APPROVAL_SUMMARY: 'VIEW_UNMASKED',
  EVIDENCE_EXPORT: 'DATA_EXPORT',
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 거절된 부름의 한 일은 'GET /v1/ops/…' 꼴로도 온다. 이 글자만 받아 자유 글이 들지 않게 한다 */
const WORK = /^[A-Za-z0-9_:/ .-]{1,160}$/;

const unavailable = (): ProblemError => new ProblemError({ type: 'investigation-access-log-unavailable', status: 503, title: '접속기록을 남기지 못해 조사 자료를 주지 않습니다', retryAfterSeconds: 1 });
const uuidOr = (v: unknown): string | undefined => (typeof v === 'string' && UUID.test(v) ? v : undefined);

export class LedgerInvestigationAccess implements InvestigationAccessLog {
  constructor(
    private readonly inner: InvestigationAccessLog,
    private readonly store: AdminDataAccessStore,
    private readonly sourceIp: () => string | undefined,
    private readonly now: () => number,
  ) {}

  async record(i: Entry): Promise<void> {
    const row = this.#rowOf(i);
    if (row) {
      let result: Awaited<ReturnType<AdminDataAccessStore['record']>>;
      try {
        result = await this.store.record(row);
      } catch {
        throw unavailable();
      }
      if (result === 'conflict') throw unavailable();
    }
    await this.inner.record(i);
  }

  #rowOf(i: Entry): AdminDataAccessRow | undefined {
    const detail = i.detail ?? {};
    const work = typeof detail.operation === 'string' && i.action === 'EXTERNAL_POST' ? `${i.action}_${detail.operation}` : i.action;
    const denied = i.outcome === 'DENIED';
    const action = RECORDED[work] ?? (denied ? 'VIEW_UNMASKED' : undefined);
    if (!action) return undefined;
    const sourceIp = this.sourceIp()?.trim();
    if (!sourceIp) throw unavailable();
    const nowMs = this.now();
    const ids = {
      caseId: uuidOr(i.caseId),
      clusterId: uuidOr(i.clusterId),
      bundleId: uuidOr(detail.bundleId),
      postId: uuidOr(detail.postId),
      approvalId: uuidOr(detail.approvalId),
      dataRequestId: uuidOr(detail.dataRequestId),
    };
    return {
      id: uuidv7({ now: () => nowMs } as Clock),
      adminAccountId: i.accountId,
      actorRole: i.role,
      promoterId: null,
      action,
      targetKind: 'FRAUD_CASE',
      eventId: uuidOr(i.eventId) ?? null,
      filter: {
        work: WORK.test(work) ? work : 'UNKNOWN',
        ...Object.fromEntries(Object.entries(ids).filter(([, v]) => v !== undefined)),
        // 같은 멱등 키로 다시 받은 내보내기. 새 내보내기로 세지 않는다
        ...(detail.replayed === true ? { replayed: true } : {}),
        // 권한이 없어 막힌 시도와 한도를 넘어 막힌 시도를 나눈다. 앞의 것만 OUT_OF_SCOPE다
        ...(denied ? { denied: detail.rateLimited === true || detail.reason === 'export-rate-limited' ? 'RATE_LIMITED' : 'FORBIDDEN' } : {}),
      },
      occurredAtMs: nowMs,
      // 사람이 적은 사유가 있는 일(IP 원문 열기·증거 내보내기)만 있다
      reason: !denied && action !== 'LIST' && i.reason?.trim() ? i.reason : null,
      targetCount: denied ? 0 : (i.accounts ?? i.rows ?? 0),
      format: null,
      sourceIp,
      sourceService: 'ops-svc',
      recordedAtMs: nowMs,
      retainUntilMs: accessLogRetainUntil(nowMs),
    };
  }
}
