// 정산 유스케이스의 의존. 책임별 클래스는 여기서 쓰는 칸만 Pick으로 받는다.
import type { Clock } from '@peaket/platform';
import type { PortonePayoutConfig, TossPayoutTerms } from '../domain/payout-adapters.js';
import type {
  AdjustmentApprovalVerifier,
  DueEventSettlementSource,
  EventCommissionRateSource,
  PayoutAccountAuditSink,
  PayoutAccountNotices,
  PayoutApprovalVerifier,
  PayoutGateway,
  PgBalanceSource,
  PgLedgerSource,
  PortonePlatformTransport,
  ProductSettlementSource,
  PromoterContractSource,
  ReauthVerifier,
  PayoutOnsaleWindow,
  SellerCompanySource,
  SaleSuspensionSource,
  SettlementAlertSink,
  SettlementApprovalLog,
  SettlementCaseNotice,
  SettlementPaymentSource,
  SettlementSignals,
  SettlementStore,
  TossPayoutTransport,
} from '../domain/ports.js';

export interface SettlementDeps {
  readonly store: SettlementStore;
  readonly payments: SettlementPaymentSource;
  readonly products?: ProductSettlementSource;
  readonly events?: DueEventSettlementSource;
  readonly eventCommission?: EventCommissionRateSource;
  /** ops-svc 지급 승인 기록 대조(없거나 5xx면 503). 승인 경로는 이 의존성 없이 열리지 않는다 */
  readonly approvals: PayoutApprovalVerifier;
  /** core-svc 판매 중지 회차 확인(없거나 5xx면 503) */
  readonly saleSuspensions: SaleSuspensionSource;
  /** core-svc 지금 계약 조건(보증 비율·종류). 없으면 보증 충당을 만들지 않는다 */
  readonly promoterContracts?: PromoterContractSource;
  /** 지급을 미루는 온세일 창. 없으면 미루지 않는다 */
  readonly payoutOnsale?: PayoutOnsaleWindow;
  /** core-svc 지금 판매자 정보. 없으면 정산 계좌를 바꿀 수 없다(503) */
  readonly sellerCompanies?: SellerCompanySource;
  /** 결제사 지급 가능 잔액(토스). 없으면 잔액 확인을 생략한다 */
  readonly pgBalance?: PgBalanceSource;
  readonly gateways: readonly PayoutGateway[];
  readonly reauth: ReauthVerifier;
  readonly clock: Clock;
  readonly commissionRateBp?: number;
  readonly log?: SettlementApprovalLog;
  /** ops-svc CS 처리함 '정산 이의' 건 열기. 없으면 열지 않고 이의 행의 case_requested_at이 빈 채로 남는다 */
  readonly caseNotice?: SettlementCaseNotice;
  /** ops-svc 조정 승인 기록 대조. 없으면 조정 적용은 503이다(승인 ID만 믿지 않는다, ADR-0368 결정 8) */
  readonly adjustmentApprovals?: AdjustmentApprovalVerifier;
  /** KST 공휴일(PEAKET_HOLIDAY_CALENDAR_FILE). 없으면 주말만 뺀다 [가정] */
  readonly holidays?: ReadonlySet<string>;
  /** 토스 지급대행 전송(셀러 등록·셀러 조회·미완료 점검·잔액 대사, F-07-6). 없으면 셀러 등록은 503이고 토스 자동 일(09시 묶음·점검·대사)을 하지 않는다 */
  readonly tossTransport?: TossPayoutTransport;
  /** 정산 지급 지표(ADR-0369 결정 12) */
  readonly signals?: SettlementSignals;
  /** 토스 지급대행 이용료 계약 조건(없으면 공개 안내 기본값) */
  readonly tossTerms?: TossPayoutTerms;
  /** 결제사 잔액 대사의 장부 원천. 없으면 잔액 대사를 하지 않는다 */
  readonly pgLedger?: PgLedgerSource;
  /** 포트원 플랫폼 전송(F-07-7 ADR-0370 결정 1·7·8). 없으면 포트원 지급대행 꺼짐(예금주 조회 불가, 콘솔 실행 기록만) */
  readonly portone?: PortonePlatformTransport;
  /** 포트원 지급대행 설정(계약 ID). portone과 함께 있다 */
  readonly portoneConfig?: PortonePayoutConfig;
  /** ops 감사 받기(PAYOUT_ACCOUNT_CHANGED). 없으면 변경 행은 남고 보낸 시각이 빈다 */
  readonly payoutAccountAudit?: PayoutAccountAuditSink;
  readonly payoutAccountNotices?: PayoutAccountNotices;
  /** ops 운영 경보 받기. 없으면 경보 요청 행은 남고 보낸 시각이 빈다 */
  readonly alerts?: SettlementAlertSink;
}
