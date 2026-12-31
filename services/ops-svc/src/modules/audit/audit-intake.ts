// 다른 서비스의 감사 기록 받기(ADR-0341 결정 7). 내부 경로 POST /internal/v1/ops/audit-records가 {eventKey, recordType, recordId, payload, occurredAt}를 받아
// 행위자 SYSTEM의 감사 기록으로 덧붙인다. 같은 eventKey는 한 번만이다(audit_record_intake 기본 키, 덧붙임과 같은 트랜잭션).
// 받는 recordType은 허용 목록이고 종류마다 payload 칸도 허용 목록이다(목록 밖 칸·개인정보 칸은 400). 첫 값은 SHUFFLE_COMMIT_DISCLOSED(ADR-0232 결정 10), F-07-7이 PAYOUT_ACCOUNT_CHANGED(ADR-0370 결정 5)를,
// F-07-9-audit가 SELLER_PROFILE_CHANGE_DECIDED(core-svc 판매자 정보 변경 결정, settlement §8 '판매자 정보 변경 결정' 행·§13 J-T43)를 더했다.
import { Inject, Injectable } from '@nestjs/common';
import { DATABASE, type Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { appendAuditIn, type AuditChain } from './audit.js';

/** 시스템 행위자의 가명 참조(모든 자리가 0인 UUID, ADR-0340 결정 8) */
const SYSTEM_ACTOR_REF = '00000000-0000-0000-0000-000000000000';

/** 정산 계좌 변경의 결제사별 결과(payment-svc PayoutAgencySyncResult, F-07-7) */
const PAYOUT_AGENCY_RESULTS = ['REGISTERED', 'UPDATED', 'SKIPPED', 'FAILED'] as const;

/**
 * 판매자 정보 7항목의 칸 이름(core-svc SELLER_PROFILE_FIELDS, openapi SellerChangeRequest.changes[].field).
 * 서비스끼리 원본을 가져오지 않으므로 글자로 적는다. core가 칸을 더하면 여기도 함께 더한다(J-T43 ⑤가 일곱을 본다)
 */
const SELLER_PROFILE_FIELDS = ['legalName', 'representative', 'address', 'phone', 'email', 'businessRegNo', 'mailOrderReportNo'] as const;

/** 받는 기록 종류와 payload 칸(다른 묶음이 값을 더한다). 사람을 가리키는 칸은 받지 않는다 */
export const AUDIT_INTAKE_PAYLOADS = {
  // 셔플 커밋 공시(queue-svc, POL-005·ADR-0232 결정 10): 회차, 구간(로비·묶음 번호), 커밋(SHA-256 16진), drand 체인·라운드, 알고리즘 판
  SHUFFLE_COMMIT_DISCLOSED: z
    .object({
      eventId: z.uuid(),
      group: z.union([z.literal('lobby'), z.number().int().positive()]),
      commit: z.string().regex(/^[0-9a-f]{64}$/),
      chain: z.string().min(1).max(64),
      round: z.number().int().nonnegative(),
      algorithm: z.string().min(1).max(32),
    })
    .strict(),
  // 관리 계정 접속기록(F-02-4, docs/security/data-classification.md '관리자 시스템 접속기록').
  // 접속기록 DB access_log의 is_admin=1 줄을 매일 복사해 2년 이상 감사 체인에 둔다. 다른 접수 종류와 달리
  // 접속 일시·IP·User-Agent·관리 계정 ID를 싣는다(법정 접속기록이라 필요하다). 비밀번호·토큰·쿠키·본문 칸은 없다.
  ADMIN_ACCESS_LOG: z
    .object({
      source: z.enum(['gateway', 'identity']),
      accessTs: z.iso.datetime({ offset: true }),
      requestId: z.string().max(200),
      event: z.string().max(32),
      result: z.string().max(32),
      provider: z.string().max(64),
      factors: z.array(z.enum(['password', 'totp', 'passkey'])).max(3),
      failure: z.string().max(32),
      clientIp: z.string().max(64).nullable(),
      userAgent: z.string().max(512),
      adminAccountId: z.uuid().nullable(),
      pod: z.string().max(128),
      seq: z.number().int().nonnegative().nullable(),
      retainUntil: z.iso.datetime({ offset: true }),
    })
    .strict(),
  // 접속기록 보존 만료 파기 기록(F-02-4, docs/security/data-classification.md '백업 보존 상한과 파기').
  // 지우기 전 PLANNED, 지운 뒤 DROPPED, 실패 FAILED. 이미 없는 파티션은 DROPPED+reconciled=true다.
  ACCESS_LOG_PARTITION_PURGE: z
    .object({
      day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      table: z.enum(['access_log', 'access_log_otel']),
      state: z.enum(['PLANNED', 'DROPPED', 'FAILED']),
      rows: z.number().int().nonnegative().nullable(),
      reconciled: z.boolean(),
      reason: z.string().max(200).nullable(),
    })
    .strict(),
  // 정산 계좌 변경 시도(payment-svc payout_account_change, F-07-7 ADR-0370 결정 5, settlement §8 '정산 계좌 변경' 행).
  // 파트너·행위자 ID, 결과 셋, 재인증 요소, 예금주 일치, 두 자리 은행 코드·끝 4자리, 보류 끝, 결제사별 결과만 받는다. 계좌번호·예금주명 칸은 없다(목록 밖이라 400)
  PAYOUT_ACCOUNT_CHANGED: z
    .object({
      promoterId: z.uuid(),
      actorAccountId: z.uuid(),
      result: z.enum(['ACCEPTED', 'HOLDER_MISMATCH', 'AGENCY_FAILED']),
      reauthFactors: z.array(z.enum(['password', 'totp', 'passkey'])).max(3),
      holderMatched: z.boolean(),
      bankCode: z.string().regex(/^[0-9]{2}$/),
      accountLast4: z.string().regex(/^[0-9]{4}$/),
      holdUntil: z.iso.datetime({ offset: true }).nullable(),
      agencies: z
        .object({
          PORTONE: z.enum(PAYOUT_AGENCY_RESULTS),
          TOSS_STANDARD: z.enum(PAYOUT_AGENCY_RESULTS),
          TOSS_ESCROW: z.enum(PAYOUT_AGENCY_RESULTS),
          // 매표소 단말기 상점(ADR-0648). 그 상점의 지급대행을 쓰는 환경만 보낸다
          TOSS_ONSITE: z.enum(PAYOUT_AGENCY_RESULTS).optional(),
        })
        .strict(),
    })
    .strict(),
  // 판매자 정보 변경 결정(core-svc seller_profile_change, F-07-9-audit, settlement §8 '판매자 정보 변경 결정' 행·§13 J-T43 ⑤).
  // 파트너·결정자 계정 ID, 결정 둘, 요청한 칸 이름(1~7개, 겹침 없음), 상호·대표자 변경 여부, 사유의 SHA-256만 받는다.
  // 판매자 7항목 값·사유 원문·근거 서류·바꾼 값 묶음·결정자 역할 칸은 없다(목록 밖이라 400)
  SELLER_PROFILE_CHANGE_DECIDED: z
    .object({
      promoterId: z.uuid(),
      actorAccountId: z.uuid(),
      decision: z.enum(['APPLIED', 'REJECTED']),
      fields: z
        .array(z.enum(SELLER_PROFILE_FIELDS))
        .min(1)
        .max(SELLER_PROFILE_FIELDS.length)
        .refine((fields) => new Set(fields).size === fields.length, '같은 칸 이름이 두 번 있다'),
      identityReviewRequired: z.boolean(),
      reasonSha256: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict(),
  // 판매 승인 뒤 회차 규모 올리기(core-svc event_scale_change, POL-030, ADR-0078). 사유는 운영자가 적은 업무 글이라 운영 명령의 사유처럼 그대로 받는다
  EVENT_SCALE_CHANGED: z
    .object({
      eventId: z.uuid(),
      promoterId: z.uuid(),
      actorAccountId: z.uuid(),
      role: z.enum(['operator', 'commander']),
      fromScale: z.enum(['LARGE', 'MEDIUM', 'SMALL']).nullable(),
      toScale: z.enum(['LARGE', 'MEDIUM']),
      reason: z.string().min(1).max(500),
      intervalException: z.boolean(),
    })
    .strict(),
  // 오픈 미루기(core-svc event_open_delay, ADR-0706)
  EVENT_OPEN_DELAYED: z
    .object({
      eventId: z.uuid(),
      promoterId: z.uuid(),
      actorAccountId: z.uuid(),
      role: z.literal('commander'),
      fromOpenAt: z.iso.datetime(),
      toOpenAt: z.iso.datetime(),
      reason: z.string().min(1).max(500),
      partnerConfirmation: z.string().min(1).max(200),
    })
    .strict(),
  // 추가 오픈의 등록과 취소(core-svc event_extra_open_change, ADR-0707). 까닭은 관제가 취소할 때만 있다
  EVENT_EXTRA_OPEN_CHANGED: z
    .object({
      eventId: z.uuid(),
      promoterId: z.uuid(),
      actorAccountId: z.uuid(),
      role: z.enum(['partner_admin', 'commander']),
      change: z.enum(['SCHEDULED', 'CANCELLED']),
      opensAt: z.iso.datetime(),
      reason: z.string().min(1).max(500).optional(),
    })
    .strict(),
} as const;
export type AuditIntakeRecordType = keyof typeof AUDIT_INTAKE_PAYLOADS;
export const AUDIT_INTAKE_RECORD_TYPES = Object.keys(AUDIT_INTAKE_PAYLOADS) as AuditIntakeRecordType[];

export const AuditRecordIntakeBody = z
  .object({
    eventKey: z.string().min(1).max(200),
    recordType: z.enum(AUDIT_INTAKE_RECORD_TYPES as [AuditIntakeRecordType, ...AuditIntakeRecordType[]]),
    recordId: z.uuid(),
    payload: z.record(z.string(), z.unknown()),
    occurredAt: z.iso.datetime(),
  })
  .strict();
export type AuditRecordIntakeBody = z.output<typeof AuditRecordIntakeBody>;
export const AuditRecordIntakeResponse = z.object({ accepted: z.boolean(), duplicate: z.boolean(), seq: z.number().int() });

/** 받은 기록의 감사 payload: 보낸 값 + 행위자 SYSTEM·보낸 서비스의 사건 키·일어난 시각 */
export function intakeRecordOf(body: AuditRecordIntakeBody, nowMs: number): { recordType: string; recordId: string; payload: Record<string, unknown>; nowMs: number } {
  const payload = AUDIT_INTAKE_PAYLOADS[body.recordType].parse(body.payload);
  return { recordType: body.recordType, recordId: body.recordId, payload: { ...payload, eventKey: body.eventKey, occurredAt: body.occurredAt, actorRef: SYSTEM_ACTOR_REF, actorRole: 'system' }, nowMs };
}

/** 받은 기록을 한 번만 덧붙이는 저장소 */
export interface AuditIntakeStore {
  /** 처음이면 덧붙이고 그 seq, 이미 받은 eventKey면 처음 seq */
  accept(eventKey: string, record: ReturnType<typeof intakeRecordOf>): Promise<{ readonly seq: number; readonly duplicate: boolean }>;
}

@Injectable()
export class DrizzleAuditIntakeStore implements AuditIntakeStore {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  async accept(eventKey: string, record: ReturnType<typeof intakeRecordOf>): Promise<{ seq: number; duplicate: boolean }> {
    return this.database.transaction(async (tx) => {
      // 사건 키 행이 첫 쓰기다: 같은 키가 겹쳐 오면 뒤의 것은 앞의 커밋을 기다렸다가 처음 seq를 읽는다
      const claimed = await tx.execute(sql`
        insert into audit_record_intake (event_key, seq, received_at) values (${eventKey}, 0, ${new Date(record.nowMs)}::timestamptz)
        on conflict (event_key) do nothing returning 1 as claimed`);
      if (claimed.rows.length === 0) {
        const [row] = (await tx.execute(sql`select seq from audit_record_intake where event_key = ${eventKey}`)).rows as { seq: number | string }[];
        return { seq: Number(row?.seq ?? 0), duplicate: true };
      }
      const seq = await appendAuditIn(tx, record);
      await tx.execute(sql`update audit_record_intake set seq = ${seq}::bigint where event_key = ${eventKey}`);
      return { seq, duplicate: false };
    });
  }
}

/**
 * DB 저장소의 짝(memory 조립·단위 시험). 겹쳐 온 받기에도 DB 저장소와 같은 답을 낸다(BAT-355 계획 '잔여 2026-12-03'):
 * 사건 키는 덧붙이기를 기다리기 전에 적어 같은 키의 뒤 요청이 처음 seq를 기다리게 하고(사건 키 행 on conflict와 같은 뜻),
 * 받기끼리는 차례로 덧붙여 덧붙인 직후의 머리 seq가 그 기록의 seq다(DB의 머리 행 잠금과 같은 뜻)
 */
export class MemoryAuditIntakeStore implements AuditIntakeStore {
  readonly #seen = new Map<string, Promise<number>>();
  #tail: Promise<unknown> = Promise.resolve();

  constructor(private readonly chain: AuditChain & { headSeq(): Promise<number> }) {}

  async accept(eventKey: string, record: ReturnType<typeof intakeRecordOf>): Promise<{ seq: number; duplicate: boolean }> {
    const seen = this.#seen.get(eventKey);
    if (seen !== undefined) return { seq: await seen, duplicate: true };
    const appended = this.#tail.then(async () => {
      await this.chain.append(record);
      return this.chain.headSeq();
    });
    this.#tail = appended.catch(() => undefined);
    this.#seen.set(eventKey, appended);
    try {
      return { seq: await appended, duplicate: false };
    } catch (err) {
      // 덧붙이지 못했으면 받지 않은 것이다(DB 저장소는 트랜잭션째 되돌린다). 다음 요청이 다시 덧붙인다
      this.#seen.delete(eventKey);
      throw err;
    }
  }
}
