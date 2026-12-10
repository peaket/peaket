# 작업 계획: F-03-8 — 수사기관 자료 추출 원천을 새 기능 행으로 넣고 구현 범위를 정한다

- **무엇**: `docs/BUILD_ORDER.md` 단계 줄 OPS-400(721행) 꼬리 '목표 안 남은 것(ADR-0418)'의 **T1 — 자료 추출 원천**을 맡을 새 기능 행을 만들고(1단계), 그 행이 할 구현의 범위·계약·묶음 나눔을 정한다(2단계). 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다. 정본 값은 옮겨 적지 않고 자리만 가리키며, 정본에 없는 값은 [가정]으로 적는다.
- **쉬운 말**: 경찰·신고기관이 "이 사람의 예매 내역을 달라"는 공문을 보내면, 운영자가 범위를 골라 '추출 요청'을 하고 다른 commander(관제 최고 권한자)가 승인한다. 승인 뒤에는 **시스템이 그 범위의 자료만 뽑아 제출 파일**을 만들어야 한다. 지금은 요청·승인 화면과 서버 흐름은 있는데, 실제로 자료를 뽑는 부품 둘(`AuthorityExtractor`: 뽑기, `AuthorityDataCounter`: 뽑힐 행 수 세기)이 '원천 없음'을 답하는 닫힌 기본값뿐이라, 승인해도 '승인됨'에서 멈춘다. 자료는 계정·예매·결제·게시물·접속기록마다 다른 서비스가 갖고 있어서, 관제 서버(ops-svc)가 그 서비스들에게 물어 모으는 길을 새로 내야 한다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/wave-console-f45696`(가지 `claude/wave-console-f45696`), 기준 develop `2f68c0374`. 소유자 결정 2026-12-04 '추천대로': F-03-7을 넓히지 않고 새 기능 행을 만든다.
- **원천(정본)**: `docs/features/control-tower.md` §9('법적 자료 요청서 검증'·'자료 추출·제출 승인'·'자료 추출 및 법정 대장 관리'·'접근 권한 통제' 행, '자료 요청의 상태' P1~P8 표)·§13·§14(C-T17 508행, C-T59 550행, C-T74 565행)·§16 '운영 확인', ADR-0162 결정 1·7, ADR-0173 결정 6, ADR-0146 결정 6, POL-025·FR-034(`docs/planning/03-policies-glossary.md` 39행, `02-requirements.md` 86행), `docs/data.md` §2 `data_request`·`data_request_approval`·`admin_data_access`, §6 '시스템 접속기록'·'수사기관 제공 대장'·'탈퇴 회원 거래 기록의 보존 전용 스키마', `docs/security/data-classification.md` 102·103행, `docs/security/internal-management-plan.md` §2 제12호, `docs/security/asvs/control-tower.md`(2.2.3·2.3.1·4.1.1·5.3.1·8.2.2·14.1.1·통신비밀보호법 행), `docs/observability.md` §9 '접속기록 저장소 사용자', `docs/architecture.md` §3.2·§8.6 3(위험 등급 표), ADR-0354 결정 4(영역), ADR-0410 결정 8·`docs/planning/05-portfolio-scope.md` §1·§7(목표 등급), RECLASS-ROWS 계획(행 넣는 절차).
- **용어**: '자료 주인'은 그 자료를 자기 DB에 가진 서비스다. '대상자'는 공문이 가리킨 사람(계정 ID·예매번호·전화·이메일, openapi `DataRequestCreate.subjects`)이다. '항목'은 openapi의 `dataItems`(BOOKINGS 예매 내역, BUYER_INFO 구매자 정보, ACCESS_LOGS 접속기록, POSTS 관련 게시물, SUBSCRIBER_INFO 통신이용자정보)다. '보존 전용 스키마'는 탈퇴 회원의 거래 기록을 따로 떼어 두는 DB 칸 묶음이다(data.md §6). '무대'는 이 PC의 Docker에 진짜 서버들을 띄운 시험 자리다.

## 감독·소유자에게(먼저 읽을 것)

### 정할 것(★는 소유자 결정이 꼭 필요한 것)

| # | 정할 것 | 추천 | 근거·대안 | 결정 |
| --- | --- | --- | --- | --- |
| ★D-1 | 접속기록(ACCESS_LOGS)을 시스템이 뽑을 때 쓸 ClickHouse 자격 | **(가) 추출 전용 서비스 자격을 새로 둔다**(`al_authority_reader`[이름 제안], `access_log` SELECT만, ops-svc 추출 어댑터만 씀, 새 ADR) | 정본은 수사 대응 읽기 `al_investigation`을 **개인 계정**으로 적었다(ADR-0146 결정 6, data.md 3871행, `data/clickhouse/access-log/002_users.sql` 6행). 그런데 §9는 '승인되면 **시스템이** 뽑는다'고 한다. 둘을 함께 지키려면 자격을 하나 더하거나 바꿔야 하고, 이것은 법정 접속기록(전 회원의 IP·기기 정보)을 서비스가 읽게 하는 방향 변경이다. (나) `al_investigation`을 서비스 자격으로 바꾼다(개인 계정 감사 추적이 사라짐). (다) ACCESS_LOGS는 사람이 `al_investigation`으로 뽑아 올리는 손 길로 남기고 시스템 추출에서 뺀다(§9 '시스템이 뽑는다'와 어긋나 정본 고침이 필요, C-T17이 남음) | **(가) 추천대로 — 소유자 결정 2026-12-05**(추출 전용 서비스 자격, 새 ADR) |
| ★D-2 | 탈퇴 회원의 예매자 이름·번호(purchase `retention.order_buyer`)를 뽑을지 | **넣는다**. purchase-svc 추출 서버만 보존 읽기 역할(`purchase_retention_reader`[가정], data.md 3936행)로 그 표를 읽는다 | 정본은 이 역할을 '수사기관 요청(POL-025) 때 사유를 적고 쓴다'고 정했다. 다만 서비스 앱이 이 역할 자격을 갖게 되는 것은 '서비스 역할은 이 스키마를 읽지 못한다'의 예외라 소유자 확인을 권한다. 빼면 탈퇴 회원 요청은 '행 0건'이 되고 그 사실을 제출 파일 머리에 적는다 | **넣는다 — 소유자 결정 2026-12-05**(정본에 규칙 예외를 적는다) |
| D-3 | 행 ID·영역 | **F-03-8, 관제 콘솔** | §1.1 | 추천대로 — 소유자 결정 2026-12-05 |
| D-4 | 등급 | **B** | §1.2 | **B — 소유자 결정 2026-12-05**(틀린 구현 표본에 범위 밖 행 누출·부르는 쪽 확인 빠짐 필수) |
| D-5 | 서비스 사이 길과 계약 | **새 내부 gRPC 계약**(자료 주인마다 proto 파일 하나, 부르는 쪽 ops-svc만) | §4.3. 대안: 팬 조회(F-06-5) 경로 재사용, 내부 HTTP | 추천대로 — 소유자 결정 2026-12-05 |
| D-6 | 제출 파일 형식 | **CSV 고정 [가정]**(openapi·화면 변경 없음) | 정본은 'PDF·CSV·XLSX 가운데 요청 기관에 맞춰'라 하지만 추출 요청 본문(openapi `DataRequestExtractionCreate`)에 형식 칸이 없다. XLSX는 core-svc 명단 내보내기처럼 손으로 만들 수 있으나 PDF는 새 라이브러리가 필요할 수 있다(설치는 멈추고 보고). 형식 칸을 더하면 openapi·contracts·api-client gen과 콘솔 화면이 바뀐다 | 추천대로 — 소유자 결정 2026-12-05 |
| D-7 | P7 '뽑기가 실패하면 APPROVED에 남고 같은 승인으로 다시 뽑는다'의 다시 뽑기 | **ops-svc 정비 작업이 APPROVED 건을 주기적으로 다시 뽑는다 [가정 주기]**(계약 변경 없음) | 지금 코드는 승인 요청 안에서 한 번만 뽑고 다시 뽑는 길이 없다(`data-requests.ts:284·393`). 대안: 새 경로 `…/extraction-retries`(openapi 변경) | 추천대로 — 소유자 결정 2026-12-05 |
| D-8 | 묶음 나눔 | **다섯**: 행 넣기 → 정본·계약 → 원천 서비스 → ops 조립 → T2 무대 | §4.6 | 추천대로 — 소유자 결정 2026-12-05 |
| D-9 | C-T74 ①~④(점검표에 더한 넷: 수사협조 공문만, 제215조 제1항, 기재 사항 빠짐, 영장 없는 그래프 요청) | **이 행 밖**. 감독 정리 목록에 '맡을 행 없음'으로 올린다 | 장부에서 빈칸이고(`ledger --scope C-T74`) 코드에도 없다(`DataRequestChecklist`는 다섯 칸뿐). 등록 때 검증이라 추출 원천과 다르고, openapi `checklist` 칸과 화면이 바뀐다. ⑤(제출 파일에 그래프·행동 요약 등이 없고 이용 제한 문구가 붙음)만 이 행이 맡는다 | 추천대로 — 소유자 결정 2026-12-05 |
| D-10 | 대상자 잇기·기간 규칙, 통신이용자정보의 성명 | §4.2 아래 [가정] 셋을 정본 묶음에서 control-tower §9에 '추천 적용'으로 적는다. 성명은 계정의 저장된 예매자 성명이 있으면 내고 없으면 빈 칸과 '저장하지 않음'을 적는다 [가정] | 정본에 없다. 계정에는 실명 칸이 없다(§4.2 표) | 추천대로 — 소유자 결정 2026-12-05 |

### 알릴 것

1. **추출기를 붙여도 지금 배선으로는 EXTRACTED가 안 된다**: 제출 파일을 담을 저장소가 실행 조립(`services/ops-svc/src/main.ts:384-390`)에 넘어가지 않아, DB 저장 모드에서는 닫힌 기본값 `UnavailableComplianceDocumentBlobs`가 쓰이고(`compliance.module.ts:85`) `put`이 503을 던져 추출이 APPROVED에 머문다(`data-requests.ts:410-414`). S3 어댑터(`adapters/s3-compliance-document-blobs.ts`)는 있지만 어디에서도 쓰지 않는다. ops 조립 묶음이 함께 잇는다(§4.4).
2. **ops-svc는 이미 비슷한 읽기 길이 있다**: 팬 조회(F-06-5, SCR-066)가 identity `FanAccountService`(gRPC), purchase·core 내부 HTTP `/internal/v1/fans/*`, ticket `FanTicketQueryService`를 부른다(`services/ops-svc/src/modules/fan-lookup/adapters/`). 목적(CS 열람·하루 열람 상한)과 모양(전화·이메일로 찾기·가입일·기간 거르기·탈퇴 보존 없음)이 달라 재사용을 추천하지 않지만(§4.3), 클라이언트 뼈대 코드는 본뜰 수 있다.
3. **법정 문구가 코드에 없다**: '받는 쪽에 이용 제한과 안전조치를 요청하는 문구'(개인정보 보호법 제18조 제5항, control-tower §9 ④·C-T74 ⑤)를 붙이는 곳이 없다. 이 행은 제출 파일 머리에 넣는다 [가정](계약 변경 없음).
4. 이 계획은 1단계(행 넣기)를 시험 먼저 코드 일로 바로 할 수 있게 적었다. 2단계는 범위·결정 자리이고, 묶음마다 따로 계획 파일(`F-03-8-canon.md` 등)을 쓴다.
5. '검증' 절은 '(검증 담당이 채운다. 검증 커밋이 없으면 이 절은 이 줄로 둔다)' 한 줄로 둔다(roles-check 빈 절 실패를 막는다, F-03-7-close와 같다).

## 계획

### 1. 새 행의 ID·영역·등급·목표 등급

#### 1.1 ID와 영역: F-03-8(관제 콘솔)

- 규칙: 기능 ID는 `F-<영역>-<번호>`이고 영역은 ADR-0354 결정 4의 열한 영역이다. 영역 표는 '남은 단계'로 영역을 가르고(F-03 관제 콘솔 = OPS-340~420), 새 기능이 영역 둘에 걸치면 **끝나는 쪽 기능 하나에 넣고** 다른 영역은 `선행`으로 가리킨다(같은 ADR 결정 4 아래 첫 항목).
- 이 일의 단계는 OPS-400이고(F-03 범위), 끝나는 곳은 OPS-400 체크다. RECLASS-ROWS도 단계 줄로 영역을 골랐다: F-07-16은 core-svc 서버 일인데 단계 LCH-170을 따라 F-07에 넣었다.
- F-03의 마지막 번호는 F-03-7이고 `F-03-8`은 저장소 어디에도 없다(`git grep F-03-8 -- docs tools`, 2026-12-05).
- 대안: F-02-8(관제 명령·감사 — ops-svc 서버 일이지만 F-02의 남은 단계는 OPS-300~330이다), F-06-12(고객·CS·법정 — '법정'이 이름에 있으나 남은 단계 GAT-250~330과 무관). 둘 다 단계와 영역이 어긋나 추천하지 않는다.

#### 1.2 등급: B(추천)

- 정본 등급 표(`docs/architecture.md` §8.6 3, 2026-11-10 결정 10으로 바꿈): A는 '돈·좌석·대기 순번의 핵심 로직과 그 데이터의 복구'이고, **'권한·계정·개인정보·법정 의무'는 B 행에 명시**돼 있다. 이 일은 돈·좌석·순번을 건드리지 않는다(읽기만 하고 주문·결제 상태를 바꾸지 않는다).
- 장부도 판정 항목을 B로 매긴다: `node tools/ci/ledger.mjs --scope "C-T59, C-T17, C-T74"` → 13개 모두 B(2026-12-05).
- 그래도 위험은 크다: 범위 밖 사람의 개인정보가 기관에 나가면 되돌릴 수 없다. 그래서 B의 '틀린 구현 표본'에 **범위 밖 행 누출(다른 대상자·기간 밖·고르지 않은 항목·탈퇴 보존 행 섞임)과 부르는 쪽 확인 빠짐을 반드시 넣는다**(§8.6 3 B 행 '권한·개인정보·법정 의무 항목은 꼭 넣는다').
- 대안 A: 구현 뒤 리뷰(ADR-0381)와 `Batch-Grade: A`가 붙어 한 바퀴가 늘어난다. F-02-4(접속기록 저장소)처럼 법정 일을 A로 둔 앞선 행이 있으니 소유자가 원하면 A로 올린다.

#### 1.3 목표 등급: T1+T2(기본 배정, §7 표에 적지 않는다)

- `docs/planning/05-portfolio-scope.md` §1 기본 배정: 제품 기능(F-01~F-07…)은 T1+T2. §7 머리: 표에 없는 행은 기본 배정을 따른다. 그래서 §7은 고치지 않는다(RECLASS-ROWS §1.3과 같은 처리).
- T1 = 원천 서비스·ops 조립의 단위·통합 시험(Docker). T2 = 이 PC의 Docker 무대에서 SCR-032로 승인 → EXTRACTED → 제출 파일 내려받기 → 제출 기록(Chromium·Firefox)을 보는 것. 미실행 T4: 실제 S3 감사 버킷·KMS·운영 ClickHouse.

### 2. 1단계 — 새 행 넣기(묶음 `F-03-8-rows`, RECLASS-ROWS 절차)

#### 2.1 넣을 행(BUILD_ORDER 원문 그대로 1줄)

- 자리: F-03-7 행(73줄) 바로 뒤, F-04-1 행(74줄) 앞. 칸은 `묶음 | 영역 | 등급 | 단계 | WBS 일 | 장부 범위 | 완료 정의 | 선행 | 상태 | 비고`(10개), 장부 범위 `-`, 상태 `대기`.

```text
| F-03-8 | 관제 콘솔 | B | OPS-400 | 4.00 [가정] | - | 수사기관·신고기관 자료 요청이 commander 승인을 받으면 시스템이 자료 주인 서비스(계정·예매·결제·게시물·접속기록)에서 승인된 항목·기간·대상자의 행만 뽑아 제출 파일과 SHA-256을 만들어 EXTRACTED로 가고, 추출 요청 때 항목별 행 수를 실제로 세며, 뽑기가 실패하면 APPROVED에 남았다가 같은 승인으로 다시 뽑는다(docs/features/control-tower.md §9 P3·P7) 판정: C-T59 ⑤⑥, C-T17, C-T74 ⑤, docs/features/control-tower.md, docs/security/asvs/control-tower.md | F-03-7, F-07-11 | 대기 | 2026-12-05 소유자 결정(2026-12-04 '추천대로')으로 더함. OPS-400 꼬리 '목표 안 남은 것'의 T1 자료 추출 원천(`AuthorityExtractor`·`AuthorityDataCounter`가 닫힌 기본값뿐)이고 F-03-7 완료 정의(화면) 밖이다. 계획 docs/review/plans/F-03-8-extract.md. OPS-400 줄은 F-03-7과 이 행이 모두 끝날 때 체크한다(점검 보고 요약 몫은 감독 정리 목록). 미실행 T4: 실제 S3 감사 버킷·KMS·운영 ClickHouse |
```

- 칸 근거: 단계 OPS-400(줄이 있어 `brief.mjs`가 읽는다). WBS 일 4.00 [가정]은 §4.6의 묶음 어림 합이다(OPS-400 줄의 2.25일은 화면까지 든 단계 전체 값이라 쓰지 않는다). 선행 F-03-7(SCR-032 추출·승인 화면, 같은 단계)·F-07-11(ops-svc 법정 조치 서버 모듈, `defaults.ts` 머리). 판정 ID는 control-tower §14의 C-T59 ⑤ 끝(EXTRACTED·범위 밖 행 0건)·⑥(다른 SHA-256은 422, 대장 행 없음)과 C-T17(범위 밖 행 0건·대장)·C-T74 ⑤(제출 파일 내용·이용 제한 문구)다.

#### 2.2 v1-scope 바꿀 곳

- `docs/release/v1-scope.md` §2 표: F-03-7 행(53줄) 바로 뒤에 한 줄. '출시 근거·게이트' 칸은 json `reason`과 글자까지 같다.

```text
| F-03-8 | 관제 콘솔 | 수사기관 자료 추출 원천 | 대기 | frozen-local | v1 제외(법정): 수사기관·신고기관 제출 자료 추출(FR-034, POL-025). 2026-12-05 소유자 결정으로 더한 행. 로컬 트랙에서 개발. | - | - | - | 대기: 단계 줄 OPS-400 꼬리의 목표 안 남은 것(추출 원천 T1) |
```

- `docs/release/v1-scope.json`: `features`의 `"F-03-7"` 항목(104~107줄) 뒤에 같은 들여쓰기로 `"F-03-8": { "class": "frozen-local", "reason": "<위 근거 칸과 같은 글>" }`(4줄), `frozen` 배열의 `"F-03-7",`(475줄) 뒤에 `"F-03-8",`. 손으로 끼워 넣는다.
- 개수·목록 문장(줄 번호는 넣기 전):

| 줄 | 지금 | 바꾼 뒤 |
| --- | --- | --- |
| 3 | 기능 114개가 | 기능 115개가 |
| 5 | 동결·로컬 전용 **75개**. 합계 114개. | 동결·로컬 전용 **76개**. 합계 115개. |
| 19 | **frozen-local 75개** … `대기` 6개다(ADR-0418 다시 나눔과 그 새 행 넷 뒤) | **frozen-local 76개** … `대기` 7개다(ADR-0418 다시 나눔과 그 새 행 넷, 2026-12-05 F-03-8 뒤). 구현 담당이 그날의 §2 표 상태로 넷을 다시 세어 합이 76인지 본다 |
| 22 | `## 2. 기능 분류 표(114개)` | `(115개)` |
| 171(§6 법정) | …, F-03-7(법정 조치 화면), F-07-16(…). | …, F-03-7(법정 조치 화면), F-03-8(수사기관 자료 추출), F-07-16(…). |
| 177(§7) | 114개(`…FEATURE_COUNT`)가 아니면 | 115개(…)가 아니면 |

#### 2.3 함께 고칠 곳(같은 구현 커밋)

```text
[1] tools/ci/release-scope.mjs 34줄
찾을 글: const FEATURE_COUNT = 114;
바꿀 글: const FEATURE_COUNT = 115;

[2] docs/BUILD_ORDER.md 단계 줄 OPS-400 꼬리(721줄, `- [ ] OPS-400 `으로 시작)
찾을 글: 맡을 행 없음 — 새 기능 행으로(소유자 결정 2026-12-04 '추천대로', 다음 묶음)
바꿀 글: 맡을 행: F-03-8(소유자 결정 2026-12-04 '추천대로')

[3] docs/BUILD_ORDER.md F-03-7 행 비고(73줄, 한 곳)
찾을 글: OPS-400 꼬리의 추출 원천 T1(새 행 예정)과
바꿀 글: OPS-400 꼬리의 추출 원천 T1(F-03-8)과
```

- 단계 줄 머리(첫 쌍점까지)는 건드리지 않고 줄을 나누지 않는다(ADR-0418 결정 2). BUILD_ORDER 차이는 더한 행 1줄·고친 줄 2줄, v1-scope.md는 더한 1줄·고친 6줄, json은 더한 5줄, `release-scope.mjs`는 1줄이다.
- `docs/planning/05-portfolio-scope.md` §7, ADR 본문, PROGRESS·갈래 파일, 장부 범위는 고치지 않는다(§1.3, RECLASS-ROWS §1.3과 같다).

#### 2.4 시험 목록(시험 담당, `tools/ci/release-scope.test.mjs` 하나)

- 이름 꼴 `F-03-8-rows <번호> …`. 이름에 `C-T59` 같은 시나리오 ID·FR·POL·ASVS 태그를 넣지 않는다(장부가 이 시험을 그 항목의 시험으로 잘못 센다, RECLASS-ROWS §5).

| 번호 | 단언 | 기준 트리(114)에서 실패하는 까닭 |
| --- | --- | --- |
| 옛 ① ⓐ·ⓑ·② 고침 | 무대 `IDS`를 115개로(release 32·gate 6·frozen-local 77), ① ⓐ 이름과 기대 글을 `기능 115개(release 32, gate 6, frozen-local 77)`로, ① ⓑ는 마지막 기능(`F-01-115`)을 함께 빼면 `기능이 114개다(115개여야 한다)`·`분류 표 줄이 114개다(115개여야 한다)`, ②는 저장소 분류 수 `{ release: 39, gate: 0, 'frozen-local': 76 }`. 이름의 `RECLASS-ROWS ①`·`②` 머리는 둔다(ID 대조가 이 이름으로 찾는다) | 도구가 114를 요구한다 |
| ③ | 저장소 BUILD_ORDER 기능 표에 F-03-8 행이 한 번 있고, 칸 10개, 영역 `관제 콘솔`, 단계 칸을 `·`로 나눈 목록에 `OPS-400`이 들어 있음(같음이 아니라 들어 있음), 상태는 도구가 아는 상태 가운데 하나(글자 고정 안 함), 바로 앞 기능 행이 F-03-7. v1-scope.md 표에서도 바로 앞 행이 F-03-7이고 분류 `frozen-local`, json `class` `frozen-local`이고 `frozen`에 있다 | 행이 없다 |
| ④ | 저장소 BUILD_ORDER에 `맡을 행 없음 — 새 기능 행으로`가 없다. 줄 머리가 `- [ ] OPS-400 `이면 그 줄에 `맡을 행:?\s*F-03-8(?!\d)` 꼴이 있고, `- [x] OPS-400 `이면 꼬리는 보지 않는다(체크한 줄은 원문을 옮긴다, ADR-0190 결정 3). F-03-7 행 비고에 `(새 행 예정)`이 없다 | 옛 글이 있다 |

- 기준 트리 기대 [가정, 시험 담당이 다시 센다]: 23개 가운데 실패 10(① ⓐ·ⓑ·②·③·④와 무대가 통과해야 뜻이 있는 옛 시험 다섯 — RECLASS-ROWS §5의 다섯과 같은 이름), 통과 13. 구현 담당은 시험을 고치지 않는다.

#### 2.5 게이트(구현 뒤)

1. `node --test tools/ci/release-scope.test.mjs` → 23개 통과. 2. `node --test "tools/ci/*.test.mjs"` → 실패가 있으면 이 일이 바꾼 파일을 읽는 시험인지 적는다. 3. `node tools/ci/release-scope.mjs --check` → 기능 115개(release 39, gate 0, frozen-local 76). 4. `python -X utf8 tools/doc-check/check_all.py` → 오류 0, 경고가 기준보다 늘지 않음. 5. `node tools/ci/records.mjs --check`, `node tools/ci/ledger.mjs --check` → 0(장부 수가 기준과 같아야 한다). 6. `node tools/ci/brief.mjs --batch F-03-8 --out <작업 폴더 밖>` → 0(기준 트리에서는 2), `node tools/ci/ledger.mjs --batch F-03-8` → 0, 항목 0개. 7. RECLASS-ROWS §6 8의 린트 명령을 두 파일에. 8. `trace-check.mjs --ids "RECLASS-ROWS ①,RECLASS-ROWS ②,F-03-8-rows ③,F-03-8-rows ④"` → 대조 통과. 9. `roles-check`는 RECLASS-ROWS §7.3처럼 develop 판과 고친 판 둘 다 적는다.

### 3. 지금 상태(2026-12-05, `2f68c0374`에서 직접 확인)

| 무엇 | 지금 | 자리 |
| --- | --- | --- |
| 포트 모양 | `countRows`·`extract`가 요청 기록·항목·기간을 받고, 없으면 `undefined` | `services/ops-svc/src/modules/compliance/domain/ports.ts:247-266` |
| 기본값 | 둘 다 `undefined`를 돌려준다(값을 지어내지 않음) | `adapters/defaults.ts:22-34` |
| 행 수 세기 | 추출 요청 때 부르고, 던지면 `rowCounts`를 뺀다 | `application/data-requests.ts:232-237` |
| 뽑기 | 승인 요청 안에서 한 번 부른다. 결과를 파일 저장소에 넣고 SHA-256을 남겨 EXTRACTED, 감사 `DATA_REQUEST_EXTRACTED`(행위자 SYSTEM). 실패면 APPROVED에 남고 다시 뽑는 길이 없다 | `data-requests.ts:284·393-434` |
| 조립 | 실행 조립은 `core`만 넘긴다. 추출기·셈·파일 저장소는 기본값 | `src/main.ts:384-390`, `compliance.module.ts:85-88`, `app.module.ts:639-642` |
| 대상자·항목 열거 | 대상자 `ACCOUNT_ID·ORDER_NUMBER·PHONE·EMAIL`(최대 100), 항목 다섯 | `domain/data-request.ts:5-10`, openapi 1857~1863행 |
| 관리자 열람 기록 | `admin_data_access`의 `DATA_EXPORT`·`DATA_REQUEST` 값은 있으나 추출 때 쓰지 않는다 | `modules/audit/data-access.ts:17-18`, data.md 2764행 |
| 시험 | 가짜 추출기로 EXTRACTED까지 보는 HTTP·DB 시험은 있다. C-T17·C-T74는 장부 빈칸, C-T59 ⑥은 'ID만' | `test/compliance-data-requests.http.test.ts`, `test-int/compliance-records.int.test.ts`, `ledger --scope` |
| CSV 정화 | ops 법정 모듈의 조치 결과서 CSV가 수식 첫 글자를 막는다 | `domain/takedown-report.ts:32` |

### 4. 2단계 — 추출 원천 구현 범위

#### 4.1 정본이 정한 요구(자리만)

| 요구 | 정본 자리 |
| --- | --- |
| 승인된 범위(항목·기간)·요청서 대상자의 행만, 범위 밖 0건 | control-tower §9 '자료 추출·제출 승인' ①④·P7, C-T17, C-T59 ⑤, FR-034 수용 기준 |
| 항목별 행 수를 센 값으로 보인다 | §9 같은 행 ①, P3 |
| 항목의 뜻(예매 내역·구매자 정보(카드 번호 미저장)·접속기록(일시·IP·기기)·관련 게시물·통신이용자정보(성명·전화·ID·가입일)), 주민등록번호 없음 | POL-025, openapi `DataRequestCreate.dataItems` 설명 |
| 영장 없이 내지 않는 것(연결 그래프·행동 요약·TLS 지문·봇 라벨·조사관 의견) | §9 '법적 자료 요청서 검증' ③, ADR-0173 결정 6, C-T74 ⑤ |
| 받는 쪽에 이용 제한·안전조치 요청 문구 | §9 같은 행 ④, C-T74 ⑤, 개인정보 보호법 §18⑤ |
| 형식 PDF·CSV·XLSX, Content-Type은 `mediaType`, CSV·XLSX 수식 정화 | §9 ④, ADR-0162 결정 7, asvs control-tower 4.1.1 |
| 파일은 공개하지 않는 감사 저장소, 첨부로만, 조회 역할에 안 보임, P2 | data-classification 103행, asvs 5.3.1·3.2.1·8.1.2, §9 '접근 권한 통제' |
| 보관: 제공 대장 7년/1년, 제출 파일 사본 보관 기간 [확인 필요] | data-classification 102·103행, ADR-0162 결정 1 |
| 암호화: S3 SSE(KMS 있으면 KMS) | `s3-compliance-document-blobs.ts:17·49`, data.md §6 |
| 감사: 추출 사건(SYSTEM), 관리 계정 개인정보 열람 기록 `DATA_EXPORT` | `data-requests.ts:432`, data.md 2764행·3879행 |
| 실패하면 APPROVED, 같은 승인으로 다시 | §9 P7 |
| 직원 사본은 암호화 파일로 전하고 7일 [가정] 안에 지운다 | internal-management-plan §2 제12호(사람 절차, 이 행 밖) |

#### 4.2 항목별 자료 주인과 부를 길

| 항목·대상자 | 자료 주인과 표 | 지금 ops-svc가 부르는 길 | 이 행에서 |
| --- | --- | --- | --- |
| 대상자 → 계정(ACCOUNT_ID·PHONE·EMAIL) | identity-svc `account`(email·phone, data.md 97행) | 회원 코드로만 찾는 `FanAccountService.FindFanAccount`(ops-svc 신원만) | 새 RPC: 대상자 → 계정 ID 묶음 |
| 대상자 → 계정(ORDER_NUMBER) | purchase-svc `purchase_order.booking_no` | 내부 HTTP `/internal/v1/fans/by-number/{ref}`(팬 조회) | 새 RPC |
| SUBSCRIBER_INFO | identity `account`(전화·이메일·계정 ID·`created_at`). **성명 칸은 계정에 없다**: 선택 칸 `saved_booker_name`(저장된 예매자 성명)뿐이고 본인확인 기록에도 이름이 없다(data.md 97·117행) | `UnmaskFanAccount`(사유·하루 상한이 붙은 CS 열람) | 새 RPC(셈·뽑기). 성명을 무엇으로 낼지 [확인 필요](D-10) |
| BOOKINGS | purchase `purchase_order`(예매번호·회차·상태·금액·시각), 탈퇴 회원은 `retention.order_buyer` | 팬 조회 HTTP(가린 값) | 새 RPC(기간은 주문 시각), D-2 |
| BUYER_INFO | purchase `buyer_name`·`buyer_phone`, payment 결제 메타(수단 종류·승인 시각·금액, 카드 번호 없음) | 없음(payment) | purchase·payment 새 RPC |
| POSTS | core-svc review 모듈 `review`(관람 후기, 통보 대상 게시물) [가정: '관련 게시물' = 대상자가 쓴 후기] | 없음 | core 새 RPC |
| ACCESS_LOGS | ClickHouse `access_log`(`ts`·`client_ip`·`user_agent`·`account_id`, `data/clickhouse/access-log/001_access_log.sql:38-58`) | 관리 계정 줄만(`al_admin_reader`) | ops-svc 어댑터가 D-1 자격으로 직접 읽는다(접속기록 DB는 서비스 DB가 아니다) |

- [가정] 셋(D-10, 정본 묶음에서 control-tower §9에 적는다): ① PHONE·EMAIL는 identity 계정의 저장값과 같을 때만 그 계정으로 잇고, 남의 계정 주문의 예매자 칸(`buyer_phone`)으로 끌어오지 않는다(범위 밖 0건 쪽으로 좁힘). ② 기간은 사건 자료(BOOKINGS·BUYER_INFO 결제 메타·POSTS·ACCESS_LOGS)에만 걸고, SUBSCRIBER_INFO는 대상자당 한 줄이다. ③ 병합된 계정은 대표·흡수 계정을 함께 본다(FanAccountView `account_ids`와 같은 뜻).
- 상한 [가정]: 대상자 100(정본), 항목마다 행 상한(정본 묶음에서 정한다)을 넘으면 뽑기 실패로 APPROVED에 남기고 경보.

#### 4.3 계약 변경 범위(D-5)

- **추천 (가) 새 내부 gRPC**: `docs/architecture.md` §3.2는 내부 동기 호출을 gRPC로 하고 내부 REST는 예외 목록으로만 둔다. 자료 주인마다 **새 proto 파일 하나**를 두어 남의 갈래가 고치는 큰 파일(`identity.proto` 1,114줄, `core.proto` 1,027줄, `purchase/v1/account.proto`)과 겹치지 않게 한다[가정 이름]:
  - `docs/api/proto/peaket/identity/v1/authority_data.proto` — 대상자 → 계정 잇기, SUBSCRIBER_INFO 셈·뽑기
  - `docs/api/proto/peaket/purchase/v1/authority_data.proto` — 예매번호 → 계정, BOOKINGS·BUYER_INFO(예매자 칸) 셈·뽑기
  - `docs/api/proto/peaket/payment/v1/authority_data.proto` — BUYER_INFO 결제 메타
  - `docs/api/proto/peaket/core/v1/authority_data.proto` — POSTS
  - 모양 [가정]: 서비스마다 `CountAuthorityRows`·`ExtractAuthorityRows` 둘. 요청에 자료 요청 ID(감사 상관용, 읽기라 멱등 키 없음)·계정 ID 묶음·항목·기간, 응답은 고정 칸의 행과 다음 쪽 커서. 부르는 쪽은 ops-svc 신원만.
- 함께 바뀌는 것: `pnpm --filter @peaket/contracts gen`(proto 생성물 `packages/contracts/src/gen/proto/`), `pnpm --filter @peaket/api-client gen`(openapi를 안 바꾸면 차이 없음이 맞는지 확인), `docs/api/proto/README.md` '부르는 쪽 확인' 줄, 메시 원천 `deploy/platform/mesh/port-allow.yaml`과 그 생성기 출력(ADR-0285), `buf breaking`은 새 파일이라 깨짐 없음.
- openapi: D-6·D-7을 추천대로 하면 바뀌지 않는다. 형식 칸이나 다시 뽑기 경로를 고르면 openapi·contracts·api-client gen과 콘솔이 바뀐다.
- 대안 (나) 팬 조회 경로 재사용: 계약 변경이 작다. 그러나 목적이 CS 열람이라 사유·하루 열람 상한·감사 의미가 섞이고, 전화·이메일로 찾기·가입일·기간 거르기·탈퇴 보존·결제 메타·게시물이 없어 결국 칸을 더해야 한다. (다) 내부 HTTP: ops→core 통보 경로가 이미 그렇지만 §3.2가 예외로만 둔다. 둘 다 추천하지 않는다.

#### 4.4 ops-svc 쪽 바꿀 것(ops 조립 묶음)

1. `AuthorityDataCounter`·`AuthorityExtractor` 합본 어댑터: 대상자 잇기 → 항목별 자료 주인 호출 → 결과를 대상자·기간으로 **한 번 더 걸러**(받은 행이 범위 밖이면 버리지 않고 뽑기 실패로 본다 [가정]) → CSV(수식 정화, 머리에 요청 ID·항목·기간·이용 제한 문구) → `{ bytes, mediaType: 'text/csv' }`.
2. 접속기록 어댑터(ClickHouse, D-1 자격, `account_id`·`ts`로 거름).
3. 실행 조립: 추출기·셈·파일 저장소(S3 어댑터, 로컬은 S3 흉내 [가정])를 `main.ts`에서 넘긴다. 자격·주소가 없으면 local·ci만 기본값, 그 밖은 시작 실패 [가정](다른 포트의 규칙과 같게).
4. 다시 뽑기 정비 작업(D-7): APPROVED이고 제출 파일이 없는 건을 [가정 주기]로 다시 뽑는다. 같은 버전 비교로 두 파드가 겹쳐도 한 번만 EXTRACTED.
5. 감사: 뽑기 성공 때 `admin_data_access`에 `DATA_EXPORT`/`DATA_REQUEST`, 대상 건수·형식(관리 계정은 승인한 commander [가정]). 정형 로그·감사 payload에 대상자 식별값·행 내용을 싣지 않는다(`ports.ts:212`).
6. 시험(통합, Docker): C-T59 ⑤ 끝(REVISE 뒤 다시 요청 → 승인 → EXTRACTED, 파일 안 범위 밖 0건)·⑥, C-T17(CDR 요청의 ACCESS_LOGS, 범위 밖 0건·대장), C-T74 ⑤(파일에 금지 칸 없음·문구 있음). 원천 서비스는 진짜로 띄우거나 그 서비스 시험이 고정한 흉내 서버를 짝으로 쓴다(시험 안티패턴 '짝 없는 가짜' 금지).

#### 4.5 다른 갈래와 겹칠 위험(최근 3일 바뀐 파일 수, `git log --since='3 days ago'`)

| 자리 | 최근 변경 | 위험 | 줄이는 법 |
| --- | --- | --- | --- |
| core-svc | src 319·test 109·migrations 25 | 높음(알림·포렌식 갈래) | 새 모듈 폴더·새 proto 파일, 마이그레이션 없음(읽기만) |
| purchase-svc | src 89·migrations 14 | 중간 | 같음. 보존 읽기 역할(D-2)은 DB 역할 마이그레이션이 필요할 수 있어 번호 나누기 규칙을 따른다 |
| identity-svc | src 11 | 낮음~중간(알림 갈래 계정 병합 막힘) | 새 proto 파일 |
| payment-svc | src 15 | 중간 | 같음 |
| ops-svc | src 373 | 높음(같은 갈래 콘솔·명령 묶음, 다른 갈래 CS) | compliance 모듈 안 새 어댑터 파일, `main.ts`는 몇 줄 |
| `deploy/platform/mesh/port-allow.yaml`·proto README | 여러 갈래가 더함 | 중간 | 합치기 직전 HEAD에서 다시 붙인다 |

#### 4.6 묶음 나눔(D-8)

| 묶음 | 하는 일 | 바뀌는 곳 | 어림 |
| --- | --- | --- | --- |
| `F-03-8-rows` | 이 계획 §2(행·개수) | `tools/ci/release-scope*`, BUILD_ORDER, v1-scope 둘 | 0.25 |
| `F-03-8-canon` | 새 ADR(D-1·D-2·D-5~D-7·D-10), control-tower §9·§13·§16, architecture §3.2 gRPC 행, data.md §6(D-1·D-2 자격), observability §9 사용자 표, asvs(§5), proto 파일 넷 + contracts gen + 메시 원천. 시험: contracts `gen:check`, proto 정적 검사 | 문서·`docs/api/proto`·`packages/contracts/src/gen`·`deploy/platform/mesh` | 0.75 |
| `F-03-8-src` | 자료 주인 넷의 gRPC 서버(부르는 쪽 확인·범위 거르기·행 상한) 시험 먼저. 무거우면 identity+purchase(SUBSCRIBER_INFO·BOOKINGS·예매자 칸, C-T59 ⑤⑥에 충분)와 payment+core로 둘로 나눈다 | 각 서비스 새 모듈 | 1.50 |
| `F-03-8-ops` | §4.4 | ops-svc compliance 어댑터·`main.ts` | 1.00 |
| `F-03-8-stage` | T2: console-commands 무대에 identity·purchase(필요하면 payment·core)와 S3 흉내를 켜 SCR-032 승인 → EXTRACTED → 내려받기 → 제출 기록(Chromium·Firefox) | `tools/web-checks/console-commands/` | 0.50 |

- 합 4.00일 [가정]. 차례는 위 표 순서이고, `-src`와 `-ops`는 계약이 고정된 뒤 갈래가 둘이면 함께 갈 수 있다(ops 쪽은 그 서비스 시험이 쓰는 흉내 서버를 짝으로).
- 묶음마다 장부 범위를 좁혀 적는다(제안: `C-T17, C-T59 ⑤, C-T59 ⑥, C-T74 ⑤, control-tower:v5.0.0-2.2.3`). 이 행의 장부 범위 칸은 `-src` 시작 때 감독이 채운다.

### 5. 보안 추적 표·운영 확인 표(CLAUDE.md 절대 규칙)

- **보안 추적 표: 있다, 더할 줄이 있다.** `docs/security/asvs/control-tower.md`가 자료 추출을 이미 판정한다(2.2.3 범위 안인지, 2.3.1 순서, 4.1.1 Content-Type·수식 정화, 5.3.1 비공개 버킷, 8.1.2·8.2.2 역할·요청자≠승인자, 14.1.1 제출 파일 P2, 통신비밀보호법 행). 정본 묶음이 더할 것 [가정]: ① 새 내부 gRPC의 부르는 쪽 확인(ops-svc 신원만, 메시 허용 목록)과 응답의 최소 칸 — 8.2.x '서버 구현' 칸 또는 새 줄, ② 접속기록 추출 자격(D-1)의 권한 범위 — 14.2.4 또는 법률 행 비고, ③ 자료 주인 서비스의 로그에 행 내용을 남기지 않음 — 16.x. 자료 주인 서비스 쪽 표(auth.md·payment.md·seat-hold.md·catalog-review.md)는 그 서비스 코드가 바뀌므로 각 표의 '서버 구현' 칸에 한 줄씩 가리킨다.
- **운영 확인 표: 없다, 더한다.** control-tower §16(595~608행)에 자료 추출 줄이 없다. 정본 묶음이 한 줄을 더한다 [가정 값]: 확인할 동작 '승인된 자료 요청이 제출 파일로 뽑힌다' / 사건·필드 `DATA_REQUEST_APPROVED`·`DATA_REQUEST_EXTRACTED` 감사 사건, APPROVED에 머문 건 수와 가장 오래 머문 시간(제안 지표) / SLI 승인 뒤 추출까지 걸린 시간 / 패널 법정 조치 패널 / 경보 APPROVED가 [가정] 시간을 넘거나 제출 기한이 [가정] 시간 안인데 미추출이면 SEV / 배포 뒤 확인 로컬 무대에서 C-T59 ⑤를 돌린다.
- 두 표는 `F-03-8-canon`(구현 전)에 쓴다. 1단계 `-rows`는 행만 넣는 도구·문서 일이라 두 표가 필요 없다(RECLASS-ROWS와 같다).

### 6. 차례와 담당(1단계 `F-03-8-rows`)

1. 계획(이 커밋) → 2. 시험(§2.4, 기준 트리에서 실패 확인) → 3. 시험 리뷰(새 세션) → 4. 리뷰 반영·고정 → 5. 구현(§2.1~§2.3를 커밋 하나로) → 6. 검증(새 세션, §2.5, B등급이지만 roles-check develop 판 때문에 RECLASS-ROWS §7.3처럼 둔다) → 7. 기록(감독).
- 커밋 꼬리말: `Role`·`Agent-Session`·`Agent-Model`·`Batch: F-03-8-rows`. plan·review·verify는 `docs/`만 바꾼다. 커밋 전 `git diff --cached --name-only`로 자기 파일만.
- 2단계 묶음(`-canon`~`-stage`)은 D-1~D-10이 정해진 뒤 묶음마다 계획 파일을 따로 쓴다.

## 실패 확인

- **돌린 명령**(작업 폴더 뿌리): `node --test --test-reporter=tap tools/ci/release-scope.test.mjs`. 트리는 기준 `ddc0e4850`(계획·소유자 결정 커밋) 위에 이 시험 커밋만 얹은 구현 전 트리다.
- **결과**: 시험 23개 가운데 실패 10개, 통과 13개. §2.4의 기대와 같다. 실패는 모두 §2.4가 적은 까닭으로 났다(문법·경로·도우미 오류로 난 실패는 없다).

| 시험 | 까닭(실제 메시지) |
| --- | --- |
| RECLASS-ROWS ① ⓐ 맞는 무대(기능 115개)는 --check를 통과한다 | 끝 코드 1. `막음: docs/BUILD_ORDER.md: 기능이 115개다(114개여야 한다)`, `막음: docs/release/v1-scope.md: 분류 표 줄이 115개다(114개여야 한다)` |
| RECLASS-ROWS ① ⓑ 기능 하나를 함께 뺀 무대(114개)는 개수 검사에 막힌다 | 114개 무대가 `기능 114개(release 32, gate 6, frozen-local 76)`로 통과해 끝 코드 0 |
| frozen-local 기능도 BUILD_ORDER 상태가 완료면 통과한다(ADR-0410 결정 8) | 개수 오류로 끝 코드 1 |
| --release는 릴리스 가지에서 맞는 무대를 통과한다 | 개수 오류로 `--check`가 먼저 막아 끝 코드 1 |
| --release는 릴리스 가지가 아니면 실패한다 | 표준 오류에 개수 오류 두 줄뿐이고 `release/* 또는 main이 아니다`가 없다 |
| --release는 릴리스 플래그에 섞인 동결 기능을 잡는다 | 같은 까닭으로 `동결 기능 F-01-40가 릴리스 플래그에 있다`가 없다 |
| --release는 마이그레이션 주석에 섞인 동결 기능을 잡는다 | 같은 까닭으로 `동결 기능 F-01-40가 마이그레이션에 있다`가 없다 |
| RECLASS-ROWS ② 저장소의 v1 범위는 39·0·76이고 gate가 없다 | `--check`는 통과하지만 분류 수가 `frozen-local` 75다(76이어야 한다) |
| F-03-8-rows ③ 기능 표·분류 표·manifest에 F-03-8(관제 콘솔·B·OPS-400)이 F-03-7 바로 뒤에 한 번 있다 | `docs/BUILD_ORDER.md 기능 표에 F-03-8 행이 0개다(1개여야 한다)` |
| F-03-8-rows ④ 단계 줄 OPS-400 꼬리가 F-03-8을 가리키고 '맡을 행 없음 — 새 기능 행으로'·'(새 행 예정)'이 사라진다 | `docs/BUILD_ORDER.md에 '맡을 행 없음 — 새 기능 행으로'가 남은 줄: 721` |

- **통과한 13개**: 끝 코드 1을 기대하는 옛 무대 시험 열 개(찾는 오류 글이 개수 오류와 함께 나온다), `RECLASS-ROWS ③`·`④`(앞 묶음이 넣은 행 넷은 그대로다), `--help`. 옛 무대 열 개는 기준 트리에서 아무것도 증명하지 않고 구현 뒤 다시 뜻을 갖는다(RECLASS-ROWS §5와 같다).
- **맞는 구현이면 통과하는지**(작업 폴더 밖 임시 폴더, 커밋하지 않음): 도구·시험·`git-fixture.mjs`와 BUILD_ORDER·v1-scope md·json 사본에 §2.1·§2.2(분류 표 줄과 json 두 곳)·§2.3 [1]~[3]을 글자 그대로 적용했다(행 글은 이 계획의 코드 블록에서 그대로 읽음, 개수 문장은 시험이 보지 않아 적용하지 않음). `release-scope.mjs --check` → `기능 115개(release 39, gate 0, frozen-local 76), gates 0개, frozen 76개`, 시험 23개 모두 통과.
- **틀린 구현 표본**(같은 사본에서 하나씩): 등급을 A로 → ③만 실패. F-03-7 비고에 `(새 행 예정)`을 남김 → ④만 실패. 꼬리를 `맡을 행: F-03-80`으로 → ④만 실패. json `frozen` 배열에서 F-03-8을 뺌 → ②·③ 실패. 단계 줄을 `- [x] OPS-400`으로 체크(꼬리를 보지 않는 경우) → 23개 모두 통과(의도한 것).
- **계획과 다르게 한 곳**(모두 단언을 더하거나 넓힌 것이다):
  - ③에서 등급 칸이 `B`인지도 본다(소유자 결정 D-4, 감독 지시). 상태는 §2.4대로 글자를 고정하지 않는다.
  - ④의 `(새 행 예정)` 검사는 F-03-7 행의 비고 칸이 아니라 행 전체에서 본다(칸 나누기에 기대지 않으려고. 비고 밖에 그 글이 있어도 남은 것으로 본다).
  - ①ⓐ의 표준 출력은 앞 묶음처럼 `…, gates 6개, frozen 77개`까지 본다.
- **다른 시험**: `tools/ci/*.test.mjs` 가운데 기능 수(114)나 `v1-scope.json`을 읽는 것은 이 파일 말고 `f083-reports.test.mjs` 하나이고, 그 시험은 F-08-3의 class와 MSR-030·MSR-080 커밋만 보므로 행 수와 무관하다. 그래서 고치지 않았다.
- **린트**: `npx --no-install eslint --no-config-lookup --rule '{"no-unused-vars":"error","no-redeclare":"error","no-dupe-keys":"error","no-unreachable":"error","no-constant-condition":"error"}' tools/ci/release-scope.test.mjs` → 오류 0(RECLASS-ROWS §6 8과 같은 명령).

## 리뷰

### 시험 리뷰(claude-console-F-03-8-rows-test-review, 2026-12-05 02:46~)

**판정: 통과 — 시험 고정.** 바뀐 기대 값(기능 115개, 무대 release 32·gate 6·frozen-local 77, 저장소 39·0·76, 개수 오류 문구 114/115)이 계획 §2와 도구 `FEATURE_COUNT` 한 곳 변경(114→115)에 맞는다. 영역은 도구가 BUILD_ORDER와 분류 표를 맞대어 본다. ③은 행 0·2개, 다른 자리, 칸 수, 다른 영역·등급(B), 단계에 OPS-400 없음, 분류 표 두 번·다른 자리·분류 틀림, json `features`·`frozen` 빠짐을 잡고, ④는 '맡을 행 없음 — 새 기능 행으로' 잔존, 단계 줄 0·2개, `F-03-80`, F-03-7 행의 '(새 행 예정)'을 잡는다. 행 칸 글(완료 정의·비고)은 보지 않아 맞는 구현을 막지 않는다. `node --test tools/ci/release-scope.test.mjs` 통과 13·실패 10(시험 커밋 기록과 같음).

- TR-01(참고): 분류 표 '출시 근거' 칸·json `reason` 글은 시험이 보지 않는다 — `--check`·문서 점검과 구현 몫, 과하게 좁히지 않는 선택.
- TR-02(참고): 단계 줄을 `[x]`로 체크하면 ④가 꼬리를 보지 않는다 — 계획 의도(ADR-0190 결정 3).

## 시험 결과

**구현(claude-console-F-03-8-rows-impl, 2026-12-05)**: §2.1·§2.2·§2.3 [1]~[3]을 글자 그대로 넣었다. 바꾼 파일은 `tools/ci/release-scope.mjs`(`FEATURE_COUNT` 115), `docs/BUILD_ORDER.md`(F-03-7 뒤 F-03-8 행, 상태 `대기`, OPS-400 꼬리 '맡을 행: F-03-8(…)', F-03-7 비고 '(F-03-8)'), `docs/release/v1-scope.md`(F-03-7 뒤 한 줄, 3·5·19·22줄 개수, §6 법정 목록, §7 115개), `docs/release/v1-scope.json`(`features`의 F-03-8, `frozen` 배열)다. 19줄의 상태 넷은 그날 §2 표(BUILD_ORDER와 같음)로 다시 세었다: 앞 문장의 `동결` 17·`일부 완료` 24·`완료` 28·`대기` 6은 이미 낡아 있었고(넣기 전 15·23·32·5), 넣은 뒤 `동결` 15·`일부 완료` 23·`완료` 32·`대기` 6, 합 76이다. 그 밖에 기능 수 114를 적은 정본·문서는 없었다(`docs/planning`·`docs/release`·`docs/00-summary.md`·`docs/architecture.md`·`docs/BUILD_ORDER.md`·`docs/PROGRESS.md`·`tools/ci/*.mjs`를 찾음).

- `node --test tools/ci/release-scope.test.mjs` → 23개 모두 통과. `node tools/ci/release-scope.mjs --check` → `기능 115개(release 39, gate 0, frozen-local 76), gates 0개, frozen 76개`.
- `node --test "tools/ci/*.test.mjs"` → 1287개 가운데 통과 1275, 실패 7, 건너뜀 5. 실패는 이 묶음 탓이 아니다: `claude-hooks.test.mjs`의 CH-02 ②·CH-04 ①②·CH-05 ①·CH-12 ①② 여섯(훅 판정이 기대와 다름, 이 묶음 파일을 읽지 않음)과 `gateway-routes.test.mjs`의 D-T42 ①②(저장소 게이트웨이 라우트 생성물의 계약 sha256이 지금 openapi와 다름, `node tools/ci/gateway-routes.mjs --check`도 같은 까닭으로 실패 — develop에서 openapi를 고친 앞 커밋 몫, 이 묶음은 openapi·`deploy/gateways`를 건드리지 않음).
- `python -I -X utf8 tools/doc-check/check_all.py` → 오류 0, 경고 14(이 묶음 파일에 걸린 경고 없음). `node tools/ci/ledger.mjs --check` → 장부가 맞다(항목 4362개). `node tools/ci/records.mjs --check` → 맞다. `node tools/ci/ledger.mjs --batch F-03-8` → 항목 0개. `node tools/ci/brief.mjs --batch F-03-8 --out <작업 폴더 밖>` → 끝 코드 0.
- 린트(RECLASS-ROWS §6 8의 명령)를 `tools/ci/release-scope.mjs`에 → 오류 0. `trace-check.mjs`는 `--report`가 필요해 검증 담당 몫으로 둔다.
- 계획과 다르게 한 곳: 없다(시험 파일은 고치지 않았다).

## 검증

(검증 담당이 채운다. 검증 커밋이 없으면 이 절은 이 줄로 둔다)

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-console-F-03-x-extract-plan | claude-opus-5-5 | 2026-12-05T02:05+09:00 | 2026-12-05T02:26+09:00 |
| test | claude-console-F-03-8-rows-test | claude-opus-5-5 | 2026-12-05T02:40+09:00 | 2026-12-05T02:46+09:00 |
| review | claude-console-F-03-8-rows-test-review | claude-sonnet-5-5 | 2026-12-05T02:46+09:00 | 2026-12-05T02:47+09:00 |
| impl | claude-console-F-03-8-rows-impl | claude-opus-5-5 | 2026-12-05T02:47+09:00 | 2026-12-05T03:22+09:00 |
