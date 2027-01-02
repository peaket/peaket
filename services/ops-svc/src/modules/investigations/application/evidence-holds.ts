// 증거 묶음의 보존: 이유 바꾸기, 끝내기 요청, 다른 사람의 확인.
import { ProblemError } from '@peaket/platform';
import {
  EVIDENCE_RETENTION_AFTER_HOLD_MS,
  holdChangeGuard,
  holdEndConfirmGuard,
  holdEndRequestGuard,
  type EvidenceBundleRecord,
  type EvidenceHoldReason,
} from '../domain/fraud-evidence.js';
import type { IdempotentWrite } from '../domain/ports.js';
import { toProblemError } from './problem-answer.js';
import { replayOf } from './evidence-store-reads.js';
import { bundleView } from './evidence-views.js';
import { custodyInput, withNextCustody, type EvidenceTrail } from './evidence-trail.js';
import type { EvidenceBundlesDeps } from './fraud-evidence.js';

export class EvidenceHolds {
  readonly #trail: EvidenceTrail;

  constructor(private readonly d: Pick<EvidenceBundlesDeps, 'store' | 'now' | 'reauth'>, trail: EvidenceTrail) {
    this.#trail = trail;
  }

  async holdChange(actor: { accountId: string; role: string }, bundleId: string, idem: IdempotentWrite, body: { holdReason: EvidenceHoldReason; basis: string }): Promise<Record<string, unknown>> {
    const replay = await replayOf(this.d.store, idem);
    if (replay) return replay.result as Record<string, unknown>;
    const bundle = await this.d.store.getBundle(bundleId);
    if (!bundle) throw new ProblemError({ type: 'not-found', detail: '증거 묶음을 찾을 수 없습니다' });
    if (!body || typeof body.basis !== 'string') throw new ProblemError({ type: 'invalid-body', detail: '보존 이유와 근거가 필요합니다' });
    try {
      holdChangeGuard({ bundle, holdReason: body.holdReason, basis: body.basis });
    } catch (e) {
      throw toProblemError(e) as Error;
    }
    const nowMs = this.d.now();
    const next: EvidenceBundleRecord = { ...bundle, holdReason: body.holdReason };
    const input = custodyInput(actor.accountId, body.basis, nowMs, 'HOLD_CHANGED');
    const view = bundleView(next, withNextCustody(await this.d.store.listCustody(bundleId), input));
    if (!(await this.#trail.updateWithCustody(next, input, ['BUILDING', 'SEALED'], { idem, result: view }))) throw new ProblemError({ type: 'precondition-failed', detail: '다른 곳에서 먼저 고쳤습니다' });
    await this.#trail.audit('EVIDENCE_HOLD_CHANGED', { bundleId, caseId: bundle.caseId, holdReason: body.holdReason }, nowMs);
    return bundleView(next, await this.d.store.listCustody(bundleId));
  }

  async holdEndRequest(actor: { accountId: string; role: string }, bundleId: string, idem: IdempotentWrite, body: { basis: string }): Promise<Record<string, unknown>> {
    const replay = await replayOf(this.d.store, idem);
    if (replay) return replay.result as Record<string, unknown>;
    const bundle = await this.d.store.getBundle(bundleId);
    if (!bundle) throw new ProblemError({ type: 'not-found', detail: '증거 묶음을 찾을 수 없습니다' });
    if (!body || typeof body.basis !== 'string') throw new ProblemError({ type: 'invalid-body', detail: '근거가 필요합니다' });
    try {
      holdEndRequestGuard({ bundle, requesterId: actor.accountId, basis: body.basis });
    } catch (e) {
      throw toProblemError(e) as Error;
    }
    const nowMs = this.d.now();
    const next: EvidenceBundleRecord = { ...bundle, holdEndRequestedBy: actor.accountId, holdEndRequestedAtMs: nowMs, holdEndBasis: body.basis };
    const input = custodyInput(actor.accountId, body.basis, nowMs, 'HOLD_END_REQUESTED');
    const view = bundleView(next, withNextCustody(await this.d.store.listCustody(bundleId), input));
    if (!(await this.#trail.updateWithCustody(next, input, ['BUILDING', 'SEALED'], { idem, result: view }))) throw new ProblemError({ type: 'precondition-failed', detail: '다른 곳에서 먼저 고쳤습니다' });
    await this.#trail.audit('EVIDENCE_HOLD_END_REQUESTED', { bundleId, caseId: bundle.caseId }, nowMs);
    return bundleView(next, await this.d.store.listCustody(bundleId));
  }

  async holdEndConfirm(
    actor: { accountId: string; role: string; sessionId?: string },
    bundleId: string,
    idem: IdempotentWrite,
    reauthToken: string | undefined,
  ): Promise<{ bundleId: string; caseId: string; holdEndedAt: string; disposeAfter: string }> {
    const replay = await replayOf(this.d.store, idem);
    if (replay) return replay.result as { bundleId: string; caseId: string; holdEndedAt: string; disposeAfter: string };
    const bundle = await this.d.store.getBundle(bundleId);
    if (!bundle) throw new ProblemError({ type: 'not-found', detail: '증거 묶음을 찾을 수 없습니다' });
    try {
      holdEndConfirmGuard({ bundle, confirmerId: actor.accountId, role: actor.role });
    } catch (e) {
      throw toProblemError(e) as Error;
    }
    if (!this.d.reauth || !reauthToken) throw new ProblemError({ type: 'reauth-required', detail: '재인증이 필요합니다' });
    let verified: { accountId: string };
    try {
      verified = await this.d.reauth.verify(reauthToken, { sessionId: actor.sessionId ?? '', act: 'APPROVAL' });
    } catch {
      throw new ProblemError({ type: 'reauth-required', detail: '재인증이 필요합니다' });
    }
    if (verified.accountId !== actor.accountId) throw new ProblemError({ type: 'reauth-required', detail: '재인증이 필요합니다' });
    const nowMs = this.d.now();
    const next: EvidenceBundleRecord = { ...bundle, holdEndConfirmedBy: actor.accountId, holdEndedAtMs: nowMs };
    const result = { bundleId, caseId: bundle.caseId, holdEndedAt: new Date(nowMs).toISOString(), disposeAfter: new Date(nowMs + EVIDENCE_RETENTION_AFTER_HOLD_MS).toISOString() };
    if (!(await this.#trail.updateWithCustody(next, custodyInput(actor.accountId, bundle.holdEndBasis, nowMs, 'HOLD_ENDED'), ['BUILDING', 'SEALED'], { idem, result }))) throw new ProblemError({ type: 'precondition-failed', detail: '다른 곳에서 먼저 고쳤습니다' });
    await this.#trail.audit('EVIDENCE_HOLD_ENDED', { bundleId, caseId: bundle.caseId }, nowMs);
    return result;
  }
}
