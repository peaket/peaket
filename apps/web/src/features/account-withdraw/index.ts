// SCR-017 탈퇴 흐름(account 담당, docs/features/identity.md §8 '탈퇴 화면 연결'). 설정 화면(SettingsFlows)이 실제 모드에서 쓴다.
// 브라우저 기능(저장소·API)을 잇는 쪽은 browser.ts로 따로 가져간다. 여기는 node 시험이 바로 읽는 규칙만 낸다
export { afterWithdraw, leaveForReauth, linkedProvidersQuietly, markPending, reauthFailureText, takePending, takePendingAt, untilText, type FraudHold, type LeaveResult, type Provider, type ReauthFailure, type RefreshResult, type UnusedTicketsQuote, type WithdrawAnswer, type WithdrawApi } from './flow.ts';
