# F-05-9 O-T40 재측정 `2026-12-11-f059-k10-r5`

- **때·무대**: 2026-12-11 10:19:59~10:56:43 KST. Windows PC 한 대, Playwright Chromium 1.64.1, 운영 빌드 스캐너(`apps/scanner/dist`), 페이지 시계 고정 2초 일정, `page.route` 대역 API. Docker·kind 없음.
- **명령**(`tools/web-checks`): `K10_MEASURE=1 K10_RUN_ID=2026-12-11-f08-t2-ot40-rerun K10_RUN_TOKEN=<32hex> pnpm exec playwright test -c playwright.scanner-k10.config.mjs --grep "O-T40"`. 결과 **6 통과·1 실패(요약 판정)**, 종료 코드 1.
- **O-T40 (a) 3회**:

  | 회차 | 유효 | 결과 없음/오류 | 평소 p95(ms) | 전환 최대(ms) | 멈춘 시간 합(ms) | 다시 연결 전 큐 | 올린 기록 | 간격 중앙/최대/초과(ms) | queueReports 수(마지막 pending) | 호스트 CPU |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | r1 | **false(하네스)** | 33/33 | 9,855.8 | 9,939.8 | 1,866,151 | 139 | 314/340 | 1,999.7/2,049.5/0 | 60(0) | 20.03% |
  | r2 | true | 38/38 | 9,859.6 | 9,997.1 | 1,941,291 | 139 | 311/340 | 1,999.3/2,026.1/0 | 60(0) | 39.01% |
  | r3 | true | 29/29 | 9,940.8 | 9,921.4 | 1,881,954 | 140 | 316/340 | 1,999.6/2,014.7/0 | 61(0) | 4.94% |

- **무효·유효**: r2·r3는 `valid: true`·`invalidReasons: []`·`unknownPaths: 0`이다. r1은 **하네스 무효**다 — 읽은 QR 316건 가운데 2건이 제품 판정 요청에 가지 않았다(`읽음 316건, 판정 요청 314건`). 제품 판정면 문제가 아니라 하네스가 QR을 줄에 세우지 못한 것이다.
- **queueReports 계측**: 세 회차 모두 `queueReportsCount` 60·60·61, `pendingUploads`는 전부 0, 마지막 보고도 0이다. T1 수용 기준(회차 JSON에 `queueReports`·`queueReportsCount`, 요약에 회차별 count)을 채웠다. `unknownPaths: 0` 규칙은 그대로다.
- **판정**: O-T40 (a)는 **미달(150ms, 받아들임)**이다. 유효한 r2·r3의 평소 p95가 9.86~9.94초로 목표 150ms를 크게 넘었고, 멈춘 시간도 1.88~1.94초×10초 단위로 누적됐다. ADR-0446 결정 7대로 유효한 미달을 통과로 쓰지 않는다. (b) 업로드 응답 유실·(c) 변경분 중단은 둘 다 통과다.
- **재측정 까닭**: r1이 하네스 무효라 계획 §4.3 4의 "하네스 무효면 같은 조건으로 한 번만 더"에 따라 `2026-12-11-f08-t2-ot40-rerun2`(장부 `2026-12-11-f059-k10-r6`)로 한 번 더 쟀다. 이 폴더(r5)는 그 전의 기록이고 지우지 않는다.
- **원자료**: 이 폴더의 `o-t40-a-r*.json`·`o-t40-summary.json`·`o-t40-upload.json`·`o-t40-changes.json`·`o-t40-t1-smoke.json`·`scanner-k10.junit.xml`·`stdout.log`. 상세 표·해석은 `docs/review/measurements/F-05-9-k10.md`의 2026-12-11 두 번째 절.
