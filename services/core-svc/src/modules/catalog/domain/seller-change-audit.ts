// 판매자 정보 변경 결정의 ops 감사 기록 본문과 거절 세기(F-07-9-audit, J-T43 ②④).
// 정본: docs/features/settlement.md §8 '판매자 정보 변경 결정' 행(남기는 칸·남기지 않는 칸)·§12, docs/api/guidelines.md §8.1
// 'ops-svc 감사 기록 받기(core-svc 판매자 정보 변경 결정 …)' 행. 순수 함수만 둔다(바깥 의존은 node:crypto의 createHash뿐).
import { createHash } from 'node:crypto';
import { IDENTITY_REVIEW_FIELDS, sellerChangeInvalid, storedItems, type SellerChangeDecision, type SellerProfileField } from './seller-profile.js';

/** ops 감사 받기의 기록 종류(ops-svc AUDIT_INTAKE_PAYLOADS의 키) */
export const SELLER_CHANGE_AUDIT_RECORD_TYPE = 'SELLER_PROFILE_CHANGE_DECIDED';
/** 이 수만큼 거절되면 영구 실패로 두고 더 보내지 않는다. 값은 정본 guidelines §8.1 같은 행·settlement §12의 3번 [가정] */
export const SELLER_CHANGE_AUDIT_MAX_REFUSALS = 3;
/** relay 재전송 고리의 간격과 한 차례 묶음. 값은 정본 guidelines §8.1 같은 행의 30분·50건 [가정] */
export const SELLER_CHANGE_AUDIT_RETRY_EVERY_MS = 30 * 60_000;
export const SELLER_CHANGE_AUDIT_BATCH = 50;

/** 사건 키. ops `audit_record_intake`의 기본 키라 같은 결정은 감사 체인 한 줄이다 */
export function sellerChangeAuditEventKey(requestId: string): string {
  return `seller-profile-change:${requestId}:decided`;
}

/** 저장된 결정 하나(seller_profile_change의 결정된 행). 감사 본문의 원천이다 */
export interface DecidedSellerChange {
  requestId: string;
  promoterId: string;
  status: SellerChangeDecision;
  /** seller_profile_change.changes 원본(jsonb `{ items, evidenceRef? }`) */
  changes: unknown;
  decidedAt: Date;
  decidedBy: string;
  decisionReason: string;
}

/** ops `POST /internal/v1/ops/audit-records` 본문 */
export interface SellerChangeAuditRecord {
  eventKey: string;
  recordType: typeof SELLER_CHANGE_AUDIT_RECORD_TYPE;
  recordId: string;
  occurredAt: Date;
  payload: {
    promoterId: string;
    actorAccountId: string;
    decision: SellerChangeDecision;
    fields: SellerProfileField[];
    identityReviewRequired: boolean;
    reasonSha256: string;
  };
}

/**
 * 저장된 결정 하나를 감사 본문으로 바꾼다. 같은 행은 늘 같은 본문이다(바로 보내기와 재전송이 바이트까지 같다, J-T43 ⑥).
 * `fields`는 바뀐 칸이 아니라 요청한 칸 이름이다(반려도 무엇을 반려했는지 남긴다). 7항목 값·사유 원문·근거 서류는 싣지 않고
 * 사유는 앞뒤 공백을 뺀 UTF-8의 SHA-256만 싣는다(core 행의 사유가 뒤에 고쳐지면 대조로 찾는다).
 * @throws SellerProfileProblem(422 seller-change-invalid) 저장 값에 아는 칸 이름이 하나도 없을 때
 */
export function sellerChangeAuditRecord(row: DecidedSellerChange): SellerChangeAuditRecord {
  // 저장 때 겹침을 막았어도 옛 행을 믿지 않는다: ops는 겹친 칸 이름을 받지 않는다
  const fields = [...new Set(storedItems(row.changes).map((item) => item.field))];
  if (fields.length === 0) throw sellerChangeInvalid('감사 기록에 실을 변경 항목이 없습니다');
  return {
    eventKey: sellerChangeAuditEventKey(row.requestId),
    recordType: SELLER_CHANGE_AUDIT_RECORD_TYPE,
    recordId: row.requestId,
    occurredAt: row.decidedAt,
    payload: {
      promoterId: row.promoterId,
      actorAccountId: row.decidedBy,
      decision: row.status,
      fields,
      identityReviewRequired: fields.some((field) => IDENTITY_REVIEW_FIELDS.includes(field)),
      reasonSha256: createHash('sha256').update(row.decisionReason.trim(), 'utf8').digest('hex'),
    },
  };
}

/** 거절 한 번 뒤의 거절 수와 영구 실패 여부(3번째 거절에 영구 실패) */
export function nextSellerChangeAuditRefusal(refusedCount: number): { refusedCount: number; failed: boolean } {
  const next = refusedCount + 1;
  return { refusedCount: next, failed: next >= SELLER_CHANGE_AUDIT_MAX_REFUSALS };
}
