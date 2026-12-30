// 생성물: docs/api/avro/peaket/audit/DataAccessed.avsc(scripts/avro-schemas.mjs). 손으로 고치지 않는다.
export const auditDataAccessed: Readonly<Record<string, unknown>> = {
  "type": "record",
  "name": "DataAccessed",
  "namespace": "peaket.audit",
  "doc": "관리 계정의 개인정보 접근 기록. 토픽 audit.data-accessed, 키 actorAccountId. core-svc export 모듈이 파트너 예매자 명단 보기·내려받기와, shop 모듈이 굿즈 배송지 보기·배송 명단 내려받기와(2026-12-24, ADR-0531) 함께 Outbox로 내고 ops-svc가 admin_data_access와 감사 체인에 쓴다(소유자 결정 2026-11-16 OPEN[43], ADR-0278, 추천 적용 2026-11-16, W8-audit2b).",
  "fields": [
    {
      "name": "eventKey",
      "doc": "중복 제거 키이자 ops admin_data_access.id. 명단·배송지 보기와 배송 명단 내려받기는 새 UUIDv7, 예매자 명단 내려받기는 그 내보내기 ID(core attendee_export.id)",
      "type": {
        "type": "string",
        "logicalType": "uuid"
      }
    },
    {
      "name": "sourceService",
      "doc": "기록을 낸 서비스 이름(core-svc, 초대권 목록은 purchase-svc)",
      "type": "string"
    },
    {
      "name": "actorAccountId",
      "doc": "접근한 관리 계정(파트너 계정 포함). 표시 이름은 싣지 않는다",
      "type": {
        "type": "string",
        "logicalType": "uuid"
      }
    },
    {
      "name": "actorRole",
      "doc": "그때의 역할(예 partner_admin)",
      "type": "string"
    },
    {
      "name": "action",
      "doc": "LIST는 명단 보기 한 페이지, DOWNLOAD는 명단 내려받기 한 번, VIEW_UNMASKED는 가리지 않은 값을 한 건 열기(2026-12-24, ADR-0531)",
      "type": {
        "type": "enum",
        "name": "DataAccessedAction",
        "default": "UNRECOGNIZED",
        "symbols": [
          "UNRECOGNIZED",
          "LIST",
          "DOWNLOAD",
          "VIEW_UNMASKED"
        ]
      }
    },
    {
      "name": "targetKind",
      "doc": "접근한 개인정보의 종류. ATTENDEE_LIST는 파트너 예매자 명단(LIST·DOWNLOAD), SHIPPING_LIST는 파트너 굿즈 배송지(VIEW_UNMASKED·DOWNLOAD, 2026-12-24, ADR-0531), INVITATION_LIST는 파트너 초대권 목록(LIST, 2026-12-31, ADR-0712)",
      "type": {
        "type": "enum",
        "name": "DataAccessedTargetKind",
        "default": "UNRECOGNIZED",
        "symbols": [
          "UNRECOGNIZED",
          "ATTENDEE_LIST",
          "SHIPPING_LIST",
          "INVITATION_LIST"
        ]
      }
    },
    {
      "name": "promoterId",
      "doc": "명단의 파트너",
      "type": [
        "null",
        {
          "type": "string",
          "logicalType": "uuid"
        }
      ],
      "default": null,
      "x-present-when": [
        {
          "targetKind": [
            "ATTENDEE_LIST",
            "SHIPPING_LIST",
            "INVITATION_LIST"
          ]
        }
      ]
    },
    {
      "name": "eventId",
      "doc": "예매자 명단과 초대권 목록의 회차(명단 재현 조건 ①). 굿즈 배송지에는 회차가 없다",
      "type": [
        "null",
        {
          "type": "string",
          "logicalType": "uuid"
        }
      ],
      "default": null,
      "x-present-when": [
        {
          "targetKind": [
            "ATTENDEE_LIST",
            "INVITATION_LIST"
          ]
        }
      ]
    },
    {
      "name": "pageLimit",
      "doc": "명단 보기 요청의 limit(명단 재현 조건 ②)",
      "type": [
        "null",
        "int"
      ],
      "default": null,
      "x-present-when": [
        {
          "action": [
            "LIST"
          ]
        }
      ]
    },
    {
      "name": "cursor",
      "doc": "명단 보기 요청이 받은 cursor 원문. 받은 커서가 있을 때만 싣는다(명단 재현 조건 ②)",
      "type": [
        "null",
        "string"
      ],
      "default": null
    },
    {
      "name": "reason",
      "doc": "내려받기 사유(먼저 적어야 내려받는다)",
      "type": [
        "null",
        "string"
      ],
      "default": null,
      "x-present-when": [
        {
          "action": [
            "DOWNLOAD"
          ]
        }
      ]
    },
    {
      "name": "format",
      "doc": "내려받은 파일 형식",
      "type": [
        "null",
        {
          "type": "enum",
          "name": "DataAccessedFormat",
          "default": "UNRECOGNIZED",
          "symbols": [
            "UNRECOGNIZED",
            "CSV",
            "XLSX",
            "PDF"
          ]
        }
      ],
      "default": null,
      "x-present-when": [
        {
          "action": [
            "DOWNLOAD"
          ]
        }
      ]
    },
    {
      "name": "targetCount",
      "doc": "명단 보기는 그 페이지에 보인 행 수, 내려받기는 파일의 행 수, 배송지 보기는 주문 하나라 1",
      "type": "int"
    },
    {
      "name": "sourceIp",
      "doc": "접속지 정보: 요청의 클라이언트 IP 원문(IPv4 또는 IPv6, docs/features/settlement.md §9 '접속지'). 받는 쪽이 IP 모양인지 다시 본다",
      "type": "string"
    },
    {
      "name": "occurredAt",
      "doc": "접근한 시각(명단 재현 조건 ③)",
      "type": {
        "type": "long",
        "logicalType": "timestamp-millis"
      }
    },
    {
      "name": "orderId",
      "doc": "배송지를 본 굿즈 주문(2026-12-24, ADR-0531)",
      "type": [
        "null",
        {
          "type": "string",
          "logicalType": "uuid"
        }
      ],
      "default": null,
      "x-present-when": [
        {
          "targetKind": [
            "SHIPPING_LIST"
          ],
          "action": [
            "VIEW_UNMASKED"
          ]
        }
      ]
    },
    {
      "name": "itemStatuses",
      "doc": "배송 명단에 담은 항목 상태(명단 재현 조건 ②). 글자 차례로 놓고 겹치지 않는다",
      "type": [
        "null",
        {
          "type": "array",
          "items": "string"
        }
      ],
      "default": null,
      "x-present-when": [
        {
          "targetKind": [
            "SHIPPING_LIST"
          ],
          "action": [
            "DOWNLOAD"
          ]
        }
      ]
    },
    {
      "name": "productId",
      "doc": "배송 명단을 상품으로 걸렀을 때만",
      "type": [
        "null",
        {
          "type": "string",
          "logicalType": "uuid"
        }
      ],
      "default": null
    },
    {
      "name": "orderedFrom",
      "doc": "배송 명단을 주문 날짜(KST) 시작으로 걸렀을 때만",
      "type": [
        "null",
        {
          "type": "int",
          "logicalType": "date"
        }
      ],
      "default": null
    },
    {
      "name": "orderedTo",
      "doc": "배송 명단을 주문 날짜(KST) 끝(그날 포함)으로 걸렀을 때만",
      "type": [
        "null",
        {
          "type": "int",
          "logicalType": "date"
        }
      ],
      "default": null
    }
  ]
};
