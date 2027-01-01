// 생성물: docs/api/avro/peaket/trade/TicketEvent.avsc(scripts/avro-schemas.mjs). 손으로 고치지 않는다.
export const tradeTicketEvent: Readonly<Record<string, unknown>> = {
  "type": "record",
  "name": "TicketEvent",
  "namespace": "peaket.trade",
  "doc": "티켓 사건(발권·양도·폐기·스캔 등). 토픽 trade.tickets, 키 eventId(회차). ticket-svc Outbox에서 나간다.",
  "fields": [
    {
      "name": "ticketId",
      "type": "string"
    },
    {
      "name": "eventId",
      "doc": "회차 ID(ADR-0052)",
      "type": "string"
    },
    {
      "name": "orderId",
      "type": "string"
    },
    {
      "name": "accountId",
      "doc": "보유자 계정 ID. 매표소의 종이 표는 주인 계정이 없어 빈 글이다(ADR-0648). 분석 저장소는 적재 때 가명 처리",
      "type": "string"
    },
    {
      "name": "type",
      "doc": "양도 요청 수명주기와 돌려주기·회수(POL-017, ADR-0046). 다음 넷은 내지 않는다: KEY_REGISTERED·KEY_REVOKED·TRANSFERRED·CANCEL_REQUESTED. 열거 기호는 지우지 않으므로 이름만 남겼다(ADR-0689, avro/README.md §3). ISSUED는 표를 만든 때, REFUNDED는 입장 시작 전의 취소(팬 취소·회차 취소·연기 환급·운영자 취소)로 표가 끝난 때(ADR-0674), VOIDED는 표가 무효가 된 때 표마다 한 번 낸다(입금 오류·발권 막기·매표소의 다시 뽑기와 취소·공연 시작 뒤의 취소, ADR-0062·0670). 입금 오류로 무효가 된 표는 재입금하면 새로 발권한다. EXCHANGED_TO_PAPER는 온라인 표를 현장에서 처음 종이로 바꾼 때 표마다 한 번 내고, 한 번에 바꾼 표는 occurredAt이 같다(다시 뽑기에는 내지 않는다, ADR-0722). 계정 ID만 싣고 연락처는 싣지 않는다",
      "type": {
        "type": "enum",
        "name": "TicketEventType",
        "default": "UNRECOGNIZED",
        "symbols": [
          "UNRECOGNIZED",
          "ISSUED",
          "KEY_REGISTERED",
          "KEY_REVOKED",
          "TRANSFER_OFFERED",
          "TRANSFER_ACCEPTED",
          "TRANSFER_REJECTED",
          "TRANSFER_WITHDRAWN",
          "TRANSFER_EXPIRED",
          "TRANSFERRED",
          "TICKET_RETURNED",
          "TICKET_RECLAIMED",
          "CANCEL_REQUESTED",
          "REFUNDED",
          "VOIDED",
          "ENTRY_SCANNED",
          "SCAN_FLAGGED",
          "SCAN_FLAG_RESOLVED",
          "ENTRY_CLOSED",
          "EXCHANGED_TO_PAPER"
        ]
      }
    },
    {
      "name": "scanId",
      "doc": "ENTRY_SCANNED일 때 단말이 만든 스캔 ID(중복 제거 키)",
      "type": [
        "null",
        "string"
      ],
      "default": null,
      "x-present-when": [
        {
          "type": [
            "ENTRY_SCANNED"
          ]
        }
      ]
    },
    {
      "name": "scanResult",
      "doc": "ENTRY_SCANNED일 때",
      "type": [
        "null",
        {
          "type": "enum",
          "name": "TicketEventScanResult",
          "default": "UNRECOGNIZED",
          "symbols": [
            "UNRECOGNIZED",
            "PASS",
            "REJECT",
            "CHECK"
          ]
        }
      ],
      "default": null,
      "x-present-when": [
        {
          "type": [
            "ENTRY_SCANNED"
          ]
        }
      ]
    },
    {
      "name": "reason",
      "doc": "ENTRY_SCANNED의 거부 사유 코드(offline-gate §6.5)",
      "type": [
        "null",
        "string"
      ],
      "default": null,
      "x-present-when": [
        {
          "type": [
            "ENTRY_SCANNED"
          ],
          "scanResult": [
            "REJECT"
          ]
        }
      ]
    },
    {
      "name": "gateZone",
      "doc": "ENTRY_SCANNED는 스캔한 게이트 구역, SCAN_FLAGGED는 그 표의 게이트 구역",
      "type": [
        "null",
        "string"
      ],
      "default": null,
      "x-present-when": [
        {
          "type": [
            "ENTRY_SCANNED",
            "SCAN_FLAGGED"
          ]
        }
      ]
    },
    {
      "name": "direction",
      "type": [
        "null",
        {
          "type": "enum",
          "name": "TicketEventDirection",
          "default": "UNRECOGNIZED",
          "symbols": [
            "UNRECOGNIZED",
            "IN",
            "OUT"
          ]
        }
      ],
      "default": null,
      "x-present-when": [
        {
          "type": [
            "ENTRY_SCANNED"
          ]
        }
      ]
    },
    {
      "name": "scannedAt",
      "doc": "보정한 스캔 시각",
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
            "ENTRY_SCANNED"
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
      "name": "admission",
      "doc": "초대권의 사건에만 싣는다(ADR-0713, 2026-12-31). 비어 있으면 유료 표다",
      "type": [
        "null",
        {
          "type": "enum",
          "name": "TicketEventAdmission",
          "default": "UNRECOGNIZED",
          "symbols": [
            "UNRECOGNIZED",
            "INVITATION"
          ]
        }
      ],
      "default": null
    }
  ]
};
