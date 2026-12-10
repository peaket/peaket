// 생성물: docs/api/proto/peaket/payment/v1/authority_data.proto의 protobufjs JSON 설명자(scripts/proto-descriptors.mjs). 손으로 고치지 않는다.
export const paymentV1Authoritydata: Record<string, unknown> = {
  "nested": {
    "peaket": {
      "nested": {
        "payment": {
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
                    "AUTHORITY_DATA_ITEM_BUYER_INFO": 2
                  }
                },
                "CountAuthorityRowsRequest": {
                  "fields": {
                    "data_request_id": {
                      "type": "string",
                      "id": 1
                    },
                    "order_ids": {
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
                    "order_ids": {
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
                        "payment_meta"
                      ]
                    }
                  },
                  "fields": {
                    "payment_meta": {
                      "type": "PaymentMetaRow",
                      "id": 2
                    }
                  }
                },
                "PaymentMetaRow": {
                  "fields": {
                    "order_id": {
                      "type": "string",
                      "id": 1
                    },
                    "method": {
                      "type": "string",
                      "id": 2
                    },
                    "amount": {
                      "type": "peaket.common.v1.Money",
                      "id": 3
                    },
                    "status": {
                      "type": "string",
                      "id": 4
                    },
                    "approved_at": {
                      "type": "google.protobuf.Timestamp",
                      "id": 5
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
