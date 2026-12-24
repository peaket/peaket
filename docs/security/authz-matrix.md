# 권한 표: 데이터·칸 단위 접근 규칙과 검사 위치

- **독자와 용도**: 게이트웨이(클라이언트 종류별로 앞에 둔 입구 서버로, 인증·공통 정책·안쪽 서비스로 넘기기를 맡는다) 정책, 서비스 공통 인가 가드(서버 공용 패키지 `packages/platform`), 각 서비스의 데이터 조회 계층을 만드는 엔지니어와 보안 검토자가 읽는다. 어떤 역할이 어떤 데이터에, 어떤 칸까지, 어떤 상태와 시간에 닿는지와, 그 검사를 어느 층에서 하는지 확인할 때 참조한다.
- **원문 출처**: 원문에 없다. 전체가 [보완]이다.
- **기준 기획 버전**: v1.0.
- **정본 관계**: 역할 × 기능 권한(누가 어떤 기능을 조회·생성·수정·삭제·최종 승인하는가)의 정본은 docs/planning/03 §3 '권한 매트릭스'다. 이 문서는 그 표를 옮겨 적지 않는다. 이 문서는 그 표의 칸에 붙는 조건(어느 데이터, 어느 칸, 어떤 상태와 시간), 검사 위치, 기본 거부, 재인증·2인 승인과의 묶음, 테넌트를 넘는 접근 시험, openapi 허용 역할 칸 `x-peaket-roles`에 쓰는 값 목록(§5.5)의 정본이다(ASVS v5.0.0-8.1.1·8.1.2). 운영 명령의 역할과 승인 요건은 POL-021 B(docs/planning/03 §1.1), 승인 업무는 POL-038과 docs/features/transfer-refund.md §3.2·§7, 결제자·보유자 조건은 transfer-refund §3.1, 관리 계정 로그인과 잠금은 docs/security/auth-controls.md가 정본이다. 기능마다 어느 응답 칸을 빼는지는 각 기능의 ASVS 추적 표 8.x 행이 정본이고, 이 문서 §4가 묶어 가리킨다. 이 문서에서 새로 정한 판단에는 '(추천 적용 2026-10-30)'을 붙였다. 2026-10-31에 사후 포렌식의 부정 거래 조사(조사관 지정, 조치 승인자, 조사 화면의 칸, 소명·우선 구매·양도 잠금)를 더했고(BUILD_ORDER FRN-040), 그 판단에는 '(추천 적용 2026-10-31, ADR-0171)'을 붙였다.
- **관련 ID**: FR-021, FR-026, FR-027, FR-028, FR-046, FR-057, FR-058, FR-064 · POL-019, POL-020, POL-021, POL-023, POL-031, POL-038, POL-039, POL-045 · SCR-045, SCR-046, SCR-064, SCR-066 · ADR-0008, ADR-0011, ADR-0046, ADR-0050, ADR-0051, ADR-0062, ADR-0082, ADR-0083, ADR-0095, ADR-0102, ADR-0123, ADR-0149 · ASVS v5.0.0-8.1.1·8.1.2·8.2.1·8.2.2·8.2.3·8.3.1·8.4.1 · 시험 AZ-T1~AZ-T16, I-T19, I-T25, I-T44, I-T59~I-T61, J-T10, A-T13. 부정 거래 조사(2026-10-31): FR-071~074, POL-046, POL-038 ⑪, SCR-042·046·069~071, ADR-0171, 시험 C-T63·C-T66·R-T32·R-T33·Q-T62·I-T66.
- **원문으로 확인한 외부 문서(2026-10-30)**: OWASP ASVS 5.0.0 V8(저장소 `v5.0.0` 태그의 `0x17-V8-Authorization.md`), Envoy Gateway의 JWT 클레임 인가 안내(https://gateway.envoyproxy.io/docs/tasks/security/jwt-claim-authorization/ )와 API 문서(https://gateway.envoyproxy.io/docs/api/extension_types/ ), PostgreSQL 18 문서의 행 보안 정책(https://www.postgresql.org/docs/18/ddl-rowsecurity.html )과 설정 함수(https://www.postgresql.org/docs/18/functions-admin.html ).

## 1. 이 문서가 맡는 것

ASVS(웹 보안 기준을 만드는 비영리 단체 OWASP가 만든 웹 앱 보안 검증 항목 목록) 8.1.1은 호출자의 권한과 자원 속성에 따라 기능 수준과 데이터 수준의 접근을 제한하는 규칙을 문서에 정하라고 한다. 8.1.2는 같은 기준으로 칸(필드) 수준의 읽기·쓰기를 제한하는 규칙을 정하라고 한다(ASVS 5.0.0 원문, 2026-10-30 확인). 기능 수준 규칙은 docs/planning/03 §3에 이미 있다. 이 문서는 나머지를 맡는다.

| 묻는 것 | 정본 |
| --- | --- |
| 이 역할이 이 기능을 할 수 있는가 | docs/planning/03 §3(운영 명령은 §1.1) |
| 어느 데이터에 할 수 있는가(본인, 소속 테넌트, 배정 회차, 지정) | 이 문서 §3.2~§3.4·§3.7 |
| 어떤 상태·시간에 할 수 있는가 | 이 문서 §3.5·§3.6이 묶고, 조건 자체는 각 기능 정본(transfer-refund §3.1 등) |
| 어느 칸을 보고 쓸 수 있는가 | 이 문서 §4가 묶고, 기능별 세부는 각 ASVS 추적 표 8.1.2·8.2.3 행 |
| 어디서 검사하는가 | 이 문서 §5 |
| API 작업마다 어느 역할이 부르는가 | docs/api/openapi.yaml 작업의 `x-peaket-roles`. 쓸 수 있는 값과 규칙은 이 문서 §5.5 |
| 재인증과 2인 승인이 붙는가 | 이 문서 §6(요소와 인원의 정본은 identity §6·POL-021·POL-038) |
| 테넌트를 넘지 못하는지 어떻게 시험하는가 | 이 문서 §7 |

## 2. 기본 원칙

1. **기본 거부**: 허용 규칙이 없는 경로·기능·데이터·칸은 막는다. 게이트웨이는 허용 규칙이 없는 경로를 넘기지 않고(§5.1), 서비스는 허용 역할을 적지 않은 처리기를 띄우지 않으며(§5.2), DB는 테넌트 값이 없는 파트너 요청에 행을 보이지 않는다(§5.3). 계약에서는 docs/api/openapi.yaml의 모든 작업이 허용 역할 칸 `x-peaket-roles`를 가지고, doc-check가 칸이 빠진 작업과 §5.5 표에 없는 값을 오류로 막는다(소유자 결정 2026-10-30, open-items 71번). 응답은 허용 목록에 있는 칸만 내보내고, 요청은 허용 목록에 있는 칸만 받는다(§4).
2. **신원 값은 세션에서만 읽는다**: 계정·세션·회차·사람 식별값(pid)은 게이트웨이가 검증한 토큰(권한이나 상태를 증명하려고 주고받는 서명된 문자열)에서 만든 내부 헤더에서만 읽는다. 역할과 테넌트는 토큰에 싣지 않고, 서비스가 요청마다 identity에 물어 그 세션의 지금 값을 받는다(소유자 결정 2026-10-31, ADR-0172, §5.2). 경로·쿼리·본문에 같은 값이 와도 판정에 쓰지 않는다. 경로의 자원 ID는 그 신원 값의 범위 안에서 찾는 열쇠로만 쓴다.
3. **두 번 검사한다**: 게이트웨이는 토큰 대상과 범위(`scope`)만 거칠게 보고, 서비스가 요청마다 역할을 판정한 뒤 자원 속성(소유, 테넌트, 상태, 시간)을 자세히 본다(ADR-0172). 게이트웨이는 DB를 보지 않으므로(ADR-0008 결정 4) 자원 검사는 서비스의 몫이다. 화면에서 버튼을 숨기거나 끄는 것은 안내일 뿐 통제로 세지 않는다(ASVS 8.3.1).
4. **없는 것처럼 답한다**: 권한이 없는 비공개 자원은 없는 자원과 같게 404로 답한다. 공개 자원(예: 관람 후기)을 남이 고치려 하거나 기능 권한이 없으면 403으로 답한다. 지금 정본의 예와 같다(catalog-review.md 8.2.2의 후기 403·본인확인 결과 404, support.md 8.2.2의 문의 404, settlement J-T10의 정산서 404). 스캐너의 다른 회차는 회차 ID가 공개 값이라 403이다(offline-gate.md 8.2.2).
5. **원래 요청자의 권한으로 판정한다**: 서비스가 서비스 계정으로 다른 저장소를 읽을 때도 요청한 사람의 역할·테넌트·회차 범위로 좁힌다(ASVS 8.3.3, analytics.md·forensic-replay.md 8.3.3 행).
6. **권한이 바뀌면 바로 반영한다**: 역할은 요청마다 판정하므로 바뀐 다음 요청부터 새 값이 걸리고(캐시 5초 [가정], §5.2), 역할이나 테넌트가 바뀌면 그 계정의 세션도 끝낸다(§5.4). 위험 작업의 재인증 토큰은 발급할 때 DB의 지금 역할을 다시 본다(§6). 현장 스태프는 요청마다 배정 상태를 본다(ADR-0051 결정 4).
7. **거절도 남긴다**: 인가로 거절한 403과, 테넌트·소유 조건으로 찾지 못한 404는 보안 이벤트로 남긴다(사유 코드, 계정, 경로 틀. 개인정보 원문은 넣지 않는다). 한 계정의 거절이 10분에 20건 [가정]을 넘으면 SEV3(장애 심각도 등급으로, 숫자가 작을수록 심각하다)로 알린다(추천 적용 2026-10-30). 남의 ID를 넣어 보는 공격을 일찍 보려는 것이다.

## 3. 데이터 단위 규칙

자원의 속성으로 거르는 규칙이다. 각 행의 '판정 식'은 서비스가 조회 조건으로 쓰는 식이고, 검사 위치의 자세한 내용은 §5에 있다.

### 3.1 호출자의 신원 값

| 호출자 | 역할 값 | 판정에 쓰는 신원 값 | 토큰 대상(`aud`)·게이트웨이 |
| --- | --- | --- | --- |
| 팬 | 역할 없음. 본인확인을 마친 계정에만 구매 권한 `ticket:buy` | 계정 ID(`sub`), 세션 ID(`sid`), 사람 식별값 `pid`(전환 기간에는 옛 pid도, identity §5) | `fan`, gw-fan·gw-queue |
| 파트너 관리 계정 | `partner_admin`, `partner_member` | 계정 ID, 세션 ID. 역할과 테넌트(= `promoter_id`)는 토큰이 아니라 요청마다 identity `GetAdminAuthz`로 받는다(ADR-0172) | `partner`, gw-partner |
| 관제 관리 계정 | `viewer`, `operator`, `commander`, `cs_agent`, `cs_lead` | 계정 ID, 세션 ID. 역할은 요청마다 identity `GetAdminAuthz`로 받는다(ADR-0172) | `ops`, gw-ops |
| 현장 스태프 | `gate_staff`, `gate_lead`(대리 승인은 `gate_staff`로 낮춘다) | 스태프 계정 ID, 회차, 기기 키 지문 `cnf.jkt`(identity §6.1). 역할은 토큰이 아니라 요청마다 부르는 `ScannerSessionCheckService.CheckScannerSession`의 `role`로 본다(ADR-0172) | `scanner`, gw-scanner |
| 시스템 | 서비스 계정 | 서비스 메시(서비스끼리 주고받는 통신을 앱 대신 처리하는 층)의 신원(서비스 이름, ADR-0082) | 내부 gRPC(서비스끼리 함수를 부르듯 빠르게 호출하는 통신 방식) |

- **역할과 테넌트는 토큰에 싣지 않는다(소유자 결정 2026-10-31, ADR-0172)**: 2026-10-30에는 관리 토큰에 `role`과 파트너 `tid`를 실어 게이트웨이가 경로마다 역할을 보게 했다(ADR-0157 결정 8). 이제 관리·현장 스태프 토큰에서 역할과 테넌트를 빼고, 서비스의 `RolesGuard`가 요청마다 identity-svc `AdminAuthzService.GetAdminAuthz`(입력 관리 계정 ID·세션 ID, 출력 역할·테넌트·계정 상태)로 받는다. 파드마다 (계정, 세션)으로 5초 [가정] 캐시하고, 세션 종료 사건을 받으면 그 세션의 캐시를 지운다. 재인증 토큰을 받는 위험 작업은 캐시를 쓰지 않는다(§6). identity가 답하지 않고 캐시에도 없으면 관리 요청은 503 `authz-unavailable`이다(닫히는 쪽). 현장 스태프의 역할은 이미 요청마다 부르는 `ScannerSessionCheckService.CheckScannerSession`의 출력으로 본다. 관리 계정의 역할은 하나다(docs/data.md `admin_account.role`).
- **지정은 토큰에 싣지 않는다(추천 적용 2026-10-30)**: 가명정보 취급자와 접속기록 점검자는 commander에게 붙는 지정이다(docs/planning/03 §3 관리 계정 행). 부정 거래 조사관(`FRAUD_INVESTIGATOR`)은 commander와 `cs_lead`에게 붙는 지정이다(§3.7, 2026-10-31, ADR-0171 결정 7). 토큰에 싣지 않고, ops-svc가 요청마다 identity의 지정 기록을 본다(캐시 5초 [가정]). 그래서 지정을 거두면 다음 요청부터 막힌다. **닫히는 쪽으로 판정한다(추천 적용 2026-10-31, ADR-0171)**: '지정이 있어야 통과'하는 검사(조사 경로, 연구 내보내기)는 identity-svc가 답하지 않으면 지정이 없는 것으로 보고 403이다. '지정이 없어야 통과'하는 검사(`FRAUD_ACTION` 승인 자격, 그 승인 업무 상세)는 답이 없으면 자격이 없는 것으로 보고 승인 403·상세 404다. 승인을 실행하는 때는 캐시를 쓰지 않고 바로 묻는다. 거둔 지 5초 안의 옛 지정이 승인 자격을 열지 못하게 하려는 것이다.
- 게이트웨이는 바깥 요청에 붙은 같은 이름의 내부 헤더를 먼저 지우고 검증 결과로 다시 쓴다(identity §3 '게이트웨이 무상태 고속 검증', ASVS 4.1.3). 내부 헤더는 `X-User-Id`, `X-Session-Id`, `X-User-Aud`, `X-User-Scope`, `X-User-Pid`, `X-User-Pid-Prev`다(`X-User-Aud`·`X-User-Scope`는 2026-11-05에 적었다: 서비스 가드가 이미 읽던 값이다, BUILD_ORDER BOT-123). 2026-10-30에 더했던 `X-User-Role`·`X-Tenant-Id`는 2026-10-31 ADR-0172로 없앴고, 게이트웨이는 바깥에서 그 이름으로 들어온 헤더도 계속 지운다.

### 3.2 본인 데이터

| 자원 | 판정 식(누구의 것인가) | 정본 |
| --- | --- | --- |
| 주문·결제 상태·굿즈 주문 | 주문 계정이 세션 계정의 계정 묶음에 든다. 계정 묶음은 대표 계정과 흡수 계정 ID들이다(`merged_account`, identity §2.1) | payment.md 8.2.2, identity §2.1 |
| 티켓 | 보기·입장용 등록은 보유자(`ticket.account_id`), 예매 취소는 결제자 = 보유자, 돌려주기는 보유자 ≠ 결제자 | transfer-refund §3.1 |
| 양도 요청 | 철회는 보낸 사람, 수락·거절은 지정된 받는 사람 | transfer-refund §3.1 |
| 환급·배상 계좌 입력 | 결제자. 재인증은 '확인됨'을 낼 수 있는 제공자로 먼저 한다 | identity §7.1, POL-019 |
| 문의·게시물 신고 | 작성 계정. 남의 문의와 없는 문의는 같은 404 | support.md 8.2.2 |
| 관람 후기 | 읽기는 누구나(숨긴 후기는 작성자만), 고치기·지우기는 작성 계정(남은 403), 사진은 같은 계정이 올린 것만 붙인다 | catalog-review.md 8.1.2·8.2.2 |
| 로그인 세션·기기 | 그 계정. 다른 기기 세션 끝내기는 제공자 재인증 뒤 | identity §4 |
| 본인확인 결과 | 시작한 계정(남은 404) | catalog-review.md 8.2.2 |
| 대기 참여·참가 취소 | 호출자의 pid. 경로에 참여 ID가 없다 | asvs/auth.md 8.2.2, ADR-0060 |
| 예매 제한 상태와 소명 기한 | 세션 계정. 경로에 계정·제한 ID가 없고(`GET /v1/booking-restrictions/me`), 사유는 코드만 준다. 확인한 CS 책임자·증빙은 싣지 않는다(추천 적용 2026-10-30) | docs/features/queue-admission.md §6 '화면용 사본' |
| 소명 제출 | 세션 계정. 소명은 core-svc support 모듈이 받아 두고, 대상(예매 제한, 양도 회수 승인 업무, 부정 예매 사건 `FRAUD_CASE`)이 그 계정의 것인지와 기한은 원본을 가진 ops-svc가 건을 만들 때 본다. 맞지 않으면 그 소명을 닫고 팬에게 알린다(추천 적용 2026-10-30). `FRAUD_CASE`는 대상 ID가 사건 ID이고, 그 계정이 그 사건에서 소명 요청을 받은 계정이며 소명 기한 안일 때만 소명으로, 조치를 받은 계정이며 그 계정의 이의 창(결과를 알린 날부터 30일 [가정]) 안일 때만 이의로 잇는다. 사건 ID를 알아도 사건의 다른 계정 몫은 낼 수 없다. 그 건은 조사관 지정이 있는 사람에게만 보인다(§4.1) (추천 적용 2026-10-31, ADR-0171). 받은 사람(사건 계정이 결제한 표를 양도받아 가진 사람으로, 소명 요청 사본 `party` `HOLDER`를 받은 계정)도 같은 대상 ID로 소명을 낸다. ops-svc는 그 계정이 그 사건 표의 지금 보유자이고 그 사본의 기한 안일 때만 보유자 진술로 사건에 잇고, 아니면 '대상 아님'으로 닫는다(추천 적용 2026-10-31, ADR-0173 결정 4) | docs/features/transfer-refund.md §7.1 '소명이 들어오는 길'·'부정 예매 사건의 소명', docs/features/forensic-replay.md §6.7.5 |
| 부정 예매 소명 요청과 우선 구매 권리 읽기 | 세션 계정. 경로·쿼리에 계정·사건 ID가 없다(`GET /v1/fraud-appeal-requests`). 사유 범주·기한·잠긴 티켓·잠금 기한·소명 상태·우선 구매 권리만 주고, 사건의 다른 계정·점수·근거 신호는 싣지 않는다 (추천 적용 2026-10-31, ADR-0171). 받은 사람의 사본(`party` `HOLDER`)은 그 사람이 가진 사건 표(`heldTicketIds`)와 기한만 주고 사유 범주도 싣지 않는다. 결제자의 사유라서다(추천 적용 2026-10-31, ADR-0173 결정 4) | docs/features/forensic-replay.md §6.7.5, openapi `FraudAppealViewPage` |
| 우선 구매 입장(입장 확정 본문의 `priorityGrantId`) | 권리 ID는 그 계정에 묶인 1회용 열쇠 구실을 한다. 대기 번호 없이, 판매 종료·매진 뒤에도 입장 토큰(클레임 `prio`)을 받기 때문이다. 그래서 queue-svc는 세션 계정의 사본(`q:prio:{account}:E`)에서만 권리를 찾는다. 남의 권리 ID, 만료·거둔 권리는 모두 같은 404 `priority-grant-not-found`다. 받은 토큰으로는 그 권리가 잡아 둔 좌석만 홀드한다(홀드 Lua가 같은 계정·같은 권리의 우선 구매 보류만 바꾼다). 결제를 마친 권리(USED)는 사본이 남아 있어도 purchase-svc가 홀드·주문을 409로 막아 한 번만 쓰인다. 권리 ID는 요청 본문으로만 보내고 주소·로그에 싣지 않는다 (추천 적용 2026-10-31, ADR-0171) | docs/features/queue-admission.md §6 '우선 구매 입장', docs/features/seat-hold.md §5, 시험 Q-T62·S-T37 |
| 좌석 홀드 해제·연장 | 홀드를 만든 그 구매 세션의 holdId 목록에 있고, 좌석 홀드 Hash의 holdId·소유 계정이 요청과 같다. 남의 holdId와 없는 holdId는 같은 404 | docs/features/seat-hold.md §3, asvs/seat-hold.md 8.2.2(추천 적용 2026-10-30, 시험 S-T29) |

- 소유 계정은 요청 본문의 계정 값이 아니라 세션으로 정한다(support.md·catalog-review.md 8.2.2와 같다).
- 흡수된 계정의 세션은 병합 때 모두 끝나므로(identity §2.1) 흡수 계정으로는 조회하지 못한다. 대표 계정은 계정 묶음으로 흡수 계정의 주문을 함께 본다.
- operator·commander와 CS 담당자는 팬 데이터를 본인 조건 없이 볼 수 있는 기능(팬 조회, CS 처리함)이 docs/planning/03 §3에 따로 있다(viewer는 둘 다 없다. CS 처리함은 소유자 결정 2026-10-30, open-items 82번 ①). 그때는 §4의 칸 규칙과 열람 사유 기록이 걸린다.
- **알림 다시 보내기(추천 적용 2026-11-26, ADR-0389)**: SCR-045 알림 미도달 건의 [다시 보내기]는 `cs_lead`만 한다. `cs_agent`·operator·commander는 403이고, 사유 필수·감사 기록·배송당 3회·주문 하루 3회 상한을 서버가 본다. 경로는 `POST /v1/ops/notification-deliveries/{deliveryId}/resends`다.
- **알림 템플릿 관리(추천 적용 2026-11-26, ADR-0391)**: SCR-073의 목록·상세는 관제 역할 모두(`viewer`·`operator`·`commander`·`cs_agent`·`cs_lead`) 읽는다. 등록·제공자 제출·상태 새로 고침은 `operator`·`commander`, 내부 검토는 `cs_lead`, 활성·폐기는 `commander`만 한다. 등록자와 검토자, 제출자와 활성자는 같을 수 없고(403 `notification-template-activation-forbidden`), 해시·검토 항목·상태는 서버가 다시 본다. 경로는 `/v1/ops/notification-templates*`다. 실제 문안 수정은 이 API가 아니라 코드 변경·배포다.

### 3.3 파트너 테넌트

테넌트 격리(여러 고객의 데이터와 자원이 서로 보이거나 섞이지 않게 나누는 일)의 판정 식은 하나다: `자원.promoter_id = 요청 테넌트`(요청마다 identity에서 받은 그 세션의 테넌트, §3.1).

- **테넌트 값의 출처**: 서비스가 요청마다 identity `GetAdminAuthz`로 받은 그 세션의 테넌트만 쓴다(§3.1, ADR-0172). 경로·쿼리·본문의 `promoterId`는 무시하거나 400으로 거절한다(catalog-review.md 8.2.3의 '템플릿에서 만들기의 `promoter_id`'와 같다).
- **하위 자원**: 회차·공연 이미지·좌석맵 배치본·현장 스태프 배정·예매자 명단·판매 요약처럼 부모를 거치는 자원은 부모의 `promoter_id`로 판정한다. 회차 행에는 검사용 사본이 있다(docs/data.md `event.promoter_id` '테넌트 검사용 사본').
- **테넌트 표**: docs/data.md에서 `promoter_id`를 가진 표는 `production`, `event`, `venue`(배치본), `promoter_contract`, `seller_profile_change`, `event_cancellation_request`, `product`, `merch_order`, `webhook_endpoint`, `partner_notification`(파트너 알림 원장. 파트너 경로는 읽지 않고 발송기 역할만 쓴다, 2026-12-14 ADR-0468), `partner_inbox`·`partner_inbox_read`(파트너 콘솔 알림함과 읽음, 2026-12-22 ADR-0509), `scanner_device`, `settlement_statement`, `partner_receivable`, `admin_account`(identity DB. 파트너 계정에만 값이 있고 팀 계정 목록 `GET /v1/partner/team-accounts`가 읽는다, 2026-10-30 맞춤)이다. 판매자 표 `promoter`는 `id` 자체가 테넌트 값이라, 파트너에게는 `id = 요청 테넌트`인 자기 행만 열린다(2026-11-22 감독 결정, ADR-0327 결정 13). 분석 저장소에서는 골드의 회차 행이 `promoter_id`를 가진다(analytics.md 8.4.1).
- **파트너 관리자만 하는 일**: docs/planning/03 §3에서 '관리자'가 붙은 칸은 `role = partner_admin`일 때만 통과한다. 파트너사마다 활성 관리자가 1명 이상 남아야 한다(identity §6, I-T44). 소속 계정 목록(팀 계정, `GET /v1/partner/team-accounts`)도 관리자만 보고, 파트너 계정의 초대·역할 변경·삭제는 operator·commander가 한다(§6.1, 2026-10-30).
- **모든 파트너가 읽는 공용 자료**: 좌석맵 템플릿은 공용 읽기 전용 자료라 테넌트 조건이 없다. 쓰는 경로는 없다(catalog-review.md 8.4.1, ADR-0066).
- **관제 역할**: 관제 역할은 테넌트를 가리지 않고 본다(전체 운영). 대신 §4의 칸 규칙이 걸리고, 바꾸는 작업은 §6의 재인증·승인과 감사 기록이 걸린다.

### 3.4 현장 스태프 배정 회차

| 조건 | 판정 식 | 정본 |
| --- | --- | --- |
| 회차 | 토큰의 회차 = 자원의 회차(목록·변경분·배치·이상 표시). 다른 회차는 403 | offline-gate.md 8.2.2 |
| 기기와 파트너 | 기기의 배정 파트너 = 스태프 배정 파트너. 다른 파트너의 기기로는 로그인하지 못한다 | offline-gate.md 8.4.1, I-T22 |
| 시간 창 | 입장 시작 3시간 전부터 공연 종료 2시간 뒤까지 | POL-031, I-T23 |
| 배정 상태 | 서버가 요청마다 `scanner_session`·`scanner_device` 상태를 본다(캐시 5초 [가정]). 해제·만료 뒤의 요청은 거절한다 | ADR-0051 결정 4, I-T24 |
| 책임자 작업 | 기기 배치·예외 통과·이상 표시 처리·부스 재발급 허용·확인 스캔은 `gate_lead` 토큰만 | POL-031, I-T25 |
| 초대 만들기·명단·해제·재발송 | 배정의 회차 판매자(core-svc 판매 설정의 `promoterId`) = 요청 세션의 테넌트. 없는 회차·판매 승인 전·다른 파트너 회차는 같은 404다. `partner_admin`·`partner_member`가 할 수 있고, 테넌트는 경로·본문이 아니라 `GetAdminAuthz`가 준 세션 값만 쓴다 | FR-046, ADR-0353, AZ-T2·AZ-T3 |

- 2026-11-22 BAT-450B: 초대 만들기·명단·해제·재발송은 identity-svc가 core-svc 읽기 전용 내부 HTTP `GET /internal/v1/events/{eventId}/sale-config`로 회차 판매자를 확인한다(ADR-0353). 해제는 배정을 REVOKED로 끝내고 스캐너 세션을 종료하므로 다음 스캐너 요청부터 401/`OUT_OF_SESSION`이다(I-T24와 같은 결과).

### 3.5 자원 상태

| 자원 | 상태 조건 | 정본 |
| --- | --- | --- |
| 공연·회차 | 판매 승인 전과 판매 중지 중에는 소속 파트너와 관제 역할만 본다. 팬과 다른 파트너에게 승인 이력이 없는 공연은 없는 것과 같다(404, 검색·자동완성에도 나오지 않는다). 한 번 공개된 뒤 판매 중지된 공연은 이미 알려진 공연이라, 공연 상세가 판매 중지 안내만 보이게 회차 공개 요약이 410 `event-suspended`로 답한다(사유는 싣지 않는다, 검색·자동완성·홈에서는 빠진다, §2.14·ADR-0123 결정 1과 맞춤, 추천 적용 2026-11-05, ADR-0200 결정 3) | docs/planning/03 §3 공연 판매 승인 행, §2.14, POL-045 |
| 판매 승인한 공연 | 재승인 대상 항목의 변경 저장은 `partner_admin`만 | docs/planning/03 §3 첫 행 |
| 판매 승인 요청·현황(SCR-021 5단계, 2026-11-20 BAT-616) | 요청·변경 취소 `POST`/`DELETE /v1/partner/productions/{productionId}/sale-review`는 `partner_admin`만이고 `partner_member`는 403이다. 현황 `GET …/sale-review`는 관리자·실무자가 읽는다. 다른 테넌트 공연·없는 공연은 404로 같고, 판매 중지(SUSPENDED) 중 요청은 409다. 계좌번호 전체는 저장·응답하지 않는다 | openapi `createPartnerProductionSaleReview`·`deletePartnerProductionSaleReview`·`getPartnerProductionSaleReview`, ADR-0327, AZ-T3 |
| 관람 후기 | 숨긴 후기는 작성자에게만, 지운 후기는 아무에게도 보이지 않는다 | catalog-review.md 8.1.2, docs/planning/03 §2.7 |
| 승인 업무 | 요청자는 승인 전(요청·승인 대기·상위 알림)에만 거둔다. 승인은 승인 대기·상위 알림 상태에서만, 실행은 승인 뒤 재인증을 거쳐서만 한다. 만료 판정은 승인 직전에 한 번 더 한다. `FRAUD_ACTION`은 그 승인자가 상세(사건 요약이 실린 GET)를 연 기록(ops DB `approval_summary_view`: 승인 업무 ID, 관리 계정 ID, `first_viewed_at`. 응답의 `summaryViewedAt`은 부른 사람 자신의 값, 추천 적용 2026-10-31, ADR-0173)이 있을 때만 승인을 받고, 없으면 409 `fraud-summary-not-viewed`다(추천 적용 2026-10-31, ADR-0173 결정 2) | transfer-refund §7.2, POL-038 |
| 팬 계정 | `WITHDRAWAL_PENDING`이면 새 예매·주문·양도 요청은 409이고 로그인·환불 계좌 입력·알림만 된다 | identity §8 |
| 관리 계정 | 시간 잠금·보호 잠금이면 로그인하지 못하고, 보호 잠금이면 재인증 토큰도 받지 못한다. 초대됨·초대 만료·삭제(REMOVED) 계정은 로그인하지 못한다. 관리 경로는 계정 상태에 맞는 작업만 받고 나머지는 409다(§6.1, 2026-10-30) | auth-controls.md §3.2, docs/planning/03 §2.7 |
| 현장 스태프 배정 | 배정됨(`ASSIGNED`)이고 유효 시간 안일 때만 스캐너 로그인과 판정 | docs/planning/03 §2.7 |
| 티켓(부정 예매 양도 잠금) | `ticket.fraud_lock_case_id`가 있으면 양도 요청(`POST /v1/tickets/{ticketId}/transfers`)만 409 `transfer-locked`(별칭 `TRANSFER_LOCKED`)다. 결제자의 예매 취소, 승인된 양도 회수, 입장, 돌려주기(`POST /v1/tickets/{ticketId}/returns`, 받은 사람이 결제자에게 되돌리기)는 막지 않는다. 돌려받은 표는 그 계정이 결제한 표라 잠긴 채 남는다. 잠금은 일곱 때 가운데 먼저 오는 때에 풀린다: 소명 인정, 사건 정상 종료, 조치 실행 끝, 조사관이 계정을 뺌, 입장 시작, 그 계정 대상 조치 요청의 반려·만료(승인자가 범위에서 뺀 계정·표는 그 요청에서 반려된 것으로 본다. 다른 열린 조치 요청이 없을 때), 소명 요청 + 14일 [가정](`fraud_transfer_lock.expires_at`, 연장 없음. 같은 계정에 소명을 다시 요청해도 늘지 않는다). ticket-svc가 최대 기한과 입장 시작 가운데 이른 때에 스스로 푼다(추천 적용 2026-10-31, ADR-0173 결정 3). 잠금은 ops-svc 신원만 거는 `SetTransferLock`으로만 바뀐다. 잠금 걸기와 양도 상태 바꾸기는 같은 티켓 행을 잠그고 하므로 먼저 커밋된 쪽이 이긴다(진행 중 양도 요청은 잠그는 트랜잭션에서 철회한다). 판(`fraud_lock_version`)은 같은 사건 안에서 더 클 때만 반영해, 늦게 온 풀기가 새 잠금을 지우지 못한다. 잠금 뒤에 산 표도 발권 때 잠긴다. 입장 시작에는 ticket-svc가 스스로 풀지만, 그때는 수락·돌려주기가 이미 닫혀 있어 양도 창이 다시 열리지 않는다. 14일 기한으로 풀리면 양도 창은 다시 열린다(조사는 이어지고 이용 제한·신고는 남는다, ADR-0173 결과) (추천 적용 2026-10-31, ADR-0171) | docs/features/transfer-refund.md §4, docs/planning/03 §2.5, POL-046 ③ |
| 부정 예매 사건 | 사건 상태가 받는 작업만 한다(docs/features/forensic-replay.md §6.7.4 전이 표). 맞지 않으면 409 `fraud-case-state`, 같은 묶음의 두 번째 사건은 409 `fraud-case-exists`, 취소 마감 시각 뒤의 표 취소는 409 `cancel-deadline-passed`, 조치하지 않은 사건의 증거 묶음은 409 `case-not-actioned`, 조사용 기록 보존이 지난 그래프·리플레이 파일은 410 `investigation-source-expired`다(보존 기준은 그 회차 공연일 + 30일 [가정], 2026-10-31 ADR-0173 결정 7). 상태는 PATCH로 바꾸지 못하고 서버가 전이로만 바꾼다 (추천 적용 2026-10-31, ADR-0171). `FRAUD_ACTION` 승인의 상태 조건(사건 요약 열람)은 위 '승인 업무' 행이다 | docs/features/forensic-replay.md §6.7.4·§6.7.8, openapi 태그 `investigations` |
| 정산서 | 이의는 통지 뒤 2영업일 안, 정산 계좌를 바꾼 뒤 3영업일은 지급 보류 | POL-039 ②·④ |
| 구매 경로 | 구매 권한 `ticket:buy`와 한 구매 세션에 묶인 입장 토큰이 모두 있어야 한다. 구매 세션은 회차 하나에 묶인다: 주소의 회차 ID가 입장 토큰의 `event`와 같아야 하고(gw-fan), 구매 세션 상태에 적힌 회차와도 같아야 한다(purchase-svc가 요청마다). 다르면 403이고, 좌석 델타 WebSocket은 닫힘 코드 4403이다. 회차 ID는 공개 값이라 404로 숨기지 않는다(추천 적용 2026-10-30, 시험 S-T28). 주소에 회차가 없는 주문·결제 경로는 자기 것만 규칙이다: 주문 본문의 `holdId`가 그 구매 세션의 홀드가 아니거나 주소의 주문이 그 구매 세션의 주문이 아니면 404다(추천 적용 2026-10-30, 시험 S-T29) | identity §3, ADR-0050 결정 8, docs/features/seat-hold.md §2, asvs/seat-hold.md 8.2.2. 좌석 델타 WebSocket(realtime-gw)은 입장 토큰만 확인하고 `ticket:buy`는 보지 않는다. 그 권한 확인은 게이트웨이 몫이다(ADR-0296 결정 2, 추천 적용 2026-11-18, BAT-052 리뷰 SEC-09): gw-fan이 핸드셰이크에서 팬 토큰의 `ticket:buy`와 입장 토큰(회차 대조는 빼고)을 확인하고, 주소의 회차와 토큰 `event`의 대조는 realtime-gw가 맺은 뒤 4403으로 한다(추천 적용 2026-12-04, F-09-9 계획, ADR-0429, 시험 S-T44) |

### 3.6 시간 창

- 시간 조건(예매 취소는 공연 시작 전, 양도 요청은 양도 마감 전, 수락·돌려주기·회수는 입장 시작 전, 후기는 공연 종료 예정 시각 뒤, 결제사 지정은 온세일 윈도우 밖, 판매 종료는 공연 시작 24시간 전)의 정본은 각 기능 문서와 docs/planning/03 §3이다.
- 판정은 서버 시각으로만 한다. 요청에 실린 시각은 쓰지 않는다.
- 상태와 시간은 그 자원의 행 잠금(`SELECT … FOR UPDATE`) 안에서 다시 확인한다. 양도·취소·회수·스캔 수신이 한 티켓에서 겹쳐도 하나만 성공한다(transfer-refund §3.1).

### 3.7 지정된 사람만

| 지정 | 닿는 것 | 판정 | 정본 |
| --- | --- | --- | --- |
| 가명정보 취급자(개인정보 보호책임자가 지정한 commander) | 분석 실버 조회, 포렌식 리플레이 연구 갈래 내보내기(`/v1/ops/research-exports`. 가명처리 적정성 검토 결과서가 승인되기 전에는 경로가 403 `pseudonymization-review-pending`, 추천 적용 2026-10-31, ADR-0173 결정 8) | ops-svc가 요청마다 지정 기록을 본다(§3.1). 지정 없는 operator·commander는 403(연구 내보내기는 `pseudonym-handler-required`). 지정이 있어도 결과서 승인 전이면 연구 내보내기는 403 `pseudonymization-review-pending`이다. 부정 거래 조사 경로는 403이고 `FRAUD_ACTION`을 승인하지 못한다(아래 두 행) | analytics §11, A-T13, forensic-replay.md 8.1.1 |
| 부정 거래 조사관(`FRAUD_INVESTIGATOR`, 개인정보 보호책임자가 정한 사람을 commander가 commander나 `cs_lead`에게 지정) | 조사 경로 전부(openapi 태그 `investigations`): 후보 묶음, 사건 만들기·고치기, 연결 그래프, 조사 원천 리플레이 파일, 소명 요청(양도 잠금), 조치 요청, 외부 게시물 등록, 증거 묶음 만들기·열람·내보내기. CS 처리함의 `FRAUD_CASE` 소명 건 | ops-svc의 `RolesGuard`가 요청마다 판정한 역할(commander·`cs_lead`)로 먼저 거르고(ADR-0172), identity-svc `GetAdminDesignations`로 살아 있는 지정을 본다(캐시 5초 [가정]). 지정이 없거나 identity-svc가 답하지 않으면 403 `investigator-required`이고, 권한 밖 시도로 감사 기록과 관리 계정 접속기록에 남는다. ops-svc는 이 확인을 마친 뒤에만 조사 저장소를 `inv_reader`로 읽는다(원래 요청자의 권한, §2 5). 사건은 지정 조사관 누구나 보고 고친다(담당은 표시이고 범위가 아니다). 대신 모든 변경이 누가·언제·무엇을·왜로 사건 기록에 남고, 조회는 대량 조회 점검(internal-management-plan.md §4.2) 대상이다. 자기가 낸 조치 요청은 승인하지 못하고, 연구 갈래 경로는 403이다 (추천 적용 2026-10-31, ADR-0171) | docs/features/forensic-replay.md §6.2, docs/features/control-tower.md §9.2, C-T63 |
| 부정 예매 조치 승인자(요청자가 아니고, 가명정보 취급자 지정이 없으며 지난 90일 [가정] 안에 그 지정을 거둔 적도 없는 commander. 지정이 아니라 승인하는 때 서버가 보는 조건) | 승인 업무 `FRAUD_ACTION`(표 취소, 이용 제한 걸기·풀기)의 상세와 그 사건 요약 `fraudCaseSummary`(읽기 전용), 승인·반려 | ops-svc가 승인하는 때 DB의 지금 역할이 commander인지, 요청자가 아닌지 보고, `GetAdminDesignations`를 캐시 없이 바로 불러 가명정보 취급자 지정과 지난 90일 안에 거둔 기록(`recently_revoked`)이 없는지 본다. 있거나 identity-svc가 답하지 않으면 403 `fraud-approver-ineligible`, 요청자 본인이면 403이다. `cs_lead`는 다른 승인 업무를 승인할 수 있어도 `FRAUD_ACTION`은 승인하지 못한다. 상세(`GET /v1/ops/approval-requests/{approvalId}`)는 그 업무의 요청자와 승인 자격자만 200이고(사건 요약이 늘 실린다), 그 밖(그 사건의 다른 조사관, 가명정보 취급자인 commander, `cs_lead` 등)은 없는 업무와 같은 404다. 자격을 볼 때 identity-svc가 답하지 않으면 404로 닫는다. 조사관 지정이 따로 없으면 조사 경로는 403이다. 사건 요약 열람도 접속기록에 남는다 (추천 적용 2026-10-31, ADR-0171). **실질 관여**: 승인 자격자가 상세를 처음 연 시각을 `summaryViewedAt`으로 남기고, 열지 않고 승인하면 409 `fraud-summary-not-viewed`다. 승인·반려 본문에는 자기 판단 이유가 필수다(422 `approval-reason-required`). 범위를 줄여 승인할 수 있다(뺀 계정·표는 그 요청에서 반려된 것으로 본다). 한 번 부를 때 승인 업무 하나만 다루고, 여러 사건을 한꺼번에 승인하는 경로·화면 기능은 없다(§6, 추천 적용 2026-10-31, ADR-0173 결정 2) | POL-038 ⑪, docs/features/control-tower.md §9.2, C-T66, R-T33 |
| 접속기록 점검자 | 접속기록 정기 점검(FR-064) | 위와 같다. 자기 기록은 점검하지 못한다. 예외는 시연 데이터(데모 환경의 점검 기록)뿐이고, 본인 종결을 '자기 점검(시연)'으로 남긴다. 운영·스테이징은 403이다(소유자 결정 2026-10-30, open-items 69번, control-tower §9, C-T60) | docs/planning/03 §3 접속기록 정기 점검 행 |

- **조사관 지정의 규칙(추천 적용 2026-10-31, ADR-0171 결정 7)**: 지정은 commander만 하고 자기 자신에게는 하지 못한다(403 `self-target-forbidden`. 거두기는 자기 지정도 된다, 2026-11-05 BOT-151). 대상이 commander·`cs_lead`가 아니면 422 `designation-target-not-eligible`이다. 한 계정에 부정 거래 조사관과 가명정보 취급자를 함께 두지 않는다(어느 쪽이 먼저 있든 409 `designation-conflict`). 조사 갈래(실명 기록)와 연구 갈래(가명 기록)를 한 사람이 머릿속에서 잇지 않게 하려는 것이다. 두 지정 요청이 같은 순간에 오면 각자 '다른 지정 없음'을 보고 둘 다 통과할 수 있으므로, identity-svc는 지정할 때 그 관리 계정 행을 잠그고(`SELECT … FOR UPDATE`) 다시 확인한 뒤 넣는다. 그래서 두 요청 가운데 하나만 성공하고 다른 하나는 409 `designation-conflict`다(docs/features/identity.md §6, identity.proto `SetAdminDesignation`). **냉각 기간**: 같은 잠금 안에서, 줄 지정과 함께 둘 수 없는 다른 종류의 지정을 지난 90일 [가정](분석 실버 보존) 안에 거둔 기록이 있어도 409 `designation-conflict`다. 시스템이 바꿔 갖기를 막고, 개인정보 보호책임자의 확인(internal-management-plan.md §2.2)은 보조다. 대상의 역할이 지정을 받을 수 없는 역할로 바뀌면 그 변경과 같은 트랜잭션에서 지정을 거둔다(`cs_lead` → `cs_agent`면 조사관 지정이 함께 사라진다, docs/features/identity.md §6).
- **1인 기간**: 조치에는 요청한 조사관과 다른 commander가 필요하다. 사람이 하나뿐인 포트폴리오 기간에는 이 견제가 성립하지 않으므로 운영에서 조사 갈래를 켜지 않는다(internal-management-plan.md §10과 같다).

## 4. 칸 단위 규칙

### 4.1 역할마다 보이는 칸과 가리는 칸

'—'는 그 역할에 그 데이터를 보는 기능이 없다는 뜻이다(기능 권한은 docs/planning/03 §3). '관제 역할'은 viewer·operator·commander다.

| 데이터 | 팬(본인) | 파트너 | CS 담당자 | 관제 역할 | 현장 스태프 | 정본 |
| --- | --- | --- | --- | --- | --- | --- |
| 예매자 이름·휴대폰 번호 | 원문 | 예매자 명단에서만, 관리자만, 법정 동의 범위의 항목만. 내려받기는 사유와 패스키 재인증(FR-027) | 가려서 보고, 열람 사유를 넣은 뒤 원문 | 팬 조회(SCR-066)에서 가려서 보고 사유 뒤 원문(viewer는 팬 조회 기능이 없다) | 보이지 않는다 | docs/planning/03 §3 팬 조회 행, transfer-refund §7.3 |
| 정산 계좌 | — | 은행과 끝 4자리. 바꾸기는 관리자만 | — (정산 화면을 쓰지 않는다) | 끝 4자리만(은행 이름과 함께). 바꾸지 못한다 | — | docs/planning/03 §3 정산 계좌 변경 행, POL-039 ①(PEAKET은 전체 번호를 두지 않으므로 누구에게도 그 이상은 없다). 관제 역할의 끝 4자리와 CS 제외는 소유자 결정 2026-10-30(open-items 72번) |
| 파트너사·계약 조건(수수료율·보증, 계약 기간·변경 이력) | — | 자기 계약의 지금 값과 기간만 | CS 담당자는 읽기만 한다. 계약 조건·기간·변경 이력을 보고 `payoutAccount`는 null이다 | viewer는 이 화면을 쓰지 않는다(403). operator·commander는 읽기와 변경 요청을 하고, 승인은 요청자가 아닌 commander만 `act=APPROVAL` 재인증 뒤 한다. 응답에 계좌번호 전체·토스 셀러 ID·포트원 파트너 ID 원문은 없다 | — | settlement §9, ADR-0320, openapi `/v1/ops/promoters*`(2026-11-20 BAT-615) |
| 판매 승인(SCR-048, 2026-11-20 BAT-616) | — | 자기 공연의 판매 승인 상태·반려 사유·판매자 정보·회차 요약만(현황 읽기). 계좌번호 전체는 없다 | `cs_agent`·`cs_lead`는 목록·상세를 읽기만 하고 승인·반려 단추가 없다 | viewer·operator·commander가 목록·상세를 읽고(viewer는 읽기만), 승인·반려는 operator·commander만 한다. 목록에는 계좌·연락처·사업자번호를 싣지 않고, 상세는 판매자 정보·회차(오픈·시작·규모)·판매 정책 읽기 전용·제출 시각·재승인·반려 사유를 준다. 두 응답은 `no-store`다. 판매 중지·재개 단추는 LCH-090 | — | settlement §9, control-tower §4, openapi `/v1/ops/sale-reviews*`, ADR-0327 |
| 정산서·지급·미수금 | — | 자기 정산서의 금액 항목·상태·지급 예정일(결제사 내부 ID·결제사 오류 원문 없음) | 정산 화면(SCR-049)과 그 조회 경로는 쓰지 않는다. CS 처리함 '정산 이의' 건에 붙은 그 정산서 하나의 금액 항목·상태·이의 내용만 본다. `cs_lead`가 이의 없는 수기 조정을 요청할 때도 그 정산서의 금액 항목·상태만 받는다 | 모두(viewer는 조회만). 미수금 보증 충당·청구·회수·손실은 commander만 하고 viewer·operator는 읽기만 한다 | — | settlement §9(소유자 결정 2026-10-30, open-items 72번, 세부는 추천 적용 2026-10-30), settlement §7, d5 §3.3, ADR-0448 |
| 결제사 셀러·파트너 ID, 결제사 오류 원문 | — | 보이지 않는다 | 보이지 않는다. 정산 화면을 쓰지 않고, 정산 이의 건에도 싣지 않는다. 지급·대사·KYC 건(CS 처리함의 정산 건 가운데 정산 이의 밖)은 CS 목록에 나오지 않는다(소유자 결정 2026-10-30, open-items 72번, 세부는 추천 적용). 지급 묶음·관리 역할 변경·계약 조건 변경의 '승인 업무 실행 실패' 건도 CS 목록에 없고 상세·갱신은 없는 건과 같은 404다(지급 묶음은 operator·commander, 나머지 둘은 commander가 고친다, 추천 적용 2026-11-23, ADR-0364 결정 5, R-T49 ⑧) | 보인다 | — | settlement §9, settlement.md 8.1.2 |
| 봇 판정 범주·판정 근거·가명 열 | 자기 추가 검증 상태와 이의 결과만(POL-006) | 보이지 않는다(리포트는 판매·매진·등급별·환불 집계만) | 봇 판정 표본 검토에서 개인 식별 정보와 판정 가중치를 뺀 것 | 집계와 리포트. 실버의 가명 열은 가명정보 취급자만 | — | analytics.md 8.1.2, docs/planning/03 §3 봇 판정 표본 검토 행 |
| 실시간 판매 현황 | — | 판매 통계만(개인정보와 봇 원천 제외) | 관제 대시보드 | 관제 대시보드 | — | docs/planning/03 §3 실시간 관제 대시보드 행, FR-026 |
| 현장 스태프 정보 | — | 닉네임·역할·수락 여부·스캔·예외 통과 건수(이메일·계정 ID 제외) | — | 입장 탭은 집계만 | 자기 배정 내역 | offline-gate.md 8.1.2·8.2.3 |
| 관람객 정보(스캐너) | — | — | — | — | 판정 결과·좌석·게이트 구역만(이름·연락처 없음) | POL-031 |
| 양도 요청 | 받는 사람은 보낸 사람 닉네임·공연·좌석·기한만(결제 금액·결제자 연락처 없음) | — | 조회(결제자 이름·전화는 가려서) | — | — | transfer-refund §7.3, docs/planning/03 §3 티켓·월렛·양도 행 |
| 배상 | 결제자는 자기 금액 | 대상 수와 금액 합계만(개인 명단 없음) | 조회 | viewer는 집계, commander는 조회 | — | transfer-refund §7.3, docs/planning/03 §3 배상 지급 행 |
| 관람 후기·신고 | 작성자 표시는 닉네임 첫 글자와 '**'. 신고 상세는 보이지 않는다 | 후기 읽기만 | 신고 상세는 CS 담당자만(신고한 계정은 CS 처리함 상세에서도 가린다) | 후기 읽기, 조치 기록 | — | catalog-review.md 8.1.2 |
| 문의 | 담당자 개인 식별자 없이 '피켓 고객센터'로 | — | 팬 연락처는 가려서 | operator·commander는 조회만(viewer는 문의를 보지 않는다, docs/planning/03 §3 고객 문의 행) | — | support.md 8.1.2 |
| 운영 명령 감사 기록의 사람 | — | — | 관제 역할과 같다 | 3년 안에는 관리 계정, 그 뒤에는 역할만 | — | ADR-0149, docs/planning/03 §3 불변 감사 로그 행 |
| 기관 요청(수사기관·신고기관의 자료 요청과 통보) | — | — | 건 요약(기관, 종류, 기한, 상태)만. 요청 대상자 식별값과 제출 파일은 보이지 않는다 | viewer는 조회 기능이 없다(목록·상세 403). operator·commander는 원문을 보고 집행한다(열람·내려받기는 접속기록에 남는다). 제출 파일은 요청자가 아닌 commander가 추출을 승인한 뒤에만 생긴다(open-items 68번) | — | docs/features/control-tower.md §9 '접근 권한 통제'·'목록·상세 조회', asvs/control-tower.md 8.1.2(추천 적용 2026-10-30, 시험 C-T57·C-T62) |
| 보안 사고와 이용자 통지 | — | — | 건 요약만. 통지 대상 목록과 대상자 식별값은 보이지 않는다 | viewer는 건 요약만. operator는 등록·통지 실행, 해당 여부 판단은 commander(원문을 본다) | — | 같다 |
| 결제 상태 | 가상계좌 안내(은행·계좌번호·입금 기한)는 입금 대기일 때만 | — | — | — | — | payment.md 8.2.3 |
| 부정 예매 조사 기록(후보 묶음, 사건, 연결 그래프, 조사 원천 리플레이 파일, 외부 게시물, 증거 묶음) | 자기 소명 요청만(아래 행) | 기획사 보고의 회차 집계만(사건 수, 조치 건수, 취소 매수, 재판매로 돌린 매수, 사유 범주별 건수, 소명 인정 비율. 5건 [가정] 미만 칸은 합친다. 사람 단위 행·좌석·계정 ID 없음) | 조사관 지정이 있는 `cs_lead`만 관제 역할 칸과 같다. `cs_agent`와 지정 없는 `cs_lead`는 403이고, CS 처리함의 `FRAUD_CASE` 소명 건도 없는 건과 같은 404다 | 조사관 지정이 있는 commander만: 계정 ID, 계정별 근거 신호, 구매 수 대 한도, 공유 속성 종류, 점수 범주, 기기·결제 수단·연락처 가명은 앞 8글자, ASN, IP는 앞부분(IPv4 /24, IPv6 /48)을 먼저 보이고 원문은 사유를 넣고 열 때만(§4.3 5). 점수 원값·가중치, 연락처·카드 원문은 누구에게도 없다. 리플레이 파일은 세션·기기를 파일 안 번호로 바꾸고 IP·계정 ID·가명 값을 싣지 않으며, 묶음 밖 여정은 행동·망·기기 칸을 비운다. 외부 게시물 캡처는 메타데이터를 지운 보기용 사본만 보이고 원본은 기관 제출 때만 담는다. 기관 제출은 승인된 자료 요청의 항목·기간·대상자와 겹치는 부분만이다. viewer·operator와 지정 없는 commander는 403이다. 2026-10-31 ADR-0173로 더한 칸 규칙: 보기용 사본은 연락처·계좌·채팅 링크를 가리고 신고자 정보를 싣지 않는다. 행동 요약은 세션 하나의 값으로만 보이고 묶음 계정의 행동 값을 나란히 견주는 보기·응답 칸이 없다. 증거 묶음 목록은 요약(`EvidenceBundleSummary`)만이고 파일 목록·해시·관리 연속성 기록은 열람이 남는 상세에서만이다. 고소·고발용 내보내기(`COMPLAINT`)는 개인정보 칸이 없는 요약(`ComplaintPacket`)만 낸다(계정 ID·실명·연락처·IP·결제 정보·연계정보·묶음의 다른 계정 없음) | — | docs/features/forensic-replay.md §6.2·§6.7, asvs/forensic-replay.md 8.1.2 (추천 적용 2026-10-31, ADR-0171. 더한 칸 규칙은 추천 적용 2026-10-31, ADR-0173 결정 5·6·9) |
| 부정 예매 사건 요약(승인 업무 `FRAUD_ACTION`의 `fraudCaseSummary`) | — | — | 보이지 않는다(`cs_lead`는 `FRAUD_ACTION` 상세가 404다, §3.7) | 요청한 조사관과, 요청자가 아니고 가명정보 취급자 지정이 없으며 90일 안에 거둔 적도 없는 commander만 상세를 받고 그 상세에 늘 실린다(그 밖은 상세가 404): 사유 범주, 계정 수, 대상 표 수, 구매 수 대 한도, 공유 속성 종류, 근거 신호 범주, 계정별 소명 결과의 수, 조사관 의견, 취소 마감 시각, 고정 판 해시. 범위 줄이기에 쓰는 대상 목록(`targets`: 계정·표의 내부 ID와 계정별 소명 결과·표 수. 화면은 '계정 1·2…'로 보이고 ID를 그대로 보이지 않는다, 2026-10-31 FRN-080)이 있고, 가명 값·IP·연락처·결제 수단 값·그래프·리플레이 파일은 없다. 읽기 전용이다. 승인 자격자가 처음 연 시각(`summaryViewedAt`)을 남기고, 열지 않고는 승인하지 못한다(§3.5 '승인 업무' 행, 추천 적용 2026-10-31, ADR-0173 결정 2) | — | openapi `FraudCaseSummary`, docs/features/control-tower.md §9.2 (추천 적용 2026-10-31, ADR-0171) |
| 부정 예매 소명 요청(팬 화면 SCR-042, `GET /v1/fraud-appeal-requests`) | 자기 요청의 사건 ID(소명 제출의 대상 ID), 회차, 받는 쪽 `party`(결제자 `PAYER`·받은 사람 `HOLDER`), 사유 범주(`PAYER`만), 기한, 잠긴 티켓(`PAYER`만, 풀려도 목록은 남는다), 잠금 여부 `lockActive`와 잠금 기한 `lockExpiresAt`(`PAYER`만), 소명·이의 상태, 이의 결과의 이유, 우선 구매 권리, 조치 결과(취소한 내 티켓, 이용 제한 끝, 2026-10-31 FRN-070). `HOLDER`는 그 사람이 가진 사건 표 `heldTicketIds`와 취소 대상에서 빠진 표 `excludedTicketIds`, 기한만 보이고 결제자의 사유 범주·잠금 줄(`lockActive` 늘 거짓, `lockExpiresAt` 없음)·이의 창은 없다(추천 적용 2026-10-31, ADR-0173 결정 4). 사건의 다른 계정, 점수·가중치, 근거 신호, 연결 값, 조사관은 없다(POL-046 ⑦) | — | — | 조사관만 원본(사건)을 본다(위 행) | — | docs/features/forensic-replay.md §6.7.5, openapi `FraudAppealViewPage` (추천 적용 2026-10-31, ADR-0171) |

### 4.2 쓰는 칸

- 서버가 정하는 칸(상태, 소유 계정, 테넌트, 작성자, 시각, 계산한 금액, 판)은 요청 본문에서 받지 않는다. 요청 스키마(데이터의 구조 정의)는 허용한 칸만 두고(`additionalProperties: false`), 그 밖의 칸이 오면 400으로 거절한다(support.md·catalog-review.md 8.2.3과 같다). 2026-11-05에 계약의 모든 요청 본문을 닫았고, 요청·응답 겸용이던 스키마는 서버가 정하는 칸을 뺀 요청용(`<이름>Input`)으로 나눴다. 문서 점검(`api` 검사)이 이 규칙을 본다(docs/api/guidelines.md §1 '요청은 닫고 응답은 연다', BUILD_ORDER BAS-040).
- **부정 거래 조사의 쓰는 칸(추천 적용 2026-10-31, ADR-0171)**: 사건 고치기(`PATCH /v1/ops/fraud-cases/{caseId}`, `If-Match` 필수)는 계정 빼기·더하기(이유 필수), 메모, 사유 범주, 조사관 의견, 계정별 소명 판단·이의 판단만 받는다. 상태, 담당 조사관, 판, 기록 고정 판, 점수·근거 신호, 정답 라벨은 서버 칸이다. 사건 요약은 `readOnly`라 승인자는 사건 칸을 쓰지 못한다. 팬의 소명 본문은 대상 종류·대상 ID·글만 받고, 낸 계정은 세션으로 정한다.
- **부정 예매 조치의 승인 본문과 조치 요청의 칸(추천 적용 2026-10-31, ADR-0173 결정 2·7)**: 승인(`POST /v1/ops/approval-requests/{approvalId}/approvals`)의 본문 `ApprovalDecisionBody`는 판단 이유 `reason`(1~1000자. `FRAUD_ACTION`이면 필수이고 없으면 422 `approval-reason-required`)과 범위 줄이기 `excludeAccountIds`·`excludeTicketIds`만 받는다. 뺀 값이 요청 범위 밖이거나 다 빼면 422 `approval-scope-invalid`다. 반려(`…/rejections`)도 이유가 필수다. 승인자는 범위를 줄일 수만 있고 넓히지 못한다. 조치 요청의 이용 제한 끝은 건 날 + 1년 [가정]을 넘지 못하고(넘으면 422 `restriction-too-long`), 더 늘리려면 새 이용 제한 요청을 2인 승인으로 받는다.
- 역할에 따라 쓸 수 있는 칸이 다른 곳은 그 기능의 ASVS 추적 표 8.2.3 행이 정본이다. 예: 후기는 별점·본문·사진만, 홈 구성의 `updatedBy`·`updatedAt`은 읽기 전용, 판매 승인 뒤 재승인 대상 항목은 `partner_admin`만.

### 4.3 가린 값을 여는 절차

1. 화면은 가린 값(예: 휴대폰 번호 가운데 자리)을 먼저 보인다.
2. 원문이 필요하면 열람 사유를 넣는다. 서버는 사유가 없는 원문 요청을 거절한다.
3. 원문 열람과 사유, 대량 내려받기의 건수는 관리 계정 접속기록으로 남고(POL-023, NFR-017), 접속기록 정기 점검(FR-064)의 대상이 된다.
4. 예매자 명단 내려받기는 여기에 패스키 재인증이 더해진다(§6).
5. **조사 화면의 원문 IP(추천 적용 2026-10-31, ADR-0171)**: 연결 그래프의 IP는 서버가 기본으로 앞부분(IPv4 /24, IPv6 /48)만 돌려주고, 조사관이 사유를 넣어 원문을 요청할 때만 원문을 준다. 그 열기는 사유와 함께 관리 계정 접속기록(`admin_data_access`, `invAccess`)에 남는다. 계약은 openapi `FraudCaseGraph`(IP 점의 표시는 가린 값, 원문 없음)와 `POST /v1/ops/fraud-cases/{caseId}/ip-reveals`(점 50개 [가정]까지, 사유 필수, 계정당 하루 200개 [가정], 응답 `no-store`)다. 열기는 `invAccess` `GRAPH_IP_REVEAL`로 남고 원문 IP는 기록에 넣지 않는다. 화면에서 가리는 것은 통제로 세지 않으므로(§2 3) 서버가 가린다(추천 적용 2026-10-31, ADR-0171).

## 5. 검사 위치

엣지는 CDN(사용자 가까운 곳에 파일을 복사해 두고 대신 응답하는 전송망)이 사용자 가까이에 둔 서버다. 아래 표의 파드는 쿠버네티스에서 앱이 실행되는 가장 작은 단위다.

| 검사 | 엣지(CDN) | 게이트웨이 | 서비스 | DB | 화면 |
| --- | --- | --- | --- | --- | --- |
| 관제 허용 IP | 웹 ACL 허용 IP 규칙 | gw-ops가 시청자 주소로 한 번 더 | — | — | — |
| 토큰 서명·대상·종류 | — | 게이트웨이마다 자기 대상의 키만 믿는다(ADR-0050 결정 9) | 재인증 토큰은 받는 서비스가 검증 | — | — |
| 바깥 내부 헤더 지우기·다시 쓰기 | — | 한다 | — | — | — |
| 경로의 대상·역할·`scope` | — | 거친 검사(§5.1) | 다시 검사(§5.2) | — | 안내만 |
| 끝난 세션 | — | — | 메모리의 종료 세션 목록(identity §3) | — | — |
| 본인·테넌트·배정 회차 | — | — | 조회 조건(§5.2) | 테넌트 표의 행 보안 정책(§5.3) | — |
| 상태·시간 | — | — | 행 잠금 안에서 다시 확인 | 행 잠금, 검사 제약 | 안내만 |
| 요청자 ≠ 승인자 | — | — | ops-svc(`FRAUD_ACTION`은 승인자의 가명정보 취급자 지정도 본다, §3.7) | `command_actor`의 `UNIQUE (command_id, admin_account_id)`(ADR-0149) | — |
| 재인증 요소와 작업 묶음 | — | — | 받는 서비스(§6) | — | — |
| 칸(응답·요청) | — | — | 응답·요청 허용 목록 | P1 칸은 그 서비스 파드의 권한으로만(data-classification 보호 등급 표) | 가린 값 먼저 |
| 지정 | — | — | ops-svc가 요청마다 | ClickHouse 사용자 분리(analytics §11, 조사 저장소는 `inv_reader`만 읽는다, docs/data.md '부정 예매 사후 조사의 표') | 메뉴는 지정이 있을 때만 그린다(안내만) |

### 5.1 게이트웨이(ADR-0008)

- 게이트웨이는 클라이언트별로 다섯이다(gw-queue, gw-fan, gw-partner, gw-ops, gw-scanner). 각자 자기 대상의 서명 키만 믿으므로, 다른 대상의 토큰은 역할과 상관없이 401이다(I-T19, I-T36).
- 경로마다 허용하는 대상·`scope`를 Envoy Gateway `SecurityPolicy`의 `authorization` 규칙으로 적는다. 역할은 게이트웨이가 보지 않는다. 토큰에 역할이 없고, 서비스가 요청마다 판정한다(소유자 결정 2026-10-31, ADR-0172). `defaultAction`은 `Deny`로 적는다. Envoy Gateway는 이 값을 적지 않아도 기본이 `Deny`이고, 규칙은 처음 맞는 것이 이긴다(API 문서, 2026-10-30 확인). 그래도 읽는 사람이 헷갈리지 않게 적는다(추천 적용 2026-10-30).
- 공개 경로(로그인 없이 부르는 경로)는 따로 묶은 경로 정의에 두고, docs/api/openapi.yaml의 공개 표시(`security: []`)와 같은 목록으로 맞춘다.
- **게이트웨이가 요구하는 스코프(추천 적용 2026-11-16, BAT-060 시험 이의)**: 작업마다 openapi 확장 칸 `x-peaket-scopes`에 적는다(지금 값은 `ticket:buy`뿐). 붙은 작업은 대기열 진입·입장 확정과 구매 경로(위 §3.5 '구매 경로', 모든 갈래에 `admissionToken`)다. openapi `security`의 쿠키 방식에는 스코프 칸이 없어 이 칸을 둔다. 게이트웨이 라우트 생성기가 이 칸으로 라우트의 인가를 대조하고, 칸의 값이 이상하면(배열이 아님, 모르는 값, `ticket:buy`인데 토큰 없는 갈래가 있음) 조용히 버리지 않고 멈춘다(docs/infra.md §4.1 '인증 종류 대조' ④, 추천 적용 2026-11-17, W9-fix3).
- 게이트웨이가 보지 않는 것: 자원의 소유·테넌트·상태·시간. DB와 공유 캐시를 보지 않는 것이 게이트웨이의 원칙이다(ADR-0008 결정 4).
- **역할 목록을 한곳에 두기(소유자 결정 2026-10-30, open-items 71번)**: 작업마다 허용 역할을 openapi 확장 칸 `x-peaket-roles`로 적었다. 공개 작업도 `[public]`으로 적어 모든 작업이 이 칸을 가진다. 칸이 없는 작업과 §5.5 표에 없는 값은 doc-check `roles` 검사의 오류다. 서비스 가드의 시험은 이 칸에서 만든다(wbs 3.6.1. 게이트웨이는 2026-10-31부터 역할을 보지 않는다, ADR-0172). ADR-0157 결정 12가 제안으로 두었던 안이고, 값과 규칙은 §5.5다.

### 5.2 서비스

- **역할 가드**: 공통 가드 `RolesGuard`(asvs/auth.md 8.2.1)는 처리기마다 허용 역할을 적게 한다. 관리 경로에서는 요청마다 identity `GetAdminAuthz`로 그 세션의 지금 역할·테넌트를 받아 견주고(5초 [가정] 캐시, 세션 종료 사건에 지움, 위험 작업은 캐시 없이), identity가 답하지 않고 캐시에도 없으면 503 `authz-unavailable`로 닫는다. 현장 스태프 경로는 `ScannerSessionCheckService.CheckScannerSession`의 역할로 견준다(소유자 결정 2026-10-31, ADR-0172). 허용 역할을 적지 않은 처리기가 있으면 서비스가 시작하지 않는다. 이를 시험 하나로 확인한다(AZ-T1). 서비스 템플릿(추천 적용 2026-11-01, openspec 변경 `add-service-structure-and-request-checks`): 처리기마다 `@Roles([...], { scopes, fresh })`로 §5.5의 값을 적는다. 판정 순서는 공개 → 신원 머리(`X-User-Id`·`X-Session-Id`·`X-User-Aud`) → 종료 세션 → 대상(역할 무리와 토큰 대상) → 스코프 → 관리 역할(`GetAdminAuthz`의 세션 판정 → 비밀번호 바꾸기 필요 세션 → 역할)이다. 관리 신원은 `X-User-Scope`가 있는데 읽지 못하면(1024자 넘음·여럿·쉼표) 신원 없음(401)으로 닫는다. 스코프 `password:change`(auth-controls §3.5) 세션은 세션 판정이 `valid`일 때 `@Roles(…, { passwordChangeSession: true })`로 연 처리기(비밀번호 바꾸기·로그아웃) 말고는 403 `password-change-required`다(추천 적용 2026-11-05, BUILD_ORDER BOT-123). `valid=false`는 401이고 캐시하지 않으며, `fresh`(위험 작업)는 캐시를 쓰지도 넣지도 않는다. 재인증 토큰 머리 `X-Reauth-Token`이 온 관리 요청은 처리기에 `fresh`가 없어도 가드가 그렇게 판정한다(토큰을 빼면 처리기가 403 `reauth-required`로 막는다). 그 머리 없이도 되는 운영 명령(ops-svc `/v1/ops/commands`의 쓰기 여섯)은 처리기에 `fresh`를 단다(2026-12-24, CLEANUP-gate). identity 조회는 1초 [가정]와 남은 처리 시간 가운데 짧은 쪽 안에 끝나야 하고, 넘으면 503 `authz-unavailable`이다(코드 리뷰 2026-11-01). 현장 스태프·기기 값은 `packages/platform`의 `ScannerGuard`가 기기 증명(DPoP)과 함께 판정한다(BUILD_ORDER GAT-170, 2026-11-13). 스캐너 경로는 게이트웨이가 넘긴 `X-User-Jkt`(토큰 `cnf.jkt`)·`X-User-Ath`(토큰 해시)와 `Authorization: DPoP <토큰>`, `DPoP` 증명을 쓴다. 가드는 증명의 서명·`typ`·`htm`·`htu`·`iat`(±5분 [가정])·`ath`·`jti`(10분 [가정] 한 번)를 보고, 키 지문이 등록 기기와 같고 ACTIVE인지, `CheckScannerSession`이 그 세션을 유효하다고 답하는지(5초 [가정] 캐시)를 본다. 틀린 증명·세션은 401(`invalid_dpop_proof`·`invalid_token`), 미등록·폐기 기기는 403, 판정에 닿지 못하면 503 `scanner-auth-unavailable`이다. `CheckScannerSession` 호출 기한은 관리 경로 `GetAdminAuthz`와 같은 1초 [가정]와 남은 처리 시간 가운데 짧은 쪽이고, 넘기면 503이다. 기기 상태는 캐시하지 않는다 (추천 적용 2026-11-23, F-05-5 시험 리뷰 1). `createService`에 스캐너 포트(`scanner`)가 없는데 `@ScannerAuth()`나 `gate_staff`·`gate_lead`·`scanner_device` 역할을 단 처리기가 있으면 서비스가 시작하지 않는다. 기기 원장(ticket-svc)과 기기 등록 경로를 ticket-svc에 두었다. 관제 `GET`·`POST /v1/ops/scanner-devices`와 `POST …/{deviceId}/revocation`·`…/enrollment-code`는 ops-svc가 받아 `RolesGuard`가 operator 이상(목록은 viewer 이상)을 요청마다 판정하고 감사 기록 뒤 ticket-svc gRPC `ScannerDeviceService`를 부른다(ADR-0148 결정 1. ticket-svc의 옛 직접 처리기는 F-05-5에서 지운다, 추천 적용 2026-11-23), 공개 `POST /v1/scanner/device-enrollments`는 등록 코드와 DPoP 증명으로만 받는다. ticket-svc는 `createService`의 `scanner` 포트에 기기 원장·identity `CheckScannerSession`·Redis `scanner:dpop:{jti}`를 잇는다.
- **범위가 든 조회 계층**: 데이터 조회 함수는 범위 값(본인 계정 묶음, 테넌트, 회차, 지정)을 인자로 받고, 그 값은 요청 맥락에서만 만든다(계정·세션·pid는 게이트웨이 헤더, 역할·테넌트는 요청마다 `GetAdminAuthz`로 받은 값, ADR-0172). 범위 없이 테넌트 표나 개인 데이터를 읽는 함수는 일괄 작업 모듈에만 둔다(추천 적용 2026-10-30). Drizzle(조건까지 타입 검사되는 SQL형 쿼리 도구)의 타입으로 범위 인자를 빠뜨리지 못하게 한다.
- **상태·시간**: 행 잠금 안에서 다시 확인한다(§3.6).
- **2인 승인과 재인증**: §6.

### 5.3 DB

- **테넌트 표의 행 보안 정책(추천 적용 2026-10-30)**: 파트너 요청 경로는 그 서비스의 파트너 전용 DB 사용자로 접속한다. §3.3의 테넌트 표에는 PostgreSQL의 행 보안 정책(RLS: 표의 행마다 누가 보고 바꿀 수 있는지 DB가 거르는 규칙)을 켜고, 이 사용자에게는 `promoter_id = nullif(current_setting('app.tenant_id', true), '')::uuid`인 행만 보이게 한다. 파트너 요청을 처리하는 트랜잭션(여러 변경을 한꺼번에 반영하거나 한꺼번에 취소하는 작업 단위)은 첫 문장으로 `SET LOCAL app.tenant_id = <요청 테넌트>`를 건다(요청마다 받은 값, §3.1). `SET LOCAL`은 그 트랜잭션에만 걸리므로 PgBouncer(DB 연결을 모아 여러 요청이 나눠 쓰게 하는 도구)의 트랜잭션 풀링에서도 다음 요청에 남지 않는다(ADR-0083 결정 3과 같은 방식).
  - 값을 걸지 않으면 `current_setting(…, true)`가 NULL을 돌려주어 아무 행도 보이지 않는다(PostgreSQL 문서, 2026-10-30 확인). 다만 같은 연결에서 앞 트랜잭션이 `SET LOCAL`로 걸었다가 끝났으면 NULL이 아니라 빈 문자열을 돌려주고, 빈 문자열을 `uuid`로 바꾸면 오류(22P02)로 요청이 실패한다. 풀의 연결은 다시 쓰이므로 정책은 `nullif(…, '')`로 빈 문자열을 NULL로 바꾼다(PostgreSQL 18 컨테이너로 확인, 추천 적용 2026-11-01, openspec 변경 `add-service-structure-and-request-checks`). 서비스 템플릿의 트랜잭션 도우미가 `tenantId`를 받으면 첫 문장에서 `set_config('app.tenant_id', 값, true)`(= `SET LOCAL`, 값은 매개변수로 묶는다)를 건다.
  - 행 보안을 켠 표에 맞는 정책이 없으면 기본 거부라 아무 행도 보이지 않는다. 표 소유자와 `BYPASSRLS` 사용자는 정책을 건너뛴다(PostgreSQL 문서, 2026-10-30 확인). 그래서 앱 사용자는 표 소유자가 아니게 두고, 팬·관제 경로의 사용자에게는 전체를 보는 정책을 따로 둔다. 정산 계산 같은 일괄 작업은 테넌트를 넘는 일이라 그 사용자로 돈다.
  - core-svc 구현(2026-11-09, ADR-0241): 그룹 역할 `core_partner`(파트너 경로)·`core_app`(팬 경로)·`core_ops`(관제 판매 승인·회차 설정 사본, 판매 승인 LCH-080)을 마이그레이션이 만들고, 파트너 경로는 `PEAKET_PARTNER_DATABASE_URL`, 관제 승인은 `PEAKET_OPS_DATABASE_URL`의 풀로만 접속한다. 오픈 간격 판정은 다른 파트너 회차의 오픈 시각만 주는 정의자 권한 함수 `public_open_times`로 읽는다. 검색 읽기 모델 표 넷은 `core_partner`에게 권한이 없고, 파트너 포스터 변경은 정의자 권한 함수 `search_sync_poster`(자기 테넌트 공연의 포스터 칸만)로 고친다. 검색 전용 연결은 검색 표 넷의 `SELECT`만 가진 그룹 역할 `core_search`(`PEAKET_SEARCH_DATABASE_URL`)로 붙는다(추천 적용, 2026-11-16, ADR-0271 결정 17·18). 판매자 표 `promoter`(판매 승인 요청이 판매자 정보를 쓴다)에도 행 보안을 켠다. `core_partner`는 자기 행만 보고, 읽기는 `id`와 판매자 정보 칸, 고치기는 판매자 정보 칸뿐이다. `core_ops`는 조건 없이, `core_app`은 읽기만 전체다(회차 상세의 판매자 신원정보). 0068은 관제(core_ops)가 판매자 정보 변경 검토 승인 때 7항목을 고치는 칸 권한을 더한다(F-07-9). 변경 요청 표 `seller_profile_change`에서 `core_partner`는 자기 행의 요청 내용·상태·요청 시각·결정 시각·사유 범주 칸만 읽고, 운영자가 쓴 글(`decision_reason`)·결정한 사람(`decided_by`)·감사 칸(`audit_*`)은 읽을 권한이 없다(소유자 결정 2026-12-14, ADR-0460, J-T45 ⑤). FORCE는 걸지 않는다(2026-11-22 감독 결정, ADR-0327 결정 13).
  - ops-svc 구현(추천 적용 2026-11-16, BUILD_ORDER GAT-110, BAT-420 웨이브 끝 리뷰 S2): ops-svc의 테넌트 표는 `event_cancellation_request` 하나다. 그룹 역할 `ops_partner`(파트너 회차 취소 요청·상태 경로)·`ops_app`(관제 경로와 실행기, 전체를 보는 정책)을 마이그레이션이 만들고, 파트너 경로는 `PEAKET_PARTNER_DATABASE_URL`의 풀로만 접속하며 트랜잭션 첫 문장에서 `set_config('app.tenant_id', 세션 테넌트, true)`를 건다. `event_cancellation_request`에 행 보안을 켜고 `ops_partner`에는 `promoter_id = nullif(current_setting('app.tenant_id', true), '')::uuid`인 행의 읽기·넣기만 준다(고치기·지우기 없음, 넣는 행도 같은 조건). 파트너가 자기 회차에 걸린 commander 요청도 보도록 commander 요청도 core 판매 설정의 `promoterId`를 `promoter_id`에 적는다(판매 중지된 회차라 판매 설정이 있다). 파트너 경로가 같은 트랜잭션에서 하는 감사 체인 덧붙이기와 CS '판정 대기' 건 열기는 정의자 권한 함수 둘(`ops_append_audit`, `ops_open_cs_case`)로만 하고, `ops_partner`는 감사·CS 표를 직접 읽지 못한다. 멱등 기록 표(`idempotency_record`)는 계정 범위라 테넌트 칸이 없고 `ops_partner`에 읽기·넣기를 준다. 앱 대조(core 판매 설정의 `promoterId`와 세션 테넌트)는 그대로 두어 두 겹으로 막는다. 시작 검사(추천 적용 2026-11-17, W9-fix3, BAT-420 구현 담당이 남긴 것): `PEAKET_PARTNER_DATABASE_URL`이 있으면(환경과 상관없이) ops-svc는 시작 때 그 풀의 접속 사용자가 `ops_partner` 역할이고, `ops_app`을 함께 갖지 않고, 슈퍼유저·`BYPASSRLS`가 아니고, `event_cancellation_request` 표의 소유자(또는 소유 역할의 구성원)가 아닌지 본다. 하나라도 어긋나면 까닭을 적고 시작하지 않는다. 표 소유자나 `BYPASSRLS` 사용자는 행 보안을 조용히 건너뛰므로, 주소를 잘못 넣은 것을 요청이 아니라 시작에서 잡으려는 것이다(core-svc의 같은 검사와 같은 꼴). 주소가 없어 local·ci가 관제 풀을 함께 쓸 때는 보지 않고 지금처럼 경고만 남긴다. 관제 풀(`ops_app`)은 전체를 보는 정책이라 이 검사에 넣지 않는다.
  - core-svc 멱등 기록 표(2026-11-22 감독 결정, W12-core-idem, ADR-0337): 같은 요청을 다시 보냈을 때 처음 결과를 돌려주려고 키와 결과를 적어 두는 `idempotency_record`는 테넌트 표가 아니지만 파트너·팬·관제 세 DB 역할이 함께 쓴다. 그래서 행 보안을 켜고 역할마다 자기 작업의 기록만 다루게 한다(작업과 역할의 짝은 ADR-0337 결정 1). 파트너 기록에는 테넌트 칸 `tenant_id`를 두고(파트너 트랜잭션의 `app.tenant_id`가 기본값으로 든다) 위 식과 같은 조건으로 자기 테넌트의 기록만 연다. 앱 역할은 범위 칸(계정·작업·키)과 테넌트 칸을 고치지 못하고, 지우기는 관제 역할의 관제 작업 기록에만 된다. 정비 역할 `core_maintenance`는 24시간 [가정]이 지난 기록의 범위 칸과 만든 시각만 읽고 지운다(추천 적용 2026-12-14, ADR-0337 결정 3 보충). FORCE는 걸지 않는다. 같은 역할 안의 다른 계정 기록은 DB가 가르지 않으므로, 팬 굿즈 작업은 재생 전에 결과 참조가 그 계정·그 주문의 것인지 앱이 다시 본다(docs/api/guidelines.md §4 '예외 셋째'). 시험은 §7 AZ-T17이다.
  - 왜 두는가: 조회 계층(§5.2)이 1차이고 행 보안은 2차다. 쿼리 하나에서 테넌트 조건이 빠져도 다른 파트너의 행이 나오지 않게 하려는 것이다.
  - 비용과 확인: 파트너 요청은 핫패스(요청이 가장 많이 지나는 경로)가 아니다. PgBouncer 풀은 DB 사용자마다 따로 생기므로 파트너 전용 사용자만큼 풀이 하나 늘어난다. 쿼리 계획이 바뀌지 않는지와 `SET LOCAL` 비용은 wbs 3.6.1에서 잰다 [가정].
  - core-svc 웹훅 끝점·굿즈 주문·상품 수수료율의 앱 역할 쓰기(2026-11-22 감독 결정, W12-core-rls2, ADR-0338): 테넌트 표에 행 보안을 켜도, 테넌트를 넘는 역할(팬 경로 `core_app`)에 표 단위 고치기와 조건 없는 정책을 주면 그 역할의 쿼리 하나가 모든 파트너의 행을 바꾼다. 그래서 테넌트를 넘는 역할의 쓰기도 코드가 쓰는 칸과 상태 전이로 좁힌다. `webhook_endpoint`에서 `core_app`(0042까지 웹훅 발송기가 이 역할로 붙었다)은 모든 끝점을 읽되 `status`·`disabled_reason`·`version` 세 칸만, 켜진 끝점을 사유 `FAILING`으로 끄는 것만 고친다. `core_partner`는 위 식으로 자기 테넌트 끝점만 다루고, 끝점 ID·판매자 칸은 고치지 못한다. `merch_order`·`merch_order_item`에서 `core_partner`는 자기 테넌트 행의 읽기만 하고 넣기·고치기가 없다(상품 정산이 읽는 단가·수량·수수료율·상태를 지킨다). 파트너 배송·반품 처리 경로가 생기면 그 묶음이 항목 상태·송장·처리 시각 칸만 상태 조건 정책과 함께 더한다(ADR-0338 결정 5). `product`에서 `core_partner`는 상품 ID·판매자 칸을 고치지 못하고, 수수료율은 파트너가 무엇을 적든 트리거가 게시 때의 계약 값으로 정하고 그 뒤 바꾸지 않는다(ADR-0338 결정 4, ADR-0320 결정 6). FORCE는 걸지 않는다. 시험은 §7 AZ-T18이다.
  - core-svc 웹훅 발송기 전용 역할(2026-11-22 감독 결정, W12-core-notify, ADR-0351): 파트너 웹훅 발송기(주기 작업 `WebhookWorker`와 내부 입구 `POST /internal/v1/notify/webhook-events`)는 팬 경로 `core_app`이 아니라 그룹 역할 `core_notify`(로그인 불가, `NOSUPERUSER`·`NOBYPASSRLS`)로 붙는다. 연결은 `PEAKET_NOTIFY_DATABASE_URL` 하나이고, 값이 없거나 그 로그인이 `core_notify`가 아니거나 슈퍼유저·표 소유자이거나 다른 서비스 역할을 겸하면 서비스가 시작하지 않는다(ADR-0241 결정 7과 같은 시작 확인). 발송기가 쓰는 만큼만 준다: `webhook_endpoint`는 모든 칸 읽기와 `status`·`disabled_reason`·`version` 고치기, 켜진 끝점을 사유 `FAILING`으로 끄는 정책 하나. `webhook_delivery`는 읽기·넣기와 `status`·`attempt_count`·`last_http_status`·`last_error`·`next_attempt_at`·`finished_at`·`lease_until` 고치기, 지금 도는 행(`PENDING`·`RETRYING`)만 결과로 바꾸는 정책 하나다. 본문(`payload`)·끝점·사건 키·사건 종류·만든 시각은 고치지 못하고, 지우기·TRUNCATE·다른 표 권한은 없다. `core_app`의 두 표 권한과 정책 넷은 이 배포에서 거두지 않고 다음 배포의 첫 마이그레이션이 거둔다(devops.md §7.1, 두 번 나눔). 그때까지 팬 경로 역할의 접근은 남는 위험이다. FORCE는 걸지 않는다. 시험은 §7 AZ-T19다.
  - core-svc 파트너 알림(2026-12-14 설계, F-06-3-notice, ADR-0468): 같은 `core_notify`가 `partner_notification`을 읽고 넣고 결과 칸만 고친다(중복 열쇠·종류·판매자 ID·문구 변수·쓸모 기한은 고치지 못하고 지우기도 없다). 받는 주소를 읽으려고 판매자 표 `promoter`의 `id`·`email` 두 칸 읽기와 읽기 정책 하나를 더한다. `core_app`·`core_partner`·`core_ops`에는 이 원장의 권한을 주지 않는다. 시험은 notify N-T38 ⑥이다.
  - core-svc 파트너 콘솔 알림함(2026-12-22, ADR-0509): `core_ops`와 `core_notify`는 `partner_inbox`에 넣기만 한다(읽기·고치기·지우기 없음). 판매자 정보 변경·웹훅 발송·지급 연기의 트랜잭션은 테넌트를 걸지 않으므로 넣기 정책은 판매자로 좁히지 않는다. `core_partner`는 논리 열쇠를 뺀 칸을 `promoter_id = 요청 테넌트`인 행만 읽고, `partner_inbox_read`에는 자기 판매자의 행만 읽고 넣는다(외래 키가 남의 알림을 막는다). `core_maintenance`는 `id`·`created_at` 읽기와 지우기만 한다. `core_app`에는 두 표의 권한을 주지 않는다. 시험은 PI-10 ①~⑥이다. 정산 사건과 회차 취소 판정(2026-12-22, ADR-0517)도 권한을 더하지 않는다. 회차의 판매자는 `core_app`으로 읽어 보낸 쪽의 판매자와 견주고, 같을 때만 `core_notify`로 넣는다(시험 PS-05 ②, PS-11 ③). 긴급 공지(2026-12-23, ADR-0518)도 권한을 더하지 않는다. `core_notify`가 이미 읽는 `promoter`의 `id`로 받는 판매자를 고르고, 회차의 판매자는 `core_app`으로 읽는다(시험 UN-01 ②⑤, UN-11 ①). ops-svc에서 공지를 보내고 이력을 보는 역할은 operator·commander 그대로다.
- **요청자 ≠ 승인자**: 운영 명령은 `command_actor`의 유일 제약이 같은 사람의 두 번 승인과 요청자 본인 승인을 막는다(ADR-0149 결정 2).
- **P1 칸**: 비밀번호·TOTP 시드·연계정보 같은 P1 칸은 그 항목을 맡은 서비스의 파드에 준 권한으로만 읽는다(data-classification '보호 등급 분류 체계').
- **분석 저장소**: ClickHouse(대량 이벤트 집계에 강한 분석용 데이터베이스)는 읽는 주체마다 사용자를 나누고, 파트너 조회의 테넌트 필터는 서버가 강제한다(analytics §11).

### 5.4 권한 변경의 반영(추천 적용 2026-10-30)

- 관리 계정의 역할을 바꾸거나 거두거나, 파트너 계정의 테넌트가 바뀌거나, 계정을 지우거나 재초대(`PROTECT_LOCK`·`CREDENTIAL_LOST`)하면 identity가 그 계정의 모든 세션을 끝낸다. 종료 사유는 역할·테넌트 변경이 `ROLE_CHANGED`, 삭제가 `DELETE`, 재초대가 `ADMIN_FORCE`다(재초대 값은 추천 적용 2026-10-30). 세션 종료 이벤트(`control.sessions-terminated`)로 모든 파드가 수 초 안에 그 세션을 거절한다(identity §3, ADR-0103). 종료 사유 값 `ROLE_CHANGED`는 2026-10-30 docs/api/asyncapi.yaml `SessionTerminated.reason`에 더했다.
- 역할은 토큰에 없고 요청마다 판정하므로(§5.2, ADR-0172), 바뀐 역할은 그 세션의 캐시가 지워진 다음 요청부터 걸린다. 세션 종료 사건이 늦어도 옛 역할은 캐시 시간(5초 [가정])보다 오래 통하지 않는다. 2026-10-30까지는 옛 역할이 든 토큰이 최대 15분 통할 수 있었다(ADR-0157 결정 8). 위험 작업은 재인증 토큰을 받을 때 DB의 지금 역할을 다시 보므로 이 틈에도 막힌다(§6).
- 자기 역할은 바꾸지 못한다. commander 역할의 부여·회수는 2인이다(docs/planning/03 §3, POL-038 ⑨).

### 5.5 작업별 허용 역할 칸 `x-peaket-roles`(소유자 결정 2026-10-30, open-items 71번)

docs/api/openapi.yaml의 모든 작업은 허용 역할 칸 `x-peaket-roles`를 가진다. 값은 아래 표의 값을 대괄호 목록으로 적는다(예: `x-peaket-roles: [operator, commander]`). 아래 표가 허용 역할 값의 정본이고, tools/doc-check의 `roles` 검사가 이 표를 읽는다. 칸을 모든 작업에 두고 점검 도구로 막는 방향은 소유자 결정이다. 값의 모양, 공개 표기 `public`, 스캐너 기기 값 `scanner_device`, security와 맞추는 규칙은 추천 적용 2026-10-30이다.

| 값 | 부르는 쪽 | 알아보는 자격(`security`) | 함께 오는 자격 | 게이트웨이 |
| --- | --- | --- | --- | --- |
| `public` | 로그인하지 않은 누구나(공개 작업) | `{}`(빈 요구: `security: []`, 또는 `security: [{}, …]`의 첫 대안) | — | 모든 게이트웨이와 정적 파일 호스트 |
| `fan` | 팬 계정(docs/planning/03 §3 팬 열. 역할이 없는 계정이다, §3.1) | `fanCookie`·`refreshCookie`·`linkCookie` | `admissionToken` | gw-fan·gw-queue, 계정 연결 제안은 소비자 웹 앱 서버 |
| `staff` | 현장 스태프 계정의 휴대폰 웹(초대 수락, 스캐너 로그인 승인, 내 배정, 스캐너 로그아웃. ADR-0490·0541). 배정은 서비스가 본다 | `staffCookie`·`staffRefreshCookie` | — | gw-staff(아직 없음, ADR-0490 '남은 일') |
| `partner_admin` | 파트너 관리자 | `partnerCookie`·`partnerRefreshCookie` | — | gw-partner |
| `partner_member` | 파트너 실무자 | `partnerCookie`·`partnerRefreshCookie` | — | gw-partner |
| `viewer` | 관제 역할: 대시보드와 지표 조회만(docs/features/control-tower.md §10의 관제 역할군) | `opsCookie`·`opsRefreshCookie` | — | gw-ops |
| `operator` | 관제 역할: 1인 명령, 법정 조치 집행, 2인 명령의 제2승인 | `opsCookie`·`opsRefreshCookie` | — | gw-ops |
| `commander` | 관제 역할: 2인 승인 명령, 판매 일시정지, 승인 업무의 제2승인 | `opsCookie`·`opsRefreshCookie` | — | gw-ops |
| `cs_agent` | CS 담당자(요청과 처리) | `opsCookie`·`opsRefreshCookie` | — | gw-ops |
| `cs_lead` | CS 책임자(1인 승인, 예매 제한 확인, 정산 이의 처리) | `opsCookie`·`opsRefreshCookie` | — | gw-ops |
| `scanner_device` | 등록된 스캐너 기기(스태프가 로그인하기 전이나 세션이 끝난 뒤의 기기 자격) | `deviceDpop`·`deviceMtls` | — | gw-scanner |
| `gate_staff` | 현장 스태프 | `staffToken` | `deviceDpop`·`deviceMtls` | gw-scanner |
| `gate_lead` | 현장 책임자 | `staffToken` | `deviceDpop`·`deviceMtls` | gw-scanner |

- **모든 작업에 단다**: 공개 작업도 `[public]`으로 단다. 그래서 '역할을 빠뜨린 작업'과 '일부러 연 작업'이 기계로 갈린다(guidelines §12의 `security: []` 규칙과 같은 생각이다). 칸이 없거나 비었거나, 표에 없는 값이나 같은 값이 두 번 있으면 doc-check 오류다.
- **security와 맞춘다**: 작업의 security 요구(대안) 하나하나를 받을 값이 목록에 하나 이상 있어야 하고, 목록의 값 하나하나가 security 요구 하나 이상과 맞아야 한다. 요구와 값은, 값의 '알아보는 자격'이 그 요구에 들고 요구의 나머지 자격이 모두 그 값의 '함께 오는 자격'일 때 맞는다. 빈 요구는 `public`과만 맞는다. 예를 들어 기기 키와 스태프 토큰을 함께 내는 요구는 `gate_staff`·`gate_lead`와 맞고 `scanner_device`와는 맞지 않는다. 맞지 않으면 doc-check 오류이고, securitySchemes에 이 표에 없는 인증 방식이 생겨도 오류다.
- **`public`의 뜻**: 세션 토큰 없이 부른다는 뜻이다. 로그인 1단계, 시간 잠금 본인 해제, 결제사 웹훅(서명), 알림 수신 거부(한 번 쓰는 토큰), 스캐너 기기 등록(등록 코드와, 기기 안의 키로 요청마다 서명한 증명인 DPoP)처럼 다른 증명을 받는 작업도 `public`이고, 그 증명은 받는 서비스가 작업 설명대로 본다. `[public, fan]`은 로그인 없이도 되고 팬 세션이 있으면 더 보이는 작업이다(숨긴 후기는 작성자에게만, catalog-review.md 8.1.2).
- **`fan`은 계정 종류다**: 팬 계정에는 역할이 없다(§3.1). 구매 권한 `ticket:buy`와 입장 토큰은 security와 작업 설명이 정한다. 현장 스태프 초대 수락·스캐너 로그인 승인은 스태프 계정의 `staff`다(ADR-0490).
- **`scanner_device`**: 기기 자격만으로 부르는 작업(로그인 시작, 승인 확인 폴링, 로그아웃·해제 뒤 남은 스캔 기록 올리기)이다. 사람의 역할이 아니라 운영자가 등록한 ACTIVE 기기다(POL-031, docs/features/offline-gate.md §6.1).
- **칸은 거친 검사다**: 이 칸은 서비스 가드의 처리기 역할(§5.2)의 원본이다. 게이트웨이는 2026-10-31부터 역할을 보지 않는다(ADR-0172). 본인·테넌트·배정·상태·시간과 '파트너 계정만'·'commander 계정 밖'·'요청자 제외' 같은 대상 조건은 칸에 적지 않고 서비스가 본다(§3, §6, §6.1).
- **자기 세션 작업**: 로그아웃, 액세스 토큰 갱신, 비밀번호 바꾸기는 그 게이트웨이의 모든 역할이다(관제는 다섯, 파트너는 둘).
- **값을 고르는 기준**: 작업의 security와 게이트웨이(guidelines §10의 경로 접두사), docs/planning/03 §3의 기능 행, 기능 문서의 권한 문장에서 읽는다. 정본이 그 일을 누가 하는지 말하지 않는 작업은 가장 좁은 역할로 두고, 작업 설명에 '허용 역할 [가정]'과 그렇게 둔 까닭을 적는다.
- **운영 결제 도구(2026-12-18, 소유자 결정 D18-2, ADR-0477)**: 새 역할 값은 만들지 않는다. 결제사 원문 단건 조회·환불 재전송 요청·원장 정리 요청 경로는 `[operator, commander]`이고 `cs_agent`·`cs_lead`·`viewer`는 403이다. 승인·반려는 기존 `commander`/`cs_lead` 컨트롤러 가드를 지나되 ops-svc 도메인이 `commander`만·요청자 아님을 보고 `cs_lead`는 403 `approval-role-required`로 거절한다. 승인 업무 목록·상세의 결제 도구 승인은 요청자와 `commander`만 보고 다른 operator·`cs_*`·viewer에게는 목록에서 빠지고 상세는 404다.
- **세는 값**: 작업 수와 값마다 단 작업 수는 doc-check `roles` 정보 줄이 낸다. 이 문서에 손으로 적지 않는다(guidelines §12 '자기 서술성 점검'과 같다).
- 게이트웨이 정책 파일(Envoy Gateway `SecurityPolicy`)과 서비스 가드 시험을 이 칸에서 만드는 생성기는 권한 표 구현(wbs 3.6.1)에서 만든다. 그 전에는 사람이 이 칸과 정책 파일을 맞춘다.
- **부정 거래 조사 경로(2026-10-31 대조, ADR-0171)**: openapi 태그 `investigations`의 작업은 모두 `[commander, cs_lead]`이고, 연구 갈래 내보내기(`/v1/ops/research-exports`, `…/{exportId}`)는 `[commander]`, 팬의 `GET /v1/fraud-appeal-requests`는 `[fan]`, 기획사 보고 `GET /v1/partner/events/{eventId}/fraud-report`는 `[partner_admin, partner_member]`(조사관 지정을 보지 않고 테넌트만 보며, 회차 집계만 준다. 2026-10-31 FRN-070), 승인 업무 상세는 기존대로 `[operator, commander, cs_agent, cs_lead]`다. 조사관·가명정보 취급자 지정과 '요청자가 아니고 가명정보 취급자가 아닌 commander'는 칸에 적지 않고 ops-svc가 본다(위 '칸은 거친 검사다'). 그래서 지정 없는 commander·`cs_lead`는 게이트웨이를 지나 ops-svc에서 403을 받는다. 2026-10-31 doc-check `roles` 검사는 이 작업들을 포함해 오류 0이다.
- **인가에 걸린 새 오류 type(2026-10-31, ADR-0171)**: `type` URI의 마지막 경로다(docs/api/guidelines.md §2). 상태 조건의 409·410은 §3.5 '승인 업무'(`fraud-summary-not-viewed`)·'부정 예매 사건' 행에, 칸 한도의 422(`restriction-too-long`)는 §4.2에 있다. 아래 표의 마지막 세 줄은 2026-10-31 ADR-0173로 더했다(추천 적용 2026-10-31, ADR-0173 결정 2·8).

| type | 상태 | 뜻 | 남기는 곳 |
| --- | --- | --- | --- |
| `investigator-required` | 403 | 조사 경로를 부른 계정에 살아 있는 `FRAUD_INVESTIGATOR` 지정이 없다(identity-svc가 답하지 않아도 같다) | 감사 기록, 관리 계정 접속기록(권한 밖 시도, 점검 규칙 `OUT_OF_SCOPE`) |
| `pseudonym-handler-required` | 403 | 연구 갈래 내보내기를 부른 commander에게 `PSEUDONYM_HANDLER` 지정이 없다 | 감사 기록(SCR-031 '명단 다운로드 기록'과 같은 표) |
| `fraud-approver-ineligible` | 403 | `FRAUD_ACTION`을 가명정보 취급자 지정이 있는 commander가 승인·반려하려 했다 | 감사 기록, 승인 업무 기록 |
| `designation-target-not-eligible` | 422 | 조사관 지정 대상이 commander·`cs_lead`가 아니다 | 권한 부여 내역(거절) |
| `designation-conflict` | 409 | 조사관과 가명정보 취급자를 한 계정에 함께 두려 했다 | 권한 부여 내역(거절) |
| `transfer-locked` | 409 | 부정 예매 양도 잠금이 걸린 티켓의 양도 요청. 돌려주기는 막지 않는다(2026-10-31 ADR-0173 결정 3) | 티켓 사건 기록 |
| `priority-grant-not-found` | 404 | 세션 계정의 살아 있는 우선 구매 권리가 아니다(남의 권리, 만료, 거둔 권리를 가리지 않는다) | 보안 이벤트(거절, §2 7) |
| `pseudonymization-review-pending` | 403 | 가명정보 취급자가 연구 갈래 내보내기를 불렀지만 가명처리 적정성 검토 결과서가 아직 승인되지 않았다 | 감사 기록(`pseudonym-handler-required`와 같은 표) |
| `approval-reason-required` | 422 | `FRAUD_ACTION`을 승인·반려하면서 자기 판단 이유(`reason`)를 적지 않았다 | 승인 업무 기록(거절) |
| `approval-scope-invalid` | 422 | 승인 본문의 뺀 계정·표가 그 요청 범위 밖이거나, 범위를 모두 뺐다 | 승인 업무 기록(거절) |

## 6. 재인증·2인 승인과의 묶음

| 작업 | 기능 권한의 정본 | 재인증 요소 | 승인 | 서버가 보는 것 |
| --- | --- | --- | --- | --- |
| 위험 운영 명령(2인 명령, 명령 3 판매 일시정지, 명령 11 자동화 정지와 그 재개) | POL-021 B, docs/planning/03 §1.1 | 비밀번호·TOTP·패스키 | 명령마다 1인·2인(멈춤은 1인, 재개는 2인, ADR-0095) | ops-svc: 지금 역할, 요청자 ≠ 승인자, 재인증 요소 |
| 회차 규모 올리기의 간격 예외(`intervalException=true`, 추천 적용 2026-12-16) | ADR-0078 결정 1, openapi `createOpsEventScaleChange` | 비밀번호·TOTP·패스키(작업 묶음은 운영 명령 `OPS_COMMAND`) | 1인. commander만, 사유 필수. 간격 예외가 아닌 올리기는 재인증이 없다 | core-svc: 지금 역할, 재인증 토큰의 계정·세션·작업 묶음·요소와 한 번 쓰기. 없거나 틀리면 403 `reauth-required`, 확인기 장애는 503 `reauth-unavailable`이다. ops-svc 운영 명령 `SCALE_CHANGE`는 재인증 토큰을 나르지 않으므로 간격 예외를 실행하지 못한다(core-svc가 거절하고 명령은 FAILED) |
| 승인 업무(환불·면제·양도 회수·지급 묶음·수기 조정·판매 중지와 재개 등) | POL-038, transfer-refund §3.2 | 실행 직전 관리 계정 재인증. commander가 하는 승인·실행은 비밀번호·TOTP·패스키, cs_lead가 하는 승인·실행은 비밀번호·TOTP다(cs_lead는 패스키 등록 의무가 없다, POL-020. 추천 적용 2026-10-30, docs/design/d5 SCR-046 '패스키 확인' 행도 commander 승인에만 둔다) | 1인·2인(금액·횟수·종류로 서버가 판정) | ops-svc: 필요한 승인자 역할, 요청자 ≠ 승인자, 만료 다시 판정 |
| 운영 결제 도구(결제사 원문 단건 조회, 안 나간 환불 재전송, 어긋난 원장 정리, 소유자 결정 D18-2, 2026-12-18) | docs/features/payment.md §4.1, ADR-0477, openapi 결제 도구 작업 셋 | 원문 조회는 재인증 없음. 재전송·원장 정리는 승인자 commander가 `X-Reauth-Token`(act `APPROVAL`, 비밀번호·TOTP·패스키, `JwksApprovalVerifier`가 패스키 포함 강제)로 실행 직전 재인증 | 원문 조회 1인(`operator`·`commander`). 재전송·원장 정리는 2인: `operator`·`commander`가 사유·`Idempotency-Key`로 요청하고 요청자가 아닌 다른 `commander` 1인이 승인·반려. 만료·철회 없음, 반려는 승인 전만 | ops-svc: 원문 조회·요청 역할, 승인자 commander·요청자≠승인자(DB `approval_vote` CHECK), 다시 인증한 토큰의 계정·세션·작업 묶음, 같은 취소 행 열린 요청 중복 409, 감사 체인 기록과 열람 감사 실패 시 닫힘, 결제 도구 승인 가시성(요청자·commander만). payment-svc: 원장 정리 때 ops 내부 승인 사실(종류·대상·금액·시도·`EXECUTING`·2인)을 다시 대조. 내부 경로는 공유 토큰과 호출자 머리(`ops-svc`), `cs_*`·viewer 403/404 |
| 권한·역할 변경, 관리 계정 초대·삭제·지정 | docs/planning/03 §3 | 비밀번호·TOTP·패스키 | commander 역할의 부여·회수는 2인 | identity: 요청자 역할, 대상 역할, 자기 자신이 아님, 파트너사의 마지막 관리자를 지킨다(I-T44). 경로와 경로별 규칙은 아래 '관리 계정 관리 경로' 표다 |
| 정산 계좌 변경 | docs/planning/03 §3 정산 계좌 변경 행 | 비밀번호·TOTP·패스키 | 1인. 예금주가 판매자와 같아야 하고, 바꾼 뒤 3영업일 지급 보류 | 그 요청을 받는 서비스: `partner_admin`, 테넌트, 재인증 요소 |
| 수사기관 제공 자료의 추출·제출(소유자 결정 2026-10-30, open-items 68번) | docs/planning/03 §3 신고기관·수사기관 요청 처리 행 | 요청·승인 모두 비밀번호·TOTP·패스키(위험 운영 명령과 같다). 작업 묶음 `act`는 따로 둔 '수사기관 자료'다. 처음에는 '승인 업무'를 함께 쓰는 임시 값이었으나, 환불 승인용 토큰을 자료 추출 승인에 쓰지 못하게 나눴다(추천 적용 2026-10-30, identity §3 '재인증 토큰의 묶음') | 2인: operator 이상이 요청하고 요청자가 아닌 commander가 승인한다. 승인 대기 24시간 [가정](제출 기한이 더 이르면 그때) | ops-svc: 지금 역할, 요청자 ≠ 승인자(`data_request_approval` 검사 제약), 재인증 요소, 고른 범위가 요청서 범위 안인지, 제출 기록의 SHA-256이 승인 때 만든 파일과 같은지 |
| 예매자 명단 내려받기 | docs/planning/03 §3, FR-027 | 비밀번호·TOTP·패스키 | 1인. 사유 필수 | `partner_admin`, 테넌트, 재인증 요소, 사유·건수 기록 |
| 부정 예매 조치 승인(`FRAUD_ACTION`: 표 취소, 이용 제한 걸기·풀기, 2026-10-31) | POL-038 ⑪, docs/planning/03 §3 '부정 예매 조치' 행 | 승인 직전 비밀번호·TOTP·패스키(작업 묶음 '승인 업무'). 승인자는 commander만이라 패스키가 늘 붙는다 | 2인: 지정 조사관이 요청하고, 요청자가 아니고 가명정보 취급자 지정이 없으며 90일 안에 거둔 적도 없는 commander가 승인한다 | ops-svc: 승인하는 때의 DB 역할, 요청자 ≠ 승인자, 캐시 없이 바로 본 승인자의 지정과 거둔 기록(답이 없으면 403, §3.7), 사건 상태, 만료 다시 판정(표 취소는 취소 마감 시각). 승인자의 실질 관여(추천 적용 2026-10-31, ADR-0173 결정 2): 그 승인자가 사건 요약이 실린 상세를 연 기록(없으면 409 `fraud-summary-not-viewed`), 자기 판단 이유(없으면 422 `approval-reason-required`, 반려도 같다), 범위 줄이기는 요청 범위 안의 계정·표만(밖이거나 다 빼면 422 `approval-scope-invalid`. 뺀 계정·표는 그 요청에서 반려된 것으로 보아, 다른 열린 조치 요청이 없으면 그 계정의 양도 잠금을 푼다). 한 번 부를 때 승인 업무 하나만 받고, 여러 사건을 한꺼번에 승인하는 경로·화면 기능은 두지 않는다 |
| 부정 거래 조사의 조회·소명 요청·조치 요청·외부 게시물 등록·증거 묶음 만들기·내보내기(2026-10-31) | docs/planning/03 §3 '부정 거래 조사'·'증거 묶음 보존·내보내기' 행 | 없음(아래 '증거 내보내기에 재인증을 두지 않는 까닭') | 1인. 내보내기는 사유 필수. 개인에게 불이익을 주는 조치는 위 행의 2인 승인을 거친다 | ops-svc: 조사관 지정, 사건 상태, 사유, 기관 제출이면 자료 요청의 상태(APPROVED)·회차·범위. 내보내기 양식은 기관 제출 `AUTHORITY`, 기획사 보고 `PROMOTER`, 고소·고발용 `COMPLAINT`(개인정보 칸이 없는 요약, 관리 연속성 기록 `EXPORTED`, 추천 적용 2026-10-31, ADR-0173 결정 6) 셋이다 |
| 분쟁·수사로 건 증거 보존의 끝(2026-10-31) | docs/features/forensic-replay.md §6.7.6 | 요청은 없음, 확인은 비밀번호·TOTP·패스키(작업 묶음 '승인 업무') | 2인: 조사관이 근거를 적어 요청하고(`POST /v1/ops/evidence-bundles/{bundleId}/hold-end-requests`), 요청자가 아닌 commander가 확인한다(`…/hold-end-confirmations`). 확인해야 `hold_ended_at`이 기록되고 파기 시계가 돈다 | ops-svc: 요청자 ≠ 확인자, 확인자의 DB 역할 commander, 기다리는 요청이 있는지, 보존 이유가 DISPUTE·INVESTIGATION인지(추천 적용 2026-10-31, ADR-0171) |
| 팬 민감 작업(POL-019 목록) | 본인 | 소셜 제공자 재인증(강도는 '확인됨'·'요청만 함', identity §7.1) | — | 받는 서비스: 재인증 토큰. 양도 요청과 환급·배상 계좌 입력은 '확인됨'을 낼 수 있는 제공자로 먼저 |

- 재인증 토큰은 5분 동안 한 번 쓴다(`typ` reauth+jwt, `X-Reauth-Token`, docs/api/guidelines.md §7). 패스키가 필요한 작업에 `factors`에 passkey가 없으면 403 `reauth-required`다(identity §6, I-T53).
- **재인증 토큰을 세션과 작업 묶음에 묶는다(추천 적용 2026-10-30)**: 토큰에 그 세션(`sid`)과 작업 묶음 `act`(운영 명령, 승인 업무, 권한 변경, 정산 계좌, 명단 내려받기, 수사기관 자료, 팬 민감 작업. '수사기관 자료'는 2026-10-30에 더했다)을 싣는다. 받는 서비스는 요청의 세션·작업 묶음과 같은지 본다. 정산 계좌를 바꾸려고 받은 토큰을 5분 안에 명단 내려받기에 쓰지 못하게 하려는 것이다. identity §3('재인증 토큰의 묶음')·§6('위험 운영 명령 재인증')에 2026-10-30 더했다.
- **작업 묶음 `act`의 값(추천 적용 2026-11-03, BUILD_ORDER PRF-020)**: 운영 명령 `OPS_COMMAND`, 승인 업무 `APPROVAL`, 권한 변경 `PERMISSION_CHANGE`, 정산 계좌 `PAYOUT_ACCOUNT`, 명단 내려받기 `BOOKER_EXPORT`, 수사기관 자료 `AUTHORITY_DATA`, 팬 민감 작업 `FAN_SENSITIVE`·`FAN_HIGH_RISK`다. 팬 민감 작업은 둘로 나눈다: 양도 요청과 환급·배상 계좌 입력은 `FAN_HIGH_RISK`이고(그 API는 이 값만 받는다), 그 밖의 POL-019 작업은 `FAN_SENSITIVE`다. 예매 취소는 본문에 환급 계좌가 없으면 `FAN_SENSITIVE`만, 있으면 환급 계좌 입력이라 `FAN_HIGH_RISK`만 받는다(추천 적용, 2026-11-18, docs/features/transfer-refund.md §3.1 '팬 취소의 재인증 확인'). `FAN_HIGH_RISK`는 '요청만 함' 재인증이고 로그인 판정이 `CHALLENGE`·`UNKNOWN`이면 본인확인 재통과 뒤에만 나온다(docs/features/identity.md §7.1). **구현(2026-11-20, BAT-045)**: ops-svc가 관리 재인증 토큰의 `OPS_COMMAND`(위험 명령 접수·승인·재시도), `PERMISSION_CHANGE`(관리 계정 초대·역할·재초대·삭제·지정·지정 거두기), `APPROVAL`(지급·역할 변경 승인)을 확인하고 `factors`에 passkey가 있는지 본다. 없거나 틀리면 403 `reauth-required`, 확인기·jti 저장소 장애는 503 `reauth-unavailable`이다.
- **받는 쪽 작업 `op`의 값(추천 적용, 2026-11-18, 소유자 결정 OPEN[50] (나), ADR-0293)**: 팬 재인증 토큰에는 `act`와 함께 그 토큰을 받을 작업 `op` 하나를 싣는다. 값 하나는 받는 API 작업 하나이고, 한 API가 본문에 따라 `act`가 갈리면(예매 취소의 환급 계좌) 둘로 나눈다. 웹은 재인증 시작 `POST /reauth/{provider}`의 `purpose`에 아래 '웹 `purpose`' 값을 싣고(이 밖의 값은 400), identity는 그 작업을 `op`로, 표의 `act`를 `act`로 싣는다. 받는 서비스는 요청의 작업으로 기대 `op`·`act`를 정하고(토큰에서 읽지 않는다) 둘 다 같아야 받는다. 없거나 다르면 403 `reauth-required`다. 이음 기간은 없다. `jti` 한 번 쓰기는 지금처럼 받는 서비스 안에서이고, 토큰 하나가 한 받는 곳에서만 쓰이므로 그것으로 충분하다(BAT-415-reauth 리뷰 RV-01). 관리 재인증 토큰에는 `op`가 없다(지금 관리 작업 묶음마다 받는 서비스가 하나다).

  | `op` | `act` | 받는 서비스 | 받는 작업 | 웹 `purpose` |
  | --- | --- | --- | --- | --- |
  | `ACCOUNT_WITHDRAW` | `FAN_SENSITIVE` | identity-svc | `DELETE /v1/identity/account` | `account-withdraw` |
  | `SESSION_END` | `FAN_SENSITIVE` | identity-svc | `DELETE /v1/identity/sessions/{sessionId}` | `session-end` |
  | `SCANNER_SESSION_END` | `FAN_SENSITIVE` | identity-svc | `DELETE /v1/identity/scanner-sessions/{sessionId}` | 없음(스태프 호스트의 재인증만, 토큰은 `aud=staff`, ADR-0541) |
  | `LOGIN_METHOD_ADD` | `FAN_SENSITIVE` | identity-svc | 웹 앱 서버 `POST /link/{provider}` 뒤 identity 제공자 잇기 | `login-method-add` |
  | `LOGIN_METHOD_REMOVE` | `FAN_SENSITIVE` | identity-svc | `DELETE /v1/identity/providers/{provider}` | `login-method-remove` |
  | `ACCOUNT_MERGE` | `FAN_SENSITIVE` | identity-svc | `POST /v1/identity/merge-proposals/{proposalId}/confirmation` | `account-merge` |
  | `CONTACT_CHANGE` | `FAN_SENSITIVE` | identity-svc | `PATCH /v1/identity/profile`(휴대폰 번호를 바꿀 때) | `contact-change` |
  | `TICKET_CANCEL` | `FAN_SENSITIVE` | purchase-svc | `POST /v1/tickets/{ticketId}/cancellation`(본문에 환급 계좌 없음) | `ticket-cancel` |
  | `TICKET_CANCEL_REFUND_ACCOUNT` | `FAN_HIGH_RISK` | purchase-svc | 같은 API(본문에 `refundAccount` 있음) | `ticket-cancel-refund-account` |
  | `DEVICE_KEY_ISSUE` | `FAN_SENSITIVE` | ticket-svc | `POST /v1/tickets/{ticketId}/device-keys`(재발급, 입장 시작 뒤 등록) | `device-key-issue` |
  | `TICKET_RETURN` | `FAN_SENSITIVE` | ticket-svc | `POST /v1/tickets/{ticketId}/returns` | `ticket-return` |
  | `TRANSFER_REQUEST` | `FAN_HIGH_RISK` | ticket-svc | `POST /v1/tickets/{ticketId}/transfers` | `transfer-request` |
  | `REFUND_ACCOUNT` | `FAN_HIGH_RISK` | payment-svc | `POST /v1/cancellations/{cancellationId}/account` | `refund-account` |
  | `COMPENSATION_ACCOUNT` | `FAN_HIGH_RISK` | payment-svc | `POST /v1/compensations/{compensationId}/account` | `compensation-account` |
  | `SHOP_CANCEL_REFUND_ACCOUNT` | `FAN_HIGH_RISK` | core-svc | `POST /v1/shop/orders/{orderId}/cancellations`(본문에 환급 계좌 있음), `POST /v1/shop/orders/{orderId}/cancellations/{cancellationId}/account`(지연 환급 계좌 다시 받기, BAT-425) | `shop-cancel-refund-account` |

  - 2026-11-18에 받는 쪽이 있는 것은 identity 다섯(`SCANNER_SESSION_END`·`CONTACT_CHANGE` 밖)과 purchase-svc 둘이다. 2026-11-23에 `SCANNER_SESSION_END`의 받는 쪽(identity-svc 내 스캐너 세션 끝내기)이 생겨 identity는 여섯(`CONTACT_CHANGE` 밖)이다(BUILD_ORDER F-05-7, ADR-0362 결정 6). 나머지는 받는 쪽을 만드는 단계가 이 값으로 확인한다. 새 받는 작업이 생기면 이 표에 줄을 더한다. 운영 중에 값을 더할 때의 배포 차례는 identity → 웹 앱 서버 → 받는 서비스다(ADR-0293 결정 6). 시험은 I-T85와 R-T39 ⑧이다.
- **계정 보안 설정 `ACCOUNT_SECURITY`(추천 적용 2026-11-05, BUILD_ORDER BOT-122, ADR-0206)**: 관리 계정이 자기 패스키를 등록하거나 지울 때 쓰는 묶음이다. 받는 쪽은 identity다. 토큰의 `factors`에 password·totp가 있어야 하고, 그 계정에 패스키가 이미 있으면 passkey도 있어야 한다. 비밀번호·TOTP만 가로챈 사람이 자기 패스키를 더하지 못하게 하려는 것이다. 관리 재인증 토큰은 identity의 `POST /v1/partner/auth/reauthentications`·`POST /v1/ops/auth/reauthentications`가 준다. 파트너 콘솔은 `PAYOUT_ACCOUNT`·`BOOKER_EXPORT`·`ACCOUNT_SECURITY`만, 관제 콘솔은 `OPS_COMMAND`·`APPROVAL`·`PERMISSION_CHANGE`·`AUTHORITY_DATA`·`ACCOUNT_SECURITY`만 받는다. identity는 확인한 요소만 `factors`에 싣고, 그 작업에 패스키가 필요한지는 위 표대로 받는 서비스가 본다(docs/features/identity.md §6 '관리 계정 패스키의 첫 구현'). 2026-11-27 F-07-13은 이 묶음을 파트너 내 계정의 인증 앱 다시 등록(`POST /v1/partner/auth/totp-enrollments`·`…/totp-confirmations`)·복구 코드 다시 만들기(`POST …/recovery-codes`)·기기 끊기(`DELETE …/sessions/{sessionId}`)에도 쓴다. 셋 다 같은 세션·jti 한 번·패스키 요소 규칙을 지킨다.
- **증거 내보내기에 재인증을 두지 않는 까닭(추천 적용 2026-10-31, ADR-0171)**: 기관 제출(`AUTHORITY`)의 결과는 밖으로 나가는 파일이 아니라 접수된 자료 요청에 붙는 제출 파일이다. 그 요청은 요청자가 아닌 commander가 패스키까지 재인증해 추출을 승인한 상태(APPROVED)여야 받고, 담는 범위는 그 승인 범위와 겹치는 부분뿐이다. 파일을 실제로 밖으로 꺼내는 내려받기와 제출 기록은 지금의 FR-034 경로와 권한이 지킨다(§6 '수사기관 제공 자료의 추출·제출' 행). 기획사 보고(`PROMOTER`)는 5건 [가정] 미만 칸을 합친 회차 집계라 사람 단위 정보가 없다. 고소·고발용(`COMPLAINT`)은 계정 ID·실명·연락처·IP·결제 정보·연계정보·묶음의 다른 계정이 없는 요약이다. 되판 정황으로 이미 공개된 게시물의 주소·게시 시각·캡처 해시만 담는다(추천 적용 2026-10-31, ADR-0173 결정 6). 셋 다 사유를 받고 관리 연속성 기록·관리 계정 접속기록에 남으며, 하루 20회 [가정]를 넘으면 막고 하루 5건 [가정]을 넘으면 점검 목록에 오른다(internal-management-plan.md §4.2). 원문 IP가 든 증거 묶음 파일(`records/*.arrow`)을 사람이 직접 내려받는 경로를 새로 만들면, 그 경로에는 작업 묶음 '수사기관 자료'의 패스키 재인증을 붙이고 패스키 등록 의무가 있는 commander만 부르게 한다.
- identity는 재인증 토큰을 줄 때 DB의 지금 역할과 잠금 상태를 다시 본다. 역할을 거둔 직후나 보호 잠금 중에는 토큰을 주지 않는다(auth-controls.md §3.2).
- 2인 승인의 두 사람은 서로 다른 관리 계정이고 둘 다 재인증한다. 승인자의 역할은 승인하는 때의 DB 역할로 본다.

### 6.1 관리 계정 관리 경로(소유자 결정 2026-10-30, open-items 73번)

SCR-064의 일을 docs/api/openapi.yaml 경로에 이은 표다. 경로를 둔 것은 소유자 결정이고, 경로 모양과 칸의 규칙은 docs/planning/03 §3 '파트너 계정 초대·역할 변경·잠금 해제' 행과 '관리 계정(운영자·CS)' 행을 옮겨 정한 것이다(추천 적용 2026-10-30). 관제 경로는 gw-ops → ops-svc가 받고, ops-svc가 역할·재인증을 보고 감사 기록을 남긴 뒤 identity-svc `AdminAccountService`를 부른다. 허용 역할은 openapi 작업마다 `x-peaket-roles`로 적었다(open-items 71번의 확장 칸, 값은 §5.5). 아래에서 '패스키까지'는 비밀번호·TOTP·패스키를 거친 재인증 토큰이고 작업 묶음 `act`는 권한 변경이다.

| 경로 | 허용 역할 | 서비스가 보는 대상 조건 | 재인증 | 2인 승인 | 감사 기록 |
| --- | --- | --- | --- | --- | --- |
| `GET /v1/ops/admin-accounts`, `GET /v1/ops/admin-accounts/{adminAccountId}`, `GET /v1/ops/admin-accounts/{adminAccountId}/permission-changes` | operator, commander | 테넌트를 가리지 않는다(§3.3 관제 역할). 이메일은 가린 값만 | 없음 | — | 접속기록 |
| `POST /v1/ops/admin-accounts`(초대) | operator, commander | operator는 파트너 역할만, commander는 파트너 역할과 viewer·operator·cs_agent·cs_lead. commander로는 초대하지 않는다. 파트너사에 활성이거나 초대 중인 partner_admin이 없으면 partner_admin으로만 | 패스키까지 | — | 권한 부여 내역(3년) |
| `PUT /v1/ops/admin-accounts/{adminAccountId}/role` | operator, commander | operator는 partner_admin·partner_member 사이만, commander는 관제 역할 사이도. 자기 자신이 아님, 마지막 활성 partner_admin을 낮추지 않음, 파트너 역할과 관제 역할 사이는 바꾸지 않음. `If-Match` 필수(guidelines §12) | 패스키까지 | commander가 되거나 commander에서 바뀌면 2인(승인 업무 `COMMANDER_ROLE_CHANGE`, POL-038 ⑨). 그 밖은 1인 | 권한 변경 내역(3년) |
| `POST /v1/ops/admin-accounts/{adminAccountId}/invitation`(재초대) | operator, commander | 파트너 계정은 operator 이상, 운영자·CS 계정은 commander(auth-controls.md §3.2). 자기 자신이 아님. 까닭(재발송·보호 잠금·분실)이 지금 상태와 맞아야 함 | 패스키까지 | — | 권한 부여 내역(3년) |
| `POST /v1/ops/admin-accounts/{adminAccountId}/removal`(삭제) | operator, commander | operator는 파트너 계정만, commander는 commander 계정 밖 모두. 자기 자신이 아님, 마지막 활성 partner_admin이 아님. 대상 상태는 지우지 않은 계정 모두다(초대 중·초대 만료·시간 잠금·보호 잠금 포함, docs/planning/03 §2.7 A9·A13~A16, 추천 적용 2026-10-30) | 패스키까지 | commander 계정은 먼저 역할 변경(2인)으로 commander가 아니게 한 뒤 지운다 | 권한 말소 내역(3년) |
| `POST /v1/ops/admin-accounts/{adminAccountId}/designations`, `DELETE /v1/ops/admin-accounts/{adminAccountId}/designations/{kind}` | commander | 대상은 활성 commander(§3.7). 부정 거래 조사관(`FRAUD_INVESTIGATOR`)만 활성 `cs_lead`에게도 준다(그 밖의 역할은 422 `designation-target-not-eligible`). 조사관과 가명정보 취급자는 한 계정에 함께 두지 않는다(409 `designation-conflict`, 2026-10-31). 지정은 자기 자신에게 하지 못하고, 거두기는 자기 지정도 된다(권한을 줄이는 쪽) | 패스키까지 | — | 권한 부여·말소 내역(3년) |
| `DELETE /v1/ops/admin-accounts/{adminAccountId}/sessions`, `DELETE /v1/ops/admin-accounts/{adminAccountId}/sessions/{sessionId}` | operator, commander | 모든 관리 계정 | 없음(끊는 쪽의 안전 조치, 휴대폰에서도 한다) | — | 운영 감사 기록 |
| `GET /v1/partner/team-accounts` | partner_admin | 자기 테넌트(요청 테넌트)의 계정만(§3.3) | 없음 | — | 접속기록 |

- **identity도 한 번 더 본다(추천 적용 2026-10-30)**: ops-svc는 요청마다 `GetAdminAuthz`로 받은 역할로 먼저 거르고(ADR-0172), identity-svc는 요청자의 지금 역할을 DB로 다시 본 뒤 위 '대상 조건'을 지킨다. 권한을 넓힐 수 있는 변경이라 캐시에 남은 옛 역할(최대 5초 [가정])로도 통과하지 않게 하려는 것이다(§5.4의 남는 틈). 끊는 쪽인 세션 강제 종료는 ops-svc만 본다(identity.proto `AdminSessionService`).
- **구현 상태(2026-11-20, BAT-045 BOT-152, ADR-0322)**: 위 표의 ops-svc 경로 가운데 초대·목록·상세·역할 변경·재초대·삭제·지정·지정 거두기·세션 강제 종료·권한 변경 내역·`GET /v1/ops/auth/sessions/me`가 구현됐다. 역할 변경·재초대·삭제·지정·지정 거두기는 `X-Reauth-Token`(act `PERMISSION_CHANGE`, `factors`에 passkey)을 먼저 보고, 감사 체인에 `REQUESTED`→`SUCCEEDED`/`FAILED`를 남긴다. commander 역할 변경은 `COMMANDER_ROLE_CHANGE` 승인 업무를 만들고 202로 답하며, 요청자가 아닌 commander가 act `APPROVAL`·패스키로 승인해야 identity `ChangeAdminRole`을 부른다. 세션 강제 종료는 identity `AdminSessionService.TerminateAdminSessions`가 `request_id` 멱등으로 처리하고 `ADMIN_FORCE` 사건을 낸다. **2026-12-02 F-09-6**: 관리 계정 초대 수락 서버 경로(`/v1/{partner,ops}/auth/invitation-*` 14개)가 구현됐다(위 §6 '관리 계정 초대 수락의 첫 구현', 실제 PostgreSQL 통합 시험 포함). SCR-064 화면과 콘솔 세션 표시는 아직 없어서 BOT-152 줄을 '끝'으로 체크하지 않는다.
- **동시 수정**: `If-Match`는 PUT인 역할 변경만 받는다(guidelines §12). 상태를 바꾸는 POST·DELETE(재초대, 삭제, 지정)는 서버가 지금 상태로 다시 판정해 맞지 않으면 409를 낸다.
- **바뀐 권한의 반영**: 역할 변경·삭제·재초대는 그 계정의 모든 세션을 끝낸다(§5.4). 지정은 토큰에 싣지 않아 ops-svc의 지정 확인 캐시(5초 [가정]) 안에 반영된다(§3.1).
- 시험은 AZ-T14와 identity I-T59~I-T61이다.
- **구현 상태(2026-11-05, BUILD_ORDER BOT-150·151·160)**: identity 쪽(요청자 역할 다시 보기, 위 '대상 조건', 결과 값, 세션 끝내기, 지정의 함께 두지 않음·90일 냉각, 역할 변경·삭제 때 지정 거두기, `GetAdminDesignations`)은 gRPC `AdminAccountService`·`AdminDesignationService`로 있다(docs/features/identity.md §6). 지정 거두기는 자기 지정도 된다(권한을 줄이는 쪽). 이 표의 관제 REST·재인증·감사 기록·2인 승인과 `GET /v1/ops/auth/sessions/me`는 ops-svc가 생긴 뒤 BOT-152가 잇는다. `GET /v1/partner/team-accounts`는 identity가 바로 낸다(커서는 계정 ID 없는 불투명 값).

## 7. 테스트 포인트

ASVS 태그(`[ASVS v5.0.0-8.x.y]`)를 붙여 CI(코드를 올릴 때마다 자동으로 검사하고 빌드하는 과정)에서 돌린다. 테넌트 시험은 파트너 A·B 두 테넌트와 각자의 `partner_admin`·`partner_member` 계정을 만든 시험 데이터로 한다. 기능별 시험(I-T19 토큰 대상, I-T25 현장 책임자, I-T44 파트너 역할, J-T10 정산서 테넌트, A-T13 실버 지정)은 각 문서에 그대로 두고, 아래는 여러 기능에 걸친 시험이다.

| # | 테스트 시나리오 | 합격 판정 기준 | 연결 요구사항 |
| --- | --- | --- | --- |
| AZ-T1 | 기본 거부: ① 허용 규칙이 없는 시험용 경로를 각 게이트웨이에 더한다 ② 허용 역할을 적지 않은 처리기를 가진 서비스를 띄운다 ③ openapi 작업 하나에서 허용 역할 칸을 지운다 ④ 작업 하나에 §5.5 표에 없는 역할 값을 단다 ⑤ 팬 쿠키만 받는 작업에 `operator`를 단다 | ①은 그 경로가 막힌다 ②는 서비스가 시작하지 않는다 ③④⑤는 doc-check `roles` 오류다(§5.5) | NFR-016, ASVS 8.1.1·8.2.1 |
| AZ-T2 | 테넌트를 넘는 읽기: A의 관리자·실무자 토큰으로 B의 공연·회차·좌석맵 배치본·공연 이미지·현장 스태프 배정·스캐너 기기·정산서·미수금·상품·굿즈 주문·웹훅·판매 요약·예매자 명단을 ID로 조회하고, 같은 종류의 목록을 조회한다 | ID 조회는 모두 404이고 없는 ID와 본문이 같다. 목록에 B의 행이 0건이다. 거절이 보안 이벤트로 남는다 | FR-021, FR-026, FR-027, ASVS 8.2.2·8.4.1 |
| AZ-T3 | 테넌트를 넘는 쓰기: 같은 B의 ID로 고치기·지우기·회차 취소 요청·판매 승인 요청·현장 스태프 초대·기기 배치·정산 이의·웹훅 비밀 재발급을 부른다 | 모두 404이고 B의 데이터와 감사 기록에 변화가 0건이다 | FR-021, FR-046, ASVS 8.4.1 |
| AZ-T4 | 테넌트 값 꾸미기: A의 토큰에 본문·쿼리의 `promoterId`=B를 넣고, 바깥에서 `X-Tenant-Id: B`와 `X-User-Role: commander`를 붙여 보낸다 | 게이트웨이가 바깥 헤더를 지운다. 역할과 테넌트는 서비스가 요청마다 identity에서 받은 값만 쓴다(ADR-0172). 본문의 테넌트 칸은 400이다. 모든 결과가 A의 범위 안이다 | FR-021, ASVS 8.2.2·4.1.3 |
| AZ-T5 | DB 깊이 방어: 시험용으로 테넌트 조건을 뺀 조회를 파트너 전용 DB 사용자로 실행한다. `SET LOCAL app.tenant_id` 없이도 실행한다 | 첫째는 A의 행만, 둘째는 0건이다. 팬·관제 사용자와 일괄 작업 사용자는 정책대로 본다. 앱 사용자가 표 소유자가 아니고 `BYPASSRLS`가 없다 | FR-021, ASVS 8.4.1 |
| AZ-T6 | 본인 데이터: 팬 A로 팬 B의 주문·티켓·양도 요청·문의·본인확인 결과·로그인 세션을 조회하고, B의 공개 후기를 고친다. 병합한 대표 계정으로 흡수 계정의 주문을 조회한다 | 비공개 자원은 404, 후기 고치기는 403이다. 대표 계정에는 흡수 계정 주문이 보인다 | FR-017, FR-048, ASVS 8.2.2 |
| AZ-T7 | 상태·시간: 판매 승인 전 공연을 다른 파트너와 팬이 조회한다. 입장 시작 뒤 양도 수락·돌려주기를 한다. 요청 본문에 지난 시각을 넣어 예매 취소를 한다 | 승인 전 공연은 404, 입장 시작 뒤는 409 `ENTRY_STARTED`, 본문의 시각은 무시되고 서버 시각으로 판정한다 | FR-013, FR-052, ASVS 8.1.1 |
| AZ-T8 | 칸: 역할마다 같은 자원을 읽어 §4.1 표와 맞춘다(CS의 팬 조회에 원문 번호, 파트너 응답에 결제사 내부 ID·봇 범주·스태프 이메일, 받는 사람 양도 요청에 결제 금액). 요청 본문에 `status`·`accountId`·`promoterId`를 넣는다 | 표에서 '보이지 않는다'인 칸이 응답에 0건이다. 사유 없는 원문 요청은 거절되고, 사유를 넣은 원문 열람은 접속기록에 남는다. 서버 칸은 400이다 | FR-027, FR-057, ASVS 8.1.2·8.2.3 |
| AZ-T9 | 권한 변경 반영: commander의 역할을 operator로 바꾸고, 바꾸기 직전에 받은 액세스 토큰으로 2인 명령 승인을 부른다. 같은 계정의 다른 세션도 부른다 | 수 초 안에 그 계정의 모든 세션이 401로 거절된다. 그 사이에 받은 재인증 토큰 요청은 DB 역할로 거절된다 | FR-028, ASVS 8.3.1 |
| AZ-T10 | 2인 승인 분리: 요청자가 자기 요청을 승인한다. 같은 사람이 두 번 승인한다. 필요한 역할보다 낮은 역할이 승인한다 | 403, 409(유일 제약), 403이다. 승인 기록에 남은 승인자는 0명이다 | FR-030, FR-058, ASVS 8.2.1 |
| AZ-T11 | 재인증 토큰 묶음: 정산 계좌 변경용으로 받은 재인증 토큰을 명단 내려받기에 쓴다. 세션 A에서 받은 토큰을 세션 B에서 쓴다. 한 토큰을 두 번 쓴다 | 모두 403 `reauth-required`다 | FR-021, FR-027, ASVS 8.3.1 |
| AZ-T12 | 지정: 지정 없는 commander가 분석 실버와 포렌식 2단계 내보내기를 부른다. 접속기록 점검자가 자기 기록을 점검한다. 가명정보 취급자 지정을 거둔 직후 다시 부른다 | 모두 403이다. 지정을 거둔 뒤에는 캐시 시간(5초 [가정]) 안에 막힌다 | FR-064, ASVS 8.2.1 |
| AZ-T13 | 현장 스태프: A 회차 토큰으로 B 회차 목록을, 다른 파트너 기기로 승인을, 유효 시간 밖에 판정을 부른다 | 403이고 판정이 기록되지 않는다(I-T22·I-T23·I-T25와 같은 결과) | FR-046, ASVS 8.2.2·8.4.1 |
| AZ-T14 | 관리 계정 관리(§6.1, 추천 적용 2026-10-30, open-items 73번): ① viewer·cs_agent·cs_lead로 §6.1의 관제 경로를 모두 부른다 ② operator로 운영자·CS 계정의 초대·역할 변경·재초대·삭제와 지정을 부른다 ③ commander가 자기에게 지정하고, 지정 없는 일반 operator 계정에 지정한다 ④ 지정을 거둔 직후 그 계정으로 분석 실버를 부른다 ⑤ 역할을 operator에서 viewer로 바꾸기 직전에 받은 액세스 토큰으로 그 계정이 초대를 부른다 ⑥ A 파트너의 partner_admin 토큰으로 팀 계정 목록을 부르고, partner_member 토큰으로도 부른다 ⑦ 공개가 아닌 새 작업에서 `x-peaket-roles`를 지운다 | ①②는 모두 403이고 대상 계정과 권한 내역에 변화가 0건이다. ③은 403 self-target-forbidden과 422 designation-target-not-commander다. ④는 캐시 시간(5초 [가정]) 안에 403이다(AZ-T12와 같다). ⑤는 세션이 이미 끝나 401이거나, 세션 종료 이벤트가 늦어도 identity-svc가 DB 역할로 다시 봐 거절한다. ⑥은 A의 계정만 나오고 B의 계정이 0건이며 이메일은 가린 값이다. partner_member는 403이다. ⑦은 doc-check `roles` 오류다(§5.5) | FR-021, FR-028, FR-064, ASVS 8.2.1·8.2.2·8.3.1 |
| AZ-T15 | 부정 거래 조사(§3.2·§3.5·§3.7·§4.1, 추천 적용 2026-10-31, ADR-0171): ① 조사관 지정이 있는 `cs_lead` A가 사건을 만들고 조치를 요청한다 ② 지정 없는 `cs_lead` B, 가명정보 취급자 지정이 있는 commander C, 지정이 없는 commander D가 그 승인 업무 상세를 읽고 승인한다 ③ A가 자기 요청을 승인한다 ④ 한 commander E에게 조사관 지정과 가명정보 취급자 지정을 같은 순간에 두 요청으로 주고, 가명정보 취급자 지정을 거둔 지 90일이 안 된 commander에게 조사관 지정을 준다 ⑤ A의 역할을 `cs_agent`로 바꾼 뒤 조사 경로를 부른다 ⑥ 팬 F가 사건 ID를 알고, 소명 요청을 받지 않은 채 그 사건에 소명을 낸다. 팬 G가 F의 우선 구매 권리 ID로 입장 확정을 부른다 ⑦ 잠금이 걸린 티켓의 양도 요청과, 잠금 걸기와 같은 순간의 양도 수락을 보낸다 ⑧ 연결 그래프를 두 사건에서 부르고, 한 사건의 IP 점 ID를 다른 사건의 `ip-reveals`에 넣는다 ⑨ (추천 적용 2026-10-31, ADR-0173) commander D가 상세를 열지 않고 승인하고, 상세를 연 뒤 이유 없이 승인하고, 요청 범위 밖의 계정을 빼고 승인한다. 범위 안의 계정 하나를 빼고 승인한다 ⑩ 잠긴 표를 양도받은 팬 H가 `GET /v1/fraud-appeal-requests`를 부르고, 그 표를 결제자에게 돌려준다 ⑪ 적정성 검토 결과서 승인 전에 가명정보 취급자가 연구 내보내기를 부른다 | ② B·C는 상세가 404이고, 승인은 B 403·C 403 `fraud-approver-ineligible`이다. D는 요약이 든 상세를 읽고 재인증 뒤 승인된다(조사 경로는 403). D의 승인 직전에 identity-svc를 멈추면 403으로 닫히고, 90일 안에 가명정보 취급자 지정을 거둔 commander E2도 403이다 ③ 403 ④ 둘 가운데 하나만 생기고 다른 하나는 409 `designation-conflict`다. 냉각 기간 안의 지정도 409다 ⑤ 같은 트랜잭션에서 지정이 사라져 게이트웨이 403이고, 세션도 끝난다 ⑥ F는 '대상 아님'으로 닫히고, G는 404 `priority-grant-not-found`다 ⑦ 양도 요청은 409 `transfer-locked`, 동시 요청은 하나만 이긴다 ⑧ 그래프 응답의 IP 점은 가린 값이고 원문이 0건이다. 같은 IP·계정·가명이어도 두 사건의 `nodeId`가 다르고, `nodeId`가 그 값의 해시(키 없는 SHA-256)와 같지 않다. 다른 사건의 점 ID는 422다. 사유가 없거나 5자가 안 되는 `ip-reveals`는 계약(openapi)의 본문 형식 오류라 400, 사유를 넣은 요청만 원문을 주며 접속기록에 사유가 남고 원문은 남지 않는다 ⑨ 409 `fraud-summary-not-viewed`, 422 `approval-reason-required`, 422 `approval-scope-invalid`다. 하나를 뺀 승인은 성공하고, 뺀 계정은 다른 열린 조치 요청이 없으면 양도 잠금이 풀린다 ⑩ H의 사본은 `party` `HOLDER`, 가진 사건 표만이고 사유 범주가 없다. 돌려주기는 성공하고, 돌아온 표는 잠긴 채다 ⑪ 403 `pseudonymization-review-pending` | FR-072, FR-073, POL-046, ASVS 8.2.1·8.2.2·8.3.3·15.4.2 |
| AZ-T16 | 역할은 요청마다 판정(소유자 결정 2026-10-31, ADR-0172): ① 관리 계정 토큰을 디코드한다 ② operator인 계정을 viewer로 바꾼 직후 같은 세션으로 운영 명령을 부른다(세션 종료 사건을 일부러 늦춘 경우도) ③ 바깥에서 `X-User-Role: commander`·`X-Tenant-Id`를 붙여 보낸다 ④ identity-svc를 멈추고 캐시가 지난 관리 요청을 보낸다 ⑤ 현장 스태프 세션의 역할을 `gate_staff`로 낮춘 뒤 `gate_lead` 작업을 부른다 | ① `role`·`tid` 클레임이 없다 ② 세션이 끝나 401이다. 세션 종료 사건이 늦어도 운영 명령은 위험 작업이라 캐시 없이 지금 역할을 보므로 바로 403이다 ③ 판정에 쓰이지 않는다 ④ 503 `authz-unavailable`이고 통과시키지 않는다 ⑤ 403이다 | FR-021, FR-028, ASVS 8.2.1·8.3.1·4.1.3 |
| AZ-T17 | 공용 멱등 기록 표의 역할 나누기(2026-11-22 감독 결정, W12-core-idem, ADR-0337): core-svc `idempotency_record`에 파트너 A·B의 공연 등록 기록, 팬 C·D의 굿즈 작업 기록, 관제 파트너사 작업 기록을 두고 ① 파트너 A 트랜잭션에서 조건 없이 읽고 고친다 ② 테넌트를 걸지 않은 파트너 트랜잭션(앞 트랜잭션이 쓴 연결을 다시 쓰는 경우 포함)과 트랜잭션 밖에서 읽고 고친다 ③ 팬 경로·관제 경로 사용자로 조건 없이 읽고 고치고 지우며, 세 역할이 다른 역할의 작업 이름으로 넣는다 ④ 세 역할이 범위 칸(계정·작업·키)과 테넌트 칸을 칸마다 고치고, 테넌트 칸을 적어 넣는다 ⑤ 세 역할의 연결로 자기 작업의 처음 요청, 같은 키·같은 지문의 재요청, 같은 키·다른 지문의 요청을 낸다 ⑥ 팬 굿즈 작업 기록의 결과 참조를 다른 팬의 주문, 다른 주문의 결제 시도, 목록 밖 값, 다른 주문의 취소, 같은 팬의 다른 주문으로 바꾼 뒤 같은 키로 다시 보낸다. 결제 시도 시작의 결과 참조는 ADR-0352 뒤 시도 ID 하나라, 재생이 만든 결제사·금액·주문이 시도·주문과 다른 경우는 P-T77 ⑤가 본다 ⑦ 0040까지 올린 DB에 둔 파트너 기록(공연 등록·회차 더하기·변경분 회차)과 팬·관제 기록을 0041로 옮긴다 ⑧ 표 설정과 정책 목록을 읽는다 | ① A의 파트너 작업 기록만 보이고 바뀐다. B·팬·관제 기록은 그대로다 ② 0건이고 오류가 없다 ③ 팬 경로 사용자는 팬 작업 일곱의 기록에만, 관제 경로 사용자는 관제 작업 둘의 기록에만 닿고, 지우기는 관제 경로 사용자의 관제 작업 기록만 된다. 다른 역할 작업 이름의 넣기는 세 역할 모두 거절(42501)이다 ④ 모두 거절(42501)이다 ⑤ 처음 결과, 같은 결과, 422 `idempotency-key-reused`가 지금과 같고, 파트너 기록의 테넌트 칸이 요청 테넌트이며 팬·관제 기록은 비어 있다 ⑥ 모두 404 `not-found`이고 바꾼 값이 응답에 없으며, 결제사 호출과 DB 쓰기가 0건이고 오류 로그 `idempotency-replay-mismatch`가 1줄 남는다. 바꾸지 않은 재요청은 처음과 같은 응답이다 ⑦ 파트너 기록의 테넌트 칸이 그 공연·회차의 판매자로 채워져 그 테넌트의 파트너 트랜잭션에서만 보이고, 팬·관제 기록의 테넌트 칸은 비어 있다 ⑧ 행 보안이 켜져 있고 FORCE가 없으며, 소유자가 앱 역할이 아니고, 정책은 ADR-0337 결정 3의 열 개와 보충의 정비 역할 둘이며, 정비 역할은 24시간이 지난 기록만 보고 지우고(결과 참조·지문·테넌트 칸은 42501) 검색 역할은 권한이 없고, 세 역할의 작업 목록을 합치면 작업 CHECK 목록과 같고 서로 겹치지 않는다 | FR-021, ASVS 8.2.2·8.4.1 |
| AZ-T18 | 테넌트를 넘는 역할과 파트너 역할의 쓰기 칸(2026-11-22 감독 결정, W12-core-rls2, ADR-0338): core-svc에 파트너 A·B의 웹훅 끝점(켜짐·파트너가 끔)과 굿즈 주문·주문 항목(결제 끝남·결제 전)을 두고 ① 팬 경로 사용자로 끝점의 주소·비밀·옛 비밀과 그 기한·구독·발급 시각·판매자·끝점 ID를 칸마다, 허용된 끄기와 함께 고친다 ② 팬 경로 사용자로 파트너가 끈 끝점을 다시 켜고, 켜진 끝점의 사유만 바꾸거나 사유 `PARTNER`로 끄거나 판만 올린다 ③ 웹훅 발송기를 운영과 같은 발송기 역할 `core_notify`의 연결로 돌려(ADR-0351) 계속 실패하는 켜진 끝점에 보내고, 이미 꺼진 끝점에 끄기를 부른다 ④ 파트너 A 트랜잭션에서 끝점을 조건 없이 읽고 고치고, 테넌트 없이 읽고 고치며, 자기 끝점의 판매자·끝점 ID 칸과 코드가 쓰는 아홉 칸을 고치고, B의 판매자로 넣는다 ⑤ 파트너 A 트랜잭션에서 자기 테넌트 주문·주문 항목의 정산 칸(단가·수량·수수료율·환급액·배송비·결제사·구매 확정 시각)·상태·처리 시각·송장을 칸마다 고치고, 결제 끝남 주문과 항목을 넣고, 지운다 ⑥ 파트너 A·B 트랜잭션과 테넌트 없는 트랜잭션(앞 트랜잭션이 쓴 연결을 다시 쓰는 경우 포함)에서 주문·주문 항목을 조건 없이 읽는다 ⑦ 세 표의 설정·정책 목록·칸 권한을 읽는다 | ① 칸마다 거절(42501)이고 모든 끝점이 그대로다 ② 다시 켜기는 0행이고 오류가 없으며 끝점이 그대로다. 나머지는 거절(42501)이다 ③ 발송기는 그 끝점의 주소로 지금 비밀·옛 비밀의 서명을 붙여 보내고, DEAD가 기준을 넘으면 그 끝점이 사유 `FAILING`·판 + 1로 꺼진다. 이미 꺼진 끝점의 사유와 판은 그대로다 ④ A의 끝점만 보이고 바뀌며 B는 그대로다. 테넌트 없이는 0건이고 오류가 없다. 판매자·끝점 ID 칸은 거절(42501), 아홉 칸 고치기는 된다. B의 판매자로 넣기는 거절(42501)이다 ⑤ 모두 거절(42501)이고, 시도 전후 상품 정산 원천 응답이 같다 ⑥ A는 A의 행만, B는 B의 행만, 테넌트 없이는 0건이고 오류가 없다 ⑦ 세 표 모두 행 보안이 켜져 있고 FORCE가 없으며 소유자가 앱 역할이 아니다. 정책은 ADR-0338 결정 1~3의 이름·명령·역할·식과 같고, 팬 경로 사용자의 끝점 고치기 칸은 셋, 파트너의 끝점 고치기 칸은 아홉, 파트너의 주문·주문 항목 넣기·고치기 칸은 0이다 | FR-021, FR-024, FR-025, FR-062, ASVS 8.2.3·8.4.1 |
| AZ-T18 | 테넌트를 넘는 역할과 파트너 역할의 쓰기 칸(2026-11-22 감독 결정, W12-core-rls2, ADR-0338): core-svc에 파트너 A·B의 웹훅 끝점(켜짐·파트너가 끔)과 굿즈 주문·주문 항목(결제 끝남·결제 전), 판매자 A의 계약(수수료율)과 계약이 없는 판매자를 두고 ① 팬 경로 사용자로 끝점의 주소·비밀·옛 비밀과 그 기한·구독·발급 시각·판매자·끝점 ID를 칸마다, 허용된 끄기와 함께 고친다 ② 팬 경로 사용자로 파트너가 끈 끝점을 다시 켜고, 켜진 끝점의 사유만 바꾸거나 사유 `PARTNER`로 끄거나 판만 올린다 ③ 웹훅 발송기를 운영과 같은 발송기 역할 `core_notify`의 연결로 돌려(ADR-0351) 계속 실패하는 켜진 끝점에 보내고, 이미 꺼진 끝점에 끄기를 부른다 ④ 파트너 A 트랜잭션에서 끝점을 조건 없이 읽고 고치고, 테넌트 없이 읽고 고치며, 자기 끝점의 판매자·끝점 ID 칸과 코드가 쓰는 아홉 칸을 고치고, B의 판매자로 넣는다 ⑤ 파트너 A 트랜잭션에서 자기 테넌트 주문·주문 항목의 정산 칸(단가·수량·수수료율·환급액·배송비·결제사·구매 확정 시각)·상태·처리 시각·송장을 칸마다 고치고, 결제 끝남 주문과 항목을 넣고, 지운다 ⑥ 파트너 A·B 트랜잭션과 테넌트 없는 트랜잭션(앞 트랜잭션이 쓴 연결을 다시 쓰는 경우 포함)에서 주문·주문 항목을 조건 없이 읽는다 ⑦ 세 표의 설정·정책 목록·칸 권한을 읽는다 ⑧ 파트너 A 트랜잭션에서 상품을 수수료율을 적어 넣고(게시·초안), 초안을 수수료율을 적어 게시하고, 상품 수수료율을 조건 없이 고치고, 계약을 바꾼 뒤 게시한 상품을 고치고 새 상품을 게시하며, 계약이 없는 판매자로 게시하고, 상품 ID·판매자 칸을 고친 뒤 팬 경로 사용자로 수수료율을 읽는다. 상품 표의 트리거·칸 권한을 읽는다 | ① 칸마다 거절(42501)이고 모든 끝점이 그대로다 ② 다시 켜기는 0행이고 오류가 없으며 끝점이 그대로다. 나머지는 거절(42501)이다 ③ 발송기는 그 끝점의 주소로 지금 비밀·옛 비밀의 서명을 붙여 보내고, DEAD가 기준을 넘으면 그 끝점이 사유 `FAILING`·판 + 1로 꺼진다. 이미 꺼진 끝점의 사유와 판은 그대로다 ④ A의 끝점만 보이고 바뀌며 B는 그대로다. 테넌트 없이는 0건이고 오류가 없다. 판매자·끝점 ID 칸은 거절(42501), 아홉 칸 고치기는 된다. B의 판매자로 넣기는 거절(42501)이다 ⑤ 모두 거절(42501)이고, 시도 전후 상품 정산 원천 응답이 같다 ⑥ A는 A의 행만, B는 B의 행만, 테넌트 없이는 0건이고 오류가 없다 ⑦ 세 표 모두 행 보안이 켜져 있고 FORCE가 없으며 소유자가 앱 역할이 아니다. 정책은 ADR-0338 결정 1~3의 이름·명령·역할·식과 같고, 팬 경로 사용자의 끝점 고치기 칸은 셋, 파트너의 끝점 고치기 칸은 아홉, 파트너의 주문·주문 항목 넣기·고치기 칸은 0이다 ⑧ 게시한 상품의 수수료율은 그때의 계약 값이고 적은 값은 쓰이지 않으며, 초안은 비어 있다. 한 번 정한 값은 조건 없는 고치기와 계약 변경 뒤에도 그대로이고, 계약 변경 뒤 처음 게시한 상품은 새 계약 값이다. 계약 없는 게시는 거절(23514)이고, 상품 ID·판매자 칸은 거절(42501)이다. 팬 경로 사용자가 읽는 값도 계약 값이다. 트리거는 호출자 권한 함수이고 파트너의 상품 고치기 칸은 ADR-0338 결정 4의 목록과 같다 | FR-021, FR-024, FR-025, FR-062, ASVS 8.2.3·8.4.1 |
| AZ-T19 | 웹훅 발송기의 전용 DB 역할(2026-11-22 감독 결정, W12-core-notify, ADR-0351): core-svc에 파트너 A·B의 웹훅 끝점(켜짐·파트너가 끔·발송기용)과 발송 원장(지금 보낼 행·미래 행·DEAD·SUCCEEDED)을 두고 ① 발송기 역할 `core_notify` 로그인으로 끝점 읽기·끄기와 원장 넣기·집기·저장·세기·마지막 성공을 부른다 ② 같은 로그인으로 `product`·`merch_order`·`production`·`outbox`·`attendee_export_audit`와 두 표의 지우기·TRUNCATE를 부른다 ③ 같은 로그인으로 끝점의 비밀·주소·옛 비밀·구독·판매자·끝점 ID를 칸마다 고치고, 켜진 끝점을 사유 `FAILING`으로 끄며, 꺼진 끝점을 다시 켜고, 사유만 `PARTNER`로 바꾼다 ④ 운영 시작 파일을 `PEAKET_NOTIFY_DATABASE_URL` 없이, 팬 경로 로그인으로, 슈퍼유저로, `core_notify` 로그인으로 띄운다 ⑤ 같은 로그인으로 원장의 본문·끝점·사건 키·사건 종류·만든 시각을 고치고, DEAD·SUCCEEDED 행을 PENDING·RETRYING으로 되돌리며, PENDING 행을 DEAD로 만든다 ⑥ 같은 로그인으로 끝점을 넣고 두 표의 행을 지우며 TRUNCATE를 부른다 ⑦ 역할·정책·칸 권한·표 설정을 읽는다 ⑧ 실제 발송기를 `core_notify` 저장소로 돌려 구독한 끝점에 사건을 보낸다 | ① 여덟 메서드가 모두 성공하고, 집은 행의 임대 시각·바뀐 행 값이 기대와 같다 ② 모두 거절(42501)이다 ③ 비밀·주소·옛 비밀·구독·판매자·끝점 ID 고치기는 거절(42501)이고 끝점은 그대로다. 켜진 끝점의 `FAILING` 끄기는 1행이고 판이 1 늘며, 꺼진 끝점 다시 켜기와 사유만 바꾸기는 0행이다 ④ 없음·팬 경로 로그인·슈퍼유저는 종료 코드 1과 그 까닭을 남기고, `core_notify` 로그인은 30초 안에 뜬다 ⑤ 본문·식별 칸 고치기는 거절(42501), 끝난 행 되돌리기는 0행, 도는 행을 DEAD로 만드는 것은 1행이다 ⑥ 모두 거절(42501)이다 ⑦ `core_notify`는 로그인 불가·슈퍼유저 아님·`BYPASSRLS` 아님·표 소유자 아님·다른 역할 비구성원이고, 두 표는 행 보안이 켜져 있고 FORCE가 없으며, 정책·칸 권한이 ADR-0351 결정 3과 같고, 원장 UPDATE 칸은 일곱이며 `payload` 등은 거짓이다 ⑧ 수신기가 그 끝점 주소로 서명한 요청 1건을 받고 `webhook-signature`가 시험에서 만든 HMAC과 같으며, 원장 행이 SUCCEEDED·끝난 시각으로 남는다 | FR-024, FR-025, ASVS 8.2.3·8.4.1·13.2.2 |

## 8. 남는 위험

- 게이트웨이와 허용된 내부 파드는 내부 헤더를 쓸 수 있다. 운영 설계에서는 메시 신원과 허용 정책으로 줄이지만, 메시 없는 포트폴리오 실행에서는 허용된 파드가 뚫리면 헤더를 꾸밀 수 있다(identity §3의 남는 한계와 같다). 행 보안 정책(§5.3)은 꾸민 테넌트 값까지는 막지 못한다.
- 세션 종료 이벤트가 늦으면 옛 역할이 캐시 시간(최대 5초 [가정])만큼 통할 수 있다(2026-10-30까지는 토큰 수명 15분이었다, ADR-0172). 위험 작업은 캐시 없이 DB 역할을 다시 보므로 막히지만, 조회는 그동안 옛 권한으로 될 수 있다.
- 일괄 작업 사용자는 행 보안 정책을 건너뛴다. 이 사용자는 파트너 요청 경로에서 쓰지 않고, 쓰는 모듈을 코드 검토로 묶는다.
- 칸 규칙은 응답 허용 목록이 지킨다. 허용 목록에 칸을 잘못 더하면 그대로 나간다. AZ-T8과 응답 스키마 검토로 줄인다.
- 파트너 관리자가 정당하게 내려받은 예매자 명단을 밖에서 잘못 쓰는 것은 막지 못한다. 사유·건수 기록과 월 점검(FR-064)으로 사후에 찾는다.
- 부정 거래 조사관은 지정된 동안 모든 회차의 사건과 연결 그래프를 본다(담당이 범위가 아니다). 사건과 무관한 계정을 찾는 경로는 없지만, 조사관이 정당한 화면에서 본 실명 기록을 밖에서 잘못 쓰는 것은 막지 못한다. 접속기록과 대량 조회 점검(internal-management-plan.md §4.2)으로 사후에 찾는다(2026-10-31).
- 지정 기록 자체를 고칠 수 있는 identity DB 관리자는 냉각 기간 검사를 건너뛸 수 있다. 지정·해제는 권한 부여·말소 내역(3년)과 관제 감사 기록에 남으므로 사후에 찾는다(2026-10-31).
- 결제사 원문 단건 조회의 가림은 결제사 응답 키 이름 목록(`account`·`customer`·`buyer`·`purchaser`·`card`·`email`·`phone`·`mobile`·`holder`·`remittee`·`owner`·`secret`·`token`·`password`)에 기댄다. 결제사가 새로운 개인정보 키를 더하면 목록을 갱신하기 전까지 `operator`·`commander`에게 보일 수 있다. 원문 조회 권한을 두 역할로 좁히고 열람 감사를 남기며 콘솔·DB·로그에 저장하지 않는 것으로 위험을 줄인다. PG 원문 응답이 32KiB를 넘으면 원문 대신 정규화 요약만 보인다(2026-12-18, ADR-0477).

## 9. 미결정·[가정]

- 관리 토큰의 `role`·`tid` 클레임과 내부 헤더 `X-User-Role`·`X-Tenant-Id`, 재인증 토큰의 `sid`·`act`, 역할이 바뀌면 세션을 끝내는 규칙은 identity §3·§6에 2026-10-30 더했다. 이 가운데 `role`·`tid` 클레임과 두 내부 헤더는 2026-10-31 ADR-0172로 없앴다(역할과 테넌트는 요청마다 판정). 같은 날 docs/api/asyncapi.yaml에 세션 종료 사유 `ROLE_CHANGED`가 들어갔고, docs/api/openapi.yaml의 관리 계정 쿠키 설명(`partnerCookie`·`opsCookie`)은 `role`·`tid` 클레임이 없다고 적는다. 지금은 토큰에 역할·테넌트가 없고, 서비스가 요청마다 identity `GetAdminAuthz`로 받는다(2026-11-01 정합).
- openapi 작업별 허용 역할 칸과 doc-check 규칙은 2026-10-30에 들어갔다(§5.5, 소유자 결정 open-items 71번). 남은 것은 이 칸에서 서비스 가드 시험을 만드는 생성기(wbs 3.6.1. 게이트웨이는 역할을 보지 않으므로 게이트웨이 정책 파일은 만들지 않는다, ADR-0172)이고, 그 전에는 사람이 이 칸과 정책 파일을 맞춘다. 정본이 누가 하는지 말하지 않아 가장 좁은 역할로 둔 작업은 작업 설명에 '허용 역할 [가정]'이 있다.
- 행 보안 정책의 비용과 쿼리 계획은 wbs 3.6.1에서 잰다. 쿼리 계획이 나빠지거나 `SET LOCAL` 비용이 파트너 요청 p95(요청 백 건 중 아흔다섯 건이 이 시간 안에 끝난다는 뜻)를 10% [가정] 넘게 늘리면 조회 계층만 두는 안으로 돌아가고, 그 결정을 ADR(아키텍처 결정과 그 이유를 남긴 기록)로 남긴다.
- 지정 기록은 identity DB의 표 `admin_designation`(지정 종류, 지정한 사람, 해제 시각)에 둔다(docs/data.md §2 ①, 2026-10-30 더함). ops-svc가 요청마다 묻는 호출은 identity.proto 초안 `AdminDesignationService.GetAdminDesignations`다(ops-svc 신원만, 캐시 5초 [가정]. 답이 없으면 지정이 없는 것으로 보고 403, 추천 적용 2026-10-30, docs/api/proto/README.md §3).
- 인가 거절 경보 기준(10분에 20건)과 지정 확인 캐시(5초)는 [가정, wbs 3.6.1에서 확정]이다.
- **부정 거래 조사에서 남은 것(2026-10-31)**: FRN-040과 그 뒤 보안 검토에서 찾은 것(그래프 IP 원문과 점 ID, 승인 업무 상세의 범위, 지정의 동시 요청과 냉각 기간, 지정이 없어야 통과하는 검사의 닫힌 판정)은 같은 날 계약·기능 문서에 반영했다(§3.1·§3.7·§4.3 5, openapi·identity.proto·docs/features/identity.md §6). 남은 [가정]은 냉각 기간 90일과 지정 확인 캐시 5초다.
