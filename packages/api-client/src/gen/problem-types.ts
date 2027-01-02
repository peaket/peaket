// 계약(docs/api/openapi.yaml)에서 만든 파일이다. 손으로 고치지 않는다: pnpm --filter @peaket/api-client gen(BUILD_ORDER BAS-041)

/** 이름 붙은 오류(RFC 9457 type의 마지막 경로, openapi x-peaket-problem-types, docs/api/guidelines.md §2) */
export type ProblemType =
  | 'access-finding-evidence-not-recorded'
  | 'access-finding-self-resolution'
  | 'access-review-forbidden'
  | 'access-review-state-conflict'
  | 'account-closing'
  | 'action-target-invalid'
  | 'admin-account-locked'
  | 'admin-account-state-conflict'
  | 'admin-account-unavailable'
  | 'admin-email-in-use'
  | 'admin-login-busy'
  | 'admin-login-code-invalid'
  | 'admin-login-failed'
  | 'admin-login-step-invalid'
  | 'admin-login-unavailable'
  | 'admin-role-not-allowed'
  | 'admission-device-limit'
  | 'admission-purchase-limit'
  | 'admission-token-invalid'
  | 'alert-issue-relay-unavailable'
  | 'already-admitted'
  | 'already-approved'
  | 'already-in-queue'
  | 'already-reported'
  | 'already-verified'
  | 'already-waiting'
  | 'amount-mismatch'
  | 'analysis-assistant-closed'
  | 'analysis-limit-reached'
  | 'analysis-pin-limit'
  | 'analysis-question-running'
  | 'analysis-review-not-assigned'
  | 'analysis-review-state'
  | 'analysis-settings-not-ready'
  | 'anchor-unavailable'
  | 'appeal-body-too-long'
  | 'appeal-content-invalid'
  | 'appeal-decision-invalid'
  | 'appeal-due-after-entry'
  | 'appeal-due-not-passed'
  | 'appeal-due-too-short'
  | 'appeal-notice-not-delivered'
  | 'appeal-pending'
  | 'appeal-state-invalid'
  | 'appeal-target-invalid'
  | 'approval-already-open'
  | 'approval-conflict'
  | 'approval-evidence-required'
  | 'approval-execution-failed'
  | 'approval-execution-unavailable'
  | 'approval-expired'
  | 'approval-id-invalid'
  | 'approval-kind-not-allowed'
  | 'approval-kind-not-supported'
  | 'approval-link-unavailable'
  | 'approval-not-pending'
  | 'approval-reason-required'
  | 'approval-refund-amount-mismatch'
  | 'approval-refund-conflict'
  | 'approval-role-required'
  | 'approval-scope-invalid'
  | 'approval-self-not-allowed'
  | 'approval-target-changed'
  | 'approval-target-not-found'
  | 'approval-vote-duplicate'
  | 'approver-ineligible'
  | 'artist-exists'
  | 'assignment-required'
  | 'audit-chain-broken'
  | 'audit-export-unavailable'
  | 'authz-unavailable'
  | 'auto-assign-not-supported'
  | 'auto-condition-invalid'
  | 'batching'
  | 'booker-check-limited'
  | 'booker-not-matched'
  | 'booking-number-exhausted'
  | 'booking-restricted'
  | 'booking-restriction-ended'
  | 'booking-restriction-needs-case'
  | 'booth-before-entry'
  | 'booth-code-expired'
  | 'booth-consent-required'
  | 'booth-mismatch'
  | 'booth-not-authorized'
  | 'booth-rate-limited'
  | 'bot-review-already-recorded'
  | 'bot-review-assign-conflict'
  | 'bot-review-claim-in-progress'
  | 'bot-review-evidence-required'
  | 'bot-review-label-unavailable'
  | 'bot-review-not-ready'
  | 'bot-review-source-unavailable'
  | 'box-office-closed'
  | 'box-office-disabled'
  | 'box-office-not-ready'
  | 'box-office-unsettled'
  | 'business-info-changed'
  | 'business-info-incomplete'
  | 'cancel-deadline-passed'
  | 'cancellation-conflict'
  | 'cancellation-not-account-pending'
  | 'cancellation-not-found'
  | 'case-action-not-applicable'
  | 'case-already-resolved'
  | 'case-assignee-invalid'
  | 'case-cancellation-not-voidable'
  | 'case-cancellation-void-failed'
  | 'case-entry-record-missing'
  | 'case-link-unavailable'
  | 'case-not-actioned'
  | 'case-not-flagged'
  | 'case-not-inquiry'
  | 'case-not-refundable'
  | 'case-nothing-to-refund'
  | 'case-result-note-required'
  | 'case-status-transition-invalid'
  | 'case-update-not-allowed'
  | 'checkpoint-empty'
  | 'checkpoint-not-ready'
  | 'command-dispatch-failed'
  | 'command-not-executable'
  | 'command-not-failed'
  | 'command-not-pending'
  | 'command-not-revertible'
  | 'command-out-of-range'
  | 'command-requester-cannot-approve'
  | 'command-role-forbidden'
  | 'commander-removal-needs-role-change'
  | 'commander-required'
  | 'compensation-not-account-pending'
  | 'compensation-transfer-failed'
  | 'compensation-transfer-unavailable'
  | 'compliance-audit-unavailable'
  | 'compliance-core-unavailable'
  | 'compliance-document-not-ready'
  | 'compliance-document-storage-unavailable'
  | 'compliance-document-too-large'
  | 'compliance-document-type-invalid'
  | 'compliance-notice-conflict'
  | 'compliance-notice-invalid'
  | 'consent-kind-invalid'
  | 'consent-required'
  | 'consent-version-outdated'
  | 'contact-required'
  | 'contact-unavailable'
  | 'contact-verification-required'
  | 'contract-apply-failed'
  | 'contract-approval-conflict'
  | 'contract-approval-not-pending'
  | 'contract-change-empty'
  | 'contract-change-pending'
  | 'contract-terms-changed'
  | 'contract-terms-invalid'
  | 'contract-terms-missing'
  | 'cs-case-waiting'
  | 'current-password-invalid'
  | 'data-request-checklist-failed'
  | 'data-request-event-mismatch'
  | 'data-request-not-approved'
  | 'data-request-not-found'
  | 'data-request-required'
  | 'data-request-scope-invalid'
  | 'data-request-self-approval'
  | 'data-request-state-conflict'
  | 'data-request-submission-mismatch'
  | 'deadline-exceeded'
  | 'decision-input-invalid'
  | 'decision-state-conflict'
  | 'dependency-unavailable'
  | 'designation-conflict'
  | 'designation-exists'
  | 'designation-target-not-commander'
  | 'designation-target-not-eligible'
  | 'device-approval-conflict'
  | 'device-revoked'
  | 'device-unregistered'
  | 'duplicate-account'
  | 'duplicate-admission'
  | 'enrollment-code-expired'
  | 'enrollment-rate-limited'
  | 'entry-closed-too-early'
  | 'entry-recorded'
  | 'entry-started'
  | 'escrow-partial-not-allowed'
  | 'event-cancellation-active'
  | 'event-cancellation-conflict'
  | 'event-cancellation-not-requested'
  | 'event-cancelled'
  | 'event-commission-rate-unavailable'
  | 'event-ended'
  | 'event-refund-unavailable'
  | 'event-report-not-ready'
  | 'event-schedule-invalid'
  | 'event-settlement-source-unavailable'
  | 'event-status-conflict'
  | 'event-suspended'
  | 'evidence-disposed'
  | 'evidence-integrity-mismatch'
  | 'evidence-not-sealed'
  | 'export-format-unavailable'
  | 'export-rate-limited'
  | 'export-rows-exceeded'
  | 'external-post-capture-pixel-too-large'
  | 'external-post-capture-too-large'
  | 'external-post-capture-type-invalid'
  | 'external-post-scan-pending'
  | 'external-post-source-invalid'
  | 'external-post-view-unavailable'
  | 'extra-open-closed'
  | 'extra-open-exists'
  | 'extra-open-not-on-sale'
  | 'extra-open-not-reached'
  | 'extra-open-time-invalid'
  | 'fan-access-log-unavailable'
  | 'fan-list-forbidden'
  | 'fan-lookup-limited'
  | 'fan-lookup-unavailable'
  | 'fan-queue-forbidden'
  | 'fan-unmask-limited'
  | 'feature-off'
  | 'field-not-on-order'
  | 'first-partner-account-must-be-admin'
  | 'forbidden'
  | 'fraud-action-requires-case-request'
  | 'fraud-approver-ineligible'
  | 'fraud-case-exists'
  | 'fraud-case-not-found'
  | 'fraud-case-state'
  | 'fraud-report-not-ready'
  | 'fraud-rule-trial-disabled'
  | 'fraud-rule-trial-in-progress'
  | 'fraud-rule-trial-invalid'
  | 'fraud-rule-trial-list-expired'
  | 'fraud-rule-trial-rate-limited'
  | 'fraud-run-in-progress'
  | 'fraud-run-not-done'
  | 'fraud-run-not-failed'
  | 'fraud-run-retrying'
  | 'fraud-summary-not-viewed'
  | 'gate-status-unavailable'
  | 'graph-node-not-ip'
  | 'guarantee-basis-unavailable'
  | 'guarantee-capacity-exhausted'
  | 'guarantee-conflict'
  | 'guarantee-contract-missing'
  | 'guarantee-contract-unavailable'
  | 'guarantee-not-due'
  | 'guarantee-not-open'
  | 'hold-already-extended'
  | 'hold-already-ordered'
  | 'hold-end-pending'
  | 'hold-end-required'
  | 'hold-expired'
  | 'hold-in-payment'
  | 'hold-not-found'
  | 'hold-reason-invalid'
  | 'home-banner-image-spec-invalid'
  | 'home-banner-image-too-large'
  | 'home-banner-image-type-unsupported'
  | 'home-banner-image-unknown'
  | 'home-banner-upload-expired'
  | 'home-banner-upload-not-found'
  | 'home-banner-upload-not-ready'
  | 'home-layout-invalid-content'
  | 'home-layout-invalid-period'
  | 'home-layout-production-not-approved'
  | 'human-check-required'
  | 'human-check-unavailable'
  | 'idempotency-key-invalid'
  | 'idempotency-key-reused'
  | 'idempotency-request-in-progress'
  | 'idempotent-result-superseded'
  | 'identity-required'
  | 'identity-verification-expired'
  | 'identity-verification-required'
  | 'image-limit-exceeded'
  | 'image-processing-unavailable'
  | 'image-spec-invalid'
  | 'image-too-large'
  | 'image-type-unsupported'
  | 'incident-already-declared'
  | 'incident-duty-invalid'
  | 'inquiry-body-invalid'
  | 'inquiry-closed'
  | 'inquiry-daily-limit'
  | 'inquiry-number-exhausted'
  | 'inquiry-title-invalid'
  | 'invalid-admission-device'
  | 'invalid-auto-condition'
  | 'invalid-body'
  | 'invalid-booth-token'
  | 'invalid-category'
  | 'invalid-command'
  | 'invalid-cursor'
  | 'invalid-device-key'
  | 'invalid-dpop-proof'
  | 'invalid-enrollment-code'
  | 'invalid-limit'
  | 'invalid-notify-event'
  | 'invalid-period'
  | 'invalid-placement'
  | 'invalid-priority-grant'
  | 'invalid-query'
  | 'invalid-reason'
  | 'invalid-receivable-action'
  | 'invalid-receivable-amount'
  | 'invalid-request'
  | 'invalid-seat'
  | 'invalid-time'
  | 'investigation-access-log-unavailable'
  | 'investigation-link-unavailable'
  | 'investigation-source-expired'
  | 'investigator-required'
  | 'invitation-invalid'
  | 'invitation-limit-exceeded'
  | 'invitation-not-allowed'
  | 'invitation-not-reclaimable'
  | 'invitation-state-conflict'
  | 'invitation-step-invalid'
  | 'invitation-step-out-of-order'
  | 'ip-reveal-rate-limited'
  | 'judgement-not-allowed'
  | 'judgement-required'
  | 'judgement-window-closed'
  | 'jwks-not-found'
  | 'last-login-method'
  | 'last-partner-admin'
  | 'last-passkey'
  | 'link-proposal-missing'
  | 'link-unavailable'
  | 'lobby-closed'
  | 'lobby-participant-not-found'
  | 'login-provider-not-linked'
  | 'manual-selection-required'
  | 'member-already-present'
  | 'member-code-lookup-unavailable'
  | 'member-not-found'
  | 'merch-cancel-not-allowed'
  | 'merch-item-state-conflict'
  | 'merch-options-invalid'
  | 'merch-order-in-progress'
  | 'merch-order-mixed'
  | 'merch-order-number-exhausted'
  | 'merch-product-unavailable'
  | 'merch-quantity-limit-exceeded'
  | 'merch-return-not-allowed'
  | 'merch-return-refund-started'
  | 'merch-shipment-import-invalid'
  | 'merch-sold-out'
  | 'merch-tracking-number-in-use'
  | 'merge-blocked'
  | 'merge-check-unavailable'
  | 'merge-invariant-violated'
  | 'merge-proposal-not-found'
  | 'minor-contract-birth-unavailable'
  | 'minor-contract-ci-mismatch'
  | 'minor-contract-entry-started'
  | 'minor-contract-mixed-orders'
  | 'minor-contract-not-owner'
  | 'moderation-invalid'
  | 'new-payment-paused'
  | 'next-invalid'
  | 'nickname-check-limited'
  | 'nickname-invalid'
  | 'nickname-taken'
  | 'no-placement'
  | 'not-admitted'
  | 'not-assigned'
  | 'not-found'
  | 'not-in-queue'
  | 'not-payer'
  | 'not-running'
  | 'not-verifying'
  | 'notice-invalid'
  | 'notification-cs-case-already-open'
  | 'notification-deliveries-unavailable'
  | 'notification-not-found'
  | 'notification-resend-not-allowed'
  | 'notification-resend-rate-limited'
  | 'notification-template-activation-forbidden'
  | 'notification-template-checklist-invalid'
  | 'notification-template-code-missing'
  | 'notification-template-hash-mismatch'
  | 'notification-template-invalid-state'
  | 'notification-template-reason-required'
  | 'notification-template-review-required'
  | 'notification-template-review-self-forbidden'
  | 'notification-template-version-exists'
  | 'notify-sender-unavailable'
  | 'objection-decision-invalid'
  | 'onsale-window-unavailable'
  | 'onsite-payment-unavailable'
  | 'open-delay-breaks-presale'
  | 'open-delay-closed'
  | 'open-delay-not-on-sale'
  | 'open-delay-not-reached'
  | 'open-delay-time-invalid'
  | 'open-interval-conflict'
  | 'open-maintenance-window'
  | 'open-passed'
  | 'open-too-close'
  | 'order-already-exists'
  | 'order-expired'
  | 'order-item-not-found'
  | 'order-lookup-unavailable'
  | 'order-not-found'
  | 'order-not-payable'
  | 'order-ref-invalid'
  | 'order-trail-unavailable'
  | 'other-partner-device'
  | 'outside-staff-hours'
  | 'paper-claim-not-available'
  | 'paper-exchange-not-available'
  | 'paper-receipt-mismatch'
  | 'partner-admin-required'
  | 'partner-draft-limit'
  | 'passkey-assertion-invalid'
  | 'passkey-attestation-invalid'
  | 'passkey-exists'
  | 'passkey-limit'
  | 'passkey-not-registered'
  | 'passkey-registration-invalid'
  | 'password-change-required'
  | 'password-rejected'
  | 'payer-holds'
  | 'payload-too-large'
  | 'payment-already-accepted'
  | 'payment-attempt-mismatch'
  | 'payment-attempts-exceeded'
  | 'payment-declined'
  | 'payment-failed'
  | 'payment-not-accepted'
  | 'payment-ops-already-recorded'
  | 'payment-ops-approval-mismatch'
  | 'payment-ops-approval-not-found'
  | 'payment-ops-correction-conflict'
  | 'payment-ops-precheck-failed'
  | 'payment-ops-request-open'
  | 'payout-account-already-registered'
  | 'payout-account-change-hold'
  | 'payout-account-holder-mismatch'
  | 'payout-account-mismatch'
  | 'payout-account-required'
  | 'payout-agency-update-failed'
  | 'payout-approval-amount-mismatch'
  | 'payout-approval-conflict'
  | 'payout-approval-count-mismatch'
  | 'payout-approval-currency-mismatch'
  | 'payout-approval-kind-mismatch'
  | 'payout-approval-missing'
  | 'payout-approval-not-approved'
  | 'payout-approval-quorum'
  | 'payout-approval-reused'
  | 'payout-approval-target-mismatch'
  | 'payout-approval-terms-mismatch'
  | 'payout-balance-insufficient'
  | 'payout-balance-required'
  | 'payout-balance-unconfirmed'
  | 'payout-batch-amount-mismatch'
  | 'payout-batch-empty'
  | 'payout-batch-exists'
  | 'payout-batch-not-approved'
  | 'payout-batch-not-expellable'
  | 'payout-batch-not-portone'
  | 'payout-batch-not-releasable'
  | 'payout-batch-payee-mismatch'
  | 'payout-batch-statement-conflict'
  | 'payout-dependency-unavailable'
  | 'payout-gateway-unavailable'
  | 'payout-holder-lookup-unavailable'
  | 'payout-kyc-required'
  | 'payout-not-retryable'
  | 'payout-request-rejected'
  | 'payout-retry-approval-required'
  | 'payout-sale-suspended'
  | 'payout-seller-unverified'
  | 'payout-store-required'
  | 'pg-assignment-invalid'
  | 'pg-assignment-unavailable'
  | 'pg-balance-unavailable'
  | 'pg-check-unavailable'
  | 'pg-fallback-same-provider'
  | 'pg-unavailable'
  | 'phone-verification-required'
  | 'pickup-slot-unavailable'
  | 'place-exists'
  | 'portone-transfer-conflict'
  | 'post-review-conflict'
  | 'post-review-invalid'
  | 'post-review-not-executor'
  | 'post-review-not-open'
  | 'post-review-self-confirm'
  | 'poster-not-deletable'
  | 'postponement-date-invalid'
  | 'precondition-failed'
  | 'precondition-required'
  | 'preverify-invalid'
  | 'preview-required'
  | 'prices-not-set'
  | 'priority-grant-already-used'
  | 'priority-grant-in-use'
  | 'priority-grant-not-found'
  | 'priority-grant-request-rejected'
  | 'priority-seat-only'
  | 'product-already-settled'
  | 'product-attributes-invalid'
  | 'product-fulfillment-invalid'
  | 'product-limited-qty-invalid'
  | 'product-pickup-slot-in-use'
  | 'product-pickup-slot-invalid'
  | 'product-pickup-slots-required'
  | 'product-return-address-required'
  | 'product-return-shipping-fee-required'
  | 'product-seller-not-ready'
  | 'product-settlement-source-unavailable'
  | 'product-shipping-fee-required'
  | 'product-ticket-link-invalid'
  | 'product-type-invalid'
  | 'production-approved-not-deletable'
  | 'production-delete-blocked'
  | 'production-image-not-taken-down'
  | 'production-suspended'
  | 'production-youth-harmful'
  | 'promoter-directory-unavailable'
  | 'promoter-mismatch'
  | 'provider-down'
  | 'provider-webhook-rejected'
  | 'provider-webhook-signature-invalid'
  | 'proxy-approval-forbidden'
  | 'purchase-limit-exceeded'
  | 'purchase-seq-reused'
  | 'purchase-session-ended'
  | 'purchase-signature-invalid'
  | 'purchase-unavailable'
  | 'purpose-not-supported'
  | 'push-key-invalid'
  | 'push-service-not-allowed'
  | 'query-too-short'
  | 'queue-entry-not-found'
  | 'queue-not-found'
  | 'queue-not-open'
  | 'queue-order-invalid'
  | 'queue-recovering'
  | 'queue-request-limited'
  | 'queue-ticket-expired'
  | 'queue-ticket-invalid'
  | 'queue-ticket-removed'
  | 'readiness-source-unavailable'
  | 'reason-required'
  | 'reason-too-long'
  | 'reason-too-short'
  | 'reauth-account-mismatch'
  | 'reauth-code-invalid'
  | 'reauth-failed'
  | 'reauth-required'
  | 'reauth-result-missing'
  | 'reauth-reverify-required'
  | 'reauth-stale'
  | 'reauth-step-invalid'
  | 'reauth-unavailable'
  | 'recalculation-conflict'
  | 'receivable-action-conflict'
  | 'receivable-action-failed'
  | 'receivable-billing-not-due'
  | 'receivable-movement-failed'
  | 'receivable-not-billed'
  | 'receivable-not-open'
  | 'receivable-pg-required'
  | 'receivable-status-failed'
  | 'recipient-not-found'
  | 'reclaim-appeal-window'
  | 'reclaim-not-transferred'
  | 'recommended-reason-required'
  | 'refresh-token-invalid'
  | 'refund-account-required'
  | 'refund-amount-changed'
  | 'refund-ops-conflict'
  | 'refund-rejected'
  | 'reissue-at-booth'
  | 'reissue-required'
  | 'rejection-not-allowed'
  | 'reoffer-not-allowed'
  | 'report-invalid'
  | 'report-limited'
  | 'request-rejected'
  | 'reserved-seat-invited'
  | 'reserved-seat-schedule-invalid'
  | 'reserved-seat-state-conflict'
  | 'reserved-seats-closed'
  | 'restricted-view-not-marked'
  | 'restriction-too-long'
  | 'retention-ended'
  | 'retention-hold-access-log-unavailable'
  | 'retention-hold-exists'
  | 'retention-hold-self-release'
  | 'retention-hold-state-conflict'
  | 'retention-hold-target-erased'
  | 'retention-hold-unavailable'
  | 'return-pickup-required'
  | 'review-already-written'
  | 'review-eligibility-unavailable'
  | 'review-event-cancelled'
  | 'review-feature-off'
  | 'review-hidden-by-notice'
  | 'review-id-duplicate'
  | 'review-image-invalid'
  | 'review-image-limited'
  | 'review-image-missing'
  | 'review-image-rejected'
  | 'review-image-too-large'
  | 'review-image-unavailable'
  | 'review-invalid'
  | 'review-no-reports'
  | 'review-not-author'
  | 'review-not-ended'
  | 'review-not-hidden'
  | 'review-not-moderation-target'
  | 'review-not-purchaser'
  | 'review-self-report'
  | 'role-group-mismatch'
  | 'rotation-too-soon'
  | 'sale-eligibility-list-limit'
  | 'sale-eligibility-list-locked'
  | 'sale-eligibility-required'
  | 'sale-eligibility-upload-limited'
  | 'sale-eligibility-upload-rejected'
  | 'sale-eligibility-upload-too-large'
  | 'sale-ended'
  | 'sale-not-publishable'
  | 'sale-not-suspended'
  | 'sale-paused'
  | 'sale-policy-denied'
  | 'sale-policy-invalid'
  | 'sale-review-already-submitted'
  | 'sale-review-artists-missing'
  | 'sale-review-gate-zone-missing'
  | 'sale-review-images-missing'
  | 'sale-review-list-missing'
  | 'sale-review-not-approved'
  | 'sale-review-not-cancellable'
  | 'sale-review-not-submitted'
  | 'sale-review-open-passed'
  | 'sale-review-payout-registration-incomplete'
  | 'sale-review-pg-unavailable'
  | 'sale-review-place-missing'
  | 'sale-review-producer-missing'
  | 'sale-review-request-invalid'
  | 'sale-review-scales-missing'
  | 'sale-review-seatmap-missing'
  | 'sale-setting-locked'
  | 'sale-stop-unavailable'
  | 'sale-suspension-conflict'
  | 'sales-report-not-ready'
  | 'scale-change-closed'
  | 'scale-change-not-approved'
  | 'scale-change-not-up'
  | 'scanner-auth-unavailable'
  | 'scanner-device-inactive'
  | 'scanner-device-key-in-use'
  | 'scanner-device-not-found'
  | 'scanner-event-mismatch'
  | 'scanner-flag-not-found'
  | 'scanner-login-rate-limited'
  | 'scanner-origin-forbidden'
  | 'scanner-override-forbidden'
  | 'scanner-package-rate-limited'
  | 'scanner-placement-in-use'
  | 'scanner-placement-reentry-not-allowed'
  | 'seat-already-held'
  | 'seat-not-reservable'
  | 'seat-recently-released'
  | 'seat-store-unavailable'
  | 'seatmap-geometry-locked'
  | 'seatmap-import-rejected'
  | 'seatmap-import-too-large'
  | 'seatmap-invalid'
  | 'seatmap-not-created'
  | 'seatmap-publish-unavailable'
  | 'seatmap-replace-required'
  | 'seatmap-worker-unavailable'
  | 'seats-not-found'
  | 'security-incident-state-conflict'
  | 'self-target-forbidden'
  | 'self-transfer'
  | 'seller-change-category-invalid'
  | 'seller-change-decided'
  | 'seller-change-invalid'
  | 'seller-change-pending'
  | 'seller-change-reason-required'
  | 'seller-review-role-required'
  | 'seq-not-in-checkpoint'
  | 'server-busy'
  | 'session-not-found'
  | 'settlement-adjustment-already-applied'
  | 'settlement-adjustment-applied'
  | 'settlement-adjustment-approval-amount-mismatch'
  | 'settlement-adjustment-approval-kind-mismatch'
  | 'settlement-adjustment-approval-missing'
  | 'settlement-adjustment-approval-not-approved'
  | 'settlement-adjustment-approval-quorum'
  | 'settlement-adjustment-approval-reason-mismatch'
  | 'settlement-adjustment-approval-requester-mismatch'
  | 'settlement-adjustment-approval-reused'
  | 'settlement-adjustment-approval-target-mismatch'
  | 'settlement-adjustment-dispute-in-progress'
  | 'settlement-adjustment-dispute-mismatch'
  | 'settlement-adjustment-dispute-not-open'
  | 'settlement-adjustment-not-allowed'
  | 'settlement-adjustment-note-required'
  | 'settlement-adjustment-pending'
  | 'settlement-adjustment-void'
  | 'settlement-commission-rate-invalid'
  | 'settlement-dependency-unavailable'
  | 'settlement-dispute-adjustment-required'
  | 'settlement-dispute-already-resolved'
  | 'settlement-dispute-detail-required'
  | 'settlement-dispute-not-open'
  | 'settlement-dispute-window-closed'
  | 'settlement-not-disputable'
  | 'settlement-not-disputed'
  | 'settlement-not-reconfirmable'
  | 'settlement-period-invalid'
  | 'settlement-request-rejected'
  | 'settlement-sale-not-resumed'
  | 'settlement-sale-still-suspended'
  | 'settlement-state-conflict'
  | 'settlement-statement-conflict'
  | 'signup-already-completed'
  | 'sold-out'
  | 'staff-account-inactive'
  | 'staff-assignment-exists'
  | 'staff-assignment-missing'
  | 'staff-invitation-already-accepted'
  | 'staff-invitation-duplicate'
  | 'staff-invitation-email-mismatch'
  | 'staff-invitation-email-unverified'
  | 'staff-invite-mail-unavailable'
  | 'statement-recalculation-pending'
  | 'subscription-limit'
  | 'support-unavailable'
  | 'ticket-ended'
  | 'ticket-entered'
  | 'ticket-issue-not-approved'
  | 'ticket-on-paper'
  | 'too-many-audit-records'
  | 'too-many-requests'
  | 'toss-seller-registration-failed'
  | 'totp-enrollment-invalid'
  | 'totp-not-registered'
  | 'transfer-closed'
  | 'transfer-expired'
  | 'transfer-locked'
  | 'transfer-lookup-limited'
  | 'transfer-not-allowed'
  | 'transfer-not-offered'
  | 'transfer-pending'
  | 'trigger-deferred'
  | 'unauthenticated'
  | 'under-14'
  | 'unknown-promoter'
  | 'unknown-widget-key'
  | 'unlock-code-invalid'
  | 'unlock-link-invalid'
  | 'unlock-link-resend-limit'
  | 'user-code-unavailable'
  | 'validation-failed'
  | 'verification-not-found'
  | 'verification-submit-limited'
  | 'version-conflict'
  | 'voucher-unavailable'
  | 'walkup-sale-in-progress'
  | 'walkup-sale-not-cancellable'
  | 'walkup-sale-state-conflict'
  | 'walkup-seat-unavailable'
  | 'webhook-delivery-not-redeliverable'
  | 'webhook-endpoint-disabled'
  | 'webhook-test-too-soon'
  | 'webhook-url-not-allowed'
  | 'wish-limit'
  | 'withdrawal-confirmation-required'
  | 'withdrawal-not-held'
  | 'withdrawal-pending';

export const PROBLEM_TYPE_BASE = "https://peaket.example/problems/";

/** 이름마다 상태 코드와 제목(제목은 화면에 보이지 않는다. 화면은 문구 키로 고른다, docs/frontend.md §5.12) */
export const PROBLEM_TYPES = {
  'access-finding-evidence-not-recorded': { status: 404, title: "자동 탐지 근거가 없는 이상 건입니다" },
  'access-finding-self-resolution': { status: 403, title: "점검 대상 본인은 종결할 수 없습니다. 다른 commander가 종결합니다" },
  'access-review-forbidden': { status: 403, title: "접속기록 점검은 commander만 볼 수 있습니다" },
  'access-review-state-conflict': { status: 409, title: "지금 접속기록 점검 상태에서는 할 수 없습니다" },
  'account-closing': { status: 409, title: "탈퇴를 처리하는 중인 계정입니다" },
  'action-target-invalid': { status: 422, title: "조치 대상 계정·표가 올바르지 않습니다" },
  'admin-account-locked': { status: 423, title: "계정이 잠겼습니다" },
  'admin-account-state-conflict': { status: 409, title: "지금 계정 상태에서는 할 수 없습니다" },
  'admin-account-unavailable': { status: 503, title: "관리 계정 서비스에 닿지 못했습니다" },
  'admin-email-in-use': { status: 409, title: "이미 쓰는 이메일입니다" },
  'admin-login-busy': { status: 429, title: "잠시 뒤 다시 시도해 주세요" },
  'admin-login-code-invalid': { status: 401, title: "인증 앱 코드가 맞지 않습니다" },
  'admin-login-failed': { status: 401, title: "이메일이나 비밀번호가 맞지 않습니다" },
  'admin-login-step-invalid': { status: 401, title: "처음부터 다시 로그인해 주세요" },
  'admin-login-unavailable': { status: 503, title: "잠시 뒤 다시 시도해 주세요" },
  'admin-role-not-allowed': { status: 403, title: "이 역할로는 초대할 수 없습니다" },
  'admission-device-limit': { status: 409, title: "등록할 수 있는 입장 기기 수를 넘었습니다(최대 3대)" },
  'admission-purchase-limit': { status: 409, title: "이미 이 공연의 예매 한도를 채웠습니다" },
  'admission-token-invalid': { status: 401, title: "입장 확인이 끝났습니다" },
  'alert-issue-relay-unavailable': { status: 502, title: "경보 티켓을 만들지 못했습니다" },
  'already-admitted': { status: 409, title: "이 회차에 이미 입장했습니다" },
  'already-approved': { status: 409, title: "이미 확정된 요청입니다" },
  'already-in-queue': { status: 409, title: "이미 대기 중입니다" },
  'already-reported': { status: 409, title: "이미 신고한 후기입니다" },
  'already-verified': { status: 409, title: "이미 본인확인을 마친 계정입니다" },
  'already-waiting': { status: 409, title: "이미 다른 곳에서 대기 중입니다" },
  'amount-mismatch': { status: 400, title: "결제 금액이 주문 금액과 다릅니다" },
  'analysis-assistant-closed': { status: 503, title: "분석 도우미를 아직 켜지 않았습니다" },
  'analysis-limit-reached': { status: 429, title: "분석 도우미에 물을 수 있는 횟수를 다 썼습니다" },
  'analysis-pin-limit': { status: 409, title: "고정한 차트가 너무 많습니다" },
  'analysis-question-running': { status: 409, title: "앞 질문의 답을 만들고 있습니다" },
  'analysis-review-not-assigned': { status: 403, title: "확인 담당자가 아닙니다" },
  'analysis-review-state': { status: 409, title: "지금은 할 수 없는 확인 단계입니다" },
  'analysis-settings-not-ready': { status: 422, title: "여는 조건을 채우지 못했습니다" },
  'anchor-unavailable': { status: 503, title: "외부 앵커를 지금 쓸 수 없습니다" },
  'appeal-body-too-long': { status: 400, title: "소명 내용은 2,000자까지 쓸 수 있습니다" },
  'appeal-content-invalid': { status: 422, title: "소명 내용을 확인해 주세요" },
  'appeal-decision-invalid': { status: 422, title: "소명 판단이 올바르지 않습니다" },
  'appeal-due-after-entry': { status: 422, title: "소명 기한은 입장 시작 전이어야 합니다" },
  'appeal-due-not-passed': { status: 409, title: "소명 기한이 지나지 않았습니다" },
  'appeal-due-too-short': { status: 422, title: "소명 기한은 지금부터 24시간 이상이어야 합니다" },
  'appeal-notice-not-delivered': { status: 409, title: "소명 요청이 고객에게 전달됐다는 기록이 없어 조치할 수 없습니다" },
  'appeal-pending': { status: 409, title: "판단 전 소명이 있습니다" },
  'appeal-state-invalid': { status: 409, title: "지금 상태에서는 소명을 낼 수 없습니다" },
  'appeal-target-invalid': { status: 422, title: "소명 대상 계정이 올바르지 않습니다" },
  'approval-already-open': { status: 409, title: "열린 조치 승인 업무가 있습니다" },
  'approval-conflict': { status: 409, title: "다른 사람이 먼저 처리했습니다" },
  'approval-evidence-required': { status: 422, title: "증빙 확인 사실이 필요합니다" },
  'approval-execution-failed': { status: 502, title: "승인 업무 실행에 실패했습니다" },
  'approval-execution-unavailable': { status: 503, title: "ticket-svc에 연결하지 못했습니다" },
  'approval-expired': { status: 409, title: "승인 기한이 지났습니다" },
  'approval-id-invalid': { status: 400, title: "승인 ID가 맞지 않습니다" },
  'approval-kind-not-allowed': { status: 422, title: "이 경로로 만들 수 없는 승인 종류입니다" },
  'approval-kind-not-supported': { status: 422, title: "이 경로로 만들 수 없는 승인 종류입니다" },
  'approval-link-unavailable': { status: 503, title: "승인 업무 연결을 사용할 수 없습니다" },
  'approval-not-pending': { status: 409, title: "승인 대기 중인 업무가 아닙니다" },
  'approval-reason-required': { status: 422, title: "승인 사유를 적어 주세요" },
  'approval-refund-amount-mismatch': { status: 422, title: "승인 금액과 환급 금액이 다릅니다" },
  'approval-refund-conflict': { status: 409, title: "같은 승인 ID에 다른 환급 요청이 왔습니다" },
  'approval-role-required': { status: 403, title: "이 승인 업무를 승인할 역할이 아닙니다" },
  'approval-scope-invalid': { status: 422, title: "요청 범위 밖의 대상입니다" },
  'approval-self-not-allowed': { status: 403, title: "요청자는 승인할 수 없습니다" },
  'approval-target-changed': { status: 409, title: "대상이 바뀌어 승인할 수 없습니다" },
  'approval-target-not-found': { status: 404, title: "승인 대상을 찾지 못했습니다" },
  'approval-vote-duplicate': { status: 409, title: "이미 표를 냈습니다" },
  'approver-ineligible': { status: 403, title: "판정자는 확정할 수 없습니다" },
  'artist-exists': { status: 409, title: "같은 이름의 아티스트가 있습니다" },
  'assignment-required': { status: 422, title: "승인할 배정을 하나 골라 주세요" },
  'audit-chain-broken': { status: 409, title: "감사 체인 구간이 비었습니다" },
  'audit-export-unavailable': { status: 503, title: "접속기록을 남기지 못해 내보내지 않았습니다" },
  'authz-unavailable': { status: 503, title: "권한을 확인하지 못했습니다" },
  'auto-assign-not-supported': { status: 400, title: "좌석 자동 배정은 아직 받지 않습니다" },
  'auto-condition-invalid': { status: 400, title: "희망 조건이 올바르지 않습니다" },
  'batching': { status: 503, title: "순서를 정하는 중입니다. 잠시 뒤 다시 시도해 주세요" },
  'booker-check-limited': { status: 429, title: "예매자 확인을 여러 번 틀렸습니다. 잠시 뒤 다시 해 주세요" },
  'booker-not-matched': { status: 404, title: "예매번호나 예매자 정보가 맞지 않습니다" },
  'booking-number-exhausted': { status: 503, title: "오늘 예매번호가 모두 소진되어 주문을 받을 수 없습니다" },
  'booking-restricted': { status: 403, title: "예매가 제한된 계정입니다" },
  'booking-restriction-ended': { status: 409, title: "이미 끝난 예매 제한입니다" },
  'booking-restriction-needs-case': { status: 409, title: "부정 예매로 건 제한은 조사 사건에서 풉니다" },
  'booth-before-entry': { status: 409, title: "입장 시작 전에는 온라인으로 다시 받아야 합니다" },
  'booth-code-expired': { status: 410, title: "부스 코드가 만료되었거나 이미 사용되었습니다" },
  'booth-consent-required': { status: 422, title: "부스 대조 목적 동의가 필요합니다" },
  'booth-mismatch': { status: 409, title: "티켓 보유자와 다른 분입니다" },
  'booth-not-authorized': { status: 403, title: "부스 재발급 허용이 없거나 10분이 지났습니다" },
  'booth-rate-limited': { status: 429, title: "부스 코드 시도가 너무 많습니다. 잠시 뒤 다시 시도해 주세요" },
  'bot-review-already-recorded': { status: 409, title: "이미 판정을 기록한 표본입니다" },
  'bot-review-assign-conflict': { status: 409, title: "표본 배치를 만드는 요청이 겹쳤습니다" },
  'bot-review-claim-in-progress': { status: 409, title: "다른 요청이 이 세션의 판정을 반영하는 중입니다" },
  'bot-review-evidence-required': { status: 422, title: "봇으로 판정하려면 행동 요약 밖의 근거가 하나 이상 필요합니다" },
  'bot-review-label-unavailable': { status: 503, title: "봇 라벨을 반영하지 못했습니다" },
  'bot-review-not-ready': { status: 404, title: "이 회차의 검토 표본이 아직 없습니다" },
  'bot-review-source-unavailable': { status: 503, title: "표본 후보 원장에 닿지 못했습니다" },
  'box-office-closed': { status: 409, title: "매표소가 열려 있지 않습니다" },
  'box-office-disabled': { status: 409, title: "이 회차는 매표소 판매를 켜지 않았습니다" },
  'box-office-not-ready': { status: 409, title: "온라인 판매가 아직 끝나지 않아 매표소를 열 수 없습니다" },
  'box-office-unsettled': { status: 409, title: "결과를 확인하지 못한 판매가 남아 있습니다" },
  'business-info-changed': { status: 409, title: "그 사이 사업자 정보가 바뀌었습니다" },
  'business-info-incomplete': { status: 422, title: "사업자등록번호·상호·대표자가 모두 있어야 확인할 수 있습니다" },
  'cancel-deadline-passed': { status: 409, title: "취소할 수 있는 시각이 지났습니다" },
  'cancellation-conflict': { status: 409, title: "지금은 취소할 수 없습니다" },
  'cancellation-not-account-pending': { status: 409, title: "환급 계좌를 기다리는 취소가 아닙니다" },
  'cancellation-not-found': { status: 404, title: "취소를 찾을 수 없습니다" },
  'case-action-not-applicable': { status: 409, title: "이 건 종류에는 이 처리가 없습니다" },
  'case-already-resolved': { status: 409, title: "이미 해결한 건입니다" },
  'case-assignee-invalid': { status: 422, title: "맡길 수 없는 계정입니다" },
  'case-cancellation-not-voidable': { status: 409, title: "이미 환급·무효로 끝난 취소입니다" },
  'case-cancellation-void-failed': { status: 409, title: "취소 행을 무효로 끝내지 못했습니다" },
  'case-entry-record-missing': { status: 409, title: "입장 기록이 없어 취소를 무효로 할 수 없습니다" },
  'case-link-unavailable': { status: 503, title: "CS 처리함 건을 만들 수 없습니다" },
  'case-not-actioned': { status: 409, title: "조치하지 않은 사건입니다" },
  'case-not-flagged': { status: 409, title: "이상 표시 건이 아닙니다" },
  'case-not-inquiry': { status: 409, title: "문의가 이어진 건이 아닙니다" },
  'case-not-refundable': { status: 409, title: "시스템 잘못 환불 대상 건이 아닙니다" },
  'case-nothing-to-refund': { status: 409, title: "환급할 남은 금액이 없습니다" },
  'case-result-note-required': { status: 422, title: "결과 메모를 적어 주세요" },
  'case-status-transition-invalid': { status: 422, title: "지금 상태에서 바꿀 수 없는 상태입니다" },
  'case-update-not-allowed': { status: 403, title: "이 건을 고칠 수 있는 역할이 아닙니다" },
  'checkpoint-empty': { status: 409, title: "묶을 감사 기록이 없습니다" },
  'checkpoint-not-ready': { status: 409, title: "아직 서명하지 않았거나 옛 체크포인트입니다" },
  'command-dispatch-failed': { status: 502, title: "명령을 대상에 보내지 못했습니다. 다시 시도해 주세요" },
  'command-not-executable': { status: 409, title: "실행할 수 있는 명령이 아닙니다" },
  'command-not-failed': { status: 409, title: "실패한 명령만 다시 시도할 수 있습니다" },
  'command-not-pending': { status: 409, title: "승인 대기 중인 명령이 아닙니다" },
  'command-not-revertible': { status: 409, title: "되돌릴 수 있는 명령이 아닙니다" },
  'command-out-of-range': { status: 422, title: "안전 허용 범위 밖의 명령입니다" },
  'command-requester-cannot-approve': { status: 403, title: "요청한 분은 승인할 수 없습니다" },
  'command-role-forbidden': { status: 403, title: "이 명령을 할 수 있는 역할이 아닙니다" },
  'commander-removal-needs-role-change': { status: 409, title: "commander 역할을 먼저 바꿔 주세요" },
  'commander-required': { status: 403, title: "간격 예외는 commander만 쓸 수 있습니다" },
  'compensation-not-account-pending': { status: 409, title: "배상 계좌를 기다리는 건이 아닙니다" },
  'compensation-transfer-failed': { status: 422, title: "배상금 송금이 실패했습니다. 고객센터가 이어 봅니다" },
  'compensation-transfer-unavailable': { status: 503, title: "지금은 배상금을 보낼 수 없습니다" },
  'compliance-audit-unavailable': { status: 503, title: "통보 감사 기록을 남기지 못했습니다" },
  'compliance-core-unavailable': { status: 503, title: "core-svc 통보 경로에 닿지 못했습니다" },
  'compliance-document-not-ready': { status: 409, title: "악성 코드 검사를 통과하지 않아 내려받을 수 없습니다" },
  'compliance-document-storage-unavailable': { status: 503, title: "법정 원본 저장소를 쓸 수 없습니다" },
  'compliance-document-too-large': { status: 413, title: "원본은 한 파일 20MB까지 올릴 수 있습니다" },
  'compliance-document-type-invalid': { status: 415, title: "PDF만 올릴 수 있습니다(확장자 .pdf와 첫 바이트 %PDF-)" },
  'compliance-notice-conflict': { status: 409, title: "지금 통보 상태에서는 할 수 없습니다" },
  'compliance-notice-invalid': { status: 422, title: "법정 통보 내용이 올바르지 않습니다" },
  'consent-kind-invalid': { status: 400, title: "선택 동의 종류가 아닙니다" },
  'consent-required': { status: 422, title: "동의가 필요합니다" },
  'consent-version-outdated': { status: 422, title: "동의 문안이 바뀌었습니다. 다시 확인해 주세요" },
  'contact-required': { status: 422, title: "연락처를 등록해 주세요" },
  'contact-unavailable': { status: 503, title: "연락처를 확인하지 못했습니다" },
  'contact-verification-required': { status: 422, title: "새 번호로 휴대폰 본인확인을 해 주세요" },
  'contract-apply-failed': { status: 503, title: "계약 조건을 적용하지 못했습니다" },
  'contract-approval-conflict': { status: 409, title: "다른 사람이 먼저 처리했습니다" },
  'contract-approval-not-pending': { status: 409, title: "승인 대기 중인 계약 변경이 아닙니다" },
  'contract-change-empty': { status: 422, title: "바꿀 칸이 없거나 지금 값과 같습니다" },
  'contract-change-pending': { status: 409, title: "이미 승인 대기 중인 계약 변경이 있습니다" },
  'contract-terms-changed': { status: 409, title: "그 사이 지금 계약이 바뀌었습니다" },
  'contract-terms-invalid': { status: 422, title: "계약 조건 값이 올바르지 않습니다" },
  'contract-terms-missing': { status: 409, title: "지금 계약 조건이 없습니다" },
  'cs-case-waiting': { status: 503, title: "같은 대상의 다른 건을 해결한 뒤 엽니다" },
  'current-password-invalid': { status: 422, title: "지금 비밀번호가 맞지 않습니다" },
  'data-request-checklist-failed': { status: 422, title: "법적 요건 점검표를 통과하지 못했습니다" },
  'data-request-event-mismatch': { status: 409, title: "기관 요청의 회차가 다릅니다" },
  'data-request-not-approved': { status: 409, title: "승인된 기관 요청이 아닙니다" },
  'data-request-not-found': { status: 404, title: "없는 기관 요청입니다" },
  'data-request-required': { status: 422, title: "접수된 기관 요청이 필요합니다" },
  'data-request-scope-invalid': { status: 422, title: "추출 범위가 요청서 밖입니다" },
  'data-request-self-approval': { status: 403, title: "요청자 본인은 승인하거나 거부할 수 없습니다" },
  'data-request-state-conflict': { status: 409, title: "지금 자료 요청 상태에서는 할 수 없습니다" },
  'data-request-submission-mismatch': { status: 422, title: "제출 파일의 SHA-256이 승인 때 만든 파일과 다릅니다" },
  'deadline-exceeded': { status: 504, title: "남은 처리 시간이 모자라 요청을 끝내지 못했습니다" },
  'decision-input-invalid': { status: 422, title: "결정 기록 입력이 업무 규칙에 맞지 않습니다" },
  'decision-state-conflict': { status: 409, title: "이미 확인했거나 철회한 결정입니다" },
  'dependency-unavailable': { status: 503, title: "의존 서비스를 잠시 쓸 수 없습니다" },
  'designation-conflict': { status: 409, title: "함께 가질 수 없는 지정이 있습니다" },
  'designation-exists': { status: 409, title: "이미 같은 지정이 있습니다" },
  'designation-target-not-commander': { status: 422, title: "commander 계정에만 줄 수 있는 지정입니다" },
  'designation-target-not-eligible': { status: 422, title: "이 계정에는 줄 수 없는 지정입니다" },
  'device-approval-conflict': { status: 409, title: "다른 승인이 먼저 처리되었습니다. 새 승인을 시작해 주세요" },
  'device-revoked': { status: 403, title: "폐기된 스캐너 기기입니다" },
  'device-unregistered': { status: 403, title: "등록되지 않은 스캐너 기기입니다" },
  'duplicate-account': { status: 409, title: "이미 다른 계정에서 본인확인한 분입니다. 그 계정으로 로그인해 주세요" },
  'duplicate-admission': { status: 409, title: "이미 다른 기기나 탭에서 입장했습니다" },
  'enrollment-code-expired': { status: 410, title: "등록 코드가 만료되었거나 이미 사용되었습니다" },
  'enrollment-rate-limited': { status: 429, title: "등록 시도가 너무 많습니다. 잠시 뒤 다시 시도해 주세요" },
  'entry-closed-too-early': { status: 422, title: "역할 유효 끝보다 이른 마감 시각입니다" },
  'entry-recorded': { status: 409, title: "입장 기록이 있어 돌려줄 수 없습니다" },
  'entry-started': { status: 409, title: "입장이 시작되어 할 수 없습니다" },
  'escrow-partial-not-allowed': { status: 409, title: "구매를 확정한 뒤에 일부 상품을 취소·반품할 수 있습니다" },
  'event-cancellation-active': { status: 409, title: "이미 진행 중인 회차 취소 요청이 있습니다" },
  'event-cancellation-conflict': { status: 409, title: "다른 사람이 먼저 처리했습니다" },
  'event-cancellation-not-requested': { status: 404, title: "취소·연기 요청이 아직 없습니다" },
  'event-cancelled': { status: 409, title: "취소가 확정된 회차입니다" },
  'event-commission-rate-unavailable': { status: 503, title: "회차 수수료율을 확인할 수 없습니다" },
  'event-ended': { status: 409, title: "공연이 끝나 요청할 수 없습니다" },
  'event-refund-unavailable': { status: 503, title: "일괄 환불 실행기를 쓸 수 없습니다" },
  'event-report-not-ready': { status: 404, title: "이 단계의 리포트가 아직 없습니다" },
  'event-schedule-invalid': { status: 422, title: "회차 일정이 맞지 않습니다" },
  'event-settlement-source-unavailable': { status: 503, title: "회차 정산 원천을 읽을 수 없습니다" },
  'event-status-conflict': { status: 409, title: "회차 상태와 맞지 않습니다" },
  'event-suspended': { status: 410, title: "판매가 중지된 공연입니다" },
  'evidence-disposed': { status: 410, title: "파기된 증거 묶음입니다" },
  'evidence-integrity-mismatch': { status: 409, title: "증거 묶음의 해시가 맞지 않습니다" },
  'evidence-not-sealed': { status: 409, title: "아직 봉인하지 않은 증거 묶음입니다" },
  'export-format-unavailable': { status: 503, title: "이 파일 형식은 아직 만들 수 없습니다" },
  'export-rate-limited': { status: 429, title: "증거 내보내기 하루 한도를 넘었습니다" },
  'export-rows-exceeded': { status: 422, title: "한 번에 내려받을 수 있는 행 수를 넘었습니다" },
  'external-post-capture-pixel-too-large': { status: 422, title: "화면 캡처의 화소가 너무 많습니다" },
  'external-post-capture-too-large': { status: 413, title: "화면 캡처는 10MB까지 올릴 수 있습니다" },
  'external-post-capture-type-invalid': { status: 415, title: "PNG, JPEG, PDF 캡처만 올릴 수 있습니다" },
  'external-post-scan-pending': { status: 409, title: "악성 코드 검사가 아직 끝나지 않았습니다" },
  'external-post-source-invalid': { status: 422, title: "신고 출처가 올바르지 않습니다" },
  'external-post-view-unavailable': { status: 409, title: "보기용 사본을 만들 수 없는 게시물입니다" },
  'extra-open-closed': { status: 409, title: "취소할 수 있는 추가 오픈이 없습니다" },
  'extra-open-exists': { status: 409, title: "이미 예정된 추가 오픈이 있습니다" },
  'extra-open-not-on-sale': { status: 422, title: "판매 승인되어 이미 오픈한 회차만 추가 오픈을 정할 수 있습니다" },
  'extra-open-not-reached': { status: 503, title: "추가 오픈이 대기열에 아직 닿지 못했습니다" },
  'extra-open-time-invalid': { status: 422, title: "추가 오픈으로 정할 수 없는 시각입니다" },
  'fan-access-log-unavailable': { status: 503, title: "접속기록을 남기지 못해 원문을 주지 않습니다" },
  'fan-list-forbidden': { status: 403, title: "팬 조회를 볼 권한이 없습니다" },
  'fan-lookup-limited': { status: 429, title: "팬 찾기 요청이 너무 많습니다. 잠시 뒤 다시 시도해 주세요" },
  'fan-lookup-unavailable': { status: 503, title: "팬 조회 원천을 잠시 쓸 수 없습니다" },
  'fan-queue-forbidden': { status: 403, title: "본인 확인을 요청한 문의·건으로는 대기 참여를 볼 수 없습니다" },
  'fan-unmask-limited': { status: 429, title: "가린 값 열람이 하루 한도를 넘었습니다" },
  'feature-off': { status: 409, title: "아직 열지 않은 기능입니다" },
  'field-not-on-order': { status: 422, title: "주문에는 이메일이 없습니다. 계정의 이메일은 주문 없이 열어 주세요" },
  'first-partner-account-must-be-admin': { status: 422, title: "파트너사의 첫 계정은 관리자여야 합니다" },
  'forbidden': { status: 403, title: "권한이 없습니다" },
  'fraud-action-requires-case-request': { status: 422, title: "FRAUD_ACTION은 사건 조치 요청 경로로만 만듭니다" },
  'fraud-approver-ineligible': { status: 403, title: "이 사건을 승인할 수 없는 계정입니다" },
  'fraud-case-exists': { status: 409, title: "이 묶음으로 만든 사건이 이미 있습니다" },
  'fraud-case-not-found': { status: 404, title: "조사 사건을 찾을 수 없습니다" },
  'fraud-case-state': { status: 409, title: "지금 사건 상태에서는 할 수 없습니다" },
  'fraud-report-not-ready': { status: 404, title: "부정 예매 리포트가 아직 없습니다" },
  'fraud-rule-trial-disabled': { status: 403, title: "이 환경에서는 규칙 돌려 보기를 쓸 수 없습니다" },
  'fraud-rule-trial-in-progress': { status: 409, title: "이 회차에서 다른 시험을 계산하고 있습니다" },
  'fraud-rule-trial-invalid': { status: 422, title: "바꿀 값이 범위를 벗어났거나 지금 값과 같습니다" },
  'fraud-rule-trial-list-expired': { status: 410, title: "걸린 목록의 보존 기간이 지났습니다" },
  'fraud-rule-trial-rate-limited': { status: 429, title: "오늘 돌릴 수 있는 횟수를 다 썼습니다" },
  'fraud-run-in-progress': { status: 409, title: "분석이 아직 돌고 있습니다" },
  'fraud-run-not-done': { status: 409, title: "이 회차의 후보 묶음이 나온 뒤에 돌릴 수 있습니다" },
  'fraud-run-not-failed': { status: 409, title: "다시 돌릴 실패한 분석이 없습니다" },
  'fraud-run-retrying': { status: 409, title: "분석을 자동으로 다시 시도하고 있습니다" },
  'fraud-summary-not-viewed': { status: 409, title: "사건 요약을 먼저 열어 보세요" },
  'gate-status-unavailable': { status: 503, title: "입장 현황을 읽지 못했습니다" },
  'graph-node-not-ip': { status: 422, title: "그 사건 그래프의 IP 점이 아닙니다" },
  'guarantee-basis-unavailable': { status: 422, title: "보증 한도를 계산할 정산서가 없습니다" },
  'guarantee-capacity-exhausted': { status: 409, title: "계약 보증 한도를 모두 썼습니다" },
  'guarantee-conflict': { status: 409, title: "미수금 잔액이 다른 처리와 겹쳤습니다" },
  'guarantee-contract-missing': { status: 409, title: "지금 계약 조건이 없습니다" },
  'guarantee-contract-unavailable': { status: 503, title: "보증 계약을 확인할 수 없습니다" },
  'guarantee-not-due': { status: 409, title: "미수금 발생 30일이 지나야 보증으로 충당할 수 있습니다" },
  'guarantee-not-open': { status: 409, title: "열린 미수금이 아닙니다" },
  'hold-already-extended': { status: 409, title: "이미 연장한 홀드입니다" },
  'hold-already-ordered': { status: 409, title: "이 좌석으로 만든 주문이 이미 있습니다" },
  'hold-end-pending': { status: 409, title: "보존 끝 확인을 기다리는 요청이 있습니다" },
  'hold-end-required': { status: 409, title: "보존 끝을 확인하기 전에는 파기 시각을 정할 수 없습니다" },
  'hold-expired': { status: 409, title: "홀드가 끝났습니다" },
  'hold-in-payment': { status: 409, title: "결제가 진행 중인 홀드입니다" },
  'hold-not-found': { status: 404, title: "홀드를 찾을 수 없습니다" },
  'hold-reason-invalid': { status: 422, title: "지금 보존 이유에서는 보존 끝을 요청할 수 없습니다" },
  'home-banner-image-spec-invalid': { status: 422, title: "가로 1,240×400px 이상 이미지만 배너로 쓸 수 있습니다" },
  'home-banner-image-too-large': { status: 413, title: "배너 이미지는 10MB까지 올릴 수 있습니다" },
  'home-banner-image-type-unsupported': { status: 415, title: "JPEG·PNG·WebP 이미지만 올릴 수 있습니다" },
  'home-banner-image-unknown': { status: 422, title: "먼저 올린 배너 이미지만 쓸 수 있습니다" },
  'home-banner-upload-expired': { status: 410, title: "올리기 주소의 유효 시간이 지났습니다" },
  'home-banner-upload-not-found': { status: 404, title: "올리기 주소가 가리키는 이미지가 없습니다" },
  'home-banner-upload-not-ready': { status: 409, title: "이미 처리를 시작한 이미지입니다" },
  'home-layout-invalid-content': { status: 422, title: "홈 구성이 규칙에 맞지 않습니다" },
  'home-layout-invalid-period': { status: 422, title: "노출 끝은 시작 뒤여야 합니다" },
  'home-layout-production-not-approved': { status: 422, title: "판매 승인된 공연만 넣을 수 있습니다" },
  'human-check-required': { status: 428, title: "사람 확인을 마친 뒤 다시 시도해 주세요" },
  'human-check-unavailable': { status: 503, title: "잠시 뒤 다시 시도해 주세요" },
  'idempotency-key-invalid': { status: 400, title: "멱등 키(Idempotency-Key)가 없거나 형식이 맞지 않습니다" },
  'idempotency-key-reused': { status: 422, title: "같은 멱등 키를 다른 요청에 썼습니다" },
  'idempotency-request-in-progress': { status: 409, title: "같은 요청을 아직 처리하고 있습니다" },
  'idempotent-result-superseded': { status: 409, title: "이 요청은 이미 처리됐고 그 결과가 뒤에 바뀌었습니다" },
  'identity-required': { status: 403, title: "휴대폰 본인확인을 먼저 해 주세요" },
  'identity-verification-expired': { status: 403, title: "휴대폰 본인확인을 다시 해 주세요" },
  'identity-verification-required': { status: 403, title: "휴대폰 본인확인을 먼저 해 주세요" },
  'image-limit-exceeded': { status: 409, title: "포스터 1장과 상세 이미지 10장까지 올릴 수 있습니다" },
  'image-processing-unavailable': { status: 503, title: "이미지를 잠시 확인할 수 없습니다" },
  'image-spec-invalid': { status: 422, title: "이미지 기준에 맞지 않습니다" },
  'image-too-large': { status: 413, title: "한 장에 10MB까지 올릴 수 있습니다" },
  'image-type-unsupported': { status: 415, title: "JPEG, PNG, WebP 이미지만 올릴 수 있습니다" },
  'incident-already-declared': { status: 409, title: "이미 선언한 인시던트입니다" },
  'incident-duty-invalid': { status: 422, title: "이 사고의 의무가 아닙니다" },
  'inquiry-body-invalid': { status: 422, title: "문의 내용은 10자 이상 2,000자까지 쓸 수 있습니다" },
  'inquiry-closed': { status: 409, title: "닫힌 문의입니다" },
  'inquiry-daily-limit': { status: 429, title: "오늘은 더 문의할 수 없습니다" },
  'inquiry-number-exhausted': { status: 503, title: "이번 달 접수 번호를 모두 썼습니다" },
  'inquiry-title-invalid': { status: 422, title: "제목은 5자 이상 50자까지 쓸 수 있습니다" },
  'invalid-admission-device': { status: 422, title: "입장 기기 정보가 올바르지 않습니다" },
  'invalid-auto-condition': { status: 422, title: "희망 조건을 다시 확인해 주세요" },
  'invalid-body': { status: 400, title: "요청 본문이 올바르지 않습니다" },
  'invalid-booth-token': { status: 422, title: "부스 대조 토큰이 올바르지 않습니다" },
  'invalid-category': { status: 400, title: "알 수 없는 알림 분류입니다" },
  'invalid-command': { status: 422, title: "명령 값이 올바르지 않습니다" },
  'invalid-cursor': { status: 400, title: "커서가 올바르지 않습니다" },
  'invalid-device-key': { status: 422, title: "기기 공개키가 P-256 곡선 위의 점이 아닙니다" },
  'invalid-dpop-proof': { status: 400, title: "DPoP 증명이 올바르지 않습니다" },
  'invalid-enrollment-code': { status: 400, title: "등록 코드 형식이 올바르지 않습니다" },
  'invalid-limit': { status: 400, title: "목록 개수가 올바르지 않습니다" },
  'invalid-notify-event': { status: 422, title: "알림 사건이 올바르지 않습니다" },
  'invalid-period': { status: 400, title: "기간이 올바르지 않습니다" },
  'invalid-placement': { status: 400, title: "기기 배치 입력이 올바르지 않습니다" },
  'invalid-priority-grant': { status: 400, title: "우선 구매 권리 요청이 올바르지 않습니다" },
  'invalid-query': { status: 400, title: "목록 조건이 올바르지 않습니다" },
  'invalid-reason': { status: 422, title: "다시 보내는 사유가 올바르지 않습니다" },
  'invalid-receivable-action': { status: 422, title: "미수금 전이 요청이 올바르지 않습니다" },
  'invalid-receivable-amount': { status: 422, title: "회수 금액이 올바르지 않습니다" },
  'invalid-request': { status: 400, title: "요청이 올바르지 않습니다" },
  'invalid-seat': { status: 422, title: "고를 수 없는 좌석이 있습니다" },
  'invalid-time': { status: 400, title: "시각이 올바르지 않습니다" },
  'investigation-access-log-unavailable': { status: 503, title: "접속기록을 남기지 못해 조사 자료를 주지 않습니다" },
  'investigation-link-unavailable': { status: 503, title: "조사 사건 연결을 쓸 수 없습니다" },
  'investigation-source-expired': { status: 410, title: "조사 원천 보존 기간이 끝났습니다" },
  'investigator-required': { status: 403, title: "부정 거래 조사관만 할 수 있습니다" },
  'invitation-invalid': { status: 410, title: "초대가 만료되었습니다" },
  'invitation-limit-exceeded': { status: 422, title: "이 회차에 발행할 수 있는 초대권 수를 넘었습니다" },
  'invitation-not-allowed': { status: 409, title: "초대권으로 쓸 수 없는 좌석입니다" },
  'invitation-not-reclaimable': { status: 409, title: "거둘 수 없는 초대권입니다" },
  'invitation-state-conflict': { status: 409, title: "지금 상태에서는 표를 뽑을 수 없습니다" },
  'invitation-step-invalid': { status: 410, title: "처음부터 다시 진행해 주세요" },
  'invitation-step-out-of-order': { status: 409, title: "앞 단계를 먼저 마쳐 주세요" },
  'ip-reveal-rate-limited': { status: 429, title: "IP 원문 열람 하루 한도를 넘었습니다" },
  'judgement-not-allowed': { status: 409, title: "지금은 판정할 수 없습니다" },
  'judgement-required': { status: 409, title: "판정 전에는 확정할 수 없습니다" },
  'judgement-window-closed': { status: 409, title: "지금은 Go/No-Go 판정을 받지 않습니다" },
  'jwks-not-found': { status: 404, title: "없는 공개키 묶음입니다" },
  'last-login-method': { status: 409, title: "마지막 로그인 수단은 해제할 수 없습니다" },
  'last-partner-admin': { status: 409, title: "마지막 파트너 관리자는 바꿀 수 없습니다" },
  'last-passkey': { status: 409, title: "마지막 패스키는 지울 수 없습니다" },
  'link-proposal-missing': { status: 404, title: "연결 제안이 없거나 시간이 지났습니다. 다시 로그인해 주세요" },
  'link-unavailable': { status: 503, title: "지금은 처리할 수 없습니다. 잠시 뒤 다시 시도해 주세요" },
  'lobby-closed': { status: 409, title: "로비가 닫혔습니다" },
  'lobby-participant-not-found': { status: 404, title: "로비 참가 기록이 없습니다" },
  'login-provider-not-linked': { status: 404, title: "연결된 로그인 수단이 아닙니다" },
  'manual-selection-required': { status: 409, title: "좌석을 직접 골라 주세요" },
  'member-already-present': { status: 422, title: "이미 사건에 있는 계정입니다" },
  'member-code-lookup-unavailable': { status: 503, title: "회원 코드를 잠시 확인할 수 없습니다" },
  'member-not-found': { status: 422, title: "사건에 없는 계정입니다" },
  'merch-cancel-not-allowed': { status: 409, title: "이미 보냈거나 받은 상품은 취소할 수 없습니다" },
  'merch-item-state-conflict': { status: 409, title: "지금 주문 상태에서는 할 수 없습니다" },
  'merch-options-invalid': { status: 422, title: "고를 수 없는 옵션입니다" },
  'merch-order-in-progress': { status: 409, title: "같은 상품의 다른 주문을 처리하고 있습니다. 잠시 뒤 다시 시도해 주세요" },
  'merch-order-mixed': { status: 422, title: "판매자나 수령 방식이 다른 상품은 한 주문에 담을 수 없습니다" },
  'merch-order-number-exhausted': { status: 503, title: "오늘 굿즈 주문을 더 받을 수 없습니다" },
  'merch-product-unavailable': { status: 422, title: "지금 이 방법으로 살 수 없는 상품입니다" },
  'merch-quantity-limit-exceeded': { status: 422, title: "한 계정이 살 수 있는 수량을 넘었습니다" },
  'merch-return-not-allowed': { status: 409, title: "반품할 수 없는 상품이 있습니다" },
  'merch-return-refund-started': { status: 409, title: "환급이 이미 시작돼 거절할 수 없습니다" },
  'merch-shipment-import-invalid': { status: 422, title: "송장 파일을 읽지 못했습니다" },
  'merch-sold-out': { status: 409, title: "품절된 상품입니다" },
  'merch-tracking-number-in-use': { status: 409, title: "다른 주문에 이미 등록한 송장입니다" },
  'merge-blocked': { status: 409, title: "지금은 두 계정을 합칠 수 없습니다" },
  'merge-check-unavailable': { status: 503, title: "잠시 뒤 다시 시도해 주세요" },
  'merge-invariant-violated': { status: 409, title: "지금은 두 계정을 합칠 수 없습니다. 고객센터로 문의해 주세요" },
  'merge-proposal-not-found': { status: 404, title: "병합 제안이 없거나 시간이 지났습니다" },
  'minor-contract-birth-unavailable': { status: 422, title: "본인확인 결과에서 생년월일을 확인할 수 없습니다" },
  'minor-contract-ci-mismatch': { status: 409, title: "본인확인 결과가 계정의 연계정보와 다릅니다" },
  'minor-contract-entry-started': { status: 409, title: "입장이 시작되어 미성년자 계약 취소를 할 수 없습니다" },
  'minor-contract-mixed-orders': { status: 422, title: "미성년자 주문과 아닌 주문이 섞여 있습니다" },
  'minor-contract-not-owner': { status: 409, title: "내 주문이 아닙니다" },
  'moderation-invalid': { status: 422, title: "조치 내용이 올바르지 않습니다" },
  'new-payment-paused': { status: 503, title: "새 결제를 잠시 멈췄습니다" },
  'next-invalid': { status: 400, title: "돌아갈 주소가 같은 출처 경로가 아닙니다" },
  'nickname-check-limited': { status: 429, title: "닉네임 확인을 너무 많이 했습니다. 잠시 뒤 다시 시도해 주세요" },
  'nickname-invalid': { status: 400, title: "닉네임 꼴이 맞지 않습니다" },
  'nickname-taken': { status: 409, title: "이미 사용 중인 닉네임입니다" },
  'no-placement': { status: 409, title: "배치되지 않은 기기입니다" },
  'not-admitted': { status: 403, title: "이 회차에 입장하지 않았습니다" },
  'not-assigned': { status: 403, title: "이 회차의 검표 스태프가 아닙니다" },
  'not-found': { status: 404, title: "찾을 수 없습니다" },
  'not-in-queue': { status: 404, title: "대기 중이 아닙니다" },
  'not-payer': { status: 403, title: "결제한 분만 할 수 있습니다" },
  'not-running': { status: 409, title: "진행 중인 요청이 아닙니다" },
  'not-verifying': { status: 409, title: "추가 검증 중인 대기표가 아닙니다" },
  'notice-invalid': { status: 422, title: "통보 내용이 올바르지 않습니다" },
  'notification-cs-case-already-open': { status: 409, title: "이미 CS 건이 열렸습니다" },
  'notification-deliveries-unavailable': { status: 503, title: "알림 배송 목록을 읽을 수 없습니다" },
  'notification-not-found': { status: 404, title: "알림을 찾을 수 없습니다" },
  'notification-resend-not-allowed': { status: 409, title: "지금은 다시 보낼 수 없습니다" },
  'notification-resend-rate-limited': { status: 429, title: "다시 보내기 한도를 넘었습니다" },
  'notification-template-activation-forbidden': { status: 403, title: "제출자와 다른 사람이 활성해야 합니다" },
  'notification-template-checklist-invalid': { status: 422, title: "검토 항목 형식이 올바르지 않습니다" },
  'notification-template-code-missing': { status: 422, title: "코드에 있는 판이 아니거나 해시를 만들 수 없습니다" },
  'notification-template-hash-mismatch': { status: 409, title: "검토한 문안과 지금 코드가 다릅니다" },
  'notification-template-invalid-state': { status: 409, title: "지금 상태에서는 할 수 없습니다" },
  'notification-template-reason-required': { status: 422, title: "사유를 적어 주세요" },
  'notification-template-review-required': { status: 409, title: "내부 검토를 마쳐야 합니다" },
  'notification-template-review-self-forbidden': { status: 403, title: "등록자와 같은 사람은 검토할 수 없습니다" },
  'notification-template-version-exists': { status: 409, title: "이미 있는 템플릿 판입니다" },
  'notify-sender-unavailable': { status: 503, title: "알림 발송기를 쓸 수 없습니다" },
  'objection-decision-invalid': { status: 422, title: "이의 판단이 올바르지 않습니다" },
  'onsale-window-unavailable': { status: 503, title: "온세일 윈도우를 지금 확인할 수 없습니다" },
  'onsite-payment-unavailable': { status: 503, title: "현장 단말기 결제를 잠시 쓸 수 없습니다" },
  'open-delay-breaks-presale': { status: 422, title: "선예매 기간이 사라지는 시각으로는 미룰 수 없습니다" },
  'open-delay-closed': { status: 409, title: "오픈이 1분 안으로 남았거나 이미 열려 미룰 수 없습니다" },
  'open-delay-not-on-sale': { status: 422, title: "판매 승인되어 팬에게 열린 회차만 오픈을 미룰 수 있습니다" },
  'open-delay-not-reached': { status: 503, title: "새 오픈 시각이 대기열에 아직 닿지 못했습니다" },
  'open-delay-time-invalid': { status: 422, title: "미룰 수 없는 오픈 시각입니다" },
  'open-interval-conflict': { status: 409, title: "다른 대규모 공연과 오픈 시각이 겹칩니다" },
  'open-maintenance-window': { status: 409, title: "정비 시간에는 오픈할 수 없습니다" },
  'open-passed': { status: 410, title: "오픈 시각이 지났습니다" },
  'open-too-close': { status: 409, title: "다른 공연과 오픈 시각이 5분 안입니다" },
  'order-already-exists': { status: 409, title: "이 홀드로 만든 주문이 이미 있습니다" },
  'order-expired': { status: 409, title: "결제하지 않아 끝난 주문입니다" },
  'order-item-not-found': { status: 404, title: "주문 항목을 찾지 못했습니다" },
  'order-lookup-unavailable': { status: 503, title: "관련 주문을 확인할 수 없습니다" },
  'order-not-found': { status: 404, title: "주문을 찾지 못했습니다" },
  'order-not-payable': { status: 409, title: "결제할 수 있는 주문이 아닙니다" },
  'order-ref-invalid': { status: 422, title: "관련 주문을 확인할 수 없습니다" },
  'order-trail-unavailable': { status: 503, title: "주문 이력을 지금 읽지 못했습니다" },
  'other-partner-device': { status: 403, title: "다른 파트너사의 기기입니다" },
  'outside-staff-hours': { status: 403, title: "근무 시간이 아닙니다" },
  'paper-claim-not-available': { status: 409, title: "이 표로 접수할 수 있는 일이 아닙니다" },
  'paper-exchange-not-available': { status: 409, title: "종이 표로 바꿀 수 없는 표가 있습니다" },
  'paper-receipt-mismatch': { status: 422, title: "영수증의 금액이나 결제 시각이 판매 기록과 다릅니다" },
  'partner-admin-required': { status: 403, title: "파트너 관리자만 할 수 있습니다" },
  'partner-draft-limit': { status: 409, title: "임시저장은 20개까지 둘 수 있습니다" },
  'passkey-assertion-invalid': { status: 422, title: "패스키를 확인하지 못했습니다" },
  'passkey-attestation-invalid': { status: 422, title: "패스키를 등록하지 못했습니다" },
  'passkey-exists': { status: 409, title: "이미 등록한 패스키입니다" },
  'passkey-limit': { status: 409, title: "패스키는 10개까지 등록할 수 있습니다" },
  'passkey-not-registered': { status: 409, title: "등록한 패스키가 없습니다" },
  'passkey-registration-invalid': { status: 410, title: "처음부터 다시 등록해 주세요" },
  'password-change-required': { status: 403, title: "비밀번호를 먼저 바꿔 주세요" },
  'password-rejected': { status: 422, title: "쓸 수 없는 비밀번호입니다" },
  'payer-holds': { status: 409, title: "이미 결제자가 보유한 티켓입니다" },
  'payload-too-large': { status: 413, title: "송장 파일이 너무 큽니다" },
  'payment-already-accepted': { status: 409, title: "이 주문의 결제를 이미 접수했습니다" },
  'payment-attempt-mismatch': { status: 409, title: "결제 시도와 맞지 않습니다. 결제를 다시 시작해 주세요" },
  'payment-attempts-exceeded': { status: 409, title: "결제 시도 횟수를 넘었습니다" },
  'payment-declined': { status: 422, title: "결제가 거절되었습니다" },
  'payment-failed': { status: 502, title: "결제를 마치지 못했습니다" },
  'payment-not-accepted': { status: 409, title: "아직 결제를 접수하지 않은 주문입니다" },
  'payment-ops-already-recorded': { status: 409, title: "이미 기록한 원장 정리입니다" },
  'payment-ops-approval-mismatch': { status: 409, title: "결제 도구 승인 사실이 요청과 맞지 않습니다" },
  'payment-ops-approval-not-found': { status: 409, title: "결제 도구 승인을 찾지 못했습니다" },
  'payment-ops-correction-conflict': { status: 409, title: "같은 승인 ID에 다른 원장 정리 요청이 있습니다" },
  'payment-ops-precheck-failed': { status: 422, title: "결제 도구 사전 확인을 통과하지 못했습니다" },
  'payment-ops-request-open': { status: 409, title: "같은 대상에 열린 결제 도구 요청이 있습니다" },
  'payout-account-already-registered': { status: 409, title: "이미 등록한 정산 계좌가 있습니다. 정산 계좌 화면에서 바꿔 주세요" },
  'payout-account-change-hold': { status: 409, title: "정산 계좌 변경 보류 중이라 지급할 수 없습니다" },
  'payout-account-holder-mismatch': { status: 422, title: "예금주가 판매자 상호나 대표자와 다릅니다" },
  'payout-account-mismatch': { status: 409, title: "예금주가 확인되지 않은 정산 계좌라 지급할 수 없습니다" },
  'payout-account-required': { status: 422, title: "정산 계좌를 입력해 주세요" },
  'payout-agency-update-failed': { status: 502, title: "결제사에 정산 계좌를 반영하지 못했습니다" },
  'payout-approval-amount-mismatch': { status: 409, title: "승인한 지급 금액과 묶음 합계가 다릅니다" },
  'payout-approval-conflict': { status: 409, title: "다른 사람이 먼저 처리했습니다" },
  'payout-approval-count-mismatch': { status: 409, title: "승인한 정산서 건수와 묶음 건수가 다릅니다" },
  'payout-approval-currency-mismatch': { status: 409, title: "승인한 통화가 KRW가 아닙니다" },
  'payout-approval-kind-mismatch': { status: 409, title: "지급 묶음 승인 업무가 아닙니다" },
  'payout-approval-missing': { status: 409, title: "지급 묶음의 승인 업무를 찾지 못했습니다" },
  'payout-approval-not-approved': { status: 409, title: "승인 대기·반려·이미 쓴 승인 업무입니다" },
  'payout-approval-quorum': { status: 409, title: "지급 승인에 필요한 사람 수가 맞지 않습니다" },
  'payout-approval-reused': { status: 409, title: "다른 지급 묶음이 이미 쓴 승인 업무입니다" },
  'payout-approval-target-mismatch': { status: 409, title: "다른 지급 묶음의 승인 업무입니다" },
  'payout-approval-terms-mismatch': { status: 409, title: "승인한 결제사·상점·지급일과 다릅니다" },
  'payout-balance-insufficient': { status: 409, title: "결제사 잔액이 모자라 지급일을 미룹니다" },
  'payout-balance-required': { status: 422, title: "포트원 지급대행 계좌 잔액이 필요합니다" },
  'payout-balance-unconfirmed': { status: 409, title: "잔액 확인 증빙이 없어 다시 확정할 수 없습니다" },
  'payout-batch-amount-mismatch': { status: 409, title: "승인한 지급 금액과 정산서 합계가 다릅니다" },
  'payout-batch-empty': { status: 409, title: "지급할 확정 정산서가 없습니다" },
  'payout-batch-exists': { status: 409, title: "이미 지급 묶음이 있습니다" },
  'payout-batch-not-approved': { status: 409, title: "승인된 지급 묶음이 아닙니다" },
  'payout-batch-not-expellable': { status: 409, title: "만료할 수 없는 지급 묶음입니다" },
  'payout-batch-not-portone': { status: 409, title: "포트원 지급 묶음이 아닙니다" },
  'payout-batch-not-releasable': { status: 409, title: "지금은 풀 수 없는 지급 묶음입니다" },
  'payout-batch-payee-mismatch': { status: 409, title: "지급 대상이 바뀌었습니다" },
  'payout-batch-statement-conflict': { status: 409, title: "확정 정산서가 아닌 건이 지급 묶음에 섞였습니다" },
  'payout-dependency-unavailable': { status: 503, title: "지급 서비스에 연결하지 못했습니다" },
  'payout-gateway-unavailable': { status: 503, title: "지급대행을 아직 시작할 수 없습니다" },
  'payout-holder-lookup-unavailable': { status: 503, title: "예금주를 확인할 수 없습니다" },
  'payout-kyc-required': { status: 409, title: "KYC 확인이 끝나지 않아 지급할 수 없습니다" },
  'payout-not-retryable': { status: 409, title: "실패한 지급 건만 다시 보낼 수 있습니다" },
  'payout-request-rejected': { status: 422, title: "지급 서비스가 요청을 받지 않았습니다" },
  'payout-retry-approval-required': { status: 409, title: "금액이나 셀러를 바꾼 재요청은 새 지급 묶음 승인이 필요합니다" },
  'payout-sale-suspended': { status: 409, title: "판매 중지된 공연의 정산서라 지급할 수 없습니다" },
  'payout-seller-unverified': { status: 409, title: "판매자 확인이 끝나지 않아 정산 계좌를 받을 수 없습니다" },
  'payout-store-required': { status: 422, title: "토스페이먼츠는 결제 상점이 필요합니다" },
  'pg-assignment-invalid': { status: 422, title: "결제사 지정 입력이 올바르지 않습니다" },
  'pg-assignment-unavailable': { status: 503, title: "결제사 지정을 쓸 수 없습니다" },
  'pg-balance-unavailable': { status: 503, title: "결제사 잔액을 확인할 수 없습니다" },
  'pg-check-unavailable': { status: 503, title: "결제사 지정을 지금 확인할 수 없습니다" },
  'pg-fallback-same-provider': { status: 422, title: "대체 결제사가 기본 결제사와 같은 하위 결제사를 거칩니다" },
  'pg-unavailable': { status: 503, title: "결제를 잠시 시작할 수 없습니다" },
  'phone-verification-required': { status: 422, title: "휴대폰 본인확인이 필요합니다" },
  'pickup-slot-unavailable': { status: 422, title: "고를 수 없는 수령 시간대입니다" },
  'place-exists': { status: 409, title: "같은 공연장이 있습니다" },
  'portone-transfer-conflict': { status: 502, title: "포트원 수기 정산건이 정산서와 맞지 않습니다" },
  'post-review-conflict': { status: 409, title: "지금 사후 검토 상태에서는 할 수 없습니다" },
  'post-review-invalid': { status: 422, title: "사후 검토 보고서 값이 올바르지 않습니다" },
  'post-review-not-executor': { status: 403, title: "명령을 실행한 commander만 제출할 수 있습니다" },
  'post-review-not-open': { status: 404, title: "이 명령에는 사후 검토 할 일이 없습니다" },
  'post-review-self-confirm': { status: 403, title: "실행한 분은 검토할 수 없습니다. 다른 commander가 검토합니다" },
  'poster-not-deletable': { status: 409, title: "포스터는 지우지 않고 바꿉니다" },
  'postponement-date-invalid': { status: 422, title: "바뀐 공연 시작 시각이 올바르지 않습니다" },
  'precondition-failed': { status: 412, title: "다른 사람이 먼저 고쳤습니다" },
  'precondition-required': { status: 428, title: "고칠 판(If-Match)을 보내 주세요" },
  'preverify-invalid': { status: 403, title: "사람 확인을 다시 해 주세요" },
  'preview-required': { status: 409, title: "미리보기를 계산한 뒤 확정할 수 있습니다" },
  'prices-not-set': { status: 409, title: "좌석 가격이 정해지지 않았습니다" },
  'priority-grant-already-used': { status: 409, title: "이미 사용한 우선 구매 권리입니다" },
  'priority-grant-in-use': { status: 409, title: "지금 쓸 수 없는 우선 구매 권리입니다" },
  'priority-grant-not-found': { status: 404, title: "쓸 수 있는 우선 구매 권리가 없습니다" },
  'priority-grant-request-rejected': { status: 422, title: "우선 구매 권리 요청이 거절되었습니다" },
  'priority-seat-only': { status: 409, title: "우선 구매 권리의 좌석만 고를 수 있습니다" },
  'product-already-settled': { status: 409, title: "다른 계산이 같은 상품 항목이나 배송비를 먼저 정산서에 실었습니다" },
  'product-attributes-invalid': { status: 422, title: "상품 속성이 상품 유형에 맞지 않습니다" },
  'product-fulfillment-invalid': { status: 422, title: "수령 방식이 맞지 않습니다" },
  'product-limited-qty-invalid': { status: 422, title: "한정 수량이 맞지 않습니다" },
  'product-pickup-slot-in-use': { status: 409, title: "주문이 있는 수령 시간대는 지우거나 줄일 수 없습니다" },
  'product-pickup-slot-invalid': { status: 422, title: "수령 시간대가 맞지 않습니다" },
  'product-pickup-slots-required': { status: 422, title: "현장 수령을 받으려면 수령 시간대가 하나 이상 필요합니다" },
  'product-return-address-required': { status: 422, title: "택배 상품은 반품 받을 주소가 필요합니다" },
  'product-return-shipping-fee-required': { status: 422, title: "택배 상품은 반품 배송비가 필요합니다" },
  'product-seller-not-ready': { status: 409, title: "판매자 정보나 정산 계좌가 갖춰지지 않아 게시할 수 없습니다" },
  'product-settlement-source-unavailable': { status: 503, title: "상품 정산 원천을 읽을 수 없습니다" },
  'product-shipping-fee-required': { status: 422, title: "택배 상품은 배송비가 필요합니다" },
  'product-ticket-link-invalid': { status: 422, title: "티켓 연동 여부와 연결 회차가 맞지 않습니다" },
  'product-type-invalid': { status: 422, title: "쓸 수 없는 상품 유형입니다" },
  'production-approved-not-deletable': { status: 409, title: "판매 승인을 받은 적이 있어 지울 수 없습니다" },
  'production-delete-blocked': { status: 409, title: "먼저 정리할 것이 있어 지울 수 없습니다" },
  'production-image-not-taken-down': { status: 409, title: "내린 적이 없는 그림은 되돌릴 수 없습니다" },
  'production-suspended': { status: 409, title: "판매 중지 중에는 바꿀 수 없습니다" },
  'production-youth-harmful': { status: 422, title: "청소년 유해 공연은 등록할 수 없습니다" },
  'promoter-directory-unavailable': { status: 503, title: "파트너사 정보를 확인할 수 없습니다" },
  'promoter-mismatch': { status: 422, title: "계정의 파트너사와 다릅니다" },
  'provider-down': { status: 503, title: "지금은 본인확인을 할 수 없습니다" },
  'provider-webhook-rejected': { status: 400, title: "대행사 웹훅을 받을 수 없습니다" },
  'provider-webhook-signature-invalid': { status: 401, title: "대행사 웹훅 서명이 맞지 않습니다" },
  'proxy-approval-forbidden': { status: 403, title: "대리 승인은 현장 책임자만 할 수 있습니다" },
  'purchase-limit-exceeded': { status: 422, title: "1인 구매 한도를 넘었습니다" },
  'purchase-seq-reused': { status: 401, title: "이미 받은 요청 번호입니다" },
  'purchase-session-ended': { status: 401, title: "예매 시간이 끝났습니다" },
  'purchase-signature-invalid': { status: 401, title: "요청 서명을 확인하지 못했습니다" },
  'purchase-unavailable': { status: 503, title: "purchase-svc에 연결하지 못했습니다" },
  'purpose-not-supported': { status: 400, title: "아직 받지 않는 본인확인 목적입니다" },
  'push-key-invalid': { status: 422, title: "웹 푸시 키가 맞지 않습니다" },
  'push-service-not-allowed': { status: 422, title: "받지 않는 웹 푸시 서비스입니다" },
  'query-too-short': { status: 400, title: "검색어가 너무 짧습니다" },
  'queue-entry-not-found': { status: 404, title: "이 회차에 대기 참여가 없습니다" },
  'queue-not-found': { status: 404, title: "이 회차의 대기열이 열리지 않았습니다" },
  'queue-not-open': { status: 409, title: "아직 예매가 열리지 않았습니다" },
  'queue-order-invalid': { status: 422, title: "로비 셔플과 오픈 직후 묶음을 둘 다 끌 수는 없습니다" },
  'queue-recovering': { status: 503, title: "대기열을 다시 맞추는 중입니다. 잠시 뒤 다시 시도해 주세요" },
  'queue-request-limited': { status: 429, title: "요청이 많아 잠시 뒤 다시 시도해 주세요" },
  'queue-ticket-expired': { status: 410, title: "입장 시간이 지났습니다" },
  'queue-ticket-invalid': { status: 403, title: "대기표를 확인할 수 없습니다" },
  'queue-ticket-removed': { status: 410, title: "이 대기표는 더 쓸 수 없습니다" },
  'readiness-source-unavailable': { status: 503, title: "점검 원천을 읽지 못했습니다" },
  'reason-required': { status: 422, title: "열람 사유를 적어 주세요" },
  'reason-too-long': { status: 422, title: "열람 사유는 500자까지 적을 수 있습니다" },
  'reason-too-short': { status: 422, title: "열람 사유는 5자 이상 적어 주세요" },
  'reauth-account-mismatch': { status: 409, title: "지금 로그인한 계정과 다른 계정으로 다시 로그인했습니다" },
  'reauth-code-invalid': { status: 422, title: "인증 앱 코드가 맞지 않습니다" },
  'reauth-failed': { status: 409, title: "다시 로그인하지 못했습니다. 다시 시도해 주세요" },
  'reauth-required': { status: 403, title: "다시 인증해 주세요" },
  'reauth-result-missing': { status: 404, title: "재인증 결과가 없습니다. 다시 로그인해 주세요" },
  'reauth-reverify-required': { status: 409, title: "휴대폰 본인확인을 다시 한 뒤 계속할 수 있습니다" },
  'reauth-stale': { status: 409, title: "제공자 계정에서 로그아웃한 뒤 다시 시도해 주세요" },
  'reauth-step-invalid': { status: 410, title: "처음부터 다시 인증해 주세요" },
  'reauth-unavailable': { status: 503, title: "재인증 검증기를 쓸 수 없습니다" },
  'recalculation-conflict': { status: 409, title: "같은 요청 ID로 다른 회차·종류의 다시 계산이 있습니다" },
  'receivable-action-conflict': { status: 409, title: "다른 요청이 먼저 미수금을 바꿨습니다" },
  'receivable-action-failed': { status: 503, title: "미수금 전이를 쓰지 못했습니다" },
  'receivable-billing-not-due': { status: 409, title: "미수금 발생 30일이 지나야 청구할 수 있습니다" },
  'receivable-movement-failed': { status: 503, title: "미수금 이동을 쓰지 못했습니다" },
  'receivable-not-billed': { status: 409, title: "청구한 미수금이 아닙니다" },
  'receivable-not-open': { status: 409, title: "열린 미수금이 아닙니다" },
  'receivable-pg-required': { status: 422, title: "결제사 없는 미수금은 배상금 미리 지급뿐입니다" },
  'receivable-status-failed': { status: 503, title: "미수금 상태를 쓰지 못했습니다" },
  'recipient-not-found': { status: 404, title: "받을 수 있는 회원을 찾지 못했습니다" },
  'reclaim-appeal-window': { status: 409, title: "받은 분의 소명 기한이 지나지 않았습니다" },
  'reclaim-not-transferred': { status: 409, title: "양도로 보유자가 바뀐 표가 아닙니다" },
  'recommended-reason-required': { status: 422, title: "실패한 권고 항목의 사유를 적어 주세요" },
  'refresh-token-invalid': { status: 401, title: "다시 로그인해 주세요" },
  'refund-account-required': { status: 422, title: "환불받을 계좌를 입력해 주세요" },
  'refund-amount-changed': { status: 409, title: "환급액이 달라졌습니다. 다시 확인해 주세요" },
  'refund-ops-conflict': { status: 409, title: "환불 도구를 실행할 수 없습니다" },
  'refund-rejected': { status: 422, title: "결제사가 환급을 거절했습니다. 고객센터가 이어 봅니다" },
  'reissue-at-booth': { status: 403, title: "입장이 시작되어 현장 부스에서만 다시 받을 수 있습니다" },
  'reissue-required': { status: 403, title: "이 티켓은 다른 기기에 입장 키가 있습니다. 다시 로그인한 뒤 이 휴대폰으로 받을 수 있습니다" },
  'rejection-not-allowed': { status: 403, title: "판정 전 반려는 commander만 할 수 있습니다" },
  'reoffer-not-allowed': { status: 409, title: "받은 티켓은 다시 양도할 수 없습니다. 결제자에게 돌려주세요" },
  'report-invalid': { status: 422, title: "신고 내용이 올바르지 않습니다" },
  'report-limited': { status: 429, title: "오늘은 더 신고할 수 없습니다" },
  'request-rejected': { status: 422, title: "처리를 맡은 서비스가 요청을 받지 않았습니다" },
  'reserved-seat-invited': { status: 409, title: "초대권이 나간 좌석입니다" },
  'reserved-seat-schedule-invalid': { status: 422, title: "자동으로 풀 시각이 올바르지 않습니다" },
  'reserved-seat-state-conflict': { status: 409, title: "이미 풀렸거나 이 회차의 유보석이 아닙니다" },
  'reserved-seats-closed': { status: 409, title: "이 회차는 좌석을 유보할 수 없습니다" },
  'restricted-view-not-marked': { status: 409, title: "좌석맵에 시야 제한을 적지 않은 좌석이 있습니다" },
  'restriction-too-long': { status: 422, title: "이용 제한은 1년을 넘길 수 없습니다" },
  'retention-ended': { status: 410, title: "보관 기간이 끝났습니다" },
  'retention-hold-access-log-unavailable': { status: 503, title: "접속기록을 남기지 못해 보전 표시를 다루지 못했습니다" },
  'retention-hold-exists': { status: 409, title: "이 기록에는 이미 보전 표시가 있습니다" },
  'retention-hold-self-release': { status: 403, title: "풀기를 요청한 사람은 확인할 수 없습니다" },
  'retention-hold-state-conflict': { status: 409, title: "지금 상태에서는 할 수 없습니다" },
  'retention-hold-target-erased': { status: 409, title: "이미 지운 기록이라 보전할 수 없습니다" },
  'retention-hold-unavailable': { status: 503, title: "보전 표시를 지금 반영하지 못했습니다" },
  'return-pickup-required': { status: 422, title: "상품을 가지러 갈 주소를 입력해 주세요" },
  'review-already-written': { status: 409, title: "이 회차의 후기를 이미 썼습니다" },
  'review-eligibility-unavailable': { status: 503, title: "후기 자격을 잠시 확인할 수 없습니다" },
  'review-event-cancelled': { status: 403, title: "취소된 회차에는 후기를 쓸 수 없습니다" },
  'review-feature-off': { status: 503, title: "후기 기능이 꺼져 있습니다(명령 9)" },
  'review-hidden-by-notice': { status: 409, title: "가린 후기는 고칠 수 없습니다" },
  'review-id-duplicate': { status: 400, title: "중복된 후기 ID가 있습니다" },
  'review-image-invalid': { status: 422, title: "사진을 붙일 수 없습니다" },
  'review-image-limited': { status: 429, title: "후기 사진을 너무 많이 올렸습니다" },
  'review-image-missing': { status: 400, title: "사진 파일이 없습니다" },
  'review-image-rejected': { status: 422, title: "후기 사진을 받을 수 없습니다" },
  'review-image-too-large': { status: 413, title: "한 장에 10MB까지 올릴 수 있습니다" },
  'review-image-unavailable': { status: 503, title: "후기 사진을 잠시 확인할 수 없습니다" },
  'review-invalid': { status: 422, title: "후기 내용이 올바르지 않습니다" },
  'review-no-reports': { status: 409, title: "신고가 없는 후기는 이 조치를 할 수 없습니다" },
  'review-not-author': { status: 403, title: "내 후기만 고칠 수 있습니다" },
  'review-not-ended': { status: 403, title: "공연이 끝난 뒤에 후기를 쓸 수 있습니다" },
  'review-not-hidden': { status: 409, title: "가리지 않은 후기는 해제할 수 없습니다" },
  'review-not-moderation-target': { status: 409, title: "법정 통보 경로로 처리해야 합니다" },
  'review-not-purchaser': { status: 403, title: "이 회차를 예매한 분만 후기를 쓸 수 있습니다" },
  'review-self-report': { status: 403, title: "내 후기는 신고할 수 없습니다" },
  'role-group-mismatch': { status: 422, title: "파트너 역할과 관제 역할 사이는 바꿀 수 없습니다" },
  'rotation-too-soon': { status: 409, title: "비밀을 방금 바꿨습니다. 잠시 뒤 다시 시도해 주세요" },
  'sale-eligibility-list-limit': { status: 409, title: "판매 자격 명단은 공연마다 10개까지 둘 수 있습니다" },
  'sale-eligibility-list-locked': { status: 409, title: "판매 자격 명단이 잠겨 바꿀 수 없습니다" },
  'sale-eligibility-required': { status: 403, title: "이 판매 단계의 예매 대상이 아닙니다" },
  'sale-eligibility-upload-limited': { status: 429, title: "명단을 너무 자주 올렸습니다. 잠시 뒤 다시 올려 주세요" },
  'sale-eligibility-upload-rejected': { status: 422, title: "명단 파일을 읽지 않았습니다" },
  'sale-eligibility-upload-too-large': { status: 413, title: "명단 파일은 8MB까지 올릴 수 있습니다" },
  'sale-ended': { status: 410, title: "판매 시간이 끝났습니다" },
  'sale-not-publishable': { status: 409, title: "판매를 열 수 없는 회차입니다" },
  'sale-not-suspended': { status: 409, title: "판매 중지된 공연이 아닙니다" },
  'sale-paused': { status: 423, title: "판매가 잠시 멈췄습니다" },
  'sale-policy-denied': { status: 403, title: "판매 정책에 따라 지금은 예매할 수 없습니다" },
  'sale-policy-invalid': { status: 422, title: "판매 정책 규칙에 고칠 곳이 있습니다" },
  'sale-review-already-submitted': { status: 409, title: "이미 심사 중이라 이번에 보낸 내용은 반영되지 않았습니다" },
  'sale-review-artists-missing': { status: 422, title: "새 이름 아티스트마다 연결할 아티스트를 골라 주세요" },
  'sale-review-gate-zone-missing': { status: 422, title: "입장 게이트가 정해지지 않은 좌석이 있습니다" },
  'sale-review-images-missing': { status: 422, title: "판매 승인을 요청하려면 포스터와 상세 이미지가 필요합니다" },
  'sale-review-list-missing': { status: 422, title: "판매 정책이 쓰는 명단이 없습니다" },
  'sale-review-not-approved': { status: 409, title: "판매 승인된 공연만 회차 설정을 쓸 수 있습니다" },
  'sale-review-not-cancellable': { status: 409, title: "거둘 판매 승인 변경 요청이 없습니다" },
  'sale-review-not-submitted': { status: 409, title: "판매 승인 대기 중인 공연이 아닙니다" },
  'sale-review-open-passed': { status: 422, title: "오픈 시각이 지난 회차가 있습니다" },
  'sale-review-payout-registration-incomplete': { status: 409, title: "지급대행 등록이 끝나지 않아 승인할 수 없습니다" },
  'sale-review-pg-unavailable': { status: 422, title: "기본 결제사 채널이 꺼져 있어 승인할 수 없습니다" },
  'sale-review-place-missing': { status: 422, title: "새 공연장 요청은 연결할 공연장을 골라 주세요" },
  'sale-review-producer-missing': { status: 422, title: "판매 승인을 요청하려면 기획사·제작사가 필요합니다" },
  'sale-review-request-invalid': { status: 422, title: "판매 승인 요청을 받을 수 없습니다" },
  'sale-review-scales-missing': { status: 422, title: "모든 회차의 공연 규모를 정해 주세요" },
  'sale-review-seatmap-missing': { status: 422, title: "판매할 좌석이 있는 좌석맵이 필요합니다" },
  'sale-setting-locked': { status: 409, title: "지금은 바꿀 수 없는 항목입니다" },
  'sale-stop-unavailable': { status: 503, title: "판매를 멈추지 못해 확정하지 않았습니다" },
  'sale-suspension-conflict': { status: 409, title: "판매 승인 상태와 맞지 않습니다" },
  'sales-report-not-ready': { status: 404, title: "공연 결과가 아직 없습니다" },
  'scale-change-closed': { status: 409, title: "규모를 바꿀 수 있는 시각이 지났습니다" },
  'scale-change-not-approved': { status: 422, title: "판매 승인된 공연만 규모를 올릴 수 있습니다" },
  'scale-change-not-up': { status: 422, title: "지금보다 큰 규모로만 올릴 수 있습니다" },
  'scanner-auth-unavailable': { status: 503, title: "스캐너 기기·세션을 확인하지 못했습니다" },
  'scanner-device-inactive': { status: 409, title: "폐기·퇴역한 스캐너 기기입니다" },
  'scanner-device-key-in-use': { status: 409, title: "이미 다른 기기에 묶인 기기 키입니다" },
  'scanner-device-not-found': { status: 404, title: "스캐너 기기를 찾을 수 없습니다" },
  'scanner-event-mismatch': { status: 403, title: "스캐너 세션의 회차와 요청 회차가 다릅니다" },
  'scanner-flag-not-found': { status: 404, title: "이상 표시를 찾을 수 없습니다" },
  'scanner-login-rate-limited': { status: 429, title: "승인 요청이 너무 잦습니다" },
  'scanner-origin-forbidden': { status: 403, title: "스캐너 앱 출처가 아닙니다" },
  'scanner-override-forbidden': { status: 403, title: "예외 통과는 현장 책임자 본인 세션에서만 할 수 있습니다" },
  'scanner-package-rate-limited': { status: 429, title: "회차 목록을 너무 자주 받았습니다" },
  'scanner-placement-in-use': { status: 409, title: "이 회차에 로그인한 적이 있는 기기라 배치를 뺄 수 없습니다" },
  'scanner-placement-reentry-not-allowed': { status: 422, title: "재입장을 허용하지 않는 회차에는 퇴장 모드를 배치할 수 없습니다" },
  'seat-already-held': { status: 409, title: "좌석이 이미 선택되었습니다" },
  'seat-not-reservable': { status: 409, title: "유보할 수 없는 좌석이 있습니다" },
  'seat-recently-released': { status: 409, title: "방금 놓은 좌석은 잠시 뒤에 다시 고를 수 있습니다" },
  'seat-store-unavailable': { status: 503, title: "좌석 정보를 잠시 쓸 수 없습니다" },
  'seatmap-geometry-locked': { status: 409, title: "판매가 시작되어 좌석 배치는 바꿀 수 없습니다" },
  'seatmap-import-rejected': { status: 422, title: "좌석맵 파일을 읽지 않았습니다" },
  'seatmap-import-too-large': { status: 413, title: "좌석맵 파일은 10MB까지 올릴 수 있습니다" },
  'seatmap-invalid': { status: 422, title: "좌석맵에 고칠 곳이 있습니다" },
  'seatmap-not-created': { status: 404, title: "아직 만든 좌석맵이 없습니다" },
  'seatmap-publish-unavailable': { status: 503, title: "좌석맵 파일을 잠시 게시할 수 없습니다" },
  'seatmap-replace-required': { status: 409, title: "좌석이 있는 좌석맵은 바꾸기로만 가져올 수 있습니다" },
  'seatmap-worker-unavailable': { status: 503, title: "좌석맵 파일을 잠시 확인할 수 없습니다" },
  'seats-not-found': { status: 404, title: "좌석을 열지 않은 회차입니다" },
  'security-incident-state-conflict': { status: 409, title: "지금 보안 사고 상태에서는 할 수 없습니다" },
  'self-target-forbidden': { status: 403, title: "자기 계정에는 할 수 없습니다" },
  'self-transfer': { status: 422, title: "자신에게는 양도할 수 없습니다" },
  'seller-change-category-invalid': { status: 422, title: "반려에는 사유 범주를 하나 고르고, 승인에는 고르지 않습니다" },
  'seller-change-decided': { status: 409, title: "이미 결정된 판매자 정보 변경 요청입니다" },
  'seller-change-invalid': { status: 422, title: "판매자 정보 변경 요청을 확인해 주세요" },
  'seller-change-pending': { status: 409, title: "이미 검토 중인 변경 요청이 있습니다" },
  'seller-change-reason-required': { status: 422, title: "판매자 정보 변경을 승인하거나 반려한 사유를 적어 주세요" },
  'seller-review-role-required': { status: 403, title: "판매자 정보를 검토할 수 없는 역할입니다" },
  'seq-not-in-checkpoint': { status: 422, title: "그 체크포인트가 덮지 않는 기록입니다" },
  'server-busy': { status: 429, title: "요청이 많아 잠시 처리하지 못했습니다" },
  'session-not-found': { status: 404, title: "로그인한 기기가 아니거나 이미 로그아웃했습니다" },
  'settlement-adjustment-already-applied': { status: 409, title: "조정이 이미 적용되어 반려할 수 없습니다" },
  'settlement-adjustment-applied': { status: 409, title: "이미 적용한 조정입니다" },
  'settlement-adjustment-approval-amount-mismatch': { status: 409, title: "승인한 조정 금액과 조정 행이 다릅니다" },
  'settlement-adjustment-approval-kind-mismatch': { status: 409, title: "수기 조정 승인 업무가 아닙니다" },
  'settlement-adjustment-approval-missing': { status: 409, title: "조정의 승인 업무를 찾지 못했습니다" },
  'settlement-adjustment-approval-not-approved': { status: 409, title: "승인되지 않은 조정입니다" },
  'settlement-adjustment-approval-quorum': { status: 409, title: "조정 승인에 필요한 사람 수가 맞지 않습니다" },
  'settlement-adjustment-approval-reason-mismatch': { status: 409, title: "승인한 사유 코드와 조정 행이 다릅니다" },
  'settlement-adjustment-approval-requester-mismatch': { status: 409, title: "승인 업무의 요청자와 조정 행의 요청자가 다릅니다" },
  'settlement-adjustment-approval-reused': { status: 409, title: "이 승인 업무 ID는 다른 조정에 이미 썼습니다" },
  'settlement-adjustment-approval-target-mismatch': { status: 409, title: "다른 정산서의 승인 업무입니다" },
  'settlement-adjustment-dispute-in-progress': { status: 409, title: "이의 중인 정산서는 이의 인정 조정이나 기각으로 처리합니다" },
  'settlement-adjustment-dispute-mismatch': { status: 422, title: "조정 내용이 이의와 맞지 않습니다" },
  'settlement-adjustment-dispute-not-open': { status: 409, title: "이의가 이미 닫혔거나 이의 중인 정산서가 아닙니다" },
  'settlement-adjustment-not-allowed': { status: 409, title: "지금 상태의 정산서는 조정할 수 없습니다" },
  'settlement-adjustment-note-required': { status: 422, title: "이 사유 코드는 근거 메모가 필요합니다" },
  'settlement-adjustment-pending': { status: 409, title: "적용 전 조정이 이미 있습니다" },
  'settlement-adjustment-void': { status: 409, title: "반려·만료된 조정입니다" },
  'settlement-commission-rate-invalid': { status: 422, title: "수수료율이 맞지 않습니다" },
  'settlement-dependency-unavailable': { status: 503, title: "정산 서비스에 연결하지 못했습니다" },
  'settlement-dispute-adjustment-required': { status: 409, title: "이의 인정은 수기 조정을 적용할 때만 됩니다" },
  'settlement-dispute-already-resolved': { status: 409, title: "이미 결과가 입력된 이의입니다" },
  'settlement-dispute-detail-required': { status: 422, title: "기타 사유는 설명이 필요합니다" },
  'settlement-dispute-not-open': { status: 409, title: "열린 이의가 없습니다" },
  'settlement-dispute-window-closed': { status: 409, title: "이의 기간이 끝났습니다" },
  'settlement-not-disputable': { status: 409, title: "지금은 이의를 낼 수 없는 정산서입니다" },
  'settlement-not-disputed': { status: 409, title: "이의 중인 정산서가 아닙니다" },
  'settlement-not-reconfirmable': { status: 409, title: "다시 확정할 수 없는 정산서입니다" },
  'settlement-period-invalid': { status: 422, title: "정산 기간이 맞지 않습니다" },
  'settlement-request-rejected': { status: 422, title: "정산 서비스가 요청을 받지 않았습니다" },
  'settlement-sale-not-resumed': { status: 409, title: "판매 재개를 확인할 수 없어 다시 확정할 수 없습니다" },
  'settlement-sale-still-suspended': { status: 409, title: "판매 중지가 아직 풀리지 않았습니다" },
  'settlement-state-conflict': { status: 409, title: "정산서 상태가 다른 처리와 겹쳤습니다" },
  'settlement-statement-conflict': { status: 409, title: "같은 회차 정산서가 이미 있습니다" },
  'signup-already-completed': { status: 409, title: "이미 가입을 마친 계정입니다" },
  'sold-out': { status: 410, title: "매진되었습니다" },
  'staff-account-inactive': { status: 403, title: "배정할 수 없는 계정 상태입니다" },
  'staff-assignment-exists': { status: 409, title: "이미 이 회차에 배정된 계정입니다" },
  'staff-assignment-missing': { status: 403, title: "이 회차의 스태프 배정이 없습니다" },
  'staff-invitation-already-accepted': { status: 409, title: "이미 수락했거나 끝난 배정입니다" },
  'staff-invitation-duplicate': { status: 422, title: "같은 이메일을 두 번 초대할 수 없습니다" },
  'staff-invitation-email-mismatch': { status: 403, title: "초대 이메일과 검증된 계정 이메일이 다릅니다" },
  'staff-invitation-email-unverified': { status: 403, title: "계정에 검증된 이메일이 없습니다" },
  'staff-invite-mail-unavailable': { status: 503, title: "지금은 초대 메일을 보낼 수 없습니다" },
  'statement-recalculation-pending': { status: 409, title: "회차 취소 다시 계산을 기다리는 정산서입니다" },
  'subscription-limit': { status: 422, title: "알림 신청 수를 넘었습니다" },
  'support-unavailable': { status: 503, title: "문의 연결을 사용할 수 없습니다" },
  'ticket-ended': { status: 409, title: "이미 끝난 티켓입니다" },
  'ticket-entered': { status: 409, title: "이미 입장한 티켓은 취소할 수 없습니다" },
  'ticket-issue-not-approved': { status: 409, title: "발권할 수 있는 주문 상태가 아닙니다" },
  'ticket-on-paper': { status: 409, title: "매표소에서 종이 표로 받은 티켓입니다" },
  'too-many-audit-records': { status: 422, title: "한 번에 내보낼 수 있는 수를 넘었습니다" },
  'too-many-requests': { status: 429, title: "24시간 안에 이미 다시 받았습니다" },
  'toss-seller-registration-failed': { status: 502, title: "결제사 셀러 등록에 실패했습니다" },
  'totp-enrollment-invalid': { status: 410, title: "인증 앱 다시 등록을 처음부터 해 주세요" },
  'totp-not-registered': { status: 409, title: "인증 앱이 등록되어 있지 않습니다" },
  'transfer-closed': { status: 409, title: "양도 마감(공연 시작 2시간 전)이 지났습니다" },
  'transfer-expired': { status: 409, title: "양도 요청 기한이 지났습니다" },
  'transfer-locked': { status: 409, title: "지금은 양도할 수 없는 티켓입니다" },
  'transfer-lookup-limited': { status: 429, title: "받는 사람 확인 횟수를 넘었습니다" },
  'transfer-not-allowed': { status: 403, title: "양도로 보유자가 바뀐 티켓만 새 기기를 등록할 수 있습니다" },
  'transfer-not-offered': { status: 409, title: "진행 중인 양도 요청이 아닙니다" },
  'transfer-pending': { status: 409, title: "양도 요청을 철회한 뒤 취소할 수 있습니다" },
  'trigger-deferred': { status: 409, title: "판정 보류 중인 지표입니다" },
  'unauthenticated': { status: 401, title: "내부 토큰이 필요합니다" },
  'under-14': { status: 403, title: "만 14세 미만은 피켓을 이용할 수 없습니다" },
  'unknown-promoter': { status: 422, title: "등록되지 않은 파트너사입니다" },
  'unknown-widget-key': { status: 422, title: "모르는 위젯 키입니다" },
  'unlock-code-invalid': { status: 422, title: "코드가 맞지 않습니다" },
  'unlock-link-invalid': { status: 410, title: "이 링크는 더 쓸 수 없습니다" },
  'unlock-link-resend-limit': { status: 429, title: "해제 링크는 1시간에 3번까지 다시 받을 수 있습니다" },
  'user-code-unavailable': { status: 409, title: "확인 코드를 새로 받아 주세요" },
  'validation-failed': { status: 400, title: "보낸 값이 올바르지 않습니다" },
  'verification-not-found': { status: 404, title: "본인확인 건을 찾을 수 없습니다" },
  'verification-submit-limited': { status: 429, title: "확인을 너무 많이 시도했습니다. 잠시 뒤 다시 시도해 주세요" },
  'version-conflict': { status: 409, title: "다른 요청이 먼저 처리되었습니다" },
  'voucher-unavailable': { status: 503, title: "교환권을 확인할 수 없습니다" },
  'walkup-sale-in-progress': { status: 409, title: "진행 중인 판매를 먼저 끝내 주세요" },
  'walkup-sale-not-cancellable': { status: 409, title: "취소할 수 없는 판매입니다" },
  'walkup-sale-state-conflict': { status: 409, title: "지금 상태에서는 할 수 없습니다" },
  'walkup-seat-unavailable': { status: 409, title: "다른 창구에서 고른 좌석이거나 팔 수 없는 좌석입니다" },
  'webhook-delivery-not-redeliverable': { status: 409, title: "지금은 다시 보낼 수 없습니다" },
  'webhook-endpoint-disabled': { status: 409, title: "꺼진 웹훅으로는 보낼 수 없습니다" },
  'webhook-test-too-soon': { status: 409, title: "시험 웹훅은 1분에 한 번 보낼 수 있습니다" },
  'webhook-url-not-allowed': { status: 400, title: "받지 않는 웹훅 주소입니다" },
  'wish-limit': { status: 422, title: "찜 수를 넘었습니다" },
  'withdrawal-confirmation-required': { status: 409, title: "탈퇴 전에 확인해 주세요" },
  'withdrawal-not-held': { status: 409, title: "이 계정에는 처리하지 않은 탈퇴 보류 사건이 없습니다" },
  'withdrawal-pending': { status: 409, title: "탈퇴 처리 중에는 새 예매를 할 수 없습니다" },
} as const satisfies Record<ProblemType, { status: number; title: string }>;
