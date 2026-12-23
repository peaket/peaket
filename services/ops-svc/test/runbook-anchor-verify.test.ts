// 런북 앵커를 감사 체인에 넣기 전 확인의 경계값(OPS-310, F-02-7, C-T28, ADR-0535 결정 3).
// 실제 KMS·S3·PostgreSQL을 거치는 흐름은 test-int/runbook-anchor-import.int.test.ts가 본다.
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { canonicalizeRunbook, type RunbookOperatorKey } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { checkStoredObject, parseIntent, parseResult, verifyIntent } from '../src/modules/runbook-anchors/application/verify-anchor.js';
import { resultRecordOf, type AnchorResultBody } from '../src/modules/runbook-anchors/domain/anchor.js';

const ID = '0193a000-0000-7000-9000-000000000001';
const ISSUED = Date.parse('2026-12-24T00:00:00.000Z');
const EXPIRES = ISSUED + 5 * 60_000;
const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const KEYS = new Map<string, RunbookOperatorKey>([['op-key-a', { keyId: 'op-key-a', operatorId: 'op-key-a', role: 'commander', key: pair.publicKey }]]);

const control = { v: 1, commandId: ID, kind: 'CONTROL_KIND_SALE_PAUSE', scope: 'PLATFORM', version: ISSUED, reason: '사유', issuedAt: ISSUED, expiresAt: EXPIRES, requests: { 'purchase-svc': { paused: true }, 'queue-svc': { paused: true } } };
const bytes = Buffer.from(canonicalizeRunbook(control));
const intentOf = (change: Record<string, unknown> = {}): Buffer =>
  Buffer.from(
    JSON.stringify({
      v: 1,
      type: 'intent',
      commandId: ID,
      services: ['purchase-svc', 'queue-svc'],
      canonicalBundle: bytes.toString('base64'),
      signatures: [{ keyId: 'op-key-a', signature: sign('sha256', bytes, { key: pair.privateKey, dsaEncoding: 'der' }).toString('base64') }],
      issuedAt: ISSUED,
      expiresAt: EXPIRES,
      writtenAtMs: ISSUED,
      ...change,
    }),
  );
const parsed = () => {
  const r = parseIntent(intentOf(), ID);
  if (!r.ok) throw new Error(r.reason);
  return r.value;
};

describe('C-T28 런북 앵커 확인의 경계값', () => {
  test('C-T28 ⑪ 만료는 저장소가 받은 시각으로 보고, 시계 차이 30초까지만 받는다', () => {
    const at = (ms: number) => verifyIntent(parsed(), KEYS, ms);
    for (const ok of [ISSUED - 30_000, ISSUED, EXPIRES, EXPIRES + 1, EXPIRES + 30_000]) expect(at(ok)).toEqual({ ok: true, value: true });
    expect(at(EXPIRES + 30_001)).toEqual({ ok: false, reason: 'expired' });
    expect(at(ISSUED - 30_001)).toEqual({ ok: false, reason: 'not-yet-valid' });
  });

  test('C-T28 ⑫ 체크섬이 없거나 다르고, 보존이 컴플라이언스 7년이 아니면 받지 않는다', () => {
    const body = Buffer.from('{}');
    const checksumSha256 = createHash('sha256').update(body).digest('base64');
    const stored = Date.parse('2024-02-29T00:00:00.000Z');
    // 달력 7년 뒤는 2031-03-01이고 하루까지 짧아도 받는다
    const edge = Date.parse('2031-02-28T00:00:00.000Z');
    const good = { body, checksumSha256, lockMode: 'COMPLIANCE', retainUntilMs: edge };
    expect(checkStoredObject(good, stored).ok).toBe(true);
    expect(checkStoredObject({ ...good, retainUntilMs: edge - 1 }, stored)).toEqual({ ok: false, reason: 'retention' });
    expect(checkStoredObject({ ...good, lockMode: 'GOVERNANCE' }, stored)).toEqual({ ok: false, reason: 'retention' });
    expect(checkStoredObject({ ...good, body: Buffer.from('{ }') }, stored)).toEqual({ ok: false, reason: 'checksum' });
    expect(checkStoredObject({ body, lockMode: 'COMPLIANCE', retainUntilMs: edge }, stored)).toEqual({ ok: false, reason: 'checksum' });
  });

  test('C-T28 ⑬ 객체 이름·겉 칸이 묶음과 다르거나 모르는 칸이 있으면 받지 않는다', () => {
    expect(parseIntent(intentOf(), '0193a000-0000-7000-9000-000000000002')).toEqual({ ok: false, reason: 'mismatch' });
    expect(parseIntent(intentOf({ services: ['purchase-svc'] }), ID)).toEqual({ ok: false, reason: 'mismatch' });
    expect(parseIntent(intentOf({ expiresAt: EXPIRES + 1 }), ID)).toEqual({ ok: false, reason: 'mismatch' });
    expect(parseIntent(intentOf({ note: 'x' }), ID)).toEqual({ ok: false, reason: 'malformed' });
    expect(parseIntent(Buffer.from('깨진 글'), ID)).toEqual({ ok: false, reason: 'malformed' });
  });

  test('C-T13 ⑩ 결과 이름과 적용·실패 목록이 맞지 않으면 받지 않고, 받는 쪽이 보낸 오류 글은 이름만 옮긴다', () => {
    const { bundle } = parsed();
    const applied = (service: string) => ({ service, address: 'a', podName: 'p', appliedVersion: ISSUED, appliedAtMs: ISSUED });
    const result = (change: Partial<AnchorResultBody>) =>
      parseResult(Buffer.from(JSON.stringify({ v: 1, type: 'result', commandId: ID, bundleSha256: bundle.bundleSha256, outcome: 'APPLIED', applied: bundle.services.map(applied), failed: [], postReviewRequired: true, finishedAtMs: ISSUED, ...change })), bundle);
    expect(result({}).ok).toBe(true);
    // 세 곳 가운데 하나가 빠진 '적용'
    expect(result({ applied: [applied('purchase-svc')] })).toEqual({ ok: false, reason: 'mismatch' });
    expect(result({ applied: [...bundle.services.map(applied), applied('ops-svc')] })).toEqual({ ok: false, reason: 'mismatch' });
    // 한 명이 서명한 판매 정지인데 사후 검토가 필요 없다고 적은 결과
    expect(result({ postReviewRequired: false })).toEqual({ ok: false, reason: 'mismatch' });
    expect(result({ bundleSha256: '0'.repeat(64) })).toEqual({ ok: false, reason: 'bundle-mismatch' });

    const failed = result({ outcome: 'FAILED', applied: [], failed: [{ service: 'queue-svc', address: 'a', reason: 'rejected:token=abc' }, { service: 'queue-svc', address: 'b', reason: 'token=abc' }] });
    if (!failed.ok) throw new Error(failed.reason);
    const record = resultRecordOf({ objectKey: 'k', versionId: 'v', storedAtMs: ISSUED, objectSha256: 'h' }, bundle, failed.value, ISSUED);
    expect(record.payload.services).toEqual([
      { service: 'purchase-svc', applied: 0, replayed: 0, failed: 0, failureCodes: [] },
      { service: 'queue-svc', applied: 0, replayed: 0, failed: 2, failureCodes: ['other', 'rejected'] },
    ]);
  });
});
