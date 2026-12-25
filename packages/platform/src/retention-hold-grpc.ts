// 분쟁·수사 보전 표시(ADR-0586, docs/data.md §6)를 가진 서비스가 ops-svc에서 받는 RetentionHoldService의 처리기.
// purchase·core·ticket의 계약(docs/api/proto/peaket/*/v1/retention_hold.proto)은 대상 종류만 다르다. ops-svc만 부른다: 토큰은 서버 가로채기가 보고, 부르는 쪽은 여기서 본다.
// 응답에는 상태와 ID만 싣는다. 이름·연락처·글은 읽지도 싣지도 않는다.
import * as grpc from '@grpc/grpc-js';
import { INTERNAL_GRPC_CALLER_HEADER } from './internal-grpc.js';

const RETENTION_HOLD_REASONS = ['DISPUTE', 'INVESTIGATION'] as const;
export type RetentionHoldReason = (typeof RETENTION_HOLD_REASONS)[number];
/** SEPARATED는 탈퇴한 회원의 것이라 보존 전용 표로 옮긴 상태다. ERASED는 지울 것이 남지 않은 상태다 */
export type RetentionTargetState = 'NOT_FOUND' | 'ERASED' | 'PRESENT' | 'SEPARATED';

export interface RetentionTarget {
  readonly state: RetentionTargetState;
  readonly targetId: string | null;
  readonly hold: RetentionHoldReason | null;
}

export interface RetentionHolds<K extends string> {
  /** ID나 사람이 읽는 번호로 찾는다 */
  find(kind: K, ref: string): Promise<RetentionTarget>;
  /** 걸거나(사유) 푼다(null). 이미 지웠거나 없는 대상에는 걸지 않고 그 상태를 돌려준다 */
  set(kind: K, targetId: string, hold: RetentionHoldReason | null): Promise<RetentionTarget>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 사람이 읽는 번호. 자유 글이 질의까지 가지 않게 글자를 좁힌다 */
const REF = /^[0-9A-Za-z-]{1,64}$/;
type Req = Record<string, unknown>;
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const reasonName = (r: string | null): string => `RETENTION_HOLD_REASON_${r ?? 'UNSPECIFIED'}`;
const stateName = (s: string): string => `RETENTION_TARGET_STATE_${s}`;

export function retentionHoldHandlers<K extends string>(kinds: readonly K[], holds: RetentionHolds<K>, onError: (method: string, err: unknown) => void): grpc.UntypedServiceImplementation {
  const kindOf = (v: unknown) => kinds.find((k) => text(v) === `RETENTION_TARGET_KIND_${k}`);
  const invalid = (cb: grpc.sendUnaryData<Req>, details: string) => cb({ code: grpc.status.INVALID_ARGUMENT, details });
  const allowed = (call: grpc.ServerUnaryCall<Req, Req>) => call.metadata.get(INTERNAL_GRPC_CALLER_HEADER)[0] === 'ops-svc';
  const denied = (cb: grpc.sendUnaryData<Req>) => cb({ code: grpc.status.PERMISSION_DENIED, details: 'ops-svc만 부른다' });
  const failed = (method: string, cb: grpc.sendUnaryData<Req>) => (err: unknown) => {
    onError(method, err);
    cb({ code: grpc.status.UNAVAILABLE, details: '보전 표시를 처리하지 못했다' });
  };
  return {
    GetRetentionTarget: (call: grpc.ServerUnaryCall<Req, Req>, cb: grpc.sendUnaryData<Req>) => {
      if (!allowed(call)) return denied(cb);
      const kind = kindOf(call.request.kind);
      const ref = text(call.request.ref);
      if (!kind || !REF.test(ref)) return invalid(cb, 'kind나 ref가 올바르지 않다');
      holds.find(kind, ref).then((t) => cb(null, { state: stateName(t.state), target_id: t.targetId ?? '', hold: reasonName(t.hold) }), failed('GetRetentionTarget', cb));
    },
    SetRetentionHold: (call: grpc.ServerUnaryCall<Req, Req>, cb: grpc.sendUnaryData<Req>) => {
      if (!allowed(call)) return denied(cb);
      const kind = kindOf(call.request.kind);
      const targetId = text(call.request.target_id);
      const name = text(call.request.hold);
      const hold = RETENTION_HOLD_REASONS.find((r) => name === reasonName(r)) ?? null;
      // 모르는 사유를 풀기로 읽지 않는다. 풀면 지워질 수 있다
      if (!kind || !UUID.test(targetId) || (hold === null && name !== reasonName(null))) return invalid(cb, 'kind·target_id·hold가 올바르지 않다');
      holds.set(kind, targetId, hold).then((t) => cb(null, { state: stateName(t.state), hold: reasonName(t.hold) }), failed('SetRetentionHold', cb));
    },
  };
}
