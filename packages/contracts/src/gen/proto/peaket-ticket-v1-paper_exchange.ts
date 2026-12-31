// 생성물: docs/api/proto/peaket/ticket/v1/paper_exchange.proto의 protobufjs JSON 설명자(scripts/proto-descriptors.mjs). 손으로 고치지 않는다.
export const ticketV1Paperexchange: Record<string, unknown> = {
  "nested": {
    "peaket": {
      "nested": {
        "ticket": {
          "nested": {
            "v1": {
              "nested": {
                "PaperExchangeService": {
                  "methods": {
                    "ListExchangeableTickets": {
                      "requestType": "ListExchangeableTicketsRequest",
                      "responseType": "ListExchangeableTicketsResponse"
                    },
                    "ExchangeForPaper": {
                      "requestType": "ExchangeForPaperRequest",
                      "responseType": "ExchangeForPaperResponse"
                    },
                    "ConfirmPaperPrint": {
                      "requestType": "ConfirmPaperPrintRequest",
                      "responseType": "ConfirmPaperPrintResponse"
                    }
                  }
                },
                "PaperExchangeState": {
                  "values": {
                    "PAPER_EXCHANGE_STATE_UNSPECIFIED": 0,
                    "PAPER_EXCHANGE_STATE_READY": 1,
                    "PAPER_EXCHANGE_STATE_PRINTING": 2,
                    "PAPER_EXCHANGE_STATE_ON_PAPER": 3,
                    "PAPER_EXCHANGE_STATE_ENTERED": 4,
                    "PAPER_EXCHANGE_STATE_TRANSFER_PENDING": 5,
                    "PAPER_EXCHANGE_STATE_TRANSFERRED": 6,
                    "PAPER_EXCHANGE_STATE_ENDED": 7
                  }
                },
                "ExchangeableTicket": {
                  "fields": {
                    "ticket_id": {
                      "type": "string",
                      "id": 1
                    },
                    "seat_id": {
                      "type": "string",
                      "id": 2
                    },
                    "seat_label": {
                      "type": "string",
                      "id": 3
                    },
                    "gate_zone": {
                      "type": "string",
                      "id": 4
                    },
                    "state": {
                      "type": "PaperExchangeState",
                      "id": 5
                    }
                  }
                },
                "ListExchangeableTicketsRequest": {
                  "fields": {
                    "order_id": {
                      "type": "string",
                      "id": 1
                    },
                    "event_id": {
                      "type": "string",
                      "id": 2
                    }
                  }
                },
                "ListExchangeableTicketsResponse": {
                  "fields": {
                    "tickets": {
                      "rule": "repeated",
                      "type": "ExchangeableTicket",
                      "id": 1
                    }
                  }
                },
                "ExchangeForPaperRequest": {
                  "fields": {
                    "order_id": {
                      "type": "string",
                      "id": 1
                    },
                    "event_id": {
                      "type": "string",
                      "id": 2
                    },
                    "ticket_ids": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 3
                    },
                    "staff_account_id": {
                      "type": "string",
                      "id": 4
                    },
                    "scanner_device_id": {
                      "type": "string",
                      "id": 5
                    },
                    "reissue_reason": {
                      "type": "string",
                      "id": 6
                    }
                  }
                },
                "ExchangedTicket": {
                  "fields": {
                    "ticket_id": {
                      "type": "string",
                      "id": 1
                    },
                    "seat_id": {
                      "type": "string",
                      "id": 2
                    },
                    "seat_label": {
                      "type": "string",
                      "id": 3
                    },
                    "gate_zone": {
                      "type": "string",
                      "id": 4
                    },
                    "paper_qr": {
                      "type": "string",
                      "id": 5
                    }
                  }
                },
                "ExchangeForPaperResponse": {
                  "fields": {
                    "tickets": {
                      "rule": "repeated",
                      "type": "ExchangedTicket",
                      "id": 1
                    },
                    "blocked": {
                      "rule": "repeated",
                      "type": "ExchangeableTicket",
                      "id": 2
                    }
                  }
                },
                "ConfirmPaperPrintRequest": {
                  "fields": {
                    "event_id": {
                      "type": "string",
                      "id": 1
                    },
                    "ticket_ids": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 2
                    },
                    "staff_account_id": {
                      "type": "string",
                      "id": 3
                    },
                    "scanner_device_id": {
                      "type": "string",
                      "id": 4
                    }
                  }
                },
                "ConfirmPaperPrintResponse": {
                  "fields": {
                    "confirmed": {
                      "type": "int32",
                      "id": 1
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
};
