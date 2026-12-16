// 받는 층: gRPC TrustService·TrustLabelService(docs/api/proto/peaket/trust/v1/trust.proto)를 유스케이스에 잇는다.
// ScoreRisk 응답에는 판정·사유 범주·degraded만 싣는다(점수 원값·가중치·기준값·확정 신호 종류는 싣지 않는다, POL-006).
// 부르는 쪽을 queue-svc·identity-svc로 줄이는 메시 허용 정책은 배포 설정(deploy·infra) 몫이며, 배포 단계의 필수 조건이다(ADR-0248).
// ApplyLabel은 PEAKET_INTERNAL_GRPC_TOKEN이 있는 환경에서 내부 토큰과 acted_by 증명으로 호출자 ops-svc를 확인한다(아래 trustLabelServiceHandlers, COV2-01).
// ApplyLabel을 ops-svc로 줄이는 메시 L7 허용 목록도 함께 둔다(docs/features/bot-defense.md §9 '첫 구현', B-T20 ⑩은 BUILD_ORDER HOT-400).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { trustV1Trust } from '@peaket/contracts/proto';
import { verifyInternalGrpcActor } from '@peaket/platform';
import { TrustError } from '../application/trust-error.js';
import { type AppliedVerdict, type Label, type LabelRequest, type LabelResult, type LabelSource, type ReviewBatch, UNKNOWN } from '../domain/labels.js';
import type { BehaviorSummary, ScoreContext, ScoreRequest, ScoreResult, ShuffleMode } from '../domain/types.js';

/**
 * 설명자를 읽는 선택지: 필드 이름은 proto 그대로, enum은 이름, int64는 숫자.
 * defaults false: 보내지 않은 칸을 0으로 채우지 않는다(값 없음과 보낸 0을 구분한다. 행동 요약의 선택 칸이 대표적이다, 낮음-10).
 * proto3에는 칸의 있음·없음 표시가 없어, 부르는 쪽(protobufjs)이 넣은 칸만 보낸다는 동작에 기댄다
 */
const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: false, oneofs: true };

export interface TrustPackage {
  TrustService: grpc.ServiceClientConstructor;
  TrustLabelService: grpc.ServiceClientConstructor;
  /** 판정 근거 조회(evidence.grpc.ts) */
  TrustEvidenceService: grpc.ServiceClientConstructor;
}

let pkg: TrustPackage | undefined;
/** peaket.trust.v1 패키지(계약 설명자에서 한 번 만든다) */
export function trustPackage(): TrustPackage {
  if (!pkg) {
    const def = protoLoader.fromJSON(trustV1Trust as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
    const root = grpc.loadPackageDefinition(def) as unknown as { peaket: { trust: { v1: TrustPackage } } };
    pkg = root.peaket.trust.v1;
  }
  return pkg;
}

type Req = Record<string, unknown>;
const CONTEXT: Record<string, ScoreContext> = {
  SCORE_CONTEXT_LOBBY_ENTRY: 'LOBBY_ENTRY',
  SCORE_CONTEXT_PREVERIFY: 'PREVERIFY',
  SCORE_CONTEXT_LOGIN: 'LOGIN',
  SCORE_CONTEXT_VERIFICATION: 'VERIFICATION',
};
const SHUFFLE: Record<string, ShuffleMode> = { LOBBY_SHUFFLE_ON: 'ON', LOBBY_SHUFFLE_OFF: 'OFF', LOBBY_SHUFFLE_UNSPECIFIED: 'NONE' };
/** 부르는 쪽이 데드라인을 걸지 않았을 때(800ms [가정], docs/features/bot-defense.md §4.6) */
const DEFAULT_DEADLINE_MS = 800;

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const number = (v: unknown): number => (typeof v === 'number' ? v : 0);
const optionalNumber = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);
const object = (v: unknown): Req | undefined => (v && typeof v === 'object' ? (v as Req) : undefined);

function timestampMs(v: unknown): number | undefined {
  const t = object(v);
  if (!t) return undefined;
  return number(t.seconds) * 1000 + Math.floor(number(t.nanos) / 1_000_000);
}

function behaviorOf(v: unknown): BehaviorSummary | undefined {
  const b = object(v);
  if (!b) return undefined;
  return {
    v: number(b.v),
    windowMs: number(b.window_ms),
    pointerMoves: optionalNumber(b.pointer_moves),
    pointerEntropy: optionalNumber(b.pointer_entropy),
    inputIntervalMeanMs: optionalNumber(b.input_interval_mean_ms),
    inputIntervalStdMs: optionalNumber(b.input_interval_std_ms),
    scrollEvents: optionalNumber(b.scroll_events),
    scrollDistancePx: optionalNumber(b.scroll_distance_px),
  };
}

/** Client Hints 머리를 소문자 이름·값 상한으로 줄여 받는다(머리 수와 길이를 묶어 메모리·로그를 지킨다) */
function hintsOf(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, value] of Object.entries(object(v) ?? {}).slice(0, 16)) if (typeof value === 'string') out[k.toLowerCase().slice(0, 64)] = value.slice(0, 256);
  return out;
}

/**
 * 부르는 쪽이 건 데드라인(밀리초). 없으면 기본 800ms를 준다.
 * 사람 확인 서버 호출에도 시간을 남겨야 해서 무한이 아니라 짧은 기본값으로 둔다
 */
function deadlineOf(call: grpc.ServerUnaryCall<Req, object>): number {
  const d = call.getDeadline();
  const at = d instanceof Date ? d.getTime() : typeof d === 'number' ? d : Number.POSITIVE_INFINITY;
  return Number.isFinite(at) ? at : Date.now() + DEFAULT_DEADLINE_MS;
}

function toRequest(call: grpc.ServerUnaryCall<Req, object>): ScoreRequest {
  const r = call.request;
  const context = CONTEXT[text(r.context)];
  if (!context) throw new TrustError('INVALID_ARGUMENT', '판정 맥락이 없다');
  const client = object(r.client) ?? {};
  return {
    context,
    eventId: text(r.event_id),
    pid: text(r.pid),
    accountId: text(r.account_id),
    humanCheckToken: text(r.human_check_token),
    deviceId: text(r.device_id),
    behavior: behaviorOf(r.behavior),
    client: { ip: text(client.ip), userAgent: text(client.user_agent).slice(0, 512), clientHints: hintsOf(client.client_hints), asn: number(client.asn) },
    firstVisitAtMs: timestampMs(r.first_visit_at),
    sessionCreatedAtMs: timestampMs(r.session_created_at),
    shuffle: SHUFFLE[text(r.lobby_shuffle)] ?? 'NONE',
    journeyId: text(r.journey_id),
    deadlineAtMs: deadlineOf(call),
  };
}

const responseOf = (r: ScoreResult): object => ({
  verdict: r.verdict === 'ALLOW' ? 'VERDICT_ALLOW' : 'VERDICT_CHALLENGE',
  ...(r.reason ? { reason: `REASON_CATEGORY_${r.reason}` } : {}),
  degraded: r.degraded,
});

export function trustServiceHandlers(uc: { run(i: ScoreRequest): Promise<ScoreResult> }, onError: (method: string, err: unknown) => void): grpc.UntypedServiceImplementation {
  const ScoreRisk: grpc.handleUnaryCall<Req, object> = (call, cb) => {
    let input: ScoreRequest;
    try {
      input = toRequest(call);
    } catch (err) {
      if (err instanceof TrustError) cb({ code: grpc.status[err.code], details: err.message });
      else cb({ code: grpc.status.INTERNAL, details: '처리하지 못했다' });
      return;
    }
    uc.run(input).then(
      (v) => cb(null, responseOf(v)),
      (err: unknown) => {
        if (err instanceof TrustError) {
          cb({ code: grpc.status[err.code], details: err.message });
          return;
        }
        onError('ScoreRisk', err);
        cb({ code: grpc.status.INTERNAL, details: '처리하지 못했다' });
      },
    );
  };
  return { ScoreRisk };
}

const LABEL_SOURCE: Record<string, LabelSource> = {
  LABEL_SOURCE_SAMPLE_REVIEW: 'SAMPLE_REVIEW',
  LABEL_SOURCE_FRAUD_CONFIRMED: 'FRAUD_CONFIRMED',
  LABEL_SOURCE_APPEAL_ACCEPTED: 'APPEAL_ACCEPTED',
  LABEL_SOURCE_FRAUD_ACTIONED: 'FRAUD_ACTIONED',
  LABEL_SOURCE_FRAUD_APPEAL_ACCEPTED: 'FRAUD_APPEAL_ACCEPTED',
};
const LABEL: Record<string, Label> = { LABEL_BOT: 'BOT', LABEL_HUMAN: 'HUMAN' };
const REVIEW_BATCH: Record<string, ReviewBatch> = { REVIEW_BATCH_PASSED: 'PASSED', REVIEW_BATCH_SHADOW_CHALLENGED: 'SHADOW_CHALLENGED' };
const APPLIED_VERDICT: Record<string, AppliedVerdict | 'BLOCK'> = { VERDICT_ALLOW: 'ALLOW', VERDICT_CHALLENGE: 'CHALLENGE', VERDICT_BLOCK: 'BLOCK' };

/**
 * enum 칸: 보내지 않았거나 0(…_UNSPECIFIED)이면 undefined, 계약의 이름이면 그 값, 그 밖(계약에 없는 번호 등)은 UNKNOWN(검사가 INVALID_ARGUMENT로 막는다).
 * proto3는 0을 보내지 않으므로 UNSPECIFIED와 보내지 않음을 가르지 않는다
 */
function enumOf<T extends string>(map: Record<string, T>, v: unknown): T | typeof UNKNOWN | undefined {
  if (v === undefined || v === null || v === 0) return undefined;
  if (typeof v === 'string' && v.endsWith('_UNSPECIFIED')) return undefined;
  return typeof v === 'string' && Object.hasOwn(map, v) ? map[v]! : UNKNOWN;
}

/** source_version(int64)은 숫자로 읽는다(longs: Number). 안전한 정수가 아니면 검사가 막는다 */
const version = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' && /^-?\d+$/.test(v) ? Number(v) : Number.NaN);

function toLabelRequest(r: Req): LabelRequest {
  return {
    sourceRef: text(r.source_ref),
    sourceVersion: r.source_version === undefined ? 0 : version(r.source_version),
    source: enumOf(LABEL_SOURCE, r.source),
    label: enumOf(LABEL, r.label),
    eventId: text(r.event_id),
    pid: text(r.pid),
    queueEntryId: text(r.queue_entry_id),
    actedBy: text(r.acted_by),
    deviceRef: text(r.device_ref),
    reviewBatch: enumOf(REVIEW_BATCH, r.review_batch),
    appliedVerdict: enumOf(APPLIED_VERDICT, r.applied_verdict),
    verdictEventKey: text(r.verdict_event_key),
  };
}

const labelResponseOf = (r: LabelResult): object => ({ changed: r.changed, block_list: `BLOCK_LIST_CHANGE_${r.blockList}` });

/** TrustLabelService. 업무 오류는 상태 코드로, 예상 못 한 오류는 고정 문구 INTERNAL로 답한다(오류 문구에 받은 값을 싣지 않는다) */
export function trustLabelServiceHandlers(
  uc: { run(i: LabelRequest): Promise<LabelResult> },
  onError: (method: string, err: unknown) => void,
  internalToken?: string,
): grpc.UntypedServiceImplementation {
  const ApplyLabel: grpc.handleUnaryCall<Req, object> = (call, cb) => {
    let input: LabelRequest;
    try {
      input = toLabelRequest(call.request);
    } catch (err) {
      onError('ApplyLabel', err);
      cb({ code: grpc.status.INTERNAL, details: '처리하지 못했다' });
      return;
    }
    // 내부 토큰이 설정된 환경에서는 호출자 신원(ops-svc)과 본문의 acted_by를 토큰 증명으로 묶는다(COV2-01).
    // local·ci처럼 토큰이 없으면 기존 시험·로컬 호출을 그대로 받는다.
    if (internalToken) {
      const verified = verifyInternalGrpcActor(call.metadata, internalToken, { caller: 'ops-svc', actor: input.actedBy });
      if (!verified.ok) {
        cb({ code: grpc.status.PERMISSION_DENIED, details: 'internal caller required' });
        return;
      }
    }
    uc.run(input).then(
      (v) => cb(null, labelResponseOf(v)),
      (err: unknown) => {
        if (err instanceof TrustError) {
          cb({ code: grpc.status[err.code], details: err.message });
          return;
        }
        onError('ApplyLabel', err);
        cb({ code: grpc.status.INTERNAL, details: '처리하지 못했다' });
      },
    );
  };
  return { ApplyLabel };
}
