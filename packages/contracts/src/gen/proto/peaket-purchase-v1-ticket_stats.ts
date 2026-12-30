// 생성물: docs/api/proto/peaket/purchase/v1/ticket_stats.proto의 protobufjs JSON 설명자(scripts/proto-descriptors.mjs). 손으로 고치지 않는다.
export const purchaseV1Ticketstats: Record<string, unknown> = {
  "nested": {
    "peaket": {
      "nested": {
        "purchase": {
          "nested": {
            "v1": {
              "nested": {
                "TicketStatsService": {
                  "methods": {
                    "GetDailyTicketCounts": {
                      "requestType": "GetDailyTicketCountsRequest",
                      "responseType": "GetDailyTicketCountsResponse"
                    }
                  }
                },
                "GetDailyTicketCountsRequest": {
                  "fields": {
                    "report_date": {
                      "type": "string",
                      "id": 1
                    }
                  }
                },
                "DailyTicketCount": {
                  "fields": {
                    "event_id": {
                      "type": "string",
                      "id": 1
                    },
                    "sold_count": {
                      "type": "int64",
                      "id": 2
                    },
                    "refunded_count": {
                      "type": "int64",
                      "id": 3
                    },
                    "invitation_issued_count": {
                      "type": "int64",
                      "id": 4
                    },
                    "invitation_ended_count": {
                      "type": "int64",
                      "id": 5
                    }
                  }
                },
                "GetDailyTicketCountsResponse": {
                  "fields": {
                    "events": {
                      "rule": "repeated",
                      "type": "DailyTicketCount",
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
