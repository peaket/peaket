// 생성물: docs/api/proto/peaket/ticket/v1/partner_todo.proto의 protobufjs JSON 설명자(scripts/proto-descriptors.mjs). 손으로 고치지 않는다.
export const ticketV1Partnertodo: Record<string, unknown> = {
  "nested": {
    "peaket": {
      "nested": {
        "ticket": {
          "nested": {
            "v1": {
              "nested": {
                "PartnerTodoQueryService": {
                  "methods": {
                    "CountOpenGateFlags": {
                      "requestType": "CountOpenGateFlagsRequest",
                      "responseType": "CountOpenGateFlagsResponse"
                    }
                  }
                },
                "CountOpenGateFlagsRequest": {
                  "fields": {
                    "event_ids": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 1
                    }
                  }
                },
                "CountOpenGateFlagsResponse": {
                  "fields": {
                    "count": {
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
