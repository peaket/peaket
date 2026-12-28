// 생성물: docs/api/avro/peaket/identity/VerificationExpiring.avsc(scripts/avro-schemas.mjs). 손으로 고치지 않는다.
export const identityVerificationExpiring: Readonly<Record<string, unknown>> = {
  "type": "record",
  "name": "VerificationExpiring",
  "namespace": "peaket.identity",
  "doc": "휴대폰 본인확인의 유효기간이 곧 끝나는 계정. 토픽 identity.verifications-expiring, 키 accountId. identity-svc가 알린 시각을 적은 트랜잭션에서 낸다(ADR-0631).",
  "fields": [
    {
      "name": "eventKey",
      "doc": "중복 제거 키(ADR-0052). 같은 사건을 다시 보내면 같은 값",
      "type": {
        "type": "string",
        "logicalType": "uuid"
      }
    },
    {
      "name": "accountId",
      "type": {
        "type": "string",
        "logicalType": "uuid"
      }
    },
    {
      "name": "expiresAt",
      "doc": "본인확인의 유효기간이 끝나는 시각",
      "type": {
        "type": "long",
        "logicalType": "timestamp-millis"
      }
    },
    {
      "name": "occurredAt",
      "type": {
        "type": "long",
        "logicalType": "timestamp-millis"
      }
    }
  ]
};
