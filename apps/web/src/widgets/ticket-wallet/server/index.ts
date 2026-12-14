// 실제 월렛 화면(목록·펼침)이 가져가는 서버 공개 입구. 서버 셸만 낸다(docs/frontend.md §5.8 월렛 첫 JS 예산).
// ../index.ts는 퍼블리싱 미리보기 본문(Wallet)도 함께 낸다. 거기서 가져오면 미리보기의 브라우저 부품(WalletClient)과
// 그것이 부르는 기기 키 등록·토큰 갱신 코드까지 실제 화면의 첫 JS에 실린다
export { WalletLiveShell } from '../ui/WalletLiveShell';
