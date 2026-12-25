// 생성물: docs/api/proto/peaket/core/v1/retention_hold.proto의 protobufjs JSON 설명자(scripts/proto-descriptors.mjs). 손으로 고치지 않는다.
export const coreV1Retentionhold: Record<string, unknown> = {
  "nested": {
    "peaket": {
      "nested": {
        "core": {
          "nested": {
            "v1": {
              "nested": {
                "RetentionHoldService": {
                  "methods": {
                    "GetRetentionTarget": {
                      "requestType": "GetRetentionTargetRequest",
                      "responseType": "GetRetentionTargetResponse"
                    },
                    "SetRetentionHold": {
                      "requestType": "SetRetentionHoldRequest",
                      "responseType": "SetRetentionHoldResponse"
                    }
                  }
                },
                "RetentionTargetKind": {
                  "values": {
                    "RETENTION_TARGET_KIND_UNSPECIFIED": 0,
                    "RETENTION_TARGET_KIND_MERCH_ORDER": 1,
                    "RETENTION_TARGET_KIND_APPEAL": 2
                  }
                },
                "RetentionTargetState": {
                  "values": {
                    "RETENTION_TARGET_STATE_UNSPECIFIED": 0,
                    "RETENTION_TARGET_STATE_NOT_FOUND": 1,
                    "RETENTION_TARGET_STATE_ERASED": 2,
                    "RETENTION_TARGET_STATE_PRESENT": 3,
                    "RETENTION_TARGET_STATE_SEPARATED": 4
                  }
                },
                "RetentionHoldReason": {
                  "values": {
                    "RETENTION_HOLD_REASON_UNSPECIFIED": 0,
                    "RETENTION_HOLD_REASON_DISPUTE": 1,
                    "RETENTION_HOLD_REASON_INVESTIGATION": 2
                  }
                },
                "GetRetentionTargetRequest": {
                  "fields": {
                    "kind": {
                      "type": "RetentionTargetKind",
                      "id": 1
                    },
                    "ref": {
                      "type": "string",
                      "id": 2
                    }
                  }
                },
                "GetRetentionTargetResponse": {
                  "fields": {
                    "state": {
                      "type": "RetentionTargetState",
                      "id": 1
                    },
                    "target_id": {
                      "type": "string",
                      "id": 2
                    },
                    "hold": {
                      "type": "RetentionHoldReason",
                      "id": 3
                    }
                  }
                },
                "SetRetentionHoldRequest": {
                  "fields": {
                    "kind": {
                      "type": "RetentionTargetKind",
                      "id": 1
                    },
                    "target_id": {
                      "type": "string",
                      "id": 2
                    },
                    "hold": {
                      "type": "RetentionHoldReason",
                      "id": 3
                    }
                  }
                },
                "SetRetentionHoldResponse": {
                  "fields": {
                    "state": {
                      "type": "RetentionTargetState",
                      "id": 1
                    },
                    "hold": {
                      "type": "RetentionHoldReason",
                      "id": 2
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
