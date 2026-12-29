// 생성물: docs/api/proto/peaket/ticket/v1/gate_status.proto의 protobufjs JSON 설명자(scripts/proto-descriptors.mjs). 손으로 고치지 않는다.
export const ticketV1Gatestatus: Record<string, unknown> = {
  "nested": {
    "peaket": {
      "nested": {
        "ticket": {
          "nested": {
            "v1": {
              "nested": {
                "GateStatusService": {
                  "methods": {
                    "GetGateStatus": {
                      "requestType": "GetGateStatusRequest",
                      "responseType": "GetGateStatusResponse"
                    }
                  }
                },
                "GetGateStatusRequest": {
                  "fields": {
                    "event_id": {
                      "type": "string",
                      "id": 1
                    }
                  }
                },
                "GateStatusDevice": {
                  "fields": {
                    "device_id": {
                      "type": "string",
                      "id": 1
                    },
                    "name": {
                      "type": "string",
                      "id": 2
                    },
                    "gate_zone": {
                      "type": "string",
                      "id": 3
                    },
                    "mode": {
                      "type": "string",
                      "id": 4
                    },
                    "placement_version": {
                      "type": "int32",
                      "id": 5
                    },
                    "ready": {
                      "type": "bool",
                      "id": 6
                    },
                    "package_seq": {
                      "type": "int64",
                      "id": 7
                    },
                    "last_sync_at_ms": {
                      "type": "int64",
                      "id": 8
                    },
                    "pending_uploads": {
                      "type": "int32",
                      "id": 9
                    }
                  }
                },
                "GetGateStatusResponse": {
                  "fields": {
                    "devices": {
                      "rule": "repeated",
                      "type": "GateStatusDevice",
                      "id": 1
                    },
                    "entries_by_zone": {
                      "keyType": "string",
                      "type": "int32",
                      "id": 2
                    },
                    "tickets_by_zone": {
                      "keyType": "string",
                      "type": "int32",
                      "id": 3
                    },
                    "rejects_by_reason": {
                      "keyType": "string",
                      "type": "int32",
                      "id": 4
                    },
                    "checks_by_reason": {
                      "keyType": "string",
                      "type": "int32",
                      "id": 5
                    },
                    "open_flags": {
                      "type": "int32",
                      "id": 6
                    },
                    "booth_count": {
                      "type": "int32",
                      "id": 7
                    },
                    "override_count": {
                      "type": "int32",
                      "id": 8
                    },
                    "entry_closed_at_ms": {
                      "type": "int64",
                      "id": 9
                    },
                    "insights": {
                      "type": "GateStatusInsights",
                      "id": 10
                    }
                  }
                },
                "GateStatusInsights": {
                  "fields": {
                    "recent_entries_by_zone": {
                      "keyType": "string",
                      "type": "int32",
                      "id": 1
                    },
                    "false_reject_candidates": {
                      "type": "int32",
                      "id": 2
                    },
                    "open_flags_by_kind": {
                      "keyType": "string",
                      "type": "int32",
                      "id": 3
                    },
                    "overrides_by_lead": {
                      "rule": "repeated",
                      "type": "int32",
                      "id": 4
                    },
                    "late_first_keys": {
                      "type": "GateStatusLateFirstKeys",
                      "id": 5
                    },
                    "unreported_devices": {
                      "type": "int32",
                      "id": 6
                    },
                    "missed_changes_by_device": {
                      "keyType": "string",
                      "type": "int32",
                      "id": 7
                    },
                    "entry_trend": {
                      "type": "GateStatusEntryTrend",
                      "id": 8
                    }
                  }
                },
                "GateStatusEntryTrend": {
                  "fields": {
                    "from_ms": {
                      "type": "int64",
                      "id": 1
                    },
                    "step_seconds": {
                      "type": "int32",
                      "id": 2
                    },
                    "zones": {
                      "rule": "repeated",
                      "type": "GateStatusZoneEntries",
                      "id": 3
                    }
                  }
                },
                "GateStatusZoneEntries": {
                  "fields": {
                    "gate_zone": {
                      "type": "string",
                      "id": 1
                    },
                    "counts": {
                      "rule": "repeated",
                      "type": "int32",
                      "id": 2
                    }
                  }
                },
                "GateStatusLateFirstKeys": {
                  "fields": {
                    "count": {
                      "type": "int32",
                      "id": 1
                    },
                    "tickets": {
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
    }
  }
};
