// F-06-4 support → ops-svc 내부 소명 접수 HTTP(R-T32 ⑥, ADR-0623).
// kind RESTRICTION의 targetId는 사유 FRAUD 예매 제한 ID이고, ops가 그 제한의 사건·계정을 읽어 사건 소명으로 잇는다.
// kind FRAUD_CASE는 targetId가 사건 ID라 FraudCaseAppeals(사건 ID 경로)가 맡는다. kind RECLAIM의 targetId는 양도 회수 승인 업무 ID다.
// 공용 외부 HTTP 클라이언트로 시간 상한·리디렉션 거부·정규 로그를 다른 내부 호출과 맞춘다.
import { type ExternalHttpClient, ProblemError } from '@peaket/platform';
import type { AppealTargetResult, AppealTargets } from '../domain/ports.js';

const TIMEOUT_MS = 3_000;

const unavailable = () => new ProblemError({ type: 'investigation-link-unavailable', status: 503, title: '조사 사건 연결을 쓸 수 없습니다' });
const accepted = new Set<AppealTargetResult['result']>(['SUBMITTED', 'ACCEPTED', 'EXPIRED', 'INVALID']);

export class HttpAppealTargets implements AppealTargets {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly token?: string,
  ) {}

  async submit(i: { appealId: string; kind: 'RESTRICTION' | 'RECLAIM' | 'FRAUD_CASE'; targetId: string; accountId: string; submittedAt: string }): Promise<AppealTargetResult> {
    if (i.kind === 'FRAUD_CASE') return { result: 'UNAVAILABLE' };
    const target: { path: string; params: Record<string, string> } =
      i.kind === 'RECLAIM'
        ? { path: '/internal/v1/approval-requests/{approvalId}/appeals', params: { approvalId: i.targetId } }
        : { path: '/internal/v1/fraud-cases/by-restriction/{restrictionId}/appeals', params: { restrictionId: i.targetId } };
    let res: Response;
    try {
      res = await this.client.request({
        method: 'POST',
        ...target,
        headers: { 'content-type': 'application/json', ...(this.token ? { 'x-peaket-internal-token': this.token } : {}) },
        body: JSON.stringify({ appealId: i.appealId, accountId: i.accountId, submittedAt: i.submittedAt }),
        timeoutCapMs: TIMEOUT_MS,
      });
    } catch {
      throw unavailable();
    }
    // 남의 제한과 없는 제한은 ops가 같은 404로 답한다(있는지 알리지 않는다)
    if (res.status === 404) throw new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다', detail: '소명 대상을 찾을 수 없습니다' });
    // 409는 소명 기한이 지났거나 그 계정의 대상이 아니다. 팬 화면이 '잠시 뒤'가 아니라 그대로 안내한다(IR-10)
    if (res.status === 409) throw new ProblemError({ type: 'appeal-state-invalid', status: 409, title: '지금 상태에서는 소명을 낼 수 없습니다' });
    // 접수 시각 모양 오류(ops invalid-time)는 클라이언트 결함이라 팬에게 내용 오류로 돌려준다
    if (res.status === 400 || res.status === 422) throw new ProblemError({ type: 'appeal-content-invalid', status: 422, title: '소명 내용을 확인해 주세요' });
    if (res.status < 200 || res.status > 299) throw unavailable();
    const body = (await res.json().catch(() => ({}))) as { result?: unknown; caseId?: unknown; assigneeId?: unknown };
    const result = typeof body.result === 'string' && accepted.has(body.result as AppealTargetResult['result']) ? (body.result as AppealTargetResult['result']) : 'SUBMITTED';
    return {
      result,
      ...(typeof body.caseId === 'string' && body.caseId !== '' ? { caseId: body.caseId } : {}),
      ...(typeof body.assigneeId === 'string' && body.assigneeId !== '' ? { assigneeId: body.assigneeId } : {}),
    };
  }
}
