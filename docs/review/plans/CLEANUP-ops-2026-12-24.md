# CLEANUP-ops: 관제·분석·포렌식·봇 방어·고객 지원 정리 (2026-12-24)

작업 가지는 `night4/ops`, 시작점은 `201b1a15e`다. 절차는 ADR-0523을 따른다. 장부는 `node tools/ci/ledger.mjs`가 시험 이름을 읽어 만든다.

## ① 장부 항목별 결과 수

시작할 때 빈칸이나 'ID만'인 항목은 481개였고 지금은 220개다. 줄어든 261개 가운데 상당수는 새 시험이 아니라 아래 장부 도구 고침으로 잡힌 것이다.

| 장부 | 시작 | 지금 | 지금의 보안 항목(빈칸 / ID만) | 지금의 시나리오(빈칸 / ID만) |
| --- | --- | --- | --- | --- |
| control-tower | 137 | 61 | 2 / 19 | 19 / 21 |
| analytics | 145 | 76 | 3 / 64 | 9 / 0 |
| forensic-replay | 98 | 37 | 1 / 33 | 3 / 0 |
| bot-defense | 22 | 18 | 1 / 7 | 0 / 10 |
| support | 79 | 28 | 1 / 27 | 0 / 0 |

- 장부 도구 `tools/ci/ledger.mjs`를 고쳤다. 다섯 분야의 보안 추적 표 행이 가리키는 코드 폴더와, 배포 설정·인증 공통으로 미룬 행의 폴더를 알게 했다. 다른 문서의 판정은 바뀌지 않는다.
- **조심할 점**: 이 변경만으로 '자동 시험'이 된 행이 있다. 태그가 이미 있던 시험이 새로 잡힌 것이고, 그 시험이 그 행의 기준을 정말 보는지 행마다 다시 읽지는 않았다. 합치기 전에 표본으로 확인한다.

## ② 찾아 고친 결함

| 영향 | 결함 | 고침 | 커밋 |
| --- | --- | --- | --- |
| 개인정보 | 부정 예매 조사 경로가 팬과 관리 계정 ID를 원문으로 로그에 적었다 | 로그용 가명으로 바꿈 | `93dc5700c` |
| 개인정보·감사 | 자료 요청 상세(대상자 식별값)를 열어도 접속기록이 남지 않았다 | 열 때 남기고, 남길 수 없으면 503으로 닫음 | `0b459e8d6` |
| 권한·감사 | 조사 경로에서 역할이 없는 사람이 틀린 본문을 보내면 400이 나가고 거절이 기록되지 않았다 | 본문 검사 앞의 가드가 403으로 막고 기록함. 허용 역할은 그대로다 | `6ae442617` |
| 권한·감사 | 신원 서버가 답하지 않으면 조사 경로가 503이고 연구 추출 거절이 기록되지 않았다 | 정본대로 403으로 닫고 기록함 | `93dc5700c` |
| 권한·감사(공용) | 역할로 막힌 요청의 로그에 누가 시도했는지가 없었다. 모든 서비스에 해당한다 | `packages/platform/src/auth.ts`가 거절할 때 가명을 남김 | `7def18f51` |
| 법정 기한 | 보안 사고 기한 경보에 규칙만 있고 값을 내는 코드가 없어 울릴 수 없었다. 사고 등록의 SEV1도 없었다 | 지표와 경보를 냄 | `0b459e8d6` |
| 법정 기한 | 사고 통지 14일 기한을 신고 시각이 아니라 안 시각부터 셌다 | 신고를 마친 때부터 셈 | `0b459e8d6` |
| 법정 기한 | 부정 예매 취소 마감 알림과 조사 경보가 로그에만 남고 경보로 오르지 않았다 | 경보 저장소에 씀 | `93dc5700c` |
| 권리 | 소명 둘을 한 번에 인정하면 번호가 겹쳐 PostgreSQL에서 실패할 수 있었다 | 번호를 이어서 매김 | `93dc5700c` |
| 실패를 '없음'으로 | 승인 목록이 `kind`를 읽지 않아, 다른 종류가 100건을 넘으면 계약 변경 승인이 없는 것처럼 보였다 | `kind`로 거른 뒤 자름 | `bae46817e` |
| 실패를 '없음'으로 | 계약 변경 승인 카드가 읽기에 실패하면 사라졌고, CS 처리함은 이어진 승인을 못 읽은 것과 없는 것을 같게 봤다 | 까닭과 [다시 불러오기]를 보임 | `bae46817e` |
| 잘못된 목록 | CS 건·승인·명령 목록에 같은 조건을 두 번 보내면 조건이 사라져 거르지 않은 목록이 나갔다 | 400으로 거절함 | `6ae442617`, `bae46817e` |
| 장부 | 시험 이름의 세부 번호가 틀려 보지 않은 기준이 닫힌 것으로 보였다 | 이름을 바로잡음 | `0b459e8d6` |

## ③ 정리 목록 줄별 판정

네 분야로 고른 줄은 196개다. 판정한 줄 27개(이미 고쳐짐 10, 안 고침 5, 고침 12), 목록에서 이미 닫힌 줄 33개, **판정하지 못한 줄 136개**다.

| 파일:줄 | 첫 60자 | 판정 | 근거 |
| --- | --- | --- | --- |
| lane1:9 | F-09-6 구현 리뷰 IR096-09: HttpCorePromoterDirectory의 404→fals | 이미 고쳐짐 | `services/ops-svc/test/http-core-promoters.test.ts`가 있다 |
| lane1:11 | F-09-6 구현 리뷰 IR096-11: 역할 변경 멱등 #prior가 대상 계정 감사에서 찾아 호출자  | 이미 고쳐짐 | `#prior`가 부른 계정을 받아 견준다 |
| lane1:360 | F-11-2(2026-11-26 감독 결정 2): BOT-080 잔여 — services/ops-svc/s | 이미 고쳐짐 | `sampleView`가 두 종류 모두 null을 준다 |
| lane1:372 | IR096-09(중간): services/ops-svc/src/adapters/http-core-p | 이미 고쳐짐 | 위와 같은 시험 |
| lane1:482 | 낡은 시험 하나: ops-svc test-int/ops-alerts-list.int.test.ts의 F- | 이미 고쳐짐 | 시험은 이미 200을 기대한다. 계약 설명과 처리기 주석은 남았다(⑤) |
| lane2:285 | F-06-3 구현 리뷰 IR-15(중간): MINOR_CONTRACT_CANCEL의 evidenceCh | 이미 고쳐짐 | `isEvidenceChecked`가 허용 값만 받는다 |
| lane2:287 | F-06-3 구현 리뷰 IR-24(낮음): 콘솔 지급 지문 경고가 digestMatches(digest,  | 안 고침 | 견줄 지금 지문이 응답에 없다. 지급이라 돈 갈래와 정한다 |
| lane2:288 | F-06-3 구현 리뷰 IR-25(낮음): relatedOrderIds에 targetRef와 같은 주 | 안 고침 | 같은 주문 합치기는 고쳐져 있다. 남은 `canApprove`의 기한은 돈 승인 규칙이라 손대지 않았다 |
| lane2:436 | 관제 계약 조건 승인 apps/console-host/src/pages/cs-approvals/ui/Con | 고침 | 못 읽으면 까닭과 [다시 불러오기]를 보인다 |
| lane2:437 | 관제 CS 처리함 apps/console-host/src/pages/cs-inbox/ui/Connected | 고침 | 못 읽은 것과 없는 것을 가른다 |
| lane3:61 | BAT-420(GAT-110) 다시 보기 2 N5: 파트너 넣기 정책의 WITH CHECK가 promoter | 안 고침 | DB 마이그레이션이고 돈 갈래(회차 취소) 몫이다 |
| lane5:96 | IR-06(중간): 승인 목록 처리기가 kind를 무시하고 네 종류를 합친 뒤 limit로 자른다.  | 고침 | `kind`로 거른 뒤 자른다. 100건 넘는 같은 종류의 커서는 아직 없다 |
| lane6:15 | F-04-12 IR-12(중간): 후보·사건 목록 커서가 id > cursor인데 정렬은 점수·구매비· | 이미 고쳐짐 | 커서가 정렬 값과 같은 차례를 쓴다 |
| lane6:17 | F-04-12 IR-14(낮음): createCase가 putCase의 모든 오류를 409 frau | 이미 고쳐짐 | 겹침만 409로 바꾼다 |
| lane6:19 | F-04-12 IR-16(낮음): 목록 query를 생성 스키마로 검증하지 않아 eventId=not-a- | 고침 | 회차 ID·상태·정렬·개수를 검사해 400으로 답한다 |
| lane6:26 | F-04-13 IR-21(중간): listApprovals가 awaitingMyApproval을 무시 | 고침 | `awaitingMyApproval`을 지킨다. 커서는 아직 null이다 |
| lane6:48 | F-04-14 IR-13(중간): decideObjections가 PRIORITY_GRANTED를  | 고침 | 번호를 이어 매긴다 |
| lane6:49 | F-04-14 IR-18(중간): 외부 게시물 등록이 eventId를 UUID로 검증하지 않고 회차 존재 | 고침 | 회차 ID가 UUID가 아니면 400이다. 회차 존재 확인은 남았다 |
| lane6:50 | F-04-14 IR-20(중간): caseView.evidenceBundleIds가 늘 빈 배열이다. F | 이미 고쳐짐 | C-T71 ⑥이 본다 |
| lane6:51 | F-04-14 IR-21(중간): COMPLAINT evidence_export.sha256을 cano | 안 고침 | 해시 대상 바이트를 정본에서 먼저 정해야 한다 |
| lane6:52 | F-04-14 IR-22(중간): verifyDue를 60초 정비마다 불러 1GB 묶음 전체를 매분 다시 | 고침 | 하루 한 번만 다시 해시한다. `EVIDENCE_VERIFY` 기록은 남았다 |
| lane6:53 | F-04-14 IR-23(중간): 목록 커서가 id > cursor인데 정렬은 createdAt DES | 이미 고쳐짐 | 커서가 정렬 차례를 따른다 |
| lane6:54 | F-04-14 IR-24(중간): 닫힌 대역 UnavailableFraudEventInfo가 null을  | 고침 | 503으로 답한다 |
| lane6:57 | F-04-14 IR-27(낮음): csvCell이 수식 삽입만 막고 쉼표·줄바꿈·큰따옴표를 인용하지 않아 | 고침 | 모든 칸을 따옴표로 감싼다 |
| lane6:60 | F-04-14 IR-32(중간): holdChange·holdEndRequest가 #updateWi | 고침 | 재생 응답에 새 관리 연속성 행이 든다 |
| lane6:85 | F-04-15 IR-19(낮음): listApprovals 항목의 canApprove가 요청자에게도  | 고침 | 요청자는 승인할 수 없다고 나온다 |
| lane6:86 | F-04-15 IR-20(낮음): 스냅샷이 없는 사건의 fraudCaseSummary.snapshotHas | 안 고침 | 사건은 스냅샷이 있는 묶음에서만 만들어져 지금은 생기지 않는다 |

판정하지 못한 줄(파일:줄). 시험 빈틈을 적은 줄이 많고, 사실인지 확인하지 않았다: lane1:81, lane1:122, lane1:161, lane1:182, lane1:185, lane1:232, lane1:237, lane1:257, lane1:295, lane1:306, lane1:328, lane1:376, lane1:400, lane1:402, lane1:405, lane1:414, lane2:5, lane2:8, lane2:41, lane2:82, lane2:109, lane2:149, lane2:153, lane2:212, lane2:216, lane2:222, lane2:223, lane2:291, lane2:295, lane2:356, lane2:357, lane2:441, lane2:442, lane2:452, lane2:460, lane2:494, lane2:498, lane2:552, lane2:553, lane2:559, lane2:587, lane3:5, lane3:8, lane3:12, lane3:19, lane3:22, lane3:23, lane3:24, lane3:26, lane3:33, lane3:35, lane3:62, lane3:93, lane3:109, lane3:110, lane3:123, lane3:124, lane3:125, lane4:34, lane4:36, lane4:37, lane4:41, lane4:43, lane5:32, lane5:33, lane5:40, lane5:61, lane5:67, lane5:71, lane5:130, lane5:149, lane5:150, lane5:156, lane5:161, lane5:208, lane5:230, lane6:4, lane6:7, lane6:12, lane6:14, lane6:21, lane6:24, lane6:34, lane6:39, lane6:40, lane6:41, lane6:43, lane6:44, lane6:45, lane6:64, lane6:65, lane6:66, lane6:68, lane6:70, lane6:71, lane6:72, lane6:74, lane6:75, lane6:79, lane6:90, lane6:91, lane6:92, lane6:93, lane6:94, lane6:95, lane6:96, lane6:97, lane6:98, lane6:99, lane6:100, lane6:101, lane6:104, lane6:105, lane6:106, lane6:107, lane6:108, lane6:109, lane6:111, lane6:112, lane6:113, lane6:114, lane6:116, lane6:118, lane6:138, lane6:139, lane6:141, lane6:143, lane6:149, lane6:153, lane6:156, lane6:161, lane6:165, lane6:166, lane6:170, lane6:184, lane6:185.

## ④ ledger-notes에 적을 행(제안)

| ID | 까닭 |
| --- | --- |
| C-T48, FX-T6, A-T10, A-T14 | 측정이 필요하다(지연·합성 온세일 부하) |
| C-T58 ①~⑥ | 저장소에 ops-svc의 WAF·CloudFront IAM 정책이 없어 볼 대상이 없다. 정책을 쓴 뒤 닫는다 |

## ⑤ 소유자 결정

1. **문의 답변을 CS 책임자(`cs_lead`)도 할 수 있나.** 계약(`createOpsCaseReply`)과 `docs/planning/03` §3은 `cs_agent`만이고, 코드와 시험 F-06-5 ④는 둘 다 받는다. 추천: 정본대로 `cs_agent`만. 권한 변경이라 코드는 그대로 두었다.
2. **조사 화면 열람을 접속기록 표에도 남길까.** 지금은 감사 체인과 로그에만 있어 조사 열람량 이상 탐지의 원천이 없다(C-T63 ①). `docs/data.md`는 대상 종류를 넷으로 적고 control-tower §9.2는 조사도 남기라 한다. 추천: 종류 `FRAUD_CASE`를 더하고 마이그레이션한다.
3. **자료 요청 목록에 대상자를 실을까.** 상세만 기록하고 목록은 기록하지 않는데 목록에도 대상자가 최대 100건 실린다. 추천: 목록에서 대상자를 뺀다.
4. **올린 법정 문서의 악성 코드 검사기.** 운영에 검사기를 부르는 코드가 없어 올린 원본이 계속 '검사 대기'이고 내려받을 수 없다. 무엇을 쓸지 정해야 한다.
5. **부정 예매 팬 안내 발송.** 운영 조립이 로그만 남기는 대역이라 보유자·조치·소명 안내가 실제로 나가지 않는다. 출시 전에 알림 서비스에 이어야 한다. 추천: 출시 조건으로 둔다.

그 밖에 알릴 것: 자료 요청 상세의 503이 계약에 없다. `listOpsAlerts` 설명 글에 'cs 403'이 남았다. 둘 다 계약을 고치지 않고 적기만 한다. C-T68 ③(만료를 요청자·승인자에게 알림)은 구현이 없다. 지표 `fraud_case_open`·`fraud_cancel_deadline_seconds`·`attack_outage_seconds`와 `EVIDENCE_VERIFY` 기록도 아직 내지 않는다.

다른 갈래(돈) 몫: 지급·정산·받을 돈·회차 취소 목록이 겹친 조건을 받는다. `POST /v1/partner/events/{eventId}/cancellation`은 본문 검사가 역할 검사보다 먼저다.

## ⑥ 돌려야 할 통합 시험

Docker 잠금을 다른 갈래가 쥐고 있어 하나도 돌리지 않았다.

- `services/ops-svc/test-int/`: `compliance-records`, `authority-extraction*`, `authority-extract-retry`, `fraud-*`, `investigation-store`, `evidence-object-store`, `ops-alert*`, `research-*`
- `data/tests_int/test_dbt_models.py`(A-T6에 단언을 더했다), `data/tests_int/test_report_views.py`

## ⑦ 남은 것

- 장부 220개. 이 가운데 측정·클라우드가 필요한 것은 ④에 적었다. 나머지는 시험을 읽거나 새로 써야 한다.
- A-T3·A-T4는 적재 멈춤과 필드 버림은 시험이 보지만 경보가 나는지는 보지 않아 닫지 않았다.
- 정리 목록 136줄은 사실인지 확인하지 못했다(③ 끝).
- 화면 두 곳(계약 변경 승인 카드, CS 처리함)은 연결 코드의 글만 시험했다. 브라우저로 누르지 않았다.

공용 코드를 고친 곳: `packages/platform/src/auth.ts`(위 표), `tools/ci/ledger.mjs`와 그 시험.

## 돌린 검사

| 검사 | 결과 |
| --- | --- |
| ops-svc 단위 시험 전체, 타입 검사 | 2,577개 통과, 오류 없음 |
| platform 단위 시험 전체 | 1,044개 통과, 3개 실패(모두 5초 시간 초과). 그 두 파일만 다시 돌리면 17개 통과 |
| core-svc 문의 시험 두 파일, 타입 검사 | 21개 통과, 오류 없음 |
| console-host 닿는 시험 다섯 파일, 타입 검사 | 33개 통과, 오류 없음 |
| analytics-ingest `ingest.test.ts` | 12개 통과 |
| 장부 도구 시험, 배포 설정 시험 | 44개 통과 |
| ESLint(고친 폴더만) | 통과 |
| 문서 점검 | 첫 실행에서 오류 1건(이 파일의 표 모양). 고친 뒤 표 검사만 다시 돌려 통과. 나머지는 경고 20건으로 이 파일과 무관함 |

console-host·core-svc 전체 시험과 뿌리 `pnpm lint` 전체는 돌리지 않았다. trust-svc는 고치지 않아 돌리지 않았다.
