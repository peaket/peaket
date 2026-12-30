// 월렛 밖에서 기기 키 등록 가능 여부만 묻는 가벼운 공개 입구(CIFIX-WB ⑥, F-05-2).
// 월렛 첫 화면(WalletClient)은 이 파일만 가져와 features/wallet-device-key 배럴이 끌어오는
// 저장소(entities/wallet의 Dexie)·QR(qr-matrix의 qrcode) 코드를 첫 묶음에 넣지 않는다.
export { deviceKeyRegistrationAvailable } from './register';
export { entryStartedAt } from './entry-started';
// 셸의 갱신 토스트(widgets/app-shell/WalletUpdateToast)가 늦게 받는다
export { applyWaitingUpdate, qrLockHeld, shouldOfferUpdate, WALLET_SCOPE_URL } from './update-hold';
