// 생성물: docs/api/proto/peaket/payment/v1/partner_todo.proto의 protobufjs JSON 설명자(scripts/proto-descriptors.mjs). 손으로 고치지 않는다.
export const paymentV1Partnertodo: Record<string, unknown> = {
  "nested": {
    "peaket": {
      "nested": {
        "payment": {
          "nested": {
            "v1": {
              "nested": {
                "PartnerTodoQueryService": {
                  "methods": {
                    "GetSettlementDisputeSummary": {
                      "requestType": "GetSettlementDisputeSummaryRequest",
                      "responseType": "GetSettlementDisputeSummaryResponse"
                    }
                  }
                },
                "GetSettlementDisputeSummaryRequest": {
                  "fields": {
                    "promoter_id": {
                      "type": "string",
                      "id": 1
                    }
                  }
                },
                "GetSettlementDisputeSummaryResponse": {
                  "fields": {
                    "due_count": {
                      "type": "int32",
                      "id": 1
                    },
                    "earliest_due_at": {
                      "type": "google.protobuf.Timestamp",
                      "id": 2
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    "google": {
      "nested": {
        "protobuf": {
          "nested": {
            "Timestamp": {
              "fields": {
                "seconds": {
                  "type": "int64",
                  "id": 1
                },
                "nanos": {
                  "type": "int32",
                  "id": 2
                }
              }
            }
          }
        }
      }
    }
  }
};
