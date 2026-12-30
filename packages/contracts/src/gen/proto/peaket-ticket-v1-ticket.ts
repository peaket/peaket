// 생성물: docs/api/proto/peaket/ticket/v1/ticket.proto의 protobufjs JSON 설명자(scripts/proto-descriptors.mjs). 손으로 고치지 않는다.
export const ticketV1Ticket: Record<string, unknown> = {
  "nested": {
    "peaket": {
      "nested": {
        "ticket": {
          "nested": {
            "v1": {
              "nested": {
                "TicketService": {
                  "methods": {
                    "IssueTickets": {
                      "requestType": "IssueTicketsRequest",
                      "responseType": "IssueTicketsResponse"
                    },
                    "VoidTickets": {
                      "requestType": "VoidTicketsRequest",
                      "responseType": "VoidTicketsResponse"
                    },
                    "BlockTicketIssuance": {
                      "requestType": "BlockTicketIssuanceRequest",
                      "responseType": "BlockTicketIssuanceResponse"
                    },
                    "CancelTickets": {
                      "requestType": "CancelTicketsRequest",
                      "responseType": "CancelTicketsResponse"
                    },
                    "OperatorCancelTickets": {
                      "requestType": "OperatorCancelTicketsRequest",
                      "responseType": "OperatorCancelTicketsResponse"
                    },
                    "EventCancelTickets": {
                      "requestType": "EventCancelTicketsRequest",
                      "responseType": "EventCancelTicketsResponse"
                    },
                    "GetEntryRecords": {
                      "requestType": "GetEntryRecordsRequest",
                      "responseType": "GetEntryRecordsResponse"
                    },
                    "CheckReviewEligibility": {
                      "requestType": "CheckReviewEligibilityRequest",
                      "responseType": "CheckReviewEligibilityResponse"
                    },
                    "ListHeldTickets": {
                      "requestType": "ListHeldTicketsRequest",
                      "responseType": "ListHeldTicketsResponse"
                    },
                    "ListWalletReminderCandidates": {
                      "requestType": "ListWalletReminderCandidatesRequest",
                      "responseType": "ListWalletReminderCandidatesResponse"
                    },
                    "GetOrderTransfers": {
                      "requestType": "GetOrderTransfersRequest",
                      "responseType": "GetOrderTransfersResponse"
                    },
                    "ListTickets": {
                      "requestType": "ListTicketsRequest",
                      "responseType": "ListTicketsResponse"
                    },
                    "ListFraudTickets": {
                      "requestType": "ListFraudTicketsRequest",
                      "responseType": "ListFraudTicketsResponse"
                    },
                    "ReclaimTransfer": {
                      "requestType": "ReclaimTransferRequest",
                      "responseType": "ReclaimTransferResponse"
                    },
                    "GetReclaimBasis": {
                      "requestType": "GetReclaimBasisRequest",
                      "responseType": "GetReclaimBasisResponse"
                    }
                  }
                },
                "IssueTicketsRequest": {
                  "fields": {
                    "order_id": {
                      "type": "string",
                      "id": 1
                    },
                    "event_id": {
                      "type": "string",
                      "id": 2
                    },
                    "payer_account_id": {
                      "type": "string",
                      "id": 3
                    },
                    "seat_ids": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 4
                    },
                    "issue_generation": {
                      "type": "int64",
                      "id": 5
                    },
                    "event_starts_at": {
                      "type": "google.protobuf.Timestamp",
                      "id": 6
                    },
                    "seat_labels": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 7
                    },
                    "gate_zones": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 8
                    },
                    "paper": {
                      "type": "bool",
                      "id": 9
                    },
                    "booking_no": {
                      "type": "string",
                      "id": 10
                    },
                    "invitation": {
                      "type": "bool",
                      "id": 11
                    }
                  }
                },
                "VoidTicketsRequest": {
                  "fields": {
                    "order_id": {
                      "type": "string",
                      "id": 1
                    },
                    "event_id": {
                      "type": "string",
                      "id": 2
                    },
                    "issue_generation": {
                      "type": "int64",
                      "id": 3
                    },
                    "ticket_ids": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 4
                    },
                    "only_if_not_entered": {
                      "type": "bool",
                      "id": 5
                    }
                  }
                },
                "VoidTicketsResponse": {
                  "fields": {
                    "voided": {
                      "type": "int32",
                      "id": 1
                    },
                    "already_entered": {
                      "type": "int32",
                      "id": 2
                    }
                  }
                },
                "BlockTicketIssuanceRequest": {
                  "fields": {
                    "order_id": {
                      "type": "string",
                      "id": 1
                    },
                    "reason": {
                      "type": "string",
                      "id": 2
                    }
                  }
                },
                "BlockTicketIssuanceResponse": {
                  "fields": {
                    "voided": {
                      "type": "int32",
                      "id": 1
                    },
                    "already_entered": {
                      "type": "int32",
                      "id": 2
                    }
                  }
                },
                "TicketStatus": {
                  "values": {
                    "TICKET_STATUS_UNSPECIFIED": 0,
                    "TICKET_STATUS_ISSUED": 1,
                    "TICKET_STATUS_ACTIVE": 2,
                    "TICKET_STATUS_TRANSFER_PENDING": 3,
                    "TICKET_STATUS_CANCEL_REQUESTED": 4,
                    "TICKET_STATUS_REFUNDED": 5,
                    "TICKET_STATUS_VOIDED": 6
                  }
                },
                "IssuedTicket": {
                  "fields": {
                    "ticket_id": {
                      "type": "string",
                      "id": 1
                    },
                    "seat_id": {
                      "type": "string",
                      "id": 2
                    },
                    "status": {
                      "type": "TicketStatus",
                      "id": 3
                    },
                    "order_id": {
                      "type": "string",
                      "id": 4
                    },
                    "event_id": {
                      "type": "string",
                      "id": 5
                    },
                    "qr_payload": {
                      "type": "string",
                      "id": 6
                    },
                    "ticket_key": {
                      "type": "string",
                      "id": 7
                    },
                    "paper_qr": {
                      "type": "string",
                      "id": 8
                    }
                  }
                },
                "IssueTicketsResponse": {
                  "fields": {
                    "tickets": {
                      "rule": "repeated",
                      "type": "IssuedTicket",
                      "id": 1
                    }
                  }
                },
                "CancelTicketsRequest": {
                  "fields": {
                    "order_id": {
                      "type": "string",
                      "id": 1
                    },
                    "ticket_ids": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 2
                    },
                    "requested_by_account_id": {
                      "type": "string",
                      "id": 3
                    },
                    "cancellation_id": {
                      "type": "string",
                      "id": 4
                    },
                    "replay_only": {
                      "type": "bool",
                      "id": 5
                    },
                    "reason": {
                      "type": "string",
                      "id": 6
                    }
                  }
                },
                "CancelTicketResult": {
                  "values": {
                    "CANCEL_TICKET_RESULT_UNSPECIFIED": 0,
                    "CANCEL_TICKET_RESULT_REFUND_NOW": 1,
                    "CANCEL_TICKET_RESULT_REFUND_AFTER_CLOSE": 2,
                    "CANCEL_TICKET_RESULT_NOT_PAYER_HOLDER": 3,
                    "CANCEL_TICKET_RESULT_TRANSFER_PENDING": 4,
                    "CANCEL_TICKET_RESULT_EVENT_STARTED": 5,
                    "CANCEL_TICKET_RESULT_ALREADY_CANCELLED": 6
                  }
                },
                "CancelTicketOutcome": {
                  "fields": {
                    "ticket_id": {
                      "type": "string",
                      "id": 1
                    },
                    "result": {
                      "type": "CancelTicketResult",
                      "id": 2
                    },
                    "first_cancellation_id": {
                      "type": "string",
                      "id": 3
                    },
                    "first_result": {
                      "type": "CancelTicketResult",
                      "id": 4
                    },
                    "first_cancelled_at": {
                      "type": "google.protobuf.Timestamp",
                      "id": 5
                    }
                  }
                },
                "CancelTicketsResponse": {
                  "fields": {
                    "outcomes": {
                      "rule": "repeated",
                      "type": "CancelTicketOutcome",
                      "id": 1
                    }
                  }
                },
                "OperatorCancelTarget": {
                  "fields": {
                    "ticket_id": {
                      "type": "string",
                      "id": 1
                    },
                    "expected_holder_account_id": {
                      "type": "string",
                      "id": 2
                    }
                  }
                },
                "OperatorCancelTicketsRequest": {
                  "fields": {
                    "approval_id": {
                      "type": "string",
                      "id": 1
                    },
                    "fraud_case_id": {
                      "type": "string",
                      "id": 2
                    },
                    "event_id": {
                      "type": "string",
                      "id": 3
                    },
                    "targets": {
                      "rule": "repeated",
                      "type": "OperatorCancelTarget",
                      "id": 4
                    }
                  }
                },
                "OperatorCancelResult": {
                  "values": {
                    "OPERATOR_CANCEL_RESULT_UNSPECIFIED": 0,
                    "OPERATOR_CANCEL_RESULT_CANCELED": 1,
                    "OPERATOR_CANCEL_RESULT_SKIPPED_ALREADY_ENDED": 2,
                    "OPERATOR_CANCEL_RESULT_SKIPPED_ENTRY_RECORDED": 3,
                    "OPERATOR_CANCEL_RESULT_SKIPPED_HOLDER_CHANGED": 4
                  }
                },
                "OperatorCancelOutcome": {
                  "fields": {
                    "ticket_id": {
                      "type": "string",
                      "id": 1
                    },
                    "result": {
                      "type": "OperatorCancelResult",
                      "id": 2
                    },
                    "order_id": {
                      "type": "string",
                      "id": 3
                    },
                    "withdrawn_transfer_offer_id": {
                      "type": "string",
                      "id": 4
                    }
                  }
                },
                "OperatorCancelTicketsResponse": {
                  "fields": {
                    "outcomes": {
                      "rule": "repeated",
                      "type": "OperatorCancelOutcome",
                      "id": 1
                    }
                  }
                },
                "EventCancelTarget": {
                  "fields": {
                    "ticket_id": {
                      "type": "string",
                      "id": 1
                    },
                    "cancellation_id": {
                      "type": "string",
                      "id": 2
                    }
                  }
                },
                "EventCancelTicketsRequest": {
                  "fields": {
                    "cancellation_request_id": {
                      "type": "string",
                      "id": 1
                    },
                    "event_id": {
                      "type": "string",
                      "id": 2
                    },
                    "targets": {
                      "rule": "repeated",
                      "type": "EventCancelTarget",
                      "id": 3
                    }
                  }
                },
                "EventCancelResult": {
                  "values": {
                    "EVENT_CANCEL_RESULT_UNSPECIFIED": 0,
                    "EVENT_CANCEL_RESULT_CANCELED": 1,
                    "EVENT_CANCEL_RESULT_ALREADY_ENDED": 2
                  }
                },
                "EventCancelOutcome": {
                  "fields": {
                    "ticket_id": {
                      "type": "string",
                      "id": 1
                    },
                    "result": {
                      "type": "EventCancelResult",
                      "id": 2
                    },
                    "order_id": {
                      "type": "string",
                      "id": 3
                    },
                    "holder_account_id": {
                      "type": "string",
                      "id": 4
                    },
                    "transfer_withdrawn": {
                      "type": "bool",
                      "id": 5
                    }
                  }
                },
                "EventCancelTicketsResponse": {
                  "fields": {
                    "outcomes": {
                      "rule": "repeated",
                      "type": "EventCancelOutcome",
                      "id": 1
                    }
                  }
                },
                "GetEntryRecordsRequest": {
                  "fields": {
                    "ticket_ids": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 1
                    }
                  }
                },
                "EntryRecord": {
                  "fields": {
                    "ticket_id": {
                      "type": "string",
                      "id": 1
                    },
                    "found": {
                      "type": "bool",
                      "id": 2
                    },
                    "entered": {
                      "type": "bool",
                      "id": 3
                    },
                    "first_entered_at": {
                      "type": "google.protobuf.Timestamp",
                      "id": 4
                    }
                  }
                },
                "GetEntryRecordsResponse": {
                  "fields": {
                    "records": {
                      "rule": "repeated",
                      "type": "EntryRecord",
                      "id": 1
                    }
                  }
                },
                "CheckReviewEligibilityRequest": {
                  "fields": {
                    "account_id": {
                      "type": "string",
                      "id": 1
                    },
                    "event_id": {
                      "type": "string",
                      "id": 2
                    },
                    "event_ends_at": {
                      "type": "google.protobuf.Timestamp",
                      "id": 3
                    }
                  }
                },
                "ReviewIneligibleReason": {
                  "values": {
                    "REVIEW_INELIGIBLE_REASON_UNSPECIFIED": 0,
                    "REVIEW_INELIGIBLE_REASON_NOT_ENDED": 1,
                    "REVIEW_INELIGIBLE_REASON_NOT_PAYER": 2,
                    "REVIEW_INELIGIBLE_REASON_NO_VALID_TICKET": 3,
                    "REVIEW_INELIGIBLE_REASON_EVENT_CANCELLED": 4
                  }
                },
                "CheckReviewEligibilityResponse": {
                  "fields": {
                    "eligible": {
                      "type": "bool",
                      "id": 1
                    },
                    "basis_order_id": {
                      "type": "string",
                      "id": 2
                    },
                    "reason": {
                      "type": "ReviewIneligibleReason",
                      "id": 3
                    }
                  }
                },
                "ListHeldTicketsRequest": {
                  "fields": {
                    "account_id": {
                      "type": "string",
                      "id": 1
                    },
                    "event_id": {
                      "type": "string",
                      "id": 2
                    }
                  }
                },
                "HeldTicket": {
                  "fields": {
                    "ticket_id": {
                      "type": "string",
                      "id": 1
                    },
                    "status": {
                      "type": "TicketStatus",
                      "id": 2
                    }
                  }
                },
                "ListHeldTicketsResponse": {
                  "fields": {
                    "tickets": {
                      "rule": "repeated",
                      "type": "HeldTicket",
                      "id": 1
                    }
                  }
                },
                "ListWalletReminderCandidatesRequest": {
                  "fields": {
                    "event_id": {
                      "type": "string",
                      "id": 1
                    },
                    "cursor": {
                      "type": "string",
                      "id": 2
                    },
                    "limit": {
                      "type": "int32",
                      "id": 3
                    }
                  }
                },
                "WalletReminderCandidate": {
                  "fields": {
                    "ticket_id": {
                      "type": "string",
                      "id": 1
                    },
                    "event_id": {
                      "type": "string",
                      "id": 2
                    },
                    "account_id": {
                      "type": "string",
                      "id": 3
                    },
                    "key_registered": {
                      "type": "bool",
                      "id": 4
                    },
                    "status": {
                      "type": "TicketStatus",
                      "id": 5
                    }
                  }
                },
                "ListWalletReminderCandidatesResponse": {
                  "fields": {
                    "candidates": {
                      "rule": "repeated",
                      "type": "WalletReminderCandidate",
                      "id": 1
                    },
                    "next_cursor": {
                      "type": "string",
                      "id": 2
                    }
                  }
                },
                "EventChange": {
                  "values": {
                    "EVENT_CHANGE_UNSPECIFIED": 0,
                    "EVENT_CHANGE_CANCELLED": 1,
                    "EVENT_CHANGE_POSTPONED": 2
                  }
                },
                "GetOrderTransfersRequest": {
                  "fields": {
                    "order_id": {
                      "type": "string",
                      "id": 1
                    },
                    "seat_ids": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 2
                    },
                    "change": {
                      "type": "EventChange",
                      "id": 3
                    }
                  }
                },
                "GetOrderTransfersResponse": {
                  "fields": {
                    "holder_account_ids": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 1
                    },
                    "withdrawn_offers": {
                      "type": "int32",
                      "id": 2
                    }
                  }
                },
                "ListTicketsRequest": {
                  "fields": {
                    "account_id": {
                      "type": "string",
                      "id": 1
                    },
                    "cursor": {
                      "type": "string",
                      "id": 2
                    },
                    "limit": {
                      "type": "int32",
                      "id": 3
                    }
                  }
                },
                "WalletTicket": {
                  "fields": {
                    "ticket_id": {
                      "type": "string",
                      "id": 1
                    },
                    "order_id": {
                      "type": "string",
                      "id": 2
                    },
                    "event_id": {
                      "type": "string",
                      "id": 3
                    },
                    "seat_id": {
                      "type": "string",
                      "id": 4
                    },
                    "status": {
                      "type": "TicketStatus",
                      "id": 5
                    },
                    "issued_at": {
                      "type": "google.protobuf.Timestamp",
                      "id": 6
                    },
                    "qr_payload": {
                      "type": "string",
                      "id": 7
                    }
                  }
                },
                "ListTicketsResponse": {
                  "fields": {
                    "tickets": {
                      "rule": "repeated",
                      "type": "WalletTicket",
                      "id": 1
                    },
                    "next_cursor": {
                      "type": "string",
                      "id": 2
                    }
                  }
                },
                "ListFraudTicketsRequest": {
                  "fields": {
                    "event_id": {
                      "type": "string",
                      "id": 1
                    },
                    "payer_account_ids": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 2
                    },
                    "seat_labels": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 3
                    }
                  }
                },
                "FraudTicket": {
                  "fields": {
                    "ticket_id": {
                      "type": "string",
                      "id": 1
                    },
                    "payer_account_id": {
                      "type": "string",
                      "id": 2
                    },
                    "holder_account_id": {
                      "type": "string",
                      "id": 3
                    },
                    "status": {
                      "type": "TicketStatus",
                      "id": 4
                    },
                    "entry_recorded": {
                      "type": "bool",
                      "id": 5
                    },
                    "seat_label": {
                      "type": "string",
                      "id": 6
                    }
                  }
                },
                "ListFraudTicketsResponse": {
                  "fields": {
                    "tickets": {
                      "rule": "repeated",
                      "type": "FraudTicket",
                      "id": 1
                    }
                  }
                },
                "ScannerDeviceService": {
                  "methods": {
                    "ListScannerDevices": {
                      "requestType": "ListScannerDevicesRequest",
                      "responseType": "ListScannerDevicesResponse"
                    },
                    "RegisterScannerDevice": {
                      "requestType": "RegisterScannerDeviceRequest",
                      "responseType": "RegisterScannerDeviceResponse"
                    },
                    "RevokeScannerDevice": {
                      "requestType": "RevokeScannerDeviceRequest",
                      "responseType": "RevokeScannerDeviceResponse"
                    },
                    "ReissueEnrollmentCode": {
                      "requestType": "ReissueEnrollmentCodeRequest",
                      "responseType": "ReissueEnrollmentCodeResponse"
                    }
                  }
                },
                "ScannerDeviceStatus": {
                  "values": {
                    "SCANNER_DEVICE_STATUS_UNSPECIFIED": 0,
                    "SCANNER_DEVICE_STATUS_ACTIVE": 1,
                    "SCANNER_DEVICE_STATUS_REVOKED": 2,
                    "SCANNER_DEVICE_STATUS_RETIRED": 3
                  }
                },
                "ScannerCredentialType": {
                  "values": {
                    "SCANNER_CREDENTIAL_TYPE_UNSPECIFIED": 0,
                    "SCANNER_CREDENTIAL_TYPE_DEVICE_KEY": 1,
                    "SCANNER_CREDENTIAL_TYPE_MTLS_CERT": 2
                  }
                },
                "ScannerDevice": {
                  "oneofs": {
                    "_has_credential": {
                      "oneof": [
                        "has_credential"
                      ]
                    }
                  },
                  "fields": {
                    "device_id": {
                      "type": "string",
                      "id": 1
                    },
                    "name": {
                      "type": "string",
                      "id": 2
                    },
                    "promoter_id": {
                      "type": "string",
                      "id": 3
                    },
                    "status": {
                      "type": "ScannerDeviceStatus",
                      "id": 4
                    },
                    "credential_type": {
                      "type": "ScannerCredentialType",
                      "id": 5
                    },
                    "cert_expires_at": {
                      "type": "google.protobuf.Timestamp",
                      "id": 6
                    },
                    "last_seen_at": {
                      "type": "google.protobuf.Timestamp",
                      "id": 7
                    },
                    "enrolled_at": {
                      "type": "google.protobuf.Timestamp",
                      "id": 8
                    },
                    "has_credential": {
                      "type": "bool",
                      "id": 9,
                      "options": {
                        "proto3_optional": true
                      }
                    }
                  }
                },
                "ListScannerDevicesRequest": {
                  "fields": {
                    "cursor": {
                      "type": "string",
                      "id": 1
                    },
                    "limit": {
                      "type": "int32",
                      "id": 2
                    }
                  }
                },
                "ListScannerDevicesResponse": {
                  "fields": {
                    "devices": {
                      "rule": "repeated",
                      "type": "ScannerDevice",
                      "id": 1
                    },
                    "next_cursor": {
                      "type": "string",
                      "id": 2
                    }
                  }
                },
                "RegisterScannerDeviceRequest": {
                  "fields": {
                    "request_id": {
                      "type": "string",
                      "id": 1
                    },
                    "name": {
                      "type": "string",
                      "id": 2
                    },
                    "promoter_id": {
                      "type": "string",
                      "id": 3
                    },
                    "acted_by": {
                      "type": "string",
                      "id": 4
                    }
                  }
                },
                "EnrollmentCode": {
                  "fields": {
                    "code": {
                      "type": "string",
                      "id": 1
                    },
                    "expires_at": {
                      "type": "google.protobuf.Timestamp",
                      "id": 2
                    }
                  }
                },
                "RegisterScannerDeviceResponse": {
                  "fields": {
                    "device": {
                      "type": "ScannerDevice",
                      "id": 1
                    },
                    "enrollment_code": {
                      "type": "EnrollmentCode",
                      "id": 2
                    },
                    "already_done": {
                      "type": "bool",
                      "id": 3
                    }
                  }
                },
                "RevokeScannerDeviceRequest": {
                  "fields": {
                    "request_id": {
                      "type": "string",
                      "id": 1
                    },
                    "device_id": {
                      "type": "string",
                      "id": 2
                    },
                    "reason": {
                      "type": "string",
                      "id": 3
                    },
                    "acted_by": {
                      "type": "string",
                      "id": 4
                    }
                  }
                },
                "RevokeScannerDeviceResponse": {
                  "fields": {
                    "device": {
                      "type": "ScannerDevice",
                      "id": 1
                    }
                  }
                },
                "ReissueEnrollmentCodeRequest": {
                  "fields": {
                    "request_id": {
                      "type": "string",
                      "id": 1
                    },
                    "device_id": {
                      "type": "string",
                      "id": 2
                    },
                    "acted_by": {
                      "type": "string",
                      "id": 3
                    }
                  }
                },
                "ReissueEnrollmentCodeResponse": {
                  "fields": {
                    "enrollment_code": {
                      "type": "EnrollmentCode",
                      "id": 1
                    },
                    "already_done": {
                      "type": "bool",
                      "id": 2
                    }
                  }
                },
                "AccountMergeCheckService": {
                  "methods": {
                    "CheckAccountMerge": {
                      "requestType": "CheckAccountMergeRequest",
                      "responseType": "CheckAccountMergeResponse"
                    }
                  }
                },
                "CheckAccountMergeRequest": {
                  "fields": {
                    "primary_account_id": {
                      "type": "string",
                      "id": 1
                    },
                    "absorbed_account_id": {
                      "type": "string",
                      "id": 2
                    }
                  }
                },
                "MergeBlockReason": {
                  "values": {
                    "MERGE_BLOCK_REASON_UNSPECIFIED": 0,
                    "MERGE_BLOCK_REASON_ABSORBED_HAS_TICKETS": 1,
                    "MERGE_BLOCK_REASON_TICKET_IN_ENTRY_WINDOW": 2
                  }
                },
                "MergeBlock": {
                  "fields": {
                    "reason": {
                      "type": "MergeBlockReason",
                      "id": 1
                    },
                    "account_id": {
                      "type": "string",
                      "id": 2
                    },
                    "ref_id": {
                      "type": "string",
                      "id": 3
                    }
                  }
                },
                "CheckAccountMergeResponse": {
                  "fields": {
                    "blocks": {
                      "rule": "repeated",
                      "type": "MergeBlock",
                      "id": 1
                    }
                  }
                },
                "TicketReclaimService": {
                  "methods": {
                    "ReclaimTicket": {
                      "requestType": "ReclaimTicketRequest",
                      "responseType": "ReclaimTicketResponse"
                    }
                  }
                },
                "ReclaimTicketRequest": {
                  "fields": {
                    "approval_id": {
                      "type": "string",
                      "id": 1
                    },
                    "ticket_id": {
                      "type": "string",
                      "id": 2
                    },
                    "acted_by": {
                      "type": "string",
                      "id": 3
                    }
                  }
                },
                "ReclaimResult": {
                  "values": {
                    "RECLAIM_RESULT_UNSPECIFIED": 0,
                    "RECLAIM_RESULT_RECLAIMED": 1,
                    "RECLAIM_RESULT_ENTRY_STARTED": 2,
                    "RECLAIM_RESULT_NOT_RECLAIMABLE": 3
                  }
                },
                "ReclaimTicketResponse": {
                  "fields": {
                    "result": {
                      "type": "ReclaimResult",
                      "id": 1
                    }
                  }
                },
                "ReclaimTransferRequest": {
                  "fields": {
                    "approval_id": {
                      "type": "string",
                      "id": 1
                    },
                    "ticket_id": {
                      "type": "string",
                      "id": 2
                    },
                    "expected_payer_account_id": {
                      "type": "string",
                      "id": 3
                    },
                    "expected_holder_account_id": {
                      "type": "string",
                      "id": 4
                    },
                    "deadline_ms": {
                      "type": "int64",
                      "id": 5
                    }
                  }
                },
                "ReclaimTransferResult": {
                  "values": {
                    "RECLAIM_TRANSFER_RESULT_UNSPECIFIED": 0,
                    "RECLAIM_TRANSFER_RESULT_RECLAIMED": 1,
                    "RECLAIM_TRANSFER_RESULT_SKIPPED_ENTRY_STARTED": 2,
                    "RECLAIM_TRANSFER_RESULT_SKIPPED_ENTRY_RECORDED": 3,
                    "RECLAIM_TRANSFER_RESULT_SKIPPED_NOT_TRANSFERRED": 4,
                    "RECLAIM_TRANSFER_RESULT_SKIPPED_HOLDER_CHANGED": 5
                  }
                },
                "ReclaimTransferResponse": {
                  "fields": {
                    "result": {
                      "type": "string",
                      "id": 1
                    },
                    "ticket_id": {
                      "type": "string",
                      "id": 2
                    },
                    "previous_holder_account_id": {
                      "type": "string",
                      "id": 3
                    }
                  }
                },
                "GetReclaimBasisRequest": {
                  "fields": {
                    "ticket_id": {
                      "type": "string",
                      "id": 1
                    }
                  }
                },
                "GetReclaimBasisResponse": {
                  "fields": {
                    "ticket_id": {
                      "type": "string",
                      "id": 1
                    },
                    "payer_account_id": {
                      "type": "string",
                      "id": 2
                    },
                    "holder_account_id": {
                      "type": "string",
                      "id": 3
                    },
                    "entry_starts_at": {
                      "type": "google.protobuf.Timestamp",
                      "id": 4
                    },
                    "entry_recorded": {
                      "type": "bool",
                      "id": 5
                    },
                    "status": {
                      "type": "string",
                      "id": 6
                    },
                    "event_id": {
                      "type": "string",
                      "id": 7
                    },
                    "seat_label": {
                      "type": "string",
                      "id": 8
                    }
                  }
                },
                "ScannerDeviceLookupService": {
                  "methods": {
                    "GetScannerDeviceByCredential": {
                      "requestType": "GetScannerDeviceByCredentialRequest",
                      "responseType": "GetScannerDeviceByCredentialResponse"
                    },
                    "CountStaffScans": {
                      "requestType": "CountStaffScansRequest",
                      "responseType": "CountStaffScansResponse"
                    }
                  }
                },
                "CountStaffScansRequest": {
                  "fields": {
                    "event_id": {
                      "type": "string",
                      "id": 1
                    },
                    "account_ids": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 2
                    }
                  }
                },
                "StaffScanCount": {
                  "fields": {
                    "account_id": {
                      "type": "string",
                      "id": 1
                    },
                    "scans": {
                      "type": "int32",
                      "id": 2
                    },
                    "overrides": {
                      "type": "int32",
                      "id": 3
                    }
                  }
                },
                "CountStaffScansResponse": {
                  "fields": {
                    "counts": {
                      "rule": "repeated",
                      "type": "StaffScanCount",
                      "id": 1
                    }
                  }
                },
                "GetScannerDeviceByCredentialRequest": {
                  "fields": {
                    "credential_type": {
                      "type": "ScannerCredentialType",
                      "id": 1
                    },
                    "credential_thumbprint": {
                      "type": "bytes",
                      "id": 2
                    }
                  }
                },
                "GetScannerDeviceByCredentialResponse": {
                  "fields": {
                    "found": {
                      "type": "bool",
                      "id": 1
                    },
                    "device_id": {
                      "type": "string",
                      "id": 2
                    },
                    "status": {
                      "type": "ScannerDeviceStatus",
                      "id": 3
                    },
                    "name": {
                      "type": "string",
                      "id": 4
                    },
                    "promoter_id": {
                      "type": "string",
                      "id": 5
                    }
                  }
                },
                "TransferLockService": {
                  "methods": {
                    "SetTransferLock": {
                      "requestType": "SetTransferLockRequest",
                      "responseType": "SetTransferLockResponse"
                    }
                  }
                },
                "SetTransferLockRequest": {
                  "fields": {
                    "case_id": {
                      "type": "string",
                      "id": 1
                    },
                    "version": {
                      "type": "int64",
                      "id": 2
                    },
                    "ticket_ids": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 3,
                      "options": {
                        "deprecated": true
                      }
                    },
                    "locked": {
                      "type": "bool",
                      "id": 4
                    },
                    "acted_by": {
                      "type": "string",
                      "id": 5
                    },
                    "event_id": {
                      "type": "string",
                      "id": 6
                    },
                    "account_ids": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 7
                    },
                    "expires_at": {
                      "type": "google.protobuf.Timestamp",
                      "id": 8
                    }
                  }
                },
                "TransferLockResult": {
                  "values": {
                    "TRANSFER_LOCK_RESULT_UNSPECIFIED": 0,
                    "TRANSFER_LOCK_RESULT_LOCKED": 1,
                    "TRANSFER_LOCK_RESULT_UNLOCKED": 2,
                    "TRANSFER_LOCK_RESULT_OTHER_CASE": 3,
                    "TRANSFER_LOCK_RESULT_ENTRY_STARTED": 4,
                    "TRANSFER_LOCK_RESULT_TICKET_CLOSED": 5
                  }
                },
                "TransferLockOutcome": {
                  "fields": {
                    "ticket_id": {
                      "type": "string",
                      "id": 1
                    },
                    "result": {
                      "type": "TransferLockResult",
                      "id": 2
                    },
                    "withdrawn_offer_id": {
                      "type": "string",
                      "id": 3
                    },
                    "holder_account_id": {
                      "type": "string",
                      "id": 4
                    }
                  }
                },
                "SetTransferLockResponse": {
                  "fields": {
                    "outcomes": {
                      "rule": "repeated",
                      "type": "TransferLockOutcome",
                      "id": 1
                    }
                  }
                },
                "TicketTransferService": {
                  "methods": {
                    "WithdrawTransfersForEvent": {
                      "requestType": "WithdrawTransfersForEventRequest",
                      "responseType": "WithdrawTransfersForEventResponse"
                    }
                  }
                },
                "WithdrawTransfersForEventRequest": {
                  "fields": {
                    "event_id": {
                      "type": "string",
                      "id": 1
                    },
                    "reason": {
                      "type": "string",
                      "id": 2
                    },
                    "now_ms": {
                      "type": "int64",
                      "id": 3
                    },
                    "postponed_to_ms": {
                      "type": "int64",
                      "id": 4
                    }
                  }
                },
                "WithdrawTransfersForEventResponse": {
                  "fields": {
                    "withdrawn": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 1
                    }
                  }
                },
                "WithdrawalParticipantService": {
                  "methods": {
                    "ProcessAccountWithdrawal": {
                      "requestType": "ProcessAccountWithdrawalRequest",
                      "responseType": "ProcessAccountWithdrawalResponse"
                    }
                  }
                },
                "ProcessAccountWithdrawalRequest": {
                  "fields": {
                    "account_id": {
                      "type": "string",
                      "id": 1
                    },
                    "deadline_at_ms": {
                      "type": "int64",
                      "id": 2
                    }
                  }
                },
                "WithdrawalParticipantState": {
                  "values": {
                    "WITHDRAWAL_PARTICIPANT_STATE_UNSPECIFIED": 0,
                    "WITHDRAWAL_PARTICIPANT_STATE_DONE": 1,
                    "WITHDRAWAL_PARTICIPANT_STATE_PENDING": 2
                  }
                },
                "WithdrawalPendingReason": {
                  "values": {
                    "WITHDRAWAL_PENDING_REASON_UNSPECIFIED": 0,
                    "WITHDRAWAL_PENDING_REASON_TICKET_TRANSFER_PENDING": 1
                  }
                },
                "ProcessAccountWithdrawalResponse": {
                  "fields": {
                    "state": {
                      "type": "WithdrawalParticipantState",
                      "id": 1
                    },
                    "returned_tickets": {
                      "type": "int32",
                      "id": 2
                    },
                    "withdrawn_offers": {
                      "type": "int32",
                      "id": 3
                    },
                    "rejected_offers": {
                      "type": "int32",
                      "id": 4
                    },
                    "pending_received_tickets": {
                      "type": "int32",
                      "id": 5
                    },
                    "pending_sent_offers": {
                      "type": "int32",
                      "id": 6
                    },
                    "pending_received_offers": {
                      "type": "int32",
                      "id": 7
                    },
                    "reasons": {
                      "rule": "repeated",
                      "type": "WithdrawalPendingReason",
                      "id": 8
                    }
                  }
                },
                "FanTicketQueryService": {
                  "methods": {
                    "ListFanTickets": {
                      "requestType": "ListFanTicketsRequest",
                      "responseType": "ListFanTicketsResponse"
                    },
                    "ListFanTransfers": {
                      "requestType": "ListFanTransfersRequest",
                      "responseType": "ListFanTransfersResponse"
                    }
                  }
                },
                "ListFanTicketsRequest": {
                  "fields": {
                    "account_ids": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 1
                    },
                    "cursor": {
                      "type": "string",
                      "id": 2
                    },
                    "limit": {
                      "type": "int32",
                      "id": 3
                    }
                  }
                },
                "FanTicketRow": {
                  "fields": {
                    "ticket_id": {
                      "type": "string",
                      "id": 1
                    },
                    "order_id": {
                      "type": "string",
                      "id": 2
                    },
                    "event_id": {
                      "type": "string",
                      "id": 3
                    },
                    "seat_label": {
                      "type": "string",
                      "id": 4
                    },
                    "status": {
                      "type": "string",
                      "id": 5
                    },
                    "transfer_locked": {
                      "type": "bool",
                      "id": 6
                    },
                    "holder_is_payer": {
                      "type": "bool",
                      "id": 7
                    },
                    "issued_at_ms": {
                      "type": "int64",
                      "id": 8
                    }
                  }
                },
                "ListFanTicketsResponse": {
                  "fields": {
                    "tickets": {
                      "rule": "repeated",
                      "type": "FanTicketRow",
                      "id": 1
                    },
                    "next_cursor": {
                      "type": "string",
                      "id": 2
                    }
                  }
                },
                "ListFanTransfersRequest": {
                  "fields": {
                    "account_ids": {
                      "rule": "repeated",
                      "type": "string",
                      "id": 1
                    },
                    "cursor": {
                      "type": "string",
                      "id": 2
                    },
                    "limit": {
                      "type": "int32",
                      "id": 3
                    }
                  }
                },
                "FanTransferRow": {
                  "fields": {
                    "offer_id": {
                      "type": "string",
                      "id": 1
                    },
                    "ticket_id": {
                      "type": "string",
                      "id": 2
                    },
                    "direction": {
                      "type": "string",
                      "id": 3
                    },
                    "counterpart_nickname_masked": {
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
                    },
                    "closed_at": {
                      "type": "google.protobuf.Timestamp",
                      "id": 7
                    },
                    "created_at_ms": {
                      "type": "int64",
                      "id": 8
                    }
                  }
                },
                "ListFanTransfersResponse": {
                  "fields": {
                    "transfers": {
                      "rule": "repeated",
                      "type": "FanTransferRow",
                      "id": 1
                    },
                    "next_cursor": {
                      "type": "string",
                      "id": 2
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
