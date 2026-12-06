// 부스 재발급 별도 경로(/my/tickets/[ticketId]/reissue)만 가져가는 월렛 브라우저 공개 입구(CIFIX-WB ⑥, F-05-2, 소유자 결정 H-1).
// BoothReissueLive는 entities/wallet(Dexie)·qr-matrix(qrcode)를 함께 쓰므로 월렛 첫 화면 경로는 이 파일을 가져오지 않는다.
// 월렛 첫 화면(WalletClient·WalletLive)은 BoothReissueLive를 정적·동적으로 가져오지 않고, 403 reissue-at-booth에서 이 경로로 가는 링크만 그린다.
export { BoothReissueLive } from './ui/BoothReissueLive';
export { DeviceQrLazy } from './ui/WalletClient';
