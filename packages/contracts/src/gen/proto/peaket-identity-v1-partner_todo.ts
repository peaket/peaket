// 생성물: docs/api/proto/peaket/identity/v1/partner_todo.proto의 protobufjs JSON 설명자(scripts/proto-descriptors.mjs). 손으로 고치지 않는다.
export const identityV1Partnertodo: Record<string, unknown> = {
  "nested": {
    "peaket": {
      "nested": {
        "identity": {
          "nested": {
            "v1": {
              "nested": {
                "PartnerTodoQueryService": {
                  "methods": {
                    "CountPendingStaffInvitations": {
                      "requestType": "CountPendingStaffInvitationsRequest",
                      "responseType": "CountPendingStaffInvitationsResponse"
                    }
                  }
                },
                "CountPendingStaffInvitationsRequest": {
                  "fields": {
                    "promoter_id": {
                      "type": "string",
                      "id": 1
                    }
                  }
                },
                "CountPendingStaffInvitationsResponse": {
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
