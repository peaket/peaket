// 생성물: docs/api/avro/peaket/trade/SettlementEvent.avsc(scripts/avro-schemas.mjs). 손으로 고치지 않는다.
export const tradeSettlementEvent: Readonly<Record<string, unknown>> = {
  "type": "record",
  "name": "SettlementEvent",
  "namespace": "peaket.trade",
  "doc": "정산서·지급·미수금 사건. 토픽 trade.settlements, 키 파트너 ID. payment-svc Outbox에서 나간다(ADR-0047).",
  "fields": [
    {
      "name": "promoterId",
      "type": "string"
    },
    {
      "name": "statementId",
      "type": "string"
    },
    {
      "name": "kind",
      "doc": "EVENT는 티켓 회차 정산서, PRODUCT는 굿즈·티켓 연동 부가 상품 상품 정산서(R3 대조 대상 아님, POL-039 ②, 추천 적용 2026-10-14, ADR-0062)",
      "type": {
        "type": "enum",
        "name": "SettlementEventKind",
        "default": "UNRECOGNIZED",
        "symbols": [
          "UNRECOGNIZED",
          "EVENT",
          "PRODUCT"
        ]
      }
    },
    {
      "name": "eventId",
      "doc": "회차. 상품 정산서는 null",
      "type": [
        "null",
        "string"
      ],
      "default": null,
      "x-present-when": [
        {
          "kind": [
            "EVENT"
          ]
        }
      ]
    },
    {
      "name": "pg",
      "type": {
        "type": "enum",
        "name": "SettlementEventPg",
        "default": "UNRECOGNIZED",
        "symbols": [
          "UNRECOGNIZED",
          "TOSS",
          "PORTONE"
        ]
      }
    },
    {
      "name": "pgStore",
      "doc": "토스페이먼츠 결제 상점(토스페이먼츠만)",
      "type": [
        "null",
        {
          "type": "enum",
          "name": "SettlementEventPgStore",
          "default": "UNRECOGNIZED",
          "symbols": [
            "UNRECOGNIZED",
            "STANDARD",
            "ESCROW",
            "ONSITE"
          ]
        }
      ],
      "default": null,
      "x-present-when": [
        {
          "pg": [
            "TOSS"
          ]
        }
      ]
    },
    {
      "name": "periodStart",
      "doc": "상품 정산서의 주 시작(KST)",
      "type": [
        "null",
        {
          "type": "int",
          "logicalType": "date"
        }
      ],
      "default": null,
      "x-present-when": [
        {
          "kind": [
            "PRODUCT"
          ]
        }
      ]
    },
    {
      "name": "periodEnd",
      "doc": "상품 정산서의 주 끝(KST)",
      "type": [
        "null",
        {
          "type": "int",
          "logicalType": "date"
        }
      ],
      "default": null,
      "x-present-when": [
        {
          "kind": [
            "PRODUCT"
          ]
        }
      ]
    },
    {
      "name": "amount",
      "doc": "지급액이나 미수금 금액(원)",
      "type": [
        "null",
        "long"
      ],
      "default": null,
      "x-present-when": [
        {
          "type": [
            "PAYOUT_SCHEDULED",
            "PAYOUT_COMPLETED",
            "PAYOUT_FAILED",
            "PAYOUT_HELD",
            "RECEIVABLE_OPENED",
            "RECEIVABLE_CLOSED"
          ]
        }
      ]
    },
    {
      "name": "salesAmount",
      "doc": "STATEMENT_NOTIFIED 때 판매 대금(원, ADR-0052)",
      "type": [
        "null",
        "long"
      ],
      "default": null,
      "x-present-when": [
        {
          "type": [
            "STATEMENT_NOTIFIED"
          ]
        }
      ]
    },
    {
      "name": "refundAmount",
      "doc": "STATEMENT_NOTIFIED 때 환급(원)",
      "type": [
        "null",
        "long"
      ],
      "default": null,
      "x-present-when": [
        {
          "type": [
            "STATEMENT_NOTIFIED"
          ]
        }
      ]
    },
    {
      "name": "feeAmount",
      "doc": "STATEMENT_NOTIFIED 때 중개수수료(원)",
      "type": [
        "null",
        "long"
      ],
      "default": null,
      "x-present-when": [
        {
          "type": [
            "STATEMENT_NOTIFIED"
          ]
        }
      ]
    },
    {
      "name": "revision",
      "doc": "STATEMENT_NOTIFIED 때 정산서 판본. 다시 계산해 새로 알린 판이면 2 이상이다(settlement §4.1, 추천 적용 2026-10-29)",
      "type": [
        "null",
        "long"
      ],
      "default": null,
      "x-present-when": [
        {
          "type": [
            "STATEMENT_NOTIFIED"
          ]
        }
      ]
    },
    {
      "name": "supersedesId",
      "doc": "STATEMENT_NOTIFIED 때 이 판이 대신한 옛 판의 statementId(첫 판은 null). 새 판의 통지가 옛 판을 대신한다는 것을 이 값으로 알리므로 옛 판이 SUPERSEDED가 되는 사건 종류는 따로 두지 않는다(추천 적용 2026-10-29)",
      "type": [
        "null",
        "string"
      ],
      "default": null
    },
    {
      "name": "type",
      "type": {
        "type": "enum",
        "name": "SettlementEventType",
        "default": "UNRECOGNIZED",
        "symbols": [
          "UNRECOGNIZED",
          "STATEMENT_NOTIFIED",
          "STATEMENT_DISPUTED",
          "STATEMENT_CONFIRMED",
          "STATEMENT_CARRIED_OVER",
          "PAYOUT_SCHEDULED",
          "PAYOUT_COMPLETED",
          "PAYOUT_FAILED",
          "PAYOUT_HELD",
          "RECEIVABLE_OPENED",
          "RECEIVABLE_CLOSED"
        ]
      }
    },
    {
      "name": "occurredAt",
      "type": {
        "type": "long",
        "logicalType": "timestamp-millis"
      }
    },
    {
      "name": "eventKey",
      "doc": "중복 제거 키(ADR-0052). 같은 사건을 다시 보내면 같은 값",
      "type": {
        "type": "string",
        "logicalType": "uuid"
      }
    },
    {
      "name": "noticeReason",
      "doc": "STATEMENT_NOTIFIED 때 알린 까닭(ADR-0517 결정 2). FIRST는 첫 통지, REVISED는 조정이나 다시 계산으로 바뀐 정산서, DISPUTE_DISMISSED는 이의를 기각하고 같은 정산서를 다시 알린 것이다. 이 칸이 없는 옛 사건은 revision이 2 이상이면 REVISED, 아니면 FIRST로 읽는다",
      "type": [
        "null",
        {
          "type": "enum",
          "name": "SettlementEventNoticeReason",
          "default": "UNRECOGNIZED",
          "symbols": [
            "UNRECOGNIZED",
            "FIRST",
            "REVISED",
            "DISPUTE_DISMISSED"
          ]
        }
      ],
      "default": null,
      "x-present-when": [
        {
          "type": [
            "STATEMENT_NOTIFIED"
          ]
        }
      ]
    },
    {
      "name": "payoutAmount",
      "doc": "STATEMENT_NOTIFIED 때 지급액(원, 0 아래면 미수금). 파트너 웹훅 statement.notified에 싣는다(ADR-0564, 2026-12-25). 이 칸이 없는 옛 사건은 웹훅을 만들지 않는다",
      "type": [
        "null",
        "long"
      ],
      "default": null,
      "x-present-when": [
        {
          "type": [
            "STATEMENT_NOTIFIED"
          ]
        }
      ]
    },
    {
      "name": "disputeDueAt",
      "doc": "STATEMENT_NOTIFIED 때 이의 기한(ADR-0564, 2026-12-25). payoutAmount와 함께 싣는다",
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
          "type": [
            "STATEMENT_NOTIFIED"
          ]
        }
      ]
    },
    {
      "name": "holdReason",
      "doc": "지급을 보류한 까닭. 보류 상태(HELD)로 간 PAYOUT_HELD에만 싣는다(ADR-0682)",
      "type": [
        "null",
        {
          "type": "enum",
          "name": "SettlementEventHoldReason",
          "default": "UNRECOGNIZED",
          "symbols": [
            "UNRECOGNIZED",
            "KYC",
            "ACCOUNT_CHANGE",
            "BALANCE",
            "ACCOUNT_MISMATCH",
            "SALE_SUSPENDED",
            "RECALCULATION"
          ]
        }
      ],
      "default": null
    },
    {
      "name": "postponedTo",
      "doc": "자동 전송 마감을 넘겨 지급일을 미룬 PAYOUT_HELD의 새 지급일(KST). 사람의 승인이 늦어 미룬 것에는 싣지 않는다(그 알림은 ops-svc가 보낸다, ADR-0682)",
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
