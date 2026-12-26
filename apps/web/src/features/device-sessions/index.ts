// SCR-017 ② 로그인한 기기(account 담당, docs/features/identity.md §8 '로그인한 기기와 다른 세션 끝내기의 첫 구현', ADR-0209).
// 설정 화면(SettingsFlows)이 실제 모드에서 쓴다.
// 브라우저 기능(저장소·API)을 잇는 쪽은 browser.ts로 따로 가져간다. 여기는 node 시험이 바로 읽는 규칙만 낸다
export {
  chooseReturn,
  endResultText,
  leaveForDeviceReauth,
  markPending,
  otherLoginsOf,
  takePending,
  toDeviceSessions,
  type DeviceRow,
  type DevicesApi,
  type EndAnswer,
  type ListAnswer,
  type LogoutScope,
  type PendingLogout,
  type StorageLike,
} from './flow.ts';
