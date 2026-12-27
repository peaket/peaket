// 생성물: docs/api/avro/peaket/identity/AdConsentChanged.avsc(scripts/avro-schemas.mjs). 손으로 고치지 않는다.
export const identityAdConsentChanged: Readonly<Record<string, unknown>> = {
  "type": "record",
  "name": "AdConsentChanged",
  "namespace": "peaket.identity",
  "doc": "광고성 정보 수신 동의와 철회. 토픽 identity.ad-consents-changed, 키 accountId. identity-svc가 동의 기록을 바꾼 트랜잭션에서 낸다(정보통신망법 §50⑦, ADR-0618).",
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
      "name": "change",
      "doc": "GRANTED는 광고성 정보 수신에 동의했다. WITHDRAWN은 동의를 철회했거나 수신을 거부했다. RECONFIRM_DUE는 2년마다 하는 동의 확인의 때가 됐다(ADR-0621)",
      "type": {
        "type": "enum",
        "name": "AdConsentChange",
        "default": "UNRECOGNIZED",
        "symbols": [
          "UNRECOGNIZED",
          "GRANTED",
          "WITHDRAWN",
          "RECONFIRM_DUE"
        ]
      }
    },
    {
      "name": "agreedAt",
      "doc": "확인할 동의를 받은 시각",
      "type": [
        "null",
        {
          "type": "long",
          "logicalType": "timestamp-millis"
        }
      ],
      "default": null,
      "x-present-when": [
        {
          "change": [
            "RECONFIRM_DUE"
          ]
        }
      ]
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
