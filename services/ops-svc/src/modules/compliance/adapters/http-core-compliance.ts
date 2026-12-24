// core-svc 내부 통보 경로 클라이언트(F-07-11). 서비스 사이 공유 토큰을 쓴다.
import type { ExternalHttpClient } from '@peaket/platform';
import type { ComplianceApplyInput, ComplianceApplyResult, ComplianceCore, ComplianceNoticeReport, ComplianceWithdrawInput, ComplianceWithdrawResult } from '../domain/ports.js';

const TIMEOUT_MS = 5_000;

export class HttpCoreCompliance implements ComplianceCore {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  async applyNotice(input: ComplianceApplyInput): Promise<ComplianceApplyResult> {
    const res = await this.client.request({
      method: 'POST',
      path: '/internal/v1/reviews/notice-takedowns',
      headers: { 'content-type': 'application/json', ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}) },
      body: JSON.stringify(input),
      timeoutCapMs: TIMEOUT_MS,
    });
    if (!res.ok) throw new Error(`core-svc notice takedown ${res.status}`);
    // 모양이 다른 응답은 성공으로 넘기지 않는다. 반쪽 값으로 처리하면 조치 결과서가 틀어진다.
    const body = (await res.json()) as Partial<ComplianceApplyResult>;
    if (typeof body.applied !== 'number' || typeof body.skipped !== 'number' || typeof body.deadlineAt !== 'string') throw new Error('core-svc notice takedown 응답 모양이 다르다');
    return { applied: body.applied, skipped: body.skipped, deadlineAt: body.deadlineAt };
  }

  async withdrawNotice(input: ComplianceWithdrawInput): Promise<ComplianceWithdrawResult> {
    const res = await this.client.request({
      method: 'POST',
      path: '/internal/v1/reviews/notice-takedowns/{noticeId}/withdrawal',
      params: { noticeId: input.noticeId },
      headers: { 'content-type': 'application/json', ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}) },
      body: JSON.stringify({ reason: input.reason }),
      timeoutCapMs: TIMEOUT_MS,
    });
    if (!res.ok) throw new Error(`core-svc notice withdrawal ${res.status}`);
    const body = (await res.json()) as Partial<ComplianceWithdrawResult>;
    if (typeof body.restored !== 'number' || typeof body.sameContentRestored !== 'number' || typeof body.fingerprintsCleared !== 'number') throw new Error('core-svc notice withdrawal 응답 모양이 다르다');
    return { restored: body.restored, sameContentRestored: body.sameContentRestored, fingerprintsCleared: body.fingerprintsCleared };
  }

  /** 통보 결과 조회(LCH-160 조치 결과서). 가린 후기가 없으면 core가 404로 답하고 undefined를 돌려준다. 그 밖 실패는 던진다 */
  async noticeReport(noticeId: string): Promise<ComplianceNoticeReport | undefined> {
    const res = await this.client.request({
      method: 'GET',
      path: '/internal/v1/reviews/notice-takedowns/{noticeId}',
      params: { noticeId },
      headers: { ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}) },
      timeoutCapMs: TIMEOUT_MS,
    });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`core-svc notice report ${res.status}`);
    const body = (await res.json()) as Partial<ComplianceNoticeReport>;
    const reviews = Array.isArray(body.reviews) ? body.reviews : undefined;
    const counts = body.counts;
    const rowOk = (r: unknown): r is ComplianceNoticeReport['reviews'][number] => {
      const x = r as Record<string, unknown> | null;
      return (
        typeof x === 'object' &&
        x !== null &&
        typeof x.reviewId === 'string' &&
        (x.reason === 'NOTICE' || x.reason === 'SAME_CONTENT' || x.reason === 'SAME_AUTHOR') &&
        typeof x.fingerprint === 'string' &&
        typeof x.hiddenAt === 'string' &&
        (x.restoredAt === null || typeof x.restoredAt === 'string')
      );
    };
    if (body.noticeId !== noticeId || !reviews || !reviews.every(rowOk) || typeof counts !== 'object' || counts === null) throw new Error('core-svc notice report 응답 모양이 다르다');
    return {
      noticeId,
      reviews: reviews.map((r) => ({ reviewId: r.reviewId, reason: r.reason, fingerprint: r.fingerprint, hiddenAt: r.hiddenAt, restoredAt: r.restoredAt })),
      counts: { notice: counts.notice, sameContent: counts.sameContent, restored: counts.restored, activeSameContent: counts.activeSameContent },
    };
  }
}
