# 분야 편 23: 일정·진행·검토 기록

- **맡는 정본**: [docs/wbs/wbs.md](../../wbs/wbs.md)(작업 분류 체계, 표 원본은 `docs/wbs/wbs.csv`), [docs/BUILD_ORDER.md](../../BUILD_ORDER.md), [docs/PROGRESS.md](../../PROGRESS.md), [docs/review/consistency-review.md](../../review/consistency-review.md), [docs/review/tech-review.md](../../review/tech-review.md), [docs/review/open-items.md](../../review/open-items.md), [docs/00-summary.md](../../00-summary.md), [docs/00-diagnosis.md](../../00-diagnosis.md), [docs/features/README.md](../../features/README.md), 검토 및 문서 거버넌스 관련 ADR 29건(§5).
- **규범이 아니다**: 정본을 풀어 쓴 해설이다. 숫자와 규칙이 정본과 다르면 정본이 맞다([ADR-0177](../../adr/0177-walkthrough-explain-in-interview.md)).
- **한 판 문서와의 관계**: [한 판 문서](../01-system-design.md) 18단계가 만드는 순서를 짧게 말한다. 지금 진행 상태와 잰 값은 [현황 한 장](../00-status.md)에 있다. 이 편은 일을 어떻게 나누고 확인했는지, 그 방법이 왜 여러 번 바뀌었는지를 말한다.

## 1. 이 문서가 정하는 것

> **30초 설명**: "설계 문서를 원본으로 두고 코드를 만들었습니다. 요구사항, 정책, 화면마다 번호를 붙여서, 문서끼리 어긋나면 점검 도구가 찾습니다. 혼자 만들지만 AI 작업자를 여럿 썼고, 일하는 방법은 비용과 놓친 결함을 재면서 여러 번 바꿨습니다. 지금은 구현하면서 위험한 곳만 시험하고, 한 플랫폼이 다 만들어지면 만들지 않은 쪽이 넓게 시험합니다. 기능은 118개 가운데 82개가 정한 등급까지 끝났고, 플랫폼 QA는 아직 시작하지 않았습니다."

### 확인하는 층

```mermaid
flowchart LR
    D["정본 문서"] --> L["문서 점검 도구<br/>번호 · 링크 · 표 · 계약"]
    D --> C["코드"]
    C --> T["구현 중 시험<br/>핵심 규칙 · 난 버그"]
    T --> Q["플랫폼 QA<br/>대기"]
    Q --> R["출시 QA<br/>대기"]
    D --> A["완성 장부<br/>판정 기준마다 검증이 있나"]
    A --> Q
```

| 층 | 무엇을 잡나 | 못 잡는 것 |
| :--- | :--- | :--- |
| 문서 점검 도구 | 없는 번호, 깨진 링크, 어긋난 합계 | 글의 뜻이 틀린 것 |
| 사람과 AI의 문서 검토 | 두 문서가 다른 말을 하는 곳, 지나친 설계 | 만들어 봐야 아는 것 |
| 구현 중 시험 | 돈, 좌석, 순번 규칙의 틀림 | 여러 기능이 함께 돌 때의 틀림 |
| 플랫폼 QA와 출시 QA | 전체 흐름, 장애, 보안, 부하 | 아직 하지 않았다 |

### 개발 방법이 바뀐 차례

| 때 | 방법 | 왜 바꿨나 |
| :--- | :--- | :--- |
| 2026-10-30 | 정본에서 옮긴 명세로 개발([ADR-0167](../../adr/0167-spec-driven-cycle-openspec-browser-check-after-verify.md)) | 정본의 사본을 아무도 읽지 않고, 정본이 바뀌면 낡았다. 11-02에 뺐다([ADR-0178](../../adr/0178-drop-openspec-develop-from-canon.md)) |
| 2026-11-10 | 단계 대신 기능 묶음과 완성 장부([ADR-0256](../../adr/0256-feature-batches-completion-ledger-risk-grades.md)) | 잘게 나눌수록 기다림과 기록이 일보다 커졌다 |
| 2026-11-16 | 계획·시험·구현·리뷰·검증을 다른 작업자가 맡음([ADR-0270](../../adr/0270-independent-agents-per-role-test-first.md), [ADR-0281](../../adr/0281-implementation-first-independent-tests.md)) | 자기가 만든 것을 자기가 확인하면 놓친다 |
| 2026-11-18 | 갈래를 다섯으로 늘리고 합치기는 한 줄로([ADR-0286](../../adr/0286-five-lanes-by-code-area-single-merge-queue.md)), 기록 줄이기([ADR-0283](../../adr/0283-cut-batch-overhead-keep-high-yield-checks.md)) | 동시에 하면 빨라지지만 같은 파일을 두고 부딪친다 |
| 2026-11-22 | 화면부터 DB까지 한 번에 끝내는 2~5일 기능([ADR-0354](../../adr/0354-feature-vertical-slices-after-cutover.md)) | 층마다 나누면 끝까지 이어 본 것이 없었다 |
| 2026-11-23 | 시험을 먼저 쓰고 고정([ADR-0372](../../adr/0372-tdd-frozen-tests-no-post-impl-review.md)), 핵심 기능만 뒤에 한 번 더 리뷰([ADR-0381](../../adr/0381-agrade-post-impl-review.md)) | 구현에 맞춰 시험이 느슨해지는 것을 막으려고 |
| 2026-12-04 | 기능마다 어디까지 만들지 등급을 정함([ADR-0410](../../adr/0410-production-design-and-low-cost-demo-deployment.md), [ADR-0418](../../adr/0418-step-lines-close-at-target-grade.md)) | 외부 계약이 있어야 끝나는 일 때문에 완료를 셀 수 없었다 |
| 2026-12-12 | 푸시를 하루 한두 번으로 묶음([ADR-0453](../../adr/0453-split-ci-jobs-and-batch-develop-pushes.md)) | CI를 기다리는 시간이 컸다. 대신 무엇이 깨뜨렸는지 찾기 어렵다 |
| 2026-12-23 | 구현 중에는 필요한 곳만, 넓은 시험은 플랫폼 QA에서([ADR-0523](../../adr/0523-build-first-then-platform-qa.md)) | 화면과 규칙이 바뀔 때마다 넓은 시험을 다시 고쳐야 했다 |

**지금 방법의 약점**: 넓은 시험을 뒤로 미뤘으니 결함을 늦게 찾을 수 있다. 그래서 좌석, 결제 중복, 순번은 미루지 않는다. `구현됨`은 완료로 세지 않고, 한 작업자가 구현과 QA를 함께 맡지 못하게 도구가 본다([ADR-0516](../../adr/0516-run-roles-check-in-agent-hook.md)).

2026-11-23에는 기한에 맞추려고 범위를 잘라 멈췄다가([ADR-0373](../../adr/0373-seven-day-completion-scope-and-light-process.md)), 12-06에 모두 풀었다([ADR-0443](../../adr/0443-unfreeze-all-frozen-scope.md)).

## 2. 절마다 읽기

| 정본 절 | 무엇을 정하나 | 왜 | 해설서에서 |
| --- | --- | --- | --- |
| docs/wbs/wbs.md §1 전제 | 1인 + AI 코딩 도구, 주 40시간, 일 단위 어림, 실행 방식(최소 기반 → v0(처음 만들 법한 단순한 설계) → 증명 핵심), 가상 팀 9개 | 1인이라 차례대로 한다. 일수는 어림이라 처음 끝내는 묶음 뒤 '계획 일수 합 ÷ 실제 일수 합'으로 다시 어림한다(중간-001) | — |
| docs/wbs/wbs.md §2 단계 요약 | Phase 0~7의 일수·주·범위·KPI 게이트(K1~K10, 수치로 증명할 기술 문제 열 가지) | Phase 0~7은 원문 로드맵 충돌 C-04의 결정이다. 원문 범위만 떼면 169.5일로 원문 중앙값 35주와 비슷하다 | — |
| docs/wbs/wbs.md §3 작업 분해(3레벨) | Phase별 작업 표(ID·작업·산출물·담당·추정·선행·관련 ID·상태) | 3일 넘는 작업은 착수 전에 하루~사흘 단계(①②)로 나눈다. 검토와 AI 작업 지시가 쉽고 실제 속도를 단계로 잰다 | — |
| docs/wbs/wbs.md §4 마일스톤 | M0~M7과 M2a의 누적 주와 통과 기준 | M2a(증명 핵심)는 가장 큰 위험(대기열·좌석·결제가 몰림과 장애에서 버티는지)을 먼저 재려고 더했다(중간-111) | — |
| docs/wbs/wbs.md §5 의존 관계 | Phase 흐름도와 지킬 선행 관계 | Phase 3·4·5는 기술 의존이 없어 순서를 바꿀 수 있다. 외삽(잰 범위의 결과를 식으로 늘려 더 큰 규모를 구하는 것) 보고서(6.1.1)는 관제와 봇 방어 뒤라야 의미가 있다 | — |
| docs/wbs/wbs.md §6 늘어난 범위 | 질문 답변과 추가 요청으로 늘어난 작업과 근거(503줄) | 일정이 어디서 늘었는지 추적한다. 순증 394.75일 | — |
| docs/wbs/wbs.md §7 남은 결정과 외부 확인 | 결제사 한도, 상표, 법률 검토, 계약 조건 등 16항목 | 외부 값이 없어도 추정 상한으로 진행하는 길을 함께 적는다 | — |
| docs/wbs/wbs.md §8 리스크와 버퍼 | 1인의 한계, 100만은 외삽, 버퍼 | 어림이라 버퍼를 따로 두지 않는다. 크게 늘면 커머스(7.1)·판매 현황(7.2.1) 등을 출시 뒤로 미룬다. 사후 포렌식(판매 뒤 부정 예매 조사) 7.7은 Must라 미루지 않는다 | — |
| docs/BUILD_ORDER.md 머리 규칙 | 원본은 WBS, 단계 줄 형식, 체크, '대기: OPEN[번호]', '소유자 몫' | 단계 하나를 턴 하나 크기로 둔다. 둘이 다르면 WBS가 이기고, 체크가 진행 표시의 단일 기준이다 | — |
| docs/BUILD_ORDER.md '전환점(2026-11-22, ADR-0354)' | 옛 묶음에서 기능 단위로 넘어간 날의 상태 | 두 규칙이 섞이지 않게 | — |
| docs/BUILD_ORDER.md '플랫폼 QA(2026-12-23, ADR-0523)' | 플랫폼 다섯과 출시 QA의 상태(모두 대기) | 구현됨과 확인됨을 가른다 | — |
| docs/BUILD_ORDER.md '기능 단위 계획(2026-11-22 전환, ADR-0354)' | 기능 118개의 영역·등급·완료 정의·상태 | 지금 할 일의 목록 | — |
| docs/BUILD_ORDER.md '전환 대조(2026-11-22)' | 옛 단계가 어느 기능으로 갔는지 | 잃어버린 단계가 없게 | — |
| docs/BUILD_ORDER.md '전환 전 실행 기록(2026-11-22까지)' | 옛 묶음 표와 결과 | 기록으로만 남긴다 | — |
| docs/BUILD_ORDER.md 'Phase 1 — 최소 기반 (WBS Phase 0 일부)' | 화면 퍼블리싱, 기반, 포렌식 수집 칸 | v0를 만들 바탕 | — |
| docs/BUILD_ORDER.md 'Phase 2 — v0 베이스라인 (WBS Phase 1, M1)' | 줄 세우기를 단순하게 만든 비교 기준과 그 측정 | 무엇이 먼저 무너지는지 재야 개선을 말한다 | — |
| docs/BUILD_ORDER.md 'Phase 3 — 구간 1: 증명 핵심 마무리와 화면 바탕 (M2a, 갈래 셋, ADR-0189)' | 대기열·좌석·결제의 핵심 | 가장 큰 위험을 먼저 본다 | — |
| docs/BUILD_ORDER.md 'Phase 4 — 구간 2: 서비스로 나눈 v1 온세일과 봇 방어 (M0·M1 마감, M2, M3, 갈래 셋)' | 서비스 분리, 게이트웨이, 봇 방어, 계정 | 핵심이 돈 뒤에 나눈다 | — |
| docs/BUILD_ORDER.md 'Phase 5 — 구간 3: 관제·관측과 현장 입장·취소 (M4, M5, 갈래 셋)' | 운영 명령, 경보, 월렛, 스캐너, 취소 | 판매 뒤의 흐름 | — |
| docs/BUILD_ORDER.md 'Phase 6 — 구간 4: 커머스·정산·법정 조치·사후 포렌식과 출시 준비 (M6, M7, 갈래 셋)' | 상품, 정산, 조사, 측정 보고서 | 출시에 필요한 나머지 | — |
| docs/BUILD_ORDER.md 'Phase 7 — 구간 5: 인프라 구축 (소유자 결정 2026-11-21 "추천대로 반영", ADR-0332)' | AWS 구성 코드와 정적 검사 | 운영에 올리지 않고 코드까지 | — |
| docs/PROGRESS.md '턴 규칙' | 턴 하나에 단계 하나, 코드는 정본 기준 절차(맞출 정본 ID만 고르고 시험 먼저, 끝에 ID 대조), 끝낼 때의 순서, 멈추고 물을 일, 소유자 몫 | 루프가 혼자 돌아도 기록이 같은 순서로 남고, 되돌리기 어려운 일은 사람에게 묻는다 | — |
| docs/PROGRESS.md '다음 할 일' | 다음 실행 대상 작업 단계 | 위에서부터 첫 빈 칸 단계가 다음이다 | 한 판 18단계 |
| docs/PROGRESS.md '미해결' | 소유자 결정을 기다리는 미해결 의사결정 목록 (OPEN 번호 체계) | 정본에 없고 방향을 바꾸는 결정은 루프가 정하지 않는다 | — |
| docs/PROGRESS.md '진행 로그' | 턴마다 한 줄: 무엇을, 어떤 정본 ID에 맞춰, 시험 결과, R-번호 | 단계마다 무엇을 확인했는지 추적한다 | — |
| docs/review/consistency-review.md §1 결과 요약 | 점검 항목별 방법(`check_all.py` 하위 검사)과 결과, ID 정의 수 | 손으로 센 수 대신 도구 출력을 옮긴다(00-summary §8) | — |
| docs/review/consistency-review.md §2 추적표 | FR → 화면 → UI 명세 → 설계 위치 → ADR → 상태(완료·예정·부분·시스템) | 요구사항마다 설계 위치와 아직 쓰지 않은 것을 보인다 | — |
| docs/review/consistency-review.md §3 문제 해결 대장 | R-번호마다 이슈, 영향 문서, 조치, 상태 | 고친 이유와 범위를 번호 하나로 가리킨다. 커밋 메시지와 00-summary §4가 이 번호를 쓴다 | — |
| docs/review/consistency-review.md §4 숫자 일치표 | 핵심 숫자마다 쓰인 모든 문서 위치 | 숫자를 바꿀 때 함께 고칠 곳을 찾는다 | — |
| docs/review/consistency-review.md §5 상태·이벤트 정의 대조 | 엔터티마다 planning/03 상태도와 API·기능 설계의 값 | 상태 이름이 문서마다 다르면 구현이 갈린다 | — |
| docs/review/consistency-review.md §6 용어 점검 | 쓰지 않을 동의어 → 표준어 치환 기록 | 같은 것을 한 이름으로 부른다 | — |
| docs/review/consistency-review.md §7 토큰·키 종류 대조 | 토큰·키마다 발급·검증 주체, 수명, 명세 위치 | 보안 토큰의 규칙이 문서마다 같아야 한다 | — |
| docs/review/consistency-review.md §8 원 요구 조건 12개 추적 | 원문 §19의 조건 12개와 충족 방안 | 처음 요구가 어디서 채워졌는지 보인다. 1번(학습 목록 전부 조합)은 2026-10-27에 바뀌었다 | — |
| docs/review/consistency-review.md §9 기획 버전 판정 | 기획 v1.0 승인(2026-10-09) | 충돌 C-01~C-05를 모두 정해 v0.9에서 올렸다 | — |
| docs/review/consistency-review.md §10 필체 수정 후 정합성 점검 | 2026-10-12 문체를 다듬은 뒤 수정 전 판과 대조(R-39), §10.1·§10.2 | 문체를 바꾸다 근거 표·숫자가 빠졌다. 문체는 두고 내용만 되살렸다 | — |
| docs/review/consistency-review.md §11 해설서 검토에서 찾은 어긋남 | 2026-11-01 해설서를 쓰며 찾은 어긋남 세 묶음 | 정본끼리 대조하자 어긋남이 드러났다. ADR은 상태 줄로, 살아 있는 문서는 그 자리에서 고쳤다 | 한 판 2·11·18단계(근거 빈 곳만) |
| docs/review/tech-review.md §0 한눈에 보기 | 범위, 4,865행, 판정 다섯, 고칠 것 326건, 소유자 전제(2판) | 개발량은 판정 이유가 아니다. 깊이는 기술마다 '왜·얼마나 나은가·언제 바꾸나'가 있는지로 본다 | — |
| docs/review/tech-review.md §1 총평 | 잘된 것, 문제가 몰린 곳 셋, 면접관이 볼 한 줄 | 핵심 경로는 기법이 아니라 값과 경계를 고칠 일이었다 | — |
| docs/review/tech-review.md §2 먼저 고를 순서(제안) | 고르는 순서와 법 | 모두 추천대로 정해 지난 기록이다 | — |
| docs/review/tech-review.md §3 높음(26건) | 번호 자리마다 '반영해 본문을 지웠다(날짜, ADR·R-번호)' 한 줄 | 다른 문서가 번호로 가리켜 번호는 남기고 판단은 ADR로 옮긴다 | — |
| docs/review/tech-review.md §4 중간(113건) | 가~차 영역, 같은 방식 | 같다 | — |
| docs/review/tech-review.md §5 낮음(187건) | 검토 묶음별 표(번호·문제·추천 수정·바뀔 문서·찾은 곳) | '찾은 곳'은 부록 B의 후보 번호(예: A00-I07)다 | — |
| docs/review/tech-review.md §6 영역별 판정 집계 | 영역 21개의 판정 수 | 인증·보안 694행은 ASVS(웹 앱 보안 검증 항목) 표가 통제마다 행을 만들어서다 | — |
| docs/review/tech-review.md §7 검토 묶음별 범위와 덜 본 곳 | 묶음 A00~A17의 문서·행·후보 | 얕게 본 곳을 스스로 밝힌다 | — |
| docs/review/tech-review.md §8 확인 필요 | 원문을 확인하지 못한 외부 사실·법령과 2026-10-29 확인 결과 | 확인하지 못한 사실로 판정을 굳히지 않는다 | — |
| docs/review/tech-review.md §9 이번에 원문으로 확인한 결정적 외부 사실 | 높음 판정을 가른 사실과 출처 | 근거를 다시 찾게 한다 | — |
| docs/review/tech-review.md §10 검토 방법과 한계 | 목록 만들기, 판정 기준, 한계 | 검토는 문서만 보고, 판정은 한 사람의 시니어 관점이다 | — |
| docs/review/tech-review.md §11 부록과 원자료 | 부록 A·B와 원자료의 위치(저장소 밖) | 커서(부록 A 약 1.6MB) 넣지 않았다 | — |
| docs/review/tech-review.md §12 진행 기록 | 날짜별 결정과 반영, §12.1 2인 승인 시연, §12.2 원문 삭제, §12.3 Flink 대안 | 셋은 소유자 제안·질문에 낸 검토 의견이다 | — |
| docs/review/open-items.md §1 소유자가 정할 것 | 1~8, 26·27, 66~72, 85~100 등 39항목 | 미룬 일을 한곳에 모아 정할 때 여기서 고른다(R-103) | — |
| docs/review/open-items.md §2 재거나 시험해서 정할 것 | 측정·PoC·원문 확인으로 정할 값 | 전체 `[가정]`은 도구로 뽑고, 여기는 새로 둔 값과 못 확인한 것만 둔다 | — |
| docs/review/open-items.md §3 구현 직전에 정할 것 | 요청 본문 스키마, 검색 범위, 대행사 선정 등 | 실제 부품이 생겨야 맞는 세부다(ADR-0154) | — |
| docs/review/open-items.md §4 문서 정리로 남긴 것 | WBS 근거 열, 의존성 대기, 바깥 연동 표 등 | 문서만 고치면 되는 일을 잃지 않는다 | — |
| docs/review/open-items.md §5 문서 밖에 있던 제안(승인 대기) | 24번(네트워크 큐 튜닝 증명) | 문서 밖 제안도 번호로 추적한다 | — |
| docs/00-summary.md §1 한눈에 | 트랙별 산출과 핵심 | 문서 묶음 전체를 한 표로 본다 | — |
| docs/00-summary.md §2 문서 지도 | 독자별 읽는 순서, §2.1 arc42 칸과 C4 그림으로 찾기 | arc42(설계 문서를 열두 칸으로 나누는 틀)·C4(시스템을 지도처럼 확대해 그리는 방식)는 대응표만 두고 정본 절을 가리킨다(ADR-0090) | — |
| docs/00-summary.md §3 매핑 완전성 점검 | 원문 → 새 문서 매핑의 절·문장 단위 검증 | 빠뜨린 것이 없는지 보인다 | — |
| docs/00-summary.md §4 변경 요약 | 2026-10-08부터의 날짜별 변경 | 언제 왜 바뀌었는지 시간순으로 본다 | — |
| docs/00-summary.md §5 [충돌] 결정 결과 | C-01~C-05와 최종 결정 | 원문 안의 두 서술을 병기했다가 소유자 결정으로 하나로 정했다 | — |
| docs/00-summary.md §6 추천 적용과 남은 [가정] | 추천 적용의 뜻과 날짜별 목록, `[가정]` 수 | 소유자가 고른 결정과 맡긴 세부를 구별한다 | — |
| docs/00-summary.md §7 질문 목록 | 질문 1~74와 선택지, 그에 따른 변경 | 결정의 출처를 댄다 | — |
| docs/00-summary.md §8 다음 단계 | 남은 질문 0개, Phase 0 시작, 법률 검토, 문서 유지보수 규칙 | 번호 다시 쓰지 않기, ADR 본문 고치지 않기, 점검 오류 0 규칙이 여기 있다 | — |
| docs/00-summary.md §9 예정 문서 | 런북 RB-01~41, 기능 설계서 7종, RFC, 인프라 폴더 | 아직 없는 문서를 '예정'으로 드러낸다 | — |
| docs/00-diagnosis.md §0 입력 해석 | 처음 입력(설계서, ADR 13건, 보안 3종, 품질 1종)의 해석 | 빈 입력은 `[가정]`으로 두고 질문에 올렸다 | — |
| docs/00-diagnosis.md §1 원문 목록과 목차 | 원문 7종(D·A·S1~S3·Q·C) | 새 문서가 어느 원본에서 왔는지 추적한다 | — |
| docs/00-diagnosis.md §2 새 문서 체계와 ID 체계 | §2.1 새 파일, §2.2 ID 형식, §2.3 원문 ID → 새 ID | 고유 ID가 있어야 문서 사이를 기계로 대조한다 | — |
| docs/00-diagnosis.md §3 매핑표 | 원문 위치마다 새 위치와 처리(유지·이동·분할·병합·삭제 제안), §3.4 삭제 제안 24건 | 옮기지 않은 원문도 이유와 함께 남긴다 | — |
| docs/00-diagnosis.md §4 목표 문서별 충족도 | 2026-10-08 당시 목표 문서마다 충족 상태 | 무엇을 새로 만들어야 했는지 보인다 | — |
| docs/00-diagnosis.md §5 [충돌] 목록 | C-01~C-05의 두 위치, 내용, 결정 | 원문을 함부로 고치지 않고 병기한 뒤 소유자가 정했다 | — |
| docs/00-diagnosis.md §6 용어 불일치 목록 | 표준 용어와 원문 혼용 명칭 | 용어 사전의 '쓰지 않을 동의어'가 여기서 나왔다 | — |
| docs/00-diagnosis.md §7 숫자 없는 품질 목표 목록 | 원문의 정성 목표를 NFR 숫자로 바꾼 기록 | 숫자 없는 목표는 시험할 수 없다 | — |
| docs/00-diagnosis.md §8 기획 버전 전망 | v0.9 → v1.0, WBS 개략 → 3레벨 | 충돌이 풀린 뒤 기준선으로 올렸다 | — |
| docs/features/README.md '작성된 상세 설계' | 기능 설계서의 범위와 핵심 ID | 원문에 자세한 기술 내용이 있던 핵심 기능만 따로 쓴다 | — |
| docs/features/README.md '문서별 증거 수준' | 목표 증거 수준(측정함·구현함·설계만·계산만)과 설계만으로 남는 부분 | 설계만으로 남는 부분을 잰 것처럼 쓰지 않는다(중간-111) | 분야 편 2(증거 수준의 뜻만) |
| docs/features/README.md '구현 직전 작성 대상(원문에 상세 설계가 없음)' | shop, catalog, 파트너 콘솔, review, support, 양도 화면, 계정 설정 UI, 런북 | 실제 부품과 명령이 생겨야 맞는 세부다 | — |

## 3. 꼭 기억할 규칙과 숫자

| 항목 | 값 | 표시 | 정본 위치 |
| --- | --- | --- | --- |
| 처음 어림한 일의 양 | 578.05일, 115.6주(혼자 차례로 할 때) | 어림 | wbs §2 |
| 단계 줄 | 435개 가운데 393개 체크(2026-12-25) | 센 값 | BUILD_ORDER |
| 기능 | 118개 가운데 완료 82, 일부 완료 35, 대기 1(2026-12-25) | 센 값 | BUILD_ORDER '기능 단위 계획' |
| QA | 플랫폼 다섯과 출시 QA 모두 대기 | 센 값 | BUILD_ORDER '플랫폼 QA' |
| 문제 해결 대장 | R-01부터 R-1160까지. 한 번호가 작업 기록 하나인 것도 있어 결함 수가 아니다 | 센 값 | consistency-review §3 |
| 기술 검토 | 4,865행을 보고 고칠 것 326건(높음 26, 중간 113, 낮음 187) | 2026-10-28의 기록 | docs/review/tech-review.md §0 |
| 번호 규모 | FR 74, NFR 28, POL 46, SCR 73, CMP 83, ADR 501 | 센 값 | 각 정본 |
| ADR 고치는 법 | 본문은 두고 상태 줄에 무엇이 바뀌었는지 적는다. 새 결정은 새 번호로 쓴다 | 규칙 | 00-summary §8 |

ADR 501개라는 숫자는 자랑거리가 아니다. 큰 구조 결정부터 작은 고침까지 섞여 있다. 면접에서는 [결정 카드](../decisions/README.md) 34장에 든 것만 먼저 보면 된다.

## 4. 이 문서가 다루는 ID

| ID | 한 줄 요약 |
| --- | --- |
| C-01 | 매진까지 입장 수 기준: 용량 산정 상한 3만 건으로 단일화 |
| C-02 | 관제 SLO 측정 기준: 동시 접속 운영자 10명, 콘솔 설계 용량 50명 |
| C-03 | 용량 산정 및 에러 버짓 기준: 보수적 상한인 주문 2.5만 건으로 통일 |
| C-04 | 로드맵 충돌 해결: 상세 WBS Phase 0~7을 공식 로드맵으로 채택 |
| C-05 | 대기 상태 배포: 대기 순번 1,000개 구간별 파일 분할 배포 채택 |
| M0 | 기반 준비 게이트: 핵심 계약 v0, 토큰 파이프라인, 공용 CI, 정형 검사 명세 3종 |
| M1 | v0 기준선 게이트: K1~K10 Before 측정 수치 및 무너지는 한계점 확보 |
| M2a | 증명 핵심 게이트: 분리 전 합본으로 K1·K2·K7 측정, 모델 검사 위반 0건 |
| M2 | 핫패스 v1 게이트: 대기열 폭주 제어, 오버셀 0건, 이중 결제 0건, GitOps 승격 체계 |
| M3 | 봇 방어 게이트: K6 봇 탐지율 95% 이상, ASVS 근거 없는 미적용 0건 |
| M4 | 관제 및 운영 게이트: K8·K9 장애 탐지 60초, 런북 41종, Game Day 33종 |
| M5 | 현장 게이트: K10 오프라인 검표 p95 150ms, DPoP 기기 키 검증, 일괄 환불 |
| M6 | 종합 검증 게이트: KPI 10선 After 측정, 100만 외삽 보고서 확정 |
| M7 | 출시 준비 게이트: 정산 지급 시험, 보안 산출물 10종, 법률 검토 및 포렌식 완료 |
| WBS ID | `Phase.묶음.작업`(예: 2.7.5). 계층적 분해 및 md-csv 간 양방향 정합성 검증 |
| 단계 ID | 빌드 순서 ID(예: FND-010, HOT-010). 435개 |
| OPEN[N] | 구현 진행 중 발생하는 아키텍처 의사결정 블로커 대기 번호 |
| R-NNN | 정합성 점검에서 발견되어 조치된 이슈와 작업 기록의 번호 |

## 5. 결정과 버린 길

### 정본을 바로 명세로 쓴다 ([ADR-0178](../../adr/0178-drop-openspec-develop-from-canon.md))

- **고른 것**: `docs/`를 그대로 읽고 만든다. 시험 이름에 요구사항 번호를 달아, 도구가 문서의 번호와 시험을 맞춰 본다.
- **버린 것**: 변경마다 명세를 따로 옮겨 쓰기. 사본이 하나 더 생기고 정본이 바뀌면 낡는다.
- **틀리면**: 번호만 달고 기준을 확인하지 않는 시험이 통과로 보인다. 그래서 완성 장부는 판정 기준을 ①②③까지 나눠 보고, 번호만 단 시험은 따로 센다.

### 설계의 근거는 정본과 ADR로만 댄다 ([ADR-0097](../../adr/0097-remove-learning-map-appendix-rationale-in-canon.md)·[ADR-0098](../../adr/0098-remove-archive-original-design-doc-keep-git-tag.md))

- **고른 것**: 공부한 책의 목록과 옛 설계서를 지웠다. 옛 설계서는 git 태그로만 남는다.
- **버린 것**: 책을 근거로 두기. '책에 나와서'는 우리 문제를 푼 이유가 되지 못한다.

### 다섯 번의 문서 대조 ([ADR-0073](../../adr/0073-third-consistency-audit-delegated-decisions.md)·[ADR-0087](../../adr/0087-fourth-consistency-audit-recommended-decisions.md)·[ADR-0088](../../adr/0088-fourth-consistency-audit-part3-recommended-decisions.md)·[ADR-0089](../../adr/0089-leftover-values-senior-engineer-decisions.md)·[ADR-0166](../../adr/0166-fifth-consistency-audit-recommended-details.md))

- **고른 것**: 분명한 오기는 바로 고치고 번호로 남긴다. 두 정본이 다른 말을 하면 추천안을 ADR로 적어 정한다.
- **버린 것**: 작은 고침까지 모두 소유자에게 묻기. 큰 결정이 묻힌다.

### 기술 검토 326건 ([ADR-0127](../../adr/0127-tech-review-high-doc-fixes-intervals-budget-keys-logs-search.md)~[ADR-0137](../../adr/0137-tech-review-low-doc-fixes-adr-0001-0094-status-lines.md))

- **고른 것**: 새 결정이 필요한 것은 저마다 ADR로, 나머지 문장과 값은 묶어서 고쳤다.
- **무엇이 바뀌었나**: Flink를 빼고 작은 작업자로 바꿨고([ADR-0099](../../adr/0099-drop-flink-typescript-stream-workers-read-time-aggregation.md)), 운영 명령이 새로 뜬 파드에 닿지 않던 틈을 메웠고([ADR-0103](../../adr/0103-control-as-state-startup-sync-broadcast-topics-compacted-settings.md)), 부하를 만드는 쪽과 받는 쪽을 나눠 재게 했다([ADR-0096](../../adr/0096-evidence-design-entry-capacity-split-comparison-v0-baseline.md)).

### 문서를 읽는 사람 ([ADR-0084](../../adr/0084-docs-per-receiver-git-handover-contract-drafts-arc42.md)·[ADR-0090](../../adr/0090-dissolve-arc42-guide-into-canon.md)·[ADR-0138](../../adr/0138-mermaid-elk-layout-diagram-rules-transition-tables.md)·[ADR-0153](../../adr/0153-public-docs-scope-no-click-demo-session-canonical-browse-pages.md)·[ADR-0154](../../adr/0154-deferred-docs-timing-msk-iam-calibration-no-network-queue-tuning-glosses.md)·[ADR-0168](../../adr/0168-collect-documents-under-docs-folder.md)·[ADR-0170](../../adr/0170-publish-screens-before-functional-build.md)·[ADR-0175](../../adr/0175-design-walkthrough-docs.md)·[ADR-0177](../../adr/0177-walkthrough-explain-in-interview.md))

- **고른 것**: 문서는 `docs/`에 모으고 설계는 공개한다. 비밀 값은 넣지 않는다. 그림은 Mermaid로 그려 글과 함께 바뀌는 것을 본다. 화면은 기능보다 먼저 그려 보았다. 해설서는 면접에서 말로 설명하는 순서로 쓴다.
- **버린 것**: 정해진 문서 양식(arc42)에 모든 글을 옮겨 담기. 양식과의 대응표만 둔다.

### 이 편이 다루는 핵심 ADR 목록 (29건)

| ADR | 제목 및 한 줄 요약 |
| --- | --- |
| [ADR-0073](../../adr/0073-third-consistency-audit-delegated-decisions.md) | 3차 전수 정합성 점검(2026-10-20)의 추천 적용 |
| [ADR-0084](../../adr/0084-docs-per-receiver-git-handover-contract-drafts-arc42.md) | 받는 사람별 문서를 두고 문서를 Git으로 관리한다 |
| [ADR-0087](../../adr/0087-fourth-consistency-audit-recommended-decisions.md) | 4차 전수 정합성 점검(2026-10-23)의 추천 적용 |
| [ADR-0088](../../adr/0088-fourth-consistency-audit-part3-recommended-decisions.md) | 4차 점검 3부(2026-10-26)의 추천 적용 |
| [ADR-0089](../../adr/0089-leftover-values-senior-engineer-decisions.md) | 4차 점검이 남긴 값(요청 한도, 시간 초과 등)을 정한다 |
| [ADR-0090](../../adr/0090-dissolve-arc42-guide-into-canon.md) | arc42 안내 문서를 없애고 내용을 제자리로 옮긴다 |
| [ADR-0097](../../adr/0097-remove-learning-map-appendix-rationale-in-canon.md) | 학습 지도 부록을 설계 근거로 쓰지 않고 없앤다 |
| [ADR-0098](../../adr/0098-remove-archive-original-design-doc-keep-git-tag.md) | 원문 설계서를 지우고 git 태그 `archive-original`로만 남긴다 |
| [ADR-0127](../../adr/0127-tech-review-high-doc-fixes-intervals-budget-keys-logs-search.md) | 기술 검토 높음 10건의 문서 수정 |
| [ADR-0128](../../adr/0128-tech-review-medium-doc-fixes-scope-evidence-tech-choices.md) | 기술 검토 중간 묶음 1(범위·일정·증거·기술 선택), 21건 |
| [ADR-0129](../../adr/0129-tech-review-medium-doc-fixes-queue-seat-payment-settlement.md) | 기술 검토 중간 묶음 2(대기열·입장 제어·좌석·결제·정산), 21건 |
| [ADR-0130](../../adr/0130-tech-review-medium-doc-fixes-accounts-security-privacy.md) | 기술 검토 중간 묶음 3(계정·보안·공급망·개인정보), 20건 |
| [ADR-0131](../../adr/0131-tech-review-medium-doc-fixes-observability-contracts-streams.md) | 기술 검토 중간 묶음 4(관측·관제·데이터 계약·스트림), 18건 |
| [ADR-0132](../../adr/0132-tech-review-medium-doc-fixes-frontend-planning-guide.md) | 기술 검토 중간 묶음 5(프론트엔드·디자인·기획·정책), 17건 |
| [ADR-0133](../../adr/0133-tech-review-low-doc-fixes-architecture-infra-devops-api.md) | 기술 검토 낮음 묶음 1(범위·아키텍처·인프라·DevOps·API), 32건 |
| [ADR-0134](../../adr/0134-tech-review-low-doc-fixes-data-streams-observability-hotpath.md) | 기술 검토 낮음 묶음 2(데이터·보안·스트림·관측·핫패스·봇), 38건 |
| [ADR-0135](../../adr/0135-tech-review-low-doc-fixes-gate-accounts-settlement-frontend.md) | 기술 검토 낮음 묶음 3(현장 입장·계정·정산·환불·프론트엔드·화면), 39건 |
| [ADR-0136](../../adr/0136-tech-review-low-doc-fixes-planning-policy-guide.md) | 기술 검토 낮음 묶음 4(기획·정책·용어), 37건 |
| [ADR-0137](../../adr/0137-tech-review-low-doc-fixes-adr-0001-0094-status-lines.md) | 기술 검토 낮음 묶음 5(ADR 0001~0094의 낡은 문장과 상태 줄), 39건 |
| [ADR-0138](../../adr/0138-mermaid-elk-layout-diagram-rules-transition-tables.md) | 다이어그램은 Mermaid로 두고 상태 전이표 병행 |
| [ADR-0153](../../adr/0153-public-docs-scope-no-click-demo-session-canonical-browse-pages.md) | 설계 문서는 실제 자격 증명 없이 오픈소스로 공개 |
| [ADR-0154](../../adr/0154-deferred-docs-timing-msk-iam-calibration-no-network-queue-tuning-glosses.md) | 미룬 문서 중 100만 시나리오 직결 문서는 선행 작성 |
| [ADR-0166](../../adr/0166-fifth-consistency-audit-recommended-details.md) | 5차 정합성 점검(구현 전 최종)에서 갈린 곳을 정한다 |
| [ADR-0167](../../adr/0167-spec-driven-cycle-openspec-browser-check-after-verify.md) | 코드 작성 절차 1판(OpenSpec 사이클, ADR-0178로 대체됨) |
| [ADR-0168](../../adr/0168-collect-documents-under-docs-folder.md) | 문서를 docs/ 단일 디렉터리로 통합 |
| [ADR-0170](../../adr/0170-publish-screens-before-functional-build.md) | 목업 기반 화면 퍼블리싱을 기능 구현보다 선행 |
| [ADR-0175](../../adr/0175-design-walkthrough-docs.md) | 초기 해설서 구성(S0~S28, ADR-0177로 대체됨) |
| [ADR-0177](../../adr/0177-walkthrough-explain-in-interview.md) | 해설서를 기술 면접 설명력 중심 구조로 전면 재편 |
| [ADR-0178](../../adr/0178-drop-openspec-develop-from-canon.md) | 정본을 명세로 읽어 개발: 정본 ID 기반 TDD 및 기계 대조 |

## 6. 꼬리 질문

- **Q: 코드보다 문서를 먼저 쓴 까닭은?**
  돈과 좌석 규칙은 나중에 바꾸면 DB와 여러 서비스를 함께 고쳐야 한다. 그래서 규칙과 경계를 먼저 정했다. 다만 문서가 늘면 문서를 맞추는 일도 는다. 지금은 구현하기 직전에야 알 수 있는 세부는 미리 쓰지 않는다.

- **Q: 처음 어림이 578일인데 석 달도 안 돼 기능 대부분이 끝났다고?**
  어림은 사람 혼자 차례로 할 때의 값이다. 실제로는 AI 작업자 여럿이 동시에 만들었다. 그리고 완료는 정한 등급까지라는 뜻이다. 실제 결제 계약, 클라우드 대규모 측정, 현장 기기 확인과 플랫폼 QA는 남아 있다.

- **Q: AI가 쓴 코드를 어떻게 믿나?**
  만든 쪽이 확인까지 하지 않게 나눴다. 판정 기준마다 실패할 수 있는 시험이 있는지 장부로 보고, 핵심 규칙은 일부러 틀리게 바꿔 시험이 잡는지 봤다. 2026-11-10 시범에서는 틀리게 바꾼 것의 26%를 놓쳤다. 그래서 장부와 위험 등급을 만들었다. 넓은 QA는 아직 남아 있다.

- **Q: 개발 방법을 왜 그렇게 자주 바꿨나?**
  재 보니 만드는 시간보다 기다리고 기록하는 시간이 컸다. 줄이면 결함을 놓치고, 늘리면 느려졌다. 지금은 되돌리기 비싼 곳에만 무겁게 시험한다. 잦은 변경은 그 자체로 비용이었다.

- **Q: 정형 검사까지 했는데 QA가 왜 필요한가?**
  정형 검사는 규칙의 모델만 본다. 코드, 화면, 여러 서비스가 함께 도는 흐름은 보지 않는다.

## 7. 설계 경계와 위임

| 이 문서에서 정하지 않는 영역 | 실제 정의 정본 |
| --- | --- |
| 도메인별 기능 요구사항 및 비즈니스 규칙 | [docs/features/](../../features/) 도메인 설계서 전체 |
| NFR 수치 정의 및 10대 핵심 기술 과제(K1~K10) | [docs/planning/01-overview.md](../../planning/01-overview.md), [docs/planning/02-requirements.md](../../planning/02-requirements.md) |
| 정형 검사 모델(Quint) 및 성능 장부 규약 | [docs/verification.md](../../verification.md), [docs/perf-ledger.md](../../perf-ledger.md) |
| 보안 통제 매트릭스 및 ASVS 17편 추적표 | [docs/security/](../../security/) 보안 문서 전체 |
| 배포 파이프라인, GitOps 승격 및 온세일 동결 | [docs/devops.md](../../devops.md) |
| Multi-AZ 인프라 사양 및 재해 복구(DR) | [docs/infra.md](../../infra.md) |
| 전체 아키텍처 결정 기록(ADR) 목록 | [docs/architecture.md](../../architecture.md) §11·§11.1 |

## 8. 확인 문제

1. **BUILD_ORDER의 Phase 번호와 WBS의 Phase 번호는 어떻게 대응되며 왜 서로 다른가?**
   <details><summary>정답 확인</summary>
   BUILD_ORDER의 번호는 '만드는 순서'이고, WBS 번호는 '일의 갈래'다. 예를 들어 BUILD_ORDER Phase 3은 핵심 기술 위험을 조기 검증하기 위한 '증명 핵심(M2a)' 단계로서 WBS Phase 2(온세일 핫패스)의 일부다. 반면 WBS Phase 3(봇 방어·계정)은 BUILD_ORDER Phase 4(구간 2)에 들어 있다. 가장 위험한 것을 먼저 확인하려고 순서를 바꿨다.
   </details>

2. **`구현됨`과 `완료`는 무엇이 다른가?**
   <details><summary>정답 확인</summary>
   `구현됨`은 만들고 실제로 돌려 본 상태다. 플랫폼 QA를 통과하면 `QA 통과`가 되고 그때 단계를 체크한다. `완료`는 2026-12-23 전 절차로 끝낸 기능이다. 그 기능도 플랫폼 QA는 받는다.
   </details>

3. **결정을 바꿔야 하면 옛 ADR은 어떻게 하나?**
   <details><summary>정답 확인</summary>
   본문은 그대로 두고, 새 ADR을 쓴 뒤 옛 ADR의 상태 줄에 무엇이 바뀌었는지 적는다. 그때 왜 그렇게 정했는지를 남기기 위해서다.
   </details>

## 9. 헷갈리기 쉬운 곳

| 항목 | 옛 설명 | 지금 |
| --- | --- | --- |
| 시험을 언제 쓰나 | 모든 기능에 시험 먼저 | 핵심 규칙과 난 버그는 구현 중에 꼭, 넓은 시험은 플랫폼 QA에서(ADR-0523) |
| 저장소 수 | 넷 | 공개 하나와 비공개 봇 저장소 하나(ADR-0169) |
| 커밋 모양 | 기능마다 하나로 합쳐 넣기 | 역할 표시를 단 커밋을 그대로 쌓기(ADR-0516) |
| 총 일수 | 작은 표마다 다른 합 | wbs §2의 합 578.05일. §4 마일스톤 표의 끝은 113.7주로 조금 다르다 |
