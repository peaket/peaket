# Docker 단계에서 할 일 (2026-12-30 조사, 읽기만 함)

- 바탕: 작업 폴더 `feature/console-feedback-2026-12-29`(미커밋 변경 많음, 조사하는 동안에도 다른 세션이 고쳤다), 로컬 `develop` `64dc28e3a`, 원격 `develop` `d29986124`.
- 아무 시험도 돌리지 않았다. 아래의 '통과'는 모두 GitHub CI 실행 52500426064(`d29986124`, 2026-12-29 19:24 KST)의 기록이다.
- 말 풀이: '통합 시험'은 진짜 데이터베이스·메시지 저장소를 상자(컨테이너)로 띄워 돌리는 시험이다. 'Outbox'는 서비스가 DB에 함께 적어 두었다가 Kafka로 내보내는 사건 줄이다. '대역'은 진짜 대신 쓰는 흉내다.

## 1. 결론

1. 두 판을 합치면 열린 줄은 **89개**다. 작업 폴더 87개(`docs/review/docker-checklist.md`), `develop`에만 있는 줄 2개(`develop`판 106·116줄). 닫힌 줄은 14개다. 조사를 시작할 때는 88개였고 도중에 117줄(환급 완료 사건)이 늘었다.
2. **11개는 기록만 하면 닫힌다.** 적힌 통합 시험이 CI에서 이미 통과했다(10개). 하나(100줄, 로컬 DB 지문)는 DB에서 새 지문 둘과 0135를 확인했다. 17개는 시험은 통과했고 화면이나 이미지 확인만 남았다. 24개는 시험 코드가 아직 없다.
3. 통합 시험은 양이 많지만 **서비스 하나 안쪽을 보는 시험이 대부분이다.** 서비스 사이의 Kafka를 진짜로 양쪽에 이은 업무 흐름은 봇 재평가와 관제 쪽(설정, 자동 조치)뿐이다. 예매 → 결제 → 발권 → 입장 → 환불 → 정산을 한 번에 보는 시험은 없다.
4. 지금 이 PC로는 바로 시작하기 어렵다. 남은 메모리가 2.2GB다(§3.3). 전체 로컬 서버와 통합 시험을 함께 켜지 않고, 시험 동시 실행 수를 4로 묶어야 한다.

## 2. 열린 줄 89개

갈래: **A** CI에서 이미 통과, 기록만 / **B** 시험은 통과, 화면·이미지·흐름만 남음 / **C** 시험이 있는데 아직 돌리지 않음 / **D** 새 시험이나 단언을 써야 함 / **E** 서버를 켜서 화면으로 확인 / **F** 코드가 없음 / **G** 부하 또는 소유자 몫.

| 갈래 | A | B | C | D | E | F | G | 합 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 줄 수 | 11 | 17 | 10 | 24 | 24 | 1 | 2 | 89 |

### 2.1 줄마다

| 번호 | 줄(목록 판:줄) | 기능 | 갈래 | 묶음 | 남은 것·근거 |
| --- | --- | --- | --- | --- | --- |
| 1 | 작업:19 | 승인된 좌석맵으로 팔기(LCH-080, ADR-0610) | E | Q9 | 두 브라우저, 한쪽이 잡은 좌석이 바로 바뀌는지 |
| 2 | 작업:20 | 승인된 좌석맵으로 팔기(LCH-080, ADR-0610) | E | Q9 | 오픈 시각 바꿔 재승인 |
| 3 | 작업:21 | 결제사 바꾸기(C-T44·C-T53) | C | Q1 | CI 한 번 7개 통과(59초). 때때로 실패라 여러 번 되풀이 |
| 4 | 작업:22 | 선예매 명단 다시 넘기기(Q-T36, ADR-0261·0265) | A | Q1 | 적은 두 파일 모두 통과 |
| 5 | 작업:23 | 부정 거래 조사의 증거 묶음(FX-T13, ADR-0619) | D | Q3 | 증거 묶음 질의 넷을 ClickHouse·S3 흉내로 |
| 6 | 작업:24 | 게시물 좌석 대조(FX-T19, ADR-0619) | D | Q3 | ListFraudTickets seat_labels, 5만 장 시간 |
| 7 | 작업:25 | 이의 보상 건(R-T35)·기관 제출(FX-T20, ADR-0619) | D | Q3 | 보상 건 하나·EXTRACTED |
| 8 | 작업:27 | 자료 요청 승인 때 제출 파일 고르기(ADR-0620) | D | Q3 | fileSource 있고 없는 건 |
| 9 | 작업:28 | 파트너 명단 내려받기(SCR-027, J-T26) | E | Q9 | 명단 내려받기 |
| 10 | 작업:29 | 파트너 정산 계좌(SCR-020, J-T42) | E | Q9 | 정산 계좌 변경과 502 |
| 11 | 작업:30 | 파트너 판매 승인 요청(SCR-021, S-T41) | E | Q9 | 답만 끊긴 승인 요청 |
| 12 | 작업:31 | 파트너 현장 운영(SCR-037, GAT-360) | E | Q9 | 현장 탭 |
| 13 | 작업:32 | 답을 잃은 파트너 쓰기 넷(ADR-0616) | A | Q1 | 적은 아홉 파일 모두 통과 |
| 14 | 작업:33 | 없는 것과 아직 없는 것의 404 이름(ADR-0617) | B | Q9 | 시험 둘 통과. 근거 없는 이상 건을 화면에서 열기 |
| 15 | 작업:34 | 양도 받는 사람 찾기(F-05-11) | E | Q9 | 양도 받는 사람 찾기 두 방법 |
| 16 | 작업:35 | 명단을 나눠 내려받기(FR-024·027·064, J-T26) | D | Q5 | 같은 시각 주문 1,000건 넘게 |
| 17 | 작업:36 | 큰 파일 계산을 작업 스레드로(HOT-210·HOT-250, ADR-0622) | B | Q7 | 시험 둘 통과. 이미지에서 작업 스레드 |
| 18 | 작업:37 | 셔플 순번을 워커 스레드로(Q-T6, ADR-0624) | B | Q7 | admission-ctrl 13파일 통과. 이미지에서 순번 스레드 |
| 19 | 작업:38 | 양도 회수 예고와 소명(FR-059, ADR-0623) | D | Q3 | startReclaimNotice·attachReclaimAppeal·openReclaimNotices(통합 시험 0건) |
| 20 | 작업:39 | 소명 글과 결과(FR-061·FR-073, ADR-0625) | D | Q3 | 적은 파일은 통과했지만 결과 글 칸(ADR-0625)을 보는 단언이 없다 |
| 21 | 작업:40 | 남은 긴 계산 셋(Q-T6, FX-T19, ADR-0626) | B | Q7 | 시험 둘 통과. 큰 로비·상한 파일을 이미지로 |
| 22 | 작업:41 | 수집본·예매 제한 기록 파기(FX-T19·V-T32, ADR-0627) | A | Q1 | 세 파일 통과. 두 번 지워도 기록 하나는 external-post-retention:55 |
| 23 | 작업:42 | 연기된 회차의 조사 기록 기한(ST-T24, ADR-0627) | A | Q1 | 연기 기한은 inv-ingest.int:245~249에서 본다 |
| 24 | 작업:43 | 서버 전체 리팩토링(REFACTOR-backend-quality-2026-12-27) | A | Q1 | purchase·payment·bundle 전부 통과 |
| 25 | 작업:44 | 서버 전체 리팩토링(REFACTOR-backend-quality-2026-12-27) | A | Q1 | ops-svc 116파일 전부 통과 |
| 26 | 작업:45 | 서버 전체 리팩토링(REFACTOR-backend-quality-2026-12-27) | A | Q1 | platform 41파일 전부 통과 |
| 27 | 작업:46 | 서버 전체 리팩토링(REFACTOR-backend-quality-2026-12-27) | B | Q1 | 나머지 전부 통과. v0-monolith `sale`만 CI가 돌리지 않아 로컬에서 한 번 |
| 28 | 작업:47 | 스태프 계정 보호(I-T82 ⑦, FIX-server-defects-2026-12-28) | A | Q1 | fan-account 통과(175줄에 I-T82 ⑦) |
| 29 | 작업:48 | 부정 예매 표 취소 다시 승인(R-T33 ②, FIX-server-defects-2026-12-28) | D | Q3 | 표 둘 가운데 하나 실패. 지금 파일은 예매 제한이 메모리 대역 |
| 30 | 작업:49 | 굿즈 반품의 환급·분쟁·정산(P-T86·P-T87·J-T52, ADR-0628) | B | Q5 | shop-returns·상품 정산 통과. 토스 가상계좌는 소유자 계약 몫 |
| 31 | 작업:50 | 현장 수령 상품의 수거지, 반품 송장, 늦은 환급(P-T89·P-T90, ADR-0630) | D | Q5 | shop-returns에 셋 더하기 |
| 32 | 작업:51 | 시작 실패 뒤처리(FIX-server-defects-2-2026-12-28) | D | Q7 | 포트를 쥔 채 시작 |
| 33 | 작업:52 | 이의 판단과 메모 한 번에 저장(R-T35, FIX-server-defects-2-2026-12-28) | D | Q3 | R-T35를 보는 통합 시험 0건 |
| 34 | 작업:53 | 스태프 로그인과 계정 삭제가 겹칠 때(ADR-0490, FIX-server-defects-2-2026-12-28) | D | Q6 | 두 연결로 차례 만들기 |
| 35 | 작업:54 | 굿즈 결제대금예치 맞추기(P-T91·P-T92·J-T53, ADR-0632) | D | Q5 | SyncEscrow를 부르는 통합 시험 0건 |
| 36 | 작업:55 | 가입 때 본인확인과 1년 유효기간(I-T98·Q-T79·N-T44, ADR-0631) | B | Q6 | 다섯 파일 통과. 340일 전으로 돌려 다시 로그인하는 흐름은 N5·화면 |
| 37 | 작업:56 | 탈퇴 뒤 다시 가입한 사람의 1인 한도(S-T47, ADR-0633) | B | Q6 | 두 파일 통과. 양도 → 탈퇴 → 재가입 흐름 |
| 38 | 작업:57 | 파트너 현장 운영의 건수와 마지막 동기화(SCR-037, FR-066) | B | Q8 | 두 파일 통과. 3분 뒤 동기화 표시 |
| 39 | 작업:58 | 공연장·아티스트 기본 목록(FR-022) | B | Q7 | 4개 통과. 새 이미지의 migrate 로그 |
| 40 | 작업:59 | 공연과 좌석맵 한 번에 등록, 좌석맵 가져오기 검사(ADR-0637, ADR-0638) | D | Q3 | 기존 파일은 통과. 공연·좌석맵 한 트랜잭션 되돌리기(ADR-0637) 시험 0건 |
| 41 | 작업:60 | 파트너 웹훅 서명과 시험 발송(ADR-0641) | B | Q9 | 웹훅 시험 통과. [시험 웹훅 보내기]의 실제 발송 |
| 42 | 작업:61 | 예외 통과의 사후 검토(O-T34 ③~⑩) | B | Q3 | 두 파일 통과. 이상 표시가 많을 때의 고르기 쿼리 시간 |
| 43 | 작업:62 | 로컬 서버를 다시 켜도 대기 순번이 남는지(LCH-150, FIX-dev-stack-queue-state-2026-12-28) | E | Q9 | 대기 중 서버 껐다 켜기 |
| 44 | 작업:63 | 로컬에서 포트원으로 결제(LCH-150, J-T39, FIX-local-pg-2026-12-28) | E | Q9 | 포트원 시험 채널. 전환 시험이 남음 |
| 45 | 작업:64 | 좌석 판매 사건(ADR-0645, FR-026) | D | Q1 | 적은 아홉 파일은 통과했지만 Outbox의 SeatEvent(팔림·대기·반환) 행을 보는 단언이 없다. 단언을 더한다 |
| 46 | 작업:65 | 표를 팔면 파트너 판매 현황이 바뀜(ADR-0645, SCR-026) | E | Q9 | 판매 현황은 봤다. 남은 것: 대기열 매진, core-svc 판매 상태 |
| 47 | 작업:66 | 배상금·환급 계좌 입력 화면(FR-056, ADR-0317) | E | Q9 | 실제 회차 취소로 생긴 배상, 환급 계좌 화면(N3와 함께) |
| 48 | 작업:67 | 결제 사건을 Avro로(ADR-0645) | A | Q1 | 적은 열 파일 모두 통과. 진짜 Kafka를 양쪽으로 잇는 것은 N1로 옮긴다 |
| 49 | 작업:68 | Outbox 행이 늘어난 뒤의 처리량(ADR-0645, ST-T17·P-T48) | G | K | 승인 초당 300건 부하. 쿠버네티스 단계나 측정 창 |
| 50 | 작업:69 | 현장 수령 시간대 등록과 반품 거절 가능 여부(ADR-0646, ADR-0647) | D | Q5 | 파트너의 시간대 쓰기·지우기 겹침 |
| 51 | 작업:70 | 관제 회차 고르기(SCR-029, ADR-0650) | E | Q9 | 회차 고르기. 게이트웨이 경로는 K8s 목록으로 |
| 52 | 작업:71 | 승인 업무의 권한과 만들기(SCR-046, FR-062) | D | Q3 | refund-bases 통합 시험 0건, 멱등 겹침 |
| 53 | 작업:72 | 정산 이의와 취소 뒤 입장(SCR-045, F-06-3) | E | Q9 | 정산 이의·취소 뒤 입장 |
| 54 | 작업:73 | 회차 취소의 환불 상태 따라가기(SCR-047, F-07-15) | E | Q9 | 환불 상태 따라가기(N3와 함께) |
| 55 | 작업:74 | 판매 승인 상세와 이름 고치기(SCR-048, LCH-080) | E | Q9 | 재승인·이름 고치기 |
| 56 | 작업:75 | 관리 계정 재초대·삭제와 세션(SCR-028, SCR-064, FE-T23) | E | Q9 | 관리 계정·유휴 경고 |
| 57 | 작업:76 | 부정 거래 사건의 이의 판단(SCR-071, FX-T19) | B | Q3 | investigation·fraud 파일 통과. 한 건씩 인정·풀기 반려 뒤 상태는 단언을 확인하고 없으면 더한다 |
| 58 | 작업:77 | 보안 사고와 자료 요청(SCR-032, C-T62) | B | Q9 | compliance-records 통과. 파일 올리기·받기 화면 |
| 59 | 작업:78 | 정산 화면의 새 칸(SCR-049, J-T48) | E | Q9 | 정산 새 칸·배너 CSP |
| 60 | 작업:79 | 대시보드 지표와 남은 허용 실패(SCR-029, OPS-380) | B | Q9 | 규칙 검사(slo-rules)·realtime-table 통과. 새 위젯을 화면에서 |
| 61 | 작업:80 | 관제 입장 현황(SCR-029, GateStatusService) | E | Q8 | ops-svc ↔ ticket-svc 입장 현황. 허용표 거절은 K8s |
| 62 | 작업:81 | 리포트의 판정 근거 칸(F-04-21) | B | Q2 | event-report-store 통과. `test_report_views.py`는 CI에 없다 |
| 63 | 작업:82 | 관제 콘솔의 실제 무대 브라우저 검사(SCR-029~071, ADR-0650) | C | Q9 | 설정 12개, CI에 없다 |
| 64 | 작업:83 | 송장을 주문 번호로 등록(ADR-0649, SCR-023) | B | Q5 | ADR-0649 ①② 통과. EXPLAIN, 예치 주문의 송장 |
| 65 | 작업:90 | 매표소를 처음부터 끝까지(FR-075, SCR-037·SCR-074) | E | Q4 | 남은 것: 초대 보내기·수락. 실제 프린터·카메라는 소유자 |
| 66 | 작업:98 | 봇 판정 강도의 두 번째 승인(control-tower §3 명령 5, C-T4·AZ-T10) | A | Q1 | command-lifecycle:151~159가 operator 승인을 본다 |
| 67 | 작업:99 | 취소가 끝난 회차의 새 요청 막기(ADR-0651, R-T36) | D | Q3 | 끝난 취소 행 뒤의 새 요청 409 |
| 68 | 작업:100 | 고치기 전 ops 0126·0128을 적용한 로컬 DB(ADR-0623, ADR-0625) | A | Q1 | 로컬 DB의 지문 둘이 새 파일과 같고 0135까지 올랐다(2026-12-30 읽기 전용 조회) |
| 69 | 작업:101 | 보내지 못한 배상 송금 다시 보내기(R-T47 ④, ADR-0652) | E | Q9 | 503 뒤 다시 요청 |
| 70 | 작업:102 | 좌석을 놓으면 '결제 중' 표시 풀기(P-T41, ADR-0654) | C | Q1 | order-expiry PT41_ADR0654 |
| 71 | 작업:103 | 입장 탭의 관제 집계 SQL(SCR-029, ADR-0653) | D | Q8 | gateInsights 경계 |
| 72 | 작업:104 | 기기의 스태프 로그인 SQL(SCR-029, ADR-0653) | D | Q8 | signedInDevices |
| 73 | 작업:105 | 새로 생긴 오류의 실제 Sentry 연결(SCR-029, ADR-0653, C-T30) | G | 소유자 | Sentry 읽기 토큰을 넣어야 한다 |
| 74 | 작업:106 | 이름·전화·이메일로 팬 찾기(SCR-066, ADR-0657) | C | Q1 | fan-search(새 파일) |
| 75 | 작업:107 | 명단 다운로드 기록과 지난 경보 읽기(SCR-031, ADR-0658) | D | Q3 | downloads·overlapping 쪽 경계 |
| 76 | 작업:108 | 파트너사 등록의 사업자 정보(SCR-065, ADR-0656) | C | Q1 | promoter-contract. 다른 재요청 422 단언 확인 |
| 77 | 작업:109 | 몰릴 때 순번 나눠 주기의 끝에서 끝(ADR-0659, Q-T65) | E | Q9 | 순번 나눠 주기 켜고 끄기 |
| 78 | 작업:110 | 사람이 적을 때도 도착 순서 지키기(ADR-0659 '남은 문제', Q-T65) | F | Q0 | 코드가 없다. 대기 순번 저장 방식이라 바꾸면 통합 시험을 바로 돌린다 |
| 79 | 작업:111 | ops-svc 단위 시험 전체(ADR-0659) | C | Q1 | Docker 필요 없음. PC가 한가할 때 단위 시험 전체 |
| 80 | 작업:112 | 발송기가 읽는 알림톡 템플릿 번호 SQL과 이름 바꾸기(ADR-0660, N-T36) | D | Q3 | sendable 다섯 경우, 0135를 행이 있는 DB에 |
| 81 | 작업:113 | 관제에서 바꾼 알림톡 템플릿으로 실제 발송(ADR-0660, SCR-073) | E | Q6 | 로컬 서버에 Solapi 흉내를 잇는 설정이 먼저 |
| 82 | 작업:114 | 회차 취소 알림톡의 끝에서 끝(ADR-0661, N-T45) | E | Q6 | 같은 설정 필요. N3·N6과 함께 |
| 83 | 작업:115 | 발권·무효 사건(ADR-0670, F-04-23) | D | Q2 | 표마다 ISSUED·VOIDED 한 줄 |
| 84 | 작업:116 | 매표소 판매의 좌석 사건(ADR-0670, F-04-23) | C | Q2 | walkup-sale-store(작업 폴더에서 바뀜) |
| 85 | 작업:117 | 환급 완료 사건(ADR-0670 결정 9, F-04-23) | C | Q2 | cancellation의 새 단언. 재량 면제·운영 도구 기록은 단언이 있는지 확인 |
| 86 | 작업:118 | 웨어하우스 모델 통합 시험(ADR-0670, F-04-23, A-T9·A-T18·A-T32) | C | Q2 | data 통합 시험 + ClickHouse 26.8.36.3 |
| 87 | 작업:119 | 로컬 서버의 홀드 시도·봇 판정·발권 기록(ADR-0670, F-04-23) | E | Q2 | 서버 다시 켜고 예매 한 번, 표 셋의 줄 수 |
| 88 | dev:106 | 구역별 1분 입장 SQL(SCR-029, ADR-0655) | D | Q8 | entryTrend 경계(develop 판에만 있는 줄) |
| 89 | dev:116 | 사업자 확인과 판매 승인 요청의 판매자 정보(SCR-065, SCR-021, ADR-0665, J-T54) | C | Q3 | 다섯 파일 + 겹침 시험 새로 |

겹치는 줄

- 24~27번(서버 전체 리팩토링 넷)은 다른 줄의 시험을 거의 다 품는다. 전체를 한 번 돌리면 함께 끝난다.
- 45·46·48번은 모두 ADR-0645이고 N1·N2가 덮는다. 47·54·82번은 같은 회차 취소 한 번으로 함께 본다(N3). 38·61·71·72·88번은 같은 입장 탭이다(N8). 42번과 N8도 `partner-gate` 무대를 함께 쓴다.
- 83~87번은 F-04-23 한 묶음이다. 커밋한 뒤에 한다.
- 62번이 가리키는 `test_report_views.py`와 86번의 '다섯 파일'은 같은 명령이다. `data/README.md:36~37`은 세 파일만 적었고 실제 파일은 여덟이다(`data/tests_int/`). README를 고칠 것.

### 2.2 `BUILD_ORDER.md`의 '목표 안 남은 것' 나누기

`docker-checklist.md:7`은 'Docker 단계를 시작할 때 여기로 옮긴다'고 한다. 체크하지 않은 단계 줄은 42개다.

| 나눔 | 줄 | 까닭 |
| --- | --- | --- |
| Docker 단계로 옮길 것 | GAT-050·055(787·788줄: `trade.tickets` 실제 Kafka 왕복, 양도 화면), GAT-130(795줄: 흔들리는 시험 둘, RV0715-15, SCR-043·060·047), GAT-120(794줄: SCR-047), GAT-290·300(813·814줄: SCR-046 조정 카드), GAT-310(815줄: 화면은 확인만, Q-T59 ⑦ 부하는 뒤로), LCH-080(859줄: SCR-065 반려·360·768 폭), LCH-150(847줄: 후기 사진 201 READY), OPS-170의 A-T14 장부(749줄) | 원문은 'kind로 확인'이라 했지만 로컬 전체 서버로 볼 수 있다. 사진은 로컬 서버가 `local-image-worker.mjs`를 띄운다(`dev-stack.mjs:1423`) |
| 쿠버네티스 단계 | OPS-070(738), OPS-440(748), INF-020·030·040(880~882), 그리고 `kubernetes-checklist.md`의 열린 12줄 전부 | 게이트웨이, 네트워크 허용표, 파드 교체, 배포 차례 |
| 부하·장애 측정(쿠버네티스 단계의 '부하와 장애') | HOT-460~510(651~656), OPS-140의 T4, OPS-170 S4·V-T19, OPS-460~530(752~759), MSR-010~070(833~840), LCH-200(841), LCH-230(845) | ADR-0614가 부하·장애를 쿠버네티스 목록에 둔다(`kubernetes-checklist.md:5`). HOT-500의 10개 서비스 비교는 메모리 64GB 뒤(소유자 결정) |
| 끝 정리·클라우드 | SEG-010~050, INF-050 | 앞이 모두 끝난 뒤, 또는 AWS 계정 |

Docker 목록에 있지만 쿠버네티스로 넘길 부분: 35번의 메시 허용표, 51번의 게이트웨이 경로 나누기, 61번의 '다른 서비스는 부르지 못함', 49번의 부하. `kubernetes-checklist.md`에는 매표소·결제 사건의 짝 줄이 이미 있으나 35·51번의 짝은 없다. 더해야 한다.

## 3. 통합 시험: 수, 걸리는 시간, 이 PC의 한도

### 3.1 수와 CI에서 걸린 시간

CI 러너는 `ubuntu-24.04`(표준 러너, 4코어)이고 네 무리가 나란히 돈다(`.github/workflows/ci-node.yml:112~120`, 무리마다 60분 제한). 시간은 실행 52500426064의 단계 시간이다.

| 무리 | 작업 공간 | 파일 | 시험 | CI 시간 |
| --- | --- | --- | --- | --- |
| a | core-svc | 119(1 건너뜀) | 1,036 | 404초 |
| a | ticket-svc | 49 | 405 | 94초 |
| a | identity-svc | 52(지금 53) | 293 | 72초 |
| b | platform | 41 | 194 | 351초 |
| b | purchase-svc | 106(2 건너뜀, 측정용) | 2,687 | 393초 |
| c | ops-svc | 116 | 674 | 504초 |
| c | ops-rt | 1 | 6 | 298초 |
| c | trust-reassess / evidence-collector | 1 / 1 | 4 / 3 | 30초 / 5초 |
| d | payment-svc | 53 | 1,243 | 218초 |
| d | queue-svc | 28 | 410 | 141초 |
| d | analytics-ingest | 2 | 5 | 128초 |
| d | realtime-gw / bundle | 3 / 1 | 35 / 17 | 63초 / 59초 |
| d | admission-ctrl / trust-svc / invariant-checker | 13 / 19 / 2 | 185 / 117 / 60 | 52 / 50 / 49초 |
| d | inv-ingest / inv-forensics / web | 2 / 1 / - | 10 / 11 / - | 21 / 5 / 16초 |
| 합 | | 610 | 약 7,400 | 차례로 더하면 **약 49분**, 나란히 약 15분 |

가장 긴 파일: `ops-rt` 295초, `bot-sample-e2e` 255초, `keyed-consumer` 157초, `batch-worker` 142초, `analytics-ingest` 120초. `f022-pg-switch-e2e`는 59초에 7개 통과했다(3번 줄의 흔들림은 되풀이로 본다).

### 3.2 CI가 돌리지 않는 것

| 무엇 | 근거 | 시간 단서 |
| --- | --- | --- |
| `data/tests_int` 8파일(ClickHouse + dbt) | `.github/workflows/`에 dbt·`tests_int`가 없다. `docs/devops.md:229`는 데이터 변경 때 dbt `build` 검사를 요구한다. **정본과 다르다** | `test_dbt_models` 약 2분 15초(`docs/review/plans/F-04-4.md:74`), `test_metrics_rules` 약 77초(`F-04-5.md:286`), `test_realtime_gold` 16분(`CLEANUP-seat-2026-12-24.md:243`), 나머지는 기록 없음 |
| v0-monolith 8파일·205개 | 일부러 뺐다(`tools/ci/ci-split.test.mjs:49`) | 기록 없음 |
| 관제 콘솔의 진짜 서버 브라우저 검사 12설정, `forensics*`, `partner-account-security`, `console-notices` | `ci-web.yml`에 부르는 줄이 없다 | `console-apply` 8.7분, `console-audit` 47초(`docs/review/browser-check/F-02-5`·`F-03-7`) |
| `test-sim`(admission-ctrl 1, core-svc 1, queue-svc 5) | 부르는 줄이 없다 | 기록 없음 |

원격에 없는 로컬 `develop` 커밋이 15개다. 그 뒤 바뀐 통합 시험은 넷(`f079-seller-profile-review`, `promoter-contract`, `fan-search`, `order-expiry`)이고 새 마이그레이션은 셋(core 0166, identity 0066, ops 0135)이다. 작업 폴더는 여기에 `cancellation`·`walkup-sale-store`·`funnel-baseline`과 data 다섯 파일이 더 바뀌었다. **그래서 푸시 한 번이면 GitHub이 이 PC 대신 전부 다시 돈다.**

### 3.3 돌리는 법과 동시에 몇 개까지

```bash
pnpm exec turbo run build --filter=@peaket/<서비스>^...          # 의존 dist 먼저
pnpm --filter @peaket/<서비스> test:integration <파일> --maxWorkers=4
cd data && PYTHONUTF8=1 .venv/Scripts/python -m unittest tests_int.<이름> -v   # 먼저 pnpm --filter @peaket/close-runner build
```

- **까닭**: Vitest 5.0.5의 기본 동시 실행 수는 '논리 코어 − 1'이다(`vitest/dist/chunks/index.1TqnEahn.js:1622~1625`). 이 PC는 논리 코어가 32개라 파일 31개를 함께 돌리려 한다. 통합 설정에 상한이 없고(`services/*/vitest.integration.config.mjs`), 파일마다 자기 컨테이너를 새로 띄운다(재사용 없음, `packages/platform/test-int/postgres.ts:23`). CI 러너는 4코어라 3개만 함께 돈다.
- **실측**: ops-svc 통합 시험 하나가 프로세스 23개·메모리 약 7GB를 썼다(ADR-0614 맥락). 작업자 하나가 약 0.3GB인 셈이다. 지금 켜진 로컬 서버 컨테이너는 PostgreSQL 390MB, Kafka 703MB, ClickHouse 997MB, Prometheus 90MB, Valkey 10MB로 약 2.2GB다. Docker 쪽 메모리 상한은 24GB(`.wslconfig`)다.
- **지금 상태(2026-12-30 조사 때)**: 전체 32GB 가운데 남은 것이 2.2GB다. Node 프로세스 126개가 약 11GB, WSL이 3GB를 쓴다.
- **권함**: ① 통합 시험 때 `dev-stack`을 내린다. ② 서비스 하나씩 `--maxWorkers=4`로 돌린다. 작업자 4개(약 1.2GB)와 파일당 컨테이너 묶음 4벌(PG만이면 약 1.6GB, 넷 다 쓰면 최대 약 8GB)이라 6~10GB 남아 있으면 된다. [추정] ③ ClickHouse·Kafka를 쓰는 파일(ops-rt, analytics-ingest, inv-ingest, bot-sample, data)은 2개까지. ④ 브라우저 무대는 하나만, 통합 시험과 겹치지 않게. ⑤ CI와 비슷한 동시 수이므로 전체 약 50분이 기준이다. 이 PC에서 잰 값은 아니다.
- 디스크: C: 77GB, D: 79GB 남았다. 2026-11-05에 시험 볼륨이 쌓여 C:가 찬 적이 있다.
- **이미지**: 이미 있음 — `postgres:18-alpine`, `valkey/valkey:8.1-alpine`, `apache/kafka:3.9.2`, `clickhouse/clickhouse-server:24.12`, `motoserver/moto:5.2.5`(S3·KMS 흉내), `prom/prometheus:v3.14.0`, `prom/alertmanager:v0.35.0`, `otel/opentelemetry-collector-contrib:0.165.0`, `grafana/loki:3.7.10`, `grafana/tempo:3.1.1`, `prometheuscommunity/postgres-exporter:v0.21.1`, `edoburu/pgbouncer:v1.26.1-p0`, Toxiproxy, Playwright. 없음 — ClickHouse 26.8.36.3 이상. **운영 판은 26.8 LTS인데(`docs/data.md:32`) 모든 시험이 24.12다**(시험 파일 8곳).

## 4. 통합 시험의 빈틈

### 4.1 흐름별

| 흐름 | 지금 있는 것 | 없는 것 |
| --- | --- | --- |
| 예매 → 결제 | `purchase-path-e2e`: 구매 HTTP → 진짜 gRPC → 결제사 흉내 → 결제 Outbox → 구매 반영 | Kafka를 뺐다(5~6줄 '이 PC에서 네이티브 모듈이 막혀'). 그 까닭은 낡았다. 지금 로컬 서버와 CI가 같은 모듈로 돈다 |
| 결제 사건의 Kafka | 보내는 쪽 `payment-relay`(값이 시험 글), 받는 쪽 `consumers`(값이 손으로 만든 JSON, 321줄) | 진짜 Avro 바이트가 릴레이 → Kafka → 구매로 가는 시험. ADR-0645가 바꾼 자리다 |
| 발권 → 입장 | 취소 쪽은 `cancellation`이 진짜 ticket·payment gRPC와 DB 셋을 쓴다. 스캔은 ticket-svc 안에서만 | 결제 확정 뒤 발권 → 표 스캔 → 취소·환급 → 정산서. ticket 릴레이는 가짜 발행기로만 봤다(`f0511-relay:103`) |
| 웨어하우스 | `analytics-ingest`·`ops-rt`·`inv-ingest`·`data/tests_int` 모두 손으로 만든 사건 | 진짜 생산자가 낸 사건 → 적재 → 집계 → 정산서 대조. `produced-avro`(진짜 바이트)를 쓰는 통합 시험은 purchase-svc 둘뿐이다 |
| 매표소 | 저장소마다: `walkup-seats`·`walkup-sale-store`·`onsite-payment`·`paper-ticket`·`staff-invitations` | 서비스를 잇는 시험 0건. `GrpcOnsitePayments`·`GrpcPaperTickets`·`GrpcScannerSessions`는 단위에서도 이름이 나오지 않는다 |
| 회차 취소 | ops-svc 쪽은 작은 대역 서버로('DB 없음', `ops-svc/test-int/event-refund-grpc:2`), purchase-svc 쪽은 메모리 저장소로('DB 없이', `purchase-svc/test-int/event-refund-grpc:2`) | **두 서비스를 이은 짝이 없다.** 환불 → 알림 → 정산, 매표소 표까지 환불(BX-T12)도 없다 |
| 굿즈 | `merch-path-e2e`·`merch-settlement-chain`이 core·payment·ticket을 잇는다 | 반품 환급 → 정산서, 예치 맞추기(`SyncEscrow`), CS가 반품을 인정하는 길(`GrpcMerchReturns`, 시험 0건) |
| 알림 | 파트너 알림·긴급 공지·이의는 ops ↔ core 실제 HTTP로 있다 | 팬 알림: 관제 템플릿 원장 → 발송기, 회차 취소 알림톡(ADR-0660·0661)이 0건. `identity.*` 네 토픽의 진짜 릴레이도 없다 |
| 봇 재평가 | `reassess-chain`: 진짜 Kafka·Valkey·ClickHouse로 끝까지 | 충분하다 |
| 탈퇴·병합 | `withdrawal-participant`가 purchase·payment·ticket을 진짜로 잇는다 | identity-svc가 표를 확인하는 길(`GrpcTicketWithdrawalParticipant`), 탈퇴 사건을 core·queue·ops가 함께 받는 것. identity 릴레이를 진짜 Kafka로 도는 시험 0건 |
| 관제 명령 | `f021-e2e-control`·`f022`·`f027`·`f025-apply-check`가 받는 서비스를 실제로 띄운다 | '순번 나눠 주기'(ADR-0659), 회차 취소와 겹친 명령 |

### 4.2 진짜 짝이 없는 경계

`services/*/src`의 외부 연결 클래스(Drizzle·Redis·Grpc·Http·Kafka·S3·ClickHouse 등) 이름을 통합 시험과 공용 계약에서 찾았다. 이름이 한 번도 나오지 않는 것: ops-svc 84/159, core-svc 51/114, purchase-svc 31/116, payment-svc 18/42, ticket-svc 7/30, identity-svc 6/26, queue-svc 6/26. **시작 파일이나 모듈로 간접 실행되는 것이 섞여 있어 수가 곧 빈틈은 아니다.** 착수 때 하나씩 가른다. 단위 시험에도 이름이 없어 먼저 볼 것:

- 돈: `HttpPaymentToolsClient`·`HttpRefundOpsClient`(`ops-svc/src/modules/approvals/adapters/http-payment-tools.ts`), `GrpcMerchReturns`, `GrpcMerchEscrow`, `GrpcOnsitePayments`
- 좌석·대기: `GrpcPurchaseQuotas`(1인 한도, `queue-svc/src/modules/admission/adapters/grpc-purchase-quotas.ts`)
- 사람과 권한: `GrpcScannerSessions`·`GrpcScannerDevices`, `GrpcTicketWithdrawalParticipant`, `GrpcMergeNotice`, `HttpMinorContractOrders`
- 입장·알림: `GrpcTicketGateStatus`, `GrpcSignedInDevices`, `HttpTransferNoticeSink`, `HttpOpsCaseSink`, `HttpBookingNoticeReader`

### 4.3 최근 결정(ADR-0645~0670)의 통합 시험

| ADR | 통합 시험 | 판정 |
| --- | --- | --- |
| 0645 좌석·결제 사건 Avro | 목록의 열아홉 파일 통과 | 회귀만 봤다. 좌석 판매 사건 줄 단언과 Kafka 왕복이 없다 → 45번, N1 |
| 0646 수령 시간대 | 이름 넷(`shop-order` 등)은 준비 자료로 씀 | 파트너의 쓰기와 겹침 없음 → 50번 |
| 0647 반품 거절 | 없음 | 50번·N7 |
| 0648 매표소 | 10파일 통과 | 저장소마다는 충분. 서비스 사이 없음 → N4 |
| 0649 송장 | ①② 통과 | EXPLAIN·예치만 |
| 0650 회차 고르기 | 없음 | `/v1/ops/events` 목록 SQL → 51번 |
| 0651 취소가 끝난 회차 | 없음 | 67번 |
| 0652 배상 다시 보내기 | `compensation-transfer` 통과 | 화면만 |
| 0653·0655 입장·대시보드 | 없음 | 71·72·88번, N8 |
| 0654 결제 중 표시 | `order-expiry`에 있음, 미실행 | 70번 |
| 0656·0665 사업자 확인 | 고친 파일 있음, 미실행. 겹침 없음 | 76·89번 |
| 0657 팬 찾기 | `fan-search` 있음, 미실행 | 74번 |
| 0658 다운로드·지난 경보 | 없음 | 75번 |
| 0659 순번 나눠 주기 | 없음 | 77·78번 |
| 0660·0661 알림톡 | 없음 | 80~82번, N6 |
| 0662·0663 화면·Sentry | 해당 없음 | 화면·소유자 토큰 |
| 0664 웨어하우스 끝까지 | 없음 | 등급·회차 기준 자료를 S3로 내보내는 `drizzle-event-reference-source.ts`·`analytics-intake.ts`가 0건 → N2 |
| 0666~0669 | 해당 없음 | 설계만, 코드 전 |
| 0670 | `cancellation`·`walkup-sale-store`·data 다섯 파일, 미실행 | 83~87번 |

`develop`에 ADR-0655·0665가 있고 작업 폴더에는 없다. 반대로 0663·0664·0666~0670은 작업 폴더에만 있다.

### 4.4 시험 자료가 계약과 다른 곳

계약(`docs/api/asyncapi.yaml`)에는 '이 칸은 언제 있다'는 규칙(`x-present-when`)이 61줄 있다. 생산자 쪽은 단위 시험이 이 규칙을 본다(예: `purchase-svc/test/order-events-avro.test.ts:63`). **소비자 쪽 통합 시험의 자료를 이 규칙과 견주는 검사는 찾지 못했다.**

| 곳 | 어긋남 | 상태 |
| --- | --- | --- |
| `data/tests_int/test_metrics_rules.py`·`test_realtime_gold.py` | 모든 주문 사건에 구매 세션 번호 | 작업 폴더에서 고침, 미실행 |
| **`services/inv-ingest/test-int/inv-ingest.int.test.ts:126`** | 주문 `CONFIRMED`에 `purchaseSessionId`·`journeyId`·`contactRef`를 실었다. 계약은 셋 다 `CREATED`에만(`asyncapi.yaml:296~298`) | **같은 종류가 남아 있다.** 단언은 단계 목록만 보므로 판매 줄이 여정에 이어지지 않아도 드러나지 않는다. 실제 결함인지는 확인하지 못했다 |
| `analytics-ingest:45`, `inv-ingest:48`, `ops-rt:36`의 `fill()` | 빠진 필수 칸을 빈 값으로 조용히 채운다 | 생산자가 필수 칸을 빠뜨려도 통과한다 |
| `purchase-svc/test-int/consumers.int.test.ts:321` | Avro로 바뀐 두 토픽을 JSON으로 보낸다 | 받는 쪽이 두 형식을 읽어 통과한다. 새 형식은 보지 않는다 |
| `ticket-svc/test-int/f0511-relay.int.test.ts:103`, `payment-relay.int.test.ts:88` | 가짜 발행기, 임의 글 | 실제 사건의 모양을 보지 않는다 |

고치는 방법: 진짜 생산자 바이트를 주는 `packages/platform/test/produced-avro.ts`를 통합 시험에서도 쓰고, 시험 자료도 운영과 같은 인코더(`packages/platform/src/avro-encoder.ts`)로 만든다. 다만 그 인코더는 '있어야 할 칸이 없는 것'만 막는다(127줄). '없어야 할 칸이 있는 것'(이번 결함의 모양)을 거절하는 검사를 시험 도우미에 더한다.

## 5. 새로 쓸 통합 시험(중요한 차례)

| 차례 | 시험 | 진짜로 둘 것 | 크기 | 까닭 |
| --- | --- | --- | --- | --- |
| N1 | 예매 → 결제 → 발권 → 입장 → 취소·환급 → 정산서. 끝에 불변식 검사 | purchase·payment·ticket DB 셋, Valkey, Kafka 양쪽 릴레이, 결제사 흉내 | 큼 | 돈과 좌석. 서비스 셋 사이의 Avro 왕복을 보는 시험이 없다 |
| N2 | 진짜 생산자 사건 → 적재 → 집계 → 정산서와 원 단위 대조. 계약 규칙 도우미 포함 | Kafka, ClickHouse, dbt | 큼 | 이미 결함 다섯을 놓친 자리(ADR-0670 맥락) |
| N3 | 회차 취소: 관제 확정 → 실제 purchase 일괄 환불 → 결제 취소 → 팬 알림 → 정산, 매표소 표 포함(BX-T12) | ops·purchase·payment·ticket DB, core | 큼 | 두 쪽이 따로 대역으로만 확인됐다 |
| N4 | 매표소: 스캐너 세션 → 좌석 → 단말기 결제 → 종이 표 → 스캔 → 취소. 답 끊김 포함 | purchase·payment·ticket·identity | 중간 | 서비스 사이 gRPC 셋의 시험 0건 |
| N5 | 탈퇴·병합: identity 릴레이 → core·queue·ops·purchase | identity DB, Kafka | 중간 | 개인정보 파기. 진짜 릴레이 시험 0건 |
| N6 | 팬 알림: 관제 템플릿 '사용 중' → 발송기가 읽음 → Solapi 흉내, 긴급 중지, 회차 취소 | ops·core DB, HTTP | 중간 | ADR-0660·0661 시험 0건 |
| N7 | 굿즈 반품 → 부분 취소 → 정산서, 예치 맞추기, CS 인정 | core·payment·ops | 중간 | 돈. `SyncEscrow`·`GrpcMerchReturns` 0건 |
| N8 | 관제 입장 현황과 승인 도구: `GetGateStatus`, 로그인 기기, `refund-bases` | ops·ticket·identity·purchase | 중간 | 단위에도 이름이 없는 연결 |
| N9 | §2의 D 갈래 저장소 시험 24줄 | 서비스 하나씩 | 줄마다 작음, 합쳐 큼 | 대부분 있는 파일에 더하기 |
| N10 | 순번 나눠 주기: 관제 명령 → 엣지 대역, 되돌리기 | ops·queue, 엣지 대역 | 작음 | ADR-0659 |

## 6. 묶음과 차례

크기: 작음 = 파일 1~3개, 중간 = 파일 4~10개나 서비스 2~3개, 큼 = 그보다 많거나 서비스 4개 이상.

| 차례 | 묶음 | 줄 수 | 하는 일 | 크기 | 앞서 있어야 하는 것 |
| --- | --- | --- | --- | --- | --- |
| 0 | Q-준비 | - | F-04-23 커밋과 `develop` 합치기, 두 확인 목록 합치기, BUILD_ORDER 남은 것 옮기기, 단계 바꾸기, 시험 동시 수 상한, `data/tests_int`를 CI에 넣기 | 중간 | 소유자의 단계 전환 |
| 1 | Q0 | 1 | 사람이 적을 때 도착 순서 지키기(78번) 구현과 `entry-store` 시험 | 작음 | - |
| 2 | Q1 전체 다시 돌리기 | 18 | 푸시해 CI에서 전부, 로컬은 바뀐 파일만. A 갈래를 닫고 빨강을 고친다. f022 되풀이, v0 한 번 | 중간 | 0 |
| 3 | Q2 웨어하우스 | 6 | data 여덟 파일, 새 단언, ClickHouse 26.8, N2 | 큼 | 0, 새 이미지 받기 |
| 4 | N1 예매 전체 흐름 | - | §5 N1과 45번 단언 | 큼 | 2 |
| 5 | Q3 관제·판매·부정 거래 저장소 | 16 | D 갈래 13줄과 겹침 시험 | 큼 | 2 |
| 6 | Q5 굿즈 | 6 | D 갈래 넷, N7 | 중간 | 2 |
| 7 | Q4 매표소 + N3 회차 취소 + N4 | 1 | §5 N3·N4 | 큼 | 4 |
| 8 | Q6 계정·알림 | 5 | N5·N6, 로컬 서버에 Solapi 흉내 잇기 | 중간 | 2 |
| 9 | Q8 입장 현황 | 5 | 경계 시험 셋, N8 | 중간 | 2 |
| 10 | Q7 이미지·워커 | 5 | 빌드한 이미지로 스레드·마이그레이션·시작 실패 | 중간 | 2. 이미지 열 개 빌드 |
| 11 | Q9 화면 | 24 | 로컬 전체 서버에서 팬·파트너·관제·스캐너를 차례로. 브라우저 검사 12설정 | 큼 | 3~9 뒤가 낫다. 통합 시험과 동시에 켜지 않기 |

5·6·8·9는 고치는 파일이 거의 겹치지 않아 시험 코드는 나란히 쓸 수 있다. 돌리는 것은 하나씩이다. 나머지 2줄(49번 부하, 73번 Sentry 토큰)은 쿠버네티스 단계와 소유자 몫으로 옮긴다.

## 7. 막는 것

| 막는 것 | 영향 | 푸는 법 |
| --- | --- | --- |
| 작업 폴더의 F-04-23이 커밋되지 않았고 다른 세션이 고치는 중이다 | 83~87번, 두 확인 목록이 갈라짐 | 그 세션을 끝내고 `develop`에 합친 뒤 시작 |
| 단계 전환은 소유자가 정한다. 로컬 단계의 끝 조건은 '남은 구현이 없다'인데 F-04-24~32·F-07-17~19가 대기다(`docs/BUILD_ORDER.md:192~`) | Docker 단계 시작 시점 | 사후분석 묶음을 먼저 만들지, 나란히 할지 소유자가 고른다 |
| PC 메모리(남은 2.2GB) | 시험이 시간 초과로 거짓 실패한다. ops-svc 단위 시험도 그래서 멈췄다(79번) | 쓰지 않는 세션·개발 서버를 닫고 동시 수를 묶는다 |
| ClickHouse 26.8.36.3 이미지 없음 | 86번 | 이미지 받기(24.12는 850MB) |
| 로컬 서버에 Solapi 흉내 연결 없음(`dev-stack.mjs:853`은 메일 파일 저장만), inv-ingest·trust-reassess도 띄우지 않음 | 81·82번, 조사 기록·재평가의 화면 확인 | 로컬 서버 도구를 고친다 |
| Docker 잠금: `docker-queue`가 남아 있고 `docker`는 비어 있다(`D:/ticketpass-locks`) | 브라우저 무대는 잠금 주인을 확인하고 시작한다(`stage.mjs:205~207`) | 시작할 때 `lock.sh take docker <태그>` |
| 소유자·외부 몫 | Sentry 읽기 토큰, 토스 예치·지급대행·단말기 계약, 포트원 비상 전환, 실제 프린터·카메라·스캐너, 스태프 초대 동의 문안 | Docker 단계의 끝을 막지 않는다(ADR-0614 결정 1). 목록에서 따로 옮긴다 |

## 8. 확인하지 못한 것

- 이 PC에서 전체를 돌리는 시간과 최대 메모리(권한 값은 CI 기록과 ADR-0614의 한 번 값에서 어림했다).
- §4.2의 간접 실행 여부(이름 찾기의 한계), `inv-ingest`의 자료 어긋남이 실제 결함을 숨기는지.
- `data/tests_int`의 다섯 파일과 v0·`test-sim`·브라우저 무대 대부분의 걸리는 시간.
