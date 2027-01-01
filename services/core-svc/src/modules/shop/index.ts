// shop 컨텍스트의 공개 입구. 다른 모듈은 층 폴더를 직접 가져오지 않고 이 파일로만 가져온다(층 규칙).
// 상품·굿즈 주문·재고·결제·정산·파트너 배송을 내보낸다. 묶음 주석은 기능 단위를 구분한다.
// 계약의 정본은 docs/api/openapi다. 값을 여기에 옮겨 적지 않는다.
export { Products } from './application/products.js';
export { ShopProducts, openPickupSlots, type PickupSlotReader, type ShopProductsDeps, type ShopProductPageView } from './application/shop-products.js';
export { MerchSettlements } from './application/merch-settlements.js';
export { FixedCommissionRate, MemoryProductEventDirectory, MemoryProductStore } from './adapters/memory-product-store.js';
export { MemorySellerReadiness } from './adapters/memory-seller-readiness.js';
export { MemoryPublicProductStore } from './adapters/memory-public-product-store.js';
export { DrizzlePublicProductStore } from './adapters/db/drizzle-public-product-store.js';
export { MemoryMerchOrderStore } from './adapters/memory-merch-store.js';
export { DrizzleMerchOrderStore } from './adapters/db/drizzle-merch-store.js';
export { DrizzlePartnerEventDirectory, MemoryPartnerEventDirectory } from './adapters/partner-event-directory.js';
export { ShopModule, type DatabaseShopWiring, type MemoryShopWiring } from './shop.module.js';
export { productEtag, statusOf, type Fulfillment, type ProductFilter, type ProductInput, type ProductPatch, type ProductRecord, type ProductStatus, type ProductView } from './domain/product.js';
export { decodeProductCursor, encodeProductCursor } from './domain/product-cursor.js';
export { detailOf, publicAttributesOf, publicSellerOf, saleStatusOf, summaryOf, type PublicPickupSlot, type PublicProductOption, type PublicProductRecord, type PublicSeller, type SaleStatus, type SellerRecord, type ShopProductDetailView, type ShopProductSummaryView } from './domain/shop-product.js';
export { PUBLIC_PRODUCT_STORE, type PublicProductFilter, type PublicProductPage, type PublicProductStore } from './domain/ports.js';
export { allocateRefunds, maskName, maskPhone, productSettlementItem, productSettlementItems, settlementBasisDate, type AttendeeRecord, type MerchItemStatus, type MerchOrderItemRecord, type MerchOrderRecord, type ProductSettlementItem, type SettledRefund } from './domain/merch.js';
export type { MerchOrderStore } from './domain/merch-ports.js';
// 굿즈 주문·한정 재고·부가 상품·미수령(BAT-600, ADR-0299~0301)
export { CreateMerchOrder, type CreatedOrderView, type CreateShopOrderInput, type MerchOrderDeps } from './application/create-merch-order.js';
export { MerchPayment, type MerchPaymentDeps, type PaymentAttemptView } from './application/merch-payment.js';
export { MerchPaymentResults, type MerchResultsDeps, type ResultsTick } from './application/merch-payment-results.js';
export { MerchCancel, type CancellationBody, type CancellationView, type MerchCancelDeps } from './application/merch-cancel.js';
export { MerchRefundAccount, type MerchRefundAccountDeps, type MerchRefundAccountInput } from './application/merch-refund-account.js';
export { MerchLinkedCancel, type MerchLinkedCancelDeps } from './application/merch-linked-cancel.js';
export { MerchSellerCancel, type SellerCancellationView } from './application/merch-seller-cancel.js';
export { SystemRefunds, type SystemRefundDeps } from './application/system-refunds.js';
export { TicketEndedHandler, type TicketEndedRecord, TICKETS_TOPIC } from './inbound/ticket-ended.handler.js';
export { MerchReturn, type MerchReturnDeps, type ReturnBody } from './application/merch-return.js'
export { MerchEscrow } from './application/merch-escrow.js';
export { DrizzleMerchEscrowStore } from './adapters/db/drizzle-merch-escrow.js';
export { MemoryMerchEscrowStore } from './adapters/memory-merch-escrow.js';
export { GrpcMerchEscrow } from './adapters/grpc-merch-escrow.js';
export { awaitsPurchaseConfirmation, type EscrowSnapshot, type EscrowShipment, type MerchEscrowPort } from './domain/merch-escrow.js';
export { DeliveryDetails } from './application/delivery-details.js';
export { MerchRefundRetry, type MerchRefundRetryDeps, type RefundRetryTick, REFUND_RETRY_BATCH } from './application/merch-refund-retry.js';
export { ShopRefundOps, type ShopRefundOpsDeps } from './application/shop-refund-ops.js';
export { MERCH_REFUND_OP_KINDS, MERCH_REFUND_OPS_ACTIONS, evaluateMerchRefundOp, type MerchRefundOpConfirmResult, type MerchRefundOpKind, type MerchRefundOpRearmResult, type MerchRefundOpRow, type MerchRefundOpWriteResult, type MerchRefundOpsAction, type MerchRefundOpsCheckQuery, type MerchRefundOpsCheckView, type MerchRefundOpsConfirmRequest, type MerchRefundOpsResendRequest, type MerchRefundOpsSnapshot, type MerchRefundOpsVerdict } from './domain/merch-refund-ops.js';
export { InternalMerchRefundOpsController } from './inbound/internal-merch-refund-ops.controller.js';
export { MerchStockExpiry, LIMITED_PRODUCTS_REFRESH_MS, type ExpiryTick, type MerchExpiryDeps } from './application/merch-stock-expiry.js';
export { MerchOrdersRead, type PaymentStatusView } from './application/merch-orders-read.js';
export { MerchFansRead, merchFanOrderViewOf, merchTitleOf, type MerchFanOrderView } from './application/merch-fans-read.js';
export { MerchPartner, itemViewOf, versionFromIfMatch, type DeliveryExportInput, type MerchPartnerActor, type MerchPartnerDeps, type PartnerItemsQuery, type PartnerStatsQueryInput } from './application/merch-partner.js';
export { MemoryMerchPartnerStore } from './adapters/memory-merch-partner.js';
export { DrizzleMerchPartnerStore } from './adapters/db/drizzle-merch-partner.js';
export { JwksMerchExportReauth } from './adapters/jwks-merch-export-reauth.js';
export {
  DELIVERY_RETENTION_MONTHS,
  MEMORY_MERCH_VOUCHER_KEY,
  PARTNER_STATS_DEFAULT_DAYS,
  PARTNER_STATS_MAX_DAYS,
  SHIPMENT_IMPORT_MAX_BYTES,
  SHIPMENT_IMPORT_MAX_ROWS,
  deliveryRetentionOf,
  deliveryViewOf,
  fileDateOf,
  itemRangeOf,
  merchVoucherToken,
  optionSummaryOf,
  parseShipmentCsv,
  recipientOf,
  statsRangeOf,
  storedTracking,
  trackingPartsOf,
  voucherOrderIdOf,
  type DeliveryRetention,
  type DeliveryView,
  type PartnerDeliveryAddress,
  type PartnerItemFilter,
  type PartnerItemPage,
  type PartnerItemRow,
  type PartnerItemState,
  type PartnerPickupResult,
  type PartnerShipmentOutcome,
  type PartnerStats,
  type PartnerStatsQuery,
  type PartnerStatsRow,
  type ShipmentImportResult,
  type ShipmentImportRow,
} from './domain/merch-partner.js';
export { DATA_ACCESSED_TOPIC as MERCH_DATA_ACCESSED_TOPIC, deliveryExportedEvent, deliveryViewedEvent, type DeliveryAccessEvent } from './domain/merch-delivery-access.js';
export { deliveryExportWriter, type DeliveryExportFormat, type DeliveryExportRow } from './application/merch-partner-export.js';
export { sendExportFile } from './inbound/send-export-file.js';
export { CSV_CONTENT_TYPE, csvWriter, EXPORT_PAGE_ROWS, type ExportFile, MAX_EXPORT_ROWS, XLSX_CONTENT_TYPE, xlsxWriter } from './domain/export-file.js';
export {
  MERCH_PARTNER_EXPORT_REAUTH,
  MERCH_PARTNER_STORE,
  MERCH_VOUCHER_KEY,
  closedMerchPartnerExportReauth,
  type MerchPartnerExportReauth,
  type MerchPartnerStore,
} from './domain/merch-partner-ports.js';
export { TicketAddons } from './application/ticket-addons.js';
export { MerchUnclaimed, MERCH_UNCLAIMED_TASK } from './application/merch-unclaimed.js';
export { ProductAttributesCheck, PRODUCT_ATTRIBUTES_TASK, PRODUCT_ATTRIBUTES_BATCH } from './application/product-attributes-check.js';
export { ShopSignals, silentShopLogger, type ShopLogger } from './application/shop-signals.js';
export { intervalLoop, MERCH_LOOP_INTERVAL_MS, MERCH_REFUND_LOOP_INTERVAL_MS } from './application/shop-loops.js';
export { stockChangeOf } from './application/products.js';
export { MEMORY_MERCH_CONSENT_VERSION, SHOP_SLEEP } from './shop.module.js';
export { RedisMerchStock, merchStockKeys, unavailableMerchStock } from './adapters/redis-merch-stock.js';
export { MemoryMerchStock } from './adapters/memory-merch-stock.js';
export { GrpcMerchPayments, MemoryMerchPayments, unavailableMerchPayments } from './adapters/grpc-payment.js';
export { JwksShopReauthGate, shopReauthGateFromEnv, type ShopReauthResult, type ShopReauthRejectReason } from './adapters/grpc-fan-reauth.js';
export { GrpcHeldTickets, HELD_TICKETS_DEADLINE_MS, MemoryHeldTickets, unavailableHeldTickets } from './adapters/grpc-held-tickets.js';
export { accountPhoneOf, GrpcAccountPhones, MemoryAccountPhones } from './adapters/grpc-account-phones.js';
export { DrizzleProductTypeDirectory, DrizzleShopOrderStore } from './adapters/db/drizzle-merch-orders.js';
export { MemoryProductTypeDirectory, MemoryShopOrderStore } from './adapters/memory-merch-orders.js';
export * from './domain/merch-order.js';
export { isBusinessDay, kstDateOf, kstMinuteOfDay, kstWeekday, nextBusinessDay } from './domain/business-day.js';
export {
  CheckoutFailed,
  HeldTicketsUnavailable,
  StockUnavailable,
  ReauthUnavailable,
  closedShopReauthGate,
  type BeginRefundAccountRetry,
  type CancelInput,
  type CancelOutcome,
  type CancelRowView,
  type ConfirmJob,
  type HeldTicketsPort,
  type MerchPayments,
  type MerchStock,
  type NewCancellation,
  type NewReturn,
  type PaymentDetail,
  type PaymentState,
  type ProductTypeDirectory,
  type RefundRow,
  type ReserveResult,
  type ShopOrderStore,
  type ShopReauthAct,
  type ShopReauthGate,
  type ShopReauthOp,
  SHOP_REAUTH_GATE,
} from './domain/merch-ports.js';
export type { StockChange } from './domain/ports.js';
export { shopGuard, toPlatformProblem } from './application/shop-problems.js';
// 반품의 환급·분쟁·지연(ADR-0628)
export { MerchReturns, type ReturnNotices } from './application/merch-returns.js';
export { decisionsFor, mayBeLateRefund, MERCH_RETURN_STORE, type MerchReturnFact, type MerchReturnStore, planReturnRefund, RETURN_ARRIVAL_DELAY_MS, returnFeeOf, type ReturnDecision, type ReturnUpdate } from './domain/merch-return.js';
export { MerchOrderNotices, type MerchOrderNotifier, type MerchReturnNotifier } from './application/merch-order-notices.js';
export { MERCH_ORDER_NEWS_STORE, type MerchOrderNews, type MerchOrderNewsStore, type MerchReturnRequest } from './domain/merch-order-news.js';
export { DrizzleMerchOrderNews } from './adapters/db/drizzle-merch-order-news.js';
export { MemoryMerchOrderNews } from './adapters/memory-merch-order-news.js';
export { DrizzleMerchReturnStore } from './adapters/db/drizzle-merch-returns.js';
export { MemoryMerchReturnStore } from './adapters/memory-merch-returns.js';
export { merchReturnService } from './inbound/merch-returns.grpc.js';
