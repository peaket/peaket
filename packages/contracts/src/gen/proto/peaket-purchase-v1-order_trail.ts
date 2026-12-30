// 생성물: docs/api/proto/peaket/purchase/v1/order_trail.proto의 protobufjs JSON 설명자(scripts/proto-descriptors.mjs). 손으로 고치지 않는다.
export const purchaseV1Ordertrail: Record<string, unknown> = {
  "nested": {
    "peaket": {
      "nested": {
        "purchase": {
          "nested": {
            "v1": {
              "nested": {
                "OrderTrailService": {
                  "methods": {
                    "GetOrderTrail": {
                      "requestType": "GetOrderTrailRequest",
                      "responseType": "GetOrderTrailResponse"
                    }
                  }
                },
                "GetOrderTrailRequest": {
                  "fields": {
                    "ref": {
                      "type": "string",
                      "id": 1
                    }
                  }
                },
                "GetOrderTrailResponse": {
                  "fields": {
                    "order": {
                      "type": "TrailOrder",
                      "id": 1
                    },
                    "status_changes": {
                      "rule": "repeated",
                      "type": "TrailStatusChange",
                      "id": 2
                    },
                    "payment_attempts": {
                      "rule": "repeated",
                      "type": "TrailPaymentAttempt",
                      "id": 3
                    },
                    "cancellations": {
                      "rule": "repeated",
                      "type": "TrailCancellation",
                      "id": 4
                    },
                    "seat_uses": {
                      "rule": "repeated",
                      "type": "TrailSeatUse",
                      "id": 5
                    }
                  }
                },
                "TrailOrder": {
                  "fields": {
                    "order_id": {
                      "type": "string",
                      "id": 1
                    },
                    "booking_no": {
                      "type": "string",
                      "id": 2
                    },
                    "account_id": {
                      "type": "string",
                      "id": 3
                    },
                    "event_id": {
                      "type": "string",
                      "id": 4
                    },
                    "status": {
                      "type": "string",
                      "id": 5
                    },
                    "amount": {
                      "type": "int64",
                      "id": 6
                    },
                    "created_at_ms": {
                      "type": "int64",
                      "id": 7
                    },
                    "failure_reason": {
                      "type": "string",
                      "id": 8
                    },
                    "seats": {
                      "rule": "repeated",
                      "type": "TrailSeat",
                      "id": 9
                    }
                  }
                },
                "TrailSeat": {
                  "fields": {
                    "seat_id": {
                      "type": "string",
                      "id": 1
                    },
                    "section_id": {
                      "type": "string",
                      "id": 2
                    },
                    "tier_id": {
                      "type": "string",
                      "id": 3
                    },
                    "unit_price": {
                      "type": "int64",
                      "id": 4
                    },
                    "ticket_id": {
                      "type": "string",
                      "id": 5
                    },
                    "label": {
                      "type": "string",
                      "id": 6
                    },
                    "tier_name": {
                      "type": "string",
                      "id": 7
                    }
                  }
                },
                "TrailStatusChange": {
                  "fields": {
                    "seq": {
                      "type": "int32",
                      "id": 1
                    },
                    "from_status": {
                      "type": "string",
                      "id": 2
                    },
                    "to_status": {
                      "type": "string",
                      "id": 3
                    },
                    "cause": {
                      "type": "string",
                      "id": 4
                    },
                    "actor_kind": {
                      "type": "string",
                      "id": 5
                    },
                    "actor_id": {
                      "type": "string",
                      "id": 6
                    },
                    "occurred_at_ms": {
                      "type": "int64",
                      "id": 7
                    }
                  }
                },
                "TrailPaymentAttempt": {
                  "fields": {
                    "pg": {
                      "type": "string",
                      "id": 1
                    },
                    "status": {
                      "type": "string",
                      "id": 2
                    },
                    "created_at_ms": {
                      "type": "int64",
                      "id": 3
                    },
                    "accepted_at_ms": {
                      "type": "int64",
                      "id": 4
                    }
                  }
                },
                "TrailCancellation": {
                  "fields": {
                    "ticket_id": {
                      "type": "string",
                      "id": 1
                    },
                    "status": {
                      "type": "string",
                      "id": 2
                    },
                    "reason": {
                      "type": "string",
                      "id": 3
                    },
                    "deduction_amount": {
                      "type": "int64",
                      "id": 4
                    },
                    "refund_amount": {
                      "type": "int64",
                      "id": 5
                    },
                    "requested_at_ms": {
                      "type": "int64",
                      "id": 6
                    },
                    "status_changed_at_ms": {
                      "type": "int64",
                      "id": 7
                    }
                  }
                },
                "TrailSeatUse": {
                  "fields": {
                    "seat_id": {
                      "type": "string",
                      "id": 1
                    },
                    "kind": {
                      "type": "string",
                      "id": 2
                    },
                    "status": {
                      "type": "string",
                      "id": 3
                    },
                    "account_id": {
                      "type": "string",
                      "id": 4
                    },
                    "order_id": {
                      "type": "string",
                      "id": 5
                    },
                    "at_ms": {
                      "type": "int64",
                      "id": 6
                    },
                    "expires_at_ms": {
                      "type": "int64",
                      "id": 7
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
