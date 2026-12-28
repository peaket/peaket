// 생성물: docs/api/proto/peaket/purchase/v1/quota.proto의 protobufjs JSON 설명자(scripts/proto-descriptors.mjs). 손으로 고치지 않는다.
export const purchaseV1Quota: Record<string, unknown> = {
  "nested": {
    "peaket": {
      "nested": {
        "purchase": {
          "nested": {
            "v1": {
              "nested": {
                "PurchaseQuotaService": {
                  "methods": {
                    "CheckPurchaseQuota": {
                      "requestType": "CheckPurchaseQuotaRequest",
                      "responseType": "CheckPurchaseQuotaResponse"
                    }
                  }
                },
                "CheckPurchaseQuotaRequest": {
                  "fields": {
                    "account_id": {
                      "type": "string",
                      "id": 1
                    },
                    "event_id": {
                      "type": "string",
                      "id": 2
                    },
                    "pids": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 3
                    }
                  }
                },
                "CheckPurchaseQuotaResponse": {
                  "fields": {
                    "exhausted": {
                      "type": "bool",
                      "id": 1
                    },
                    "limit": {
                      "type": "int32",
                      "id": 2
                    },
                    "used": {
                      "type": "int32",
                      "id": 3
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
