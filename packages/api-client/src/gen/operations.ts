// 계약(docs/api/openapi.yaml)에서 만든 파일이다. 손으로 고치지 않는다: pnpm --filter @peaket/api-client gen(BUILD_ORDER BAS-041)

import type { Operation } from '../client';

/** 작업 이름(operationId, docs/api/guidelines.md §10) */
export type OperationId =
  | 'createAdmissionDevice'
  | 'createAdmissionDeviceActivation'
  | 'createAppeal'
  | 'createCancellationAccount'
  | 'createCompensationAccount'
  | 'createDeviceApproval'
  | 'createDeviceApprovalLookup'
  | 'createEventHold'
  | 'createEventReview'
  | 'createEventSubscription'
  | 'createFraudAppealRequestReceipt'
  | 'createHoldCheckoutGrace'
  | 'createHoldExtension'
  | 'createIdentityAccessToken'
  | 'createIdentityBoothReverification'
  | 'createIdentityLinkProposalSeparateAccount'
  | 'createIdentityMergeProposalConfirmation'
  | 'createIdentityMinorContractCheck'
  | 'createIdentityNicknameCheck'
  | 'createIdentitySignupCancellation'
  | 'createIdentitySignupCompletion'
  | 'createIdentityVerification'
  | 'createIdentityVerificationResult'
  | 'createInquiry'
  | 'createInquiryMessage'
  | 'createNotificationRead'
  | 'createNotificationReadAll'
  | 'createOpsAdminAccount'
  | 'createOpsAdminAccountDesignation'
  | 'createOpsAdminAccountInvitation'
  | 'createOpsAdminAccountRemoval'
  | 'createOpsAnalysisCancellation'
  | 'createOpsAnalysisExport'
  | 'createOpsAnalysisPin'
  | 'createOpsAnalysisQuestion'
  | 'createOpsApprovalRequest'
  | 'createOpsApprovalRequestApproval'
  | 'createOpsApprovalRequestRejection'
  | 'createOpsApprovalRequestWithdrawal'
  | 'createOpsArtist'
  | 'createOpsAuditCheckpoint'
  | 'createOpsAuditRecordExport'
  | 'createOpsAuditVerificationBundle'
  | 'createOpsAuthAccessToken'
  | 'createOpsAuthInvitationAcceptance'
  | 'createOpsAuthInvitationCompletion'
  | 'createOpsAuthInvitationPasskey'
  | 'createOpsAuthInvitationPasskeyRegistration'
  | 'createOpsAuthInvitationPassword'
  | 'createOpsAuthInvitationTotpConfirmation'
  | 'createOpsAuthInvitationTotpEnrollment'
  | 'createOpsAuthPasskey'
  | 'createOpsAuthPasskeyRegistration'
  | 'createOpsAuthPasswordChange'
  | 'createOpsAuthReauthentication'
  | 'createOpsAuthRecoveryCodes'
  | 'createOpsAuthSession'
  | 'createOpsAuthTotpConfirmation'
  | 'createOpsAuthTotpEnrollment'
  | 'createOpsAuthUnlock'
  | 'createOpsAuthUnlockLink'
  | 'createOpsBookingRestrictionLift'
  | 'createOpsBotReviewSampleJudgement'
  | 'createOpsCaseAbuseFlagHandover'
  | 'createOpsCaseCancellationDecision'
  | 'createOpsCaseMerchReturnDecision'
  | 'createOpsCaseReply'
  | 'createOpsCaseSystemRefund'
  | 'createOpsCaseTicketReissue'
  | 'createOpsCaseVerificationAppealDecision'
  | 'createOpsCommand'
  | 'createOpsCommandApproval'
  | 'createOpsCommandDryRun'
  | 'createOpsCommandExtension'
  | 'createOpsCommandPostReview'
  | 'createOpsCommandPostReviewConfirmation'
  | 'createOpsCommandRejection'
  | 'createOpsCommandRetry'
  | 'createOpsCommandReversion'
  | 'createOpsComplianceAccessFindingResolution'
  | 'createOpsComplianceAccessReviewCompletion'
  | 'createOpsComplianceDataRequest'
  | 'createOpsComplianceDataRequestApproval'
  | 'createOpsComplianceDataRequestDisposalDemand'
  | 'createOpsComplianceDataRequestDocument'
  | 'createOpsComplianceDataRequestExtractionRequest'
  | 'createOpsComplianceDataRequestRejection'
  | 'createOpsComplianceDataRequestSubmission'
  | 'createOpsComplianceIncident'
  | 'createOpsComplianceIncidentClosure'
  | 'createOpsComplianceIncidentDetermination'
  | 'createOpsComplianceIncidentFiling'
  | 'createOpsComplianceNotice'
  | 'createOpsComplianceNoticeActionReport'
  | 'createOpsComplianceNoticeDocument'
  | 'createOpsComplianceNoticeTakedown'
  | 'createOpsComplianceNoticeWithdrawal'
  | 'createOpsDecision'
  | 'createOpsEventCancellation'
  | 'createOpsEventCancellationApproval'
  | 'createOpsEventCancellationFinalRejection'
  | 'createOpsEventCancellationJudgement'
  | 'createOpsEventCancellationPause'
  | 'createOpsEventCancellationRejection'
  | 'createOpsEventCancellationResumption'
  | 'createOpsEventExtraOpenCancellation'
  | 'createOpsEventFraudClusterRun'
  | 'createOpsEventFraudRuleTrial'
  | 'createOpsEventOpenDelay'
  | 'createOpsEventScaleChange'
  | 'createOpsEvidenceBundleExport'
  | 'createOpsEvidenceBundleHoldChange'
  | 'createOpsEvidenceBundleHoldEndConfirmation'
  | 'createOpsEvidenceBundleHoldEndRequest'
  | 'createOpsExternalPost'
  | 'createOpsFanLookup'
  | 'createOpsFanSearch'
  | 'createOpsFanUnmasking'
  | 'createOpsFraudCase'
  | 'createOpsFraudCaseActionRequest'
  | 'createOpsFraudCaseAppealRequest'
  | 'createOpsFraudCaseClearance'
  | 'createOpsFraudCaseEvidenceBundle'
  | 'createOpsFraudCaseIpReveal'
  | 'createOpsFraudRuleTrialVerdict'
  | 'createOpsGoNoGoJudgement'
  | 'createOpsHomeLayoutBannerImage'
  | 'createOpsIncident'
  | 'createOpsInquiryGroupReply'
  | 'createOpsNoticeTemplate'
  | 'createOpsNoticeTemplateApproval'
  | 'createOpsNotificationCsCaseRetry'
  | 'createOpsNotificationResend'
  | 'createOpsNotificationTemplate'
  | 'createOpsNotificationTemplateActivation'
  | 'createOpsNotificationTemplateProviderRefresh'
  | 'createOpsNotificationTemplateRetirement'
  | 'createOpsNotificationTemplateReview'
  | 'createOpsNotificationTemplateSubmission'
  | 'createOpsPaperTicketCompensationAccount'
  | 'createOpsPaperTicketCompensationClaim'
  | 'createOpsPaperTicketPostponementRefund'
  | 'createOpsPartnerNotice'
  | 'createOpsPaymentLedgerCorrection'
  | 'createOpsPaymentRefundResend'
  | 'createOpsPayoutBatch'
  | 'createOpsPayoutBatchPortoneExecution'
  | 'createOpsPlace'
  | 'createOpsProductionImageRestoration'
  | 'createOpsProductionImageTakedown'
  | 'createOpsProductionImageView'
  | 'createOpsPromoter'
  | 'createOpsPromoterBusinessVerification'
  | 'createOpsPromoterContractTermChange'
  | 'createOpsPromoterSellerProfileChangeDecision'
  | 'createOpsReceivableBilling'
  | 'createOpsReceivableCollection'
  | 'createOpsReceivableGuaranteeCollection'
  | 'createOpsReceivableWriteOff'
  | 'createOpsRetentionHold'
  | 'createOpsRetentionHoldReleaseConfirmation'
  | 'createOpsRetentionHoldReleaseRequest'
  | 'createOpsReviewModeration'
  | 'createOpsSaleReviewApproval'
  | 'createOpsSaleReviewRejection'
  | 'createOpsScannerDevice'
  | 'createOpsScannerDeviceEnrollmentCode'
  | 'createOpsScannerDeviceRevocation'
  | 'createOpsSettlementAdjustment'
  | 'createOpsSettlementDisputeDismissal'
  | 'createOrder'
  | 'createOrderPayment'
  | 'createOrderPaymentAcceptance'
  | 'createPartnerAuthAccessToken'
  | 'createPartnerAuthInvitationAcceptance'
  | 'createPartnerAuthInvitationCompletion'
  | 'createPartnerAuthInvitationPasskey'
  | 'createPartnerAuthInvitationPasskeyRegistration'
  | 'createPartnerAuthInvitationPassword'
  | 'createPartnerAuthInvitationTotpConfirmation'
  | 'createPartnerAuthInvitationTotpEnrollment'
  | 'createPartnerAuthPasskey'
  | 'createPartnerAuthPasskeyRegistration'
  | 'createPartnerAuthPasswordChange'
  | 'createPartnerAuthReauthentication'
  | 'createPartnerAuthRecoveryCodes'
  | 'createPartnerAuthSession'
  | 'createPartnerAuthTotpConfirmation'
  | 'createPartnerAuthTotpEnrollment'
  | 'createPartnerAuthUnlock'
  | 'createPartnerAuthUnlockLink'
  | 'createPartnerEventAttendeeExport'
  | 'createPartnerEventCancellation'
  | 'createPartnerEventExtraOpen'
  | 'createPartnerEventExtraOpenCancellation'
  | 'createPartnerEventInvitationCancellation'
  | 'createPartnerEventInvitations'
  | 'createPartnerEventReservedSeatRelease'
  | 'createPartnerEventReservedSeats'
  | 'createPartnerEventSettlementExport'
  | 'createPartnerEventStaffInvitation'
  | 'createPartnerMerchDeliveryExport'
  | 'createPartnerMerchOrderCancellation'
  | 'createPartnerMerchOrderItemArrivalConfirmation'
  | 'createPartnerMerchOrderItemArrivalRejection'
  | 'createPartnerMerchPickup'
  | 'createPartnerMerchShipmentImport'
  | 'createPartnerMerchShipmentImportPreview'
  | 'createPartnerNotificationRead'
  | 'createPartnerNotificationReadAll'
  | 'createPartnerProduct'
  | 'createPartnerProduction'
  | 'createPartnerProductionDraftImage'
  | 'createPartnerProductionEvent'
  | 'createPartnerProductionImage'
  | 'createPartnerProductionSaleReview'
  | 'createPartnerProductionSeatmap'
  | 'createPartnerProductionSeatmapImport'
  | 'createPartnerSaleEligibilityList'
  | 'createPartnerSeatmapImport'
  | 'createPartnerSellerProfileChangeRequest'
  | 'createPartnerSettlementDispute'
  | 'createPartnerSettlementExport'
  | 'createPartnerStaffInvitation'
  | 'createPartnerWebhook'
  | 'createPartnerWebhookDeliveryRedelivery'
  | 'createPartnerWebhookSecretRotation'
  | 'createPartnerWebhookTestDelivery'
  | 'createPushSubscription'
  | 'createQueueAdmission'
  | 'createQueueEntry'
  | 'createQueueLobbyParticipant'
  | 'createQueuePreVerification'
  | 'createQueueTurnAlert'
  | 'createQueueVerification'
  | 'createReviewImage'
  | 'createReviewReport'
  | 'createScannerBoothAuthorization'
  | 'createScannerDeviceAuthorization'
  | 'createScannerDeviceEnrollment'
  | 'createScannerFlagResolution'
  | 'createScannerInvitationTicketReissue'
  | 'createScannerPaperExchange'
  | 'createScannerPaperExchangeLookup'
  | 'createScannerPaperExchangeReissue'
  | 'createScannerScan'
  | 'createScannerToken'
  | 'createScannerWalkupSale'
  | 'createScannerWalkupSaleTicketReissue'
  | 'createShopCancellationAccount'
  | 'createShopOrder'
  | 'createShopOrderCancellation'
  | 'createShopOrderPayment'
  | 'createShopOrderPaymentAcceptance'
  | 'createShopOrderReturn'
  | 'createStaffIdentityAccessToken'
  | 'createStaffInvitationAcceptance'
  | 'createStaffInvitationLookup'
  | 'createStaffInvitationRejection'
  | 'createSubscriptionOptOut'
  | 'createTicketAddon'
  | 'createTicketBoothRequest'
  | 'createTicketCancellation'
  | 'createTicketCancellations'
  | 'createTicketDeviceKey'
  | 'createTicketReturn'
  | 'createTicketTransfer'
  | 'createTransferAcceptance'
  | 'createTransferRecipientLookup'
  | 'createTransferRejection'
  | 'createTransferWithdrawal'
  | 'deleteAdmissionDevice'
  | 'deleteEventPurchaseSession'
  | 'deleteEventSubscriptions'
  | 'deleteHold'
  | 'deleteIdentityAccount'
  | 'deleteIdentityConsent'
  | 'deleteIdentityProvider'
  | 'deleteIdentityScannerSession'
  | 'deleteIdentitySession'
  | 'deleteMyOpsAuthSession'
  | 'deleteMyPartnerAuthSession'
  | 'deleteMyQueueEntry'
  | 'deleteMyQueueLobbyParticipant'
  | 'deleteOpsAdminAccountDesignation'
  | 'deleteOpsAdminAccountSession'
  | 'deleteOpsAdminAccountSessions'
  | 'deleteOpsAnalysisPin'
  | 'deleteOpsAuthPasskey'
  | 'deleteOpsAuthSession'
  | 'deletePartnerAuthPasskey'
  | 'deletePartnerAuthSession'
  | 'deletePartnerDraft'
  | 'deletePartnerEvent'
  | 'deletePartnerEventDevicePlacement'
  | 'deletePartnerProductImage'
  | 'deletePartnerProduction'
  | 'deletePartnerProductionImage'
  | 'deletePartnerProductionSaleReview'
  | 'deletePartnerSaleEligibilityList'
  | 'deletePartnerStaff'
  | 'deleteProductionWish'
  | 'deletePushSubscription'
  | 'deleteReview'
  | 'deleteScannerSession'
  | 'deleteScannerWalkupSale'
  | 'getAppeal'
  | 'getCancellation'
  | 'getCompensation'
  | 'getEvent'
  | 'getEventReviewEligibility'
  | 'getEventReviewSummary'
  | 'getEventSeatmapLayout'
  | 'getEventSeatmapSnapshot'
  | 'getFanSaleEligibility'
  | 'getHold'
  | 'getHome'
  | 'getHomeRankings'
  | 'getIdentityLinkProposal'
  | 'getIdentityMe'
  | 'getIdentityMergeProposal'
  | 'getIdentityProfile'
  | 'getIdentityProviders'
  | 'getIdentityScannerSessions'
  | 'getIdentitySessions'
  | 'getIdentityVerificationResult'
  | 'getInquiry'
  | 'getMyBookingRestriction'
  | 'getMyOpsAuthSession'
  | 'getMyPartnerAuthSession'
  | 'getNotificationUnreadCount'
  | 'getOpsAdminAccount'
  | 'getOpsAnalysisAssistant'
  | 'getOpsAnalysisConversation'
  | 'getOpsAnalysisQuestion'
  | 'getOpsAnalysisReview'
  | 'getOpsAnalysisSettings'
  | 'getOpsApprovalRequest'
  | 'getOpsAuditAnchor'
  | 'getOpsAuditAnchorVerification'
  | 'getOpsAuditCheckpoint'
  | 'getOpsAuditCheckpointVerification'
  | 'getOpsAuthPasskeys'
  | 'getOpsAuthSecuritySettings'
  | 'getOpsAuthSessions'
  | 'getOpsCase'
  | 'getOpsCommand'
  | 'getOpsCommandPostReview'
  | 'getOpsComplianceAccessFindingEvidence'
  | 'getOpsComplianceAccessReviewSummary'
  | 'getOpsComplianceDataRequest'
  | 'getOpsComplianceDocument'
  | 'getOpsComplianceIncident'
  | 'getOpsComplianceNotice'
  | 'getOpsDecision'
  | 'getOpsEventAnalysisPin'
  | 'getOpsEventBotReview'
  | 'getOpsEventCancellation'
  | 'getOpsEventDemandForecast'
  | 'getOpsEventFraudOverview'
  | 'getOpsEventGateStatus'
  | 'getOpsEventLive'
  | 'getOpsEventReadiness'
  | 'getOpsEventReport'
  | 'getOpsEventReports'
  | 'getOpsEvidenceBundle'
  | 'getOpsExternalPostCapture'
  | 'getOpsFan'
  | 'getOpsFanOrderRefundBasis'
  | 'getOpsFraudCase'
  | 'getOpsFraudCaseGraph'
  | 'getOpsFraudCaseJourneys'
  | 'getOpsFraudCaseStepTimes'
  | 'getOpsFraudCluster'
  | 'getOpsHomeLayout'
  | 'getOpsIncidentPostmortem'
  | 'getOpsLive'
  | 'getOpsNotificationTemplate'
  | 'getOpsOrderTrail'
  | 'getOpsPaperTicket'
  | 'getOpsPaymentToolPgLookup'
  | 'getOpsPayoutBatch'
  | 'getOpsPromoter'
  | 'getOpsProvisionStatistics'
  | 'getOpsReview'
  | 'getOpsSaleReview'
  | 'getOpsSettlementApprovalBrief'
  | 'getOpsSettlementCaseCounts'
  | 'getOpsWidget'
  | 'getOrder'
  | 'getOrderPaymentStatus'
  | 'getPartnerAuthPasskeys'
  | 'getPartnerAuthSecuritySettings'
  | 'getPartnerAuthSessions'
  | 'getPartnerDraft'
  | 'getPartnerDraftImage'
  | 'getPartnerEventBoxOffice'
  | 'getPartnerEventCancellation'
  | 'getPartnerEventCompensationSummary'
  | 'getPartnerEventDailySales'
  | 'getPartnerEventFraudReport'
  | 'getPartnerEventGateStatus'
  | 'getPartnerEventLiveSnapshot'
  | 'getPartnerEventReport'
  | 'getPartnerEventReservedSeats'
  | 'getPartnerEventSalesPace'
  | 'getPartnerEventSettlements'
  | 'getPartnerMerchOrderDelivery'
  | 'getPartnerNotificationUnreadCount'
  | 'getPartnerPayoutAccount'
  | 'getPartnerProduct'
  | 'getPartnerProduction'
  | 'getPartnerProductionSaleReview'
  | 'getPartnerProductionSeatmap'
  | 'getPartnerSalePolicy'
  | 'getPartnerSeatmapTemplate'
  | 'getPartnerSeatmapTemplates'
  | 'getPartnerSellerProfile'
  | 'getPartnerTodoSummary'
  | 'getQueueBatchResult'
  | 'getQueueSegmentState'
  | 'getQueueShuffleProof'
  | 'getQueueShuffleResult'
  | 'getQueueVerification'
  | 'getReview'
  | 'getScannerBoxOffice'
  | 'getScannerEventChanges'
  | 'getScannerEventDevices'
  | 'getScannerEventOverridePasses'
  | 'getScannerEventPackage'
  | 'getScannerShift'
  | 'getScannerWalkupSale'
  | 'getSearchSuggestions'
  | 'getShopOrder'
  | 'getShopOrderPaymentStatus'
  | 'getShopProduct'
  | 'getTicket'
  | 'getTicketCancellationQuote'
  | 'getTransfer'
  | 'listAdmissionDevices'
  | 'listAppeals'
  | 'listCompensations'
  | 'listEventReviews'
  | 'listFraudAppealRequests'
  | 'listInquiries'
  | 'listNotifications'
  | 'listOpsAdminAccountPermissionChanges'
  | 'listOpsAdminAccounts'
  | 'listOpsAlertRecords'
  | 'listOpsAlerts'
  | 'listOpsAnalysisConversations'
  | 'listOpsAnalysisPins'
  | 'listOpsAnalysisReviews'
  | 'listOpsApprovalRequests'
  | 'listOpsArtists'
  | 'listOpsAuditCheckpoints'
  | 'listOpsAuditRecords'
  | 'listOpsBookingRestrictions'
  | 'listOpsCases'
  | 'listOpsCommands'
  | 'listOpsComplianceAccessReviews'
  | 'listOpsComplianceDataRequests'
  | 'listOpsComplianceIncidents'
  | 'listOpsComplianceNotices'
  | 'listOpsDecisions'
  | 'listOpsDownloadRecords'
  | 'listOpsEventBotReviewSamples'
  | 'listOpsEventCancellations'
  | 'listOpsEventFraudRuleTrials'
  | 'listOpsEvents'
  | 'listOpsEvidenceBundles'
  | 'listOpsExternalPosts'
  | 'listOpsFanCases'
  | 'listOpsFanOrders'
  | 'listOpsFanQueueEntries'
  | 'listOpsFanTickets'
  | 'listOpsFanTransfers'
  | 'listOpsFraudCaseAppeals'
  | 'listOpsFraudCases'
  | 'listOpsFraudClusters'
  | 'listOpsFraudRuleTrialClusters'
  | 'listOpsIncidents'
  | 'listOpsNoticeTemplates'
  | 'listOpsNotificationDeliveries'
  | 'listOpsNotificationTemplates'
  | 'listOpsPartnerNotices'
  | 'listOpsPayoutBatches'
  | 'listOpsPgCircuits'
  | 'listOpsPlaces'
  | 'listOpsProductionImages'
  | 'listOpsProductions'
  | 'listOpsPromoterContractTerms'
  | 'listOpsPromoterKopisReports'
  | 'listOpsPromoters'
  | 'listOpsReceivables'
  | 'listOpsRetentionHolds'
  | 'listOpsSaleReviews'
  | 'listOpsScannerDevices'
  | 'listOpsSearchZeroResultQueries'
  | 'listOpsSettlements'
  | 'listOpsUnansweredInquiries'
  | 'listOrders'
  | 'listPartnerArtists'
  | 'listPartnerDrafts'
  | 'listPartnerEventAttendeeExports'
  | 'listPartnerEventAttendees'
  | 'listPartnerEventBoxOfficeSales'
  | 'listPartnerEventExtraOpens'
  | 'listPartnerEventFlags'
  | 'listPartnerEventInvitations'
  | 'listPartnerEventReservableSeats'
  | 'listPartnerEventStaff'
  | 'listPartnerMerchOrderItems'
  | 'listPartnerMerchOrderStats'
  | 'listPartnerNotifications'
  | 'listPartnerPlaces'
  | 'listPartnerProductSettlements'
  | 'listPartnerProductions'
  | 'listPartnerProducts'
  | 'listPartnerSaleEligibilityLists'
  | 'listPartnerTeamAccounts'
  | 'listPartnerWebhookDeliveries'
  | 'listPartnerWebhooks'
  | 'listReclaimAppealRequests'
  | 'listReviews'
  | 'listScannerBoxOfficeSeats'
  | 'listScannerEventFlags'
  | 'listScannerInvitationTickets'
  | 'listScannerInvitations'
  | 'listScannerWalkupSaleTickets'
  | 'listScannerWalkupSales'
  | 'listSearchResults'
  | 'listShopOrders'
  | 'listShopProducts'
  | 'listStaffAssignments'
  | 'listSubscriptions'
  | 'listTicketAddons'
  | 'listTickets'
  | 'listTransfers'
  | 'listWishes'
  | 'putEventPurchaseSessionPresence'
  | 'putIdentityConsent'
  | 'putIdentityHumanCheckConsent'
  | 'putOpsAdminAccountRole'
  | 'putOpsAnalysisExpectedAnswer'
  | 'putOpsAnalysisFeedback'
  | 'putOpsAnalysisVerdict'
  | 'putOpsArtistAliases'
  | 'putOpsCaseInquiryHold'
  | 'putOpsHomeLayout'
  | 'putOpsPlaceAliases'
  | 'putOpsProductionAliases'
  | 'putPartnerDraft'
  | 'putPartnerDraftImage'
  | 'putPartnerEventBoxOffice'
  | 'putPartnerEventDevicePlacement'
  | 'putPartnerEventEntryPolicy'
  | 'putPartnerEventReservedSeatSchedule'
  | 'putPartnerMerchOrderItemReturnShipment'
  | 'putPartnerMerchOrderItemShipment'
  | 'putPartnerMerchOrderShipment'
  | 'putPartnerPayoutAccount'
  | 'putPartnerProductImage'
  | 'putPartnerProductionSeatmap'
  | 'putPartnerRecommendationResponse'
  | 'putPartnerSalePolicy'
  | 'putProductionWish'
  | 'putScannerBoxOffice'
  | 'putScannerEventDevicePlacement'
  | 'putScannerEventQueueReport'
  | 'putScannerInvitationPrintConfirmation'
  | 'putScannerPaperExchangePrintConfirmation'
  | 'putScannerShiftReadiness'
  | 'putScannerWalkupSaleCancellation'
  | 'putScannerWalkupSalePayment'
  | 'putScannerWalkupSalePrintConfirmation'
  | 'receivePortoneWebhook'
  | 'receiveSesSnsWebhook'
  | 'receiveSolapiWebhook'
  | 'receiveTossWebhook'
  | 'updateHoldSeats'
  | 'updateIdentityProfile'
  | 'updateOpsAnalysisSettings'
  | 'updateOpsCase'
  | 'updateOpsDecision'
  | 'updateOpsFraudCase'
  | 'updateOpsNoticeTemplate'
  | 'updateOpsPlace'
  | 'updatePartnerEvent'
  | 'updatePartnerProduct'
  | 'updatePartnerProduction'
  | 'updatePartnerProductionImage'
  | 'updatePartnerWebhook'
  | 'updateReview';

/** 작업 서술 표(docs/frontend.md §4.1). 화면은 OPERATIONS.<작업 이름>을 api-client의 request에 넘기거나, 생성 호출 함수를 쓴다 */
export const OPERATIONS = {
  createAdmissionDevice: {operationId: "createAdmissionDevice",method: "POST",path: "/v1/admission-devices",host: "api",kind: "write",cookie: true},
  createAdmissionDeviceActivation: {operationId: "createAdmissionDeviceActivation",method: "POST",path: "/v1/admission-devices/{deviceId}/activation",host: "api",kind: "write",cookie: true},
  createAppeal: {operationId: "createAppeal",method: "POST",path: "/v1/appeals",host: "api",kind: "write",idempotent: true,cookie: true},
  createCancellationAccount: {operationId: "createCancellationAccount",method: "POST",path: "/v1/cancellations/{cancellationId}/account",host: "api",kind: "write",idempotent: true,cookie: true},
  createCompensationAccount: {operationId: "createCompensationAccount",method: "POST",path: "/v1/compensations/{compensationId}/account",host: "api",kind: "write",idempotent: true,cookie: true},
  createDeviceApproval: {operationId: "createDeviceApproval",method: "POST",path: "/v1/device-approvals",host: "staff",kind: "write",cookie: true},
  createDeviceApprovalLookup: {operationId: "createDeviceApprovalLookup",method: "POST",path: "/v1/device-approval-lookups",host: "staff",kind: "write",cookie: true},
  createEventHold: {operationId: "createEventHold",method: "POST",path: "/v1/events/{eventId}/holds",host: "api",kind: "write",idempotent: true,cookie: true,purchaseSigned: true},
  createEventReview: {operationId: "createEventReview",method: "POST",path: "/v1/events/{eventId}/reviews",host: "api",kind: "write",idempotent: true,cookie: true},
  createEventSubscription: {operationId: "createEventSubscription",method: "POST",path: "/v1/events/{eventId}/subscriptions",host: "api",kind: "write",cookie: true},
  createFraudAppealRequestReceipt: {operationId: "createFraudAppealRequestReceipt",method: "POST",path: "/v1/fraud-appeal-requests/{caseId}/receipts",host: "api",kind: "write",cookie: true},
  createHoldCheckoutGrace: {operationId: "createHoldCheckoutGrace",method: "POST",path: "/v1/holds/{holdId}/checkout-grace",host: "api",kind: "write",cookie: true,purchaseSigned: true},
  createHoldExtension: {operationId: "createHoldExtension",method: "POST",path: "/v1/holds/{holdId}/extension",host: "api",kind: "write",cookie: true,purchaseSigned: true},
  createIdentityAccessToken: {operationId: "createIdentityAccessToken",method: "POST",path: "/v1/identity/access-tokens",host: "api",kind: "write",cookie: true},
  createIdentityBoothReverification: {operationId: "createIdentityBoothReverification",method: "POST",path: "/v1/identity/booth-reverifications",host: "api",kind: "write",cookie: true},
  createIdentityLinkProposalSeparateAccount: {operationId: "createIdentityLinkProposalSeparateAccount",method: "POST",path: "/v1/identity/link-proposals/{proposalId}/separate-account",host: "www",kind: "write",cookie: true},
  createIdentityMergeProposalConfirmation: {operationId: "createIdentityMergeProposalConfirmation",method: "POST",path: "/v1/identity/merge-proposals/{proposalId}/confirmation",host: "api",kind: "write",cookie: true},
  createIdentityMinorContractCheck: {operationId: "createIdentityMinorContractCheck",method: "POST",path: "/v1/identity/minor-contract-checks",host: "api",kind: "write",cookie: true},
  createIdentityNicknameCheck: {operationId: "createIdentityNicknameCheck",method: "POST",path: "/v1/identity/nickname-checks",host: "api",kind: "write",cookie: true},
  createIdentitySignupCancellation: {operationId: "createIdentitySignupCancellation",method: "POST",path: "/v1/identity/signup-cancellations",host: "api",kind: "write",cookie: true},
  createIdentitySignupCompletion: {operationId: "createIdentitySignupCompletion",method: "POST",path: "/v1/identity/signup-completions",host: "api",kind: "write",cookie: true},
  createIdentityVerification: {operationId: "createIdentityVerification",method: "POST",path: "/v1/identity/verifications",host: "api",kind: "write",cookie: true},
  createIdentityVerificationResult: {operationId: "createIdentityVerificationResult",method: "POST",path: "/v1/identity/verifications/{verificationId}/result",host: "api",kind: "write",cookie: true},
  createInquiry: {operationId: "createInquiry",method: "POST",path: "/v1/inquiries",host: "api",kind: "write",idempotent: true,cookie: true},
  createInquiryMessage: {operationId: "createInquiryMessage",method: "POST",path: "/v1/inquiries/{inquiryId}/messages",host: "api",kind: "write",idempotent: true,cookie: true},
  createNotificationRead: {operationId: "createNotificationRead",method: "POST",path: "/v1/notifications/{notificationId}/read",host: "api",kind: "write",cookie: true},
  createNotificationReadAll: {operationId: "createNotificationReadAll",method: "POST",path: "/v1/notification-read-all",host: "api",kind: "write",cookie: true},
  createOpsAdminAccount: {operationId: "createOpsAdminAccount",method: "POST",path: "/v1/ops/admin-accounts",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsAdminAccountDesignation: {operationId: "createOpsAdminAccountDesignation",method: "POST",path: "/v1/ops/admin-accounts/{adminAccountId}/designations",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsAdminAccountInvitation: {operationId: "createOpsAdminAccountInvitation",method: "POST",path: "/v1/ops/admin-accounts/{adminAccountId}/invitation",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsAdminAccountRemoval: {operationId: "createOpsAdminAccountRemoval",method: "POST",path: "/v1/ops/admin-accounts/{adminAccountId}/removal",host: "ops-api",kind: "write",cookie: true},
  createOpsAnalysisCancellation: {operationId: "createOpsAnalysisCancellation",method: "POST",path: "/v1/ops/analysis-questions/{questionId}/cancellation",host: "ops-api",kind: "write",cookie: true},
  createOpsAnalysisExport: {operationId: "createOpsAnalysisExport",method: "POST",path: "/v1/ops/analysis-questions/{questionId}/exports",host: "ops-api",kind: "write",cookie: true},
  createOpsAnalysisPin: {operationId: "createOpsAnalysisPin",method: "POST",path: "/v1/ops/analysis-pins",host: "ops-api",kind: "write",cookie: true},
  createOpsAnalysisQuestion: {operationId: "createOpsAnalysisQuestion",method: "POST",path: "/v1/ops/events/{eventId}/analysis-questions",host: "ops-api",kind: "write",cookie: true},
  createOpsApprovalRequest: {operationId: "createOpsApprovalRequest",method: "POST",path: "/v1/ops/approval-requests",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsApprovalRequestApproval: {operationId: "createOpsApprovalRequestApproval",method: "POST",path: "/v1/ops/approval-requests/{approvalId}/approvals",host: "ops-api",kind: "write",cookie: true,ifMatch: true},
  createOpsApprovalRequestRejection: {operationId: "createOpsApprovalRequestRejection",method: "POST",path: "/v1/ops/approval-requests/{approvalId}/rejections",host: "ops-api",kind: "write",cookie: true,ifMatch: true},
  createOpsApprovalRequestWithdrawal: {operationId: "createOpsApprovalRequestWithdrawal",method: "POST",path: "/v1/ops/approval-requests/{approvalId}/withdrawals",host: "ops-api",kind: "write",cookie: true,ifMatch: true},
  createOpsArtist: {operationId: "createOpsArtist",method: "POST",path: "/v1/ops/artists",host: "ops-api",kind: "write",cookie: true},
  createOpsAuditCheckpoint: {operationId: "createOpsAuditCheckpoint",method: "POST",path: "/v1/ops/audit-checkpoints",host: "ops-api",kind: "write",cookie: true},
  createOpsAuditRecordExport: {operationId: "createOpsAuditRecordExport",method: "POST",path: "/v1/ops/audit-record-exports",host: "ops-api",kind: "write",cookie: true},
  createOpsAuditVerificationBundle: {operationId: "createOpsAuditVerificationBundle",method: "POST",path: "/v1/ops/audit-checkpoints/{checkpointId}/verification-bundles",host: "ops-api",kind: "write",cookie: true},
  createOpsAuthAccessToken: {operationId: "createOpsAuthAccessToken",method: "POST",path: "/v1/ops/auth/access-tokens",host: "ops-api",kind: "write",cookie: true},
  createOpsAuthInvitationAcceptance: {operationId: "createOpsAuthInvitationAcceptance",method: "POST",path: "/v1/ops/auth/invitation-acceptances",host: "ops-api",kind: "write",cookie: false},
  createOpsAuthInvitationCompletion: {operationId: "createOpsAuthInvitationCompletion",method: "POST",path: "/v1/ops/auth/invitation-completions",host: "ops-api",kind: "write",cookie: false},
  createOpsAuthInvitationPasskey: {operationId: "createOpsAuthInvitationPasskey",method: "POST",path: "/v1/ops/auth/invitation-passkeys",host: "ops-api",kind: "write",cookie: false},
  createOpsAuthInvitationPasskeyRegistration: {operationId: "createOpsAuthInvitationPasskeyRegistration",method: "POST",path: "/v1/ops/auth/invitation-passkey-registrations",host: "ops-api",kind: "write",cookie: false},
  createOpsAuthInvitationPassword: {operationId: "createOpsAuthInvitationPassword",method: "POST",path: "/v1/ops/auth/invitation-passwords",host: "ops-api",kind: "write",cookie: false},
  createOpsAuthInvitationTotpConfirmation: {operationId: "createOpsAuthInvitationTotpConfirmation",method: "POST",path: "/v1/ops/auth/invitation-totp-confirmations",host: "ops-api",kind: "write",cookie: false},
  createOpsAuthInvitationTotpEnrollment: {operationId: "createOpsAuthInvitationTotpEnrollment",method: "POST",path: "/v1/ops/auth/invitation-totp-enrollments",host: "ops-api",kind: "write",cookie: false},
  createOpsAuthPasskey: {operationId: "createOpsAuthPasskey",method: "POST",path: "/v1/ops/auth/passkeys",host: "ops-api",kind: "write",cookie: true},
  createOpsAuthPasskeyRegistration: {operationId: "createOpsAuthPasskeyRegistration",method: "POST",path: "/v1/ops/auth/passkey-registrations",host: "ops-api",kind: "write",cookie: true},
  createOpsAuthPasswordChange: {operationId: "createOpsAuthPasswordChange",method: "POST",path: "/v1/ops/auth/password-changes",host: "ops-api",kind: "write",cookie: true},
  createOpsAuthReauthentication: {operationId: "createOpsAuthReauthentication",method: "POST",path: "/v1/ops/auth/reauthentications",host: "ops-api",kind: "write",cookie: true},
  createOpsAuthRecoveryCodes: {operationId: "createOpsAuthRecoveryCodes",method: "POST",path: "/v1/ops/auth/recovery-codes",host: "ops-api",kind: "write",cookie: true},
  createOpsAuthSession: {operationId: "createOpsAuthSession",method: "POST",path: "/v1/ops/auth/sessions",host: "ops-api",kind: "write",cookie: true},
  createOpsAuthTotpConfirmation: {operationId: "createOpsAuthTotpConfirmation",method: "POST",path: "/v1/ops/auth/totp-confirmations",host: "ops-api",kind: "write",cookie: true},
  createOpsAuthTotpEnrollment: {operationId: "createOpsAuthTotpEnrollment",method: "POST",path: "/v1/ops/auth/totp-enrollments",host: "ops-api",kind: "write",cookie: true},
  createOpsAuthUnlock: {operationId: "createOpsAuthUnlock",method: "POST",path: "/v1/ops/auth/unlocks",host: "ops-api",kind: "write",cookie: false},
  createOpsAuthUnlockLink: {operationId: "createOpsAuthUnlockLink",method: "POST",path: "/v1/ops/auth/unlock-links",host: "ops-api",kind: "write",cookie: false},
  createOpsBookingRestrictionLift: {operationId: "createOpsBookingRestrictionLift",method: "POST",path: "/v1/ops/booking-restrictions/{restrictionId}/lifts",host: "ops-api",kind: "write",cookie: true},
  createOpsBotReviewSampleJudgement: {operationId: "createOpsBotReviewSampleJudgement",method: "POST",path: "/v1/ops/bot-review-samples/{sampleId}/judgement",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsCaseAbuseFlagHandover: {operationId: "createOpsCaseAbuseFlagHandover",method: "POST",path: "/v1/ops/cases/{caseId}/abuse-flag-handover",host: "ops-api",kind: "write",cookie: true,ifMatch: true},
  createOpsCaseCancellationDecision: {operationId: "createOpsCaseCancellationDecision",method: "POST",path: "/v1/ops/cases/{caseId}/cancellation-decision",host: "ops-api",kind: "write",cookie: true},
  createOpsCaseMerchReturnDecision: {operationId: "createOpsCaseMerchReturnDecision",method: "POST",path: "/v1/ops/cases/{caseId}/merch-return-decision",host: "ops-api",kind: "write",cookie: true,ifMatch: true},
  createOpsCaseReply: {operationId: "createOpsCaseReply",method: "POST",path: "/v1/ops/cases/{caseId}/replies",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsCaseSystemRefund: {operationId: "createOpsCaseSystemRefund",method: "POST",path: "/v1/ops/cases/{caseId}/system-refund",host: "ops-api",kind: "write",cookie: true},
  createOpsCaseTicketReissue: {operationId: "createOpsCaseTicketReissue",method: "POST",path: "/v1/ops/cases/{caseId}/ticket-reissue",host: "ops-api",kind: "write",cookie: true},
  createOpsCaseVerificationAppealDecision: {operationId: "createOpsCaseVerificationAppealDecision",method: "POST",path: "/v1/ops/cases/{caseId}/verification-appeal-decision",host: "ops-api",kind: "write",idempotent: true,cookie: true,ifMatch: true},
  createOpsCommand: {operationId: "createOpsCommand",method: "POST",path: "/v1/ops/commands",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsCommandApproval: {operationId: "createOpsCommandApproval",method: "POST",path: "/v1/ops/commands/{commandId}/approvals",host: "ops-api",kind: "write",cookie: true},
  createOpsCommandDryRun: {operationId: "createOpsCommandDryRun",method: "POST",path: "/v1/ops/command-dry-runs",host: "ops-api",kind: "write",cookie: true},
  createOpsCommandExtension: {operationId: "createOpsCommandExtension",method: "POST",path: "/v1/ops/commands/{commandId}/extensions",host: "ops-api",kind: "write",cookie: true},
  createOpsCommandPostReview: {operationId: "createOpsCommandPostReview",method: "POST",path: "/v1/ops/commands/{commandId}/post-review",host: "ops-api",kind: "write",cookie: true},
  createOpsCommandPostReviewConfirmation: {operationId: "createOpsCommandPostReviewConfirmation",method: "POST",path: "/v1/ops/commands/{commandId}/post-review-confirmation",host: "ops-api",kind: "write",cookie: true},
  createOpsCommandRejection: {operationId: "createOpsCommandRejection",method: "POST",path: "/v1/ops/commands/{commandId}/rejections",host: "ops-api",kind: "write",cookie: true},
  createOpsCommandRetry: {operationId: "createOpsCommandRetry",method: "POST",path: "/v1/ops/commands/{commandId}/retries",host: "ops-api",kind: "write",cookie: true},
  createOpsCommandReversion: {operationId: "createOpsCommandReversion",method: "POST",path: "/v1/ops/commands/{commandId}/reversions",host: "ops-api",kind: "write",cookie: true},
  createOpsComplianceAccessFindingResolution: {operationId: "createOpsComplianceAccessFindingResolution",method: "POST",path: "/v1/ops/compliance/access-findings/{findingId}/resolution",host: "ops-api",kind: "write",cookie: true},
  createOpsComplianceAccessReviewCompletion: {operationId: "createOpsComplianceAccessReviewCompletion",method: "POST",path: "/v1/ops/compliance/access-reviews/{reviewId}/completion",host: "ops-api",kind: "write",cookie: true},
  createOpsComplianceDataRequest: {operationId: "createOpsComplianceDataRequest",method: "POST",path: "/v1/ops/compliance/data-requests",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsComplianceDataRequestApproval: {operationId: "createOpsComplianceDataRequestApproval",method: "POST",path: "/v1/ops/compliance/data-requests/{requestId}/approvals",host: "ops-api",kind: "write",cookie: true},
  createOpsComplianceDataRequestDisposalDemand: {operationId: "createOpsComplianceDataRequestDisposalDemand",method: "POST",path: "/v1/ops/compliance/data-requests/{requestId}/disposal-demand",host: "ops-api",kind: "write",cookie: true},
  createOpsComplianceDataRequestDocument: {operationId: "createOpsComplianceDataRequestDocument",method: "POST",path: "/v1/ops/compliance/data-requests/{requestId}/documents",host: "ops-api",kind: "upload",cookie: true},
  createOpsComplianceDataRequestExtractionRequest: {operationId: "createOpsComplianceDataRequestExtractionRequest",method: "POST",path: "/v1/ops/compliance/data-requests/{requestId}/extraction-requests",host: "ops-api",kind: "write",cookie: true},
  createOpsComplianceDataRequestRejection: {operationId: "createOpsComplianceDataRequestRejection",method: "POST",path: "/v1/ops/compliance/data-requests/{requestId}/rejections",host: "ops-api",kind: "write",cookie: true},
  createOpsComplianceDataRequestSubmission: {operationId: "createOpsComplianceDataRequestSubmission",method: "POST",path: "/v1/ops/compliance/data-requests/{requestId}/submission",host: "ops-api",kind: "write",cookie: true},
  createOpsComplianceIncident: {operationId: "createOpsComplianceIncident",method: "POST",path: "/v1/ops/compliance/incidents",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsComplianceIncidentClosure: {operationId: "createOpsComplianceIncidentClosure",method: "POST",path: "/v1/ops/compliance/incidents/{incidentId}/closure",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsComplianceIncidentDetermination: {operationId: "createOpsComplianceIncidentDetermination",method: "POST",path: "/v1/ops/compliance/incidents/{incidentId}/determination",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsComplianceIncidentFiling: {operationId: "createOpsComplianceIncidentFiling",method: "POST",path: "/v1/ops/compliance/incidents/{incidentId}/filings",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsComplianceNotice: {operationId: "createOpsComplianceNotice",method: "POST",path: "/v1/ops/compliance/notices",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsComplianceNoticeActionReport: {operationId: "createOpsComplianceNoticeActionReport",method: "POST",path: "/v1/ops/compliance/notices/{noticeId}/action-reports",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsComplianceNoticeDocument: {operationId: "createOpsComplianceNoticeDocument",method: "POST",path: "/v1/ops/compliance/notices/{noticeId}/documents",host: "ops-api",kind: "upload",cookie: true},
  createOpsComplianceNoticeTakedown: {operationId: "createOpsComplianceNoticeTakedown",method: "POST",path: "/v1/ops/compliance/notices/{noticeId}/takedown",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsComplianceNoticeWithdrawal: {operationId: "createOpsComplianceNoticeWithdrawal",method: "POST",path: "/v1/ops/compliance/notices/{noticeId}/withdrawal",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsDecision: {operationId: "createOpsDecision",method: "POST",path: "/v1/ops/decisions",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsEventCancellation: {operationId: "createOpsEventCancellation",method: "POST",path: "/v1/ops/event-cancellations",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsEventCancellationApproval: {operationId: "createOpsEventCancellationApproval",method: "POST",path: "/v1/ops/event-cancellations/{requestId}/approvals",host: "ops-api",kind: "write",cookie: true},
  createOpsEventCancellationFinalRejection: {operationId: "createOpsEventCancellationFinalRejection",method: "POST",path: "/v1/ops/event-cancellations/{requestId}/final-rejections",host: "ops-api",kind: "write",cookie: true},
  createOpsEventCancellationJudgement: {operationId: "createOpsEventCancellationJudgement",method: "POST",path: "/v1/ops/event-cancellations/{requestId}/judgement",host: "ops-api",kind: "write",cookie: true},
  createOpsEventCancellationPause: {operationId: "createOpsEventCancellationPause",method: "POST",path: "/v1/ops/event-cancellations/{requestId}/pauses",host: "ops-api",kind: "write",cookie: true},
  createOpsEventCancellationRejection: {operationId: "createOpsEventCancellationRejection",method: "POST",path: "/v1/ops/event-cancellations/{requestId}/rejections",host: "ops-api",kind: "write",cookie: true},
  createOpsEventCancellationResumption: {operationId: "createOpsEventCancellationResumption",method: "POST",path: "/v1/ops/event-cancellations/{requestId}/resumptions",host: "ops-api",kind: "write",cookie: true},
  createOpsEventExtraOpenCancellation: {operationId: "createOpsEventExtraOpenCancellation",method: "POST",path: "/v1/ops/events/{eventId}/extra-open-cancellations",host: "ops-api",kind: "write",cookie: true},
  createOpsEventFraudClusterRun: {operationId: "createOpsEventFraudClusterRun",method: "POST",path: "/v1/ops/events/{eventId}/fraud-cluster-runs",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsEventFraudRuleTrial: {operationId: "createOpsEventFraudRuleTrial",method: "POST",path: "/v1/ops/events/{eventId}/fraud-rule-trials",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsEventOpenDelay: {operationId: "createOpsEventOpenDelay",method: "POST",path: "/v1/ops/events/{eventId}/open-delays",host: "ops-api",kind: "write",cookie: true},
  createOpsEventScaleChange: {operationId: "createOpsEventScaleChange",method: "POST",path: "/v1/ops/events/{eventId}/scale-changes",host: "ops-api",kind: "write",cookie: true},
  createOpsEvidenceBundleExport: {operationId: "createOpsEvidenceBundleExport",method: "POST",path: "/v1/ops/evidence-bundles/{bundleId}/exports",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsEvidenceBundleHoldChange: {operationId: "createOpsEvidenceBundleHoldChange",method: "POST",path: "/v1/ops/evidence-bundles/{bundleId}/hold-changes",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsEvidenceBundleHoldEndConfirmation: {operationId: "createOpsEvidenceBundleHoldEndConfirmation",method: "POST",path: "/v1/ops/evidence-bundles/{bundleId}/hold-end-confirmations",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsEvidenceBundleHoldEndRequest: {operationId: "createOpsEvidenceBundleHoldEndRequest",method: "POST",path: "/v1/ops/evidence-bundles/{bundleId}/hold-end-requests",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsExternalPost: {operationId: "createOpsExternalPost",method: "POST",path: "/v1/ops/external-posts",host: "ops-api",kind: "upload",idempotent: true,cookie: true},
  createOpsFanLookup: {operationId: "createOpsFanLookup",method: "POST",path: "/v1/ops/fan-lookups",host: "ops-api",kind: "write",cookie: true},
  createOpsFanSearch: {operationId: "createOpsFanSearch",method: "POST",path: "/v1/ops/fan-searches",host: "ops-api",kind: "write",cookie: true},
  createOpsFanUnmasking: {operationId: "createOpsFanUnmasking",method: "POST",path: "/v1/ops/fans/{accountId}/unmaskings",host: "ops-api",kind: "write",cookie: true},
  createOpsFraudCase: {operationId: "createOpsFraudCase",method: "POST",path: "/v1/ops/fraud-cases",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsFraudCaseActionRequest: {operationId: "createOpsFraudCaseActionRequest",method: "POST",path: "/v1/ops/fraud-cases/{caseId}/action-requests",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsFraudCaseAppealRequest: {operationId: "createOpsFraudCaseAppealRequest",method: "POST",path: "/v1/ops/fraud-cases/{caseId}/appeal-requests",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsFraudCaseClearance: {operationId: "createOpsFraudCaseClearance",method: "POST",path: "/v1/ops/fraud-cases/{caseId}/clearance",host: "ops-api",kind: "write",idempotent: true,cookie: true,ifMatch: true},
  createOpsFraudCaseEvidenceBundle: {operationId: "createOpsFraudCaseEvidenceBundle",method: "POST",path: "/v1/ops/fraud-cases/{caseId}/evidence-bundles",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsFraudCaseIpReveal: {operationId: "createOpsFraudCaseIpReveal",method: "POST",path: "/v1/ops/fraud-cases/{caseId}/ip-reveals",host: "ops-api",kind: "write",cookie: true},
  createOpsFraudRuleTrialVerdict: {operationId: "createOpsFraudRuleTrialVerdict",method: "POST",path: "/v1/ops/fraud-rule-trial-clusters/{rowId}/verdicts",host: "ops-api",kind: "write",cookie: true},
  createOpsGoNoGoJudgement: {operationId: "createOpsGoNoGoJudgement",method: "POST",path: "/v1/ops/events/{eventId}/go-no-go-judgements",host: "ops-api",kind: "write",cookie: true},
  createOpsHomeLayoutBannerImage: {operationId: "createOpsHomeLayoutBannerImage",method: "POST",path: "/v1/ops/home-layout/banner-images",host: "ops-api",kind: "upload",cookie: true},
  createOpsIncident: {operationId: "createOpsIncident",method: "POST",path: "/v1/ops/incidents",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsInquiryGroupReply: {operationId: "createOpsInquiryGroupReply",method: "POST",path: "/v1/ops/inquiry-group-replies",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsNoticeTemplate: {operationId: "createOpsNoticeTemplate",method: "POST",path: "/v1/ops/notice-templates",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsNoticeTemplateApproval: {operationId: "createOpsNoticeTemplateApproval",method: "POST",path: "/v1/ops/notice-templates/{templateId}/approvals",host: "ops-api",kind: "write",cookie: true,ifMatch: true},
  createOpsNotificationCsCaseRetry: {operationId: "createOpsNotificationCsCaseRetry",method: "POST",path: "/v1/ops/notification-deliveries/{deliveryId}/cs-case-retries",host: "ops-api",kind: "write",cookie: true},
  createOpsNotificationResend: {operationId: "createOpsNotificationResend",method: "POST",path: "/v1/ops/notification-deliveries/{deliveryId}/resends",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsNotificationTemplate: {operationId: "createOpsNotificationTemplate",method: "POST",path: "/v1/ops/notification-templates",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsNotificationTemplateActivation: {operationId: "createOpsNotificationTemplateActivation",method: "POST",path: "/v1/ops/notification-templates/{templateId}/activation",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsNotificationTemplateProviderRefresh: {operationId: "createOpsNotificationTemplateProviderRefresh",method: "POST",path: "/v1/ops/notification-templates/{templateId}/provider-refresh",host: "ops-api",kind: "write",cookie: true},
  createOpsNotificationTemplateRetirement: {operationId: "createOpsNotificationTemplateRetirement",method: "POST",path: "/v1/ops/notification-templates/{templateId}/retirement",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsNotificationTemplateReview: {operationId: "createOpsNotificationTemplateReview",method: "POST",path: "/v1/ops/notification-templates/{templateId}/internal-review",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsNotificationTemplateSubmission: {operationId: "createOpsNotificationTemplateSubmission",method: "POST",path: "/v1/ops/notification-templates/{templateId}/submissions",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsPaperTicketCompensationAccount: {operationId: "createOpsPaperTicketCompensationAccount",method: "POST",path: "/v1/ops/paper-ticket-compensations/{compensationId}/account",host: "ops-api",kind: "write",cookie: true},
  createOpsPaperTicketCompensationClaim: {operationId: "createOpsPaperTicketCompensationClaim",method: "POST",path: "/v1/ops/paper-tickets/{ticketId}/compensation-claims",host: "ops-api",kind: "write",cookie: true},
  createOpsPaperTicketPostponementRefund: {operationId: "createOpsPaperTicketPostponementRefund",method: "POST",path: "/v1/ops/paper-tickets/{ticketId}/postponement-refunds",host: "ops-api",kind: "write",cookie: true},
  createOpsPartnerNotice: {operationId: "createOpsPartnerNotice",method: "POST",path: "/v1/ops/partner-notices",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsPaymentLedgerCorrection: {operationId: "createOpsPaymentLedgerCorrection",method: "POST",path: "/v1/ops/payment-tools/ledger-corrections",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsPaymentRefundResend: {operationId: "createOpsPaymentRefundResend",method: "POST",path: "/v1/ops/payment-tools/refund-resends",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsPayoutBatch: {operationId: "createOpsPayoutBatch",method: "POST",path: "/v1/ops/payout-batches",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsPayoutBatchPortoneExecution: {operationId: "createOpsPayoutBatchPortoneExecution",method: "POST",path: "/v1/ops/payout-batches/{batchId}/portone-execution",host: "ops-api",kind: "write",cookie: true},
  createOpsPlace: {operationId: "createOpsPlace",method: "POST",path: "/v1/ops/places",host: "ops-api",kind: "write",cookie: true},
  createOpsProductionImageRestoration: {operationId: "createOpsProductionImageRestoration",method: "POST",path: "/v1/ops/production-images/{imageId}/restoration",host: "ops-api",kind: "write",cookie: true},
  createOpsProductionImageTakedown: {operationId: "createOpsProductionImageTakedown",method: "POST",path: "/v1/ops/production-images/{imageId}/takedown",host: "ops-api",kind: "write",cookie: true},
  createOpsProductionImageView: {operationId: "createOpsProductionImageView",method: "POST",path: "/v1/ops/production-images/{imageId}/views",host: "ops-api",kind: "write",cookie: true,cache: "no-store"},
  createOpsPromoter: {operationId: "createOpsPromoter",method: "POST",path: "/v1/ops/promoters",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsPromoterBusinessVerification: {operationId: "createOpsPromoterBusinessVerification",method: "POST",path: "/v1/ops/promoters/{promoterId}/business-verification",host: "ops-api",kind: "write",cookie: true},
  createOpsPromoterContractTermChange: {operationId: "createOpsPromoterContractTermChange",method: "POST",path: "/v1/ops/promoters/{promoterId}/contract-term-changes",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsPromoterSellerProfileChangeDecision: {operationId: "createOpsPromoterSellerProfileChangeDecision",method: "POST",path: "/v1/ops/promoters/{promoterId}/seller-profile-change-decisions/{requestId}",host: "ops-api",kind: "write",cookie: true},
  createOpsReceivableBilling: {operationId: "createOpsReceivableBilling",method: "POST",path: "/v1/ops/receivables/{receivableId}/billing",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsReceivableCollection: {operationId: "createOpsReceivableCollection",method: "POST",path: "/v1/ops/receivables/{receivableId}/collections",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsReceivableGuaranteeCollection: {operationId: "createOpsReceivableGuaranteeCollection",method: "POST",path: "/v1/ops/receivables/{receivableId}/guarantee-collections",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsReceivableWriteOff: {operationId: "createOpsReceivableWriteOff",method: "POST",path: "/v1/ops/receivables/{receivableId}/write-offs",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsRetentionHold: {operationId: "createOpsRetentionHold",method: "POST",path: "/v1/ops/retention-holds",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsRetentionHoldReleaseConfirmation: {operationId: "createOpsRetentionHoldReleaseConfirmation",method: "POST",path: "/v1/ops/retention-holds/{holdId}/release-confirmations",host: "ops-api",kind: "write",cookie: true},
  createOpsRetentionHoldReleaseRequest: {operationId: "createOpsRetentionHoldReleaseRequest",method: "POST",path: "/v1/ops/retention-holds/{holdId}/release-requests",host: "ops-api",kind: "write",cookie: true},
  createOpsReviewModeration: {operationId: "createOpsReviewModeration",method: "POST",path: "/v1/ops/reviews/{reviewId}/moderation",host: "ops-api",kind: "write",cookie: true},
  createOpsSaleReviewApproval: {operationId: "createOpsSaleReviewApproval",method: "POST",path: "/v1/ops/sale-reviews/{productionId}/approvals",host: "ops-api",kind: "write",cookie: true},
  createOpsSaleReviewRejection: {operationId: "createOpsSaleReviewRejection",method: "POST",path: "/v1/ops/sale-reviews/{productionId}/rejections",host: "ops-api",kind: "write",cookie: true},
  createOpsScannerDevice: {operationId: "createOpsScannerDevice",method: "POST",path: "/v1/ops/scanner-devices",host: "ops-api",kind: "write",cookie: true},
  createOpsScannerDeviceEnrollmentCode: {operationId: "createOpsScannerDeviceEnrollmentCode",method: "POST",path: "/v1/ops/scanner-devices/{deviceId}/enrollment-code",host: "ops-api",kind: "write",cookie: true},
  createOpsScannerDeviceRevocation: {operationId: "createOpsScannerDeviceRevocation",method: "POST",path: "/v1/ops/scanner-devices/{deviceId}/revocation",host: "ops-api",kind: "write",cookie: true},
  createOpsSettlementAdjustment: {operationId: "createOpsSettlementAdjustment",method: "POST",path: "/v1/ops/settlements/{statementId}/adjustments",host: "ops-api",kind: "write",idempotent: true,cookie: true},
  createOpsSettlementDisputeDismissal: {operationId: "createOpsSettlementDisputeDismissal",method: "POST",path: "/v1/ops/settlements/{statementId}/dispute-dismissal",host: "ops-api",kind: "write",cookie: true},
  createOrder: {operationId: "createOrder",method: "POST",path: "/v1/orders",host: "api",kind: "write",idempotent: true,cookie: true,purchaseSigned: true},
  createOrderPayment: {operationId: "createOrderPayment",method: "POST",path: "/v1/orders/{orderId}/payments",host: "api",kind: "write",idempotent: true,cookie: true,purchaseSigned: true},
  createOrderPaymentAcceptance: {operationId: "createOrderPaymentAcceptance",method: "POST",path: "/v1/orders/{orderId}/payment-acceptance",host: "api",kind: "write",idempotent: true,cookie: true,purchaseSigned: true},
  createPartnerAuthAccessToken: {operationId: "createPartnerAuthAccessToken",method: "POST",path: "/v1/partner/auth/access-tokens",host: "partner-api",kind: "write",cookie: true},
  createPartnerAuthInvitationAcceptance: {operationId: "createPartnerAuthInvitationAcceptance",method: "POST",path: "/v1/partner/auth/invitation-acceptances",host: "partner-api",kind: "write",cookie: false},
  createPartnerAuthInvitationCompletion: {operationId: "createPartnerAuthInvitationCompletion",method: "POST",path: "/v1/partner/auth/invitation-completions",host: "partner-api",kind: "write",cookie: false},
  createPartnerAuthInvitationPasskey: {operationId: "createPartnerAuthInvitationPasskey",method: "POST",path: "/v1/partner/auth/invitation-passkeys",host: "partner-api",kind: "write",cookie: false},
  createPartnerAuthInvitationPasskeyRegistration: {operationId: "createPartnerAuthInvitationPasskeyRegistration",method: "POST",path: "/v1/partner/auth/invitation-passkey-registrations",host: "partner-api",kind: "write",cookie: false},
  createPartnerAuthInvitationPassword: {operationId: "createPartnerAuthInvitationPassword",method: "POST",path: "/v1/partner/auth/invitation-passwords",host: "partner-api",kind: "write",cookie: false},
  createPartnerAuthInvitationTotpConfirmation: {operationId: "createPartnerAuthInvitationTotpConfirmation",method: "POST",path: "/v1/partner/auth/invitation-totp-confirmations",host: "partner-api",kind: "write",cookie: false},
  createPartnerAuthInvitationTotpEnrollment: {operationId: "createPartnerAuthInvitationTotpEnrollment",method: "POST",path: "/v1/partner/auth/invitation-totp-enrollments",host: "partner-api",kind: "write",cookie: false},
  createPartnerAuthPasskey: {operationId: "createPartnerAuthPasskey",method: "POST",path: "/v1/partner/auth/passkeys",host: "partner-api",kind: "write",cookie: true},
  createPartnerAuthPasskeyRegistration: {operationId: "createPartnerAuthPasskeyRegistration",method: "POST",path: "/v1/partner/auth/passkey-registrations",host: "partner-api",kind: "write",cookie: true},
  createPartnerAuthPasswordChange: {operationId: "createPartnerAuthPasswordChange",method: "POST",path: "/v1/partner/auth/password-changes",host: "partner-api",kind: "write",cookie: true},
  createPartnerAuthReauthentication: {operationId: "createPartnerAuthReauthentication",method: "POST",path: "/v1/partner/auth/reauthentications",host: "partner-api",kind: "write",cookie: true},
  createPartnerAuthRecoveryCodes: {operationId: "createPartnerAuthRecoveryCodes",method: "POST",path: "/v1/partner/auth/recovery-codes",host: "partner-api",kind: "write",cookie: true},
  createPartnerAuthSession: {operationId: "createPartnerAuthSession",method: "POST",path: "/v1/partner/auth/sessions",host: "partner-api",kind: "write",cookie: true},
  createPartnerAuthTotpConfirmation: {operationId: "createPartnerAuthTotpConfirmation",method: "POST",path: "/v1/partner/auth/totp-confirmations",host: "partner-api",kind: "write",cookie: true},
  createPartnerAuthTotpEnrollment: {operationId: "createPartnerAuthTotpEnrollment",method: "POST",path: "/v1/partner/auth/totp-enrollments",host: "partner-api",kind: "write",cookie: true},
  createPartnerAuthUnlock: {operationId: "createPartnerAuthUnlock",method: "POST",path: "/v1/partner/auth/unlocks",host: "partner-api",kind: "write",cookie: false},
  createPartnerAuthUnlockLink: {operationId: "createPartnerAuthUnlockLink",method: "POST",path: "/v1/partner/auth/unlock-links",host: "partner-api",kind: "write",cookie: false},
  createPartnerEventAttendeeExport: {operationId: "createPartnerEventAttendeeExport",method: "POST",path: "/v1/partner/events/{eventId}/attendee-exports",host: "partner-api",kind: "write",cookie: true},
  createPartnerEventCancellation: {operationId: "createPartnerEventCancellation",method: "POST",path: "/v1/partner/events/{eventId}/cancellation",host: "partner-api",kind: "write",idempotent: true,cookie: true},
  createPartnerEventExtraOpen: {operationId: "createPartnerEventExtraOpen",method: "POST",path: "/v1/partner/events/{eventId}/extra-opens",host: "partner-api",kind: "write",cookie: true},
  createPartnerEventExtraOpenCancellation: {operationId: "createPartnerEventExtraOpenCancellation",method: "POST",path: "/v1/partner/events/{eventId}/extra-open-cancellations",host: "partner-api",kind: "write",cookie: true},
  createPartnerEventInvitationCancellation: {operationId: "createPartnerEventInvitationCancellation",method: "POST",path: "/v1/partner/events/{eventId}/invitation-cancellations",host: "partner-api",kind: "write",cookie: true},
  createPartnerEventInvitations: {operationId: "createPartnerEventInvitations",method: "POST",path: "/v1/partner/events/{eventId}/invitations",host: "partner-api",kind: "write",cookie: true},
  createPartnerEventReservedSeatRelease: {operationId: "createPartnerEventReservedSeatRelease",method: "POST",path: "/v1/partner/events/{eventId}/reserved-seat-releases",host: "partner-api",kind: "write",cookie: true},
  createPartnerEventReservedSeats: {operationId: "createPartnerEventReservedSeats",method: "POST",path: "/v1/partner/events/{eventId}/reserved-seats",host: "partner-api",kind: "write",cookie: true},
  createPartnerEventSettlementExport: {operationId: "createPartnerEventSettlementExport",method: "POST",path: "/v1/partner/events/{eventId}/settlement-exports",host: "partner-api",kind: "write",cookie: true},
  createPartnerEventStaffInvitation: {operationId: "createPartnerEventStaffInvitation",method: "POST",path: "/v1/partner/events/{eventId}/staff-invitations",host: "partner-api",kind: "write",cookie: true},
  createPartnerMerchDeliveryExport: {operationId: "createPartnerMerchDeliveryExport",method: "POST",path: "/v1/partner/merch-delivery-exports",host: "partner-api",kind: "write",cookie: true},
  createPartnerMerchOrderCancellation: {operationId: "createPartnerMerchOrderCancellation",method: "POST",path: "/v1/partner/merch-orders/{orderId}/cancellations",host: "partner-api",kind: "write",cookie: true},
  createPartnerMerchOrderItemArrivalConfirmation: {operationId: "createPartnerMerchOrderItemArrivalConfirmation",method: "POST",path: "/v1/partner/merch-order-items/{itemId}/arrival-confirmation",host: "partner-api",kind: "write",idempotent: true,cookie: true},
  createPartnerMerchOrderItemArrivalRejection: {operationId: "createPartnerMerchOrderItemArrivalRejection",method: "POST",path: "/v1/partner/merch-order-items/{itemId}/arrival-rejection",host: "partner-api",kind: "write",idempotent: true,cookie: true},
  createPartnerMerchPickup: {operationId: "createPartnerMerchPickup",method: "POST",path: "/v1/partner/merch-pickups",host: "partner-api",kind: "write",idempotent: true,cookie: true},
  createPartnerMerchShipmentImport: {operationId: "createPartnerMerchShipmentImport",method: "POST",path: "/v1/partner/merch-shipment-imports",host: "partner-api",kind: "upload",idempotent: true,cookie: true},
  createPartnerMerchShipmentImportPreview: {operationId: "createPartnerMerchShipmentImportPreview",method: "POST",path: "/v1/partner/merch-shipment-import-previews",host: "partner-api",kind: "upload",cookie: true},
  createPartnerNotificationRead: {operationId: "createPartnerNotificationRead",method: "POST",path: "/v1/partner/notifications/{notificationId}/read",host: "partner-api",kind: "write",cookie: true},
  createPartnerNotificationReadAll: {operationId: "createPartnerNotificationReadAll",method: "POST",path: "/v1/partner/notification-read-all",host: "partner-api",kind: "write",cookie: true},
  createPartnerProduct: {operationId: "createPartnerProduct",method: "POST",path: "/v1/partner/products",host: "partner-api",kind: "write",idempotent: true,cookie: true},
  createPartnerProduction: {operationId: "createPartnerProduction",method: "POST",path: "/v1/partner/productions",host: "partner-api",kind: "write",idempotent: true,cookie: true},
  createPartnerProductionDraftImage: {operationId: "createPartnerProductionDraftImage",method: "POST",path: "/v1/partner/productions/{productionId}/draft-images",host: "partner-api",kind: "write",cookie: true},
  createPartnerProductionEvent: {operationId: "createPartnerProductionEvent",method: "POST",path: "/v1/partner/productions/{productionId}/events",host: "partner-api",kind: "write",idempotent: true,cookie: true},
  createPartnerProductionImage: {operationId: "createPartnerProductionImage",method: "POST",path: "/v1/partner/productions/{productionId}/images",host: "partner-api",kind: "upload",idempotent: true,cookie: true},
  createPartnerProductionSaleReview: {operationId: "createPartnerProductionSaleReview",method: "POST",path: "/v1/partner/productions/{productionId}/sale-review",host: "partner-api",kind: "write",idempotent: true,cookie: true},
  createPartnerProductionSeatmap: {operationId: "createPartnerProductionSeatmap",method: "POST",path: "/v1/partner/productions/{productionId}/seatmap",host: "partner-api",kind: "write",cookie: true},
  createPartnerProductionSeatmapImport: {operationId: "createPartnerProductionSeatmapImport",method: "POST",path: "/v1/partner/productions/{productionId}/seatmap-imports",host: "partner-api",kind: "upload",cookie: true},
  createPartnerSaleEligibilityList: {operationId: "createPartnerSaleEligibilityList",method: "POST",path: "/v1/partner/productions/{productionId}/sale-eligibility-lists",host: "partner-api",kind: "upload",cookie: true},
  createPartnerSeatmapImport: {operationId: "createPartnerSeatmapImport",method: "POST",path: "/v1/partner/seatmap-imports",host: "partner-api",kind: "upload",cookie: true},
  createPartnerSellerProfileChangeRequest: {operationId: "createPartnerSellerProfileChangeRequest",method: "POST",path: "/v1/partner/seller-profile/change-requests",host: "partner-api",kind: "write",idempotent: true,cookie: true},
  createPartnerSettlementDispute: {operationId: "createPartnerSettlementDispute",method: "POST",path: "/v1/partner/settlements/{statementId}/disputes",host: "partner-api",kind: "write",idempotent: true,cookie: true},
  createPartnerSettlementExport: {operationId: "createPartnerSettlementExport",method: "POST",path: "/v1/partner/settlements/{statementId}/exports",host: "partner-api",kind: "write",cookie: true},
  createPartnerStaffInvitation: {operationId: "createPartnerStaffInvitation",method: "POST",path: "/v1/partner/staff/{assignmentId}/invitation",host: "partner-api",kind: "write",cookie: true},
  createPartnerWebhook: {operationId: "createPartnerWebhook",method: "POST",path: "/v1/partner/webhooks",host: "partner-api",kind: "write",idempotent: true,cookie: true},
  createPartnerWebhookDeliveryRedelivery: {operationId: "createPartnerWebhookDeliveryRedelivery",method: "POST",path: "/v1/partner/webhook-deliveries/{deliveryId}/redeliveries",host: "partner-api",kind: "write",cookie: true},
  createPartnerWebhookSecretRotation: {operationId: "createPartnerWebhookSecretRotation",method: "POST",path: "/v1/partner/webhooks/{endpointId}/secret-rotations",host: "partner-api",kind: "write",idempotent: true,cookie: true},
  createPartnerWebhookTestDelivery: {operationId: "createPartnerWebhookTestDelivery",method: "POST",path: "/v1/partner/webhooks/{endpointId}/test-deliveries",host: "partner-api",kind: "write",cookie: true},
  createPushSubscription: {operationId: "createPushSubscription",method: "POST",path: "/v1/push-subscriptions",host: "api",kind: "write",cookie: true},
  createQueueAdmission: {operationId: "createQueueAdmission",method: "POST",path: "/v1/queues/{eventId}/admission",host: "queue",kind: "write",cookie: true,t0: true},
  createQueueEntry: {operationId: "createQueueEntry",method: "POST",path: "/v1/queues/{eventId}/entries",host: "queue",kind: "write",cookie: true,t0: true},
  createQueueLobbyParticipant: {operationId: "createQueueLobbyParticipant",method: "POST",path: "/v1/queues/{eventId}/lobby-participants",host: "queue",kind: "write",cookie: true},
  createQueuePreVerification: {operationId: "createQueuePreVerification",method: "POST",path: "/v1/queues/{eventId}/pre-verifications",host: "queue",kind: "write",cookie: true},
  createQueueTurnAlert: {operationId: "createQueueTurnAlert",method: "POST",path: "/v1/queues/{eventId}/turn-alerts",host: "queue",kind: "write",cookie: true},
  createQueueVerification: {operationId: "createQueueVerification",method: "POST",path: "/v1/queues/{eventId}/verification",host: "queue",kind: "write",cookie: true},
  createReviewImage: {operationId: "createReviewImage",method: "POST",path: "/v1/review-images",host: "api",kind: "upload",cookie: true},
  createReviewReport: {operationId: "createReviewReport",method: "POST",path: "/v1/reviews/{reviewId}/reports",host: "api",kind: "write",idempotent: true,cookie: true},
  createScannerBoothAuthorization: {operationId: "createScannerBoothAuthorization",method: "POST",path: "/v1/scanner/booth-authorizations",host: "scanner-api",kind: "write",cookie: false},
  createScannerDeviceAuthorization: {operationId: "createScannerDeviceAuthorization",method: "POST",path: "/v1/scanner/device-authorizations",host: "scanner-api",kind: "write",cookie: false},
  createScannerDeviceEnrollment: {operationId: "createScannerDeviceEnrollment",method: "POST",path: "/v1/scanner/device-enrollments",host: "scanner-api",kind: "write",cookie: false},
  createScannerFlagResolution: {operationId: "createScannerFlagResolution",method: "POST",path: "/v1/scanner/flags/{flagId}/resolution",host: "scanner-api",kind: "write",cookie: false},
  createScannerInvitationTicketReissue: {operationId: "createScannerInvitationTicketReissue",method: "POST",path: "/v1/scanner/invitations/{invitationId}/ticket-reissues",host: "scanner-api",kind: "write",cookie: false},
  createScannerPaperExchange: {operationId: "createScannerPaperExchange",method: "POST",path: "/v1/scanner/paper-exchange",host: "scanner-api",kind: "write",idempotent: true,cookie: false},
  createScannerPaperExchangeLookup: {operationId: "createScannerPaperExchangeLookup",method: "POST",path: "/v1/scanner/paper-exchange/lookups",host: "scanner-api",kind: "write",cookie: false},
  createScannerPaperExchangeReissue: {operationId: "createScannerPaperExchangeReissue",method: "POST",path: "/v1/scanner/paper-exchange/reissues",host: "scanner-api",kind: "write",idempotent: true,cookie: false},
  createScannerScan: {operationId: "createScannerScan",method: "POST",path: "/v1/scanner/scans",host: "scanner-api",kind: "write",cookie: false},
  createScannerToken: {operationId: "createScannerToken",method: "POST",path: "/v1/scanner/token",host: "scanner-api",kind: "write",cookie: false},
  createScannerWalkupSale: {operationId: "createScannerWalkupSale",method: "POST",path: "/v1/scanner/walkup-sales",host: "scanner-api",kind: "write",idempotent: true,cookie: false},
  createScannerWalkupSaleTicketReissue: {operationId: "createScannerWalkupSaleTicketReissue",method: "POST",path: "/v1/scanner/walkup-sales/{saleId}/ticket-reissues",host: "scanner-api",kind: "write",idempotent: true,cookie: false},
  createShopCancellationAccount: {operationId: "createShopCancellationAccount",method: "POST",path: "/v1/shop/orders/{orderId}/cancellations/{cancellationId}/account",host: "api",kind: "write",idempotent: true,cookie: true},
  createShopOrder: {operationId: "createShopOrder",method: "POST",path: "/v1/shop/orders",host: "api",kind: "write",idempotent: true,cookie: true},
  createShopOrderCancellation: {operationId: "createShopOrderCancellation",method: "POST",path: "/v1/shop/orders/{orderId}/cancellations",host: "api",kind: "write",idempotent: true,cookie: true},
  createShopOrderPayment: {operationId: "createShopOrderPayment",method: "POST",path: "/v1/shop/orders/{orderId}/payments",host: "api",kind: "write",idempotent: true,cookie: true},
  createShopOrderPaymentAcceptance: {operationId: "createShopOrderPaymentAcceptance",method: "POST",path: "/v1/shop/orders/{orderId}/payment-acceptance",host: "api",kind: "write",idempotent: true,cookie: true},
  createShopOrderReturn: {operationId: "createShopOrderReturn",method: "POST",path: "/v1/shop/orders/{orderId}/returns",host: "api",kind: "write",idempotent: true,cookie: true},
  createStaffIdentityAccessToken: {operationId: "createStaffIdentityAccessToken",method: "POST",path: "/v1/staff/identity/access-tokens",host: "staff",kind: "write",cookie: true},
  createStaffInvitationAcceptance: {operationId: "createStaffInvitationAcceptance",method: "POST",path: "/v1/staff-invitation-acceptances",host: "staff",kind: "write",cookie: true},
  createStaffInvitationLookup: {operationId: "createStaffInvitationLookup",method: "POST",path: "/v1/staff-invitation-lookups",host: "staff",kind: "write",cookie: true},
  createStaffInvitationRejection: {operationId: "createStaffInvitationRejection",method: "POST",path: "/v1/staff-invitation-rejections",host: "staff",kind: "write",cookie: true},
  createSubscriptionOptOut: {operationId: "createSubscriptionOptOut",method: "POST",path: "/v1/subscription-opt-outs/{optOutToken}",host: "api",kind: "write",cookie: false},
  createTicketAddon: {operationId: "createTicketAddon",method: "POST",path: "/v1/tickets/{ticketId}/addons",host: "api",kind: "write",idempotent: true,cookie: true},
  createTicketBoothRequest: {operationId: "createTicketBoothRequest",method: "POST",path: "/v1/tickets/{ticketId}/booth-requests",host: "api",kind: "write",cookie: true},
  createTicketCancellation: {operationId: "createTicketCancellation",method: "POST",path: "/v1/tickets/{ticketId}/cancellation",host: "api",kind: "write",idempotent: true,cookie: true},
  createTicketCancellations: {operationId: "createTicketCancellations",method: "POST",path: "/v1/ticket-cancellations",host: "api",kind: "write",idempotent: true,cookie: true},
  createTicketDeviceKey: {operationId: "createTicketDeviceKey",method: "POST",path: "/v1/tickets/{ticketId}/device-keys",host: "api",kind: "write",cookie: true},
  createTicketReturn: {operationId: "createTicketReturn",method: "POST",path: "/v1/tickets/{ticketId}/returns",host: "api",kind: "write",idempotent: true,cookie: true},
  createTicketTransfer: {operationId: "createTicketTransfer",method: "POST",path: "/v1/tickets/{ticketId}/transfers",host: "api",kind: "write",idempotent: true,cookie: true},
  createTransferAcceptance: {operationId: "createTransferAcceptance",method: "POST",path: "/v1/transfers/{offerId}/acceptance",host: "api",kind: "write",idempotent: true,cookie: true},
  createTransferRecipientLookup: {operationId: "createTransferRecipientLookup",method: "POST",path: "/v1/transfer-recipient-lookups",host: "api",kind: "write",cookie: true},
  createTransferRejection: {operationId: "createTransferRejection",method: "POST",path: "/v1/transfers/{offerId}/rejection",host: "api",kind: "write",idempotent: true,cookie: true},
  createTransferWithdrawal: {operationId: "createTransferWithdrawal",method: "POST",path: "/v1/transfers/{offerId}/withdrawal",host: "api",kind: "write",idempotent: true,cookie: true},
  deleteAdmissionDevice: {operationId: "deleteAdmissionDevice",method: "DELETE",path: "/v1/admission-devices/{deviceId}",host: "api",kind: "write",cookie: true},
  deleteEventPurchaseSession: {operationId: "deleteEventPurchaseSession",method: "DELETE",path: "/v1/events/{eventId}/purchase-session",host: "api",kind: "write",cookie: true,purchaseSigned: true},
  deleteEventSubscriptions: {operationId: "deleteEventSubscriptions",method: "DELETE",path: "/v1/events/{eventId}/subscriptions",host: "api",kind: "write",cookie: true,query: ["kind"]},
  deleteHold: {operationId: "deleteHold",method: "DELETE",path: "/v1/holds/{holdId}",host: "api",kind: "write",cookie: true,purchaseSigned: true},
  deleteIdentityAccount: {operationId: "deleteIdentityAccount",method: "DELETE",path: "/v1/identity/account",host: "api",kind: "write",cookie: true},
  deleteIdentityConsent: {operationId: "deleteIdentityConsent",method: "DELETE",path: "/v1/identity/consents/{kind}",host: "api",kind: "write",cookie: true},
  deleteIdentityProvider: {operationId: "deleteIdentityProvider",method: "DELETE",path: "/v1/identity/providers/{provider}",host: "api",kind: "write",cookie: true},
  deleteIdentityScannerSession: {operationId: "deleteIdentityScannerSession",method: "DELETE",path: "/v1/identity/scanner-sessions/{sessionId}",host: "staff",kind: "write",cookie: true},
  deleteIdentitySession: {operationId: "deleteIdentitySession",method: "DELETE",path: "/v1/identity/sessions/{sessionId}",host: "api",kind: "write",cookie: true},
  deleteMyOpsAuthSession: {operationId: "deleteMyOpsAuthSession",method: "DELETE",path: "/v1/ops/auth/sessions/me",host: "ops-api",kind: "write",cookie: true},
  deleteMyPartnerAuthSession: {operationId: "deleteMyPartnerAuthSession",method: "DELETE",path: "/v1/partner/auth/sessions/me",host: "partner-api",kind: "write",cookie: true},
  deleteMyQueueEntry: {operationId: "deleteMyQueueEntry",method: "DELETE",path: "/v1/queues/{eventId}/entries/me",host: "queue",kind: "write",cookie: true},
  deleteMyQueueLobbyParticipant: {operationId: "deleteMyQueueLobbyParticipant",method: "DELETE",path: "/v1/queues/{eventId}/lobby-participants/me",host: "queue",kind: "write",cookie: true},
  deleteOpsAdminAccountDesignation: {operationId: "deleteOpsAdminAccountDesignation",method: "DELETE",path: "/v1/ops/admin-accounts/{adminAccountId}/designations/{kind}",host: "ops-api",kind: "write",cookie: true},
  deleteOpsAdminAccountSession: {operationId: "deleteOpsAdminAccountSession",method: "DELETE",path: "/v1/ops/admin-accounts/{adminAccountId}/sessions/{sessionId}",host: "ops-api",kind: "write",cookie: true},
  deleteOpsAdminAccountSessions: {operationId: "deleteOpsAdminAccountSessions",method: "DELETE",path: "/v1/ops/admin-accounts/{adminAccountId}/sessions",host: "ops-api",kind: "write",cookie: true},
  deleteOpsAnalysisPin: {operationId: "deleteOpsAnalysisPin",method: "DELETE",path: "/v1/ops/analysis-pins/{pinId}",host: "ops-api",kind: "write",cookie: true},
  deleteOpsAuthPasskey: {operationId: "deleteOpsAuthPasskey",method: "DELETE",path: "/v1/ops/auth/passkeys/{passkeyId}",host: "ops-api",kind: "write",cookie: true},
  deleteOpsAuthSession: {operationId: "deleteOpsAuthSession",method: "DELETE",path: "/v1/ops/auth/sessions/{sessionId}",host: "ops-api",kind: "write",cookie: true},
  deletePartnerAuthPasskey: {operationId: "deletePartnerAuthPasskey",method: "DELETE",path: "/v1/partner/auth/passkeys/{passkeyId}",host: "partner-api",kind: "write",cookie: true},
  deletePartnerAuthSession: {operationId: "deletePartnerAuthSession",method: "DELETE",path: "/v1/partner/auth/sessions/{sessionId}",host: "partner-api",kind: "write",cookie: true},
  deletePartnerDraft: {operationId: "deletePartnerDraft",method: "DELETE",path: "/v1/partner/drafts/{draftId}",host: "partner-api",kind: "write",cookie: true},
  deletePartnerEvent: {operationId: "deletePartnerEvent",method: "DELETE",path: "/v1/partner/events/{eventId}",host: "partner-api",kind: "write",cookie: true},
  deletePartnerEventDevicePlacement: {operationId: "deletePartnerEventDevicePlacement",method: "DELETE",path: "/v1/partner/events/{eventId}/device-placements/{deviceId}",host: "partner-api",kind: "write",cookie: true,ifMatch: true},
  deletePartnerProductImage: {operationId: "deletePartnerProductImage",method: "DELETE",path: "/v1/partner/products/{productId}/image",host: "partner-api",kind: "write",cookie: true,ifMatch: true},
  deletePartnerProduction: {operationId: "deletePartnerProduction",method: "DELETE",path: "/v1/partner/productions/{productionId}",host: "partner-api",kind: "write",cookie: true},
  deletePartnerProductionImage: {operationId: "deletePartnerProductionImage",method: "DELETE",path: "/v1/partner/productions/{productionId}/images/{imageId}",host: "partner-api",kind: "write",cookie: true},
  deletePartnerProductionSaleReview: {operationId: "deletePartnerProductionSaleReview",method: "DELETE",path: "/v1/partner/productions/{productionId}/sale-review",host: "partner-api",kind: "write",cookie: true},
  deletePartnerSaleEligibilityList: {operationId: "deletePartnerSaleEligibilityList",method: "DELETE",path: "/v1/partner/productions/{productionId}/sale-eligibility-lists/{listKey}",host: "partner-api",kind: "write",cookie: true},
  deletePartnerStaff: {operationId: "deletePartnerStaff",method: "DELETE",path: "/v1/partner/staff/{assignmentId}",host: "partner-api",kind: "write",cookie: true},
  deleteProductionWish: {operationId: "deleteProductionWish",method: "DELETE",path: "/v1/productions/{productionId}/wish",host: "api",kind: "write",cookie: true},
  deletePushSubscription: {operationId: "deletePushSubscription",method: "DELETE",path: "/v1/push-subscriptions/{subscriptionKey}",host: "api",kind: "write",cookie: true},
  deleteReview: {operationId: "deleteReview",method: "DELETE",path: "/v1/reviews/{reviewId}",host: "api",kind: "write",cookie: true},
  deleteScannerSession: {operationId: "deleteScannerSession",method: "DELETE",path: "/v1/scanner/sessions/{sessionId}",host: "scanner-api",kind: "write",cookie: false},
  deleteScannerWalkupSale: {operationId: "deleteScannerWalkupSale",method: "DELETE",path: "/v1/scanner/walkup-sales/{saleId}",host: "scanner-api",kind: "write",cookie: false},
  getAppeal: {operationId: "getAppeal",method: "GET",path: "/v1/appeals/{appealId}",host: "api",kind: "read",cookie: true},
  getCancellation: {operationId: "getCancellation",method: "GET",path: "/v1/cancellations/{cancellationId}",host: "api",kind: "read",cookie: true},
  getCompensation: {operationId: "getCompensation",method: "GET",path: "/v1/compensations/{compensationId}",host: "api",kind: "read",cookie: true},
  getEvent: {operationId: "getEvent",method: "GET",path: "/v1/events/{eventId}",host: "api",kind: "read",cookie: false},
  getEventReviewEligibility: {operationId: "getEventReviewEligibility",method: "GET",path: "/v1/events/{eventId}/review-eligibility",host: "api",kind: "read",cookie: true},
  getEventReviewSummary: {operationId: "getEventReviewSummary",method: "GET",path: "/v1/events/{eventId}/review-summary",host: "api",kind: "read",cookie: false},
  getEventSeatmapLayout: {operationId: "getEventSeatmapLayout",method: "GET",path: "/v1/events/{eventId}/seatmap-layouts/{layoutVersion}.json",host: "www",kind: "read",cookie: false},
  getEventSeatmapSnapshot: {operationId: "getEventSeatmapSnapshot",method: "GET",path: "/v1/events/{eventId}/seatmap-snapshot",host: "api",kind: "read",cookie: true,query: ["section"]},
  getFanSaleEligibility: {operationId: "getFanSaleEligibility",method: "GET",path: "/v1/events/{eventId}/sale-eligibility",host: "api",kind: "read",cookie: true},
  getHold: {operationId: "getHold",method: "GET",path: "/v1/holds/{holdId}",host: "api",kind: "read",cookie: true},
  getHome: {operationId: "getHome",method: "GET",path: "/v1/home",host: "api",kind: "read",cookie: false},
  getHomeRankings: {operationId: "getHomeRankings",method: "GET",path: "/v1/home/rankings.json",host: "www",kind: "read",cookie: false},
  getIdentityLinkProposal: {operationId: "getIdentityLinkProposal",method: "GET",path: "/v1/identity/link-proposals/{proposalId}",host: "www",kind: "read",cookie: true},
  getIdentityMe: {operationId: "getIdentityMe",method: "GET",path: "/v1/identity/me",host: "api",kind: "read",cookie: true},
  getIdentityMergeProposal: {operationId: "getIdentityMergeProposal",method: "GET",path: "/v1/identity/merge-proposals/{proposalId}",host: "api",kind: "read",cookie: true},
  getIdentityProfile: {operationId: "getIdentityProfile",method: "GET",path: "/v1/identity/profile",host: "api",kind: "read",cookie: true},
  getIdentityProviders: {operationId: "getIdentityProviders",method: "GET",path: "/v1/identity/providers",host: "api",kind: "read",cookie: true},
  getIdentityScannerSessions: {operationId: "getIdentityScannerSessions",method: "GET",path: "/v1/identity/scanner-sessions",host: "staff",kind: "read",cookie: true},
  getIdentitySessions: {operationId: "getIdentitySessions",method: "GET",path: "/v1/identity/sessions",host: "api",kind: "read",cookie: true},
  getIdentityVerificationResult: {operationId: "getIdentityVerificationResult",method: "GET",path: "/v1/identity/verifications/{verificationId}/result",host: "api",kind: "read",cookie: true},
  getInquiry: {operationId: "getInquiry",method: "GET",path: "/v1/inquiries/{inquiryId}",host: "api",kind: "read",cookie: true},
  getMyBookingRestriction: {operationId: "getMyBookingRestriction",method: "GET",path: "/v1/booking-restrictions/me",host: "api",kind: "read",cookie: true},
  getMyOpsAuthSession: {operationId: "getMyOpsAuthSession",method: "GET",path: "/v1/ops/auth/sessions/me",host: "ops-api",kind: "read",cookie: true},
  getMyPartnerAuthSession: {operationId: "getMyPartnerAuthSession",method: "GET",path: "/v1/partner/auth/sessions/me",host: "partner-api",kind: "read",cookie: true},
  getNotificationUnreadCount: {operationId: "getNotificationUnreadCount",method: "GET",path: "/v1/notification-unread-count",host: "api",kind: "read",cookie: true},
  getOpsAdminAccount: {operationId: "getOpsAdminAccount",method: "GET",path: "/v1/ops/admin-accounts/{adminAccountId}",host: "ops-api",kind: "read",cookie: true},
  getOpsAnalysisAssistant: {operationId: "getOpsAnalysisAssistant",method: "GET",path: "/v1/ops/analysis-assistant",host: "ops-api",kind: "read",cookie: true},
  getOpsAnalysisConversation: {operationId: "getOpsAnalysisConversation",method: "GET",path: "/v1/ops/analysis-conversations/{conversationId}",host: "ops-api",kind: "read",cookie: true},
  getOpsAnalysisQuestion: {operationId: "getOpsAnalysisQuestion",method: "GET",path: "/v1/ops/analysis-questions/{questionId}",host: "ops-api",kind: "read",cookie: true},
  getOpsAnalysisReview: {operationId: "getOpsAnalysisReview",method: "GET",path: "/v1/ops/analysis-reviews/{questionId}",host: "ops-api",kind: "read",cookie: true},
  getOpsAnalysisSettings: {operationId: "getOpsAnalysisSettings",method: "GET",path: "/v1/ops/analysis-settings",host: "ops-api",kind: "read",cookie: true},
  getOpsApprovalRequest: {operationId: "getOpsApprovalRequest",method: "GET",path: "/v1/ops/approval-requests/{approvalId}",host: "ops-api",kind: "read",cookie: true},
  getOpsAuditAnchor: {operationId: "getOpsAuditAnchor",method: "GET",path: "/v1/ops/audit-anchors/{checkpointId}",host: "ops-api",kind: "read",cookie: false},
  getOpsAuditAnchorVerification: {operationId: "getOpsAuditAnchorVerification",method: "GET",path: "/v1/ops/audit-anchors/{checkpointId}/verification",host: "ops-api",kind: "read",cookie: false},
  getOpsAuditCheckpoint: {operationId: "getOpsAuditCheckpoint",method: "GET",path: "/v1/ops/audit-checkpoints/{checkpointId}",host: "ops-api",kind: "read",cookie: true},
  getOpsAuditCheckpointVerification: {operationId: "getOpsAuditCheckpointVerification",method: "GET",path: "/v1/ops/audit-checkpoints/{checkpointId}/verification",host: "ops-api",kind: "read",cookie: true},
  getOpsAuthPasskeys: {operationId: "getOpsAuthPasskeys",method: "GET",path: "/v1/ops/auth/passkeys",host: "ops-api",kind: "read",cookie: true},
  getOpsAuthSecuritySettings: {operationId: "getOpsAuthSecuritySettings",method: "GET",path: "/v1/ops/auth/security-settings",host: "ops-api",kind: "read",cookie: true},
  getOpsAuthSessions: {operationId: "getOpsAuthSessions",method: "GET",path: "/v1/ops/auth/sessions",host: "ops-api",kind: "read",cookie: true},
  getOpsCase: {operationId: "getOpsCase",method: "GET",path: "/v1/ops/cases/{caseId}",host: "ops-api",kind: "read",cookie: true},
  getOpsCommand: {operationId: "getOpsCommand",method: "GET",path: "/v1/ops/commands/{commandId}",host: "ops-api",kind: "read",cookie: true},
  getOpsCommandPostReview: {operationId: "getOpsCommandPostReview",method: "GET",path: "/v1/ops/commands/{commandId}/post-review",host: "ops-api",kind: "read",cookie: true},
  getOpsComplianceAccessFindingEvidence: {operationId: "getOpsComplianceAccessFindingEvidence",method: "GET",path: "/v1/ops/compliance/access-findings/{findingId}/evidence",host: "ops-api",kind: "read",cookie: true},
  getOpsComplianceAccessReviewSummary: {operationId: "getOpsComplianceAccessReviewSummary",method: "GET",path: "/v1/ops/compliance/access-reviews/{reviewId}/summary",host: "ops-api",kind: "read",cookie: true},
  getOpsComplianceDataRequest: {operationId: "getOpsComplianceDataRequest",method: "GET",path: "/v1/ops/compliance/data-requests/{requestId}",host: "ops-api",kind: "read",cookie: true},
  getOpsComplianceDocument: {operationId: "getOpsComplianceDocument",method: "GET",path: "/v1/ops/compliance/documents/{documentId}",host: "ops-api",kind: "read",cookie: true},
  getOpsComplianceIncident: {operationId: "getOpsComplianceIncident",method: "GET",path: "/v1/ops/compliance/incidents/{incidentId}",host: "ops-api",kind: "read",cookie: true},
  getOpsComplianceNotice: {operationId: "getOpsComplianceNotice",method: "GET",path: "/v1/ops/compliance/notices/{noticeId}",host: "ops-api",kind: "read",cookie: true},
  getOpsDecision: {operationId: "getOpsDecision",method: "GET",path: "/v1/ops/decisions/{decisionId}",host: "ops-api",kind: "read",cookie: true},
  getOpsEventAnalysisPin: {operationId: "getOpsEventAnalysisPin",method: "GET",path: "/v1/ops/events/{eventId}/analysis-pins/{pinId}",host: "ops-api",kind: "read",cookie: true},
  getOpsEventBotReview: {operationId: "getOpsEventBotReview",method: "GET",path: "/v1/ops/events/{eventId}/bot-review",host: "ops-api",kind: "read",cookie: true,query: ["reviewKind"]},
  getOpsEventCancellation: {operationId: "getOpsEventCancellation",method: "GET",path: "/v1/ops/event-cancellations/{requestId}",host: "ops-api",kind: "read",cookie: true},
  getOpsEventDemandForecast: {operationId: "getOpsEventDemandForecast",method: "GET",path: "/v1/ops/events/{eventId}/demand-forecast",host: "ops-api",kind: "read",cookie: true},
  getOpsEventFraudOverview: {operationId: "getOpsEventFraudOverview",method: "GET",path: "/v1/ops/events/{eventId}/fraud-overview",host: "ops-api",kind: "read",cookie: true},
  getOpsEventGateStatus: {operationId: "getOpsEventGateStatus",method: "GET",path: "/v1/ops/events/{eventId}/gate-status",host: "ops-api",kind: "read",cookie: true},
  getOpsEventLive: {operationId: "getOpsEventLive",method: "GET",path: "/v1/ops/events/{eventId}/live",host: "ops-api",kind: "read",cookie: true,sse: true,query: ["widgets"]},
  getOpsEventReadiness: {operationId: "getOpsEventReadiness",method: "GET",path: "/v1/ops/events/{eventId}/readiness",host: "ops-api",kind: "read",cookie: true},
  getOpsEventReport: {operationId: "getOpsEventReport",method: "GET",path: "/v1/ops/events/{eventId}/reports/{stage}",host: "ops-api",kind: "read",cookie: true},
  getOpsEventReports: {operationId: "getOpsEventReports",method: "GET",path: "/v1/ops/events/{eventId}/reports",host: "ops-api",kind: "read",cookie: true},
  getOpsEvidenceBundle: {operationId: "getOpsEvidenceBundle",method: "GET",path: "/v1/ops/evidence-bundles/{bundleId}",host: "ops-api",kind: "read",cookie: true},
  getOpsExternalPostCapture: {operationId: "getOpsExternalPostCapture",method: "GET",path: "/v1/ops/external-posts/{postId}/capture",host: "ops-api",kind: "read",cookie: true},
  getOpsFan: {operationId: "getOpsFan",method: "GET",path: "/v1/ops/fans/{accountId}",host: "ops-api",kind: "read",cookie: true},
  getOpsFanOrderRefundBasis: {operationId: "getOpsFanOrderRefundBasis",method: "GET",path: "/v1/ops/fans/{accountId}/refund-bases/{orderId}",host: "ops-api",kind: "read",cookie: true},
  getOpsFraudCase: {operationId: "getOpsFraudCase",method: "GET",path: "/v1/ops/fraud-cases/{caseId}",host: "ops-api",kind: "read",cookie: true},
  getOpsFraudCaseGraph: {operationId: "getOpsFraudCaseGraph",method: "GET",path: "/v1/ops/fraud-cases/{caseId}/graph",host: "ops-api",kind: "read",cookie: true},
  getOpsFraudCaseJourneys: {operationId: "getOpsFraudCaseJourneys",method: "GET",path: "/v1/ops/fraud-cases/{caseId}/journeys",host: "ops-api",kind: "read",cookie: true,query: ["accountId"]},
  getOpsFraudCaseStepTimes: {operationId: "getOpsFraudCaseStepTimes",method: "GET",path: "/v1/ops/fraud-cases/{caseId}/step-times",host: "ops-api",kind: "read",cookie: true},
  getOpsFraudCluster: {operationId: "getOpsFraudCluster",method: "GET",path: "/v1/ops/fraud-clusters/{clusterId}",host: "ops-api",kind: "read",cookie: true},
  getOpsHomeLayout: {operationId: "getOpsHomeLayout",method: "GET",path: "/v1/ops/home-layout",host: "ops-api",kind: "read",cookie: true},
  getOpsIncidentPostmortem: {operationId: "getOpsIncidentPostmortem",method: "GET",path: "/v1/ops/incidents/{incidentId}/postmortem",host: "ops-api",kind: "read",cookie: true},
  getOpsLive: {operationId: "getOpsLive",method: "GET",path: "/v1/ops/live",host: "ops-api",kind: "read",cookie: true,sse: true,query: ["eventId","screen"]},
  getOpsNotificationTemplate: {operationId: "getOpsNotificationTemplate",method: "GET",path: "/v1/ops/notification-templates/{templateId}",host: "ops-api",kind: "read",cookie: true},
  getOpsOrderTrail: {operationId: "getOpsOrderTrail",method: "GET",path: "/v1/ops/order-trails/{orderRef}",host: "ops-api",kind: "read",cookie: true},
  getOpsPaperTicket: {operationId: "getOpsPaperTicket",method: "GET",path: "/v1/ops/paper-tickets/{ticketId}",host: "ops-api",kind: "read",cookie: true},
  getOpsPaymentToolPgLookup: {operationId: "getOpsPaymentToolPgLookup",method: "GET",path: "/v1/ops/payment-tools/pg-lookups",host: "ops-api",kind: "read",cookie: true,cache: "no-store",query: ["orderId","paymentId"]},
  getOpsPayoutBatch: {operationId: "getOpsPayoutBatch",method: "GET",path: "/v1/ops/payout-batches/{batchId}",host: "ops-api",kind: "read",cookie: true},
  getOpsPromoter: {operationId: "getOpsPromoter",method: "GET",path: "/v1/ops/promoters/{promoterId}",host: "ops-api",kind: "read",cookie: true},
  getOpsProvisionStatistics: {operationId: "getOpsProvisionStatistics",method: "GET",path: "/v1/ops/compliance/provision-statistics/{halfYear}",host: "ops-api",kind: "read",cookie: true},
  getOpsReview: {operationId: "getOpsReview",method: "GET",path: "/v1/ops/reviews/{reviewId}",host: "ops-api",kind: "read",cookie: true},
  getOpsSaleReview: {operationId: "getOpsSaleReview",method: "GET",path: "/v1/ops/sale-reviews/{productionId}",host: "ops-api",kind: "read",cookie: true},
  getOpsSettlementApprovalBrief: {operationId: "getOpsSettlementApprovalBrief",method: "GET",path: "/v1/ops/settlements/{statementId}/approval-brief",host: "ops-api",kind: "read",cookie: true,cache: "no-store"},
  getOpsSettlementCaseCounts: {operationId: "getOpsSettlementCaseCounts",method: "GET",path: "/v1/ops/settlement-case-counts",host: "ops-api",kind: "read",cookie: true},
  getOpsWidget: {operationId: "getOpsWidget",method: "GET",path: "/v1/ops/widgets/{widgetKey}",host: "ops-api",kind: "read",cookie: true,query: ["eventId","from","to"]},
  getOrder: {operationId: "getOrder",method: "GET",path: "/v1/orders/{orderId}",host: "api",kind: "read",cookie: true},
  getOrderPaymentStatus: {operationId: "getOrderPaymentStatus",method: "GET",path: "/v1/orders/{orderId}/payment-status",host: "api",kind: "longpoll",cookie: true},
  getPartnerAuthPasskeys: {operationId: "getPartnerAuthPasskeys",method: "GET",path: "/v1/partner/auth/passkeys",host: "partner-api",kind: "read",cookie: true},
  getPartnerAuthSecuritySettings: {operationId: "getPartnerAuthSecuritySettings",method: "GET",path: "/v1/partner/auth/security-settings",host: "partner-api",kind: "read",cookie: true},
  getPartnerAuthSessions: {operationId: "getPartnerAuthSessions",method: "GET",path: "/v1/partner/auth/sessions",host: "partner-api",kind: "read",cookie: true},
  getPartnerDraft: {operationId: "getPartnerDraft",method: "GET",path: "/v1/partner/drafts/{draftId}",host: "partner-api",kind: "read",cookie: true},
  getPartnerDraftImage: {operationId: "getPartnerDraftImage",method: "GET",path: "/v1/partner/drafts/{draftId}/images/{imageKey}",host: "partner-api",kind: "read",cookie: true},
  getPartnerEventBoxOffice: {operationId: "getPartnerEventBoxOffice",method: "GET",path: "/v1/partner/events/{eventId}/box-office",host: "partner-api",kind: "read",cookie: true},
  getPartnerEventCancellation: {operationId: "getPartnerEventCancellation",method: "GET",path: "/v1/partner/events/{eventId}/cancellation",host: "partner-api",kind: "read",cookie: true},
  getPartnerEventCompensationSummary: {operationId: "getPartnerEventCompensationSummary",method: "GET",path: "/v1/partner/events/{eventId}/settlement-compensation",host: "partner-api",kind: "read",cookie: true},
  getPartnerEventDailySales: {operationId: "getPartnerEventDailySales",method: "GET",path: "/v1/partner/events/{eventId}/daily-sales",host: "partner-api",kind: "read",cookie: true,query: ["from","to"]},
  getPartnerEventFraudReport: {operationId: "getPartnerEventFraudReport",method: "GET",path: "/v1/partner/events/{eventId}/fraud-report",host: "partner-api",kind: "read",cookie: true},
  getPartnerEventGateStatus: {operationId: "getPartnerEventGateStatus",method: "GET",path: "/v1/partner/events/{eventId}/gate-status",host: "partner-api",kind: "read",cookie: true},
  getPartnerEventLiveSnapshot: {operationId: "getPartnerEventLiveSnapshot",method: "GET",path: "/v1/partner/events/{eventId}/live-snapshot",host: "partner-api",kind: "read",cookie: true},
  getPartnerEventReport: {operationId: "getPartnerEventReport",method: "GET",path: "/v1/partner/events/{eventId}/report",host: "partner-api",kind: "read",cookie: true},
  getPartnerEventReservedSeats: {operationId: "getPartnerEventReservedSeats",method: "GET",path: "/v1/partner/events/{eventId}/reserved-seats",host: "partner-api",kind: "read",cookie: true},
  getPartnerEventSalesPace: {operationId: "getPartnerEventSalesPace",method: "GET",path: "/v1/partner/events/{eventId}/report-pace",host: "partner-api",kind: "read",cookie: true},
  getPartnerEventSettlements: {operationId: "getPartnerEventSettlements",method: "GET",path: "/v1/partner/events/{eventId}/settlements",host: "partner-api",kind: "read",cookie: true},
  getPartnerMerchOrderDelivery: {operationId: "getPartnerMerchOrderDelivery",method: "GET",path: "/v1/partner/merch-orders/{orderId}/delivery",host: "partner-api",kind: "read",cookie: true},
  getPartnerNotificationUnreadCount: {operationId: "getPartnerNotificationUnreadCount",method: "GET",path: "/v1/partner/notification-unread-count",host: "partner-api",kind: "read",cookie: true},
  getPartnerPayoutAccount: {operationId: "getPartnerPayoutAccount",method: "GET",path: "/v1/partner/payout-account",host: "partner-api",kind: "read",cookie: true},
  getPartnerProduct: {operationId: "getPartnerProduct",method: "GET",path: "/v1/partner/products/{productId}",host: "partner-api",kind: "read",cookie: true},
  getPartnerProduction: {operationId: "getPartnerProduction",method: "GET",path: "/v1/partner/productions/{productionId}",host: "partner-api",kind: "read",cookie: true},
  getPartnerProductionSaleReview: {operationId: "getPartnerProductionSaleReview",method: "GET",path: "/v1/partner/productions/{productionId}/sale-review",host: "partner-api",kind: "read",cookie: true},
  getPartnerProductionSeatmap: {operationId: "getPartnerProductionSeatmap",method: "GET",path: "/v1/partner/productions/{productionId}/seatmap",host: "partner-api",kind: "read",cookie: true,query: ["fromTemplate"]},
  getPartnerSalePolicy: {operationId: "getPartnerSalePolicy",method: "GET",path: "/v1/partner/productions/{productionId}/sale-policy",host: "partner-api",kind: "read",cookie: true},
  getPartnerSeatmapTemplate: {operationId: "getPartnerSeatmapTemplate",method: "GET",path: "/v1/partner/seatmap-templates/{templateId}",host: "partner-api",kind: "read",cookie: true},
  getPartnerSeatmapTemplates: {operationId: "getPartnerSeatmapTemplates",method: "GET",path: "/v1/partner/seatmap-templates",host: "partner-api",kind: "read",cookie: true},
  getPartnerSellerProfile: {operationId: "getPartnerSellerProfile",method: "GET",path: "/v1/partner/seller-profile",host: "partner-api",kind: "read",cookie: true},
  getPartnerTodoSummary: {operationId: "getPartnerTodoSummary",method: "GET",path: "/v1/partner/todo-summary",host: "partner-api",kind: "read",cookie: true},
  getQueueBatchResult: {operationId: "getQueueBatchResult",method: "GET",path: "/v1/queues/{eventId}/batch-results/{hashPrefix}.json",host: "queue-files",kind: "queue-file",cookie: false},
  getQueueSegmentState: {operationId: "getQueueSegmentState",method: "GET",path: "/v1/queues/{eventId}/segment-states/{segment}.json",host: "queue-files",kind: "queue-file",cookie: false,cache: "no-store"},
  getQueueShuffleProof: {operationId: "getQueueShuffleProof",method: "GET",path: "/v1/queues/{eventId}/shuffle-proof",host: "queue",kind: "read",cookie: false},
  getQueueShuffleResult: {operationId: "getQueueShuffleResult",method: "GET",path: "/v1/queues/{eventId}/shuffle-results/{hashPrefix}.json",host: "queue-files",kind: "queue-file",cookie: false},
  getQueueVerification: {operationId: "getQueueVerification",method: "GET",path: "/v1/queues/{eventId}/verification",host: "queue",kind: "read",cookie: true},
  getReview: {operationId: "getReview",method: "GET",path: "/v1/reviews/{reviewId}",host: "api",kind: "read",cookie: true},
  getScannerBoxOffice: {operationId: "getScannerBoxOffice",method: "GET",path: "/v1/scanner/box-offices/{eventId}",host: "scanner-api",kind: "read",cookie: false},
  getScannerEventChanges: {operationId: "getScannerEventChanges",method: "GET",path: "/v1/scanner/events/{eventId}/changes",host: "scanner-api",kind: "read",cookie: false,query: ["after","limit"]},
  getScannerEventDevices: {operationId: "getScannerEventDevices",method: "GET",path: "/v1/scanner/events/{eventId}/devices",host: "scanner-api",kind: "read",cookie: false},
  getScannerEventOverridePasses: {operationId: "getScannerEventOverridePasses",method: "GET",path: "/v1/scanner/events/{eventId}/override-passes",host: "scanner-api",kind: "read",cookie: false,query: ["limit"]},
  getScannerEventPackage: {operationId: "getScannerEventPackage",method: "GET",path: "/v1/scanner/events/{eventId}/package",host: "scanner-api",kind: "read",cookie: false},
  getScannerShift: {operationId: "getScannerShift",method: "GET",path: "/v1/scanner/shift",host: "scanner-api",kind: "read",cookie: false},
  getScannerWalkupSale: {operationId: "getScannerWalkupSale",method: "GET",path: "/v1/scanner/walkup-sales/{saleId}",host: "scanner-api",kind: "read",cookie: false},
  getSearchSuggestions: {operationId: "getSearchSuggestions",method: "GET",path: "/v1/search/suggestions",host: "api",kind: "read",cookie: false,query: ["q"]},
  getShopOrder: {operationId: "getShopOrder",method: "GET",path: "/v1/shop/orders/{orderId}",host: "api",kind: "read",cookie: true},
  getShopOrderPaymentStatus: {operationId: "getShopOrderPaymentStatus",method: "GET",path: "/v1/shop/orders/{orderId}/payment-status",host: "api",kind: "longpoll",cookie: true},
  getShopProduct: {operationId: "getShopProduct",method: "GET",path: "/v1/shop/products/{productId}",host: "api",kind: "read",cookie: false},
  getTicket: {operationId: "getTicket",method: "GET",path: "/v1/tickets/{ticketId}",host: "api",kind: "read",cookie: true},
  getTicketCancellationQuote: {operationId: "getTicketCancellationQuote",method: "GET",path: "/v1/tickets/{ticketId}/cancellation-quote",host: "api",kind: "read",cookie: true},
  getTransfer: {operationId: "getTransfer",method: "GET",path: "/v1/transfers/{offerId}",host: "api",kind: "read",cookie: true},
  listAdmissionDevices: {operationId: "listAdmissionDevices",method: "GET",path: "/v1/admission-devices",host: "api",kind: "read",cookie: true},
  listAppeals: {operationId: "listAppeals",method: "GET",path: "/v1/appeals",host: "api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listCompensations: {operationId: "listCompensations",method: "GET",path: "/v1/compensations",host: "api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listEventReviews: {operationId: "listEventReviews",method: "GET",path: "/v1/events/{eventId}/reviews",host: "api",kind: "read",cookie: true,query: ["cursor","limit","sort"]},
  listFraudAppealRequests: {operationId: "listFraudAppealRequests",method: "GET",path: "/v1/fraud-appeal-requests",host: "api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listInquiries: {operationId: "listInquiries",method: "GET",path: "/v1/inquiries",host: "api",kind: "read",cookie: true,query: ["limit","page","status"]},
  listNotifications: {operationId: "listNotifications",method: "GET",path: "/v1/notifications",host: "api",kind: "read",cookie: true,query: ["category","cursor","limit","unreadOnly"]},
  listOpsAdminAccountPermissionChanges: {operationId: "listOpsAdminAccountPermissionChanges",method: "GET",path: "/v1/ops/admin-accounts/{adminAccountId}/permission-changes",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listOpsAdminAccounts: {operationId: "listOpsAdminAccounts",method: "GET",path: "/v1/ops/admin-accounts",host: "ops-api",kind: "read",cookie: true,query: ["cursor","group","limit","promoterId","status"]},
  listOpsAlertRecords: {operationId: "listOpsAlertRecords",method: "GET",path: "/v1/ops/alert-records",host: "ops-api",kind: "read",cookie: true,query: ["eventId","from","to"]},
  listOpsAlerts: {operationId: "listOpsAlerts",method: "GET",path: "/v1/ops/alerts",host: "ops-api",kind: "read",cookie: true,query: ["eventId"]},
  listOpsAnalysisConversations: {operationId: "listOpsAnalysisConversations",method: "GET",path: "/v1/ops/analysis-conversations",host: "ops-api",kind: "read",cookie: true},
  listOpsAnalysisPins: {operationId: "listOpsAnalysisPins",method: "GET",path: "/v1/ops/analysis-pins",host: "ops-api",kind: "read",cookie: true},
  listOpsAnalysisReviews: {operationId: "listOpsAnalysisReviews",method: "GET",path: "/v1/ops/analysis-reviews",host: "ops-api",kind: "read",cookie: true},
  listOpsApprovalRequests: {operationId: "listOpsApprovalRequests",method: "GET",path: "/v1/ops/approval-requests",host: "ops-api",kind: "read",cookie: true,query: ["awaitingMyApproval","cursor","kind","limit","requestedByMe","status"]},
  listOpsArtists: {operationId: "listOpsArtists",method: "GET",path: "/v1/ops/artists",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit","q"]},
  listOpsAuditCheckpoints: {operationId: "listOpsAuditCheckpoints",method: "GET",path: "/v1/ops/audit-checkpoints",host: "ops-api",kind: "read",cookie: true,query: ["limit","publicOnly"]},
  listOpsAuditRecords: {operationId: "listOpsAuditRecords",method: "GET",path: "/v1/ops/audit-records",host: "ops-api",kind: "read",cookie: true,query: ["actorId","actorKind","category","cursor","from","limit","to"]},
  listOpsBookingRestrictions: {operationId: "listOpsBookingRestrictions",method: "GET",path: "/v1/ops/booking-restrictions",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listOpsCases: {operationId: "listOpsCases",method: "GET",path: "/v1/ops/cases",host: "ops-api",kind: "read",cookie: true,query: ["cursor","dueWithinDays","kind","limit","status"]},
  listOpsCommands: {operationId: "listOpsCommands",method: "GET",path: "/v1/ops/commands",host: "ops-api",kind: "read",cookie: true,query: ["cursor","eventId","limit","state","type","updatedAfter"]},
  listOpsComplianceAccessReviews: {operationId: "listOpsComplianceAccessReviews",method: "GET",path: "/v1/ops/compliance/access-reviews",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit","period"]},
  listOpsComplianceDataRequests: {operationId: "listOpsComplianceDataRequests",method: "GET",path: "/v1/ops/compliance/data-requests",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit","sort","status"]},
  listOpsComplianceIncidents: {operationId: "listOpsComplianceIncidents",method: "GET",path: "/v1/ops/compliance/incidents",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit","sort","status"]},
  listOpsComplianceNotices: {operationId: "listOpsComplianceNotices",method: "GET",path: "/v1/ops/compliance/notices",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit","sort","status"]},
  listOpsDecisions: {operationId: "listOpsDecisions",method: "GET",path: "/v1/ops/decisions",host: "ops-api",kind: "read",cookie: true,query: ["checkResult","cursor","eventId","limit","status"]},
  listOpsDownloadRecords: {operationId: "listOpsDownloadRecords",method: "GET",path: "/v1/ops/download-records",host: "ops-api",kind: "read",cookie: true,query: ["cursor","eventId","limit"]},
  listOpsEventBotReviewSamples: {operationId: "listOpsEventBotReviewSamples",method: "GET",path: "/v1/ops/events/{eventId}/bot-review-samples",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit","reviewKind","status"]},
  listOpsEventCancellations: {operationId: "listOpsEventCancellations",method: "GET",path: "/v1/ops/event-cancellations",host: "ops-api",kind: "read",cookie: true,query: ["cursor","eventId","limit","status"]},
  listOpsEventFraudRuleTrials: {operationId: "listOpsEventFraudRuleTrials",method: "GET",path: "/v1/ops/events/{eventId}/fraud-rule-trials",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listOpsEvents: {operationId: "listOpsEvents",method: "GET",path: "/v1/ops/events",host: "ops-api",kind: "read",cookie: true,cache: "no-store",query: ["limit","q"]},
  listOpsEvidenceBundles: {operationId: "listOpsEvidenceBundles",method: "GET",path: "/v1/ops/evidence-bundles",host: "ops-api",kind: "read",cookie: true,query: ["cursor","eventId","limit"]},
  listOpsExternalPosts: {operationId: "listOpsExternalPosts",method: "GET",path: "/v1/ops/external-posts",host: "ops-api",kind: "read",cookie: true,query: ["cursor","eventId","limit"]},
  listOpsFanCases: {operationId: "listOpsFanCases",method: "GET",path: "/v1/ops/fans/{accountId}/cases",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listOpsFanOrders: {operationId: "listOpsFanOrders",method: "GET",path: "/v1/ops/fans/{accountId}/orders",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listOpsFanQueueEntries: {operationId: "listOpsFanQueueEntries",method: "GET",path: "/v1/ops/fans/{accountId}/queue-entries",host: "ops-api",kind: "read",cookie: true,query: ["caseId","cursor","limit"]},
  listOpsFanTickets: {operationId: "listOpsFanTickets",method: "GET",path: "/v1/ops/fans/{accountId}/tickets",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listOpsFanTransfers: {operationId: "listOpsFanTransfers",method: "GET",path: "/v1/ops/fans/{accountId}/transfers",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listOpsFraudCaseAppeals: {operationId: "listOpsFraudCaseAppeals",method: "GET",path: "/v1/ops/fraud-cases/{caseId}/appeals",host: "ops-api",kind: "read",cookie: true},
  listOpsFraudCases: {operationId: "listOpsFraudCases",method: "GET",path: "/v1/ops/fraud-cases",host: "ops-api",kind: "read",cookie: true,query: ["cursor","eventId","limit","status"]},
  listOpsFraudClusters: {operationId: "listOpsFraudClusters",method: "GET",path: "/v1/ops/fraud-clusters",host: "ops-api",kind: "read",cookie: true,query: ["cursor","eventId","limit","sort"]},
  listOpsFraudRuleTrialClusters: {operationId: "listOpsFraudRuleTrialClusters",method: "GET",path: "/v1/ops/fraud-rule-trials/{trialId}/clusters",host: "ops-api",kind: "read",cookie: true},
  listOpsIncidents: {operationId: "listOpsIncidents",method: "GET",path: "/v1/ops/incidents",host: "ops-api",kind: "read",cookie: true,query: ["eventId"]},
  listOpsNoticeTemplates: {operationId: "listOpsNoticeTemplates",method: "GET",path: "/v1/ops/notice-templates",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit","status"]},
  listOpsNotificationDeliveries: {operationId: "listOpsNotificationDeliveries",method: "GET",path: "/v1/ops/notification-deliveries",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit","status"]},
  listOpsNotificationTemplates: {operationId: "listOpsNotificationTemplates",method: "GET",path: "/v1/ops/notification-templates",host: "ops-api",kind: "read",cookie: true,query: ["cursor","kind","limit","locale","status"]},
  listOpsPartnerNotices: {operationId: "listOpsPartnerNotices",method: "GET",path: "/v1/ops/partner-notices",host: "ops-api",kind: "read",cookie: true,query: ["cursor","eventId","limit"]},
  listOpsPayoutBatches: {operationId: "listOpsPayoutBatches",method: "GET",path: "/v1/ops/payout-batches",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit","payoutDate","pg","pgStore","status"]},
  listOpsPgCircuits: {operationId: "listOpsPgCircuits",method: "GET",path: "/v1/ops/pg-circuits",host: "ops-api",kind: "read",cookie: true},
  listOpsPlaces: {operationId: "listOpsPlaces",method: "GET",path: "/v1/ops/places",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit","q"]},
  listOpsProductionImages: {operationId: "listOpsProductionImages",method: "GET",path: "/v1/ops/productions/{productionId}/images",host: "ops-api",kind: "read",cookie: true,cache: "no-store"},
  listOpsProductions: {operationId: "listOpsProductions",method: "GET",path: "/v1/ops/productions",host: "ops-api",kind: "read",cookie: true,cache: "no-store",query: ["q"]},
  listOpsPromoterContractTerms: {operationId: "listOpsPromoterContractTerms",method: "GET",path: "/v1/ops/promoters/{promoterId}/contract-terms",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listOpsPromoterKopisReports: {operationId: "listOpsPromoterKopisReports",method: "GET",path: "/v1/ops/promoters/{promoterId}/kopis-reports",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listOpsPromoters: {operationId: "listOpsPromoters",method: "GET",path: "/v1/ops/promoters",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit","q"]},
  listOpsReceivables: {operationId: "listOpsReceivables",method: "GET",path: "/v1/ops/receivables",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit","status"]},
  listOpsRetentionHolds: {operationId: "listOpsRetentionHolds",method: "GET",path: "/v1/ops/retention-holds",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit","status","targetId","targetKind"]},
  listOpsSaleReviews: {operationId: "listOpsSaleReviews",method: "GET",path: "/v1/ops/sale-reviews",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit","promoterId","status"]},
  listOpsScannerDevices: {operationId: "listOpsScannerDevices",method: "GET",path: "/v1/ops/scanner-devices",host: "ops-api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listOpsSearchZeroResultQueries: {operationId: "listOpsSearchZeroResultQueries",method: "GET",path: "/v1/ops/search/zero-result-queries",host: "ops-api",kind: "read",cookie: true,query: ["weekStart"]},
  listOpsSettlements: {operationId: "listOpsSettlements",method: "GET",path: "/v1/ops/settlements",host: "ops-api",kind: "read",cookie: true,query: ["cursor","kind","limit","payoutDate","pg","pgStore","status"]},
  listOpsUnansweredInquiries: {operationId: "listOpsUnansweredInquiries",method: "GET",path: "/v1/ops/unanswered-inquiries",host: "ops-api",kind: "read",cookie: true,query: ["category","eventId"]},
  listOrders: {operationId: "listOrders",method: "GET",path: "/v1/orders",host: "api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listPartnerArtists: {operationId: "listPartnerArtists",method: "GET",path: "/v1/partner/artists",host: "partner-api",kind: "read",cookie: true,query: ["cursor","limit","q"]},
  listPartnerDrafts: {operationId: "listPartnerDrafts",method: "GET",path: "/v1/partner/drafts",host: "partner-api",kind: "read",cookie: true},
  listPartnerEventAttendeeExports: {operationId: "listPartnerEventAttendeeExports",method: "GET",path: "/v1/partner/events/{eventId}/attendee-exports",host: "partner-api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listPartnerEventAttendees: {operationId: "listPartnerEventAttendees",method: "GET",path: "/v1/partner/events/{eventId}/attendees",host: "partner-api",kind: "read",cookie: true,query: ["cursor","limit","orderId","tier"]},
  listPartnerEventBoxOfficeSales: {operationId: "listPartnerEventBoxOfficeSales",method: "GET",path: "/v1/partner/events/{eventId}/box-office-sales",host: "partner-api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listPartnerEventExtraOpens: {operationId: "listPartnerEventExtraOpens",method: "GET",path: "/v1/partner/events/{eventId}/extra-opens",host: "partner-api",kind: "read",cookie: true},
  listPartnerEventFlags: {operationId: "listPartnerEventFlags",method: "GET",path: "/v1/partner/events/{eventId}/flags",host: "partner-api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listPartnerEventInvitations: {operationId: "listPartnerEventInvitations",method: "GET",path: "/v1/partner/events/{eventId}/invitations",host: "partner-api",kind: "read",cookie: true},
  listPartnerEventReservableSeats: {operationId: "listPartnerEventReservableSeats",method: "GET",path: "/v1/partner/events/{eventId}/reservable-seats",host: "partner-api",kind: "read",cookie: true,query: ["sectionId"]},
  listPartnerEventStaff: {operationId: "listPartnerEventStaff",method: "GET",path: "/v1/partner/events/{eventId}/staff",host: "partner-api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listPartnerMerchOrderItems: {operationId: "listPartnerMerchOrderItems",method: "GET",path: "/v1/partner/merch-order-items",host: "partner-api",kind: "read",cookie: true,query: ["cursor","from","fulfillment","limit","orderNumber","productId","status","to"]},
  listPartnerMerchOrderStats: {operationId: "listPartnerMerchOrderStats",method: "GET",path: "/v1/partner/merch-order-stats",host: "partner-api",kind: "read",cookie: true,query: ["cursor","from","limit","linkedProductionId","to"]},
  listPartnerNotifications: {operationId: "listPartnerNotifications",method: "GET",path: "/v1/partner/notifications",host: "partner-api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listPartnerPlaces: {operationId: "listPartnerPlaces",method: "GET",path: "/v1/partner/places",host: "partner-api",kind: "read",cookie: true,query: ["cursor","limit","q"]},
  listPartnerProductSettlements: {operationId: "listPartnerProductSettlements",method: "GET",path: "/v1/partner/product-settlements",host: "partner-api",kind: "read",cookie: true,query: ["cursor","from","limit","pgStore","to"]},
  listPartnerProductions: {operationId: "listPartnerProductions",method: "GET",path: "/v1/partner/productions",host: "partner-api",kind: "read",cookie: true,query: ["cursor","from","hasApprovalHistory","limit","q","saleReview","saleStatus","to"]},
  listPartnerProducts: {operationId: "listPartnerProducts",method: "GET",path: "/v1/partner/products",host: "partner-api",kind: "read",cookie: true,query: ["cursor","limit","linkedProductionId","q","status","ticketLinked"]},
  listPartnerSaleEligibilityLists: {operationId: "listPartnerSaleEligibilityLists",method: "GET",path: "/v1/partner/productions/{productionId}/sale-eligibility-lists",host: "partner-api",kind: "read",cookie: true},
  listPartnerTeamAccounts: {operationId: "listPartnerTeamAccounts",method: "GET",path: "/v1/partner/team-accounts",host: "partner-api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listPartnerWebhookDeliveries: {operationId: "listPartnerWebhookDeliveries",method: "GET",path: "/v1/partner/webhooks/{endpointId}/deliveries",host: "partner-api",kind: "read",cookie: true,query: ["cursor","limit","status"]},
  listPartnerWebhooks: {operationId: "listPartnerWebhooks",method: "GET",path: "/v1/partner/webhooks",host: "partner-api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listReclaimAppealRequests: {operationId: "listReclaimAppealRequests",method: "GET",path: "/v1/reclaim-appeal-requests",host: "api",kind: "read",cookie: true},
  listReviews: {operationId: "listReviews",method: "GET",path: "/v1/reviews",host: "api",kind: "read",cookie: true,query: ["cursor","limit","status"]},
  listScannerBoxOfficeSeats: {operationId: "listScannerBoxOfficeSeats",method: "GET",path: "/v1/scanner/box-offices/{eventId}/seats",host: "scanner-api",kind: "read",cookie: false},
  listScannerEventFlags: {operationId: "listScannerEventFlags",method: "GET",path: "/v1/scanner/events/{eventId}/flags",host: "scanner-api",kind: "read",cookie: false,query: ["cursor","limit"]},
  listScannerInvitationTickets: {operationId: "listScannerInvitationTickets",method: "GET",path: "/v1/scanner/invitations/{invitationId}/tickets",host: "scanner-api",kind: "read",cookie: false},
  listScannerInvitations: {operationId: "listScannerInvitations",method: "GET",path: "/v1/scanner/invitations",host: "scanner-api",kind: "read",cookie: false},
  listScannerWalkupSaleTickets: {operationId: "listScannerWalkupSaleTickets",method: "GET",path: "/v1/scanner/walkup-sales/{saleId}/tickets",host: "scanner-api",kind: "read",cookie: false},
  listScannerWalkupSales: {operationId: "listScannerWalkupSales",method: "GET",path: "/v1/scanner/walkup-sales",host: "scanner-api",kind: "read",cookie: false,query: ["status"]},
  listSearchResults: {operationId: "listSearchResults",method: "GET",path: "/v1/search",host: "api",kind: "read",cookie: false,query: ["artistId","dateFrom","dateTo","genre","includePast","limit","noConvert","page","placeId","q","sort","status"]},
  listShopOrders: {operationId: "listShopOrders",method: "GET",path: "/v1/shop/orders",host: "api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listShopProducts: {operationId: "listShopProducts",method: "GET",path: "/v1/shop/products",host: "api",kind: "read",cookie: false,query: ["cursor","limit","linkedEventId","type"]},
  listStaffAssignments: {operationId: "listStaffAssignments",method: "GET",path: "/v1/staff-assignments",host: "staff",kind: "read",cookie: true,query: ["cursor","limit"]},
  listSubscriptions: {operationId: "listSubscriptions",method: "GET",path: "/v1/subscriptions",host: "api",kind: "read",cookie: true,query: ["cursor","eventIds","limit"]},
  listTicketAddons: {operationId: "listTicketAddons",method: "GET",path: "/v1/tickets/{ticketId}/addons",host: "api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listTickets: {operationId: "listTickets",method: "GET",path: "/v1/tickets",host: "api",kind: "read",cookie: true,query: ["cursor","limit"]},
  listTransfers: {operationId: "listTransfers",method: "GET",path: "/v1/transfers",host: "api",kind: "read",cookie: true,query: ["cursor","limit","status"]},
  listWishes: {operationId: "listWishes",method: "GET",path: "/v1/wishes",host: "api",kind: "read",cookie: true,query: ["cursor","limit","productionIds"]},
  putEventPurchaseSessionPresence: {operationId: "putEventPurchaseSessionPresence",method: "PUT",path: "/v1/events/{eventId}/purchase-session",host: "api",kind: "write",cookie: true,purchaseSigned: true},
  putIdentityConsent: {operationId: "putIdentityConsent",method: "PUT",path: "/v1/identity/consents/{kind}",host: "api",kind: "write",cookie: true},
  putIdentityHumanCheckConsent: {operationId: "putIdentityHumanCheckConsent",method: "PUT",path: "/v1/identity/human-check-consent",host: "api",kind: "write",cookie: true},
  putOpsAdminAccountRole: {operationId: "putOpsAdminAccountRole",method: "PUT",path: "/v1/ops/admin-accounts/{adminAccountId}/role",host: "ops-api",kind: "write",cookie: true,ifMatch: true},
  putOpsAnalysisExpectedAnswer: {operationId: "putOpsAnalysisExpectedAnswer",method: "PUT",path: "/v1/ops/analysis-reviews/{questionId}/expected-answer",host: "ops-api",kind: "write",cookie: true},
  putOpsAnalysisFeedback: {operationId: "putOpsAnalysisFeedback",method: "PUT",path: "/v1/ops/analysis-questions/{questionId}/feedback",host: "ops-api",kind: "write",cookie: true},
  putOpsAnalysisVerdict: {operationId: "putOpsAnalysisVerdict",method: "PUT",path: "/v1/ops/analysis-reviews/{questionId}/verdict",host: "ops-api",kind: "write",cookie: true},
  putOpsArtistAliases: {operationId: "putOpsArtistAliases",method: "PUT",path: "/v1/ops/artists/{artistId}/aliases",host: "ops-api",kind: "write",cookie: true,ifMatch: true},
  putOpsCaseInquiryHold: {operationId: "putOpsCaseInquiryHold",method: "PUT",path: "/v1/ops/cases/{caseId}/inquiry-hold",host: "ops-api",kind: "write",cookie: true,ifMatch: true},
  putOpsHomeLayout: {operationId: "putOpsHomeLayout",method: "PUT",path: "/v1/ops/home-layout",host: "ops-api",kind: "write",cookie: true,ifMatch: true},
  putOpsPlaceAliases: {operationId: "putOpsPlaceAliases",method: "PUT",path: "/v1/ops/places/{placeId}/aliases",host: "ops-api",kind: "write",cookie: true,ifMatch: true},
  putOpsProductionAliases: {operationId: "putOpsProductionAliases",method: "PUT",path: "/v1/ops/productions/{productionId}/aliases",host: "ops-api",kind: "write",cookie: true,ifMatch: true},
  putPartnerDraft: {operationId: "putPartnerDraft",method: "PUT",path: "/v1/partner/drafts/{draftId}",host: "partner-api",kind: "write",cookie: true,ifMatch: true},
  putPartnerDraftImage: {operationId: "putPartnerDraftImage",method: "PUT",path: "/v1/partner/drafts/{draftId}/images/{imageKey}",host: "partner-api",kind: "upload",cookie: true},
  putPartnerEventBoxOffice: {operationId: "putPartnerEventBoxOffice",method: "PUT",path: "/v1/partner/events/{eventId}/box-office",host: "partner-api",kind: "write",cookie: true},
  putPartnerEventDevicePlacement: {operationId: "putPartnerEventDevicePlacement",method: "PUT",path: "/v1/partner/events/{eventId}/device-placements/{deviceId}",host: "partner-api",kind: "write",cookie: true,ifMatch: true},
  putPartnerEventEntryPolicy: {operationId: "putPartnerEventEntryPolicy",method: "PUT",path: "/v1/partner/events/{eventId}/entry-policy",host: "partner-api",kind: "write",cookie: true,ifMatch: true},
  putPartnerEventReservedSeatSchedule: {operationId: "putPartnerEventReservedSeatSchedule",method: "PUT",path: "/v1/partner/events/{eventId}/reserved-seat-schedule",host: "partner-api",kind: "write",cookie: true},
  putPartnerMerchOrderItemReturnShipment: {operationId: "putPartnerMerchOrderItemReturnShipment",method: "PUT",path: "/v1/partner/merch-order-items/{itemId}/inbound-shipment",host: "partner-api",kind: "write",cookie: true,ifMatch: true},
  putPartnerMerchOrderItemShipment: {operationId: "putPartnerMerchOrderItemShipment",method: "PUT",path: "/v1/partner/merch-order-items/{itemId}/shipment",host: "partner-api",kind: "write",cookie: true,ifMatch: true},
  putPartnerMerchOrderShipment: {operationId: "putPartnerMerchOrderShipment",method: "PUT",path: "/v1/partner/merch-orders/{orderId}/shipment",host: "partner-api",kind: "write",cookie: true},
  putPartnerPayoutAccount: {operationId: "putPartnerPayoutAccount",method: "PUT",path: "/v1/partner/payout-account",host: "partner-api",kind: "write",cookie: true,ifMatch: true},
  putPartnerProductImage: {operationId: "putPartnerProductImage",method: "PUT",path: "/v1/partner/products/{productId}/image",host: "partner-api",kind: "upload",cookie: true,ifMatch: true},
  putPartnerProductionSeatmap: {operationId: "putPartnerProductionSeatmap",method: "PUT",path: "/v1/partner/productions/{productionId}/seatmap",host: "partner-api",kind: "write",cookie: true,ifMatch: true},
  putPartnerRecommendationResponse: {operationId: "putPartnerRecommendationResponse",method: "PUT",path: "/v1/partner/events/{eventId}/recommendations/{recommendationId}",host: "partner-api",kind: "write",cookie: true},
  putPartnerSalePolicy: {operationId: "putPartnerSalePolicy",method: "PUT",path: "/v1/partner/productions/{productionId}/sale-policy",host: "partner-api",kind: "write",cookie: true,ifMatch: true},
  putProductionWish: {operationId: "putProductionWish",method: "PUT",path: "/v1/productions/{productionId}/wish",host: "api",kind: "write",cookie: true},
  putScannerBoxOffice: {operationId: "putScannerBoxOffice",method: "PUT",path: "/v1/scanner/box-offices/{eventId}",host: "scanner-api",kind: "write",cookie: false},
  putScannerEventDevicePlacement: {operationId: "putScannerEventDevicePlacement",method: "PUT",path: "/v1/scanner/events/{eventId}/device-placements/{deviceId}",host: "scanner-api",kind: "write",cookie: false,ifMatch: true},
  putScannerEventQueueReport: {operationId: "putScannerEventQueueReport",method: "PUT",path: "/v1/scanner/queue-reports/{eventId}",host: "scanner-api",kind: "write",cookie: false},
  putScannerInvitationPrintConfirmation: {operationId: "putScannerInvitationPrintConfirmation",method: "PUT",path: "/v1/scanner/invitations/{invitationId}/print-confirmation",host: "scanner-api",kind: "write",cookie: false},
  putScannerPaperExchangePrintConfirmation: {operationId: "putScannerPaperExchangePrintConfirmation",method: "PUT",path: "/v1/scanner/paper-exchange/print-confirmation",host: "scanner-api",kind: "write",cookie: false},
  putScannerShiftReadiness: {operationId: "putScannerShiftReadiness",method: "PUT",path: "/v1/scanner/shift/readiness",host: "scanner-api",kind: "write",cookie: false},
  putScannerWalkupSaleCancellation: {operationId: "putScannerWalkupSaleCancellation",method: "PUT",path: "/v1/scanner/walkup-sales/{saleId}/cancellation",host: "scanner-api",kind: "write",cookie: false},
  putScannerWalkupSalePayment: {operationId: "putScannerWalkupSalePayment",method: "PUT",path: "/v1/scanner/walkup-sales/{saleId}/payment",host: "scanner-api",kind: "write",cookie: false},
  putScannerWalkupSalePrintConfirmation: {operationId: "putScannerWalkupSalePrintConfirmation",method: "PUT",path: "/v1/scanner/walkup-sales/{saleId}/print-confirmation",host: "scanner-api",kind: "write",cookie: false},
  receivePortoneWebhook: {operationId: "receivePortoneWebhook",method: "POST",path: "/v1/webhooks/portone",host: "partner-api",kind: "write",cookie: false},
  receiveSesSnsWebhook: {operationId: "receiveSesSnsWebhook",method: "POST",path: "/v1/notify-webhooks/ses",host: "partner-api",kind: "write",cookie: false},
  receiveSolapiWebhook: {operationId: "receiveSolapiWebhook",method: "POST",path: "/v1/notify-webhooks/solapi",host: "partner-api",kind: "write",cookie: false},
  receiveTossWebhook: {operationId: "receiveTossWebhook",method: "POST",path: "/v1/webhooks/toss",host: "partner-api",kind: "write",cookie: false},
  updateHoldSeats: {operationId: "updateHoldSeats",method: "PATCH",path: "/v1/holds/{holdId}/seats",host: "api",kind: "write",cookie: true,purchaseSigned: true},
  updateIdentityProfile: {operationId: "updateIdentityProfile",method: "PATCH",path: "/v1/identity/profile",host: "api",kind: "write",cookie: true},
  updateOpsAnalysisSettings: {operationId: "updateOpsAnalysisSettings",method: "PATCH",path: "/v1/ops/analysis-settings",host: "ops-api",kind: "write",cookie: true,ifMatch: true},
  updateOpsCase: {operationId: "updateOpsCase",method: "PATCH",path: "/v1/ops/cases/{caseId}",host: "ops-api",kind: "write",cookie: true,ifMatch: true},
  updateOpsDecision: {operationId: "updateOpsDecision",method: "PATCH",path: "/v1/ops/decisions/{decisionId}",host: "ops-api",kind: "write",cookie: true,ifMatch: true},
  updateOpsFraudCase: {operationId: "updateOpsFraudCase",method: "PATCH",path: "/v1/ops/fraud-cases/{caseId}",host: "ops-api",kind: "write",cookie: true,ifMatch: true},
  updateOpsNoticeTemplate: {operationId: "updateOpsNoticeTemplate",method: "PATCH",path: "/v1/ops/notice-templates/{templateId}",host: "ops-api",kind: "write",cookie: true,ifMatch: true},
  updateOpsPlace: {operationId: "updateOpsPlace",method: "PATCH",path: "/v1/ops/places/{placeId}",host: "ops-api",kind: "write",cookie: true,ifMatch: true},
  updatePartnerEvent: {operationId: "updatePartnerEvent",method: "PATCH",path: "/v1/partner/events/{eventId}",host: "partner-api",kind: "write",cookie: true,ifMatch: true},
  updatePartnerProduct: {operationId: "updatePartnerProduct",method: "PATCH",path: "/v1/partner/products/{productId}",host: "partner-api",kind: "write",cookie: true,ifMatch: true},
  updatePartnerProduction: {operationId: "updatePartnerProduction",method: "PATCH",path: "/v1/partner/productions/{productionId}",host: "partner-api",kind: "write",cookie: true,ifMatch: true},
  updatePartnerProductionImage: {operationId: "updatePartnerProductionImage",method: "PATCH",path: "/v1/partner/productions/{productionId}/images/{imageId}",host: "partner-api",kind: "write",cookie: true,ifMatch: true},
  updatePartnerWebhook: {operationId: "updatePartnerWebhook",method: "PATCH",path: "/v1/partner/webhooks/{endpointId}",host: "partner-api",kind: "write",cookie: true,ifMatch: true},
  updateReview: {operationId: "updateReview",method: "PATCH",path: "/v1/reviews/{reviewId}",host: "api",kind: "write",cookie: true},
} as const satisfies Record<OperationId, Operation & { operationId: OperationId }>;
