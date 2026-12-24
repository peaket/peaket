// 생성물: docs/api/avro/peaket/audit/DataErased.avsc(scripts/avro-schemas.mjs). 손으로 고치지 않는다.
export const auditDataErased: Readonly<Record<string, unknown>> = {
  "type": "record",
  "name": "DataErased",
  "namespace": "peaket.audit",
  "doc": "개인정보 파기 기록. 토픽 audit.data-erased, 키 '서비스:대상'. 서비스가 탈퇴나 보존 만료로 개인정보를 지우는 트랜잭션의 Outbox로 낸다. 원문은 싣지 않는다(소유자 결정 2026-12-24 D24-17, ADR-0555).",
  "fields": [
    {
      "name": "eventKey",
      "doc": "중복 제거 키이자 ops erasure_record.event_key. 파티션째 지우기는 같은 파티션이면 같은 값",
      "type": {
        "type": "string",
        "logicalType": "uuid"
      }
    },
    {
      "name": "service",
      "doc": "지운 서비스 이름(예 identity-svc)",
      "type": "string"
    },
    {
      "name": "target",
      "doc": "다시 지울 수 있는 대상 이름(packages/platform/src/erasure.ts ERASURE_TARGETS)",
      "type": "string"
    },
    {
      "name": "basis",
      "doc": "지운 까닭. 탈퇴 또는 보존 기간 만료",
      "type": {
        "type": "enum",
        "name": "DataErasedBasis",
        "default": "UNRECOGNIZED",
        "symbols": [
          "UNRECOGNIZED",
          "WITHDRAWAL",
          "RETENTION_EXPIRED"
        ]
      }
    },
    {
      "name": "refKind",
      "doc": "refs의 종류. 계정 ID, 행 ID, 파티션 이름",
      "type": {
        "type": "enum",
        "name": "DataErasedRefKind",
        "default": "UNRECOGNIZED",
        "symbols": [
          "UNRECOGNIZED",
          "ACCOUNT",
          "ROW",
          "PARTITION"
        ]
      }
    },
    {
      "name": "refs",
      "doc": "지운 대상의 내부 ID나 파티션 이름. 1~1000개(asyncapi minItems·maxItems, Avro에는 없어 받는 쪽이 본다)",
      "type": {
        "type": "array",
        "items": "string"
      }
    },
    {
      "name": "tables",
      "doc": "지운 표와 방식",
      "type": {
        "type": "array",
        "items": {
          "type": "record",
          "name": "DataErasedTable",
          "fields": [
            {
              "name": "table",
              "doc": "표 이름",
              "type": "string"
            },
            {
              "name": "method",
              "doc": "DELETE는 행 지우기, CLEAR는 행을 남기고 개인정보 칸 비우기, DROP_PARTITION은 파티션째 지우기",
              "type": {
                "type": "enum",
                "name": "DataErasedMethod",
                "default": "UNRECOGNIZED",
                "symbols": [
                  "UNRECOGNIZED",
                  "DELETE",
                  "CLEAR",
                  "DROP_PARTITION"
                ]
              }
            }
          ]
        }
      }
    },
    {
      "name": "erasedAt",
      "doc": "지운 시각",
      "type": {
        "type": "long",
        "logicalType": "timestamp-millis"
      }
    }
  ]
};
