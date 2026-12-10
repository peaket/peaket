// 생성물: docs/api/proto/peaket/core/v1/authority_data.proto의 protobufjs JSON 설명자(scripts/proto-descriptors.mjs). 손으로 고치지 않는다.
export const coreV1Authoritydata: Record<string, unknown> = {
  "nested": {
    "peaket": {
      "nested": {
        "core": {
          "nested": {
            "v1": {
              "nested": {
                "AuthorityDataService": {
                  "methods": {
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
                    "AUTHORITY_DATA_ITEM_POSTS": 4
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
                        "post"
                      ]
                    }
                  },
                  "fields": {
                    "post": {
                      "type": "PostRow",
                      "id": 4
                    }
                  }
                },
                "PostRow": {
                  "fields": {
                    "account_id": {
                      "type": "string",
                      "id": 1
                    },
                    "review_id": {
                      "type": "string",
                      "id": 2
                    },
                    "event_id": {
                      "type": "string",
                      "id": 3
                    },
                    "body": {
                      "type": "string",
                      "id": 4
                    },
                    "status": {
                      "type": "string",
                      "id": 5
                    },
                    "created_at": {
                      "type": "google.protobuf.Timestamp",
                      "id": 6
                    }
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
