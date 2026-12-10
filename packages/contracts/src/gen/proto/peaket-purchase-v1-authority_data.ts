// 생성물: docs/api/proto/peaket/purchase/v1/authority_data.proto의 protobufjs JSON 설명자(scripts/proto-descriptors.mjs). 손으로 고치지 않는다.
export const purchaseV1Authoritydata: Record<string, unknown> = {
  "nested": {
    "peaket": {
      "nested": {
        "purchase": {
          "nested": {
            "v1": {
              "nested": {
                "AuthorityDataService": {
                  "methods": {
                    "ResolveAuthoritySubjects": {
                      "requestType": "ResolveAuthoritySubjectsRequest",
                      "responseType": "ResolveAuthoritySubjectsResponse"
                    },
                    "CountAuthorityRows": {
                      "requestType": "CountAuthorityRowsRequest",
                      "responseType": "CountAuthorityRowsResponse"
                    },
                    "ExtractAuthorityRows": {
                      "requestType": "ExtractAuthorityRowsRequest",
                      "responseType": "ExtractAuthorityRowsResponse"
                    }
                  }
                },
                "AuthorityDataItem": {
                  "values": {
                    "AUTHORITY_DATA_ITEM_UNSPECIFIED": 0,
                    "AUTHORITY_DATA_ITEM_BOOKINGS": 1,
                    "AUTHORITY_DATA_ITEM_BUYER_INFO": 2
                  }
                },
                "AuthoritySubjectKind": {
                  "values": {
                    "AUTHORITY_SUBJECT_KIND_UNSPECIFIED": 0,
                    "AUTHORITY_SUBJECT_KIND_ACCOUNT_ID": 1,
                    "AUTHORITY_SUBJECT_KIND_ORDER_NUMBER": 2,
                    "AUTHORITY_SUBJECT_KIND_PHONE": 3,
                    "AUTHORITY_SUBJECT_KIND_EMAIL": 4
                  }
                },
                "ResolveAuthoritySubjectsRequest": {
                  "fields": {
                    "data_request_id": {
                      "type": "string",
                      "id": 1
                    },
                    "subjects": {
                      "rule": "repeated",
                      "type": "AuthoritySubject",
                      "id": 2
                    }
                  }
                },
                "AuthoritySubject": {
                  "fields": {
                    "kind": {
                      "type": "AuthoritySubjectKind",
                      "id": 1
                    },
                    "value": {
                      "type": "string",
                      "id": 2
                    }
                  }
                },
                "ResolveAuthoritySubjectsResponse": {
                  "fields": {
                    "subjects": {
                      "rule": "repeated",
                      "type": "ResolvedAuthoritySubject",
                      "id": 1
                    }
                  }
                },
                "ResolvedAuthoritySubject": {
                  "fields": {
                    "subject_index": {
                      "type": "int32",
                      "id": 1
                    },
                    "account_ids": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 2
                    }
                  }
                },
                "CountAuthorityRowsRequest": {
                  "fields": {
                    "data_request_id": {
                      "type": "string",
                      "id": 1
                    },
                    "account_ids": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 2
                    },
                    "item": {
                      "type": "AuthorityDataItem",
                      "id": 3
                    },
                    "period_from": {
                      "type": "google.protobuf.Timestamp",
                      "id": 4
                    },
                    "period_to": {
                      "type": "google.protobuf.Timestamp",
                      "id": 5
                    }
                  }
                },
                "CountAuthorityRowsResponse": {
                  "fields": {
                    "row_count": {
                      "type": "int64",
                      "id": 1
                    }
                  }
                },
                "ExtractAuthorityRowsRequest": {
                  "fields": {
                    "data_request_id": {
                      "type": "string",
                      "id": 1
                    },
                    "account_ids": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 2
                    },
                    "item": {
                      "type": "AuthorityDataItem",
                      "id": 3
                    },
                    "period_from": {
                      "type": "google.protobuf.Timestamp",
                      "id": 4
                    },
                    "period_to": {
                      "type": "google.protobuf.Timestamp",
                      "id": 5
                    },
                    "cursor": {
                      "type": "string",
                      "id": 6
                    }
                  }
                },
                "ExtractAuthorityRowsResponse": {
                  "fields": {
                    "rows": {
                      "rule": "repeated",
                      "type": "AuthorityRow",
                      "id": 1
                    },
                    "next_cursor": {
                      "type": "string",
                      "id": 2
                    }
                  }
                },
                "AuthorityRow": {
                  "oneofs": {
                    "row": {
                      "oneof": [
                        "booking",
                        "buyer"
                      ]
                    }
                  },
                  "fields": {
                    "booking": {
                      "type": "BookingRow",
                      "id": 1
                    },
                    "buyer": {
                      "type": "BuyerRow",
                      "id": 2
                    }
                  }
                },
                "BookingRow": {
                  "fields": {
                    "account_id": {
                      "type": "string",
                      "id": 1
                    },
                    "order_id": {
                      "type": "string",
                      "id": 2
                    },
                    "booking_no": {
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
                      "type": "peaket.common.v1.Money",
                      "id": 6
                    },
                    "ordered_at": {
                      "type": "google.protobuf.Timestamp",
                      "id": 7
                    }
                  }
                },
                "BuyerRow": {
                  "fields": {
                    "account_id": {
                      "type": "string",
                      "id": 1
                    },
                    "order_id": {
                      "type": "string",
                      "id": 2
                    },
                    "booking_no": {
                      "type": "string",
                      "id": 3
                    },
                    "buyer_name": {
                      "type": "string",
                      "id": 4
                    },
                    "buyer_phone": {
                      "type": "string",
                      "id": 5
                    },
                    "retained": {
                      "type": "bool",
                      "id": 6
                    }
                  }
                }
              }
            }
          }
        },
        "common": {
          "nested": {
            "v1": {
              "nested": {
                "Money": {
                  "fields": {
                    "krw": {
                      "type": "int64",
                      "id": 1
                    }
                  }
                },
                "PgProvider": {
                  "values": {
                    "PG_PROVIDER_UNSPECIFIED": 0,
                    "PG_PROVIDER_TOSS": 1,
                    "PG_PROVIDER_PORTONE": 2,
                    "PG_PROVIDER_SIMULATOR": 3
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
