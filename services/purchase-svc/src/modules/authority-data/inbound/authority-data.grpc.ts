// 받는 층: gRPC peaket.purchase.v1.AuthorityDataService(docs/api/proto/peaket/purchase/v1/authority_data.proto, C-T77, ADR-0430 결정 4·5).
// - 부르는 쪽 확인(감독 결정 S-2 (가)): 처리기 맨 앞에서 늘 본다. 호출자 머리 값이 ops-svc가 아니면, 내부 토큰이 설정된 조립에서 토큰이 없거나 틀리면
//   PERMISSION_DENIED다(어느 쪽이 틀렸는지 알리지 않는다). 그래서 시작 파일의 internal.services 가로채기 목록에 올리지 않는다(올리면 UNAUTHENTICATED가 먼저 난다).
// - 입력 검사 실패는 INVALID_ARGUMENT, DB 문장 시간 초과는 DEADLINE_EXCEEDED, 그 밖의 저장소 오류는 INTERNAL이다(빈 목록·0으로 답하지 않는다).
// - 로그(asvs control-tower 16.2.5): 성공 info { method, dataRequestId, item, rowCount } 또는 { method, dataRequestId, subjectCount, resolvedCount },
//   실패 error { method, dataRequestId, code }(오류 코드·이름만), 거절 warn { method, reason }. 대상자 값·계정 ID·행 값·커서·오류 글은 싣지 않는다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { purchaseV1Authoritydata } from '@peaket/contracts/proto';
import { INTERNAL_GRPC_CALLER_HEADER, verifyInternalGrpcActor } from '@peaket/platform';
import type { AuthorityDataReads } from '../application/authority-data-reads.js';
import {
  AuthorityInputError,
  type AuthorityItem,
  type AuthorityReadOptions,
  AuthorityReadTimeout,
  type AuthoritySubjectKind,
  decodeOrderCursor,
  type OrderRecord,
  orderScopeOf,
  requestIdOf,
  statementBudgetMs,
  subjectsOf,
} from '../domain/authority-data.js';

/** 이 서비스를 부를 수 있는 호출자(ADR-0430 결정 4) */
const ALLOWED_CALLER = 'ops-svc';
const DENIED = '부를 수 없는 호출자다';
const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };

export interface PurchaseAuthorityPackage {
  AuthorityDataService: grpc.ServiceClientConstructor;
}

let pkg: PurchaseAuthorityPackage | undefined;
/** peaket.purchase.v1 AuthorityDataService 설명자(계약 생성물에서 한 번 만든다) */
export function purchaseAuthorityPackage(): PurchaseAuthorityPackage {
  if (!pkg) {
    const def = protoLoader.fromJSON(purchaseV1Authoritydata as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { purchase: { v1: PurchaseAuthorityPackage } } }).peaket.purchase.v1;
  }
  return pkg;
}

/** 로그 포트(시작 파일은 service.logger, 시험은 받아 적는 가짜) */
export interface AuthorityDataLog {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

export interface AuthorityDataHandlerOptions {
  readonly log: AuthorityDataLog;
  /** 내부 gRPC 토큰. 설정된 조립(운영)은 호출자와 함께 토큰도 본다 */
  readonly internalToken?: string;
}

type Req = Record<string, unknown>;
type Method = 'ResolveAuthoritySubjects' | 'CountAuthorityRows' | 'ExtractAuthorityRows';

const ITEMS: Readonly<Record<string, AuthorityItem>> = { AUTHORITY_DATA_ITEM_BOOKINGS: 'BOOKINGS', AUTHORITY_DATA_ITEM_BUYER_INFO: 'BUYER_INFO' };
const KINDS: Readonly<Record<string, AuthoritySubjectKind>> = { AUTHORITY_SUBJECT_KIND_ORDER_NUMBER: 'ORDER_NUMBER' };
/** proto-loader는 정의 밖 enum 번호를 숫자로 넘긴다. 글자 값만 표에서 찾는다 */
const lookup = <T>(table: Readonly<Record<string, T>>, v: unknown): T | undefined => (typeof v === 'string' && Object.hasOwn(table, v) ? table[v] : undefined);

/** proto-loader Timestamp → 마이크로초. 없으면 undefined, 모양이 틀리면 NaN. 0초 0나노는 없음(defaults가 빈 시각을 0으로 채우는 경우) */
function microsOf(v: unknown): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'object') return Number.NaN;
  const o = v as { seconds?: unknown; nanos?: unknown };
  const seconds = typeof o.seconds === 'number' ? o.seconds : Number(o.seconds);
  const nanos = o.nanos === undefined ? 0 : typeof o.nanos === 'number' ? o.nanos : Number(o.nanos);
  if (!Number.isSafeInteger(seconds) || seconds < 0 || !Number.isSafeInteger(nanos) || nanos < 0 || nanos >= 1_000_000_000) return Number.NaN;
  if (seconds === 0 && nanos === 0) return undefined;
  return seconds * 1_000_000 + Math.floor(nanos / 1000);
}

const timestampOf = (us: number) => ({ seconds: Math.floor(us / 1_000_000), nanos: (us % 1_000_000) * 1000 });

/** 행 하나는 그 항목 칸 하나만 채운다(oneof row) */
function orderRowOf(item: AuthorityItem, r: OrderRecord): Record<string, unknown> {
  if (item === 'BOOKINGS') {
    return {
      booking: {
        account_id: r.accountId,
        order_id: r.id,
        booking_no: r.bookingNo ?? '',
        event_id: r.eventId,
        status: r.status,
        amount: { krw: r.amount },
        ordered_at: timestampOf(r.createdAtUs),
      },
    };
  }
  return {
    buyer: {
      account_id: r.accountId,
      order_id: r.id,
      booking_no: r.bookingNo ?? '',
      buyer_name: r.buyerName ?? '',
      buyer_phone: r.buyerPhone ?? '',
      // 탈퇴 회원 보존 표가 아직 없어 늘 거짓이다(docs/data.md §6, ADR-0430 결정 2, F-03-8-canon 감독 결정 C-2 (가))
      retained: false,
    },
  };
}

const SAFE_CODE = /^[A-Za-z0-9_]{1,64}$/;
/** 로그에 실어도 되는 오류 표지: 오류와 그 원인의 코드(SQLSTATE 등), 없으면 오류 이름. 글은 보지 않는다(payment safeErrorCode와 같은 규칙) */
function safeErrorCode(err: unknown): string {
  let e = err as { code?: unknown; cause?: unknown } | null | undefined;
  for (let n = 0; e && n < 4; n++) {
    if (typeof e.code === 'string' && SAFE_CODE.test(e.code)) return e.code;
    e = e.cause as typeof e;
  }
  const name = err instanceof Error ? err.name : '';
  return SAFE_CODE.test(name) ? name : 'UNKNOWN';
}

/** 호출 남은 시간(ms). 데드라인이 없으면 무한 */
function remainingMsOf(call: grpc.ServerUnaryCall<Req, Req>): number {
  const d = call.getDeadline();
  const at = d instanceof Date ? d.getTime() : typeof d === 'number' ? d : Number.POSITIVE_INFINITY;
  return Number.isFinite(at) ? at - Date.now() : Number.POSITIVE_INFINITY;
}

/** 검사를 마친 호출 하나: 요청 ID와, 읽기 선택지를 받아 응답과 건수 로그 칸을 돌려주는 실행 */
interface Prepared {
  readonly dataRequestId: string;
  run(o: AuthorityReadOptions): Promise<{ body: Req; counts: Record<string, unknown> }>;
}

/** 수사기관 자료 원천 처리기 묶음. uc.reads는 유스케이스, o.log는 로그 포트 */
export function authorityDataHandlers(uc: { readonly reads: AuthorityDataReads }, o: AuthorityDataHandlerOptions): grpc.UntypedServiceImplementation {
  const callerAllowed = (md: grpc.Metadata): boolean => {
    if (md.get(INTERNAL_GRPC_CALLER_HEADER)[0] !== ALLOWED_CALLER) return false;
    if (o.internalToken === undefined) return true;
    return verifyInternalGrpcActor(md, o.internalToken, { caller: ALLOWED_CALLER }).ok;
  };

  const unary =
    (method: Method, prepare: (req: Req) => Prepared): grpc.handleUnaryCall<Req, Req> =>
    (call, cb) => {
      if (!callerAllowed(call.metadata ?? new grpc.Metadata())) {
        o.log.warn({ method, reason: 'caller' }, '수사기관 자료 원천: 부를 수 없는 호출자를 거절했다');
        cb({ code: grpc.status.PERMISSION_DENIED, details: DENIED });
        return;
      }
      let prepared: Prepared;
      try {
        prepared = prepare(call.request);
      } catch (err) {
        if (err instanceof AuthorityInputError) {
          o.log.warn({ method, reason: 'invalid-argument' }, '수사기관 자료 원천: 입력이 규칙 밖이다');
          cb({ code: grpc.status.INVALID_ARGUMENT, details: err.message });
        } else {
          o.log.error({ method, code: safeErrorCode(err) }, '수사기관 자료 원천: 요청을 읽지 못했다');
          cb({ code: grpc.status.INTERNAL, details: '자료를 읽지 못했다' });
        }
        return;
      }
      const { dataRequestId } = prepared;
      const statementTimeoutMs = statementBudgetMs(remainingMsOf(call));
      if (statementTimeoutMs === undefined) {
        o.log.error({ method, dataRequestId, code: 'DEADLINE_EXCEEDED' }, '수사기관 자료 원천: 남은 시간이 없어 읽지 않았다');
        cb({ code: grpc.status.DEADLINE_EXCEEDED, details: '시간 안에 처리하지 못했다' });
        return;
      }
      prepared.run({ statementTimeoutMs }).then(
        ({ body, counts }) => {
          o.log.info({ method, dataRequestId, ...counts }, '수사기관 자료 원천 응답');
          cb(null, body);
        },
        (err: unknown) => {
          o.log.error({ method, dataRequestId, code: safeErrorCode(err) }, '수사기관 자료 원천 처리 실패');
          if (err instanceof AuthorityReadTimeout) cb({ code: grpc.status.DEADLINE_EXCEEDED, details: '시간 안에 처리하지 못했다' });
          else cb({ code: grpc.status.INTERNAL, details: '자료를 읽지 못했다' });
        },
      );
    };

  const scopeOf = (req: Req) =>
    orderScopeOf({ item: lookup(ITEMS, req.item), accountIds: req.account_ids, fromUs: microsOf(req.period_from), toUs: microsOf(req.period_to) });

  return {
    ResolveAuthoritySubjects: unary('ResolveAuthoritySubjects', (req) => {
      const dataRequestId = requestIdOf(req.data_request_id);
      const raw = Array.isArray(req.subjects) ? (req.subjects as { kind?: unknown; value?: unknown }[]) : [];
      const subjects = subjectsOf(raw.map((s) => ({ kind: lookup(KINDS, s?.kind), value: s?.value })));
      return {
        dataRequestId,
        run: async (ro) => {
          const resolved = await uc.reads.resolve(subjects, ro);
          return {
            body: { subjects: resolved.map((accountIds, i) => ({ subject_index: i, account_ids: accountIds })) },
            counts: { subjectCount: subjects.length, resolvedCount: resolved.filter((ids) => ids.length > 0).length },
          };
        },
      };
    }),
    CountAuthorityRows: unary('CountAuthorityRows', (req) => {
      const dataRequestId = requestIdOf(req.data_request_id);
      const scope = scopeOf(req);
      return {
        dataRequestId,
        run: async (ro) => {
          const rowCount = await uc.reads.count(scope, ro);
          return { body: { row_count: rowCount }, counts: { item: scope.item, rowCount } };
        },
      };
    }),
    ExtractAuthorityRows: unary('ExtractAuthorityRows', (req) => {
      const dataRequestId = requestIdOf(req.data_request_id);
      const scope = scopeOf(req);
      const cursor = decodeOrderCursor(req.cursor);
      return {
        dataRequestId,
        run: async (ro) => {
          const page = await uc.reads.extract(scope, cursor, ro);
          return { body: { rows: page.rows.map((r) => orderRowOf(scope.item, r)), next_cursor: page.nextCursor }, counts: { item: scope.item, rowCount: page.rows.length } };
        },
      };
    }),
  };
}
