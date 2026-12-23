# 완성 장부 손 기록(notes)

- 무엇: 완성 장부(`tools/ci/ledger.mjs`, ADR-0256 결정 2, docs/architecture.md §8.6)가 시험 이름으로 정하지 못하는 상태와, 원천 문서로 정한 등급을 바꿀 항목을 사람이 적는 곳이다. 장부 결과는 `docs/review/ledger/README.md`와 같은 폴더의 분야별 파일에 있다. 이 파일을 고친 뒤 `node tools/ci/ledger.mjs`로 장부를 다시 쓴다.
- 표 머리는 `| 항목 | 상태 | 등급 | 정할 곳 | 근거·사유 |`이다. 이 머리를 단 표라면 몇 개로 나눠 적어도 모두 읽는다.
  - **항목**: `S-T23 ⑥`(세부 하나. `S-T23 ①~③`·`S-T23 ⑤⑥`처럼 여럿도 된다), `S-T23`(그 ID의 세부 전부), `NFR-007`, `v5.0.0-1.2.4`(그 ID의 ASVS 행 모두), `payment:v5.0.0-1.2.4`(ASVS 문서 하나의 행). 세부 행이 ID 행보다 앞선다.
  - **상태**: 측정, 사람 확인, 미검증, 다른 단계, 없앰, 해당 없음 가운데 하나. 비우면 등급만 바꾼다. 자동 시험과 ID만은 시험 이름으로만 정하므로 여기에 적지 못한다.
  - **등급**: A(돈, 좌석, 대기 순번, 권한, 개인정보, 법정 의무, 장애 복구), B(일반 기능, 화면, 운영), C(문구, 배치, 문서). 비우면 원천 문서로 정한 기본 등급(`tools/ci/ledger.mjs`의 `GRADE_BY_DOC`)이다.
  - **정할 곳**: 그 항목을 판정할 단계·묶음·측정 ID. '구간 측정'은 구간의 측정 창, '미정'은 `docs/BUILD_ORDER.md`에 그 ID를 단 단계·묶음이 아직 없다는 뜻이다.
  - **근거·사유**: 미검증은 사유가 꼭 있어야 한다(없으면 장부가 오류로 멈춘다).
- 처음 채운 곳(2026-11-10): 시범 묶음의 시험 범위 표(`docs/review/pilot-purchase-path-coverage.md`)의 측정 몫·다른 단계 몫·사람 확인·일부 자동 행. 그 밖의 항목은 시험 이름으로 정해진 지금 상태 그대로 두었다.

## 측정

| 항목 | 상태 | 등급 | 정할 곳 | 근거·사유 |
| --- | --- | --- | --- | --- |
| Q-T1 | 측정 |  | F-08-4 | F-08-4 측정 창 4 재시도(2026-12-17, 실행 ID `2026-12-17-f084-hybrid-ordering-r2`·`2026-12-17-f084-fifo-ordering-r1` 등 10개). 1천 사전 점검과 1만 부하 셀 12회는 모두 발생기 `dropped`로 무효, 1천 재시도도 무효라 T=0 최고 RPS·진입 p99·오류율은 판정 못 함. 로비 대기 스피어만은 hybrid r2 0.00437·r3 -0.00534(부분), fifo r1 0.99981(부분)이지만 발생기 무효라 판정 근거가 아니다. 봇·오탐·원래 순번 보장률 미측정. 보고서 `docs/review/measurements/F-08-4-ordering.md` |
| Q-T23 | 측정 |  | F-08-4 | F-08-4 측정 창 4 재시도(2026-12-17, 실행 ID `2026-12-17-f084-hybrid-ordering-r2` 등 10개). 완료된 10회차 모두 발생기 `dropped` 6,212~72,475로 무효이고, fifo r2·r3은 토큰 부족으로 시작하지 못했다. 묶음 표본은 hybrid 541·1,133·2,056건, prequeue 2,100·2,593·2,735건, none은 r1·r2 0건·r3 1,961건, fifo r1 775건뿐이다. prequeue 게시는 6,082~7,226ms, hybrid r1·r3은 12,250·5,395ms로 5,000ms 초과. 시드 공개 전이라 `proofMatches` 미측정, 봇 성공률 미측정이라 Q-T23은 판정 못 함이다. 보고서 `docs/review/measurements/F-08-4-ordering.md` |
| O-T40 | 측정 |  | 측정 창 3 / F-05-9 | 실측(PC, Chromium 흉내) `2026-11-27-f059-k10-r2`: 3회 330건, 결과 없음/오류 0·큐 0·오프라인 151건·다시 연결 전 큐 154건. 판정 p95 162.3/163.1/163.8ms, 전환 최대 180.8/168.6/170.8ms로 150ms 초과. 간격 중앙값 2,167~2,168ms(2초±150ms 밖), 2.15초 초과 318~322/329로 2초 조건 미충족. **미달(150ms) + 무효(2초 간격)**. 통과로 쓰지 않는다. 원인은 2초 판정 화면 유지+약 160ms 판정, F-05-10 워커 뒤 다시 잰다. 보고서 docs/review/measurements/F-05-9-k10.md 2026-12-08 다시 재기(F-05-9-t1 고정 일정, `2026-12-08-f059-k10-r3`): 3회 모두 무효 — 대역 API가 큐 비움 보고 `PUT /v1/scanner/queue-reports/{eventId}`를 몰라 예상 밖 경로 56~61건. 참고로 간격 중앙값 2초는 지켜졌고 제품 한 건 주기가 2초보다 길어 평소 p95 4.5~9.8초(무효 값). 소유자 결정 (가)(2026-12-08, ADR-0446): 제품과 2초 간격 [가정]을 그대로 두고, 대역 API 고침(T1) 뒤 유효한 다시 재기가 미달이면 '미달(받아들임)'으로 적는다(통과로 적지 않는다). 2026-12-11 F-08-measurements T2(`2026-12-11-f059-k10-r4`, `r5`, `r6`): r4(06:40:19~07:17:01) 3/3 유효·미달·(b)(c) 통과, r5(10:19:59~10:56:43)는 r1 하네스 무효(읽음 316·판정 요청 314)·r2~r3 유효·미달, r6(10:59:09~11:35:50) 3/3 유효·미달(받아들임). r6 세 회차 모두 `valid:true`·`invalidReasons:[]`·`unknownPaths:0`, `queueReportsCount` 61·61·61(모두 pending 0), 결과 없음/오류 27/27·27/27·24/24, 평소 p95 9,830.5·9,882.8·9,847.1ms, 전환 최대 9,988.0·9,991.0·9,989.9ms, 복구 전 큐 140, 올린 기록 316/340, 간격 중앙값 1,999.5·1,998.95·1,998.6ms·초과 0, 호스트 CPU 3.81·2.83·2.46%. (b) 응답 유실 같은 ID 재전송·(c) 변경분 중단 뒤 환불 적용 통과. T1 `queueReports` 계측·판정 차단 닫힘. 통과로 쓰지 않는다. 보고서 docs/review/measurements/F-05-9-k10.md 2026-12-11 두 절·2026-12-16 재대조 절 |
| O-T41 | 측정 |  | 측정 창 3 / F-05-9 | 실측(PC, Chromium 흉내) `2026-11-27-f059-k10-r2`: 온라인 27.56~27.61/분·오프라인 27.59~27.60/분, 중앙값 비율 100.02% ≥90%, 3+3회 유효, 큐 291~292건을 123~136ms에 소진. 절대 27.6/분은 2초 유지의 닫힌 고리 레인 값(서버 용량 아님)이며 NFR-010 게이트 60/분 환경에는 미달. 보고서 docs/review/measurements/F-05-9-k10.md. 2026-12-16 재대조: 위 `2026-11-27-f059-k10-r2`는 트리 `c07a0e182`(F-05-10 판정 Worker·F-05-9-t1 T1 하네스 고침 **앞**)의 값이다. 2026-12-11 측정 창은 O-T41을 다시 재지 않고 '제품·도구가 바뀌지 않아' 인용으로 적었으나 현재 트리와 위 트리는 `apps/scanner`·`tools/web-checks/scanner-k10` 55파일이 달라 인용 조건을 만족하지 않는다(계획 `docs/review/plans/GAT-350-2026-12-16.md`). 현재 트리 O-T41 3+3회는 **미측정**이며 GAT-350은 재측정(각 10분±5초, 6회) 전에는 완료가 아니다 |
| FX-T5 | 측정 | B | F-04-18 | 리플레이 화면 §7.1 성능(필터 p95 50ms·프레임 p95 20ms·INP·힙·첫 JS/Worker 번들)은 기준 기기 측정이 필요하다. 2026-11-27 동결 로컬 시험은 판정 함수(`p95`·`perfStatus`)와 빈 측정이 합격하지 않는 경계만 `FX-T5 ①`로 고정했고, 실제 GPU·브라우저·Worker 측정은 미실행이다. 동결을 풀어 구간 측정 창을 열 때 잰다. 2026-12-02 headless Chromium(SwiftShader) 참고값만 남겼다: 24,000행 조사 파일 main 1,705ms·filter p95 262.3ms·frame p95 166.7ms로 목표 미달이며 기준 기기 판정이 아니다(`tools/web-checks/forensics/replay.spec.mjs`) |
| FX-T22 | 측정 | B | F-04-19 | 2026-12-10 T2 1/10 측정(실측(PC), ClickHouse 24.12.6.70·PostgreSQL 18.7, runId `2026-12-10T22-33-f0419-t2-1-10-r1`). 요청 1,000,000·단계 200,000·행동 110,000·연결 100,000행에서 기록 고정 **35,983ms**(중앙, 3회)와 후보 만들기 **13,010ms**(중앙, 후보 2·지문 동일)를 제품 `inv-forensics` CLI로 쟀다. ×10 `[추정]`은 359,831ms(6.00분)·130,100ms(2.17분)로 §7.2 목표(10분·20분) 안이다. 연구 내보내기 POST/GET은 제품 컨트롤러로 POST 2.8ms·GET 119.1ms(39MB, PostgreSQL 저장소 경로 14.3·7.1ms), 1M행 파일 만들기 하네스 756ms다. 리플레이 파일 242ms·증거 묶음 186ms는 **하네스**뿐이다. 실제 `ResearchSilverSource`·`InvestigationReplaySource`·`EvidenceInventory` 어댑터와 ClickHouse 26.8·S3·ops-research·여러 파드·브라우저·FX-T2는 **미실행**이므로 '통과'로 쓰지 않고 상태를 `측정`으로 둔다. 결과 `docs/review/measurements/F-04-19.json` |
| V-T26 | 측정 |  | 미정 | 새 상품 유형 추가 리드타임은 셋째 유형(VIP)을 더하는 PR의 첫 커밋부터 데모 배포까지를 잰다. BAT-600은 기본 유형 둘(`MERCH`·`PARKING`)만 만들고(ADR-0300 결정 1), 셋째 유형 PR과 데모 배포 단계가 BUILD_ORDER에 아직 없다. 유형 검사와 속성 검증 잡의 동작은 V-T46이 시험한다 |
| Q-T2 | 측정 |  | HOT-460 | PRF-220 v1 합본 K1 1천·1만 측정(2026-11-11-k1-v1-local-1k-r1~r3·10k-r1~r3). 1천은 entry p99가 한 번 39/1000 위반, 1만은 진입 p99 132~250/10000·실패 43~141건으로 목표 미달. 10만·외삽·비례 효율은 HOT-460. F-08-8 창 1(2026-11-24~25, 2GiB 편차): 1k 1/3 pass, 2k·4k·6k·10k 유효 미달, 100k r1·r2 무효·r3 skip → 결과 fail. 10만이 없어 V-T4는 판정 못 함 |
| Q-T5 | 측정 |  | PRF-220 | `numberbatch` TLS 켬 3·끔 1(2026-11-11-numberbatch-tls-r1~r3·notls-r1). 켬 p99 4.308·4.308·4.265ms, 끔 4.181ms, valid. 판정 기준 200ms 통과 |
| SR-T13 ① | 측정 |  | BAT-167, F-08-9 | 오픈 직전 몰림·무작위 입력에서 검색·자동완성 원본 p95와 검색 전용 연결 묶음 대기·503을 로컬 k6로 잰다(ADR-0271 결정 5, 계획 docs/review/plans/BAT-165.md 웨이브 7). 결과 docs/review/measurements/BAT-165-sr-t13-search.md: 미달(2026-11-16 M-1, 공연 1만·2만, 검색 503 65~84%·성공한 검색 서버 p95 0.9~1.7초, 자동완성 받는 쪽 p95 0.5~1초). BAT-166 다시 재기(docs/review/measurements/BAT-166-sr-t13-search.md, 2026-11-19, R-695): 공연 1만 통과, 2만 미달(다시 재기 2의 3회 중 1회 무작위 검색 p95 328ms, 1회 299ms 경계. 503·게이지·자동완성은 기준 안). 남은 몫은 BAT-167에서 같은 무대로 다시 잰다. BAT-167(docs/review/measurements/BAT-167-sr-t13-search.md, 2026-11-20, R-715): 공연 1만·2만 모두 통과(유효 회차 각 3). 2만 무작위 검색 받는 쪽 p95 112~116ms, 검색 503 0%, 게이지 0%. 1만은 가장 느린 회차가 검색 149ms·503 0.17%. F-08-9(2026-11-27, 검색 전용 2차 창, `2026-11-27-search-10k-f089`·`2026-11-27-search-20k-f089`): 10k는 유효 3회 가운데 첫 회차 random 검색 503 1.08%로 fail, 20k는 3회 모두 pass다. SR-T13 ① 전체는 fail(10k). NFR-028은 p95(검색 175.3ms·자동완성 34.6ms)·골든 100/100·사전 판 지연 17.35초·SR-T15 ① 2/2로 pass다. 결과 docs/review/measurements/F-08-9.md. 2026-11-28 재시도 창에서는 검색을 다시 재지 않았다(이전 창 결과를 그대로 인용). 2026-12-04 F-10-1 장부 범위에서 빼고 F-08-9(HOT-490)가 맡는다. 10k 미달을 끝으로 볼지는 소유자 결정 대기다(ADR-0418 결정 5·8) |
| SR-T13 ② | 측정 |  | BAT-056 | BAT-056 측정 창에서 gw-fan 검색 IP 한도를 클러스터 안 k6로 잼(2026-11-18, 성능 장부 `2026-11-18-bat056-ms-ip-single`·`-many`·`-mixed`·`-v6-64`). 통과: 한 IP 통과 3,000·3,001건 ≤ 상한 3,050, 넘은 요청 모두 429와 `Retry-After`, 서로 다른 IP 1,000개·2만 개는 429 0건. IPv6 /64 안 주소 100개는 429 0건(관찰, W7-CON-05 근거). 결과 docs/review/measurements/BAT-056-gateway-breaker.md §8. 한도 설정을 보는 kind 시험 `SR-T13 ②`(tools/local/e2e/gateways.e2e.mjs)는 BAT-055·BAT-060에서 통과 |
| V-T43 ① | 측정 |  | BAT-056, BAT-058 | 정상 부하 503 0건을 kind에서 스윕으로 잼(2026-11-18, 성능 장부 `2026-11-18-bat056-ma-*`·`-mb-*`). 통과: 고른 동시·연결 128·보류 16에서 3회, 운영 첫 값 2,400·300에서 1회 모두 503 0건·Envoy 넘침 0. 잰 포화 처리량(vCPU 하나 2,600/s)·k(10.6, Envoy 일꾼 32의 고정 몫)가 첫 값의 입력과 달랐다. 결과 docs/review/measurements/BAT-056-gateway-breaker.md. BAT-058 첫 측정(2026-11-19, 일꾼 2·프록시 CPU 요청 100m 무대, 성능 장부 `2026-11-19-bat058-aa*`·`-ma-*`·`-ops-*`·`-mw-*`): r_min 64 3회 통과·k 5.0, 그 값으로 셈한 gw-queue 3,120·390에서 정상 부하 503 0건·넘침 0, 일꾼 수를 지운 틀린 판은 실패. 셈한 값(나머지 넷 7,800·975 포함)은 적용 보류다(감독 결정, 리뷰 RV-01·RV-02). 진단 측정(2026-11-19, gw-queue만 CPU 요청 2, 성능 장부 `2026-11-19-bat058-dx-*`)이 A/A 0.06%·일꾼 2·r_min 48 3회 통과(32와 40 한 번 실패)·k 3.9로 결정 규칙을 채워 운영 값을 gw-queue 2,434·305, 나머지 넷 6,084·761로 정했다. 결과 docs/review/measurements/BAT-058-gateway-workers.md |
| V-T43 ② | 측정 |  | BAT-056, BAT-058 | 과부하(진입 지연 500·100·50ms 고정, 각 3회)를 kind에서 잼(2026-11-18, 성능 장부 `2026-11-18-bat056-mc-*`). 통과: 9단계 모두 게이트웨이 503 p99 0.83~1.42ms ≤ 3ms, 503 모두 `Retry-After: 2`·Problem, 처리 중 최대 ≤ 상한, 결과 파일과 장부 판정이 같음(리뷰 N1 대조). 결과 docs/review/measurements/BAT-056-gateway-breaker.md. BAT-058 첫 측정(2026-11-19, 일꾼 2 무대, r_pc 66, 성능 장부 `2026-11-19-bat058-mc-d500-*`·`-mc-d50-*`): 진입 지연 500·50ms 각 1회 503 p99 2.02·1.54ms, 503 모두 `Retry-After: 2`·Problem, 처리 중 최대 66 ≤ 66, 결과 파일과 장부 판정 같음(그 r_pc를 낸 잰 값은 적용 보류). 진단 측정이 정한 운영 값(r_pc 49)에서 ②는 진단 차례 밖이라 다시 재지 않았다. 결과 docs/review/measurements/BAT-058-gateway-workers.md |
| V-T44 | 측정 |  | BAT-056 | 문서 인용: Istio 1.24 공식 성능 문서(https://istio.io/latest/docs/ops/deployment/performance-and-scalability/, 그림 `istio-1.24.0-fortio-99.png`, 2026-11-18 구현·검증 담당이 대조), 웨이포인트 p99 증가 0.407~0.573ms ≤ 2ms라 앰비언트를 쓴다. 결과는 docs/verification.md V-T44 행 끝 |
| S-T1 | 측정 |  | PRF-220 | 1개 좌석 1,000명 동시 경합. v1 K2 TLS 켬 3·끔 1(2026-11-11-k2-v1-hot-tls-r1~r3·notls-r1)은 발생기 놓침 920~1,504로 모두 무효, p99 271~318ms·서버 p99 250~270ms로 목표(50ms) 미달. 서비스 분리 뒤 HOT-460에서 다시 잰다. F-08-8 창 1(2026-11-24~25, 2GiB 편차): K2 인기 r2·r3 유효 p99 253·263ms·p99.9 4.1% 초과로 S-T1 미달, r1·흩음 무효, TLS 끔 짝 무효. 결과 fail |
| S-T8 | 측정 |  | PRF-140 | Hard Sale 최종 경합. 판정이 부하 수치다 |
| S-T9 | 측정 |  | 구간 측정 | Redis 주 노드 장애 복구 |
| S-T16 ② | 측정 |  | BAT-090 heavy gate | 탈취 거부(서명 변조·재전송·다른 세션 키)는 `services/purchase-svc/test/purchase-session-theft.test.ts`가 본다. 정상 요청 확인 p99 1ms는 2026-11-13 3회 반복 중앙값 전체 9.7101ms·Redis 제외 3.8070ms·MAC만 1.1281ms로 **미달**(보고서 §4) |
| S-T23 ⑥ | 측정 |  | 구간 측정 | 옮기기·되돌리기 Lua 200개가 이 PC에서 p50 1.6ms·p99 2.0ms로 1ms [가정]을 넘었다(docs/review/pilot-purchase-path-perf.md). 다시 여는 동안의 홀드 p99 50ms는 아직 못 쟀다. ①~⑤는 자동 시험이다 |
| S-T27 | 측정 |  | 구간 측정 | 좌석 샤드 하나의 처리량 상한. 판정이 부하 수치다 |
| S-T35 ⑥ | 측정 |  | PRF-220 | `lua-compare` A/A p50 ±2.1~6.7%·p99 ±4.6~15.9%. `end-session` p50 1.583/1.769, `order-hold` p99 1.216로 A/A 폭을 넘어 S-T35 ⑥는 보류 |
| P-T1 | 측정 |  | HOT-470 | K7 카오스 장애 주입 1만 건. v1 K7 ② 2026-11-11-k7-v1-fault-r1·r2는 발생기 놓침 1,068·1,157, 시나리오 오류 179·199로 무효. P1~P4·P6·S1·S4는 PASS, P3은 새 시작 시각으로 PASS. F-08-8(HOT-470)이 v1 합본 무대에서 이중 결제·P3·P6·좌석 누수를 다시 잰다(계획 docs/review/plans/F-08-8.md). ticket-svc 5분 중단·망 끊김·웹훅 중복 주입·이중 발권·일일 대사 불일치는 측정 못 함(ADR-0373 동결 선행): 그 몫을 넘겨받은 HOT-480(F-08-9)이 동결이고, v1 합본 무대에는 ticket-svc가 없다(늘 발권하는 대역). F-08-8 창 1(2026-11-24~25, 2GiB 편차): K7 ② 3회 모두 발생기 무효(dropped 2,335~2,698)지만 불변식은 PASS 15·SKIPPED 2(S3·P5)로 이중 결제·P6·좌석 누수 0. P-T1은 부분(동결 선행 몫 + 발생기 무효). F-08-9(2026-11-27, `2026-11-27-pt1-f089`): 발생기 dropped 2,511·시나리오 오류 961로 무효. 불변식 PASS 15·SKIPPED 2(S3·P5), P6 0. P-T5·P-T1 누적 시뮬레이터 원장 대조 승인 3,368=기록 3,368·missing 0·duplicatePayments 0. Toxiproxy·웹훅 중복·ticket-svc 5분 중단·이중 발권·일일 대사는 미측정. 성능 장부 `2026-11-27-pt1-f089`는 `valid:false`. 결과 docs/review/measurements/F-08-9.md. F-08-9(2026-11-28, `2026-11-28-pt1-f089`): 발생기 dropped 1,214(1차)·841(2차)로 무효. 불변식 PASS 15·SKIPPED 2(S3·P5), P6 0. 누적 시뮬레이터 원장 10,899=10,899·missing 0·duplicatePayments 0. 웹훅 중복 sent=2·processed=1. Toxiproxy 토글은 로그 인코딩 때문에 미적용. ticket-svc 5분 중단·이중 발권·일일 대사는 미측정. 성능 장부 `2026-11-28-pt1-f089`는 `valid:false`. 결과 docs/review/measurements/F-08-9-retry.md |
| P-T4 | 측정 |  | 구간 측정 | 결제 접수 p99 |
| P-T5 | 측정 |  | 구간 측정 | 결제 최종 확정 p99 |
| P-T11 | 측정 |  | 구간 측정 | Degraded 결제 모드 |
| P-T22 | 측정 |  | 구간 측정 | PG 한도 추정 모델 |
| FE-T10 | 측정 |  | LCH-200 | 좌석맵 성능과 네트워크(측정 캠페인). 2026-11-25 F-08-1 랩(`tools/web-checks/seats/lab.spec.mjs`, `docs/review/measurements/F-08-1.md`): 5만 석·412×823·CPU 4배·20회에서 Worker 통과(첫 그림 p75 169ms·INP p75 16ms·LCP 56ms·CLS 0·긴 작업 0·메시지 p95 최대 0.30ms), Canvas(메인 스레드 대체)는 메시지 p95 최대 3.90ms로 실패. v0는 2026-11-03 K5 문서 인용(INP p75 88ms·긴 작업 31). 망 흉내는 껐고 Worker 첫 그림은 보정 전 값이다. 2026-12-08 공식 망 흉내 20회(왕복 150ms·1.6Mbps, 랩 서버 br 전송 F-08-1-net, 장부 `2026-12-08-f081-lab-net-r2`): Worker 유효 20/20, 첫 그림 p75 1,525ms(INP 16ms·LCP 328ms·CLS 0·긴 작업 0·메시지 p95 최대 0.60ms는 한도 안), Canvas는 호스트 부하로 무효. 이 실행은 빈 캐시 조건이라 '최악의 경우' 참고값이고 FE-T10 판정이 아니다. 소유자 결정(2026-12-08, ADR-0446)으로 FE-T10 첫 그림은 대기 중 미리 받은 캐시 상태에서 잰 값으로 판정하며(docs/frontend.md §5.8 '판정은 둘로 나눈다'), 그 조건의 공식 20회는 아직 없다. 압축 없이 잰 앞 실행(`r1`)은 무효  2026-12-16 공식 20회 개발 랩·대기 중 미리 받은 캐시(장부 `2026-12-16-f081-lab-warm-r1`, fail; `docs/review/measurements/F-08-1.md` §8): Worker 20/20 유효·**미달**(첫 그림 p75 1,313.5ms > 1,000ms; INP 16ms·LCP 244ms·CLS 0·긴 작업 0·메시지 p95 최대 1.8ms는 한도 안), Canvas(비교용) 20/20 유효·실패(첫 그림 p75 1,078.1ms·메시지 p95 최대 11.8ms·긴 작업 6건 합 484ms). 호스트 CPU 표본 46개 중앙값 7.2%·p95 9.4%·최대 13.1%. 1차 확인 실행(09:34:28~09:38:46)은 호스트 CPU 표본이 없어 공식 판정에 쓰지 않았다. 원인 관찰: develop 랩(`seats/page/main.ts`)의 좌석맵 `await import` 늦은 묶음이 `seats/preload.mjs` 미리 받기 목록에 없어 첫 그림까지 청크를 따로 받는다. FE-T10은 통과가 아니며, 좌석맵 늦은 묶음 미리 받기 여부(제품·정본 결정) 뒤 다시 잰다. 2026-12-24 공식 20회(늦은 묶음 미리 받기 뒤, 장부 `2026-12-24-f081-lab-warm-r2`, fail; `docs/review/measurements/F-08-1.md` §9): Worker 20/20 유효·**미달**(첫 그림 p75 821ms는 한도 안, 메시지 p95 최대 2.5ms > 2ms·긴 작업 2건). 같은 날 대조 실행으로 PC 환경이 2026-12-16과 달라진 것을 확인했다. |
| FE-T33 | 측정 |  | LCH-200 | 좌석맵 에디터 편집 캔버스(Konva)의 끌기·돌리기 프레임과 INP(측정 캠페인 wbs 7.5.2). BAT-150(HOT-220)은 같은 조작을 로컬에서 한 번 재어 커밋 본문에 적고, 결과를 남기는 판정은 측정 창에서 한다 |
| FE-T29 | 측정 |  | F-03-6 | MF 기준선과 한 앱 기준선 비교(같은 화면·같은 위젯 판, 3회 중앙값)를 로컬 PC에서 쟀다(2026-11-25, 커밋 11bcd73a7). 결과 docs/review/measurements/F-03-6.md, 성능 장부 `2026-11-25-fe-t29-console-mf`·`…-single`(kpi FE-T29, profile local-lab, evidence 측정함). 첫 그림 중앙값(빈/채운): MF 1346/342.4ms, 한 앱 1246.1/334.6ms. A/A 흔들림 6.3%·2.2%. 첫 JS MF 221.8kB·한 앱 213.7kB(0.963). 다시 빌드 MF 5225ms·1폴더, 한 앱 29121ms·7폴더. 두 빌드 격리 3/3. 관제 API는 같은 값을 내는 Node 대역이고 Docker·kind·실제 ops-svc는 쓰지 않았다 |
| FE-T32 | 측정 |  | 구간 측정 | 시범 범위 표의 분류(차례 반영 측정)를 옮겼다. 판정 ①~④는 가짜 시계로 도는 PR 시험으로도 볼 수 있어, 이 영역을 고치는 묶음에서 다시 본다 |
| V-T6 | 측정 |  | 구간 측정 | G-02 대체 장애(로컬 좌석 Redis 주 노드 강제 종료) |
| V-T18 | 측정 |  | HOT-500 | 2026-11-27 동결 로컬 트랙 계획·시험(측정 준비) 끝, 측정 전(미측정). 세 구성 가운데 로컬은 (가) 한 프로세스 합본·(나) 역할별 배포만 재고, (다) 10개 서비스는 로컬 v1 무대에 배포가 없어 미측정이다. 2026-12-02 `lane4-f10` 측정(일부, 유효 0): bundle × 진입 0% × 1(`2026-12-02-split-bundle-none-r1-f0810`)은 결제 접수 0건·발생기 dropped 34,178·시나리오 오류 9,676, by-role × 진입 0% × 1(`2026-12-02-split-by-role-none-r1-f0810`)은 결제 접수 319건·p99 34,297.6ms·오류율 25.39%·dropped 42,717·시나리오 오류 315로 둘 다 무효다. 장부 `docs/perf-ledger/runs/2026-12-02-split-*-f0810/`의 `experiment`는 `split-3way:bundle`·`split-3way:by-role`이고 `valid:false`다. 3회 반복·진입 100·120%·(다) 10개 서비스는 미실행/미측정이라 V-T18은 **부분(미측정)**이며 통과가 아니다. 2026-12-03 새 `lane4-f10` bundle 3복제·발생기 3대에서 결제 300 TPS를 2회 더 시도했으나 r1 접수 62건·dropped 3,263·오류 4,427, r2 접수 23건·dropped 2,184·오류 5,958로 둘 다 무효였다. 계획 §6.5의 무효 2회 연속 규칙으로 3번째는 미실행이고 V-T18은 부분(미측정) 유지다. 결과 docs/review/measurements/F-08-10.md. F-08-9의 무효·부분 값과 F-08-8 K1·K2·K7 판정을 다시 쓰지 않는다 |
| V-T19 | 측정 |  | F-04-8 | 2026-12-02 사다리(실측(PC), 18:42~19:14 KST, `f3ba0ab27` 트리에서 18:41 빌드). 요청 사다리: 2,000건/초 60초는 도구 pass(3,315ms)이나 호스트 CPU p95 99.6%(13/44 표본 90% 초과)로 계획 §8 무효, 5,000 pass(3,626ms), 10,000 pass(4,123ms, 60초 한 창·경계), 20,000 **fail**(197,800ms, steady 58,354ms, 1분 창 59,344~200,851ms). 아래쪽 탐색 15,000도 **fail**(98,599ms, steady 53,822ms)로 통과/실패 경계는 10,000~15,000건/초. 30,000은 20,000의 1분 창 59~201초와 첫 drain 180초 초과 때문에 §6 S2에 따라 미실행. 누락률은 전 구간 0%, 발생기 최종 실패 0. 강제 종료 정확성은 2,000(스모크)·5,000·10,000건/초에서 고유 수·금액·커버리지 차이 0이나, 10,000은 따라잡기 136.6초로 S3의 120초 [가정] 초과, 5,000도 kill 뒤 신선도 미회복(p95 56,457ms). 따라서 V-T19 ①②③은 30,000건/초 기준 **미통과(미측정)**이고 통과로 쓰지 않는다. ST-T17·C-T14(ops-svc `/metrics`)·성능 장부 반영은 남는다. 결과 docs/review/measurements/F-04-8.md, 계획 §10 '2026-12-02 사다리' |
| V-T27 | 측정 |  | HOT-480 | Outbox 폴링 릴레이 측정 — F-08-9(2026-11-27, 수동 실행 `2026-11-27-relay-fault-f089`): 무효. `f089_sent` 22,680,000행을 넣었지만 18:14:36까지 outbox 17,534,856행(77.3%)만 `sent_at`을 받았고 5,153,000행이 남았다. 릴레이 OOM·브로커 CrashLoop·토픽 소실로 빠진 행·순서·`eventKey`를 판정하지 못했다. 지연 p99 93.947초(178표본)·222.335초(257표본)는 [가정] 문턱 200ms를 넘지만 무효라 판정에 쓰지 않는다. 결과 docs/review/measurements/F-08-9.md. 2026-11-28 재시도(수동 `2026-11-28-relay-fault-f089`): 부하·유실 증거는 유효. `f089_sent` 22,680,000 = `f089_received` 22,680,000, missing 0·순서 0·`eventKey` 0·`maxKeyRepeats` 1,260, outbox 미전송 0. lag p50 57.786초·p99 147.362초, batch p99 4.156초, published 평균 11,950/s, DB CPU 99.08%(1코어) vs 기준 30.0%(+69.1%p)로 트리거 relay-lag·batch·db-cpu. 같은 실행 P-T5와 V-T28 리더 변경이 없어 무효(부분). 결과 docs/review/measurements/F-08-9-retry.md |
| V-T28 | 측정 |  | HOT-480 | Outbox 릴레이의 순서와 유실 — F-08-9(2026-11-27, 같은 수동 실행): ① 리더 SIGSTOP 20초에 대기 복제가 리더 1·옛 리더 0이 된 것만 확인(부분). ② Kafka 정지는 PID를 잘못 잡아 신호가 닿지 않았고 이어 브로커가 CrashLoop, ③ DB 연결 3개 끊기는 토픽 소실 뒤라 무효. 빠진 행 0·같은 키 순서 0·`eventKey` 같음·리더 변경 시간은 판정하지 못했다. `f089-faults.ndjson`의 Kafka 두 줄은 `applied:true`로 잘못 적혔다. 결과 docs/review/measurements/F-08-9.md. 2026-11-28 재시도(`2026-11-28-relay-fault-f089`): 무효. ① leader-stop 주입이 릴레이 컨테이너에 `kill` 실행 파일이 없어(`exec: "kill": executable file not found in $PATH`) 적용되지 않았고, 주입기 예외로 ② 30초 정지·③ DB 연결 끊기도 시도되지 않았다. `faults.ndjson`에 `applied=false` 3줄로 남겼다. 결과 docs/review/measurements/F-08-9-retry.md |
| NFR-007 | 측정 |  | 출시 뒤 운영 측정 | 공연 페이지 30만 RPS는 CloudFront 서버 엣지 계측과 RUM으로 판정한다. 2026-11-12 BAT-210이 30만 RPS의 셈 근거(100만 × 30% × 2회 ÷ 10초 × 5건 [가정])를 docs/architecture.md §9.1에 적었다. 실제 CloudFront·RUM 측정은 출시 뒤 클라우드 계정이 있을 때 한다 |
| D-T19 ④ | 측정 |  | BAT-075 | 쿠버네티스 기본 준비 프로브(10초·시간 초과 1초·연속 3회)로 이벤트 루프를 2초씩 막는 비교를 로컬 kind에서 돌려, Service에서 빠진 파드 수와 그 시각을 적는다(판정이 아니라 값의 근거 기록, docs/devops.md D-T19 ④). 결과 docs/review/measurements 폴더의 새 파일 `BAT-075-probes.md`. ①~③은 BAT-075 시험이다(2026-11-19 계획) |
| D-T33 ③ | 측정 |  | BAT-085 | 로컬 kind가 끌어오기 비밀 없이 공개 GHCR 이미지의 다이제스트를 받는지 잰다(예: Kyverno 이미지). 우리 패키지의 실제 익명 끌어오기는 첫 출시 후보 게시와 패키지 공개 설정(소유자 몫) 뒤로 미룬다(docs/devops.md D-T33, ADR-0318 결정 6). 결과 docs/review/measurements/BAT-085-ghcr.md. 2026-11-20 구현 시점에는 Docker/kind를 돌리지 않았다(시험·검증 담당 몫, Docker 잠금 필요). 2026-11-20 BAT-085 완료(R-717) 때도 재지 않았다: 검증 2의 kind e2e 5/5는 GHCR 익명 끌어오기를 넣지 않았고, 계획·감독 결정대로 첫 출시 뒤로 미룬다 |
| Q-T22 | 측정 |  | OPS-220 | 허니팟 정밀도 표본 검토(100건 [가정])의 정밀도 추정은 BAT-197에서 뺐다(새 `reviewKind`·원천·집계와 화면 상태가 필요해 따로 묶는다, 감독 결정 2026-11-21). OPS-220이 하한 측정과 함께 정한다 |
| V-T4 | 측정 |  | F-08-2 | 창 1(2026-11-24~25, 2GiB 편차) K1 v1: 1천 1/3 pass, 1만 0/3 pass, 10만 r1·r2 두 번 연속 무효(발생기 dropped 약 3,000·1,300)·r3 skip. 세 점 가운데 10만이 없어 V-T4는 **판정 못 함**이다. 실행 ID `docs/perf-ledger/runs/2026-11-24-k1-v1-local-*`. 창 2 MSR-020의 X₁·N은 별개 항목(V-T2·V-T17·진입 설계 식)이다 |
| Q-T59 ⑦ | 측정 | A | 구간 측정 | 제한된 계정 1%가 섞인 입장 부하(초당 1,000번호)를 넣어 입장 확정 p99와 제한 계정의 입장 자리 미사용을 재는 항목이다. 단위·통합 시험(`services/queue-svc/test/booking-restriction-admission.test.ts`, `services/ops-svc/test-int/booking-restriction-e2e.int.test.ts`)은 제한 집행의 정확성만 보고 부하 수치는 재지 않는다. k6 시나리오와 측정 창이 아직 없어 2026-12-02에는 **미실행**이며, F-06-4 계획 §5-3에 남긴다. F-05-11의 `loadtest/scenarios/transfer-race.js`처럼 뒤에 시나리오를 더하고 측정 창에서 판정한다 |
| Q-T61 ⑤ | 측정 | A | F-08-2 | 진입 부하(`local-100k`)에서 조사 사본을 켜고 끈 p99와 수집기가 버린 줄 수다. 이 PC에서 재는 T2 측정이고 `investigation.requests`를 읽는 `inv-ingest`(F-04-10)가 있어야 잰다. ①~④는 F-01-8의 정적·단위 시험으로 닫았다. F-01-8 목표(T1+T3) 밖이라 측정 창 F-08-2로 옮겼다(2026-12-04, ADR-0418) |

## F-07-13(2026-11-27, 구현 리뷰 반영)

- 새 시험: `services/identity-svc/test/partner-account-security-http.test.ts` 14건(경로 여섯·재인증·404 토큰 미소비·경쟁 시 404·장애), `apps/partner/src/_pages/partner-settings/model/account-live.test.mjs`·`ui/account-wiring.test.mjs`(화면 모델·배선·복구 코드 다시 읽기·패스키 취소 문구). identity 774·partner 256 그대로.
- 게이트: `node tools/ci/gateway-routes.mjs --check`를 계획 §9에 더했다(IR13-01, 6건 → 0).
- 남은 위험: 실제 TOTP 앱·브라우저 패스키 창·PostgreSQL·Drizzle·0040 적용·Redis는 `미실행`이다. 비밀번호·패스키 줄은 비활성 표시이고 QR 코드는 없다. 관제 SCR-028의 같은 줄은 이 기능에 넣지 않았다.

## BAT-085 완료(2026-11-20, R-717)

BAT-085(BAS-150)가 2026-11-20에 끝났다. 아래 항목의 상태·수는 바꾸지 않고 근거만 더한다(자동 시험 8·측정 1 그대로).

| 항목 | 근거 |
| --- | --- |
| D-T11 ② | kind e2e: 테스트 키로 서명한 로컬 이미지 입장, 서명 없음·다른 키·초기 컨테이너 서명 없음 거부(검증 2, `tools/local/e2e/kyverno.e2e.mjs`) |
| D-T18 ② | kind e2e: command·`NODE_OPTIONS`·`sh -c "node …"`·`--inspect` 다섯 사례 판정(검증 2) |
| D-T28 | `gitops-check --check`: prod 오버레이 렌더와 메시 필수 검사 통과(통과 2·건너뜀 3) |
| D-T32 ② | 단위 시험 GV-02·RV-05(빌드 잡 캐시 금지·release/hotfix `--no-cache`) |
| D-T32 ③ | 단위 시험 GV-03·GV-04(고정물). 실제 cosign 출력은 승격 이미지가 없어 첫 승격 PR에서 더 본다 |
| D-T33 ① | 정적 `GV-05 [ASVS v5.0.0-13.2.5]` + kind 데모 Audit 입장 |
| D-T33 ② | 정적 `GV-06` + kind 운영 Deny(GHCR·`peaket-evil`·다른 계정 ECR 거부, PEAKET ECR 입장) |
| delivery:v5.0.0-13.2.5 | `[ASVS v5.0.0-13.2.5]` 태그가 붙은 GV-05·GV-06 + 정책 적용 |
| D-T33 ③ | 측정은 미룸(첫 출시 뒤). 위 측정 표의 행 그대로 |

## 다른 단계

시범 범위 표에서 '다른 단계 몫'이던 행 가운데 S-T2는 옮기지 않았다. 불변식 검사기 시험(`services/invariant-checker`)이 이미 이름을 달고 있어 자동 시험이다.

| 항목 | 상태 | 등급 | 정할 곳 | 근거·사유 |
| --- | --- | --- | --- | --- |
| S-T19 | 측정 |  | BAT-090 heavy gate | 자동 배정 1,000건 동시·1순위 매진·분리 조합. 단위 시험은 후보·분리·수동 전환을 본다. 2026-11-13 측정: 100 동시×10묶음 1,000/1,000·중복 0·수동 0, 문자 그대로 1,000건 동시는 로컬 단일 Valkey 100ms 마감에서 503(무대 한계, 보고서 §5) |
| S-T20 | 측정 |  | BAT-090 heavy gate | 자동 배정 순서 공정성. 2026-11-13 측정: 같은 조건 순차 10건×2회 R0001~R0020 동일·굶주림 0(보고서 §6) |
| S-T22 | 다른 단계 |  | 미정 | 판매 종료 뒤 홀드 |
| S-T34 ①~③ | 다른 단계 |  | HOT-420·BAS-140 | 좌석맵 해석 작업 배포의 자격 증명·나가는 통신·메시 신원은 배포 상태(BAS-140)와 메시·NetworkPolicy(HOT-420, D-T36)가 정한다. 코드 몫(자격 증명 환경 값이 있으면 뜨지 않음)은 BAT-145가 [ASVS v5.0.0-15.2.5]로 시험한다(ADR-0257 결정 5) |
| P-T14 | 다른 단계 |  | 미정 | PG 시뮬레이터 전환 |
| P-T18 | 다른 단계 |  | 미정 | 공제율 산정 정확도 |
| P-T19 ② | 다른 단계 | A | GAT-300 | CS 처리함의 '취소 무효' 확정은 예외 환불과 같은 돈·티켓 상태 전이라 GAT-300이 만든다(2026-11-23 GAT-280에서 옮김, ADR-0364 결정 7). 건 열기·기한은 GAT-280(F-06-2)이다. ①③(마감 뒤 입장 기록 대조와 환급)은 GAT-090(BAT-420)의 시험 이름으로 정한다(2026-11-16 세부 나눔, docs/features/payment.md §11 P-T19) |
| P-T20 | 다른 단계 |  | 미정 | 회차 취소 일괄 환불 |
| P-T21 |  | A | GAT-080 | 취소 멱등성과 재시도. 2026-11-16 BAT-415 장부 범위로 옮겼다(감독 승인). 이제 이 묶음의 시험 이름(P-T21)으로 상태를 정하므로 '다른 단계'를 지우고 등급만 남긴다(docs/features/payment.md §4.1 '취소 건 기록과 기대 잔액') |
| P-T42 |  | A | LCH-010 | 굿즈 재고 예약 만료(core-svc shop). 2026-11-18 BAT-600 장부 범위로 옮겼다(계획 docs/review/plans/BAT-600.md). 이제 이 묶음의 시험 이름(P-T42)으로 상태를 정하므로 '다른 단계'를 지우고 등급만 남긴다 |
| P-T59 |  | A | LCH-030 | 택배 결제대금예치 결제(에스크로 상점·`escrowProducts`·`pg_store`, ADR-0313). BAT-605가 구현했고 시험 이름으로 상태를 정한다 |
| P-T60 |  | A | LCH-030 | 굿즈 가상계좌 입금 대기(O2~O4, 입금 기한·재고 연장·상태 표시, ADR-0314). BAT-605가 구현했고 시험 이름으로 상태를 정한다 |
| P-T61 |  | A | LCH-030 | 구매자 취소(I2·I16, 배송비·부분 취소·에스크로 전체 취소, ADR-0315). BAT-605가 구현했고 시험 이름으로 상태를 정한다 |
| P-T62 |  | A | LCH-030 | 구매자 반품 요청(I7~I10, 7일·3개월·LOCKED, ADR-0315). BAT-605가 구현했고 시험 이름으로 상태를 정한다 |
| P-T63 |  | A | LCH-030 | 굿즈 취소의 환불 계좌와 재인증(`SHOP_CANCEL_REFUND_ACCOUNT`, ADR-0293·0315). BAT-605가 구현했고 시험 이름으로 상태를 정한다 |
| P-T64 |  | A | LCH-030 | 굿즈 환급의 멱등·재시도·계좌 거절(취소 ID·`cancel-{ID}`·1→6시간, ADR-0315). BAT-605가 구현했고 시험 이름으로 상태를 정한다 |
| V-T35 ③ |  | A | LCH-030 | 부가 상품의 구매자 취소(연결 회차 입장 시작 전 전액 환급·공제 0, 뒤에는 409 `entry-started`). BAT-605가 구현했고 시험 이름으로 상태를 정한다. ①②(보유 확인·결제 금액 스냅샷)는 BAT-600이 시험 이름으로 정한다(ADR-0301 결정 6) |
| P-T49 ⑤⑥ | 다른 단계 |  | GAT-310 | `SetBookingRestriction`을 받는 쪽이 생기는 GAT-310 뒤에 본다(시범 범위 표의 끝 문단) |
| FE-T9 | 다른 단계 |  | 미정 | 이진 해독기 경계는 좌석맵 패키지 단계 몫이다. 시범에서는 서버와의 맞물림 시험만 더했다 |
| B-T6 ⑤ | 다른 단계 |  | OPS-290 | 서킷이 열리고 닫힐 때의 운영 사건 줄(`ops_event`)은 ops-svc 몫이다. queue-svc의 서킷 지표와 보안 로그는 BOT-050 시험이 본다(B-T6 ②) |
| B-T20 ⑩ | 다른 단계 |  | HOT-400 | `ApplyLabel`을 부르는 신원을 ops-svc로 줄이는 것은 메시 L7 허용 목록이다(identity-svc gRPC와 같다, docs/features/bot-defense.md §9 '첫 구현') |
| B-T21 ④ | 다른 단계 |  | OPS-220 | 분석의 봇 지표(F6 `fct_bot_outcome`)가 그림자 판정을 세지 않는 것은 분석 골드 사실을 만드는 단계에서 본다. trust-svc는 그림자 판정에 `shadow` true를 싣는다(B-T4) |
| B-T10 ⑦ | 다른 단계 |  | HOT-400 | 메시 L7 허용 목록이 `VerificationAppealService`를 부르는 신원을 ops-svc로 줄인다(B-T20 ⑩과 같다). queue-svc 처리기는 그 신원을 따로 보지 않는다(BAT-200 리뷰 뒤 정함, 2026-11-10, ADR-0259) |
| B-T15 ② | 다른 단계 |  | HOT-400 | `GetVerdictEvidence`를 부르는 신원을 ops-svc로 줄이는 것은 메시 L7 허용 목록이다(B-T20 ⑩과 같다, BAT-200에서 정함, 2026-11-10) |
| I-T56 ⑤ | 다른 단계 |  | HOT-400 | `CheckReverification`을 queue-svc 신원으로만 받는 것은 메시 L7 허용 목록이다(BAT-200에서 정함, 2026-11-10) |
| Q-T36 ⑦ | 다른 단계 |  | HOT-251 | 명단 사본(대기열 Redis)이 그 수명에 지워지는 것은 사본을 쓰는 core-svc 어댑터가 본다(소유자 결정 2026-11-10, OPEN[33] (가), ADR-0261 결정 9). 어댑터는 HOT-251(묶음 BAT-158)이 만든다. 사본에 넘기는 수명은 BAT-157의 Q-T36 ④가 본다(2026-11-10) |
| catalog-review:v5.0.0-1.3.9 | 해당 없음 |  | — | memcache를 쓰지 않는다. 자동완성은 core-svc 파드 메모리 사전에서 답하고 사용자 입력을 Redis 키로 쓰지 않는다(ADR-0094) |
| frontend:v5.0.0-3.4.4 | 다른 단계 |  | HOT-450 | 화면 앱은 `nosniff`를 보내지 않고 배포 응답 헤더 정책이 붙인다(docs/devops.md §6.6 '응답 보안 헤더 정책', `packages/config/headers/security-headers.mjs` 주석, 행의 '공통: delivery.md 판정'). 서비스 워커 스크립트(지금 `/serwist/sw.js`, 앱 서버 경로)와 `remoteEntry.js`(관제 정적 배포)도 같은 정책을 받는지는 CloudFront 캐시 동작별 응답 헤더 정책 몫이라 HOT-450 줄에 넘겼다. 게이트웨이 응답은 kind e2e(`tools/local/e2e/v0-deploy.e2e.mjs` BSL050)가 본다. BAT-170 웨이브 7에서 다시 판정(2026-11-16) |
| delivery:v5.0.0-16.1.1 | 다른 단계 |  | INF-020 | 로그 목록은 docs/observability.md §9 보존 표와 docs/devops.md §10.4에 있다. 그 목록과 실제로 띄운 수집기 내보내기·Loki·Tempo 보존 설정이 맞는지는 그 설정을 만드는 구간 5 배포 묶음(ADR-0331 결정 9, ADR-0332)이 대조 시험으로 본다. 서비스 쪽 몫(정규 로그 줄)은 16.2.1·16.2.4가 본다(2026-11-22, BAT-215 계획) |
| delivery:v5.0.0-16.2.3 | 다른 단계 |  | INF-020 | 목록 밖으로 내보내지 않게 막는 것은 OTel 수집기 셋의 내보내기 설정과 그 정책 시험이다. 수집기는 배포 쪽(Helm·kind)이라 구간 5 배포 묶음이 만든다(ADR-0331 결정 9, ADR-0332 결정 7). BAT-215는 서비스가 표준 출력과 OTLP 말고 로그를 내보내지 않는지만 본다(2026-11-22, BAT-215 계획) |
| R-T31 ⑧⑩⑫ | 다른 단계 | A | 미정 | ticket 몫(새 판 풀기·14일 기한 자체 풀림·풀기 없으면 남음)은 `services/ticket-svc/test-int/transfer.int.test.ts` R-T31 ⑧⑩⑫가 닫는다(F-05-11-t1, R-895). 남은 것: 소명 인정·조치 요청 반려·만료·철회를 가려 풀기를 부르는 것, 풀림 알림 한 번(`FRAUD_TRANSFER_LOCK_RELEASED`), ops 복귀 뒤 사본 갱신은 ops-svc 몫이다. 코드는 LCH-270(F-04-13)에 있으나 이 세부 이름의 시험이 없고 그 줄이 체크돼 맡을 단계가 없다(감독 결정 대기). 월렛 목록 `transferLocked`는 ticket-svc 정비 한 바퀴(60초 [가정])까지 참으로 남는다(구현 리뷰 정리 목록) |
| O-T43 | 다른 단계 | B | GAT-050 | ticket 목록·변경분·온라인 판정·`ENTRY_SCANNED`와 스캐너 앱 비행기 모드·저장소 몫은 `services/ticket-svc/test-int/scanner-fraud-lock.int.test.ts`·`apps/scanner/test/fraud-lock.test.ts`의 O-T43이 닫는다(F-05-11-t1, R-895). 조사 적재가 `ENTRY_SCAN`을 한 건씩 싣는 몫은 `services/inv-ingest/test/mapping.test.ts`의 O-T43 ④가 닫는다(LCH-240, 2026-12-24). 남은 것: 지연이 같은지(측정, GAT-050 T2 무대) |

## 사람 확인

| 항목 | 상태 | 등급 | 정할 곳 | 근거·사유 |
| --- | --- | --- | --- | --- |
| S-T16 ① | 사람 확인 |  | BOT-100 | 공격마다 결과를 '방해'와 '이득'으로 나눠 기록하고 소지 증명을 남길지 정하는 것은 사람의 판단이다(ADR-0124 결정 2) |
| S-T18 | 사람 확인 |  | BAT-175 | 화면 낭독기로 사람이 예매를 완주한다(axe 자동 검사는 CI). 확인 목록은 docs/review/manual-a11y/S-T18.md다. VoiceOver(iOS Safari)는 기기를 구할 때까지 미실행이다(ADR-0237) |
| FE-T8 | 사람 확인 |  | 브라우저 확인 | docs/review/browser-check/HOT-356-358.md에서 시뮬레이터 성공과 새로고침을 봤다. 포트원 복귀와 쿠키 없는 첫 요청은 아직 못 봤다 |
| FE-T18 | 사람 확인 |  | BAT-580 | 화면 낭독기·키보드 완주는 사람이 본다. 이름을 단 자동 시험(axe·목록 구조)은 그 일부다. 3조합·3시나리오 확인 목록은 docs/review/manual-a11y/LCH-190.md(2026-11-13) |
| POL-027 | 사람 확인 | C | BAT-590 | 법률 항목 표기 규칙과 검토 목록은 docs/review/legal/BAT-590-legal-review.md에 정리했다. 변호사 검토 제출과 결론 반영은 소유자 몫이다(2026-11-13) |
| V-T5 | 사람 확인 |  | F-08-2 | 2026-11-25 표 읽기(데이터 표만): §4에서 80% 넘는 행 셋 — CloudFront 배포 요청(30만/25만=120%, 200만 40만=160%), 토스페이먼츠 승인(300/300=100%), 포트원 채널(50/50=100%). 셋 모두 `docs/planning/01-overview.md` §5.2 '주요 리스크'의 'CDN 요청 한도'·'외부 결제 Rate Limit 차이'에 자리가 있다. 나머지 §4 행은 80% 아래이거나 한도 미정/무관이다. §4.1은 수치가 '미정/설계 피크 안'이라 80% 초과 행이 없었다(읽은 범위). 문제 대장에 새로 올릴 행은 없다 |

## 미검증

시범 범위 표는 아래 둘을 사람 확인으로 적었다. 실제 결제사 계정이 있어야 판정할 수 있어 ADR-0256 결정 2의 미검증으로 옮겼다.

| 항목 | 상태 | 등급 | 정할 곳 | 근거·사유 |
| --- | --- | --- | --- | --- |
| P-T33 | 미검증 |  | 포트원 테스트 채널 | 실제 포트원 리디렉션 결제가 필요한데 포트원 테스트 채널 계정이 없다(HOT-145) |
| P-T38 | 미검증 |  | 실제 결제창 | 실제 결제창(토스 이동 방식, 포트원 리디렉션 방식)에서 돌아온 첫 요청은 결제사 계정이 있어야 본다. 브라우저 확인은 시뮬레이터로만 했다 |
| FE-T27 | 미검증 |  | 측정 창(wbs 7.5.2) | 관제 4시간·파트너 8시간 정식 측정을 아직 돌리지 않았다. FE-T27 이름을 단 시험은 하네스의 계획·판정 계산을 볼 뿐 화면을 재지 않는다. 하네스는 `tools/web-checks/console-soak/`이고, 재기 전에 정할 것은 `docs/lanes/lane2-cleanup.md`에 있다(R-1122) |
| Q-T56 | 미검증 |  | F-09-9(T4) | 엣지 함수 서명과 비용 비교는 실제 CloudFront와 KeyValueStore가 있어야 한다. 쓰기 함수와 어댑터는 흉내 서버로 시험했다(HOT-012-edge-adapters, R-1044) |
| C-T43 | 다른 단계 | B | LCH-100·운영 묶음(ops-svc 경보·감사·배포) | 수요 예측식·기본 비율·규모 올리기·T-30분·LARGE 간격·commander 예외는 core-svc 시험으로 확인했다. 남은 것은 화면의 '규모 올리기 검토', 상단 초과 SEV3(24시간 뒤 SEV2) 경보, 감사 로그, 변경 동결 달력 재계산(10분 안)이고 ops-svc 경보·감사·배포 단계와 LCH-100 정산 묶음 몫이다. BAT-620 장부 범위에서 뺐다(2026-11-22 배치, R-763) |
| D-T12 ② | 미검증 | B | BAT-202 | 조직 Actions 정책은 GitHub 조직 설정이라 저장소 시험으로 보지 못한다. 2026-11-10 조직 API에서 `sha_pinning_required: true`·허용 목록을 읽었지만 동작은 보지 않았다. 소유자가 `infra/stacks/global/github`의 `actions_patterns_allowed`(Scorecard 액션 더함)를 적용한 뒤 태그로 참조한 시험 워크플로가 실패하는지 한 번 보면 '사람 확인'으로 바꾼다(BAT-202 계획 7장 1·2) |
| SR-T15 ③ | 미검증 |  | AWS 계정 뒤(OPEN 후보) | Aurora 읽기 전용 복제본에서 `REPEATABLE READ` 읽기 전용 트랜잭션이 되는지는 AWS 계정과 클러스터 비용이 있어야 본다(소유자 자원 한도). 대역은 SR-T15 ②의 로컬 PostgreSQL 18 핫 스탠바이 통합 시험이다. BAT-165 범위에서 뺐다(2026-11-16) |
| C-T38 ② | 다른 단계 | B | 구간 5(인프라 구축, ADR-0332)·출시 전, BAT-365 넘김 | 실제 OpenTimestamps 캘린더로 찍고 몇 시간 뒤 비트코인 확정 증명으로 바꾸는 일은 밖으로 나가는 연결과 확정 시간이 있어야 본다. CI와 local 시험은 가짜 캘린더만 쓴다. 공개 위치에 거는 일은 소유자 몫이다. 구간 5 인프라·BAT-365 몫이고 BAT-360 장부 범위 밖이다(2026-11-22 BAT-360 계획·기록 R-751, ADR-0348 결정 5·6) |
| C-T61 ⑦ | 다른 단계 | B | 구간 5(인프라 구축, ADR-0332), BAT-365 넘김 | 작업의 마지막 성공 시각(kube-state-metrics `kube_cronjob_status_last_successful_time`)으로 내는 SEV2는 kind 클러스터와 경보 규칙이 있어야 본다. 구간 5 인프라·BAT-365 몫이고 BAT-360 장부 범위 밖이다(kind 보류, 2026-11-22 BAT-360 계획·기록 R-751) |
| C-T61 ⑧ | 다른 단계 | B | 구간 5(인프라 구축, ADR-0332), C-T58과 같은 정책 시험, BAT-365 넘김 | 작업 역할이 그 IP 집합의 읽기·갱신만 갖는지는 Terraform 정책 시험·IAM 정책 판정의 설계 검사이고 AWS 계정이 없다. 구간 5 인프라·BAT-365 몫이고 BAT-360 장부 범위 밖이다(2026-11-22 BAT-360 계획·기록 R-751) |
| Q-T20 ① | 미검증 |  | F-11-1 | 소유자 결정으로 하지 않음(2026-12-03 OPEN[23] (다), 결정 문구는 "T4 미실행으로 닫는다"): 봇 시뮬레이터를 만들지 않아 K6를 재지 않는다(ADR-0418 결정 6) |
| Q-T20 ② | 미검증 |  | F-11-1 | 소유자 결정으로 하지 않음(2026-12-03 OPEN[23] (다), 결정 문구는 "T4 미실행으로 닫는다"): 봇 시뮬레이터를 만들지 않아 K6를 재지 않는다(ADR-0418 결정 6) |
| Q-T21 | 미검증 |  | F-11-1 | 소유자 결정으로 하지 않음(2026-12-03 OPEN[23] (다), 결정 문구는 "T4 미실행으로 닫는다"): 봇 시뮬레이터를 만들지 않아 K6를 재지 않는다(ADR-0418 결정 6) |
| Q-T26 | 미검증 |  | F-11-1 | 소유자 결정으로 하지 않음(2026-12-03 OPEN[23] (다), 결정 문구는 "T4 미실행으로 닫는다"): 봇 시뮬레이터를 만들지 않아 K6를 재지 않는다(ADR-0418 결정 6) |

## 만들지 않기로 한 몫(2026-12-04, ADR-0418 결정 6)

2026-12-03 소유자 결정으로 만들지 않기로 한 기능의 판정 항목이다. 만들지 않으니 판정할 것이 없어 '없앰'으로 둔다. 정본 행에 '만들지 않음'을 표시하는 일은 감독 정리 목록이다(계획 `docs/review/plans/RECLASS-2026-12-04.md` §14).

| 항목 | 상태 | 등급 | 정할 곳 | 근거·사유 |
| --- | --- | --- | --- | --- |
| A-T16 | 없앰 |  | - | 만들지 않음(소유자 결정 2026-12-03, ADR-0418 결정 6): 장르별 랭킹 일 집계·정적 파일 게시·실패 경보를 만들지 않는다. F-04-5 장부 범위(`docs/features/analytics.md` 통째)에 들어 있던 항목이다 |

## 등급

원천 문서의 기본 등급(요구사항·정책은 B)을 ADR-0256 결정 10의 등급 뜻(A는 돈·좌석·대기 순번의 핵심 로직과 그 데이터의 복구)에 맞춰 바꾼 항목이다. 2026-11-10 결정 10으로 개인정보(NFR-018)와 법정 조치(POL-024)는 기본값 B로 돌렸다(표본에 꼭 넣는다).

| 항목 | 상태 | 등급 | 정할 곳 | 근거·사유 |
| --- | --- | --- | --- | --- |
| V-T35 ①② |  | A |  | 티켓 보유 확인(권한)과 산 주문의 결제 금액·옵션 스냅샷(돈)이다(ADR-0301) |
| POL-007 |  | A |  | 대기열 인원의 기준(대기 순번) |
| I-T84 |  | A | BAT-010 | 탈퇴 미룸은 법정 파기 시점(개인정보)과 입금 대기 주문의 입금 전 취소(돈)에 닿는다(2026-11-18 BAT-010 계획, ADR-0284) |
| I-T26 |  | A | BAT-013 | 결제한 미사용 티켓의 취소·환급은 돈(공제·환급·이중 환급)에 닿는다(2026-11-19 BAT-013 계획, ADR-0284 결정 7) |
| POL-043 |  | C |  | 홈 섹션 구성(배치) |
| S-T40 |  | B |  | 좌석맵 템플릿과 휠체어석·겹침·도형 밖 경고는 좌석 판매·홀드의 핵심 로직이 아니다(경고는 저장을 막지 않고, 템플릿은 출발점일 뿐이다. 잠금 409는 A로 증명한 S-T38 ⑤의 판정 함수를 부른다, ADR-0264) |

## BAT-050 ticket-svc 범위 밖(2026-11-13)

| 항목 | 상태 | 등급 | 정할 곳 | 근거·사유 |
| --- | --- | --- | --- | --- |
| payment:v5.0.0-2.1.3 | 다른 단계 | B | 결제 공통 후속 | 결제 공통 경로·게이트웨이의 기존 시험이 맡는다. BAT-050은 ticket-svc 발권·취소·월렛만 본다. |
| payment:v5.0.0-3.3.2 | 다른 단계 | B | 결제 공통 후속 | 결제 공통 경로·게이트웨이의 기존 시험이 맡는다. BAT-050은 ticket-svc 발권·취소·월렛만 본다. |
| payment:v5.0.0-3.4.1 | 다른 단계 | B | 결제 공통 후속 | 결제 공통 경로·게이트웨이의 기존 시험이 맡는다. BAT-050은 ticket-svc 발권·취소·월렛만 본다. |
| payment:v5.0.0-3.4.2 | 다른 단계 | B | 결제 공통 후속 | 결제 공통 경로·게이트웨이의 기존 시험이 맡는다. BAT-050은 ticket-svc 발권·취소·월렛만 본다. |
| payment:v5.0.0-3.4.4 | 다른 단계 | B | 결제 공통 후속 | 결제 공통 경로·게이트웨이의 기존 시험이 맡는다. BAT-050은 ticket-svc 발권·취소·월렛만 본다. |
| payment:v5.0.0-3.4.5 | 다른 단계 | B | 결제 공통 후속 | 결제 공통 경로·게이트웨이의 기존 시험이 맡는다. BAT-050은 ticket-svc 발권·취소·월렛만 본다. |
| payment:v5.0.0-3.5.2 | 다른 단계 | B | 결제 공통 후속 | 결제 공통 경로·게이트웨이의 기존 시험이 맡는다. BAT-050은 ticket-svc 발권·취소·월렛만 본다. |
| payment:v5.0.0-3.5.3 | 다른 단계 | B | 결제 공통 후속 | 결제 공통 경로·게이트웨이의 기존 시험이 맡는다. BAT-050은 ticket-svc 발권·취소·월렛만 본다. |
| payment:v5.0.0-3.5.4 | 다른 단계 | B | 결제 공통 후속 | 결제 공통 경로·게이트웨이의 기존 시험이 맡는다. BAT-050은 ticket-svc 발권·취소·월렛만 본다. |
| payment:v5.0.0-3.7.1 | 다른 단계 | B | 결제 공통 후속 | 결제 공통 경로·게이트웨이의 기존 시험이 맡는다. BAT-050은 ticket-svc 발권·취소·월렛만 본다. |
| payment:v5.0.0-12.2.1 | 다른 단계 | B | 결제 공통 후속 | payment-svc·플랫폼의 TLS·KMS 경로가 맡는다. BAT-050 범위 밖이다. |
| payment:v5.0.0-12.2.2 | 다른 단계 | B | 결제 공통 후속 | payment-svc·플랫폼의 TLS·KMS 경로가 맡는다. BAT-050 범위 밖이다. |
| payment:v5.0.0-12.3.2 | 다른 단계 | B | 결제 공통 후속 | payment-svc·플랫폼의 TLS·KMS 경로가 맡는다. BAT-050 범위 밖이다. |
| payment:v5.0.0-12.3.3 | 다른 단계 | B | 결제 공통 후속 | payment-svc·플랫폼의 TLS·KMS 경로가 맡는다. BAT-050 범위 밖이다. |
| payment:v5.0.0-12.3.4 | 다른 단계 | B | 결제 공통 후속 | payment-svc·플랫폼의 TLS·KMS 경로가 맡는다. BAT-050 범위 밖이다. |
| payment:v5.0.0-15.1.1 | 다른 단계 | B | 결제 공통 후속 | 배포·로깅·공급망 공통 통제가 맡는다. BAT-050 범위 밖이다. |
| payment:v5.0.0-15.1.2 | 다른 단계 | B | 결제 공통 후속 | 배포·로깅·공급망 공통 통제가 맡는다. BAT-050 범위 밖이다. |
| payment:v5.0.0-15.3.4 | 다른 단계 | B | 결제 공통 후속 | 배포·로깅·공급망 공통 통제가 맡는다. BAT-050 범위 밖이다. |
| payment:v5.0.0-16.2.1 | 다른 단계 | B | 결제 공통 후속 | 배포·로깅·공급망 공통 통제가 맡는다. BAT-050 범위 밖이다. |
| payment:v5.0.0-16.2.2 | 다른 단계 | B | 결제 공통 후속 | 배포·로깅·공급망 공통 통제가 맡는다. BAT-050 범위 밖이다. |
| payment:v5.0.0-16.2.3 | 다른 단계 | B | 결제 공통 후속 | 배포·로깅·공급망 공통 통제가 맡는다. BAT-050 범위 밖이다. |
| payment:v5.0.0-16.2.4 | 다른 단계 | B | 결제 공통 후속 | 배포·로깅·공급망 공통 통제가 맡는다. BAT-050 범위 밖이다. |
| payment:v5.0.0-16.3.1 | 다른 단계 | B | 결제 공통 후속 | 배포·로깅·공급망 공통 통제가 맡는다. BAT-050 범위 밖이다. |
| payment:v5.0.0-16.5.1 | 다른 단계 | B | 결제 공통 후속 | 배포·로깅·공급망 공통 통제가 맡는다. BAT-050 범위 밖이다. |
| payment:v5.0.0-2.3.5 | 다른 단계 | B | 결제 공통 후속 | 배포·로깅·공급망 공통 통제가 맡는다. BAT-050 범위 밖이다. |
| payment:v5.0.0-3.4.7 | 다른 단계 | B | 결제 공통 후속 | 배포·로깅·공급망 공통 통제가 맡는다. BAT-050 범위 밖이다. |
| P-T39 ① | 다른 단계 | A | PRF-170 | 발권 재시도·기한은 purchase-svc 실행기 몫이다(끝난 단계). |
| P-T39 ③ |  | A | PRF-173 | 회차 취소 확정의 보상 세 걸음은 PRF-173이 만든다(BAT-011). ticket-svc는 `BlockTicketIssuance`로 발권을 막고, 이미 만든 티켓을 폐기한다. |
| P-T39 ⑤ | 다른 단계 | A | PRF-170 | 승인 사건과 당기기를 함께 막는 불변식 SEV1은 PRF-170·PRF-171 몫이다(끝난 단계). |
| I-T43 ② | 다른 단계 | B | GAT-090 | 가상계좌 지연 환급의 202 미룸은 GAT-090이 탈퇴 참여자에 더한다. 참여자의 틀과 결제 대기·입금 대기 주문 몫은 PRF-169(BAT-010)가 만들었고 그 판정은 I-T84·P-T55다(2026-11-18 BAT-010 계획에서 정할 곳의 PRF-169를 뺐다. 그 전 기록: 2026-11-16 BAT-420 계획). I-T43 ①(받은 티켓·보낸·받은 양도 요청)은 F-05-11이 닫는다(2026-11-26 F-05-11 계획). |
| R-T5 | 측정 | A | F-05-11 부하 무대 | 수락·스캔·취소 동시 경합 1,000회는 k6 시나리오(`loadtest/scenarios/transfer-race.js`)로 두고 측정 창에서 돌린다. 2026-12-02 시나리오 준비: 여섯 갈래를 실제 호출하고, `http_req_failed`가 경합의 정상 409를 실패로 세지 않도록 `expectedStatuses(200·201·409)`를 붙였다(정적 시험 `loadtest/test/transfer-race.test.mjs` 3건·배선 시험 IR-13). **2026-12-10 부분 측정(F-05-11-r-t5)**: 철회 vs 수락/거절 경합 1,001회를 `constant-arrival-rate` 20/s로 실제 ticket-svc·PostgreSQL·Valkey·`trade.tickets` Outbox에 돌려 정확히 하나만 성공 100%·오류 0%·놓친 반복 0, Outbox 2,159행(Avro 스키마 ID 24, 다섯 종류)을 확인했다(`docs/review/measurements/F-05-11-r-t5.json`, 계획 'R-T5 측정'). **남은 것**: 스캔·회차 취소 갈래와 실제 Kafka 왕복(T4), 저장소 시나리오를 도착률 실행기·요청별 재인증 토큰으로 고치는 일. 전체 R-T5가 닫히기 전까지 통과로 세지 않는다. |
| payment:v5.0.0-14.1.1 | 다른 단계 | B | core-svc 판매 자격 후속 | core-svc 판매 자격 시험이 맡는다. BAT-050은 ticket-svc 발권만 본다. |
| payment:v5.0.0-14.1.2 | 다른 단계 | B | core-svc 판매 자격 후속 | core-svc 판매 자격 시험이 맡는다. BAT-050은 ticket-svc 발권만 본다. |
| payment:v5.0.0-14.2.2 | 다른 단계 | B | core-svc 좌석맵 후속 | core-svc 좌석맵 저장 시험이 맡는다. BAT-050은 ticket-svc 발권만 본다. |

## BAT-610 화면 몫(2026-11-14)

| ID | 상태 | 등급 | 담당 | 근거·이유 |
| --- | --- | --- | --- | --- |
| I-T53 | 다른 계약 | B | apps/partner 재인증 화면·core-svc export | 화면은 `act BOOKER_EXPORT`·패스키 단계·403 `reauth-required`를 부르고, 서버는 core-svc `JwksBookersReauth`가 identity 관리 키로 `typ reauth+jwt`·act·passkey를 확인한다. 시험은 `apps/partner/src/shared/api/reauth.test.mjs`·`problem.test.mjs`·`_pages/settlement/model/roster-live.test.mjs`와 `services/core-svc/test/export.test.ts`가 본다. jti 한 번 쓰기는 identity-svc 몫이다. |
| J-T18 | 다른 계약 | A | payment-svc 정산·core-svc 상품 원천 | 회차 정산서 계산·이의·KYC 게이트·지급 묶음·수기 포트원 실행을 R-574에서 넣었고, 이번에 상품 정산서(주 단위·항목별 수수료율·+4영업일)와 미수금 상계를 `services/payment-svc/test/settlement.test.ts`, 상품 기준일 규칙을 `services/core-svc/test/export.test.ts`가 본다. 토스 지급대행 JWE·포트원 출금 대사·KYC 셀러 원천은 실계정 뒤다. |
| J-T26 | 다른 계약 | A | core-svc export·purchase-svc 명단 원천 | 내려받기 사유·재인증·보유 기간·다운로드 이력은 화면(`roster-live.test.mjs`)과 core-svc `export.test.ts`가 본다. 명단 원천은 core-svc `merch_order`·`merch_order_item`(0016)이고, CSV/XLSX는 수식 주입을 막는다. 50만 행 스트리밍 RSS·첫 바이트 2초는 heavy gate 측정 몫이다. |
| N-T15 | 다른 계약 | B | core-svc notify 모듈 | endpoint·delivery 표와 관리 API(등록·고치기·비밀 재발급·발송 이력·다시 보내기)를 R-567에서 넣었고, 이번에 발송기·재시도(1분~12시간)·DEAD·FAILING 비활성화·Standard Webhooks 서명을 `services/core-svc/test/webhook-dispatcher.test.ts`와 `notify-webhook.http.test.ts`가 본다. 화면은 `webhooks/model/live.test.mjs`다. Secrets Manager·알림함·Kafka outbox 소비자는 남았다. |

서버 잔여(R-567)로 core-svc shop·notify 관리 API와 `product`·`product_stock`·`webhook_endpoint`·`webhook_delivery` 표(0014·0015, 테넌트 RLS)를 넣었다. N-T15의 관리 API 부분은 `services/core-svc/test/notify-webhook.http.test.ts`가 본다. J-T18·J-T26과 N-T15의 발송기·재시도·DLQ는 위 사유대로 막혀 있다.

payment 잔여(R-574)로 payment-svc settlement 모듈과 `settlement_statement`·`statement_source`·`statement_dispute`·`payout_batch`·`payout`·`seller_kyc`·`payout_account` 표(0015)를 넣었다. J-T18의 회차 정산서·이의·KYC·지급 묶음·수기 포트원 실행은 `services/payment-svc/test/settlement.test.ts`가 본다. 상품 정산서 원천·토스 지급대행 JWE·포트원 지급 내역/출금 대사·KYC 원천·ops-svc 승인·core-svc export는 위 사유대로 막혀 있다.
잔여(R-588)는 core-svc `merch_order`·`merch_order_item`·`attendee_export`(0016)와 `BOOKER_EXPORT` 재인증, notify 발송기·DLQ, payment-svc 상품 정산서·미수금 상계(0016), ops-svc `payout_approval`(0009), 토스 지급 웹훅 서명·포트원 출금 대사 규칙을 넣었다. 실제 키·계정이 없어 토스 실행은 503이고, KYC 셀러 조회·Secrets Manager·지급 실행 화면은 남았다.
- Q-T59(2026-11-15, R-593): queue-svc·purchase-svc가 `SetBookingRestriction` gRPC로 `q:rst:{account}`·`s:rst:{account}`에 판 번호가 클 때만 사본을 쓴다. 시험은 단위 `services/queue-svc/test/booking-restriction.test.ts`·`services/purchase-svc/test/booking-restriction.test.ts`와 실제 Valkey·gRPC test-int `services/queue-svc/test-int/booking-restriction.int.test.ts`·`services/purchase-svc/test-int/booking-restrictions.int.test.ts`가 본다. heavy gate에서 변이 6/6을 잡았다. ops-svc 승인 업무·10분 재전송 작업 워커와 화면은 아직 없다.

## BAT-425(2026-11-20)

| 항목 | 상태 | 등급 | 정할 곳 | 근거·사유 |
| --- | --- | --- | --- | --- |
| P-T76 |  | A | BAT-425 | 지연 환급 계좌 다시 받기의 새 시도 번호·`FAILED(SUPERSEDED)`·앞 진행 중 행 조회 닫기(ADR-0316). 돈이 나가는 이중 환불 가드라 A다. 정본 표는 `docs/features/payment.md` §11 P-T76이고 시험 이름으로 상태를 정한다. BAT-425 완료(2026-11-20, R-716). |
| P-T74 ③ |  | A | BAT-425 | 지연 환급 계좌·배상 계좌의 은행 코드 26개 허용 목록(목록 밖 `99`는 400). 돈이 나갈 계좌를 가리는 입력이라 A다. 정본은 `docs/features/payment.md` §11 P-T74 ③(2026-11-20 고침). BAT-425 완료(2026-11-20, R-716). |
| P-T63 ③ |  | A | BAT-425 | 굿즈 지연 환급 계좌의 같은 26개 허용 목록(목록 밖 400, 계좌 거절은 422·새 행 `REJECTED`). 정본은 `docs/features/transfer-refund.md` §11 P-T63 ③(2026-11-20 고침). BAT-425 완료(2026-11-20, R-716). |
| R-T42 |  | A | BAT-425 | 예매 취소의 지연 환급 계좌 다시 받기(본인·계좌 대기·시도 상한·재인증 `REFUND_ACCOUNT`·계좌 미저장·시도별 멱등키). 돈이 나가는 환급 경로라 A다. 정본 표는 `docs/features/transfer-refund.md` §11 R-T42이고 시험 이름으로 상태를 정한다(ADR-0316). BAT-425 완료(2026-11-20, R-716). |
| R-T43 |  | A | BAT-425 | 굿즈 취소의 지연 환급 계좌 다시 받기(core-svc shop 새 경로·새 `merch_refund` 행·`SHOP_CANCEL_REFUND_ACCOUNT`). 돈이 나가는 환급 경로라 A다. 정본은 `docs/features/transfer-refund.md` §11 R-T43(ADR-0315·0316). BAT-425 완료(2026-11-20, R-716). |
| R-T45 |  | B | BAT-425 | 일괄 환불 자동 정지의 결제사 서킷 연결(10초 캐시·`open`만 멈춤·읽기 실패는 계속). 환급을 멈추는 운영 동작이라 B다. 정본은 `docs/features/transfer-refund.md` §11 R-T45. BAT-425 완료(2026-11-20, R-716). |
| R-T46 |  | A | BAT-425 | 배상 대상 행·목록(주문 단위 10%·원 미만 올림, 결제자 본인만, 계좌 끝 4자리만). 금액과 개인정보에 닿아 A다. 정본은 `docs/features/transfer-refund.md` §11 R-T46(ADR-0317). BAT-425 완료(2026-11-20, R-716). |
| R-T47 |  | A | BAT-425 | 배상 계좌 입력·송금(재인증 `COMPENSATION_ACCOUNT`, `UNAVAILABLE` 503, `FAILED` 422·CS `COMPENSATION_PENDING`). 돈이 나가는 송금 경로라 A다. 정본은 `docs/features/transfer-refund.md` §11 R-T47(ADR-0317). BAT-425 완료(2026-11-20, R-716). |
| J-T28 |  | A | BAT-425 | 배상금 미리 지급의 `COMPENSATION_ADVANCE` 미수금 생성·결제사 무관 상계·이중 상계 금지. 파트너 정산 금액에 닿아 A다. 정본은 `docs/features/settlement.md` §13 J-T28(ADR-0317). BAT-425 완료(2026-11-20, R-716). |

- ASVS 여덟 행(transfer-refund 2.3.3·2.3.4·8.2.2·8.2.3·16.2.5, payment 2.3.4·8.2.3·16.2.5)은 구현 위치가 이미 있고, 새 시험이 같은 태그를 달아 근거를 더한다(2026-11-20 B·기록 담당 확인. RV-15에 따라 '여섯'을 '여덟'으로 고침). P-T74 ③·P-T63 ③은 기존 시나리오의 세부 번호를 고친 것이라 같은 줄에 적는다.
- **BAT-425가 닫은 장부 항목(2026-11-20, R-716)**: GAT-120의 자동 정지 서킷 연결을 BAT-425가 끝냈다. R-T9의 '서킷 열림이면 그 몫만 멈춘다' 갈래는 `services/purchase-svc/test/pg-circuits.test.ts`(R-T45)와 `services/purchase-svc/test/event-refund-gat130.test.ts`(R-T9)가 보고, R-T22의 수동 일시정지·재개는 기존 시험이 그대로 본다. 이 절 표의 아홉 항목은 시험 이름으로 상태를 정하므로 상태 칸은 비워 두고 근거만 더했다(항목 수·상태는 바꾸지 않았다).
- **R-T43 구현 몫(core-svc shop, 2026-11-20 C)**: core 0032가 `merch_refund.replaces_refund_id`(자기 참조, nullable)와 부분 유일 인덱스 `merch_refund_replaces_uq`(`replaces_refund_id is not null`)를 더하고, 멱등 작업 목록에 `SHOP_CANCEL_REFUND_ACCOUNT`를 넣었다. `MerchRefundAccount`는 주문 행 잠금 안에서 사슬 끝 행을 다시 보고 새 행·새 항목 자리·멱등 기록을 커밋한 뒤 새 취소 ID·시도 번호(`refund_attempt`)로 `CancelPayment`를 부른다. 시험은 R-T43 ①~③이 시험 담당 몫이고, 이 줄은 구현 위치만 남긴다.
## BAT-615 계약 조건·수수료율(2026-11-20)

| ID | 상태 | 등급 | 담당 | 근거·이유 |
| --- | --- | --- | --- | --- |
| J-T29 | 자동 시험 | B | core-svc·ops-svc 승인 업무·SCR-065 | 계약 조건 저장·기간 이력·2인 승인·반려·철회·동시 요청을 `services/core-svc/test/ops-promoter.http.test.ts`·`services/ops-svc/test/contract-approval.test.ts`·`services/ops-svc/test/approval-visibility.test.ts`가 보고, 실제 PostgreSQL 부분 유일 인덱스·계약 기간 겹침은 `services/ops-svc/test-int/approval-request.int.test.ts`·`services/core-svc/test-int/promoter-contract.int.test.ts`가 본다. J-T29 ⑨의 장애 주입(감사·core 적용)은 단위 시험이 맡는다. BAT-615 완료(2026-11-20, R-719). |
| J-T30 | 자동 시험 | B | core-svc 판매 승인·상품·payment-svc 정산 | 첫 승인·재승인의 수수료율 고정과 설정 사본·대기열 사본을 `services/core-svc/test/product-commission.test.ts`·`services/core-svc/test-int/promoter-contract.int.test.ts`가, 상품 게시 원천을 같은 두 파일이, 회차 정산이 503으로 닫히지 않는 길을 `services/payment-svc/test/settlement.test.ts`가 본다. 기존 파트너 백필·기간 겹침은 `services/core-svc/test-int/promoter-contract.int.test.ts`가 본다. BAT-615 완료(2026-11-20, R-719). |
| settlement:v5.0.0-2.3.3 | 자동 시험 | B | core-svc 계약 적용·ops-svc 승인 | 승인 상태·투표·감사와 계약 기간·현재 값·대기 표시를 같은 트랜잭션에 쓰고 같은 승인 ID로 멱등을 맞춘다. 시험 이름에 `[ASVS v5.0.0-2.3.3]`을 단다(J-T29 ⑨, J-T30 ①~③). BAT-615 완료(2026-11-20, R-719). |
| settlement:v5.0.0-2.3.4 | 자동 시험 | B | core-svc 계약 기간·ops-svc 부분 유일 | 한 파트너에 열린 변경 하나(core 대기 ID + ops 부분 유일 인덱스)와 기간 겹침 없음(`WITHOUT OVERLAPS`)을 동시 요청·동시 승인 시험이 본다. 시험 이름에 `[ASVS v5.0.0-2.3.4]`을 단다(J-T29 ④ ⑨, J-T30 ⑤). BAT-615 완료(2026-11-20, R-719). |
| settlement:v5.0.0-8.2.2 | 자동 시험 | B | core-svc 관제 경로 | 계약 승인 상세는 요청자·commander만, 파트너사 상세는 viewer 403·CS 읽기다. 시험 이름에 `[ASVS v5.0.0-8.2.2]`을 단다(J-T29 ⑦ ⑧). BAT-615 완료(2026-11-20, R-719). |
| settlement:v5.0.0-8.2.3 | 자동 시험 | B | core-svc 관제 경로 | 응답에 계좌번호 전체·토스 셀러 ID·포트원 파트너 ID가 없고 `payoutAccount`는 null이다. 시험 이름에 `[ASVS v5.0.0-8.2.3]`을 단다(J-T29 ⑧). BAT-615 완료(2026-11-20, R-719). |

## BAT-086 V-T7(2026-11-21 구현·시험)

V-T7(빈 PC에서 데모 재현 스크립트 실행 — 한 명령으로 시연 흐름이 뜨고 걸린 시간이 기록된다)의 상태는 `자동 시험`이다. `tools/local/demo.test.mjs`에 `V-T7 ①`~`V-T7 ⑦`·`DM-08`·`DM-09`·`CP-01` 이름으로 29개 시험(리뷰 반영 RV-01·02·03·05·09·10·11 시험과 `Finding: V-T7-seed-seatmap` 시험 포함)을 두었고, `tools/local/demo-seed.test.mjs`에 좌석맵 판 파일 모양·경로를 보는 시험 2개를 더했다. `node tools/ci/ledger.mjs --batch BAT-086 --require`가 통과한다. 실제 kind 재생은 `node tools/local/demo.mjs all --skip-build`로 S1~S9 9/9이고(좌석맵 고침 뒤 2026-11-21, purchase `event_sale` 7행·`/tmp/seatmaps` 파일 7개) 측정은 `docs/review/measurements/BAT-086-demo.md`(실행별 `BAT-086-demo-<runId>.md`도 함께)에 있다. D-T48은 시연만 하고 장부 범위에 넣지 않았다(`docs/review/ledger/devops.md:125`). BAT-086 완료(2026-11-21, R-729).

| 항목 | 시험 이름·근거 |
| --- | --- |
| V-T7 ①(시나리오 정의) | `tools/local/demo.test.mjs`의 `V-T7 ① ...` 네 시험. `validateScenarios`·`publicPlan`이 정본 d5 §10.6과 화면 순서·필수 checks(S1·S3·S7·S8·S9)·`evidenceOnlyScreens`를 대조하고, 시나리오를 빼거나 화면 순서·증거 화면 이름을 바꾸면 실패한다. `node tools/local/demo.mjs plan --check`. 공용 게이트웨이 출처가 화면 하나인지, 데모 패치만 gw-fan에 대기실·스캐너 출처를 더하는지도 본다(RV-01) |
| V-T7 ②(선행 없으면 닫힌 실패) | `V-T7 ② ...` 세 시험. 가짜 뿌리에서 시드·이미지 목록·오버레이·Playwright 패키지·chromium 실행 파일·도구가 하나씩 빠질 때 exit 1, 빠진 경로·이름을 모두 나열하고 클러스터 명령 0회(RV-09) |
| V-T7 ③(조용한 건너뛰기 없음) | `V-T7 ③ ...` 두 시험. 가짜 `node:child_process`가 파드 미준비를 돌려주면 `play` exit 1·`pods-not-ready`·시나리오 결과 없음, 모르는 시나리오·인자 exit 2 |
| V-T7 ④(빈 PC 한 명령 재생) | `V-T7 ④ ...` 여덟 시험. 측정 파일 9/9·콜드 스타트·정리, 재생기의 S2 매진 픽스처·S7 맥락 둘·S8 기기 키 보존·S9 2인 승인·깨끗한 빌드 build-arg, all 시작~첫 화면 콜드 스타트 값(RV-02), 필수 화면 방문 실패=시나리오 실패·`ticket-qr` 화면 QR 요소(RV-05). 실제 실행은 `docs/review/measurements/BAT-086-demo.md`, 실제 all e2e는 검증 담당이 실행한다 |
| V-T7 ⑤(두 번 돌리기·정리) | `V-T7 ⑤ ...` 두 시험. `up`의 무대 재사용, `down`의 데모 네임스페이스+kind 클러스터 삭제·`--keep-cluster`, 다른 클러스터 보존, `all --keep` exit 0·정리 실패는 `통과(정리 실패)`(RV-03). 시드 멱등은 `demo-seed.test.mjs` DS-06 |
| V-T7 ⑥(비밀·개인정보 없음) | `V-T7 ⑥ ...` 시험. 시드 `checkSeed`(비밀 값 칸·실제 이메일·전화번호 0), `redact`가 Bearer·password·TOTP·JWT·세션 쿠키를 가림, `plan`·`doctor` 출력에 비밀 값 0 |
| V-T7 ⑦(측정 기록) | `V-T7 ⑦ ...` 네 시험. 성공·실패 측정의 커밋·콜드 스타트·전체 시간·시나리오별 결과·실패 단계·정리, 선행 없음 `all`이 `결과: 실패(선행 없음)`와 미실행을 남김, 0건 실행은 `건너뜀`(RV-10), 실행별 측정 파일 분리(RV-11) |
| DM-08·DM-09(D-T48 시연) | `DM-08 ...`·`DM-09 ...` 시험과 실제 `node tools/local/demo.mjs compat`. 같은 커밋 0, `v0.0.0` 태그와 견주면 응답 필드(`type`) 삭제로 1, 도구 오류(exit 2)는 통과 아님, 복제본 밖 태그 그대로. 결과 `docs/review/measurements/BAT-086-compat.md` |
| CP-01(클라우드 값) | `CP-01 ...` 시험과 `node tools/local/demo.mjs cloud-plan --check`. TTL 6시간·예산 딱 경계 통과·1원 초과 실패·정리 여섯 항목 누락 실패·서명 GHCR·실행 없음 |

## BAT-182 완료(2026-11-20, R-721)

BAT-182(HOT-357)가 2026-11-20에 끝났다. 아래 항목의 상태·수는 바꾸지 않고 근거만 더한다(자동 시험 4·다른 단계 0, 등급 A 3·B 1 그대로). 네 항목 모두 시험 이름이 상태를 정하는 자동 시험이라 상태 칸은 두지 않는다.

| 항목 | 근거 |
| --- | --- |
| FE-T11 | 화면 배선 시험을 더했다: `packages/seatmap/test/stream-worker.test.ts`(T1~T6), `apps/web/src/_pages/seats/{model/connection-view,ui/seat-stream-wiring}.test.mjs`(T8), `apps/web/scripts/mock-api.test.mjs`(T12). 기존 연결·갭·재시도·상태 기계 시험은 그대로다. seatmap 128·web 1,010 통과. BAT-182 완료(2026-11-20, R-721). |
| S-T13 | `packages/seatmap/test/s-t13-gap.test.ts`(T7): 버전 갭 3,000번, 실패 0, 가장 느린 회복 2,650ms(한도 30,000ms), 503 주입 21번, 정확 이항 단측 95% 상한 0.0998%(판정 0.0999% 이하). 측정 근거는 `docs/review/measurements/BAT-182-wave.md` §2. A등급이라 M5(갭 스냅샷 요청 0)로 틀린 구현도 확인했다. BAT-182 완료(2026-11-20, R-721). |
| S-T21 | `tools/web-checks/seats/s-t21.spec.mjs`(T9·T10): 5만 석에서 전체 보기 0·확대 1·옆 구역 이동 1(A 빠짐)·축소 0구독, p99 20~44.6ms(판정 300ms 이하, 표본 100), Long Task 0, 전체 보기 4,999ms 요청 0·5,000ms 1. 측정 근거는 `docs/review/measurements/BAT-182-wave.md` §4. BAT-182 완료(2026-11-20, R-721). |
| S-T31 ⑥ | 같은 화면 시나리오(T11): 최대 구독 1(상한 16), 4403·4429·1013·1009 닫힘 0, `TimeSync` 1(연결 직후, 다음 60초), `BatchInterval` 100 유지. 서버는 Docker 없는 realtime-gw 대역이고 Chromium 1엔진이다. 측정 근거는 `docs/review/measurements/BAT-182-wave.md` §4. BAT-182 완료(2026-11-20, R-721). |

## BAT-045(2026-11-20)

- **장부 범위**: 이 묶음은 BUILD_ORDER BAT-045 행의 범위를 `I-T46 ④⑤, I-T52 ①②③, I-T53 ②③⑤, I-T61 ①~④, AZ-T14 ①~⑥, C-T69, auth:v5.0.0-7.4.5, auth:v5.0.0-7.5.1, auth:v5.0.0-8.2.1, auth:v5.0.0-8.2.2, auth:v5.0.0-8.2.3, auth:v5.0.0-9.2.2`로 좁혔다. `Batch-Order: impl-first`라 구현 커밋에는 시험이 없고, `ledger --batch BAT-045`가 시험 전 '다른 단계'로 남는 것은 정상이다. 시험 담당(다음 커밋)이 시험 이름에 ID·세부 번호와 ASVS 태그를 달면 상태가 자동·ID만으로 정해진다.
- **ASVS 여섯 행**(auth 7.4.5·7.5.1·8.2.1·8.2.2·8.2.3·9.2.2)은 구현 위치를 채웠고, 결과 칸은 시험 담당이 채운다. delivery 15.2.1·16.3.1·16.3.2도 DAST·관리 계정 감사·허용 IP 거절 기록을 더했다.
- **남은 몫**: I-T46 ④·I-T52 ②는 기존 `csrf`가 있어 구현 전 트리에서도 통과할 수 있고, I-T52 ③은 파트너 앱 정적 시험, AZ-T14 ⑦은 doc-check `roles` 규칙이 이미 본다(장부 범위 밖). BOT-140의 AWS 자원과 BOT-152의 초대 수락·SCR-064 화면, BOT-161의 데모·운영 실제 점검은 다른 묶음·소유자 몫이고, BOT-140·152·161 줄은 '끝'으로 체크하지 않았다.
- **시험(2026-11-20, `ses_pending_test_bat045`)**: 장부 25항목이 모두 `자동 시험`이다. 파일: `deploy/gateways/test/admin-auth.test.mjs`(9), `services/ops-svc/test/admin-reauth.test.ts`(5)·`admin-command-reauth.test.ts`(4)·`admin-accounts-authz.test.ts`(8), `services/identity-svc/test/admin-session-termination.test.ts`(4), `apps/partner/src/_pages/partner-auth/no-authjs-cookies.test.mjs`(2), `tools/ci/dast-gate.test.mjs`(6)·`scan-tools.test.mjs`(ZAP 4 추가)·`check-workflows.test.mjs`(BOT-161 5 추가), kind `tools/local/e2e/gateway-admin-auth.e2e.mjs`·`dast.e2e.mjs`, 통합 `services/ops-svc/test-int/admin-accounts.int.test.ts`(3). 기존 `commands-http`·`command-execution-http`·`event-cancellations-http`와 ops `test-int` 여섯 파일에 `X-Reauth-Token`(act=OPS_COMMAND)을 붙였고, `identity-svc/test-int/admin-account-management.int.test.ts`에 AZ-T14 ④, `admin-designation.test.ts`에 C-T69, `admin-account-http.test.ts`에 AZ-T14 ⑥ 이름을 달았다.
- **시험 결과**: ops 단위 309, identity 단위 673, partner 187, ops 통합 98, identity 통합 191, tools/ci 네 파일 117 통과. `ledger --batch BAT-045 --require`, typecheck, lint, doc-check(오류 0) 통과. `trace-check`는 I-T52·I-T53·I-T61·AZ-T14·C-T69 58개 통과, **I-T46만 없음**.
- **남은 결함(제품, 시험 담당이 고치지 않음)**: ① 게이트웨이 수준 `EnvoyExtensionPolicy`의 `filterContext`(`requireOriginVerify`·`opsAllowedIpsEnv`·`refreshCookie`)가 라우트 수준 정책에 덮여 `/v1/ops/commands`·`/v1/partner/events/...`에 적용되지 않는다(kind 8개 중 6개 실패, 공개 로그인 라우트는 통과). ② Envoy csrf가 끝 슬래시 `Origin: https://console.peaket.example/`을 같은 출처로 본다. ③ `route-contract.test.mjs`의 `/v1/ops/auth/sessions/me`는 문서·처리기가 ops-svc인데 라우트 원천이 identity-svc다(시험에 표류로 기록, BAT-425 배상 경로 4건도 이 묶음 전부터 표류). ④ DAST e2e 미끼 점검은 Docker Desktop에서 Windows 호스트 127.0.0.1에 ZAP 컨테이너가 닿지 못해 종료 코드 3이다(미끼 없이 www 직접 점검은 High 0·Low 2·Info 2). Linux CI 야간 점검은 이 환경 문제가 없다.
- **리뷰 반영(2026-11-21, `ses_pending_fix2_test_bat045`·`ses_pending_fix2_impl_bat045`)**: 위 ①②③은 구현 고침 커밋(`fix(gateways,ops)`)에서 고쳤고 kind `gateway-admin-auth.e2e.mjs`가 8/8로 확인됐다. 리뷰 지적 RV-01(개발 위로 다시 쌓기·approval_request ALTER 병합)·RV-02(gRPC 오류→404·400·503)·RV-03(승인 412·409·감사 일관성)·RV-04(Idempotency-Key 필수·본문 해시)·RV-05(재삭제 200)·RV-06(FAILED 재승인)·RV-07(초대 역할 선검사)·RV-08(배포 JWKS·Redis·시작 실패)·RV-09(세션 종료 PostgreSQL 시험)을 고쳤다. ④(DAST e2e Docker Desktop 환경)만 남는다.


## BAT-045 완료(2026-11-21, R-722)

BAT-045(BOT-132·BOT-140·BOT-152·BOT-161)가 2026-11-21에 끝났다. 아래 항목의 상태·수는 바꾸지 않고 근거만 더한다(자동 시험 25·다른 단계 0 그대로). 여섯 항목 모두 시험 이름이 상태를 정하는 자동 시험이라 상태 칸은 두지 않는다.

| 항목 | 근거 |
| --- | --- |
| I-T46 ④⑤ | kind `tools/local/e2e/gateway-admin-auth.e2e.mjs`가 다른 출처·빈 값·`null`·다른 콘솔·끝 슬래시 `Origin`을 403으로 막고, 갱신 경로 밖에서 `__Host-peaket_ops_rt`를 지우면서 `at`는 남기며(Cookie 머리 둘·큰따옴표·빈칸 포함), 파트너 `rt`도 갱신 경로 밖에서 빠지는 것을 본다. 정적 `deploy/gateways/test/admin-auth.test.mjs`(I-T46 ⑤·W-02)가 같은 규칙을 본다. `trace-check` I-T46 4 통과. BAT-045 완료(2026-11-21, R-722). |
| I-T52 ①②③ | kind I-T52 ①②가 파트너 로그인 응답의 `Set-Cookie` 둘을 그대로 넘기고 본문 토큰 0·`Cache-Control: no-store`이며, 운영자·파트너 로그인의 `Origin` 다섯 상태를 403/통과로 가른다. `apps/partner/src/_pages/partner-auth/no-authjs-cookies.test.mjs` 2건이 Auth.js·`authjs.*` 쿠키 0과 쿠키 이름 둘만을 본다. `trace-check` I-T52 4 통과. BAT-045 완료(2026-11-21, R-722). |
| I-T53 ②③⑤ | `services/ops-svc/test/admin-reauth.test.ts` 5건이 패스키 없는 토큰을 403 `reauth-required`로 막고 identity·감사 0을 확인하며 act·sid·aud·exp·typ과 같은 `jti` 재사용 403·`503` Retry-After를 본다. `admin-command-reauth.test.ts` 4건이 위험 명령 셋(킬스위치·`BLOCK_ASN_IP`·`SALE_STOP`)의 재인증과 `LOG_LEVEL` 201·승인·재시도를 본다. `trace-check` I-T53 9 통과. BAT-045 완료(2026-11-21, R-722). |
| I-T61 ①~④ | `services/identity-svc/test/admin-session-termination.test.ts` 4건과 `test-int/admin-session-termination.int.test.ts` 3건이 전체/하나 종료, `ended_count`·가드 401·`ADMIN_FORCE` 사건, 남의·없는 세션 404, 같은 `request_id` 멱등, 계정 상태 불변을 본다. ops `admin-accounts-authz.test.ts`의 I-T61 ④가 viewer 403·identity 0, operator·commander 204를 본다. `trace-check` I-T61 8 통과. BAT-045 완료(2026-11-21, R-722). |
| AZ-T14 ①~⑥ | ops `admin-accounts-authz.test.ts`·`admin-accounts-regressions.test.ts`가 viewer·CS의 11경로 403, operator의 관제·CS 계정 변경 403(identity 호출 0), 자기 지정 403·commander 아닌 대상 422, 세션 강제 종료 권한을 본다. identity 통합이 지정을 거둔 직후 분석 경로 403(AZ-T14 ④)과 A 파트너 계정만·이메일 가림(AZ-T14 ⑥)을 본다. ⑦은 장부 범위 밖이고 doc-check `roles` 규칙이 본다. `trace-check` AZ-T14 13 통과. BAT-045 완료(2026-11-21, R-722). |
| C-T69 | identity 통합이 `FRAUD_INVESTIGATOR`·`PSEUDONYM_HANDLER` 충돌 두 순서를 422로 거절하고 `cs_lead` 역할 변경 때 같은 트랜잭션에서 지정을 거두는 것을 본다. ops가 identity의 `DESIGNATION_CONFLICT`·`DESIGNATION_TARGET_NOT_ELIGIBLE`을 409·422 Problem으로 바꾸고 감사 `FAILED` 1·성공 내역 0을 남기는 것을 같은 장부 범위에서 본다. `trace-check` C-T69 2 통과. BAT-045 완료(2026-11-21, R-722). |

- 위 `## BAT-045(2026-11-20)` 절의 "`trace-check`는 … I-T46만 없음"은 시험 담당 때 상태다. 리뷰 반영(RV-01~09) 뒤 검증에서 I-T46 4를 포함한 6개 ID·68시험이 통과했고, 이 절이 그 근거다(RV-14). 항목 수·상태는 바꾸지 않았다.
## BAT-421 완료(2026-11-21, R-723)

BAT-421(SCR-038·SCR-044·SCR-047 화면 잇기, 갈래 2)이 2026-11-21에 끝났다. 아래 두 항목의 상태·수는 바꾸지 않고 근거만 더한다(자동 시험 2, B 2 그대로).

| 항목 | 근거 |
| --- | --- |
| transfer-refund:v5.0.0-3.2.2 | 세 화면이 서버·사용자 글(공연명·사유·증빙 참조·반려·판정·팬 통지 사유·미리보기 숫자)을 React 텍스트 노드로만 그리고 `dangerouslySetInnerHTML`·`innerHTML`을 쓰지 않는 것을 `[ASVS v5.0.0-3.2.2] SCR038_견적·결과·오류는_서버_글을_텍스트로만_그린다`·`[ASVS v5.0.0-3.2.2] SCR044_사유·증명·반려_사유는_텍스트로만_그린다`·`[ASVS v5.0.0-3.2.2] SCR047_파트너_사유·판정_사유·미리보기_숫자는_텍스트로만_그린다`·`[ASVS v5.0.0-3.2.2] SCR047_서버_글은_텍스트로만_그리고_모르는_값은_알_수_없음으로_둔다`가 본다. 모르는 칸·모양 틀린 값은 버리고(`previewOf`·`detailView`), 계좌번호는 입력 칸 밖(URL·저장소·로그·HTML)으로 내지 않는다(M7 주입이 `SCR038_계좌_칸은_재인증_뒤에_견적이_필요할_때만_보이고_본문에만_실린다`에 잡힘). BAT-421 완료(2026-11-21, R-723). |
| transfer-refund:v5.0.0-3.5.3 | 취소·회차 취소 요청·판정·확정·재인증은 POST만 쓰고 GET(견적·티켓·파트너 상태·관제 상세·목록)은 읽기 전용인 것을 `[ASVS v5.0.0-3.5.3] SCR038_취소는_POST로만_보낸다`·`SCR044_요청은_POST·상태는_GET이고_멱등키를_보낸다`·`[ASVS v5.0.0-3.5.3] SCR047_판정·확정은_POST·조회는_GET이다`가 본다. ASVS 3.5.3 구현 위치에 세 앱 경로를 더했다(감독 결정 8). `trace-check`가 두 ID 각각 통과 3, 시험 41개 대조로 통과했다. BAT-421 완료(2026-11-21, R-723). |

## BAT-197 완료(2026-11-21, R-725)

BAT-197(BOT-080의 REST·화면 몫)이 2026-11-21에 끝났다. 아래 FR-049와 ASVS 여섯 행의 상태·수는 바꾸지 않고 근거만 더한다(장부 29항목: 자동 시험 28·측정 1 그대로). BOT-080 단계 줄은 표본 후보 원장(OPS-220)과 운영 표본 배정이 남아 체크하지 않았다.

| 항목 | 근거 |
| --- | --- |
| FR-049 | ops-svc `bot-review` 모듈이 REST 3경로(진행·목록·판정)를 내고, `cs_agent`·`cs_lead`만 부르며 viewer·operator·commander는 403이다. 판정은 HUMAN·BOT만 `ApplyLabel`(SAMPLE_REVIEW·판 1·묶음·적용 판정·판정 사건 키)을 부르고 UNDECIDED는 부르지 않으며, 실패는 503이고 판정 행을 쓰지 않는다. 같은 표본 두 번째 판정은 409, 같은 `Idempotency-Key` 재시도는 같은 200이고, 표본 단위 선점으로 동시 두 판정은 200 하나·409 하나·판정 행 1·ApplyLabel 1이다. 진행은 UNDECIDED를 뺀 BOT 비율의 Wilson 95%, 0건이면 null이고 30일·7일 기한을 넘으면 410이다. 배정은 200+200을 섞고 모집단이 작으면 전수하며 같은 회차·종류에 두 번 돌려도 하나다. 시험은 `services/ops-svc/test/bot-review-http.test.ts` 13·`bot-review-progress.test.ts` 5·`bot-review-judgement.test.ts` 9·`bot-review-assign.test.ts` 4, 통합 `test-int/bot-review.int.test.ts` 8·`bot-review-label.int.test.ts` 4·`bot-review-wiring.int.test.ts` 3(15/15), 화면 `apps/console-host/src/pages/bot-review/model/review.test.mjs` 4·`ui/wiring.test.mjs` 5다. 장부 `ledger --batch BAT-197 --require`가 29항목(자동 시험 28·측정 1·ID만 0·빈칸 0)으로 통과했고, 허니팟 정밀도 표본 검토(Q-T22)는 OPS-220 측정 행 그대로다. BAT-197 완료(2026-11-21, R-725). |
| ASVS 3.2.1 | `services/ops-svc/test/bot-review-http.test.ts`의 `[ASVS v5.0.0-3.2.1] 표본 검토 응답은 JSON뿐이고 다른 형식은 415·400이다`가 진행·목록·판정 응답의 형식과 415·400을 본다. BAT-197 완료(2026-11-21, R-725). |
| ASVS 3.2.2 | `apps/console-host/src/pages/bot-review/ui/wiring.test.mjs`의 `[ASVS v5.0.0-3.2.2] 카드의 세션 가명·범주·타임라인은 글자 노드로만 그린다`가 카드 값이 `innerHTML`이 아니라 글자 노드로만 그려지는 것을 본다. BAT-197 완료(2026-11-21, R-725). |
| ASVS 3.4.3 | `packages/config/headers/headers.test.mjs`의 `[ASVS v5.0.0-3.4.3] 관제 콘솔 CSP(C 묶음)가 /bot-review에도 적용되고 관제 API만 연결한다`가 `/bot-review` 라우트의 CSP를 본다(11건 가운데 새 사례). 실제 브라우저의 위반 보고 0은 로컬 스택이 없어 확인하지 못했고 `docs/review/browser-check/BOT-080.md`의 미확인 그대로다. BAT-197 완료(2026-11-21, R-725). |
| ASVS 3.5.3 | `services/ops-svc/test/bot-review-http.test.ts`의 `[ASVS v5.0.0-3.5.3] 판정은 POST만 받고 GET·HEAD로는 바꿀 수 없다`가 판정 경로의 POST만 허용과 GET·HEAD 거절을 본다. BAT-197 완료(2026-11-21, R-725). |
| ASVS 16.3.3 | `services/ops-svc/test/bot-review-judgement.test.ts`의 `[ASVS v5.0.0-16.3.3] 판정과 라벨 반영 결과를 보안 로그 줄로 남기고 pid·기기 가명은 싣지 않는다`가 판정·라벨 로그 줄과 가림을 본다. BAT-197 완료(2026-11-21, R-725). |
| ASVS 16.3.4 | `services/ops-svc/test/bot-review-judgement.test.ts`의 `[ASVS v5.0.0-16.3.4] 라벨 실패와 원천 실패를 지표·경고 줄로 남긴다`가 `ops_bot_review_label_failures_total`과 경고 로그 줄을 본다. BAT-197 완료(2026-11-21, R-725). |
## BAT-616 판매 승인 요청·판매 열기(2026-11-20)

| 항목 | 상태 | 등급 | 정할 곳 | 근거·사유 |
| --- | --- | --- | --- | --- |
| S-T41 |  | A | BAT-616·BAT-617 | 판매 승인 요청·변경 취소·반려 사유·관제 목록·상세는 `services/core-svc/test/sale-review-request.http.test.ts`·`services/core-svc/test/ops-sale-review.http.test.ts`(메모리)와 `services/core-svc/test-int/sale-review-db.int.test.ts`(실제 PostgreSQL 0034·0044)가, 승인 뒤 판매 열기·대기열 사본·CDN은 `services/core-svc/test-int/sale-open.int.test.ts`·`services/core-svc/test-int/queue-sale-config.int.test.ts`(실제 PostgreSQL·Valkey)가, purchase의 UPCOMING·`seat_rebuild` 판 1·비트맵·세대 키·오픈 경계·503은 `services/purchase-svc/test-int/sale-open.int.test.ts`(실제 PostgreSQL·Valkey)가, BAT-051 회귀는 `services/purchase-svc/test-int/seat-store.int.test.ts`가 본다. 화면 ⑫는 `apps/partner/src/_pages/event-wizard/model/sale-review-live.test.mjs`·`ui/wiring.test.mjs`와 `apps/console-host/src/pages/sale-review/model/sale-review.test.mjs`·`ui/wiring.test.mjs`, 계약은 `packages/api-client/test/sale-review-contract.test.ts`가 본다. S-T41은 seat-hold 장부에서 A라 판매 열기·UPCOMING·세대 키에 A 증명(장애 주입·경계)을 붙인다. 시험 이름에 `S-T41 ①`~`S-T41 ⑫`과 `[ASVS v5.0.0-8.2.2]`·`[ASVS v5.0.0-8.2.3]`을 단다. 상태는 시험 이름으로 정한다. BAT-616 완료(2026-11-21, R-726), BAT-617 완료(2026-11-22, R-758, 아티스트 연결은 LCH-080 잔여). |

- **⑫의 두 몫**: seat-hold S-T41 ⑫는 화면(SCR-021 5단계·SCR-048)과 승인된 공연의 설정 사본(`salePolicy`·`eligGates`·`eligLists`·취소 회차 제외·승인 전 409)을 함께 적는다. 설정 사본은 `services/core-svc/test/event-sale-config.test.ts`의 시험 넷이, 화면은 BAT-617의 파트너·관제 모델·배선 시험과 api-client 계약 시험이 본다(2026-11-22 BAT-617).

- **코드 영역**: `services/core-svc/src/modules/catalog/**`·`services/purchase-svc/src/modules/inventory/**`다. `tools/ci/ledger.mjs`의 기능별 코드 영역은 넓히지 않았다. purchase-svc·queue-svc 파일이 다른 기능의 태그를 잘못 세는 것을 막으려는 것이고(BAT-615 RV-11), 이 묶음 시험 파일 목록은 위 S-T41 줄에 적었다.
- **범위 밖**: 5분·대형 30분 간격, 휠체어석 수·위치 재계산, 결제사 지정 고정, 판매 중지·재개 2인 승인과 SCR-048 단추는 LCH-090, 지급대행 등록·예금주·KYC는 LCH-110, 아티스트·다른 이름 연결(운영자가 기존 아티스트·공연장에 잇기, 새로 만들기)은 LCH-080 잔여다. 이 항목은 장부 범위에 넣지 않는다.

## BAT-360 기록(2026-11-22, R-751)

BAT-360(OPS-280·OPS-290)을 2026-11-22에 끝냈다. 계획 5.1대로 셋은 **다른 단계**(구간 5 인프라·BAT-365)로 넘겼고 BAT-360 장부 범위 밖이다. 이 묶음의 장부 범위는 27항목이고 모두 자동 시험이다. `ledger.mjs --batch BAT-360 --require`는 0이다.

- **C-T38 ②**: 실제 OpenTimestamps 캘린더로 찍고 몇 시간 뒤 비트코인 완료 증명으로 바꾸는 것, 실제 KMS·Object Lock·출시 주소는 구간 5(ADR-0332)·BAT-365 몫이다. 통합 시험은 가짜 캘린더·moto·local P-256 서명기로 본다.
- **C-T61 ⑦**: 작업이 마지막으로 성공한 시각(kube-state-metrics `kube_cronjob_status_last_successful_time`)이 늦은 SEV2 경보·kind 클러스터·경보 규칙은 구간 5·BAT-365 몫이다.
- **C-T61 ⑧**: 작업 역할이 IP 집합을 읽고 바꾸는 권한이 Terraform 정책 검사·IAM 정책 검사에 드는지, AWS 실물 검사는 구간 5·BAT-365 몫이다.

## W12-merch-replay(2026-11-22)

| 항목 | 상태 | 등급 | 정할 곳 | 근거·사유 |
| --- | --- | --- | --- | --- |
| P-T77 |  | A | W12-merch-replay | 굿즈 결제 시도의 결과 참조를 시도 ID로 줄이고 재생 때 `PrepareCheckout`을 다시 불러 지금 설정의 결제창 값을 만든다(ADR-0352). 결제창 공개 키·돌아올 주소가 바뀌면 팬이 다른 상점으로 가는 돈·보안 경로라 A다. 정본 표는 `docs/features/payment.md` §11 P-T77이고 시험 이름으로 상태를 정한다. W12-merch-replay 완료(2026-11-22, R-760). |

## BAT-430에서 좁힌 ASVS 행(2026-11-22)

BAT-430 계획(`docs/review/plans/BAT-430.md` §5)이 장부 범위를 `Q-T62, S-T37`로 좁혔다. offline-gate ASVS 표 전체는 다른 묶음(BAT-350·355·435·450·455 등)의 범위에 그대로 남아 있고, 그 가운데 스캐너 앱의 판정·저장·업로드·화면에 직접 닿는 행은 GAT-140 잔여로 넘긴다. 아래 행은 이 묶음이 판정하지 않는다.

| 항목 | 상태 | 등급 | 정할 곳 | 근거·사유 |
| --- | --- | --- | --- | --- |
| offline-gate:v5.0.0-2.3.2 | 다른 단계 |  | GAT-135 | 우선 구매 48시간·한 권리 한 주문·재발급 24시간 한도는 여러 서비스에 흩어져 있다. 이 묶음은 판매 상태 홀드 셈·회차 빼기만 닫았고, 남은 한도 시험은 GAT-135 잔여(권리 상태 대조·DB 재시도)와 함께 본다. |


## F-01-2에서 뗀 몫(2026-11-23)

F-01-2 계획(`docs/review/plans/F-01-2.md` §2)이 장부 범위를 V-T39 ①③·V-T47 ①~⑤와 delivery ASVS 셋으로 좁혔다. V-T39 ②는 F-01-12-sentry(R-1011, 2026-12-11)가 맡아 `[V-T39 ②]` 자동 시험이 됐고, 아래 하나는 이 기능이 만들지 않아 정할 곳을 따로 둔다(ADR-0356 결정 7).

| 항목 | 상태 | 등급 | 정할 곳 | 근거·사유 |
| --- | --- | --- | --- | --- |
| V-T47 ⑥ | 미검증 |  | INF-040 | 실제 Grafana·Mimir에 올려 조직 둘·폴더·보존·골라 보내기가 먹는지는 kind 클러스터가 있어야 본다(ADR-0332 결정 4·5, kind 보류). 파일끼리 맞는지는 V-T47 ①~⑤가 tools-check에서 본다 |

## F-01-3에서 뗀 몫(2026-11-23)

F-01-3 계획(`docs/review/plans/F-01-3.md` §2)이 장부 범위를 OPS-060 몫(V-T30 ①②, V-T49 ①~⑤, delivery 16.2.5)으로 좁혔다. 아래 하나는 kind 클러스터가 있어야 보므로 정할 곳을 따로 둔다.

| 항목 | 상태 | 등급 | 정할 곳 | 근거·사유 |
| --- | --- | --- | --- | --- |
| V-T30 ③ | 미검증 |  | INF-040 | gw-queue의 Envoy가 trace를 0.1%만 고르고(`samplingFraction`) 고르지 않은 요청의 queue-svc span이 내보내지지 않는지는 게이트웨이와 수집기를 kind에 올려야 본다(ADR-0331 결정 9, kind 보류). 수집기 설정과 꼬리 표본 정책은 V-T49가 Docker로 본다 |

## F-01-4에서 뗀 몫(2026-11-23)

F-01-4 계획(`docs/review/plans/F-01-4.md` §2)이 장부 범위를 OPS-080 앞 몫(V-T30 ④, V-T50 ①~⑦, delivery 16.2.4)으로 좁혔다. 아래 둘은 F-01-3(수집기 2단)의 설정·서비스 템플릿 고침 위에 쌓아야 해서 미뤄 두었으나, 2026-11-24 F-01-9(동결 로컬)가 가져갔다(계획 `docs/review/plans/F-01-9.md` §2). 그래서 이 절에 남은 항목은 없다.

| 항목 | 상태 | 등급 | 정할 곳 | 근거·사유 |
| --- | --- | --- | --- | --- |

## 측정 못 함(ADR-0373 동결 선행, F-08-8 계획 2026-11-23)

ADR-0373 결정 2의 '동결로 미검증'이다. 완성 판정에서 빼고 완성 보고에 수를 따로 적는다. 완성 뒤 다시 열면 상태를 측정으로 되돌리고 정할 곳의 단계에서 잰다.

| 항목 | 상태 | 등급 | 정할 곳 | 근거·사유 |
| --- | --- | --- | --- | --- |
| S-T10 | 미검증 |  | HOT-460(K3, 완성 뒤) | 측정 못 함(ADR-0373 동결 선행): 감독 결정(2026-11-23)으로 F-08-8은 K1·K2·K7만 잰다(계획 docs/review/plans/F-08-8.md 3.2). K3(교착 방지와 DB 튜닝)에 붙은 합성 5년치 데이터의 실행 계획 회귀·파티션 없는 표 대조를 만드는 도구가 없다. v0 쪽 K3는 2026-11-03 Before 실행에 있다 |
| S-T11 | 미검증 |  | HOT-460(K3, 완성 뒤) | 측정 못 함(ADR-0373 동결 선행): 감독 결정(2026-11-23)으로 F-08-8은 K1·K2·K7만 잰다(계획 docs/review/plans/F-08-8.md 3.2). K3(트랜잭션 격리 수준 비교)도 같은 까닭이다 |
| S-T12 ① | 미검증 |  | BAT-095(K4, 완성 뒤) | 측정 못 함(ADR-0373 동결 선행): 감독 결정(2026-11-23)으로 F-08-8은 K1·K2·K7만 잰다(계획 docs/review/plans/F-08-8.md 3.2). K4(연결 5,000개·`tc netem` 판정 측정)는 realtime-gw가 v1 합본 무대에 없고 데모 무대에만 있으며 v1 부하 클라이언트가 없다. 그 배포·측정 몫은 INF-020(F-09-8의 동결 몫)이다. ②(지표)는 BAT-052 시험 |
| S-T14 ④ | 미검증 |  | BAT-095(K4, 완성 뒤) | 측정 못 함(ADR-0373 동결 선행): 감독 결정(2026-11-23)으로 F-08-8은 K1·K2·K7만 잰다(계획 docs/review/plans/F-08-8.md 3.2). Degraded Mode 완화 SLO p99 1.5초와 초과 판매 0건도 K4 무대가 필요하다(S-T12 ①과 같은 까닭). ①~③(자동 전환)은 BAT-053(HOT-091) 시험이다 |
| P-T31 | 미검증 |  | 구간 측정(완성 뒤) | 측정 못 함(ADR-0373 동결 선행): 감독 결정(2026-11-23)으로 F-08-8은 K1·K2·K7만 잰다(계획 docs/review/plans/F-08-8.md 3.2). 결제사 전환 훈련과 결제사별 동시 입장 목표 상한은 스테이징 무대가 필요하다(F-09 클라우드 기반, 동결) |

- **NFR-027(queue-svc 4a)**: 실행 `2026-11-27-f085-queue-4a`(2026-11-27 10:22:42~16:53:40 KST)는 발생기 dropped 2,014로 **무효**. purchase-svc·payment-svc·realtime-gw·Outbox·V-T10은 미측정. NFR-027은 판정하지 못했고 자원 기울기는 참고값이다. 보고서 `docs/review/measurements/F-08-5-soak.md`, 장부 `docs/perf-ledger/runs/2026-11-27-f085-queue-4a/`를 본다.
- **NFR-027(purchase-svc 4a)**: 실행 `2026-11-27-f085-purchase-4a`(2026-11-27 23:53:58~2026-11-28 00:25:43 KST)는 발생기 4GiB OOMKilled(31분 45초, 예열만)로 **무효**. 성공 홀드 약 123/s, 30초 다시 잡기 409 표본 6,839건(75.5%), 503 소수. p99·오류율·dropped는 판정하지 못했다. V-T10은 미측정. 보고서 `docs/review/measurements/F-08-5-soak.md`, 장부 `docs/perf-ledger/runs/2026-11-27-f085-purchase-4a/`

## F-09-2 이름 기준 자동 시험과 실제 미실행(2026-11-27, RV092-05)

- **D-T8**: `migration-check.test.mjs`의 정적 n1 시험과 `migrations.int.test.ts`의 합성 N-1 질의 시험이 장부를 '자동 시험'으로 채운다. 합성 N-1 질의 시험은 2026-11-27 PostgreSQL 통합 9/9에서 실제로 통과했다. 정본이 요구하는 **identity-svc N-1 앱 통합 시험 묶음**은 아직 `미실행`이다. 구현·검증 차례에 `pnpm --filter @peaket/identity-svc test:integration`을 확장 스키마 위에서 돌리기 전에는 완료로 보고하지 않는다(계획 §8 완료의 정의 3).
- **D-T44 ⑤**: 차트·스크립트 문자열 시험 이름이 장부를 채우지만, 정본 행동은 **DDL 역할로 실제 접속**하는 것이다. `migrations.int.test.ts`의 `D-T44 ⑤ DDL 역할로 직접 붙어 마이그레이션한다`가 2026-11-27 PostgreSQL 통합 9/9에서 통과했다(계획 §8 완료의 정의 4).
- **D-T44 이관**: 기존 `ops_migration` 기록을 `peaket_migration`으로 옮기는 통합 시험은 2026-11-27 9/9에서 통과했다. `drizzle.__drizzle_migrations`·`ticket_migration` 이관은 단위 시험이 본다. **실제 기존 운영 DB 이관**은 아직 `미실행`이다(계획 §8 완료의 정의 5).

## F-09-2 PostgreSQL 통합 실행(2026-11-27)

- **실행 ID**: `lane1-F-09-2` docker 잠금, take 04:18:38 → 통합 시작 04:19:34 → drop 04:20:24. 두 번째 권한 확인 take 04:20:56 → drop 04:22:35.
- **결과**: `packages/platform/test-int/migrations.int.test.ts` **9/9 통과**(15.39초). D-T44 ②③④⑤, D-T10(55P03·57014·재시도), D-T8 합성 N-1, 기존 ops 이관, 드라이런을 실제 PostgreSQL 18.6에서 확인했다.
- **실패·수정**: 첫 실행은 8/9 실패(`LOCK_BUSY`). `pg_try_advisory_lock`의 실제 결과 열 이름은 `pg_try_advisory_lock`인데 구현이 `locked`만 읽어 잠금을 못 잡은 결함이었다. `packages/platform/src/migrations.ts`에서 두 열을 모두 읽게 고친 뒤 9/9 통과. 플랫폼 단위 28/28도 유지.
- **권한**: 실제 PostgreSQL에서 `GRANT MAINTAIN ON t TO m` → `has_table_privilege('m','t','MAINTAIN') = true`, `CREATE EXTENSION pgstattuple`·`GRANT EXECUTE` → `has_function_privilege(...) = true`. 컨테이너는 `docker rm -f`로 지웠고 남은 postgres 컨테이너·볼륨은 없다.
- **남은 미실행**: identity-svc N-1 앱 통합 묶음, 실제 기존 운영 DB 이관, Squawk 실제 실행, Aurora·PgBouncer 연결, 30k/s·100만·K1/K2/K7 수치.

## F-09-2 identity N-1 계약(2026-11-27)

- **N-1 정의(소유자 결정)**: **N-1 = `713b522a7f4566a7b9ef047012783f9be50bf675`**(develop, 0000~0037, 38개), **migration = `0346eded88e7de8ba108c4288f5aa1c9cd478ffe`**(0038_scanner_session_device_name.sql). 출시 태그가 없어 "마이그레이션 직전 develop 커밋"을 N-1로 쓴다. 출발점 `1b552c61d`는 이미 0038을 포함해 N 스키마와 같으므로 쓰지 않는다.
- **시험**: `services/identity-svc/test/n1-baseline.test.ts` 단위 3/3, `services/identity-svc/test-int/n1-compat.int.test.ts` 통합 4개. 계약은 `713b522a`의 저장소 코드가 보내던 로그인·세션 갱신/종료·관리 계정 로그인·pid/연락처 키 회전 SQL 모양을 고정한다.
- **단위 결과**: N-1 파일 38개 SHA-256이 `manifest-713b522a.json`과 같고, 0037 변조와 `receivable_movement` 표 음성 대조가 둘 다 던졌다. 2026-11-27 10:27:30 통과.
- **통합 실행**: docker 잠금 `lane1-F-09-2-n1`, take 2026-11-27 19:25:12 → drop 19:26:34. `n1-compat.int.test.ts` **4/4 통과**(11.54초, 19:25:13). 같은 잠금에서 identity 전체 `test:integration` **37파일 227/227 통과·1 skip**(로컬 스택 도우미 `PEAKET_LOCAL_STACK=1` 전용, 66.60초). 종료 뒤 `postgres:18-alpine` 컨테이너 0개.
- **앞선 잠금**: 19:19:51 take~drop은 실행 스크립트가 Git Bash에서 `cmd /c`를 잘못 불러 시험이 돌지 않았다(1초, 시험 결과 아님). 19:21:44~19:21:59 4/4 실패, 19:23:21~19:24:03 1/4 통과·3/4 실패. 두 실패는 아래 시험 자료 결함이다.
- **통합 실패·수정**: 1차 4/4 실패는 `identity_verification.account_id -> account.id` 외래 키(본인확인 계정 행 없음)였다. 2차 3/4 실패는 ① 관리 로그인 1단계를 `token_hash`가 아니라 행 id로 찾은 것 ② N-1 세션 select에 `device_label`이 없던 것이다. 모두 시험 자료 결함이라 `Role: test` `abb979012`·`ab0a8fdcc`로 고친 뒤 3차에서 통과했다. 제품 코드는 바꾸지 않았다.
- **남은 미실행**: 실제 `713b522a` 앱 프로세스 묶음(계획 §3.3). 계약 4/4와 N 앱 전체 묶음은 통과했지만, N-1 트리를 설치해 돌리는 절차는 아직이다.
- **계약의 경계**: 앱 프로세스·gRPC/HTTP·업무 규칙·KMS·Valkey는 보지 않는다. DB 표·칸·값과 N↔N-1 양방향 읽기만 본다.

## F-09-3에서 본 것(2026-11-27, 시험 리뷰 RV093-10)

- `delivery:v5.0.0-13.2.2`·`13.3.4`는 **기준 커밋 장부에서 이미 '자동 시험'**이다(13.2.2는 `tools/local/chart.test.mjs`·`cluster.test.mjs`·`observability.test.mjs`, 13.3.4는 `deploy/workloads/test/workloads.test.mjs`). F-09-3의 새 시험은 그 위에 Redis ACL·MSK 역할·PgBouncer/Aurora 교체 구성의 단언을 더할 뿐이므로, 장부 6/6을 이 기능의 새 시험 성과로 세지 않는다.
- 13.3.4의 정본 구현 위치에는 ClickHouse·Schema Registry·ElastiCache 교체도 있다. 이 기능은 PgBouncer·Aurora 구성만 보고, 나머지는 F-09-4와 공유한다.
- D-T34 ①~③은 정적 구성 시험, `packages/platform/test-int/secret-rotation.int.test.ts`(PostgreSQL 18 직접 인증), `packages/platform/test-int/secret-rotation-pgbouncer.int.test.ts`(PgBouncer 1.26.1 `auth_file`·`RELOAD`)로 나눈다. 2026-11-27 실제 실행: PostgreSQL 3/3(`D-T34-PG-20261127T070545`, 07:05:45, `postgres:18-alpine`), PgBouncer 3/3(`D-T34-PGB-20261127T071321`, 07:13:21, `edoburu/pgbouncer:v1.26.1-p0@sha256:488422e38cff912895d0d65d8963fcd306e6ac589a724398b6eb8e294e94d624`), 함께 6/6(`D-T34-ALL-20261127T071343`, 07:13:43). Docker 잠금 07:05:33~07:14:03, 컨테이너·볼륨 정리 0.
- 실행 중 구현 결함 1건을 고쳤다: `isAuthFailure`가 PgBouncer 클라이언트 SASL 실패(`08P01`, "SASL authentication failed")를 인증 실패로 보지 않았다. `08P01`+메시지 조건을 더한 뒤 6/6이 됐다. 실제 AWS Aurora·MSK·ElastiCache·Redis 연결은 여전히 `미실행`이다.
- D-T30은 정본이 정적 검사라 시험 이름 기준 자동 시험이 충분하다. D-T34는 실제 PostgreSQL·PgBouncer 로컬 경로를 통과했고, 운영 규모·AWS 경로는 `미실행`이다.
## F-07-12 RV-02 PostgreSQL 통합(2026-11-27, 실행 ID `INT-F07-12-RV02-20261127-1840`)

F-07-12의 남은 위험 RV-02(`saleStatus=ALL_HELD` DB 필터 0건)를 닫은 후속 묶음의 실제 PostgreSQL 확인 기록이다. 장부 항목 상태·등급은 바꾸지 않고(자동 시험 9 그대로) 실행 근거만 더한다.

| 항목 | 결과 | 근거 |
| --- | --- | --- |
| 0055 적용 | 통과 | Docker 잠금 `docker`(`lane5-F-07-12-rv02`, 2026-11-27 18:40:22~18:42:45 KST)로 PostgreSQL 18(`postgres:18-alpine`)에 적용. `drizzle.__drizzle_migrations` 45줄, 마지막 when 1795319600000 |
| `event_sale_state` 제약 | 통과 | PK·FK·CHECK를 `pg_constraint`로 확인. 잘못된 status·version 0은 23514, 없는 event FK는 23503 |
| `search_apply_event_sale` | 통과 | applied/stale/unknown, `search_version` +1과 `search_document.updated_version` 일치, `sale_status=ALL_HELD` 반영, 늦은 판 7·같은 판 8은 상태 불변 |
| 파트너 목록·테넌트 | 통과 | `saleStatus=ALL_HELD`가 `PROD_ON`을 반환하고 응답 요약은 `ON_SALE`. B 테넌트 목록에는 없음. 사본 없는 회차는 시간 계산으로 `ON_SALE` |
| 회귀 | 통과 | `test-int/partner-home.int.test.ts` 7/7(12.75s), `test-int/search-sale-status.int.test.ts`·`test-int/catalog.int.test.ts` 10/10(14.16s) |
| 정리 | 통과 | 끝난 뒤 바로 잠금을 놓았고 남은 `lane5-rv02-*` 컨테이너·볼륨 0. 다른 작업의 `lane4-f085-control-plane`은 건드리지 않음 |
## F-07-15 PostgreSQL 통합(2026-11-27)

| 실행 ID | 시각 | 결과 | 근거 |
| --- | --- | --- | --- |
| F0715-PG-20261127-0719 | 2026-11-27 07:19:21~07:24:10 KST | 통과 10/10(신규 7, 기존 ops 3), 실패 0 | 잠금 `docker`/`lane5-F-07-15`. 실제 PostgreSQL 18에서 payment `test-int/receivable.int.test.ts` 3/3(0034 표·CHECK·색인·ACL, nullable statement_id, action+movement 트랜잭션, Drizzle 조건부 갱신), purchase `test-int/refund-account.int.test.ts` 4/4(0039 칸·부분 색인, count+1·다음 영업일 10:00 KST·Outbox 한 트랜잭션, RefundRetryLoop, event_refund_attempt 최근 5분 경계·REJECT 제외), ops `test-int/admin-accounts.int.test.ts` 3/3(감사·재인증 DB 왕복). 첫 실행의 실패 2건은 신규 시험 자체의 정렬·시드 트랜잭션 문제였고 구현 결함은 없었다. `admin_data_access` 표·경로는 이 트리에 없어 미실행. 컨테이너·볼륨 정리 뒤 `docker ps` 0, 잠금은 07:24:10에 놓았다. 브라우저·kind·AWS는 쓰지 않았다. |
## F-04-19 0041 PostgreSQL 통합 실행(2026-11-27)

- **실행 ID**: `F0419-PG-20261127-1922`
- **시각**: 2026-11-27 19:22:52~19:23:27 (잠금 획득 19:22:52, 정리 완료 19:23:27)
- **결과**: **통과**
- **내용**: PostgreSQL 18에 0040·0041 적용. `ops_app`은 `research_export` DELETE만 true이고 denial/pseudolog DELETE·purge EXECUTE는 false, `ops_research_purger`는 함수 EXECUTE만 true, `ops_research_purge_login`은 `SET ROLE ops_research_purger`로 함수 실행. 89·90일 유지·91일 삭제(1행), `audit_chain`·`pseudonymization_log`·`research_export` 불변, `ops_app`의 denial/pseudolog/함수 거부와 disposable export DELETE 1 확인. 컨테이너·볼륨·잠금 즉시 정리.
- **남은 것**: 실제 ArgoCD 동기화·CronJob 실행, `targetRevision`/동결 가지 배포 절차, Secrets Manager 값·`ops_research_purge_login` 인증, 승격 이미지 다이제스트.
## F-06-8 PostgreSQL 통합 실행(2026-11-27)

- 실행 ID: `lane2-F-06-8-pg-20261127-0728`. Docker 잠금 take `07:28:13 KST`, drop `07:31:21 KST`. 컨테이너·볼륨은 시험마다 지웠다.
- purchase `test-int/booking-number.int.test.ts`: **2/2 통과**. 0039 적용, `booking_no_sequence` `ON CONFLICT`·KST 경계·99,999/100,000, `booking_no` UNIQUE, Drizzle `notice-view`(CONFIRMED·주문 취소 진행).
- core `test-int/booking-confirmed.int.test.ts`: **2/2 통과**. 0048 적용, `notification_dedup` 1회, `notification_job`·`notification_delivery` `template_version`, `held_event` 실제 partition/offset·같은 eventKey 재처리 방지.
- 기존 `test-int/fan-notify.int.test.ts`: **2/2 통과**(0048이 0046 경계를 깨지 않음).
- 첫 purchase 실행은 `order_status_has_event` 지연 제약으로 실패했고, 주문·이력을 같은 트랜잭션에 넣도록 시험을 고쳐 재실행했다.
- 실제 Kafka·Avro 복호·SES·AWS는 쓰지 않았다. `release-scope` 9건 실패는 그대로다.
## F-09-6 PostgreSQL·kind 실행(2026-11-27)

F-09-6 동결 로컬 구현의 실제 통합을 Docker 잠금 안에서 실행했다. 실행 ID `f096-20261127T1912+0900`, 잠금 `lane1-F-09-6`(자리 `docker`) 19:12:42 획득·19:18:20 반납. `lane4-F-08-9`가 첫 자리를 잡고 있어 18:49부터 60초 간격으로 기다렸고 `docker-all`은 쓰지 않았다.

| 항목 | 결과 | 실행 시각 | 근거·비고 |
| --- | --- | --- | --- |
| PostgreSQL 18 `0039`·Drizzle 초대 수락 | **통과 2/2** | 2026-11-27 19:13경 | `test-int/admin-invitation-acceptance.int.test.ts`(초대 토큰·단계·TOTP 대기·복구 코드·패스키·완료·기기 세션) |
| identity 통합 전체 | **225/226 통과, 실패 0**(1 건너뜀) | 2026-11-27 19:14~19:16 | `staff-screens-wiring`의 브라우저 스택 대기 1건만 건너뜀. 55 스위트 |
| kind `gateway-admin-auth.e2e` | **8/8 통과** | 2026-11-27 19:17~19:18 | 클러스터 `lane1-f096`, 포트 19441 기준. 끝나자마자 `cluster.mjs down`으로 클러스터·파드 정리, 컨테이너 잔여 0 |
| DAST 야간·데모·운영 | **미실행** | - | Linux·ZAP 환경 없음 |
| 실제 IP/VPN·AWS·브라우저 | **미실행** | - | 클라우드 계정·VPN·브라우저 환경 없음 |

첫 kind 실행은 `openssl`이 PATH에 없어 `spawnSync openssl ENOENT`로 실패했다. Git의 OpenSSL(`C:\Program Files\Git\usr\bin`)을 PATH에 더해 다시 돌려 통과했고, 제품 결함은 아니었다.

## F-06-5 팬 조회 장부 범위(2026-12-02)

- 옛 F-06-5 범위는 `docs/features/transfer-refund.md`·`docs/security/data-classification.md`·`docs/security/asvs/support.md` 문서 통째라 290항목이었다. 이번 SCR-066 팬 조회 구현이 직접 닫는 다섯 ASVS 행만 남긴다: `transfer-refund:v5.0.0-8.1.1`, `8.2.1`, `8.2.2`, `8.2.3`, `16.3.2`. 근거는 계획 `docs/review/plans/F-06-5.md` §2와 시험 이름의 `[ASVS v5.0.0-…]` 태그다.
- `transfer-refund` 문서의 나머지 시나리오 행(양도·회차 취소·일괄 환불·소명·이용 제한 등)은 F-06-2·F-06-3·F-06-7·F-07-8과 F-04 조사 묶음 몫이라 이 범위에서 뺐다. `data-classification.md`는 장부 항목이 없어 토큰에서 뺐다(장부 도구 경고).
- `support.md`의 8.1.1·8.2.1·8.2.2·8.2.3·16.3.2 행은 구현 위치가 `core-svc` 문의 모듈이라 ops-svc 팬 조회 시험을 그 행의 근거로 세지 않았다(장부의 코드 영역 규칙). 팬 조회의 같은 기준은 `transfer-refund` 행으로 센다.
- `admin_data_access`는 2026-12-03에 표(ops 마이그레이션 0050)·행 해시만 두는 감사 체인(`ADMIN_DATA_ACCESS_RECORDED`)·`between` 점검 읽기 면을 갖췄다(계획 §9). 매일 탐지 배경 작업과 월 점검 목록의 서버 몫(OPS-275)은 아직이라, ASVS 16.3.2의 '매일 탐지·월 점검 연결' 문구는 부분 적용으로 본다.
- `docs/BUILD_ORDER.md`의 F-06-5 장부 범위 칸은 감독이 위 다섯으로 바꾼다. 그 전에는 `node tools/ci/ledger.mjs --batch F-06-5 --require`가 옛 범위로 실패한다.

## F-05-10·F-05-12 T1·T2 보강(2026-12-02)

- **F-05-10 서비스 워커 실제 브라우저 확인**: `tools/web-checks/scanner-scan/sw-lifecycle.spec.mjs`(3건, Chromium)가 실제 설치·활성·Cache API(`/index.html`·해시 JS/CSS·`scan.worker`·`zxing_reader` wasm)·오프라인 재시작·새 판 `waiting`·근무 준비 [새 버전 적용] 뒤 `SKIP_WAITING`→새 문서를 확인했다. 이 과정에서 `applyWaitingUpdate`가 `controllerchange`를 등록 객체에 걸어 실제 브라우저에서 `location.reload()`가 한 번도 불리지 않던 결함과, SCR-033 [새 버전 적용하기] 버튼의 죽은 `onClick`을 고쳤다. 화면 시험 33/33, scanner 단위 212/212. `ledger --batch F-05-10 --require`는 기존처럼 자동 시험 4·빈칸 0이다(새 브라우저 시험은 `*.test.*`가 아니라 장부 셈 밖의 보조 확인).
- **실기기 미실행(T4)**: 관리형 Android 기기 진동·소리·화면 낭독기, 실제 카메라 프레임의 Worker 전달, 실제 QR의 zxing wasm 디코딩은 **미실행**이다(이 PC에 실기기·공연장 망 없음, 유료·실기기 확인은 T4). 대신 Chromium 가짜 카메라·가짜 vibrate·가짜 Web Audio와 단위·정적 시험까지 확인했다.
- **F-05-12 T1**: 부스 요청의 입장 시작을 `ticket.event_starts_at`에서 core `entry_opens_at`으로 맞췄고(정책을 못 읽으면 기존 값으로 물러남), IR-11 부스 실패 계수기를 Valkey 공유 키로 옮겼으며(없으면 메모리), 팝업이 막힌 본인확인 페이지 복귀에서 BOOTH 결과 토큰을 이어 받아 `booth-requests`를 다시 시작하고, 재인증 토큰이 만료된 `booth-waiting`에서 같은 부스 요청으로 다시 로그인하는 길을 더했다. ticket 단위 528/528, ticket PostgreSQL 3/3, 실제 Valkey 1/1, web 1,399/1,399. `ledger --batch F-05-12 --require`는 자동 시험 2·빈칸 0 그대로다.
- **남은 T2/T4**: 실제 기관 페이지의 팝업 차단/페이지 이동 브라우저 무대, 실제 본인확인기관 계약·비용, 실기기 카메라·실공연장 망은 미실행이다. 장부 상태는 바꾸지 않았다.


