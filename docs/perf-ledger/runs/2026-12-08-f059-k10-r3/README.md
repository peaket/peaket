# F-05-9 K10 측정 실행 `2026-12-08-f059-k10-r3`

- 측정 창(감독 멈춤 파일 `allow: lane-measure-window`), 2026-12-08 10:18~10:55 KST. 무대: `실측(PC)`, Chromium 흉내(실제 관리형 기기·공연장 망 아님). 트리 `fbbd6ebc7`(F-05-9-t1 하네스: 2초 고정 일정·판정 Worker 안 가짜 디코더).
- 명령: `K10_MEASURE=1 K10_RUN_ID=2026-12-08-f059-k10-r3 K10_RUN_TOKEN=f059-r3 pnpm exec playwright test -c playwright.scanner-k10.config.mjs --grep "O-T40" --trace off`(도구 폴더 `tools/web-checks`).
- 원본: `.cache/k10/2026-12-08-f059-k10-r3/`(로컬). 이 폴더는 문서용 사본으로, 티켓·기록 ID를 `ticket-N`·`record-N`으로 바꿨고 수치·판정은 그대로다.
- 판정: **O-T40 (a) 3회 모두 무효(하네스)** — 대역 API가 제품의 큐 비움 보고 `PUT /v1/scanner/queue-reports/{eventId}`(F-05-12, 2026-11-26)를 몰라 '예상 밖 API 경로' 56·60·61건. r1은 호스트 CPU 순간 포화로 늦게 댄 QR 8건·2.15초 넘은 간격 6건·복구 시각 없음도 겹쳤다. (b)·(c)는 통과.
- 참고(무효, 판정 아님): 간격 중앙값 1,999.1~2,000.4ms로 고정 일정은 지켜졌고, 제품 한 건 주기가 2초보다 길어 줄이 쌓여 평소 p95 4,467~9,844ms, 10초 넘어 빠진 QR 9·19·36건. 조각 중앙값: 화면 대기 2,490~8,697ms, 읽기 틱 159~162ms, 판정 42~146ms.
- 자세한 표·판정·한계: `docs/review/measurements/F-05-9-k10.md` §(2026-12-08).
