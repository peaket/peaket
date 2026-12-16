// 받는 층: gRPC BookingRestrictionService(purchase account.proto, docs/features/payment.md §2, Q-T59).
// 부르는 쪽은 ops-svc만이다. 메시 웨이포인트의 L7 허용 목록에 더해, 내부 gRPC 토큰을 둔 조립은 토큰과 호출자 ops-svc도 확인한다(Q-T59 ⑥).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { purchaseV1Account } from '@peaket/contracts/proto';
import { verifyInternalGrpcActor } from '@peaket/platform';
import { OrderSeatStoreUnavailable, type BookingRestrictionApply, type BookingRestrictions } from '../domain/ports.js';

export interface BookingRestrictionPackage {
  BookingRestrictionService: grpc.ServiceClientConstructor;
}
/** 설명자를 읽는 선택지: 필드 이름은 proto 그대로(keepCase), int64는 숫자, enum은 이름으로 받는다 */
const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
let pkg: BookingRestrictionPackage | undefined;
/** purchase/v1 account 설명자에서 BookingRestrictionService를 꺼낸다(처음 한 번만 읽는다) */
export function bookingRestrictionPackage(): BookingRestrictionPackage {
  if (!pkg) {
    const def = protoLoader.fromJSON(purchaseV1Account as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { purchase: { v1: BookingRestrictionPackage } } }).peaket.purchase.v1;
  }
  return pkg;
}

type Req = Record<string, unknown>;
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const int = (v: unknown): number => (typeof v === 'number' ? v : Number.NaN);
const STATE: Readonly<Record<string, BookingRestrictionApply['state']>> = {
  BOOKING_RESTRICTION_STATE_ACTIVE: 'ACTIVE',
  BOOKING_RESTRICTION_STATE_LIFTED: 'LIFTED',
};
const ACCOUNT_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * protobuf Timestamp{seconds, nanos} → epoch ms.
 * 칸이 없으면 undefined(끝 시각 없는 제한)이고, 모양이 틀리면 NaN이다(부르는 쪽 parse가 요청 거절로 바꾼다).
 * 숫자 글과 수 모두 받는다(설명자 선택지에 따라 int64가 글로 올 수 있다).
 */
function timestampMs(v: unknown): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'object') return Number.NaN;
  const o = v as { seconds?: unknown; nanos?: unknown };
  const seconds = typeof o.seconds === 'number' ? o.seconds : Number(o.seconds);
  const nanos = o.nanos === undefined ? 0 : typeof o.nanos === 'number' ? o.nanos : Number(o.nanos);
  if (!Number.isSafeInteger(seconds) || seconds < 0) return Number.NaN;
  if (!Number.isSafeInteger(nanos) || nanos < 0 || nanos >= 1_000_000_000) return Number.NaN;
  return seconds * 1000 + Math.floor(nanos / 1_000_000);
}

/**
 * 요청을 저장소가 받는 모양으로 바꾼다. 부르는 쪽(ops-svc)이 보낸 값이라도 그대로 믿지 않는다:
 * 계정 ID·제한 ID·판·상태가 규칙에 맞지 않으면 RangeError로 거절해 저장소까지 가지 않게 한다.
 */
function parse(r: Req): BookingRestrictionApply {
  const state = STATE[text(r.state)];
  const accountId = text(r.account_id);
  const restrictionId = text(r.restriction_id);
  const version = int(r.version);
  const untilMs = timestampMs(r.ends_at);
  if (!state || !ACCOUNT_UUID.test(accountId) || restrictionId === '' || !Number.isSafeInteger(version) || version < 1) throw new RangeError('요청 모양이 틀렸다');
  if (untilMs !== undefined && (!Number.isSafeInteger(untilMs) || untilMs < 0)) throw new RangeError('끝 시각이 틀렸다');
  return { accountId, restrictionId, state, version, ...(untilMs !== undefined ? { untilMs } : {}) };
}

/**
 * SetBookingRestriction 처리기를 만든다.
 * 내부 토큰을 둔 조립(o.internalToken)에서는 토큰과 호출자(ops-svc)를 먼저 본다: 본문 검사보다 앞이라
 * 권한 없는 호출이 요청 모양·까닭을 알아내지 못한다.
 * 저장소의 일시 장애는 UNAVAILABLE(다시 보내면 되는 실패), 그 밖은 INTERNAL로 답한다.
 */
export function bookingRestrictionHandlers(
  store: Pick<BookingRestrictions, 'apply'>,
  onError: (method: string, err: unknown) => void,
  o?: { readonly internalToken?: string },
): grpc.UntypedServiceImplementation {
  const SetBookingRestriction: grpc.handleUnaryCall<Req, object> = (call, cb) => {
    if (o?.internalToken && !verifyInternalGrpcActor(call.metadata, o.internalToken, { caller: 'ops-svc' }).ok) {
      cb({ code: grpc.status.PERMISSION_DENIED, details: '부를 수 없는 호출자다' });
      return;
    }
    let input: BookingRestrictionApply;
    try {
      input = parse(call.request);
    } catch {
      cb({ code: grpc.status.INVALID_ARGUMENT, details: '요청 모양이 틀렸다' });
      return;
    }
    store.apply(input).then(
      (x) => cb(null, { changed: x.changed }),
      (err: unknown) => {
        if (err instanceof OrderSeatStoreUnavailable) return cb({ code: grpc.status.UNAVAILABLE, details: '지금 처리할 수 없다' });
        onError('SetBookingRestriction', err);
        cb({ code: grpc.status.INTERNAL, details: '처리하지 못했다' });
      },
    );
  };
  return { SetBookingRestriction };
}
