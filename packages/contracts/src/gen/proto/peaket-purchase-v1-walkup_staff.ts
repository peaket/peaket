// 생성물: docs/api/proto/peaket/purchase/v1/walkup_staff.proto의 protobufjs JSON 설명자(scripts/proto-descriptors.mjs). 손으로 고치지 않는다.
export const purchaseV1Walkupstaff: Record<string, unknown> = {
  "nested": {
    "peaket": {
      "nested": {
        "purchase": {
          "nested": {
            "v1": {
              "nested": {
                "WalkupStaffService": {
                  "methods": {
                    "CountStaffWalkupSales": {
                      "requestType": "CountStaffWalkupSalesRequest",
                      "responseType": "CountStaffWalkupSalesResponse"
                    }
                  }
                },
                "CountStaffWalkupSalesRequest": {
                  "fields": {
                    "event_id": {
                      "type": "string",
                      "id": 1
                    }
                  }
                },
                "StaffWalkupSales": {
                  "fields": {
                    "account_id": {
                      "type": "string",
                      "id": 1
                    },
                    "sales": {
                      "type": "int32",
                      "id": 2
                    },
                    "canceled": {
                      "type": "int32",
                      "id": 3
                    },
                    "reissued": {
                      "type": "int32",
                      "id": 4
                    },
                    "needs_review": {
                      "type": "bool",
                      "id": 5
                    }
                  }
                },
                "CountStaffWalkupSalesResponse": {
                  "fields": {
                    "staff": {
                      "rule": "repeated",
                      "type": "StaffWalkupSales",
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
