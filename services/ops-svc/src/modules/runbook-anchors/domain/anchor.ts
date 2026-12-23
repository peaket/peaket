// 비상 런북 앵커(admission-ctrl의 peaket-runbook이 감사 앵커 버킷에 남긴 intent·result 객체)의 모양과 감사 체인에 넣는 기록(ADR-0535, C-T13).
// 이 파일은 저장소·서명·DB를 모른다. 감사 기록에는 사유 글·서명 바이트·받는 쪽 주소·파드 이름·받는 쪽이 보낸 오류 글을 싣지 않는다(원문은 객체의 SHA-256과 판으로 찾는다).
import { z } from 'zod';

export const RUNBOOK_ANCHOR_PREFIX = 'runbook/v1/';
export const RUNBOOK_ANCHOR_INTENT = 'RUNBOOK_ANCHOR_INTENT';
export const RUNBOOK_ANCHOR_RESULT = 'RUNBOOK_ANCHOR_RESULT';
/** 시스템 행위자의 가명 참조(ADR-0340 결정 8). 누가 서명했는지는 signerKeyIds가 가리킨다 */
const SYSTEM_ACTOR_REF = '00000000-0000-0000-0000-000000000000';

export type AnchorType = 'intent' | 'result';

/** 넣지 않은 까닭. 서명 확인의 까닭(bad-signature·expired 등)은 platform의 이름을 그대로 쓴다 */
export type AnchorRejectReason = string;

/** 버킷에 있는 객체 판 하나 */
export interface AnchorVersion {
  readonly objectKey: string;
  readonly versionId: string;
  /** 저장소가 적은 시각(작업이 스스로 적은 시각이 아니다) */
  readonly storedAtMs: number;
}

/** 그 판의 본문과 저장소가 알려 준 보존·체크섬 */
export interface AnchorObject {
  readonly body: Buffer;
  /** 저장소가 쓸 때 확인한 SHA-256(base64) */
  readonly checksumSha256?: string;
  readonly lockMode?: string;
  readonly retainUntilMs?: number;
}

const OBJECT_KEY = /^runbook\/v1\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/(intent|result)\.json$/;

/** 객체 이름에서 명령 ID와 종류를 읽는다. 정한 꼴이 아니면 undefined */
export function anchorNameOf(objectKey: string): { readonly commandId: string; readonly type: AnchorType } | undefined {
  const m = OBJECT_KEY.exec(objectKey);
  return m ? { commandId: m[1]!, type: m[2] as AnchorType } : undefined;
}

const timeMs = z.number().int().nonnegative().max(8_640_000_000_000_000);
const shortText = z.string().max(300);
const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

export const AnchorIntentBody = z
  .object({
    v: z.literal(1),
    type: z.literal('intent'),
    commandId: z.uuid(),
    services: z.array(shortText).min(1).max(10),
    canonicalBundle: z.base64().max(200_000),
    signatures: z.array(z.object({ keyId: shortText, signature: z.base64().max(1_000) }).strict()).max(10),
    issuedAt: timeMs,
    expiresAt: timeMs,
    writtenAtMs: timeMs,
  })
  .strict();
export type AnchorIntentBody = z.output<typeof AnchorIntentBody>;

export const AnchorResultBody = z
  .object({
    v: z.literal(1),
    type: z.literal('result'),
    commandId: z.uuid(),
    /** 이 결과가 어느 묶음의 것인지(정규화한 묶음 바이트의 SHA-256) */
    bundleSha256: sha256Hex,
    outcome: z.enum(['APPLIED', 'REJECTED', 'PARTIAL', 'FAILED']),
    applied: z
      .array(
        z
          .object({ service: shortText, address: shortText, podName: shortText, appliedVersion: z.number().int().nonnegative(), appliedAtMs: timeMs, replayed: z.literal(true).optional() })
          .strict(),
      )
      .max(1_000),
    failed: z.array(z.object({ service: shortText, address: shortText, reason: z.string().max(5_000) }).strict()).max(1_000),
    postReviewRequired: z.boolean(),
    finishedAtMs: timeMs,
  })
  .strict();
export type AnchorResultBody = z.output<typeof AnchorResultBody>;

/** CLI가 쓰는 실패 이름. 콜론 뒤는 받는 쪽이 보낸 글이라 옮기지 않는다 */
const FAILURE_CODES = ['send-deadline', 'rejected', 'conflict', 'unavailable', 'send-failed', 'mismatch'];
const failureCodeOf = (reason: string): string => {
  const code = reason.split(':', 1)[0]!;
  return FAILURE_CODES.includes(code) ? code : 'other';
};

/** 결과의 적용·실패 목록이 결과 이름과 맞는가(적용됐다고 적고 실패가 있거나 빠진 서비스가 있으면 거짓) */
export function outcomeFits(r: AnchorResultBody, services: readonly string[]): boolean {
  if ([...r.applied, ...r.failed].some((x) => !services.includes(x.service))) return false;
  switch (r.outcome) {
    case 'APPLIED':
      return r.failed.length === 0 && services.every((s) => r.applied.some((a) => a.service === s));
    case 'PARTIAL':
      return r.applied.length > 0 && r.failed.length > 0;
    case 'FAILED':
    case 'REJECTED':
      return r.applied.length === 0 && r.failed.length > 0;
  }
}

/** 감사 기록이 가리키는 원본 객체 */
export interface AnchorSource extends AnchorVersion {
  readonly objectSha256: string;
}

export interface AnchorRecord {
  readonly recordType: typeof RUNBOOK_ANCHOR_INTENT | typeof RUNBOOK_ANCHOR_RESULT;
  readonly recordId: string;
  readonly payload: Record<string, unknown>;
  readonly nowMs: number;
}

const iso = (ms: number): string => new Date(ms).toISOString();
const sourceOf = (s: AnchorSource) => ({ objectKey: s.objectKey, versionId: s.versionId, objectSha256: s.objectSha256, storedAt: iso(s.storedAtMs) });
const ACTOR = { actorRef: SYSTEM_ACTOR_REF, actorRole: 'system' } as const;

/** 서명을 확인한 묶음에서 감사 기록에 옮기는 값 */
export interface AnchorBundle {
  readonly commandId: string;
  readonly bundleSha256: string;
  readonly kind: string;
  readonly scope: string;
  readonly version: number;
  readonly issuedAt: number;
  readonly expiresAt: number;
  readonly services: readonly string[];
  readonly approval: string;
}

export function intentRecordOf(source: AnchorSource, bundle: AnchorBundle, signerKeyIds: readonly string[], nowMs: number): AnchorRecord {
  return {
    recordType: RUNBOOK_ANCHOR_INTENT,
    recordId: bundle.commandId,
    payload: {
      ...sourceOf(source),
      bundleSha256: bundle.bundleSha256,
      kind: bundle.kind,
      scope: bundle.scope,
      version: bundle.version,
      issuedAt: iso(bundle.issuedAt),
      expiresAt: iso(bundle.expiresAt),
      services: [...bundle.services].sort(),
      approval: bundle.approval,
      signerKeyIds: [...signerKeyIds].sort(),
      ...ACTOR,
    },
    nowMs,
  };
}

export function resultRecordOf(source: AnchorSource, bundle: AnchorBundle, r: AnchorResultBody, nowMs: number): AnchorRecord {
  const services = [...bundle.services].sort().map((service) => {
    const applied = r.applied.filter((a) => a.service === service);
    const failed = r.failed.filter((f) => f.service === service);
    return { service, applied: applied.length, replayed: applied.filter((a) => a.replayed).length, failed: failed.length, failureCodes: [...new Set(failed.map((f) => failureCodeOf(f.reason)))].sort() };
  });
  return {
    recordType: RUNBOOK_ANCHOR_RESULT,
    recordId: bundle.commandId,
    payload: { ...sourceOf(source), bundleSha256: bundle.bundleSha256, outcome: r.outcome, services, postReviewRequired: r.postReviewRequired, finishedAt: iso(r.finishedAtMs), ...ACTOR },
    nowMs,
  };
}
