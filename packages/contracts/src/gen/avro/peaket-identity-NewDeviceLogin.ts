// 생성물: docs/api/avro/peaket/identity/NewDeviceLogin.avsc(scripts/avro-schemas.mjs). 손으로 고치지 않는다.
export const identityNewDeviceLogin: Readonly<Record<string, unknown>> = {
  "type": "record",
  "name": "NewDeviceLogin",
  "namespace": "peaket.identity",
  "doc": "팬 계정의 새 기기 로그인. 토픽 identity.new-device-logins, 키 accountId. identity-svc가 세션을 만든 트랜잭션에서 낸다(POL-019, ADR-0001, ASVS 6.3.5).",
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
      "name": "deviceLabel",
      "doc": "화면용 기기 이름('Chrome · Windows'). 브라우저 정보로 이름을 정하지 못하면 null",
      "type": [
        "null",
        "string"
      ],
      "default": null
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
