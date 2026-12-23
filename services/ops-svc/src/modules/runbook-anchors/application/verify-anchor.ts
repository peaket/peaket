// 감사 체인에 넣기 전의 확인(ADR-0535 결정 3): 저장소의 판(체크섬·보존 잠금)과 서명·만료·묶음 해시.
// 받는 쪽과 같은 platform 확인 함수를 쓴다. 시각은 작업이 적은 값이 아니라 저장소가 객체를 받은 시각으로 본다.
import { createHash } from 'node:crypto';
import { parseRunbookControl, RUNBOOK_CLOCK_SKEW_MS, runbookApprovalOf, type RunbookControlBundle, type RunbookOperatorKey, type RunbookService, verifyRunbookControl } from '@peaket/platform';
import { AnchorIntentBody, AnchorResultBody, outcomeFits, type AnchorBundle, type AnchorObject, type AnchorRejectReason } from '../domain/anchor.js';

/** 보존 기한은 쓴 시각의 달력 7년 뒤다(ADR-0449 결정 3) */
const RETENTION_YEARS = 7;
/** 작업 시계와 저장소 시계의 차이로 보존 기한이 조금 짧아도 받는 폭 [가정] */
const RETENTION_SLACK_MS = 24 * 60 * 60_000;

export type Checked<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: AnchorRejectReason };
const reject = (reason: AnchorRejectReason): { ok: false; reason: AnchorRejectReason } => ({ ok: false, reason });

export const sha256Hex = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

/** 저장소의 판: 체크섬이 본문과 같고, 컴플라이언스 모드로 7년 잠겨 있어야 한다 */
export function checkStoredObject(object: AnchorObject, storedAtMs: number): Checked<{ readonly sha256: string }> {
  const sha256 = sha256Hex(object.body);
  if (object.checksumSha256 === undefined || Buffer.from(object.checksumSha256, 'base64').toString('hex') !== sha256) return reject('checksum');
  const until = new Date(storedAtMs);
  until.setUTCFullYear(until.getUTCFullYear() + RETENTION_YEARS);
  if (object.lockMode !== 'COMPLIANCE' || object.retainUntilMs === undefined || object.retainUntilMs < until.getTime() - RETENTION_SLACK_MS) return reject('retention');
  return { ok: true, value: { sha256 } };
}

const jsonOf = (body: Buffer): unknown => {
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    return undefined;
  }
};

export interface ParsedIntent {
  readonly body: AnchorIntentBody;
  readonly bytes: Buffer;
  readonly control: RunbookControlBundle;
  readonly bundle: AnchorBundle;
}

/** intent의 모양: 객체 이름·겉 칸·정규화한 묶음이 서로 같은 명령을 가리켜야 한다 */
export function parseIntent(raw: Buffer, commandId: string): Checked<ParsedIntent> {
  const parsed = AnchorIntentBody.safeParse(jsonOf(raw));
  if (!parsed.success) return reject('malformed');
  const body = parsed.data;
  const bytes = Buffer.from(body.canonicalBundle, 'base64');
  const inner = parseRunbookControl(bytes);
  if (!inner.ok) return reject(inner.reason);
  const control = inner.bundle;
  const services = Object.keys(control.requests).sort();
  if (body.commandId !== commandId || control.commandId !== commandId || body.issuedAt !== control.issuedAt || body.expiresAt !== control.expiresAt || body.services.join() !== services.join()) return reject('mismatch');
  return {
    ok: true,
    value: {
      body,
      bytes,
      control,
      bundle: {
        commandId,
        bundleSha256: sha256Hex(bytes),
        kind: control.kind,
        scope: control.scope,
        version: control.version,
        issuedAt: control.issuedAt,
        expiresAt: control.expiresAt,
        services,
        approval: runbookApprovalOf(control),
      },
    },
  };
}

/** 서명 수·역할·서로 다른 운영자·만료를 받는 쪽과 같은 규칙으로 본다 */
export function verifyIntent(intent: ParsedIntent, keys: ReadonlyMap<string, RunbookOperatorKey>, storedAtMs: number): Checked<true> {
  const { control, bytes, body } = intent;
  const service = intent.bundle.services[0] as RunbookService;
  // 만료 직전에 확인하고 쓴 묶음은 두 시계의 차이와 쓰기 재시도만큼 늦게 저장될 수 있다
  const nowMs = storedAtMs > control.expiresAt && storedAtMs <= control.expiresAt + RUNBOOK_CLOCK_SKEW_MS ? control.expiresAt : storedAtMs;
  const verified = verifyRunbookControl({
    bundle: control,
    bytes,
    signatures: body.signatures.map((s) => ({ keyId: s.keyId, signature: Buffer.from(s.signature, 'base64') })),
    keys,
    service,
    request: { commandId: control.commandId, kind: control.kind, scope: control.scope, version: control.version, desiredStateJson: JSON.stringify(control.requests[service]) },
    nowMs,
  });
  return verified.ok ? { ok: true, value: true } : reject(verified.reason);
}

/** 결과에는 서명이 없다. 확인한 묶음의 해시와 이어지고, 적은 내용이 그 묶음과 어긋나지 않아야 한다 */
export function parseResult(raw: Buffer, bundle: AnchorBundle): Checked<AnchorResultBody> {
  const parsed = AnchorResultBody.safeParse(jsonOf(raw));
  if (!parsed.success) return reject('malformed');
  const r = parsed.data;
  if (r.commandId !== bundle.commandId || r.bundleSha256 !== bundle.bundleSha256) return reject('bundle-mismatch');
  if (!outcomeFits(r, bundle.services) || r.postReviewRequired !== (bundle.approval === 'ONE_COMMANDER')) return reject('mismatch');
  return { ok: true, value: r };
}
