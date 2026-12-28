// 생성물: docs/api/proto/peaket/ticket/v1/gate_flag_review.proto의 protobufjs JSON 설명자(scripts/proto-descriptors.mjs). 손으로 고치지 않는다.
export const ticketV1Gateflagreview: Record<string, unknown> = {
  "nested": {
    "peaket": {
      "nested": {
        "ticket": {
          "nested": {
            "v1": {
              "nested": {
                "GateFlagReviewService": {
                  "methods": {
                    "GetGateFlagReview": {
                      "requestType": "GetGateFlagReviewRequest",
                      "responseType": "GetGateFlagReviewResponse"
                    },
                    "RecordOverrideReview": {
                      "requestType": "RecordOverrideReviewRequest",
                      "responseType": "RecordOverrideReviewResponse"
                    }
                  }
                },
                "GetGateFlagReviewRequest": {
                  "fields": {
                    "flag_id": {
                      "type": "string",
                      "id": 1
                    }
                  }
                },
                "RecordOverrideReviewRequest": {
                  "fields": {
                    "flag_id": {
                      "type": "string",
                      "id": 1
                    },
                    "result": {
                      "type": "string",
                      "id": 2
                    },
                    "reviewed_by": {
                      "type": "string",
                      "id": 3
                    }
                  }
                },
                "RecordOverrideReviewResponse": {
                  "fields": {}
                },
                "GateFlagReviewOverride": {
                  "fields": {
                    "reason": {
                      "type": "string",
                      "id": 1
                    },
                    "note": {
                      "type": "string",
                      "id": 2
                    },
                    "lead_number": {
                      "type": "int32",
                      "id": 3
                    },
                    "lead_passes": {
                      "type": "int32",
                      "id": 4
                    },
                    "lead_same_reason_passes": {
                      "type": "int32",
                      "id": 5
                    }
                  }
                },
                "GateFlagReviewScan": {
                  "fields": {
                    "scanned_at_ms": {
                      "type": "int64",
                      "id": 1
                    },
                    "gate_zone": {
                      "type": "string",
                      "id": 2
                    },
                    "direction": {
                      "type": "string",
                      "id": 3
                    },
                    "method": {
                      "type": "string",
                      "id": 4
                    },
                    "result": {
                      "type": "string",
                      "id": 5
                    },
                    "reason": {
                      "type": "string",
                      "id": 6
                    },
                    "key_number": {
                      "type": "int32",
                      "id": 7
                    },
                    "in_flag": {
                      "type": "bool",
                      "id": 8
                    }
                  }
                },
                "GateFlagReviewKey": {
                  "fields": {
                    "number": {
                      "type": "int32",
                      "id": 1
                    },
                    "reason": {
                      "type": "string",
                      "id": 2
                    },
                    "registered_at_ms": {
                      "type": "int64",
                      "id": 3
                    },
                    "revoked_at_ms": {
                      "type": "int64",
                      "id": 4
                    },
                    "by_suspect": {
                      "type": "bool",
                      "id": 5
                    }
                  }
                },
                "GateFlagReviewTransfer": {
                  "fields": {
                    "status": {
                      "type": "string",
                      "id": 1
                    },
                    "created_at_ms": {
                      "type": "int64",
                      "id": 2
                    },
                    "decided_at_ms": {
                      "type": "int64",
                      "id": 3
                    }
                  }
                },
                "GetGateFlagReviewResponse": {
                  "fields": {
                    "flag_id": {
                      "type": "string",
                      "id": 1
                    },
                    "event_id": {
                      "type": "string",
                      "id": 2
                    },
                    "ticket_id": {
                      "type": "string",
                      "id": 3
                    },
                    "kind": {
                      "type": "string",
                      "id": 4
                    },
                    "awareness": {
                      "type": "string",
                      "id": 5
                    },
                    "status": {
                      "type": "string",
                      "id": 6
                    },
                    "note": {
                      "type": "string",
                      "id": 7
                    },
                    "created_at_ms": {
                      "type": "int64",
                      "id": 8
                    },
                    "resolved_at_ms": {
                      "type": "int64",
                      "id": 9
                    },
                    "seat_label": {
                      "type": "string",
                      "id": 10
                    },
                    "gate_zone": {
                      "type": "string",
                      "id": 11
                    },
                    "ticket_status": {
                      "type": "string",
                      "id": 12
                    },
                    "suspect_account_id": {
                      "type": "string",
                      "id": 13
                    },
                    "scans": {
                      "rule": "repeated",
                      "type": "GateFlagReviewScan",
                      "id": 14
                    },
                    "keys": {
                      "rule": "repeated",
                      "type": "GateFlagReviewKey",
                      "id": 15
                    },
                    "transfers": {
                      "rule": "repeated",
                      "type": "GateFlagReviewTransfer",
                      "id": 16
                    },
                    "override": {
                      "type": "GateFlagReviewOverride",
                      "id": 17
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
