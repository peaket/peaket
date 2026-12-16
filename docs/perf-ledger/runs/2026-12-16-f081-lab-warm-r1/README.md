# F-08-1 실행 `2026-12-16-f081-lab-warm-r1`

- **공식 20회 실행**: 2026-12-16 09:41:25~09:45:21 KST(2차 실행, `3 passed (3.9m)`), 측정 트리 `lane30-wave2-ci-fix-2026-12-16`·가지 `fix/INTEGRATE-2026-12-16-wave2-ci`·커밋 `aadae3ddbe265a00d710b32f40045fd2c9ad1c81`. `tools/web-checks/seats` 파일들은 이후 develop `98e510ce1`과 달라지지 않았다.
- **명령**(`tools/web-checks`): `PEAKET_LAB_CACHE=warm PEAKET_LAB_REPS=20 PEAKET_LAB_NETWORK=1 pnpm run seatmap-lab`.
- **프로필**: 412×823·배율 2.625·CPU 4배·왕복 150ms·1.6Mbps, 모드마다 20회, `cache: warm`, `official: true`. 미리 받기 Worker·Canvas 모두 좌석맵 br 20/20·목록 20→20·자산 20/20, 측정 구간 좌석맵 파일 재수신 0. 전송 자산 최대 Worker 75,315B(원본 282,407B)·Canvas 37,973B(원본 139,760B).
- **Worker(OffscreenCanvas)**: 20/20 유효, **FE-T10 미달** — 첫 그림 p75 **1,313.5ms > 한도 1,000ms**. INP 16ms, LCP 244ms, CLS 0, 메시지 p95 최댓값 1.8ms, 긴 작업 0은 한도 안.
- **Canvas(메인 스레드 대체, 비교용)**: 20/20 유효, 실패 — 첫 그림 p75 1,078.1ms > 1,000, 메시지 p95 최댓값 11.8ms > 2, 긴 작업 6건(합 484ms); INP 40ms·LCP 232ms·CLS 0.
- **원인 관찰**: develop 랩(`seats/page/main.ts`)이 제품(`SeatsLive`)처럼 좌석맵 패키지를 `await import`로 늦게 싣고 `seats/preload.mjs` 목록에도 그 늦은 묶음이 들어가지 않아, 미리 받기 뒤 첫 그림까지 좌석맵 청크를 따로 받는다. 2026-12-11 가지 참고값(822.6ms)은 정적 import로 좌석맵이 진입 묶음에 있어 따로 받지 않은 조건이었다.
- **호스트 CPU**: 공식 실행 구간 09:41:35~09:45:20 5초 표본 46개 중앙값 7.2%·p95 9.4%·최대 13.1%. 호스트는 i9-14900HX 24코어/32논리 프로세서, RAM 31.7GB(실행 뒤 여유 17.4GB), 디스크 C 171.9GB·D 25.4GB 여유, Docker 없음. 측정 전 node 시험·빌드 프로세스 종료 확인.
- **1차 확인 실행(공식 아님)**: 같은 날 09:34:28~09:38:46 KST 확인 실행은 호스트 CPU 표본이 없어 공식 판정에 쓰지 않았다.
- **FE-T10 판정**: **미달**(통과 아님). 이번 공식 결과를 FE-T10 통과로 적지 않는다.
- **남은 조치**: 좌석맵 늦은 묶음을 대기 중 미리 받을지(제품·정본 결정) 정하고, 그 뒤 develop 랩으로 공식 20회를 다시 잰다.
- **보고**: `docs/review/measurements/F-08-1.md` §8.
