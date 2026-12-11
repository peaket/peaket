# F-05-9 O-T40 재측정 `2026-12-11-f059-k10-r6`

- **때·무대**: 2026-12-11 10:59:09~11:35:50 KST. Windows PC 한 대, Playwright Chromium 1.64.1, 운영 빌드 스캐너(`apps/scanner/dist`), 페이지 시계 고정 2초 일정, `page.route` 대역 API. Docker·kind 없음.
- **명령**(`tools/web-checks`): `K10_MEASURE=1 K10_RUN_ID=2026-12-11-f08-t2-ot40-rerun2 K10_RUN_TOKEN=<32hex> pnpm exec playwright test -c playwright.scanner-k10.config.mjs --grep "O-T40"`. 결과 **6 통과·1 실패(요약 판정)**, 종료 코드 1. 실패는 150ms 요약 판정이고, (b)·(c)·고정 일정 맛보기는 통과했다.
- **O-T40 (a) 3회 — 모두 유효, 모두 미달(150ms)**:

  | 회차 | 유효 | 결과 없음/오류 | 평소 p95(ms) | 전환 최대(ms) | 멈춘 시간 합(ms) | 다시 연결 전 큐 | 올린 기록 | 간격 중앙/최대/초과(ms) | queueReports 수(마지막 pending) | 호스트 CPU |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | r1 | true | 27/27 | 9,830.5 | 9,988.0 | 1,881,125 | 140 | 316/340 | 1,999.5/2,013.7/0 | 61(0) | 3.81% |
  | r2 | true | 27/27 | 9,882.8 | 9,991.0 | 1,875,395 | 140 | 316/340 | 1,998.95/2,014.5/0 | 61(0) | 2.83% |
  | r3 | true | 24/24 | 9,847.1 | 9,989.9 | 1,875,707 | 140 | 316/340 | 1,998.6/2,015.5/0 | 61(0) | 2.46% |

- **유효·queueReports**: 세 회차 모두 `valid: true`·`invalidReasons: []`·`unknownPaths: 0`이다. `queueReportsCount`는 61·61·61이고 `pendingUploads`는 전부 0, 마지막 보고도 0이다. T1 수용 기준(회차 JSON에 `queueReports`·`queueReportsCount`, 요약에 회차별 count)을 채웠다. `unknownPaths: 0` 규칙은 그대로다.
- **판정**: O-T40 (a)는 **미달(150ms, 받아들임)**이다. 평소 p95 9,830.5~9,882.8ms, 전환 앞뒤 최대 9,988.0~9,991.0ms로 목표 150ms를 크게 넘었다. 2초 고정 일정(중앙값 1,998.6~1,999.5ms, 초과 0)과 오프라인 증거는 지켰으므로 하네스 무효가 아니라 제품 판정면의 전환 지연이다. ADR-0446 결정 7대로 유효한 미달을 통과로 쓰지 않는다. (b) 업로드 응답 유실·(c) 변경분 중단은 둘 다 통과다.
- **앞선 재측정(r5)**: `2026-12-11-f08-t2-ot40-rerun`(장부 `2026-12-11-f059-k10-r5`)의 r1은 읽은 QR 316건 가운데 2건이 판정 요청에 가지 않아 하네스 무효였다. 계획 §4.3 4의 "하네스 무효면 같은 조건으로 한 번만 더"에 따라 이 실행(r6)을 했다. r5도 지우지 않고 남긴다.
- **원자료**: 이 폴더의 `o-t40-a-r*.json`·`o-t40-summary.json`·`o-t40-upload.json`·`o-t40-changes.json`·`o-t40-t1-smoke.json`·`scanner-k10.junit.xml`·`stdout.log`. 상세 표·해석은 `docs/review/measurements/F-05-9-k10.md`의 2026-12-11 두 번째 절.
