// 생성물: docs/api/avro/peaket/support/CaseRequested.avsc(scripts/avro-schemas.mjs). 손으로 고치지 않는다.
export const supportCaseRequested: Readonly<Record<string, unknown>> = {
  "type": "record",
  "name": "CaseRequested",
  "namespace": "peaket.support",
  "doc": "CS 처리함 건 요청. 토픽 support.cases-requested, 키 sourceId. core-svc support·review 모듈의 Outbox에서 나간다(ADR-0066). 봇 판정 이의 제기(VERIFICATION_APPEAL)는 DB가 없는 queue-svc가 Outbox 없이 바로 낸다(추천 적용 2026-10-30, docs/features/bot-defense.md §12, ADR-0156 결정 14).",
  "fields": [
    {
      "name": "eventKey",
      "doc": "중복 제거 키. 같은 사건을 다시 보내면 같은 값",
      "type": {
        "type": "string",
        "logicalType": "uuid"
      }
    },
    {
      "name": "kind",
      "doc": "CsCase 종류(data.md cs_case). VERIFICATION_APPEAL은 queue-svc가 내는 봇 판정 이의 제기(설명 요구·재검토 신청)다(추천 적용 2026-10-30, docs/features/bot-defense.md §12). APPEAL은 core-svc support 모듈이 내는 소명(예매 제한·양도 회수 대상 팬의 사정 설명, openapi POST /v1/appeals)이다(추천 적용 2026-10-30, docs/features/transfer-refund.md §7.1). REFUND_FAILED·FLAGGED·REFUND_ACCOUNT_PENDING·COMPENSATION_PENDING·SCANNER_UNREPORTED는 asyncapi 열거와 맞추려 끝에 더했다(추천 적용 2026-11-23, ADR-0364 결정 4). TICKET_NOT_ISSUED·CHARGED_ON_CLOSED_ORDER는 purchase-svc가 내는 결제 뒤 미발권·닫힌 주문 과금 건이고 같은 까닭으로 끝에 더했다(sourceId = 주문 ID, ADR-0400). KOPIS_REPORT_FAILED는 공연예술통합전산망 1일 전송이 다음 날까지 실패한 건이다(sourceId = reportDate:eventId, category REPORT_OVERDUE, 기한 없음, F-07-16 G-2)",
      "type": {
        "type": "enum",
        "name": "CaseRequestedKind",
        "default": "UNRECOGNIZED",
        "symbols": [
          "UNRECOGNIZED",
          "INQUIRY",
          "DISPUTE",
          "MINOR_CONTRACT_CANCEL",
          "CONTENT_REPORT",
          "RIGHTS_REQUEST",
          "VERIFICATION_APPEAL",
          "APPEAL",
          "REFUND_FAILED",
          "FLAGGED",
          "REFUND_ACCOUNT_PENDING",
          "COMPENSATION_PENDING",
          "SCANNER_UNREPORTED",
          "TICKET_NOT_ISSUED",
          "CHARGED_ON_CLOSED_ORDER",
          "KOPIS_REPORT_FAILED"
        ]
      }
    },
    {
      "name": "sourceId",
      "doc": "문의 ID(inquiryId), 신고 대상 후기 ID(reviewId), 이의 ID(appealId, queue-svc가 접수 때 만든다), 또는 소명 ID(core DB appeal.id, support 모듈이 만든다)",
      "type": "string"
    },
    {
      "name": "category",
      "doc": "문의 유형 코드, 신고 사유 코드(SCALPING·MACRO·ABUSE·RIGHTS·ILLEGAL_FILMING·SPAM·OFF_TOPIC·OTHER), 이의 제기면 격리 때 이용자에게 보인 사유 범주(trust.proto ReasonCategory 이름, 예 REASON_CATEGORY_DEVICE_HISTORY), 또는 소명이면 대상 종류(RESTRICTION·RECLAIM·FRAUD_CASE(부정 예매 소명, 추천 적용 2026-10-31, ADR-0171)). 소명의 대상 ID·계정·본문은 싣지 않고 ops-svc가 support 모듈 내부 API로 읽는다(문의와 같다)",
      "type": "string"
    },
    {
      "name": "followUp",
      "doc": "추가 문의면 true(기존 건을 다시 처리 중으로)",
      "type": "boolean",
      "default": false
    },
    {
      "name": "hold",
      "doc": "불법 촬영물 신고로 후기를 바로 가렸으면 true(FILMING_HOLD, POL-044)",
      "type": "boolean",
      "default": false
    },
    {
      "name": "createdAt",
      "type": {
        "type": "long",
        "logicalType": "timestamp-millis"
      }
    },
    {
      "name": "dueBaseAt",
      "doc": "기한을 세는 시작 시각. 없으면 createdAt. '회차 취소 확정 뒤'로 세는 건(일괄 환불 실패·배상 대기)은 확정 시각을 싣는다(추천 적용 2026-11-23, ADR-0364 결정 2)",
      "type": [
        "null",
        {
          "type": "long",
          "logicalType": "timestamp-millis"
        }
      ],
      "default": null
    },
    {
      "name": "eventId",
      "doc": "그 건이 난 회차. 공연 리포트의 CS 건수가 쓴다. 보내는 쪽이 모르면 싣지 않는다(계정 전체의 일, 회차와 무관한 문의, 정산 묶음, ADR-0726)",
      "type": [
        "null",
        {
          "type": "string",
          "logicalType": "uuid"
        }
      ],
      "default": null
    }
  ]
};
