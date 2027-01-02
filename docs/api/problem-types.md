# 오류 이름 목록

> 이 문서는 계약(`docs/api/openapi.yaml`의 `x-peaket-problem-types`)에서 만든다. 손으로 고치지 않는다. 다시 만들기: `node tools/ci/problem-types.mjs --write`. 오류 응답의 설계는 [API 규칙](guidelines.md) §2에 있다.

API가 오류로 답하면 본문의 `type`이 무슨 문제인지 알려 준다. `type`은 `https://peaket.example/problems/` 뒤에 아래 이름을 붙인 주소다. 프로그램은 이 이름으로만 문제를 가른다. 제목은 사람이 읽는 글이라 바뀔 수 있다.

한 이름은 언제나 같은 상태 코드와 제목으로 온다. 이름이 없는 오류(`about:blank`)는 상태 코드만 보고 처리한다.

이름은 모두 783개다. '쓰는 작업'은 계약의 응답 설명에 그 이름을 적은 작업(operationId)이고, 서비스끼리만 쓰는 이름은 `-`다.

## 400

요청 모양이 틀렸다. 같은 요청을 다시 보내도 같다.

| 이름 | 제목 | 쓰는 작업 |
| --- | --- | --- |
| `amount-mismatch` | 결제 금액이 주문 금액과 다릅니다 | - |
| `appeal-body-too-long` | 소명 내용은 2,000자까지 쓸 수 있습니다 | - |
| `approval-id-invalid` | 승인 ID가 맞지 않습니다 | - |
| `auto-assign-not-supported` | 좌석 자동 배정은 아직 받지 않습니다 | `createEventHold` |
| `auto-condition-invalid` | 희망 조건이 올바르지 않습니다 | `createEventHold`, `updateHoldSeats` |
| `consent-kind-invalid` | 선택 동의 종류가 아닙니다 | `putIdentityConsent`, `deleteIdentityConsent` |
| `idempotency-key-invalid` | 멱등 키(Idempotency-Key)가 없거나 형식이 맞지 않습니다 | `createCancellationAccount`, `createPartnerEventCancellation`, `createPartnerProductionSaleReview` 외 27개 |
| `invalid-body` | 요청 본문이 올바르지 않습니다 | `getTransfer`, `createTicketCancellations`, `createCompensationAccount` 외 43개 |
| `invalid-category` | 알 수 없는 알림 분류입니다 | - |
| `invalid-cursor` | 커서가 올바르지 않습니다 | `listPartnerNotifications`, `listOpsEventFraudRuleTrials` |
| `invalid-dpop-proof` | DPoP 증명이 올바르지 않습니다 | - |
| `invalid-enrollment-code` | 등록 코드 형식이 올바르지 않습니다 | - |
| `invalid-limit` | 목록 개수가 올바르지 않습니다 | - |
| `invalid-period` | 기간이 올바르지 않습니다 | `listOpsAlertRecords`, `listOpsAuditRecords`, `createOpsAuditRecordExport` |
| `invalid-placement` | 기기 배치 입력이 올바르지 않습니다 | - |
| `invalid-priority-grant` | 우선 구매 권리 요청이 올바르지 않습니다 | - |
| `invalid-query` | 목록 조건이 올바르지 않습니다 | `createPartnerSettlementDispute`, `listPartnerEventStaff`, `createPartnerEventAttendeeExport` 외 13개 |
| `invalid-request` | 요청이 올바르지 않습니다 | `createOpsScannerDeviceEnrollmentCode`, `createOpsNotificationResend`, `createOpsNotificationCsCaseRetry` |
| `invalid-time` | 시각이 올바르지 않습니다 | - |
| `next-invalid` | 돌아갈 주소가 같은 출처 경로가 아닙니다 | `createIdentityVerification` |
| `nickname-invalid` | 닉네임 꼴이 맞지 않습니다 | `createIdentitySignupCompletion`, `updateIdentityProfile` |
| `provider-webhook-rejected` | 대행사 웹훅을 받을 수 없습니다 | - |
| `purpose-not-supported` | 아직 받지 않는 본인확인 목적입니다 | `createIdentityVerification` |
| `query-too-short` | 검색어가 너무 짧습니다 | `getSearchSuggestions` |
| `review-id-duplicate` | 중복된 후기 ID가 있습니다 | - |
| `review-image-missing` | 사진 파일이 없습니다 | - |
| `validation-failed` | 보낸 값이 올바르지 않습니다 | `createQueueVerification`, `createEventHold`, `updateHoldSeats` 외 7개 |
| `webhook-url-not-allowed` | 받지 않는 웹훅 주소입니다 | `createPartnerWebhook`, `updatePartnerWebhook` |

## 401

누구인지 확인하지 못했다. 다시 로그인하거나 인증을 새로 받는다.

| 이름 | 제목 | 쓰는 작업 |
| --- | --- | --- |
| `admin-login-code-invalid` | 인증 앱 코드가 맞지 않습니다 | `createPartnerAuthSession` |
| `admin-login-failed` | 이메일이나 비밀번호가 맞지 않습니다 | `createPartnerAuthSession`, `createOpsAuthSession` |
| `admin-login-step-invalid` | 처음부터 다시 로그인해 주세요 | `createPartnerAuthSession` |
| `admission-token-invalid` | 입장 확인이 끝났습니다 | `getEventSeatmapSnapshot`, `getHold` |
| `provider-webhook-signature-invalid` | 대행사 웹훅 서명이 맞지 않습니다 | - |
| `purchase-seq-reused` | 이미 받은 요청 번호입니다 | `createEventHold`, `putEventPurchaseSessionPresence`, `deleteEventPurchaseSession` 외 6개 |
| `purchase-session-ended` | 예매 시간이 끝났습니다 | `getEventSeatmapSnapshot`, `createEventHold`, `putEventPurchaseSessionPresence` 외 9개 |
| `purchase-signature-invalid` | 요청 서명을 확인하지 못했습니다 | `createEventHold`, `putEventPurchaseSessionPresence`, `deleteEventPurchaseSession` 외 6개 |
| `refresh-token-invalid` | 다시 로그인해 주세요 | `createIdentityAccessToken`, `createPartnerAuthAccessToken`, `createOpsAuthAccessToken` |
| `unauthenticated` | 내부 토큰이 필요합니다 | - |

## 403

누구인지는 알지만 할 수 없는 일이다.

| 이름 | 제목 | 쓰는 작업 |
| --- | --- | --- |
| `access-finding-self-resolution` | 점검 대상 본인은 종결할 수 없습니다. 다른 commander가 종결합니다 | - |
| `access-review-forbidden` | 접속기록 점검은 commander만 볼 수 있습니다 | - |
| `admin-role-not-allowed` | 이 역할로는 초대할 수 없습니다 | `createOpsAdminAccount`, `putOpsAdminAccountRole`, `createOpsAdminAccountInvitation` 외 1개 |
| `analysis-review-not-assigned` | 확인 담당자가 아닙니다 | `listOpsAnalysisReviews`, `getOpsAnalysisReview`, `putOpsAnalysisExpectedAnswer` 외 1개 |
| `approval-role-required` | 이 승인 업무를 승인할 역할이 아닙니다 | - |
| `approval-self-not-allowed` | 요청자는 승인할 수 없습니다 | `createOpsPaperTicketCompensationAccount` |
| `approver-ineligible` | 판정자는 확정할 수 없습니다 | `createOpsEventCancellationApproval`, `createOpsEventCancellationRejection` |
| `booking-restricted` | 예매가 제한된 계정입니다 | `createQueueAdmission`, `createOrder` |
| `booth-not-authorized` | 부스 재발급 허용이 없거나 10분이 지났습니다 | `createTicketDeviceKey` |
| `case-update-not-allowed` | 이 건을 고칠 수 있는 역할이 아닙니다 | `updateOpsCase`, `createOpsCaseVerificationAppealDecision` |
| `command-requester-cannot-approve` | 요청한 분은 승인할 수 없습니다 | `createOpsCommandApproval`, `createOpsCommandRejection` |
| `command-role-forbidden` | 이 명령을 할 수 있는 역할이 아닙니다 | `createOpsCommand`, `createOpsCommandDryRun`, `createOpsCommandApproval` 외 5개 |
| `commander-required` | 간격 예외는 commander만 쓸 수 있습니다 | - |
| `data-request-self-approval` | 요청자 본인은 승인하거나 거부할 수 없습니다 | - |
| `device-revoked` | 폐기된 스캐너 기기입니다 | - |
| `device-unregistered` | 등록되지 않은 스캐너 기기입니다 | - |
| `fan-list-forbidden` | 팬 조회를 볼 권한이 없습니다 | - |
| `fan-queue-forbidden` | 본인 확인을 요청한 문의·건으로는 대기 참여를 볼 수 없습니다 | - |
| `forbidden` | 권한이 없습니다 | - |
| `fraud-approver-ineligible` | 이 사건을 승인할 수 없는 계정입니다 | `createOpsApprovalRequestApproval` |
| `fraud-rule-trial-disabled` | 이 환경에서는 규칙 돌려 보기를 쓸 수 없습니다 | `listOpsEventFraudRuleTrials`, `createOpsEventFraudRuleTrial`, `listOpsFraudRuleTrialClusters` 외 1개 |
| `identity-required` | 휴대폰 본인확인을 먼저 해 주세요 | `createIdentityMinorContractCheck` |
| `identity-verification-expired` | 휴대폰 본인확인을 다시 해 주세요 | `createQueueLobbyParticipant`, `createQueuePreVerification` |
| `identity-verification-required` | 휴대폰 본인확인을 먼저 해 주세요 | `createQueueLobbyParticipant`, `deleteMyQueueLobbyParticipant`, `createQueuePreVerification` 외 9개 |
| `investigator-required` | 부정 거래 조사관만 할 수 있습니다 | `getOpsEventFraudOverview`, `createOpsEventFraudClusterRun`, `listOpsFraudClusters` 외 25개 |
| `not-admitted` | 이 회차에 입장하지 않았습니다 | - |
| `not-assigned` | 이 회차의 검표 스태프가 아닙니다 | - |
| `not-payer` | 결제한 분만 할 수 있습니다 | - |
| `notification-template-activation-forbidden` | 제출자와 다른 사람이 활성해야 합니다 | `createOpsNotificationTemplateActivation` |
| `notification-template-review-self-forbidden` | 등록자와 같은 사람은 검토할 수 없습니다 | - |
| `other-partner-device` | 다른 파트너사의 기기입니다 | `createDeviceApprovalLookup`, `deletePartnerEventDevicePlacement` |
| `outside-staff-hours` | 근무 시간이 아닙니다 | `createDeviceApprovalLookup` |
| `partner-admin-required` | 파트너 관리자만 할 수 있습니다 | `createPartnerProductionEvent`, `createPartnerEventCancellation`, `createPartnerProductionSeatmap` 외 8개 |
| `password-change-required` | 비밀번호를 먼저 바꿔 주세요 | `getPartnerAuthSessions`, `deletePartnerAuthSession`, `getPartnerAuthSecuritySettings` 외 17개 |
| `post-review-not-executor` | 명령을 실행한 commander만 제출할 수 있습니다 | `createOpsCommandPostReview` |
| `post-review-self-confirm` | 실행한 분은 검토할 수 없습니다. 다른 commander가 검토합니다 | `createOpsCommandPostReviewConfirmation` |
| `preverify-invalid` | 사람 확인을 다시 해 주세요 | `createQueueEntry` |
| `proxy-approval-forbidden` | 대리 승인은 현장 책임자만 할 수 있습니다 | - |
| `queue-ticket-invalid` | 대기표를 확인할 수 없습니다 | `createQueueAdmission` |
| `reauth-required` | 다시 인증해 주세요 | `createTicketDeviceKey`, `createTicketCancellations`, `createTicketCancellation` 외 46개 |
| `reissue-at-booth` | 입장이 시작되어 현장 부스에서만 다시 받을 수 있습니다 | `createTicketDeviceKey` |
| `reissue-required` | 이 티켓은 다른 기기에 입장 키가 있습니다. 다시 로그인한 뒤 이 휴대폰으로 받을 수 있습니다 | `createTicketDeviceKey` |
| `rejection-not-allowed` | 판정 전 반려는 commander만 할 수 있습니다 | `createOpsEventCancellationRejection` |
| `retention-hold-self-release` | 풀기를 요청한 사람은 확인할 수 없습니다 | `createOpsRetentionHoldReleaseConfirmation` |
| `review-event-cancelled` | 취소된 회차에는 후기를 쓸 수 없습니다 | `createEventReview` |
| `review-not-author` | 내 후기만 고칠 수 있습니다 | - |
| `review-not-ended` | 공연이 끝난 뒤에 후기를 쓸 수 있습니다 | `createEventReview` |
| `review-not-purchaser` | 이 회차를 예매한 분만 후기를 쓸 수 있습니다 | `createEventReview` |
| `review-self-report` | 내 후기는 신고할 수 없습니다 | - |
| `sale-eligibility-required` | 이 판매 단계의 예매 대상이 아닙니다 | `createQueueLobbyParticipant`, `createQueueEntry` |
| `sale-policy-denied` | 판매 정책에 따라 지금은 예매할 수 없습니다 | `createEventHold`, `updateHoldSeats` |
| `scanner-event-mismatch` | 스캐너 세션의 회차와 요청 회차가 다릅니다 | `createScannerScan`, `putScannerEventQueueReport` |
| `scanner-origin-forbidden` | 스캐너 앱 출처가 아닙니다 | `createScannerDeviceEnrollment`, `createScannerScan`, `putScannerEventQueueReport` |
| `scanner-override-forbidden` | 예외 통과는 현장 책임자 본인 세션에서만 할 수 있습니다 | `createScannerScan` |
| `self-target-forbidden` | 자기 계정에는 할 수 없습니다 | `putOpsAdminAccountRole`, `createOpsAdminAccountInvitation`, `createOpsAdminAccountRemoval` 외 1개 |
| `seller-review-role-required` | 판매자 정보를 검토할 수 없는 역할입니다 | `createOpsPromoterSellerProfileChangeDecision` |
| `staff-account-inactive` | 배정할 수 없는 계정 상태입니다 | - |
| `staff-assignment-missing` | 이 회차의 스태프 배정이 없습니다 | `createDeviceApprovalLookup` |
| `staff-invitation-email-mismatch` | 초대 이메일과 검증된 계정 이메일이 다릅니다 | `createStaffInvitationAcceptance` |
| `staff-invitation-email-unverified` | 계정에 검증된 이메일이 없습니다 | `createStaffInvitationAcceptance` |
| `transfer-not-allowed` | 양도로 보유자가 바뀐 티켓만 새 기기를 등록할 수 있습니다 | `createTicketDeviceKey` |
| `under-14` | 만 14세 미만은 피켓을 이용할 수 없습니다 | `createIdentityBoothReverification`, `createIdentityVerification`, `createIdentityVerificationResult` 외 1개 |

## 404

찾는 것이 없다.

| 이름 | 제목 | 쓰는 작업 |
| --- | --- | --- |
| `access-finding-evidence-not-recorded` | 자동 탐지 근거가 없는 이상 건입니다 | `getOpsComplianceAccessFindingEvidence` |
| `approval-target-not-found` | 승인 대상을 찾지 못했습니다 | `createOpsCaseCancellationDecision`, `createOpsCaseSystemRefund` |
| `booker-not-matched` | 예매번호나 예매자 정보가 맞지 않습니다 | `createScannerPaperExchange`, `createScannerPaperExchangeLookup`, `createScannerPaperExchangeReissue` |
| `bot-review-not-ready` | 이 회차의 검토 표본이 아직 없습니다 | `getOpsEventBotReview` |
| `cancellation-not-found` | 취소를 찾을 수 없습니다 | - |
| `data-request-not-found` | 없는 기관 요청입니다 | - |
| `event-cancellation-not-requested` | 취소·연기 요청이 아직 없습니다 | `getPartnerEventCancellation` |
| `event-report-not-ready` | 이 단계의 리포트가 아직 없습니다 | `getOpsEventReport` |
| `fraud-case-not-found` | 조사 사건을 찾을 수 없습니다 | `createAppeal` |
| `fraud-report-not-ready` | 부정 예매 리포트가 아직 없습니다 | `getPartnerEventFraudReport` |
| `hold-not-found` | 홀드를 찾을 수 없습니다 | - |
| `home-banner-upload-not-found` | 올리기 주소가 가리키는 이미지가 없습니다 | - |
| `jwks-not-found` | 없는 공개키 묶음입니다 | - |
| `link-proposal-missing` | 연결 제안이 없거나 시간이 지났습니다. 다시 로그인해 주세요 | - |
| `lobby-participant-not-found` | 로비 참가 기록이 없습니다 | `deleteMyQueueLobbyParticipant` |
| `login-provider-not-linked` | 연결된 로그인 수단이 아닙니다 | `deleteIdentityProvider` |
| `merge-proposal-not-found` | 병합 제안이 없거나 시간이 지났습니다 | `getIdentityMergeProposal`, `createIdentityMergeProposalConfirmation` |
| `not-found` | 찾을 수 없습니다 | `getOrderPaymentStatus`, `createAdmissionDevice`, `createAdmissionDeviceActivation` 외 206개 |
| `not-in-queue` | 대기 중이 아닙니다 | - |
| `notification-not-found` | 알림을 찾을 수 없습니다 | `createPartnerNotificationRead` |
| `order-item-not-found` | 주문 항목을 찾지 못했습니다 | - |
| `order-not-found` | 주문을 찾지 못했습니다 | `createOpsCaseTicketReissue` |
| `post-review-not-open` | 이 명령에는 사후 검토 할 일이 없습니다 | `getOpsCommandPostReview` |
| `priority-grant-not-found` | 쓸 수 있는 우선 구매 권리가 없습니다 | `createQueueAdmission` |
| `queue-entry-not-found` | 이 회차에 대기 참여가 없습니다 | `createQueueTurnAlert`, `getQueueVerification`, `createQueueVerification` |
| `queue-not-found` | 이 회차의 대기열이 열리지 않았습니다 | `createQueueLobbyParticipant`, `deleteMyQueueLobbyParticipant`, `createQueuePreVerification` 외 8개 |
| `reauth-result-missing` | 재인증 결과가 없습니다. 다시 로그인해 주세요 | - |
| `recipient-not-found` | 받을 수 있는 회원을 찾지 못했습니다 | - |
| `sales-report-not-ready` | 공연 결과가 아직 없습니다 | `getPartnerEventReport`, `getPartnerEventSalesPace` |
| `scanner-device-not-found` | 스캐너 기기를 찾을 수 없습니다 | `putPartnerEventDevicePlacement`, `deletePartnerEventDevicePlacement`, `createOpsScannerDeviceRevocation` 외 2개 |
| `scanner-flag-not-found` | 이상 표시를 찾을 수 없습니다 | `createScannerFlagResolution` |
| `seatmap-not-created` | 아직 만든 좌석맵이 없습니다 | `getPartnerProductionSeatmap` |
| `seats-not-found` | 좌석을 열지 않은 회차입니다 | - |
| `session-not-found` | 로그인한 기기가 아니거나 이미 로그아웃했습니다 | `deleteIdentitySession`, `deletePartnerAuthSession`, `deleteOpsAuthSession` 외 1개 |
| `verification-not-found` | 본인확인 건을 찾을 수 없습니다 | `getIdentityVerificationResult`, `createIdentityVerificationResult` |

## 409

지금 상태와 부딪힌다. 새 상태를 읽고 다시 정한다.

| 이름 | 제목 | 쓰는 작업 |
| --- | --- | --- |
| `access-review-state-conflict` | 지금 접속기록 점검 상태에서는 할 수 없습니다 | `createOpsComplianceAccessReviewCompletion`, `createOpsComplianceAccessFindingResolution` |
| `account-closing` | 탈퇴를 처리하는 중인 계정입니다 | `updateIdentityProfile` |
| `admin-account-state-conflict` | 지금 계정 상태에서는 할 수 없습니다 | `putOpsAdminAccountRole`, `createOpsAdminAccountInvitation` |
| `admin-email-in-use` | 이미 쓰는 이메일입니다 | `createOpsAdminAccount` |
| `admission-device-limit` | 등록할 수 있는 입장 기기 수를 넘었습니다(최대 3대) | `createAdmissionDevice` |
| `admission-purchase-limit` | 이미 이 공연의 예매 한도를 채웠습니다 | `createQueueAdmission` |
| `already-admitted` | 이 회차에 이미 입장했습니다 | `createQueueLobbyParticipant`, `createQueueEntry`, `createQueueTurnAlert` |
| `already-approved` | 이미 확정된 요청입니다 | `createOpsEventCancellationRejection`, `createOpsEventCancellationFinalRejection` |
| `already-in-queue` | 이미 대기 중입니다 | - |
| `already-reported` | 이미 신고한 후기입니다 | `createReviewReport` |
| `already-verified` | 이미 본인확인을 마친 계정입니다 | `createIdentityVerification` |
| `already-waiting` | 이미 다른 곳에서 대기 중입니다 | `createQueueLobbyParticipant`, `createQueueEntry` |
| `analysis-pin-limit` | 고정한 차트가 너무 많습니다 | `createOpsAnalysisPin` |
| `analysis-question-running` | 앞 질문의 답을 만들고 있습니다 | `createOpsAnalysisQuestion` |
| `analysis-review-state` | 지금은 할 수 없는 확인 단계입니다 | `putOpsAnalysisExpectedAnswer`, `putOpsAnalysisVerdict` |
| `appeal-due-not-passed` | 소명 기한이 지나지 않았습니다 | - |
| `appeal-notice-not-delivered` | 소명 요청이 고객에게 전달됐다는 기록이 없어 조치할 수 없습니다 | `createOpsApprovalRequestApproval`, `createOpsFraudCaseActionRequest` |
| `appeal-pending` | 판단 전 소명이 있습니다 | - |
| `appeal-state-invalid` | 지금 상태에서는 소명을 낼 수 없습니다 | - |
| `approval-already-open` | 열린 조치 승인 업무가 있습니다 | - |
| `approval-conflict` | 다른 사람이 먼저 처리했습니다 | `createOpsApprovalRequestRejection` |
| `approval-expired` | 승인 기한이 지났습니다 | - |
| `approval-not-pending` | 승인 대기 중인 업무가 아닙니다 | `createOpsApprovalRequestRejection` |
| `approval-refund-conflict` | 같은 승인 ID에 다른 환급 요청이 왔습니다 | - |
| `approval-target-changed` | 대상이 바뀌어 승인할 수 없습니다 | - |
| `approval-vote-duplicate` | 이미 표를 냈습니다 | - |
| `artist-exists` | 같은 이름의 아티스트가 있습니다 | `createOpsArtist` |
| `audit-chain-broken` | 감사 체인 구간이 비었습니다 | `createOpsAuditCheckpoint`, `createOpsAuditVerificationBundle` |
| `booking-restriction-ended` | 이미 끝난 예매 제한입니다 | `createOpsBookingRestrictionLift` |
| `booking-restriction-needs-case` | 부정 예매로 건 제한은 조사 사건에서 풉니다 | `createOpsBookingRestrictionLift` |
| `booth-before-entry` | 입장 시작 전에는 온라인으로 다시 받아야 합니다 | `createTicketBoothRequest` |
| `booth-mismatch` | 티켓 보유자와 다른 분입니다 | `createTicketBoothRequest` |
| `bot-review-already-recorded` | 이미 판정을 기록한 표본입니다 | `createOpsBotReviewSampleJudgement` |
| `bot-review-assign-conflict` | 표본 배치를 만드는 요청이 겹쳤습니다 | - |
| `bot-review-claim-in-progress` | 다른 요청이 이 세션의 판정을 반영하는 중입니다 | `createOpsBotReviewSampleJudgement` |
| `box-office-closed` | 매표소가 열려 있지 않습니다 | `listScannerBoxOfficeSeats`, `createScannerWalkupSale` |
| `box-office-disabled` | 이 회차는 매표소 판매를 켜지 않았습니다 | `putScannerBoxOffice` |
| `box-office-not-ready` | 온라인 판매가 아직 끝나지 않아 매표소를 열 수 없습니다 | `putScannerBoxOffice` |
| `box-office-unsettled` | 결과를 확인하지 못한 판매가 남아 있습니다 | `putScannerBoxOffice` |
| `business-info-changed` | 그 사이 사업자 정보가 바뀌었습니다 | `createOpsPromoterBusinessVerification` |
| `cancel-deadline-passed` | 취소할 수 있는 시각이 지났습니다 | `createOpsFraudCaseActionRequest` |
| `cancellation-conflict` | 지금은 취소할 수 없습니다 | `createTicketCancellation` |
| `cancellation-not-account-pending` | 환급 계좌를 기다리는 취소가 아닙니다 | `createCancellationAccount` |
| `case-action-not-applicable` | 이 건 종류에는 이 처리가 없습니다 | `updateOpsCase`, `createOpsCaseVerificationAppealDecision`, `createOpsCaseMerchReturnDecision` 외 2개 |
| `case-already-resolved` | 이미 해결한 건입니다 | `updateOpsCase`, `createOpsCaseVerificationAppealDecision`, `createOpsCaseCancellationDecision` 외 4개 |
| `case-cancellation-not-voidable` | 이미 환급·무효로 끝난 취소입니다 | `createOpsCaseCancellationDecision` |
| `case-cancellation-void-failed` | 취소 행을 무효로 끝내지 못했습니다 | `createOpsCaseCancellationDecision` |
| `case-entry-record-missing` | 입장 기록이 없어 취소를 무효로 할 수 없습니다 | `createOpsCaseCancellationDecision` |
| `case-not-actioned` | 조치하지 않은 사건입니다 | `createOpsFraudCaseEvidenceBundle` |
| `case-not-flagged` | 이상 표시 건이 아닙니다 | `createOpsCaseCancellationDecision` |
| `case-not-inquiry` | 문의가 이어진 건이 아닙니다 | - |
| `case-not-refundable` | 시스템 잘못 환불 대상 건이 아닙니다 | `createOpsCaseSystemRefund` |
| `case-nothing-to-refund` | 환급할 남은 금액이 없습니다 | `createOpsCaseCancellationDecision`, `createOpsCaseSystemRefund`, `createOpsApprovalRequest` |
| `checkpoint-empty` | 묶을 감사 기록이 없습니다 | `createOpsAuditCheckpoint` |
| `checkpoint-not-ready` | 아직 서명하지 않았거나 옛 체크포인트입니다 | `createOpsAuditVerificationBundle` |
| `command-not-executable` | 실행할 수 있는 명령이 아닙니다 | `createOpsCommandExtension` |
| `command-not-failed` | 실패한 명령만 다시 시도할 수 있습니다 | `createOpsCommandRetry` |
| `command-not-pending` | 승인 대기 중인 명령이 아닙니다 | `createOpsCommandApproval`, `createOpsCommandRejection` |
| `command-not-revertible` | 되돌릴 수 있는 명령이 아닙니다 | `createOpsCommandReversion` |
| `commander-removal-needs-role-change` | commander 역할을 먼저 바꿔 주세요 | `createOpsAdminAccountRemoval` |
| `compensation-not-account-pending` | 배상 계좌를 기다리는 건이 아닙니다 | `createCompensationAccount`, `createOpsPaperTicketCompensationAccount` |
| `compliance-document-not-ready` | 악성 코드 검사를 통과하지 않아 내려받을 수 없습니다 | - |
| `compliance-notice-conflict` | 지금 통보 상태에서는 할 수 없습니다 | - |
| `contract-approval-conflict` | 다른 사람이 먼저 처리했습니다 | - |
| `contract-approval-not-pending` | 승인 대기 중인 계약 변경이 아닙니다 | - |
| `contract-change-pending` | 이미 승인 대기 중인 계약 변경이 있습니다 | `createOpsPromoterContractTermChange` |
| `contract-terms-changed` | 그 사이 지금 계약이 바뀌었습니다 | - |
| `contract-terms-missing` | 지금 계약 조건이 없습니다 | - |
| `data-request-event-mismatch` | 기관 요청의 회차가 다릅니다 | - |
| `data-request-not-approved` | 승인된 기관 요청이 아닙니다 | - |
| `data-request-state-conflict` | 지금 자료 요청 상태에서는 할 수 없습니다 | - |
| `decision-state-conflict` | 이미 확인했거나 철회한 결정입니다 | `putPartnerRecommendationResponse`, `updateOpsDecision` |
| `designation-conflict` | 함께 가질 수 없는 지정이 있습니다 | `createOpsAdminAccountDesignation` |
| `designation-exists` | 이미 같은 지정이 있습니다 | `createOpsAdminAccountDesignation` |
| `device-approval-conflict` | 다른 승인이 먼저 처리되었습니다. 새 승인을 시작해 주세요 | `createDeviceApproval` |
| `duplicate-account` | 이미 다른 계정에서 본인확인한 분입니다. 그 계정으로 로그인해 주세요 | - |
| `duplicate-admission` | 이미 다른 기기나 탭에서 입장했습니다 | - |
| `entry-recorded` | 입장 기록이 있어 돌려줄 수 없습니다 | - |
| `entry-started` | 입장이 시작되어 할 수 없습니다 | `createTicketCancellation`, `createOpsFraudCaseAppealRequest`, `createShopOrderCancellation` |
| `escrow-partial-not-allowed` | 구매를 확정한 뒤에 일부 상품을 취소·반품할 수 있습니다 | `createShopOrderCancellation`, `createShopOrderReturn`, `createPartnerMerchOrderCancellation` |
| `event-cancellation-active` | 이미 진행 중인 회차 취소 요청이 있습니다 | `createPartnerEventCancellation`, `createOpsEventCancellation` |
| `event-cancellation-conflict` | 다른 사람이 먼저 처리했습니다 | `createOpsEventCancellationFinalRejection` |
| `event-cancelled` | 취소가 확정된 회차입니다 | `getTicketCancellationQuote`, `createTicketCancellation`, `createPartnerEventCancellation` 외 3개 |
| `event-ended` | 공연이 끝나 요청할 수 없습니다 | `createPartnerEventCancellation` |
| `event-status-conflict` | 회차 상태와 맞지 않습니다 | - |
| `evidence-integrity-mismatch` | 증거 묶음의 해시가 맞지 않습니다 | - |
| `evidence-not-sealed` | 아직 봉인하지 않은 증거 묶음입니다 | - |
| `external-post-scan-pending` | 악성 코드 검사가 아직 끝나지 않았습니다 | `getOpsExternalPostCapture` |
| `external-post-view-unavailable` | 보기용 사본을 만들 수 없는 게시물입니다 | `getOpsExternalPostCapture` |
| `extra-open-closed` | 취소할 수 있는 추가 오픈이 없습니다 | `createPartnerEventExtraOpenCancellation`, `createOpsEventExtraOpenCancellation` |
| `extra-open-exists` | 이미 예정된 추가 오픈이 있습니다 | `createPartnerEventExtraOpen` |
| `feature-off` | 아직 열지 않은 기능입니다 | `createReviewImage`, `createPartnerProductionEvent`, `putPartnerProductionSeatmap` 외 5개 |
| `fraud-case-exists` | 이 묶음으로 만든 사건이 이미 있습니다 | `createOpsFraudCase` |
| `fraud-case-state` | 지금 사건 상태에서는 할 수 없습니다 | `updateOpsFraudCase`, `createOpsFraudCaseAppealRequest`, `createOpsFraudCaseActionRequest` 외 1개 |
| `fraud-rule-trial-in-progress` | 이 회차에서 다른 시험을 계산하고 있습니다 | `createOpsEventFraudRuleTrial` |
| `fraud-run-in-progress` | 분석이 아직 돌고 있습니다 | `createOpsEventFraudClusterRun` |
| `fraud-run-not-done` | 이 회차의 후보 묶음이 나온 뒤에 돌릴 수 있습니다 | `createOpsEventFraudRuleTrial` |
| `fraud-run-not-failed` | 다시 돌릴 실패한 분석이 없습니다 | `createOpsEventFraudClusterRun` |
| `fraud-run-retrying` | 분석을 자동으로 다시 시도하고 있습니다 | `createOpsEventFraudClusterRun` |
| `fraud-summary-not-viewed` | 사건 요약을 먼저 열어 보세요 | `createOpsApprovalRequestApproval` |
| `guarantee-capacity-exhausted` | 계약 보증 한도를 모두 썼습니다 | - |
| `guarantee-conflict` | 미수금 잔액이 다른 처리와 겹쳤습니다 | - |
| `guarantee-contract-missing` | 지금 계약 조건이 없습니다 | - |
| `guarantee-not-due` | 미수금 발생 30일이 지나야 보증으로 충당할 수 있습니다 | `createOpsReceivableGuaranteeCollection` |
| `guarantee-not-open` | 열린 미수금이 아닙니다 | - |
| `hold-already-extended` | 이미 연장한 홀드입니다 | `createHoldExtension` |
| `hold-already-ordered` | 이 좌석으로 만든 주문이 이미 있습니다 | `createOrder` |
| `hold-end-pending` | 보존 끝 확인을 기다리는 요청이 있습니다 | - |
| `hold-end-required` | 보존 끝을 확인하기 전에는 파기 시각을 정할 수 없습니다 | - |
| `hold-expired` | 홀드가 끝났습니다 | - |
| `hold-in-payment` | 결제가 진행 중인 홀드입니다 | `deleteHold`, `updateHoldSeats`, `createHoldExtension` 외 1개 |
| `home-banner-upload-not-ready` | 이미 처리를 시작한 이미지입니다 | - |
| `idempotency-request-in-progress` | 같은 요청을 아직 처리하고 있습니다 | `createPartnerProductionSaleReview`, `createPartnerProductionImage`, `createPartnerProduct` 외 13개 |
| `idempotent-result-superseded` | 이 요청은 이미 처리됐고 그 결과가 뒤에 바뀌었습니다 | `createPartnerProductionSaleReview`, `createPartnerProductionImage`, `createPartnerWebhook` 외 1개 |
| `image-limit-exceeded` | 포스터 1장과 상세 이미지 10장까지 올릴 수 있습니다 | `putPartnerDraftImage`, `createPartnerProductionDraftImage`, `createPartnerProductionImage` |
| `incident-already-declared` | 이미 선언한 인시던트입니다 | `createOpsIncident` |
| `inquiry-closed` | 닫힌 문의입니다 | `createInquiryMessage` |
| `invitation-not-allowed` | 초대권으로 쓸 수 없는 좌석입니다 | `createPartnerEventInvitations` |
| `invitation-not-reclaimable` | 거둘 수 없는 초대권입니다 | `createPartnerEventInvitationCancellation` |
| `invitation-state-conflict` | 지금 상태에서는 표를 뽑을 수 없습니다 | `listScannerInvitationTickets`, `putScannerInvitationPrintConfirmation`, `createScannerInvitationTicketReissue` |
| `invitation-step-out-of-order` | 앞 단계를 먼저 마쳐 주세요 | `createPartnerAuthInvitationPassword`, `createPartnerAuthInvitationTotpEnrollment`, `createPartnerAuthInvitationTotpConfirmation` 외 7개 |
| `judgement-not-allowed` | 지금은 판정할 수 없습니다 | `createOpsEventCancellationJudgement` |
| `judgement-required` | 판정 전에는 확정할 수 없습니다 | `createOpsEventCancellationApproval`, `createOpsEventCancellationFinalRejection` |
| `judgement-window-closed` | 지금은 Go/No-Go 판정을 받지 않습니다 | `createOpsGoNoGoJudgement` |
| `last-login-method` | 마지막 로그인 수단은 해제할 수 없습니다 | `deleteIdentityProvider` |
| `last-partner-admin` | 마지막 파트너 관리자는 바꿀 수 없습니다 | `putOpsAdminAccountRole`, `createOpsAdminAccountRemoval` |
| `last-passkey` | 마지막 패스키는 지울 수 없습니다 | `deletePartnerAuthPasskey`, `deleteOpsAuthPasskey` |
| `lobby-closed` | 로비가 닫혔습니다 | `createQueueLobbyParticipant`, `deleteMyQueueLobbyParticipant` |
| `manual-selection-required` | 좌석을 직접 골라 주세요 | `createEventHold` |
| `merch-cancel-not-allowed` | 이미 보냈거나 받은 상품은 취소할 수 없습니다 | `createShopOrderCancellation`, `createShopCancellationAccount`, `createPartnerMerchOrderCancellation` |
| `merch-item-state-conflict` | 지금 주문 상태에서는 할 수 없습니다 | `createOpsCaseMerchReturnDecision`, `putPartnerMerchOrderShipment`, `putPartnerMerchOrderItemShipment` 외 4개 |
| `merch-order-in-progress` | 같은 상품의 다른 주문을 처리하고 있습니다. 잠시 뒤 다시 시도해 주세요 | `createTicketAddon`, `createShopOrder` |
| `merch-return-not-allowed` | 반품할 수 없는 상품이 있습니다 | `createShopOrderReturn` |
| `merch-return-refund-started` | 환급이 이미 시작돼 거절할 수 없습니다 | `createPartnerMerchOrderItemArrivalRejection` |
| `merch-sold-out` | 품절된 상품입니다 | `createTicketAddon`, `createShopOrder`, `createShopOrderPaymentAcceptance` |
| `merch-tracking-number-in-use` | 다른 주문에 이미 등록한 송장입니다 | `putPartnerMerchOrderShipment` |
| `merge-blocked` | 지금은 두 계정을 합칠 수 없습니다 | - |
| `merge-invariant-violated` | 지금은 두 계정을 합칠 수 없습니다. 고객센터로 문의해 주세요 | - |
| `minor-contract-ci-mismatch` | 본인확인 결과가 계정의 연계정보와 다릅니다 | `createIdentityMinorContractCheck` |
| `minor-contract-entry-started` | 입장이 시작되어 미성년자 계약 취소를 할 수 없습니다 | - |
| `minor-contract-not-owner` | 내 주문이 아닙니다 | `createIdentityMinorContractCheck` |
| `nickname-taken` | 이미 사용 중인 닉네임입니다 | `createIdentitySignupCompletion`, `updateIdentityProfile` |
| `no-placement` | 배치되지 않은 기기입니다 | `putScannerEventQueueReport`, `getScannerEventOverridePasses`, `listScannerEventFlags` 외 1개 |
| `not-running` | 진행 중인 요청이 아닙니다 | `createOpsEventCancellationPause`, `createOpsEventCancellationResumption` |
| `not-verifying` | 추가 검증 중인 대기표가 아닙니다 | `getQueueVerification`, `createQueueVerification` |
| `notification-cs-case-already-open` | 이미 CS 건이 열렸습니다 | `createOpsNotificationCsCaseRetry` |
| `notification-resend-not-allowed` | 지금은 다시 보낼 수 없습니다 | `createOpsNotificationResend` |
| `notification-template-hash-mismatch` | 검토한 문안과 지금 코드가 다릅니다 | `createOpsNotificationTemplateReview`, `createOpsNotificationTemplateSubmission`, `createOpsNotificationTemplateActivation` |
| `notification-template-invalid-state` | 지금 상태에서는 할 수 없습니다 | `createOpsNotificationTemplateReview`, `createOpsNotificationTemplateSubmission`, `createOpsNotificationTemplateProviderRefresh` 외 2개 |
| `notification-template-review-required` | 내부 검토를 마쳐야 합니다 | `createOpsNotificationTemplateReview`, `createOpsNotificationTemplateSubmission`, `createOpsNotificationTemplateActivation` |
| `notification-template-version-exists` | 이미 있는 템플릿 판입니다 | `createOpsNotificationTemplate` |
| `open-delay-closed` | 오픈이 1분 안으로 남았거나 이미 열려 미룰 수 없습니다 | `createOpsEventOpenDelay` |
| `open-interval-conflict` | 다른 대규모 공연과 오픈 시각이 겹칩니다 | `createOpsSaleReviewApproval`, `createOpsEventScaleChange` |
| `open-maintenance-window` | 정비 시간에는 오픈할 수 없습니다 | `createPartnerProduction`, `createPartnerProductionEvent`, `createPartnerEventExtraOpen` 외 2개 |
| `open-too-close` | 다른 공연과 오픈 시각이 5분 안입니다 | `createPartnerProduction`, `createPartnerProductionEvent`, `createPartnerEventExtraOpen` 외 2개 |
| `order-already-exists` | 이 홀드로 만든 주문이 이미 있습니다 | - |
| `order-expired` | 결제하지 않아 끝난 주문입니다 | `createOrderPayment`, `createOrderPaymentAcceptance`, `getOrderPaymentStatus` 외 3개 |
| `order-not-payable` | 결제할 수 있는 주문이 아닙니다 | - |
| `paper-claim-not-available` | 이 표로 접수할 수 있는 일이 아닙니다 | `createOpsPaperTicketPostponementRefund`, `createOpsPaperTicketCompensationClaim` |
| `paper-exchange-not-available` | 종이 표로 바꿀 수 없는 표가 있습니다 | `createScannerPaperExchange`, `createScannerPaperExchangeReissue` |
| `partner-draft-limit` | 임시저장은 20개까지 둘 수 있습니다 | `putPartnerDraft` |
| `passkey-exists` | 이미 등록한 패스키입니다 | `createPartnerAuthPasskey`, `createOpsAuthPasskey`, `createPartnerAuthInvitationPasskey` 외 1개 |
| `passkey-limit` | 패스키는 10개까지 등록할 수 있습니다 | `createPartnerAuthPasskeyRegistration`, `createPartnerAuthPasskey`, `createOpsAuthPasskeyRegistration` 외 5개 |
| `passkey-not-registered` | 등록한 패스키가 없습니다 | `createPartnerAuthReauthentication`, `createOpsAuthReauthentication`, `createPartnerAuthInvitationCompletion` 외 1개 |
| `payer-holds` | 이미 결제자가 보유한 티켓입니다 | - |
| `payment-already-accepted` | 이 주문의 결제를 이미 접수했습니다 | `createOrderPayment`, `createOrderPaymentAcceptance`, `createShopOrderPayment` 외 1개 |
| `payment-attempt-mismatch` | 결제 시도와 맞지 않습니다. 결제를 다시 시작해 주세요 | `createOrderPaymentAcceptance`, `createShopOrderPaymentAcceptance` |
| `payment-attempts-exceeded` | 결제 시도 횟수를 넘었습니다 | `createOrderPayment`, `createShopOrderPayment` |
| `payment-not-accepted` | 아직 결제를 접수하지 않은 주문입니다 | `getOrderPaymentStatus`, `getShopOrderPaymentStatus` |
| `payment-ops-already-recorded` | 이미 기록한 원장 정리입니다 | - |
| `payment-ops-approval-mismatch` | 결제 도구 승인 사실이 요청과 맞지 않습니다 | - |
| `payment-ops-approval-not-found` | 결제 도구 승인을 찾지 못했습니다 | - |
| `payment-ops-correction-conflict` | 같은 승인 ID에 다른 원장 정리 요청이 있습니다 | - |
| `payment-ops-request-open` | 같은 대상에 열린 결제 도구 요청이 있습니다 | `createOpsPaymentRefundResend`, `createOpsPaymentLedgerCorrection` |
| `payout-account-already-registered` | 이미 등록한 정산 계좌가 있습니다. 정산 계좌 화면에서 바꿔 주세요 | `createPartnerProductionSaleReview` |
| `payout-account-change-hold` | 정산 계좌 변경 보류 중이라 지급할 수 없습니다 | - |
| `payout-account-mismatch` | 예금주가 확인되지 않은 정산 계좌라 지급할 수 없습니다 | - |
| `payout-approval-amount-mismatch` | 승인한 지급 금액과 묶음 합계가 다릅니다 | - |
| `payout-approval-conflict` | 다른 사람이 먼저 처리했습니다 | `createOpsApprovalRequestRejection` |
| `payout-approval-count-mismatch` | 승인한 정산서 건수와 묶음 건수가 다릅니다 | - |
| `payout-approval-currency-mismatch` | 승인한 통화가 KRW가 아닙니다 | - |
| `payout-approval-kind-mismatch` | 지급 묶음 승인 업무가 아닙니다 | - |
| `payout-approval-missing` | 지급 묶음의 승인 업무를 찾지 못했습니다 | - |
| `payout-approval-not-approved` | 승인 대기·반려·이미 쓴 승인 업무입니다 | - |
| `payout-approval-quorum` | 지급 승인에 필요한 사람 수가 맞지 않습니다 | - |
| `payout-approval-reused` | 다른 지급 묶음이 이미 쓴 승인 업무입니다 | - |
| `payout-approval-target-mismatch` | 다른 지급 묶음의 승인 업무입니다 | - |
| `payout-approval-terms-mismatch` | 승인한 결제사·상점·지급일과 다릅니다 | - |
| `payout-balance-insufficient` | 결제사 잔액이 모자라 지급일을 미룹니다 | - |
| `payout-balance-unconfirmed` | 잔액 확인 증빙이 없어 다시 확정할 수 없습니다 | - |
| `payout-batch-amount-mismatch` | 승인한 지급 금액과 정산서 합계가 다릅니다 | - |
| `payout-batch-empty` | 지급할 확정 정산서가 없습니다 | - |
| `payout-batch-exists` | 이미 지급 묶음이 있습니다 | - |
| `payout-batch-not-approved` | 승인된 지급 묶음이 아닙니다 | `createOpsApprovalRequestRejection` |
| `payout-batch-not-expellable` | 만료할 수 없는 지급 묶음입니다 | - |
| `payout-batch-not-portone` | 포트원 지급 묶음이 아닙니다 | - |
| `payout-batch-not-releasable` | 지금은 풀 수 없는 지급 묶음입니다 | - |
| `payout-batch-payee-mismatch` | 지급 대상이 바뀌었습니다 | - |
| `payout-batch-statement-conflict` | 확정 정산서가 아닌 건이 지급 묶음에 섞였습니다 | - |
| `payout-kyc-required` | KYC 확인이 끝나지 않아 지급할 수 없습니다 | - |
| `payout-not-retryable` | 실패한 지급 건만 다시 보낼 수 있습니다 | - |
| `payout-retry-approval-required` | 금액이나 셀러를 바꾼 재요청은 새 지급 묶음 승인이 필요합니다 | - |
| `payout-sale-suspended` | 판매 중지된 공연의 정산서라 지급할 수 없습니다 | - |
| `payout-seller-unverified` | 판매자 확인이 끝나지 않아 정산 계좌를 받을 수 없습니다 | `putPartnerPayoutAccount` |
| `place-exists` | 같은 공연장이 있습니다 | `createOpsPlace` |
| `post-review-conflict` | 지금 사후 검토 상태에서는 할 수 없습니다 | `createOpsCommandPostReview`, `createOpsCommandPostReviewConfirmation` |
| `poster-not-deletable` | 포스터는 지우지 않고 바꿉니다 | `deletePartnerProductionImage` |
| `preview-required` | 미리보기를 계산한 뒤 확정할 수 있습니다 | `createOpsEventCancellationApproval` |
| `prices-not-set` | 좌석 가격이 정해지지 않았습니다 | - |
| `priority-grant-already-used` | 이미 사용한 우선 구매 권리입니다 | - |
| `priority-grant-in-use` | 지금 쓸 수 없는 우선 구매 권리입니다 | `createOrder` |
| `priority-seat-only` | 우선 구매 권리의 좌석만 고를 수 있습니다 | `createEventHold` |
| `product-already-settled` | 다른 계산이 같은 상품 항목이나 배송비를 먼저 정산서에 실었습니다 | - |
| `product-pickup-slot-in-use` | 주문이 있는 수령 시간대는 지우거나 줄일 수 없습니다 | `updatePartnerProduct` |
| `product-seller-not-ready` | 판매자 정보나 정산 계좌가 갖춰지지 않아 게시할 수 없습니다 | `createPartnerProduct`, `updatePartnerProduct` |
| `production-approved-not-deletable` | 판매 승인을 받은 적이 있어 지울 수 없습니다 | `deletePartnerProduction`, `deletePartnerEvent` |
| `production-delete-blocked` | 먼저 정리할 것이 있어 지울 수 없습니다 | `deletePartnerProduction`, `deletePartnerEvent` |
| `production-image-not-taken-down` | 내린 적이 없는 그림은 되돌릴 수 없습니다 | `createOpsProductionImageRestoration` |
| `production-suspended` | 판매 중지 중에는 바꿀 수 없습니다 | `createPartnerProductionEvent`, `putPartnerEventEntryPolicy`, `createPartnerProductionSaleReview` 외 7개 |
| `queue-not-open` | 아직 예매가 열리지 않았습니다 | `createQueueLobbyParticipant`, `createQueueEntry` |
| `reauth-account-mismatch` | 지금 로그인한 계정과 다른 계정으로 다시 로그인했습니다 | - |
| `reauth-failed` | 다시 로그인하지 못했습니다. 다시 시도해 주세요 | - |
| `reauth-reverify-required` | 휴대폰 본인확인을 다시 한 뒤 계속할 수 있습니다 | - |
| `reauth-stale` | 제공자 계정에서 로그아웃한 뒤 다시 시도해 주세요 | - |
| `recalculation-conflict` | 같은 요청 ID로 다른 회차·종류의 다시 계산이 있습니다 | - |
| `receivable-action-conflict` | 다른 요청이 먼저 미수금을 바꿨습니다 | - |
| `receivable-billing-not-due` | 미수금 발생 30일이 지나야 청구할 수 있습니다 | `createOpsReceivableBilling` |
| `receivable-not-billed` | 청구한 미수금이 아닙니다 | `createOpsReceivableCollection`, `createOpsReceivableWriteOff` |
| `receivable-not-open` | 열린 미수금이 아닙니다 | `createOpsReceivableBilling` |
| `reclaim-appeal-window` | 받은 분의 소명 기한이 지나지 않았습니다 | - |
| `reclaim-not-transferred` | 양도로 보유자가 바뀐 표가 아닙니다 | `createOpsApprovalRequest` |
| `refund-amount-changed` | 환급액이 달라졌습니다. 다시 확인해 주세요 | `createTicketCancellation` |
| `refund-ops-conflict` | 환불 도구를 실행할 수 없습니다 | - |
| `reoffer-not-allowed` | 받은 티켓은 다시 양도할 수 없습니다. 결제자에게 돌려주세요 | - |
| `reserved-seat-invited` | 초대권이 나간 좌석입니다 | `createPartnerEventReservedSeatRelease`, `putPartnerEventReservedSeatSchedule`, `createPartnerEventInvitations` |
| `reserved-seat-state-conflict` | 이미 풀렸거나 이 회차의 유보석이 아닙니다 | `createPartnerEventReservedSeatRelease`, `putPartnerEventReservedSeatSchedule`, `createPartnerEventInvitations` |
| `reserved-seats-closed` | 이 회차는 좌석을 유보할 수 없습니다 | `createPartnerEventReservedSeats`, `createPartnerEventInvitations` |
| `restricted-view-not-marked` | 좌석맵에 시야 제한을 적지 않은 좌석이 있습니다 | `createPartnerEventReservedSeats`, `createPartnerEventReservedSeatRelease`, `putPartnerEventReservedSeatSchedule` |
| `retention-hold-exists` | 이 기록에는 이미 보전 표시가 있습니다 | `createOpsRetentionHold` |
| `retention-hold-state-conflict` | 지금 상태에서는 할 수 없습니다 | `createOpsRetentionHoldReleaseRequest`, `createOpsRetentionHoldReleaseConfirmation` |
| `retention-hold-target-erased` | 이미 지운 기록이라 보전할 수 없습니다 | `createOpsRetentionHold` |
| `review-already-written` | 이 회차의 후기를 이미 썼습니다 | `createEventReview` |
| `review-hidden-by-notice` | 가린 후기는 고칠 수 없습니다 | - |
| `review-no-reports` | 신고가 없는 후기는 이 조치를 할 수 없습니다 | - |
| `review-not-hidden` | 가리지 않은 후기는 해제할 수 없습니다 | - |
| `review-not-moderation-target` | 법정 통보 경로로 처리해야 합니다 | - |
| `rotation-too-soon` | 비밀을 방금 바꿨습니다. 잠시 뒤 다시 시도해 주세요 | `createPartnerWebhookSecretRotation` |
| `sale-eligibility-list-limit` | 판매 자격 명단은 공연마다 10개까지 둘 수 있습니다 | `createPartnerSaleEligibilityList` |
| `sale-eligibility-list-locked` | 판매 자격 명단이 잠겨 바꿀 수 없습니다 | `createPartnerSaleEligibilityList`, `deletePartnerSaleEligibilityList` |
| `sale-not-publishable` | 판매를 열 수 없는 회차입니다 | - |
| `sale-not-suspended` | 판매 중지된 공연이 아닙니다 | `createOpsEventCancellation` |
| `sale-review-already-submitted` | 이미 심사 중이라 이번에 보낸 내용은 반영되지 않았습니다 | `createPartnerProductionSaleReview` |
| `sale-review-not-approved` | 판매 승인된 공연만 회차 설정을 쓸 수 있습니다 | - |
| `sale-review-not-cancellable` | 거둘 판매 승인 변경 요청이 없습니다 | - |
| `sale-review-not-submitted` | 판매 승인 대기 중인 공연이 아닙니다 | `createOpsSaleReviewRejection` |
| `sale-review-payout-registration-incomplete` | 지급대행 등록이 끝나지 않아 승인할 수 없습니다 | `createOpsSaleReviewApproval` |
| `sale-setting-locked` | 지금은 바꿀 수 없는 항목입니다 | `putPartnerEventEntryPolicy`, `putPartnerProductionSeatmap`, `createOpsSaleReviewApproval` 외 2개 |
| `sale-suspension-conflict` | 판매 승인 상태와 맞지 않습니다 | - |
| `scale-change-closed` | 규모를 바꿀 수 있는 시각이 지났습니다 | `createOpsEventScaleChange` |
| `scanner-device-inactive` | 폐기·퇴역한 스캐너 기기입니다 | `putPartnerEventDevicePlacement`, `createOpsScannerDeviceEnrollmentCode`, `putScannerEventDevicePlacement` |
| `scanner-device-key-in-use` | 이미 다른 기기에 묶인 기기 키입니다 | `createScannerDeviceEnrollment` |
| `scanner-placement-in-use` | 이 회차에 로그인한 적이 있는 기기라 배치를 뺄 수 없습니다 | `deletePartnerEventDevicePlacement` |
| `seat-already-held` | 좌석이 이미 선택되었습니다 | `createEventHold`, `updateHoldSeats` |
| `seat-not-reservable` | 유보할 수 없는 좌석이 있습니다 | `createPartnerEventReservedSeats` |
| `seat-recently-released` | 방금 놓은 좌석은 잠시 뒤에 다시 고를 수 있습니다 | `createEventHold`, `updateHoldSeats` |
| `seatmap-geometry-locked` | 판매가 시작되어 좌석 배치는 바꿀 수 없습니다 | `createPartnerProductionSeatmap`, `putPartnerProductionSeatmap`, `createOpsSaleReviewApproval` |
| `seatmap-replace-required` | 좌석이 있는 좌석맵은 바꾸기로만 가져올 수 있습니다 | `createPartnerProductionSeatmap` |
| `security-incident-state-conflict` | 지금 보안 사고 상태에서는 할 수 없습니다 | `createOpsComplianceIncidentFiling` |
| `seller-change-decided` | 이미 결정된 판매자 정보 변경 요청입니다 | `createOpsPromoterSellerProfileChangeDecision` |
| `seller-change-pending` | 이미 검토 중인 변경 요청이 있습니다 | `createPartnerProductionSaleReview` |
| `settlement-adjustment-already-applied` | 조정이 이미 적용되어 반려할 수 없습니다 | - |
| `settlement-adjustment-applied` | 이미 적용한 조정입니다 | - |
| `settlement-adjustment-approval-amount-mismatch` | 승인한 조정 금액과 조정 행이 다릅니다 | - |
| `settlement-adjustment-approval-kind-mismatch` | 수기 조정 승인 업무가 아닙니다 | - |
| `settlement-adjustment-approval-missing` | 조정의 승인 업무를 찾지 못했습니다 | - |
| `settlement-adjustment-approval-not-approved` | 승인되지 않은 조정입니다 | - |
| `settlement-adjustment-approval-quorum` | 조정 승인에 필요한 사람 수가 맞지 않습니다 | - |
| `settlement-adjustment-approval-reason-mismatch` | 승인한 사유 코드와 조정 행이 다릅니다 | - |
| `settlement-adjustment-approval-requester-mismatch` | 승인 업무의 요청자와 조정 행의 요청자가 다릅니다 | - |
| `settlement-adjustment-approval-reused` | 이 승인 업무 ID는 다른 조정에 이미 썼습니다 | - |
| `settlement-adjustment-approval-target-mismatch` | 다른 정산서의 승인 업무입니다 | - |
| `settlement-adjustment-dispute-in-progress` | 이의 중인 정산서는 이의 인정 조정이나 기각으로 처리합니다 | `createOpsSettlementAdjustment` |
| `settlement-adjustment-dispute-not-open` | 이의가 이미 닫혔거나 이의 중인 정산서가 아닙니다 | `createOpsSettlementAdjustment` |
| `settlement-adjustment-not-allowed` | 지금 상태의 정산서는 조정할 수 없습니다 | - |
| `settlement-adjustment-pending` | 적용 전 조정이 이미 있습니다 | - |
| `settlement-adjustment-void` | 반려·만료된 조정입니다 | - |
| `settlement-dispute-adjustment-required` | 이의 인정은 수기 조정을 적용할 때만 됩니다 | - |
| `settlement-dispute-already-resolved` | 이미 결과가 입력된 이의입니다 | - |
| `settlement-dispute-not-open` | 열린 이의가 없습니다 | - |
| `settlement-dispute-window-closed` | 이의 기간이 끝났습니다 | `createPartnerSettlementDispute` |
| `settlement-not-disputable` | 지금은 이의를 낼 수 없는 정산서입니다 | `createPartnerSettlementDispute` |
| `settlement-not-disputed` | 이의 중인 정산서가 아닙니다 | - |
| `settlement-not-reconfirmable` | 다시 확정할 수 없는 정산서입니다 | - |
| `settlement-sale-not-resumed` | 판매 재개를 확인할 수 없어 다시 확정할 수 없습니다 | - |
| `settlement-sale-still-suspended` | 판매 중지가 아직 풀리지 않았습니다 | - |
| `settlement-state-conflict` | 정산서 상태가 다른 처리와 겹쳤습니다 | - |
| `settlement-statement-conflict` | 같은 회차 정산서가 이미 있습니다 | - |
| `signup-already-completed` | 이미 가입을 마친 계정입니다 | `createIdentitySignupCompletion`, `createIdentitySignupCancellation` |
| `staff-assignment-exists` | 이미 이 회차에 배정된 계정입니다 | - |
| `staff-invitation-already-accepted` | 이미 수락했거나 끝난 배정입니다 | `createPartnerStaffInvitation` |
| `statement-recalculation-pending` | 회차 취소 다시 계산을 기다리는 정산서입니다 | - |
| `ticket-ended` | 이미 끝난 티켓입니다 | - |
| `ticket-entered` | 이미 입장한 티켓은 취소할 수 없습니다 | `getTicketCancellationQuote`, `createTicketCancellation` |
| `ticket-issue-not-approved` | 발권할 수 있는 주문 상태가 아닙니다 | `createOpsCaseTicketReissue` |
| `ticket-on-paper` | 매표소에서 종이 표로 받은 티켓입니다 | `createTicketDeviceKey`, `createTicketTransfer` |
| `totp-not-registered` | 인증 앱이 등록되어 있지 않습니다 | `createPartnerAuthRecoveryCodes`, `createOpsAuthRecoveryCodes` |
| `transfer-closed` | 양도 마감(공연 시작 2시간 전)이 지났습니다 | - |
| `transfer-expired` | 양도 요청 기한이 지났습니다 | - |
| `transfer-locked` | 지금은 양도할 수 없는 티켓입니다 | `createTicketTransfer`, `createTicketReturn` |
| `transfer-not-offered` | 진행 중인 양도 요청이 아닙니다 | - |
| `transfer-pending` | 양도 요청을 철회한 뒤 취소할 수 있습니다 | `createTicketCancellation` |
| `trigger-deferred` | 판정 보류 중인 지표입니다 | `createOpsDecision` |
| `user-code-unavailable` | 확인 코드를 새로 받아 주세요 | `createScannerDeviceAuthorization` |
| `version-conflict` | 다른 요청이 먼저 처리되었습니다 | - |
| `walkup-sale-in-progress` | 진행 중인 판매를 먼저 끝내 주세요 | `createScannerWalkupSale` |
| `walkup-sale-not-cancellable` | 취소할 수 없는 판매입니다 | `createOpsPaperTicketPostponementRefund`, `putScannerWalkupSaleCancellation` |
| `walkup-sale-state-conflict` | 지금 상태에서는 할 수 없습니다 | `putPartnerEventBoxOffice`, `deleteScannerWalkupSale`, `putScannerWalkupSalePayment` 외 3개 |
| `walkup-seat-unavailable` | 다른 창구에서 고른 좌석이거나 팔 수 없는 좌석입니다 | `createScannerWalkupSale`, `putScannerWalkupSalePayment` |
| `webhook-delivery-not-redeliverable` | 지금은 다시 보낼 수 없습니다 | - |
| `webhook-endpoint-disabled` | 꺼진 웹훅으로는 보낼 수 없습니다 | `createPartnerWebhookTestDelivery` |
| `webhook-test-too-soon` | 시험 웹훅은 1분에 한 번 보낼 수 있습니다 | `createPartnerWebhookTestDelivery` |
| `withdrawal-confirmation-required` | 탈퇴 전에 확인해 주세요 | `deleteIdentityAccount` |
| `withdrawal-not-held` | 이 계정에는 처리하지 않은 탈퇴 보류 사건이 없습니다 | - |
| `withdrawal-pending` | 탈퇴 처리 중에는 새 예매를 할 수 없습니다 | `createOrder` |

## 410

있었지만 끝났다.

| 이름 | 제목 | 쓰는 작업 |
| --- | --- | --- |
| `booth-code-expired` | 부스 코드가 만료되었거나 이미 사용되었습니다 | - |
| `enrollment-code-expired` | 등록 코드가 만료되었거나 이미 사용되었습니다 | - |
| `event-suspended` | 판매가 중지된 공연입니다 | `getEvent`, `getFanSaleEligibility` |
| `evidence-disposed` | 파기된 증거 묶음입니다 | `createOpsEvidenceBundleHoldEndRequest`, `createOpsEvidenceBundleHoldChange`, `createOpsEvidenceBundleHoldEndConfirmation` |
| `fraud-rule-trial-list-expired` | 걸린 목록의 보존 기간이 지났습니다 | `listOpsFraudRuleTrialClusters`, `createOpsFraudRuleTrialVerdict` |
| `home-banner-upload-expired` | 올리기 주소의 유효 시간이 지났습니다 | - |
| `investigation-source-expired` | 조사 원천 보존 기간이 끝났습니다 | `createOpsEventFraudClusterRun`, `getOpsFraudCaseStepTimes`, `getOpsFraudCaseJourneys` 외 3개 |
| `invitation-invalid` | 초대가 만료되었습니다 | `createPartnerAuthInvitationAcceptance`, `createOpsAuthInvitationAcceptance` |
| `invitation-step-invalid` | 처음부터 다시 진행해 주세요 | `createPartnerAuthInvitationPassword`, `createPartnerAuthInvitationTotpEnrollment`, `createPartnerAuthInvitationTotpConfirmation` 외 9개 |
| `open-passed` | 오픈 시각이 지났습니다 | `createEventSubscription` |
| `passkey-registration-invalid` | 처음부터 다시 등록해 주세요 | `createPartnerAuthPasskey`, `createOpsAuthPasskey`, `createPartnerAuthInvitationPasskey` 외 1개 |
| `queue-ticket-expired` | 입장 시간이 지났습니다 | `createQueueAdmission` |
| `queue-ticket-removed` | 이 대기표는 더 쓸 수 없습니다 | `createQueueEntry`, `createQueueAdmission`, `createQueueVerification` |
| `reauth-step-invalid` | 처음부터 다시 인증해 주세요 | `createPartnerAuthReauthentication`, `createOpsAuthReauthentication` |
| `retention-ended` | 보관 기간이 끝났습니다 | `createPartnerEventAttendeeExport`, `getPartnerMerchOrderDelivery`, `listPartnerEventAttendees` 외 4개 |
| `sale-ended` | 판매 시간이 끝났습니다 | `createQueueEntry`, `createQueueAdmission`, `createQueueVerification` 외 4개 |
| `sold-out` | 매진되었습니다 | `createQueueEntry`, `createQueueAdmission` |
| `totp-enrollment-invalid` | 인증 앱 다시 등록을 처음부터 해 주세요 | `createPartnerAuthTotpConfirmation`, `createOpsAuthTotpConfirmation` |
| `unlock-link-invalid` | 이 링크는 더 쓸 수 없습니다 | - |

## 412

그사이 다른 곳에서 먼저 고쳤다. 새 값을 읽고 다시 고친다.

| 이름 | 제목 | 쓰는 작업 |
| --- | --- | --- |
| `precondition-failed` | 다른 사람이 먼저 고쳤습니다 | `putPartnerEventEntryPolicy`, `putPartnerPayoutAccount`, `putPartnerEventDevicePlacement` 외 41개 |

## 413

보낸 것이 너무 크다.

| 이름 | 제목 | 쓰는 작업 |
| --- | --- | --- |
| `compliance-document-too-large` | 원본은 한 파일 20MB까지 올릴 수 있습니다 | - |
| `external-post-capture-too-large` | 화면 캡처는 10MB까지 올릴 수 있습니다 | - |
| `home-banner-image-too-large` | 배너 이미지는 10MB까지 올릴 수 있습니다 | - |
| `image-too-large` | 한 장에 10MB까지 올릴 수 있습니다 | `putPartnerDraftImage`, `createPartnerProductionImage`, `putPartnerProductImage` |
| `payload-too-large` | 송장 파일이 너무 큽니다 | - |
| `review-image-too-large` | 한 장에 10MB까지 올릴 수 있습니다 | - |
| `sale-eligibility-upload-too-large` | 명단 파일은 8MB까지 올릴 수 있습니다 | `createPartnerSaleEligibilityList` |
| `seatmap-import-too-large` | 좌석맵 파일은 10MB까지 올릴 수 있습니다 | `createPartnerProductionSeatmapImport`, `createPartnerSeatmapImport` |

## 415

받지 않는 형식이다.

| 이름 | 제목 | 쓰는 작업 |
| --- | --- | --- |
| `compliance-document-type-invalid` | PDF만 올릴 수 있습니다(확장자 .pdf와 첫 바이트 %PDF-) | - |
| `external-post-capture-type-invalid` | PNG, JPEG, PDF 캡처만 올릴 수 있습니다 | - |
| `home-banner-image-type-unsupported` | JPEG·PNG·WebP 이미지만 올릴 수 있습니다 | - |
| `image-type-unsupported` | JPEG, PNG, WebP 이미지만 올릴 수 있습니다 | `putPartnerDraftImage`, `createPartnerProductionImage`, `putPartnerProductImage` |

## 422

모양은 맞지만 업무 규칙에 맞지 않는다.

| 이름 | 제목 | 쓰는 작업 |
| --- | --- | --- |
| `action-target-invalid` | 조치 대상 계정·표가 올바르지 않습니다 | - |
| `analysis-settings-not-ready` | 여는 조건을 채우지 못했습니다 | `updateOpsAnalysisSettings` |
| `appeal-content-invalid` | 소명 내용을 확인해 주세요 | - |
| `appeal-decision-invalid` | 소명 판단이 올바르지 않습니다 | - |
| `appeal-due-after-entry` | 소명 기한은 입장 시작 전이어야 합니다 | - |
| `appeal-due-too-short` | 소명 기한은 지금부터 24시간 이상이어야 합니다 | - |
| `appeal-target-invalid` | 소명 대상 계정이 올바르지 않습니다 | - |
| `approval-evidence-required` | 증빙 확인 사실이 필요합니다 | - |
| `approval-kind-not-allowed` | 이 경로로 만들 수 없는 승인 종류입니다 | - |
| `approval-kind-not-supported` | 이 경로로 만들 수 없는 승인 종류입니다 | - |
| `approval-reason-required` | 승인 사유를 적어 주세요 | `createOpsApprovalRequestApproval`, `createOpsApprovalRequestRejection` |
| `approval-refund-amount-mismatch` | 승인 금액과 환급 금액이 다릅니다 | `createOpsApprovalRequest` |
| `approval-scope-invalid` | 요청 범위 밖의 대상입니다 | `createOpsApprovalRequestApproval` |
| `assignment-required` | 승인할 배정을 하나 골라 주세요 | `createDeviceApproval` |
| `booth-consent-required` | 부스 대조 목적 동의가 필요합니다 | - |
| `bot-review-evidence-required` | 봇으로 판정하려면 행동 요약 밖의 근거가 하나 이상 필요합니다 | - |
| `business-info-incomplete` | 사업자등록번호·상호·대표자가 모두 있어야 확인할 수 있습니다 | `createOpsPromoterBusinessVerification` |
| `case-assignee-invalid` | 맡길 수 없는 계정입니다 | `updateOpsCase` |
| `case-result-note-required` | 결과 메모를 적어 주세요 | `updateOpsCase`, `createOpsCaseVerificationAppealDecision` |
| `case-status-transition-invalid` | 지금 상태에서 바꿀 수 없는 상태입니다 | `updateOpsCase` |
| `command-out-of-range` | 안전 허용 범위 밖의 명령입니다 | `createOpsCommand`, `createOpsCommandDryRun` |
| `compensation-transfer-failed` | 배상금 송금이 실패했습니다. 고객센터가 이어 봅니다 | `createCompensationAccount`, `createOpsPaperTicketCompensationAccount` |
| `compliance-notice-invalid` | 법정 통보 내용이 올바르지 않습니다 | - |
| `consent-required` | 동의가 필요합니다 | `createOrder`, `createStaffInvitationAcceptance`, `createShopOrder` 외 1개 |
| `consent-version-outdated` | 동의 문안이 바뀌었습니다. 다시 확인해 주세요 | `createOrder`, `createStaffInvitationAcceptance`, `createShopOrder` 외 1개 |
| `contact-required` | 연락처를 등록해 주세요 | `createOrder`, `createShopOrder`, `createShopOrderReturn` |
| `contact-verification-required` | 새 번호로 휴대폰 본인확인을 해 주세요 | `updateIdentityProfile` |
| `contract-change-empty` | 바꿀 칸이 없거나 지금 값과 같습니다 | - |
| `contract-terms-invalid` | 계약 조건 값이 올바르지 않습니다 | - |
| `current-password-invalid` | 지금 비밀번호가 맞지 않습니다 | `createPartnerAuthPasswordChange`, `createPartnerAuthReauthentication`, `createOpsAuthPasswordChange` 외 1개 |
| `data-request-checklist-failed` | 법적 요건 점검표를 통과하지 못했습니다 | - |
| `data-request-required` | 접수된 기관 요청이 필요합니다 | `createOpsEvidenceBundleExport` |
| `data-request-scope-invalid` | 추출 범위가 요청서 밖입니다 | `createOpsComplianceDataRequestApproval` |
| `data-request-submission-mismatch` | 제출 파일의 SHA-256이 승인 때 만든 파일과 다릅니다 | - |
| `decision-input-invalid` | 결정 기록 입력이 업무 규칙에 맞지 않습니다 | `createOpsDecision`, `updateOpsDecision` |
| `designation-target-not-commander` | commander 계정에만 줄 수 있는 지정입니다 | `createOpsAdminAccountDesignation` |
| `designation-target-not-eligible` | 이 계정에는 줄 수 없는 지정입니다 | `createOpsAdminAccountDesignation` |
| `entry-closed-too-early` | 역할 유효 끝보다 이른 마감 시각입니다 | - |
| `event-schedule-invalid` | 회차 일정이 맞지 않습니다 | `createPartnerProduction`, `createPartnerProductionEvent`, `updatePartnerEvent` |
| `export-rows-exceeded` | 한 번에 내려받을 수 있는 행 수를 넘었습니다 | `createPartnerEventAttendeeExport`, `createPartnerMerchDeliveryExport` |
| `external-post-capture-pixel-too-large` | 화면 캡처의 화소가 너무 많습니다 | - |
| `external-post-source-invalid` | 신고 출처가 올바르지 않습니다 | - |
| `extra-open-not-on-sale` | 판매 승인되어 이미 오픈한 회차만 추가 오픈을 정할 수 있습니다 | `createPartnerEventExtraOpen` |
| `extra-open-time-invalid` | 추가 오픈으로 정할 수 없는 시각입니다 | `createPartnerEventExtraOpen` |
| `field-not-on-order` | 주문에는 이메일이 없습니다. 계정의 이메일은 주문 없이 열어 주세요 | - |
| `first-partner-account-must-be-admin` | 파트너사의 첫 계정은 관리자여야 합니다 | `createOpsAdminAccount` |
| `fraud-action-requires-case-request` | FRAUD_ACTION은 사건 조치 요청 경로로만 만듭니다 | - |
| `fraud-rule-trial-invalid` | 바꿀 값이 범위를 벗어났거나 지금 값과 같습니다 | `createOpsEventFraudRuleTrial` |
| `graph-node-not-ip` | 그 사건 그래프의 IP 점이 아닙니다 | `createOpsFraudCaseIpReveal` |
| `guarantee-basis-unavailable` | 보증 한도를 계산할 정산서가 없습니다 | `createOpsReceivableGuaranteeCollection` |
| `hold-reason-invalid` | 지금 보존 이유에서는 보존 끝을 요청할 수 없습니다 | - |
| `home-banner-image-spec-invalid` | 가로 1,240×400px 이상 이미지만 배너로 쓸 수 있습니다 | - |
| `home-banner-image-unknown` | 먼저 올린 배너 이미지만 쓸 수 있습니다 | - |
| `home-layout-invalid-content` | 홈 구성이 규칙에 맞지 않습니다 | - |
| `home-layout-invalid-period` | 노출 끝은 시작 뒤여야 합니다 | - |
| `home-layout-production-not-approved` | 판매 승인된 공연만 넣을 수 있습니다 | - |
| `idempotency-key-reused` | 같은 멱등 키를 다른 요청에 썼습니다 | `createEventHold`, `createPartnerEventCancellation`, `createPartnerProductionSaleReview` 외 37개 |
| `image-spec-invalid` | 이미지 기준에 맞지 않습니다 | `putPartnerDraftImage`, `createPartnerProductionDraftImage`, `createPartnerProductionImage` 외 1개 |
| `incident-duty-invalid` | 이 사고의 의무가 아닙니다 | `createOpsComplianceIncidentFiling` |
| `inquiry-body-invalid` | 문의 내용은 10자 이상 2,000자까지 쓸 수 있습니다 | - |
| `inquiry-title-invalid` | 제목은 5자 이상 50자까지 쓸 수 있습니다 | - |
| `invalid-admission-device` | 입장 기기 정보가 올바르지 않습니다 | `createAdmissionDevice` |
| `invalid-auto-condition` | 희망 조건을 다시 확인해 주세요 | `createEventHold` |
| `invalid-booth-token` | 부스 대조 토큰이 올바르지 않습니다 | - |
| `invalid-command` | 명령 값이 올바르지 않습니다 | `createOpsCommand`, `createOpsCommandDryRun`, `createOpsCommandRejection` 외 2개 |
| `invalid-device-key` | 기기 공개키가 P-256 곡선 위의 점이 아닙니다 | `createAdmissionDevice`, `createTicketDeviceKey` |
| `invalid-notify-event` | 알림 사건이 올바르지 않습니다 | - |
| `invalid-reason` | 다시 보내는 사유가 올바르지 않습니다 | `createOpsNotificationResend` |
| `invalid-receivable-action` | 미수금 전이 요청이 올바르지 않습니다 | `createOpsReceivableBilling` |
| `invalid-receivable-amount` | 회수 금액이 올바르지 않습니다 | `createOpsReceivableCollection` |
| `invalid-seat` | 고를 수 없는 좌석이 있습니다 | `createEventHold`, `updateHoldSeats` |
| `invitation-limit-exceeded` | 이 회차에 발행할 수 있는 초대권 수를 넘었습니다 | `createPartnerEventInvitations` |
| `member-already-present` | 이미 사건에 있는 계정입니다 | - |
| `member-not-found` | 사건에 없는 계정입니다 | - |
| `merch-options-invalid` | 고를 수 없는 옵션입니다 | `createTicketAddon`, `createShopOrder` |
| `merch-order-mixed` | 판매자나 수령 방식이 다른 상품은 한 주문에 담을 수 없습니다 | `createShopOrder` |
| `merch-product-unavailable` | 지금 이 방법으로 살 수 없는 상품입니다 | `createTicketAddon`, `createShopOrder` |
| `merch-quantity-limit-exceeded` | 한 계정이 살 수 있는 수량을 넘었습니다 | `createTicketAddon`, `createShopOrder` |
| `merch-shipment-import-invalid` | 송장 파일을 읽지 못했습니다 | - |
| `minor-contract-birth-unavailable` | 본인확인 결과에서 생년월일을 확인할 수 없습니다 | `createIdentityMinorContractCheck` |
| `minor-contract-mixed-orders` | 미성년자 주문과 아닌 주문이 섞여 있습니다 | `createIdentityMinorContractCheck` |
| `moderation-invalid` | 조치 내용이 올바르지 않습니다 | - |
| `notice-invalid` | 통보 내용이 올바르지 않습니다 | - |
| `notification-template-checklist-invalid` | 검토 항목 형식이 올바르지 않습니다 | - |
| `notification-template-code-missing` | 코드에 있는 판이 아니거나 해시를 만들 수 없습니다 | - |
| `notification-template-reason-required` | 사유를 적어 주세요 | - |
| `objection-decision-invalid` | 이의 판단이 올바르지 않습니다 | - |
| `open-delay-breaks-presale` | 선예매 기간이 사라지는 시각으로는 미룰 수 없습니다 | `createOpsEventOpenDelay` |
| `open-delay-not-on-sale` | 판매 승인되어 팬에게 열린 회차만 오픈을 미룰 수 있습니다 | `createOpsEventOpenDelay` |
| `open-delay-time-invalid` | 미룰 수 없는 오픈 시각입니다 | `createOpsEventOpenDelay` |
| `order-ref-invalid` | 관련 주문을 확인할 수 없습니다 | - |
| `paper-receipt-mismatch` | 영수증의 금액이나 결제 시각이 판매 기록과 다릅니다 | `createOpsPaperTicketPostponementRefund`, `createOpsPaperTicketCompensationClaim` |
| `passkey-assertion-invalid` | 패스키를 확인하지 못했습니다 | `createPartnerAuthReauthentication`, `createOpsAuthReauthentication` |
| `passkey-attestation-invalid` | 패스키를 등록하지 못했습니다 | `createPartnerAuthPasskey`, `createOpsAuthPasskey`, `createPartnerAuthInvitationPasskey` 외 1개 |
| `password-rejected` | 쓸 수 없는 비밀번호입니다 | `createPartnerAuthPasswordChange`, `createOpsAuthPasswordChange`, `createPartnerAuthInvitationPassword` 외 1개 |
| `payment-declined` | 결제가 거절되었습니다 | - |
| `payment-ops-precheck-failed` | 결제 도구 사전 확인을 통과하지 못했습니다 | `createOpsPaymentRefundResend`, `createOpsPaymentLedgerCorrection` |
| `payout-account-holder-mismatch` | 예금주가 판매자 상호나 대표자와 다릅니다 | `createPartnerProductionSaleReview`, `putPartnerPayoutAccount` |
| `payout-account-required` | 정산 계좌를 입력해 주세요 | `createPartnerProductionSaleReview` |
| `payout-balance-required` | 포트원 지급대행 계좌 잔액이 필요합니다 | `createOpsPayoutBatch` |
| `payout-request-rejected` | 지급 서비스가 요청을 받지 않았습니다 | - |
| `payout-store-required` | 토스페이먼츠는 결제 상점이 필요합니다 | `createOpsPayoutBatch` |
| `pg-assignment-invalid` | 결제사 지정 입력이 올바르지 않습니다 | - |
| `pg-fallback-same-provider` | 대체 결제사가 기본 결제사와 같은 하위 결제사를 거칩니다 | `createOpsCommand`, `createOpsCommandDryRun` |
| `phone-verification-required` | 휴대폰 본인확인이 필요합니다 | - |
| `pickup-slot-unavailable` | 고를 수 없는 수령 시간대입니다 | `createShopOrder` |
| `post-review-invalid` | 사후 검토 보고서 값이 올바르지 않습니다 | `createOpsCommandPostReview`, `createOpsCommandPostReviewConfirmation` |
| `postponement-date-invalid` | 바뀐 공연 시작 시각이 올바르지 않습니다 | `createPartnerEventCancellation` |
| `priority-grant-request-rejected` | 우선 구매 권리 요청이 거절되었습니다 | - |
| `product-attributes-invalid` | 상품 속성이 상품 유형에 맞지 않습니다 | `createPartnerProduct`, `updatePartnerProduct` |
| `product-fulfillment-invalid` | 수령 방식이 맞지 않습니다 | - |
| `product-limited-qty-invalid` | 한정 수량이 맞지 않습니다 | `updatePartnerProduct` |
| `product-pickup-slot-invalid` | 수령 시간대가 맞지 않습니다 | `createPartnerProduct`, `updatePartnerProduct` |
| `product-pickup-slots-required` | 현장 수령을 받으려면 수령 시간대가 하나 이상 필요합니다 | `createPartnerProduct`, `updatePartnerProduct` |
| `product-return-address-required` | 택배 상품은 반품 받을 주소가 필요합니다 | - |
| `product-return-shipping-fee-required` | 택배 상품은 반품 배송비가 필요합니다 | - |
| `product-shipping-fee-required` | 택배 상품은 배송비가 필요합니다 | - |
| `product-ticket-link-invalid` | 티켓 연동 여부와 연결 회차가 맞지 않습니다 | - |
| `product-type-invalid` | 쓸 수 없는 상품 유형입니다 | `createPartnerProduct`, `updatePartnerProduct` |
| `production-youth-harmful` | 청소년 유해 공연은 등록할 수 없습니다 | `createPartnerProduction` |
| `promoter-mismatch` | 계정의 파트너사와 다릅니다 | `createOpsAdminAccount` |
| `purchase-limit-exceeded` | 1인 구매 한도를 넘었습니다 | `createEventHold`, `updateHoldSeats`, `createScannerWalkupSale` |
| `push-key-invalid` | 웹 푸시 키가 맞지 않습니다 | `createPushSubscription` |
| `push-service-not-allowed` | 받지 않는 웹 푸시 서비스입니다 | `createPushSubscription` |
| `queue-order-invalid` | 로비 셔플과 오픈 직후 묶음을 둘 다 끌 수는 없습니다 | `createPartnerProduction`, `createPartnerProductionEvent`, `updatePartnerEvent` |
| `reason-required` | 열람 사유를 적어 주세요 | - |
| `reason-too-long` | 열람 사유는 500자까지 적을 수 있습니다 | - |
| `reason-too-short` | 열람 사유는 5자 이상 적어 주세요 | - |
| `reauth-code-invalid` | 인증 앱 코드가 맞지 않습니다 | `createPartnerAuthTotpConfirmation`, `createPartnerAuthReauthentication`, `createOpsAuthTotpConfirmation` 외 3개 |
| `receivable-pg-required` | 결제사 없는 미수금은 배상금 미리 지급뿐입니다 | - |
| `recommended-reason-required` | 실패한 권고 항목의 사유를 적어 주세요 | `createOpsGoNoGoJudgement` |
| `refund-account-required` | 환불받을 계좌를 입력해 주세요 | `createTicketCancellation`, `createCancellationAccount`, `createShopOrderCancellation` 외 1개 |
| `refund-rejected` | 결제사가 환급을 거절했습니다. 고객센터가 이어 봅니다 | `createCancellationAccount`, `createShopCancellationAccount` |
| `report-invalid` | 신고 내용이 올바르지 않습니다 | - |
| `request-rejected` | 처리를 맡은 서비스가 요청을 받지 않았습니다 | - |
| `reserved-seat-schedule-invalid` | 자동으로 풀 시각이 올바르지 않습니다 | `createPartnerEventReservedSeats`, `putPartnerEventReservedSeatSchedule` |
| `restriction-too-long` | 이용 제한은 1년을 넘길 수 없습니다 | `createOpsFraudCaseActionRequest` |
| `return-pickup-required` | 상품을 가지러 갈 주소를 입력해 주세요 | `createShopOrderReturn` |
| `review-image-invalid` | 사진을 붙일 수 없습니다 | - |
| `review-image-rejected` | 후기 사진을 받을 수 없습니다 | - |
| `review-invalid` | 후기 내용이 올바르지 않습니다 | - |
| `role-group-mismatch` | 파트너 역할과 관제 역할 사이는 바꿀 수 없습니다 | `putOpsAdminAccountRole` |
| `sale-eligibility-upload-rejected` | 명단 파일을 읽지 않았습니다 | `createPartnerSaleEligibilityList` |
| `sale-policy-invalid` | 판매 정책 규칙에 고칠 곳이 있습니다 | `createPartnerProductionEvent`, `putPartnerSalePolicy`, `updatePartnerEvent` |
| `sale-review-artists-missing` | 새 이름 아티스트마다 연결할 아티스트를 골라 주세요 | `createOpsSaleReviewApproval` |
| `sale-review-gate-zone-missing` | 입장 게이트가 정해지지 않은 좌석이 있습니다 | - |
| `sale-review-images-missing` | 판매 승인을 요청하려면 포스터와 상세 이미지가 필요합니다 | `createPartnerProductionSaleReview` |
| `sale-review-list-missing` | 판매 정책이 쓰는 명단이 없습니다 | - |
| `sale-review-open-passed` | 오픈 시각이 지난 회차가 있습니다 | `createPartnerProductionSaleReview`, `createOpsSaleReviewApproval` |
| `sale-review-pg-unavailable` | 기본 결제사 채널이 꺼져 있어 승인할 수 없습니다 | `createOpsSaleReviewApproval` |
| `sale-review-place-missing` | 새 공연장 요청은 연결할 공연장을 골라 주세요 | `createOpsSaleReviewApproval` |
| `sale-review-producer-missing` | 판매 승인을 요청하려면 기획사·제작사가 필요합니다 | `createPartnerProductionSaleReview` |
| `sale-review-request-invalid` | 판매 승인 요청을 받을 수 없습니다 | `createPartnerProductionSaleReview` |
| `sale-review-scales-missing` | 모든 회차의 공연 규모를 정해 주세요 | - |
| `sale-review-seatmap-missing` | 판매할 좌석이 있는 좌석맵이 필요합니다 | `createPartnerProductionSaleReview`, `createOpsSaleReviewApproval` |
| `scale-change-not-approved` | 판매 승인된 공연만 규모를 올릴 수 있습니다 | - |
| `scale-change-not-up` | 지금보다 큰 규모로만 올릴 수 있습니다 | - |
| `scanner-placement-reentry-not-allowed` | 재입장을 허용하지 않는 회차에는 퇴장 모드를 배치할 수 없습니다 | - |
| `seatmap-import-rejected` | 좌석맵 파일을 읽지 않았습니다 | `createPartnerProductionSeatmapImport`, `createPartnerSeatmapImport` |
| `seatmap-invalid` | 좌석맵에 고칠 곳이 있습니다 | `createPartnerProduction`, `putPartnerProductionSeatmap` |
| `self-transfer` | 자신에게는 양도할 수 없습니다 | - |
| `seller-change-category-invalid` | 반려에는 사유 범주를 하나 고르고, 승인에는 고르지 않습니다 | `createOpsPromoterSellerProfileChangeDecision` |
| `seller-change-invalid` | 판매자 정보 변경 요청을 확인해 주세요 | `createPartnerProductionSaleReview`, `createOpsPromoterSellerProfileChangeDecision` |
| `seller-change-reason-required` | 판매자 정보 변경을 승인하거나 반려한 사유를 적어 주세요 | `createOpsPromoterSellerProfileChangeDecision` |
| `seq-not-in-checkpoint` | 그 체크포인트가 덮지 않는 기록입니다 | `createOpsAuditVerificationBundle` |
| `settlement-adjustment-dispute-mismatch` | 조정 내용이 이의와 맞지 않습니다 | `createOpsSettlementAdjustment` |
| `settlement-adjustment-note-required` | 이 사유 코드는 근거 메모가 필요합니다 | `createOpsSettlementAdjustment` |
| `settlement-commission-rate-invalid` | 수수료율이 맞지 않습니다 | - |
| `settlement-dispute-detail-required` | 기타 사유는 설명이 필요합니다 | `createPartnerSettlementDispute` |
| `settlement-period-invalid` | 정산 기간이 맞지 않습니다 | - |
| `settlement-request-rejected` | 정산 서비스가 요청을 받지 않았습니다 | - |
| `staff-invitation-duplicate` | 같은 이메일을 두 번 초대할 수 없습니다 | `createPartnerEventStaffInvitation` |
| `subscription-limit` | 알림 신청 수를 넘었습니다 | `createEventSubscription` |
| `too-many-audit-records` | 한 번에 내보낼 수 있는 수를 넘었습니다 | `createOpsAuditRecordExport` |
| `unknown-promoter` | 등록되지 않은 파트너사입니다 | `createOpsAdminAccount` |
| `unknown-widget-key` | 모르는 위젯 키입니다 | `getOpsEventLive` |
| `unlock-code-invalid` | 코드가 맞지 않습니다 | - |
| `wish-limit` | 찜 수를 넘었습니다 | `putProductionWish` |

## 423

잠겨 있다.

| 이름 | 제목 | 쓰는 작업 |
| --- | --- | --- |
| `admin-account-locked` | 계정이 잠겼습니다 | `createPartnerAuthSession`, `createPartnerAuthPasswordChange`, `createPartnerAuthReauthentication` 외 3개 |
| `sale-paused` | 판매가 잠시 멈췄습니다 | `createEventHold`, `updateHoldSeats` |

## 428

먼저 읽은 판(If-Match)을 함께 보내야 한다.

| 이름 | 제목 | 쓰는 작업 |
| --- | --- | --- |
| `human-check-required` | 사람 확인을 마친 뒤 다시 시도해 주세요 | `createPartnerAuthSession`, `createOpsAuthSession` |
| `precondition-required` | 고칠 판(If-Match)을 보내 주세요 | `putPartnerEventEntryPolicy`, `putPartnerPayoutAccount`, `putPartnerEventDevicePlacement` 외 34개 |

## 429

너무 잦거나 서버가 바쁘다. Retry-After 뒤에 다시 보낸다.

| 이름 | 제목 | 쓰는 작업 |
| --- | --- | --- |
| `admin-login-busy` | 잠시 뒤 다시 시도해 주세요 | `createPartnerAuthSession`, `createPartnerAuthUnlock`, `createPartnerAuthPasswordChange` 외 19개 |
| `analysis-limit-reached` | 분석 도우미에 물을 수 있는 횟수를 다 썼습니다 | `createOpsAnalysisQuestion` |
| `booker-check-limited` | 예매자 확인을 여러 번 틀렸습니다. 잠시 뒤 다시 해 주세요 | `createScannerPaperExchange`, `createScannerPaperExchangeLookup`, `createScannerPaperExchangeReissue` |
| `booth-rate-limited` | 부스 코드 시도가 너무 많습니다. 잠시 뒤 다시 시도해 주세요 | - |
| `enrollment-rate-limited` | 등록 시도가 너무 많습니다. 잠시 뒤 다시 시도해 주세요 | - |
| `export-rate-limited` | 증거 내보내기 하루 한도를 넘었습니다 | `createOpsEvidenceBundleExport` |
| `fan-lookup-limited` | 팬 찾기 요청이 너무 많습니다. 잠시 뒤 다시 시도해 주세요 | `createOpsFanSearch` |
| `fan-unmask-limited` | 가린 값 열람이 하루 한도를 넘었습니다 | - |
| `fraud-rule-trial-rate-limited` | 오늘 돌릴 수 있는 횟수를 다 썼습니다 | `createOpsEventFraudRuleTrial` |
| `inquiry-daily-limit` | 오늘은 더 문의할 수 없습니다 | - |
| `ip-reveal-rate-limited` | IP 원문 열람 하루 한도를 넘었습니다 | - |
| `nickname-check-limited` | 닉네임 확인을 너무 많이 했습니다. 잠시 뒤 다시 시도해 주세요 | `createIdentityNicknameCheck` |
| `notification-resend-rate-limited` | 다시 보내기 한도를 넘었습니다 | `createOpsNotificationResend` |
| `queue-request-limited` | 요청이 많아 잠시 뒤 다시 시도해 주세요 | `createQueueLobbyParticipant`, `createQueuePreVerification` |
| `report-limited` | 오늘은 더 신고할 수 없습니다 | - |
| `review-image-limited` | 후기 사진을 너무 많이 올렸습니다 | - |
| `sale-eligibility-upload-limited` | 명단을 너무 자주 올렸습니다. 잠시 뒤 다시 올려 주세요 | `createPartnerSaleEligibilityList` |
| `scanner-login-rate-limited` | 승인 요청이 너무 잦습니다 | - |
| `scanner-package-rate-limited` | 회차 목록을 너무 자주 받았습니다 | - |
| `server-busy` | 요청이 많아 잠시 처리하지 못했습니다 | `createQueueEntry`, `createEventHold`, `getHold` 외 14개 |
| `too-many-requests` | 24시간 안에 이미 다시 받았습니다 | - |
| `transfer-lookup-limited` | 받는 사람 확인 횟수를 넘었습니다 | `createTransferRecipientLookup` |
| `unlock-link-resend-limit` | 해제 링크는 1시간에 3번까지 다시 받을 수 있습니다 | `createPartnerAuthUnlockLink`, `createOpsAuthUnlockLink` |
| `verification-submit-limited` | 확인을 너무 많이 시도했습니다. 잠시 뒤 다시 시도해 주세요 | `createQueueVerification` |

## 502

뒤쪽 서비스가 틀린 답을 줬다.

| 이름 | 제목 | 쓰는 작업 |
| --- | --- | --- |
| `alert-issue-relay-unavailable` | 경보 티켓을 만들지 못했습니다 | - |
| `approval-execution-failed` | 승인 업무 실행에 실패했습니다 | `createOpsCaseCancellationDecision`, `createOpsApprovalRequestApproval` |
| `command-dispatch-failed` | 명령을 대상에 보내지 못했습니다. 다시 시도해 주세요 | `createOpsCommandApproval`, `createOpsCommandReversion`, `createOpsCommandExtension` |
| `payment-failed` | 결제를 마치지 못했습니다 | - |
| `payout-agency-update-failed` | 결제사에 정산 계좌를 반영하지 못했습니다 | `createPartnerProductionSaleReview`, `putPartnerPayoutAccount` |
| `portone-transfer-conflict` | 포트원 수기 정산건이 정산서와 맞지 않습니다 | - |
| `toss-seller-registration-failed` | 결제사 셀러 등록에 실패했습니다 | - |

## 503

잠시 쓸 수 없다. Retry-After 뒤에 다시 보낸다.

| 이름 | 제목 | 쓰는 작업 |
| --- | --- | --- |
| `admin-account-unavailable` | 관리 계정 서비스에 닿지 못했습니다 | `createOpsCommandPostReviewConfirmation` |
| `admin-login-unavailable` | 잠시 뒤 다시 시도해 주세요 | `getPartnerAuthSessions`, `createPartnerAuthSession`, `getMyPartnerAuthSession` 외 36개 |
| `analysis-assistant-closed` | 분석 도우미를 아직 켜지 않았습니다 | `createOpsAnalysisQuestion` |
| `anchor-unavailable` | 외부 앵커를 지금 쓸 수 없습니다 | - |
| `approval-execution-unavailable` | ticket-svc에 연결하지 못했습니다 | - |
| `approval-link-unavailable` | 승인 업무 연결을 사용할 수 없습니다 | `createOpsCaseAbuseFlagHandover` |
| `audit-export-unavailable` | 접속기록을 남기지 못해 내보내지 않았습니다 | `createOpsAuditRecordExport` |
| `authz-unavailable` | 권한을 확인하지 못했습니다 | `createPartnerEventCancellation`, `createPartnerProductionSaleReview`, `getPartnerEventSalesPace` 외 6개 |
| `batching` | 순서를 정하는 중입니다. 잠시 뒤 다시 시도해 주세요 | - |
| `booking-number-exhausted` | 오늘 예매번호가 모두 소진되어 주문을 받을 수 없습니다 | - |
| `bot-review-label-unavailable` | 봇 라벨을 반영하지 못했습니다 | `createOpsBotReviewSampleJudgement` |
| `bot-review-source-unavailable` | 표본 후보 원장에 닿지 못했습니다 | `getOpsEventBotReview` |
| `case-link-unavailable` | CS 처리함 건을 만들 수 없습니다 | `receiveSesSnsWebhook`, `receiveSolapiWebhook` |
| `compensation-transfer-unavailable` | 지금은 배상금을 보낼 수 없습니다 | `createCompensationAccount`, `createOpsPaperTicketCompensationAccount` |
| `compliance-audit-unavailable` | 통보 감사 기록을 남기지 못했습니다 | - |
| `compliance-core-unavailable` | core-svc 통보 경로에 닿지 못했습니다 | - |
| `compliance-document-storage-unavailable` | 법정 원본 저장소를 쓸 수 없습니다 | - |
| `contact-unavailable` | 연락처를 확인하지 못했습니다 | `createOrder`, `createShopOrder` |
| `contract-apply-failed` | 계약 조건을 적용하지 못했습니다 | - |
| `cs-case-waiting` | 같은 대상의 다른 건을 해결한 뒤 엽니다 | - |
| `dependency-unavailable` | 의존 서비스를 잠시 쓸 수 없습니다 | `createQueueLobbyParticipant`, `deleteMyQueueLobbyParticipant`, `createQueuePreVerification` 외 72개 |
| `event-commission-rate-unavailable` | 회차 수수료율을 확인할 수 없습니다 | - |
| `event-refund-unavailable` | 일괄 환불 실행기를 쓸 수 없습니다 | `createPartnerEventCancellation`, `createOpsEventCancellation`, `createOpsEventCancellationJudgement` 외 2개 |
| `event-settlement-source-unavailable` | 회차 정산 원천을 읽을 수 없습니다 | - |
| `export-format-unavailable` | 이 파일 형식은 아직 만들 수 없습니다 | - |
| `extra-open-not-reached` | 추가 오픈이 대기열에 아직 닿지 못했습니다 | `createPartnerEventExtraOpen`, `createPartnerEventExtraOpenCancellation`, `createOpsEventExtraOpenCancellation` |
| `fan-access-log-unavailable` | 접속기록을 남기지 못해 원문을 주지 않습니다 | `createOpsFanSearch`, `createOpsFanUnmasking` |
| `fan-lookup-unavailable` | 팬 조회 원천을 잠시 쓸 수 없습니다 | `createOpsFanSearch`, `createOpsFanLookup`, `getOpsFan` 외 7개 |
| `gate-status-unavailable` | 입장 현황을 읽지 못했습니다 | `getOpsEventGateStatus` |
| `guarantee-contract-unavailable` | 보증 계약을 확인할 수 없습니다 | - |
| `human-check-unavailable` | 잠시 뒤 다시 시도해 주세요 | `createPartnerAuthSession`, `createOpsAuthSession` |
| `image-processing-unavailable` | 이미지를 잠시 확인할 수 없습니다 | `putPartnerDraftImage`, `createPartnerProductionDraftImage`, `createPartnerProductionImage` 외 1개 |
| `inquiry-number-exhausted` | 이번 달 접수 번호를 모두 썼습니다 | - |
| `investigation-access-log-unavailable` | 접속기록을 남기지 못해 조사 자료를 주지 않습니다 | - |
| `investigation-link-unavailable` | 조사 사건 연결을 쓸 수 없습니다 | `createAppeal` |
| `link-unavailable` | 지금은 처리할 수 없습니다. 잠시 뒤 다시 시도해 주세요 | - |
| `member-code-lookup-unavailable` | 회원 코드를 잠시 확인할 수 없습니다 | `createPartnerSaleEligibilityList` |
| `merch-order-number-exhausted` | 오늘 굿즈 주문을 더 받을 수 없습니다 | - |
| `merge-check-unavailable` | 잠시 뒤 다시 시도해 주세요 | `getIdentityMergeProposal` |
| `new-payment-paused` | 새 결제를 잠시 멈췄습니다 | `createOrderPayment`, `createShopOrderPayment` |
| `notification-deliveries-unavailable` | 알림 배송 목록을 읽을 수 없습니다 | `listOpsNotificationDeliveries` |
| `notify-sender-unavailable` | 알림 발송기를 쓸 수 없습니다 | `createOpsNotificationResend`, `createOpsNotificationCsCaseRetry`, `createOpsNotificationTemplateSubmission` 외 1개 |
| `onsale-window-unavailable` | 온세일 윈도우를 지금 확인할 수 없습니다 | `createOpsCommand`, `createOpsCommandDryRun` |
| `onsite-payment-unavailable` | 현장 단말기 결제를 잠시 쓸 수 없습니다 | `putPartnerEventBoxOffice`, `getScannerBoxOffice`, `putScannerBoxOffice` 외 7개 |
| `open-delay-not-reached` | 새 오픈 시각이 대기열에 아직 닿지 못했습니다 | `createOpsEventOpenDelay` |
| `order-lookup-unavailable` | 관련 주문을 확인할 수 없습니다 | - |
| `order-trail-unavailable` | 주문 이력을 지금 읽지 못했습니다 | `getOpsOrderTrail` |
| `payout-dependency-unavailable` | 지급 서비스에 연결하지 못했습니다 | `createPartnerProductionSaleReview`, `createPartnerProduct`, `updatePartnerProduct` 외 4개 |
| `payout-gateway-unavailable` | 지급대행을 아직 시작할 수 없습니다 | `createPartnerProductionSaleReview`, `putPartnerPayoutAccount` |
| `payout-holder-lookup-unavailable` | 예금주를 확인할 수 없습니다 | `createPartnerProductionSaleReview`, `putPartnerPayoutAccount` |
| `pg-assignment-unavailable` | 결제사 지정을 쓸 수 없습니다 | - |
| `pg-balance-unavailable` | 결제사 잔액을 확인할 수 없습니다 | - |
| `pg-check-unavailable` | 결제사 지정을 지금 확인할 수 없습니다 | `createOpsCommand`, `createOpsCommandDryRun` |
| `pg-unavailable` | 결제를 잠시 시작할 수 없습니다 | `createOrderPayment`, `createShopOrder`, `createShopOrderPayment` |
| `product-settlement-source-unavailable` | 상품 정산 원천을 읽을 수 없습니다 | - |
| `promoter-directory-unavailable` | 파트너사 정보를 확인할 수 없습니다 | - |
| `provider-down` | 지금은 본인확인을 할 수 없습니다 | `createStaffInvitationAcceptance`, `createIdentityVerification` |
| `purchase-unavailable` | purchase-svc에 연결하지 못했습니다 | `createOpsCaseTicketReissue` |
| `queue-recovering` | 대기열을 다시 맞추는 중입니다. 잠시 뒤 다시 시도해 주세요 | `createQueueEntry` |
| `readiness-source-unavailable` | 점검 원천을 읽지 못했습니다 | `getOpsEventReadiness`, `createOpsGoNoGoJudgement` |
| `reauth-unavailable` | 재인증 검증기를 쓸 수 없습니다 | `createTicketDeviceKey`, `createTicketTransfer`, `createTicketReturn` 외 15개 |
| `receivable-action-failed` | 미수금 전이를 쓰지 못했습니다 | - |
| `receivable-movement-failed` | 미수금 이동을 쓰지 못했습니다 | - |
| `receivable-status-failed` | 미수금 상태를 쓰지 못했습니다 | - |
| `retention-hold-access-log-unavailable` | 접속기록을 남기지 못해 보전 표시를 다루지 못했습니다 | `listOpsRetentionHolds`, `createOpsRetentionHold`, `createOpsRetentionHoldReleaseRequest` 외 1개 |
| `retention-hold-unavailable` | 보전 표시를 지금 반영하지 못했습니다 | `createOpsRetentionHold`, `createOpsRetentionHoldReleaseConfirmation` |
| `review-eligibility-unavailable` | 후기 자격을 잠시 확인할 수 없습니다 | `getEventReviewEligibility` |
| `review-feature-off` | 후기 기능이 꺼져 있습니다(명령 9) | `getEventReviewSummary`, `getEventReviewEligibility`, `getReview` 외 3개 |
| `review-image-unavailable` | 후기 사진을 잠시 확인할 수 없습니다 | - |
| `sale-stop-unavailable` | 판매를 멈추지 못해 확정하지 않았습니다 | `createOpsEventCancellationApproval` |
| `scanner-auth-unavailable` | 스캐너 기기·세션을 확인하지 못했습니다 | `createDeviceApprovalLookup`, `createDeviceApproval`, `createScannerDeviceEnrollment` 외 2개 |
| `seat-store-unavailable` | 좌석 정보를 잠시 쓸 수 없습니다 | `getEventSeatmapSnapshot`, `createEventHold`, `putEventPurchaseSessionPresence` 외 26개 |
| `seatmap-publish-unavailable` | 좌석맵 파일을 잠시 게시할 수 없습니다 | `createPartnerProduction`, `createPartnerProductionEvent`, `putPartnerProductionSeatmap` 외 1개 |
| `seatmap-worker-unavailable` | 좌석맵 파일을 잠시 확인할 수 없습니다 | `createPartnerProductionSeatmapImport`, `createPartnerSeatmapImport` |
| `settlement-dependency-unavailable` | 정산 서비스에 연결하지 못했습니다 | `getOpsSettlementApprovalBrief` |
| `staff-invite-mail-unavailable` | 지금은 초대 메일을 보낼 수 없습니다 | `createPartnerEventStaffInvitation`, `createPartnerStaffInvitation` |
| `support-unavailable` | 문의 연결을 사용할 수 없습니다 | `listOpsUnansweredInquiries`, `createOpsInquiryGroupReply`, `updateOpsCase` 외 1개 |
| `voucher-unavailable` | 교환권을 확인할 수 없습니다 | - |

## 504

남은 처리 시간이 모자랐다.

| 이름 | 제목 | 쓰는 작업 |
| --- | --- | --- |
| `deadline-exceeded` | 남은 처리 시간이 모자라 요청을 끝내지 못했습니다 | `createEventHold`, `getHold`, `deleteHold` 외 21개 |
