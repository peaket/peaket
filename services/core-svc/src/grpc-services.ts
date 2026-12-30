// core-svc 업무 gRPC 포트(PEAKET_GRPC_PORT, 기본 50051)에 싣는 서비스 목록(docs/architecture.md §3.2, ADR-0421 결정 4).
// 서비스마다 내부 gRPC 포트를 하나로 둔다: identity는 같은 주소(PEAKET_CORE_GRPC_URL)로 병합 확인(AccountMergeCheckService)과
// 흡수 계정 통지(MergeNoticeService)를 부르고, ops-svc는 홈 구성·CS 처리함·알림 템플릿을 부른다.
// 시작 파일(main.ts)은 실제로 싣는 정의의 서비스 이름을 assertCoreGrpcServices로 이 목록과 견준 뒤에 포트를 연다.
// 목록과 다르면 시작하지 않는다(이름을 틀리게 적거나 정의를 빠뜨린 것을 무대에서 UNIMPLEMENTED로 처음 알게 되지 않게).
import type { ServiceDefinition } from '@grpc/grpc-js';

/** 업무 gRPC 서버에 싣는 서비스의 전체 이름(core.proto 패키지 peaket.core.v1) */
export const CORE_BUSINESS_GRPC_SERVICES: readonly string[] = Object.freeze([
  'peaket.core.v1.AccountMergeCheckService',
  'peaket.core.v1.CatalogAdminService',
  'peaket.core.v1.SupportCaseService',
  'peaket.core.v1.NotificationTemplateService',
  'peaket.core.v1.MergeNoticeService',
  // 탈퇴 완료 통지(ADR-0681). identity-svc만 부른다
  'peaket.core.v1.WithdrawalNoticeService',
  // 차례 임박 웹 푸시(ADR-0533). queue-svc만 부른다
  'peaket.core.v1.TurnAlertService',
  // 수사기관 자료 원천(F-03-8, ADR-0430). 처리기가 부르는 쪽을 PERMISSION_DENIED로 보므로 아래 토큰 가로채기 목록에는 없다
  'peaket.core.v1.AuthorityDataService',
  // 팬에게 보이는 예매 제한과 부정 예매 소명 사본(ops-svc만 부른다). 토큰과 부르는 쪽은 처리기가 본다
  'peaket.core.v1.BookingRestrictionViewService',
  'peaket.core.v1.FraudAppealViewService',
  // 양도 회수 예고·소명·결과(ADR-0623). ops-svc만 부른다
  'peaket.core.v1.ReclaimAppealService',
  // 예매 제한·부정 예매 소명의 글과 결정(ADR-0625). ops-svc만 부른다
  'peaket.core.v1.AppealRecordService',
  // 굿즈 반품의 분쟁·지연 판단(ADR-0628). ops-svc만 부른다
  'peaket.core.v1.MerchReturnService',
  // 굿즈 주문·소명의 보전 표시(ADR-0586). ops-svc만 부른다
  'peaket.core.v1.RetentionHoldService',
]);

/**
 * 서버 가로채기가 내부 gRPC 공유 토큰(PEAKET_INTERNAL_TOKEN)을 먼저 보는 서비스. 모두 업무 포트에 있는 서비스다.
 * 나머지(병합 확인·홈 구성)는 지금처럼 처리기가 본다
 */
export const CORE_INTERNAL_TOKEN_GRPC_SERVICES: readonly string[] = Object.freeze([
  'peaket.core.v1.SupportCaseService',
  'peaket.core.v1.NotificationTemplateService',
  'peaket.core.v1.MergeNoticeService',
  'peaket.core.v1.WithdrawalNoticeService',
  'peaket.core.v1.TurnAlertService',
  'peaket.core.v1.RetentionHoldService',
]);

/** gRPC 서비스 정의의 전체 이름: 메서드 경로 '/peaket.core.v1.X/Method'의 앞부분. 메서드마다 다르거나 없으면 던진다 */
export function grpcServiceNameOf(def: ServiceDefinition): string {
  const names = new Set(Object.values(def).map((m) => /^\/([^/]+)\/[^/]+$/.exec(m.path)?.[1] ?? ''));
  const [name] = [...names];
  if (names.size !== 1 || !name) throw new Error(`gRPC 서비스 정의의 메서드 경로에서 서비스 이름 하나를 찾지 못했다: ${[...names].join(', ') || '(메서드 없음)'}`);
  return name;
}

/** 실제로 싣는 정의의 서비스 이름이 CORE_BUSINESS_GRPC_SERVICES와 같지 않으면 던진다(시작 실패). 빠진 이름·남는 이름·겹친 이름을 글에 싣는다 */
export function assertCoreGrpcServices(names: readonly string[]): void {
  const want = new Set(CORE_BUSINESS_GRPC_SERVICES);
  const got = new Set(names);
  const missing = [...want].filter((n) => !got.has(n));
  const extra = [...got].filter((n) => !want.has(n));
  const repeated = [...got].filter((n) => names.indexOf(n) !== names.lastIndexOf(n));
  if (missing.length === 0 && extra.length === 0 && repeated.length === 0) return;
  const parts = [
    ...(missing.length > 0 ? [`빠진 서비스: ${missing.join(', ')}`] : []),
    ...(extra.length > 0 ? [`목록에 없는 서비스: ${extra.join(', ')}`] : []),
    ...(repeated.length > 0 ? [`두 번 싣는 서비스: ${repeated.join(', ')}`] : []),
  ];
  throw new Error(`core 업무 gRPC 포트에 싣는 서비스가 목록(src/grpc-services.ts)과 다르다. ${parts.join('; ')}`);
}
