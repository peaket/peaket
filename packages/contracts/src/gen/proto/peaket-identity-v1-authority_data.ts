// 생성물: docs/api/proto/peaket/identity/v1/authority_data.proto의 protobufjs JSON 설명자(scripts/proto-descriptors.mjs). 손으로 고치지 않는다.
export const identityV1Authoritydata: Record<string, unknown> = {
  "nested": {
    "peaket": {
      "nested": {
        "identity": {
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
                    "AUTHORITY_DATA_ITEM_SUBSCRIBER_INFO": 5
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
                        "subscriber_info"
                      ]
                    }
                  },
                  "fields": {
                    "subscriber_info": {
                      "type": "SubscriberInfoRow",
                      "id": 5
                    }
                  }
                },
                "SubscriberInfoRow": {
                  "fields": {
                    "account_id": {
                      "type": "string",
                      "id": 1
                    },
                    "phone": {
                      "type": "string",
                      "id": 2
                    },
                    "email": {
                      "type": "string",
                      "id": 3
                    },
                    "joined_at": {
                      "type": "google.protobuf.Timestamp",
                      "id": 4
                    },
                    "saved_booker_name": {
                      "type": "string",
                      "id": 5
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
