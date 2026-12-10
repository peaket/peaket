# F-05-9 K10 측정 실행 `2026-12-11-f059-k10-r4`

- **때·무대**: 2026-12-11 06:40:19~07:17:01 KST. `실측(PC)`, Chromium 흉내(실제 관리형 기기·공연장 망 아님). 가지 `measure/f08-window-2026-12-11`, 바탕 `ba38c0299`(F-08-t1 R-1012). `docker` 잠금(`lane-measure-f08`)을 잡았지만 이 실행은 Docker·kind를 쓰지 않는다(스캐너 운영 빌드 + Playwright + 대역 API).
- **준비**: `pnpm --filter @peaket/scanner build`(06:40:12~06:40:14, vite build 성공).
- **명령**(`tools/web-checks`): `K10_MEASURE=1 K10_RUN_ID=2026-12-11-f08-t2-ot40 K10_RUN_TOKEN=<무작위 32hex> pnpm exec playwright test -c playwright.scanner-k10.config.mjs --grep "O-T40"`.
- **결과**: 7개 가운데 **6 통과·1 실패**(종료 코드 1). 실패는 요약 시험이고, 원인은 O-T40 (a) 3회의 판정 실패다. (b) 업로드 응답 유실·(c) 변경분 중단은 통과했다. 고정 일정 맛보기(t1)도 통과했다.
- **O-T40 (a) 3회**: 세 회차 모두 `valid: true`, `invalidReasons: []`, `unknownPaths: 0`. 호스트 CPU는 회차마다 2.38·2.35·2.42%였다.
  - 결과 없음 28·30·29건, 오류·비정상 판정 28·30·29건.
  - 평소 p95 9,865.8·9,827.6·9,867.1ms(목표 150ms), 전환 앞뒤 최대 9,979.6·9,984.9·9,991.9ms.
  - 다시 연결 전 큐 140건 < 오프라인 판정 151건, 올린 기록 315/340건, 멈춘 시간 합계 1,877,380·1,878,908·1,879,436ms.
  - 간격 중앙값 1,998.9·1,998.7·1,999.2ms(2초±150ms 안), 실제 최대 간격 2,015.2·2,014.1·2,014.7ms, 초과 0건. 판정 Worker는 회차마다 1개, decode·judge 315건.
- **판정**: **유효하지만 미달(받아들임)**. ADR-0446 결정 7에 따라 150ms를 넘긴 유효한 미달을 통과로 쓰지 않는다. 제품 판정면이 2초 동안 머무는 동안 고정 2초 일정의 QR이 줄을 서서, 오프라인 151건 가운데 140건만 다시 연결 전에 판정됐고 나머지는 복구 뒤 약 10초에 걸쳐 처리됐다. 이는 하네스 무효가 아니라 제품의 전환 처리 지연이다.
- **`queueReports` 기록 없음(T1 수용 기준 미충족)**: 대역 API는 `PUT /v1/scanner/queue-reports/{eventId}`를 구현했고 T1 시험(`scanner-t1` 3/3)은 통과했지만, O-T40 실행 JSON(`o-t40-a-r*.json`)에는 `queueReports` 칸이 없다. `k10-measure.spec.mjs`가 `api.queueReports`를 실행 결과에 싣지 않는다. 이번 측정에서 큐 비움 보고가 몇 건이었는지는 실행 JSON으로 확인할 수 없다. 제품 코드는 근무 준비 보고 때 0건 보고를 보내므로(`apps/scanner/src/app/queue-reporter.ts`), 최소 1건은 있었을 가능성이 크지만 기록이 없어 수치로 적지 않는다. 다음 T1/도구 정리에서 `k10-measure.spec.mjs`가 `queueReports`를 실행 JSON에 싣게 고친 뒤 다시 확인한다.
- **원자료**: 이 폴더(`.cache/k10/2026-12-11-f08-t2-ot40/`의 사본), `scanner-k10.junit.xml`, `stdout.log`. 상세 표·해석은 `docs/review/measurements/F-05-9-k10.md`의 2026-12-11 절.
