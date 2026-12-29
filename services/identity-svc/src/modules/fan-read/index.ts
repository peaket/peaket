// 팬 조회(SCR-066, F-06-5)의 identity 읽기 공개 표면. main.ts가 DB 어댑터와 gRPC 처리기를 잇는다.
// 다른 모듈은 이 파일로만 가져온다(층 규칙). 가린 값 만들기·원문 열기 판정도 여기서 함께 내준다.
export { DrizzleFanAccounts } from './adapters/db/drizzle-fan-accounts.js';
export { MemoryFanAccounts, type MemoryFanAccount } from './adapters/memory-fan-accounts.js';
export { fanAccountHandlers, type FanAccountGrpcOptions } from './inbound/fan-account.grpc.js';
export {
  maskEmail,
  maskName,
  maskPhone,
  searchTermOf,
  SEARCH_LIMIT_MAX,
  unmaskFieldsOf,
  type FanAccountHit,
  type FanAccountStatus,
  type FanAccountView,
  type FanAccounts,
  type FanMergeEntry,
  type FanSearchTerm,
  type FanUnmaskField,
  type FanUnmaskResult,
} from './domain/fan-account.js';
