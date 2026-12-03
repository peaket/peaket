# 좌석 선택·결제 시간 예산(세 시계) 정본 반영 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 세 시계(선택·홀드·승인)와 25/10/10 예산, 보장 경계, 측정·판정 규칙을 새 ADR과 정본 문서에 반영한다.

**Architecture:** 코드·설정·마이그레이션을 바꾸지 않는 문서 전용 묶음이다. 새 ADR이 결정을 담고, POL-009·POL-012가 정본 값을 가지며, 기능 문서는 값을 옮겨 적지 않고 위치만 가리킨다. `docs/verification.md`와 `docs/design/d5-screen-blueprint.md`에 측정·화면 항목을 더한다.

**Tech Stack:** Markdown, `python tools/doc-check/check_all.py`, `git`.

**Spec:** `docs/review/three-clocks-time-budget-design.md`

## Global Constraints

- 코드·설정·마이그레이션·계약 생성물·화면 코드를 바꾸지 않는다. 이 묶음은 문서만 고친다.
- 정본 시간 값(25/10/10, 5/45, 7+3, 30)은 POL-009·POL-012에만 적고, 다른 문서는 "POL-009·POL-012를 따른다"처럼 위치만 가리킨다. 측정 기준 0.5%·0.1%와 판정 규칙은 `docs/planning/01-overview.md` §3.2와 `docs/verification.md`에 적는다.
- 새 ADR 번호는 작성 시점의 다음 빈 번호를 쓴다. 2026-11-26 기준 마지막 ADR은 0391이라 0392가 후보다. 다른 세션이 먼저 가져가면 그다음 번호를 쓴다.
- 모든 문서는 한국어로 쓰고, 처음 나오는 전문 용어는 쉬운 말로 풀거나 비유를 붙인다. `[가정]` 표시와 링크 규칙은 기존 문서를 따른다.
- 각 커밋은 Conventional Commits 1.0.0이고 끝에 `(TIME-BUDGET-01)`을 단다. 그 작업에서 바꾼 파일만 스테이징한다. 다른 세션의 변경을 섞지 않는다.
- 각 작업 뒤 `python tools/doc-check/check_all.py`가 오류 0인지 확인한다. 기존 경고 10건은 이 묶음과 무관하므로 그대로 둔다.
- 결정의 요지는 `docs/review/three-clocks-time-budget-design.md` §11의 추천안(2026-11-26 사용자 승인)을 따른다.

## Review Focus

- **PG 창 30분을 좌석 보장으로 읽는 문장**: 30분은 세션 상한이고, 홀드 10분을 넘기면 베스트에포트다. 어떤 문서도 "30분 동안 좌석을 보장한다"고 쓰면 안 된다.
- **7+3=10과 승인 기한 10의 혼동**: 홀드 시계는 좌석을 잡은 때부터, 승인 시계는 PG 인증을 마친 때부터다. 두 10분을 같은 시계로 쓰지 않는다.
- **결제 중(Paying) 최대 체류**: 45분에 세션은 끝나지만 이미 접수된 결제는 승인 시계 안에서 계속한다. "45분에 결제를 취소한다"로 쓰지 않는다.
- **1% 잔재**: PG 창 초과는 0.5%, 잃은 좌석은 0.1%다. 기존 1% 문장이 남아 있으면 고친다. 단, 세션 최대 체류 도달 1%는 다른 지표라 그대로 둔다.
- **25분을 사용자에게 약속하는 문장**: 화면은 "예매 시간이 20분 남았습니다"로 안내하고, 25분은 서버 지표에만 둔다.
- **PG 인증 뒤 1분 유예**: 두지 않는다. 베스트에포트와 9분 경고로 처리한다.

## File Map

| 파일 | 책임 |
|---|---|
| `docs/adr/0408-*.md` (새 파일) | 결정·대안·결과·되돌릴 조건 |
| `docs/planning/03-policies-glossary.md` | POL-009·POL-012 정본 값, POL-013·POL-036 상호 참조 |
| `docs/features/seat-hold.md` | 세션·홀드 시계의 동작, 보장 경계, 판정 기준 |
| `docs/features/queue-admission.md` | 선택 예산·최대 체류, 세션 종료 |
| `docs/features/payment.md` | 접수·pin·승인 시계, PG 창의 의미, 시험 목표 |
| `docs/planning/01-overview.md` | 지표와 R0~R2 판정 규칙 |
| `docs/verification.md` | K7·P-T22 측정 항목, 새 세 시계 시험 |
| `docs/design/d5-screen-blueprint.md` | 20분·9분 경고 문구, 세션 종료 사유 |
| `docs/security/asvs/seat-hold.md` | 시간 제한·세션 종료 추적 행 갱신 |

---

### Task 1: 새 ADR 작성

**Files:**
- Create: `docs/adr/0408-*.md` (Step 1에서 번호를 확인해 실제 파일 이름을 정한다)

**Interfaces:**
- Consumes: `docs/review/three-clocks-time-budget-design.md` §4·§5·§7·§11.
- Produces: ADR 번호와 결정 문장. 뒤 작업은 이 ADR을 가리킨다.

- [ ] **Step 1: 다음 빈 ADR 번호 확인**

Run: `Get-ChildItem docs/adr -Filter '*.md' | Sort-Object Name | Select-Object -Last 3 -ExpandProperty Name`
Expected: 마지막이 0391이면 0392를 쓴다. 0392가 이미 있으면 그다음 번호를 쓴다.

- [ ] **Step 2: ADR 파일 작성**

머리와 절은 기존 ADR과 같은 꼴로 쓴다.

- 제목: `# <Step 1에서 확인한 번호>: 좌석 선택·결제 시간 예산을 세 시계로 분리한다` (파일 이름과 제목의 번호를 Step 1에서 확인한 번호로 바꾼다)
- 상태: `채택(2026-11-26, 사용자 승인. 설계 검토는 docs/review/three-clocks-time-budget-design.md)`
- 관련: POL-009, POL-012, POL-013, POL-036, ADR-0060, ADR-0073, ADR-0085, ADR-0180, NFR-005, NFR-006, P-T22, P-T40, P-T43, K7.
- 맥락: 7/3/5/45/10이 서로 다른 시점에 정해진 초기값이고, PG 처리량·좌석 수가 어느 시계에 작용하는지 설명되지 않는다. 7+3=10과 승인 기한 10은 시계가 다르다.
- 결정 1: 선택·홀드·승인 세 시계를 둔다. 선택은 무활동 5분·최대 45분, 홀드는 7분+1회 3분=10분, 승인은 10분이다. 45분은 25+10+10으로 분해한다.
- 결정 2: 홀드 10분까지 좌석을 보장한다. 10분 초과부터 PG 창 30분까지는 베스트에포트다. PG 창 30분은 세션 상한이지 좌석 보장이 아니다.
- 결정 3: 최대 체류 45분에 세션은 끝내되, 이미 접수된 결제는 승인 시계(인증+10분) 안에서 계속한다. 새 홀드·새 결제는 받지 않는다.
- 결정 4: PG 인증 뒤 홀드가 만료됐어도 1분 유예를 두지 않는다. 9분 경고와 베스트에포트로 처리한다.
- 결정 5: 측정·판정 규칙. PG 창 10분 초과 0.5%는 R1, 잃은 좌석 0.1%(1만 홀드당 10건)는 R0, 홀드 만료율 30%는 R1, 선택 p95 25분·최대 체류 도달 1%는 R1, 승인 p99 10분·기한 초과는 R0, 최대 체류로 끝난 결제는 R2다. 판정은 POL-040을 따른다.
- 결정 6: 화면은 최대 체류 20분 전에 "예매 시간이 20분 남았습니다"를 보이고, PG 창 9분에 "홀드가 곧 만료됩니다"를 보인다. 25분은 사용자에게 약속하지 않는다.
- 검토한 대안: `TTL = f(PG TPS, 좌석 수)` 하나의 공식(기각), PG가 느릴 때 TTL 연장(기각), 회차별 자동 산정(보류), 근거 없이 현행 유지(기각).
- 결과와 트레이드오프: 문서만 바뀌고 코드는 그대로다. 지표·화면·시험은 구현 묶음에서 한다. 첫 온세일 리포트로 숫자를 조정한다.
- 되돌릴 조건: 선택 25분이 실제 p95와 크게 다르거나, PG 창 10분 초과가 0.5%를 넘거나, 최대 체류 뒤 결제 실패가 반복되면 새 ADR로 다시 정한다.

- [ ] **Step 3: 문서 점검**

Run: `python tools/doc-check/check_all.py`
Expected: `오류 0` (기존 경고 10건은 그대로).

- [ ] **Step 4: 커밋**

```bash
git add docs/adr/0408-*.md
git commit -m "docs(adr): 좌석 선택·결제 시간 예산을 세 시계로 분리한다 (TIME-BUDGET-01)"
```

---

### Task 2: POL-009·POL-012 정본 값과 상호 참조

**Files:**
- Modify: `docs/planning/03-policies-glossary.md` (POL-009 현재 23행, POL-012 현재 26행, POL-013 현재 27행, POL-036 현재 50행)

**Interfaces:**
- Consumes: Task 1의 새 ADR.
- Produces: 정본 용어 `선택 시계`·`홀드 시계`·`승인 시계`·`보장 구간`·`베스트에포트 구간`, 값 25/10/10·5/45·7+3·30·0.5%·0.1%.

- [ ] **Step 1: POL-009에 세 시계와 45분 분해를 더한다**

POL-009의 상세 칸에 다음을 더한다. 값은 이 행이 정본이다.

- "구매 세션은 선택 시계(입장 토큰 첫 사용부터 첫 홀드까지), 홀드 시계(좌석을 잡은 때부터 결제 접수까지), 승인 시계(PG 인증 완료·접수부터 승인 결과까지)로 나눈다."
- "최대 체류 45분은 선택 25분 + 홀드 10분 + 승인 10분으로 분해한다. 무활동 5분은 선택 시계 안의 체크포인트이고, 4분에 경고하며 [계속하기]로 이어 간다."
- "45분에 세션은 끝내되, 이미 접수된 결제는 승인 시계 안에서 계속한다. 최대 체류 뒤에는 새 홀드·새 결제를 받지 않는다."
- "선택 25분은 사용자에게 숫자로 약속하지 않고 서버 지표에만 둔다. 화면은 최대 체류 기준 20분이 남았을 때 안내한다."

- [ ] **Step 2: POL-012에 홀드 시계와 보장 경계를 더한다**

POL-012의 상세 칸에 다음을 더한다.

- "홀드 10분(7분+1회 3분)은 홀드 시계의 보장 구간이다. 이 안에 결제 접수를 마치면 `pin`으로 좌석이 고정되고, PG가 느려도 승인 시계에서 기다린다."
- "홀드 10분을 넘기면 PG 창 30분까지는 베스트에포트다. 좌석이 비어 있으면 PENDING을 시도하고, 다른 사람이 잡았으면 승인 호출 없이 과금 없이 끝난다."
- "PG 창 30분은 세션 상한이지 좌석 보장 시간이 아니다."
- "PG가 느릴 때 홀드 TTL을 자동으로 늘리지 않는다. PG 인증 뒤 홀드가 만료됐어도 1분 유예를 두지 않는다."
- "PG 창 9분에 '홀드가 곧 만료됩니다' 경고를 보인다."

- [ ] **Step 3: POL-013·POL-036에 상호 참조를 더한다**

- POL-013의 상세 칸 끝에 "PG 처리량은 승인 시계와 입장 전 대기에 작용하고, 홀드 TTL을 늘리지 않는다(POL-009·POL-012)."를 더한다.
- POL-036의 상세 칸 끝에 "결제사 처리량으로 정하는 두 갈래 상한은 입장 전 대기와 승인 시계에 작용한다. 홀드 시계의 값은 POL-012를 따른다."를 더한다.

- [ ] **Step 4: 문서 점검과 잔재 확인**

Run: `python tools/doc-check/check_all.py`
Run: `rg -n "세 시계|선택 시계|홀드 시계|승인 시계|베스트에포트|0\.5%|0\.1%" docs/planning/03-policies-glossary.md`
Expected: 새 문장이 있고, 오류 0. 기존 "7분·3분" 문장은 남아 있어도 새 설명과 모순되지 않아야 한다.

- [ ] **Step 5: 커밋**

```bash
git add docs/planning/03-policies-glossary.md
git commit -m "docs(policy): 세 시계 시간 예산과 보장 경계를 정본에 적는다 (TIME-BUDGET-01)"
```

---

### Task 3: seat-hold 기능 문서

**Files:**
- Modify: `docs/features/seat-hold.md` (§2 구매 세션 종료와 정리, §5 홀드 TTL·연장·만료·재노출, §13 판정 기준)

**Interfaces:**
- Consumes: Task 2의 POL-009·POL-012.
- Produces: 기능 문서의 동작 문장. 값은 복사하지 않고 POL-009·POL-012를 가리킨다.

- [ ] **Step 1: §2에 세션 시계와 Paying을 더한다**

- 구매 세션 종료 절에 "세션은 선택 시계 25분·홀드 시계 10분·승인 시계 10분의 예산을 가지며, 최대 체류 45분은 세 시계의 합이다(POL-009)."를 더한다.
- Paying 설명에 "최대 체류 45분에 세션은 끝내되, 이미 접수된 결제는 승인 시계 안에서 계속한다. 새 홀드·새 결제는 받지 않는다."를 더한다.
- 무활동 5분이 선택 시계의 체크포인트이고 4분에 경고한다는 문장을 더한다.

- [ ] **Step 2: §5 표에 보장 경계 행을 더한다**

기존 "결제창 유지 30분과의 관계" 행을 다음처럼 고친다.

- "결제창 유지 30분은 세션 상한이다. 홀드 10분 안이면 좌석을 보장하고, 10분을 넘기면 좌석이 비어 있을 때만 PENDING을 시도하는 베스트에포트다(POL-012)."

새 행을 더한다.

- "Paying과 최대 체류: 45분에 세션은 끝내되 이미 접수된 결제는 승인 시계 안에서 계속한다. 새 홀드·새 결제는 받지 않는다."
- "PG 인증 뒤 만료: 1분 유예를 두지 않는다. 9분 경고와 베스트에포트로 처리한다."
- "선택 예산 경고: 최대 체류 기준 20분 전에 '예매 시간이 20분 남았습니다'를 보인다. 25분은 서버 지표에만 둔다."

- [ ] **Step 3: §13 판정 기준을 새 지표와 맞춘다**

- 기존 "홀드 TTL 7분과 연장 3분 정책은 부하 시험 전에 초기값으로 정했다" 문장 뒤에 "이제 판정 기준은 홀드 만료율 30%, PG 창 10분 초과 0.5%, 잃은 좌석 0.1%다(POL-009·POL-012, docs/planning/01-overview.md §3.2)."를 더한다.
- "고칠 때 볼 값" 문장에 `pg_window_over_10m_ratio`와 `hold_expired_in_checkout_total{result}`를 더한다.

- [ ] **Step 4: 문서 점검**

Run: `python tools/doc-check/check_all.py`
Run: `rg -n "베스트에포트|Paying과 최대 체류|20분|0\.5%|0\.1%" docs/features/seat-hold.md`
Expected: 새 문장이 있고 오류 0.

- [ ] **Step 5: 커밋**

```bash
git add docs/features/seat-hold.md
git commit -m "docs(seat-hold): 세션·홀드 시계와 보장 경계를 적는다 (TIME-BUDGET-01)"
```

---

### Task 4: queue-admission 기능 문서

**Files:**
- Modify: `docs/features/queue-admission.md` (§6 입장 확정, §7 구매 세션·최대 체류, §13 판정 기준 부근)

**Interfaces:**
- Consumes: Task 2의 POL-009.
- Produces: 선택 예산 25분, 최대 체류 45분 분해, 20분 경고, Paying 지속.

- [ ] **Step 1: §6·§7에 선택 시계를 더한다**

- 최대 체류 45분 문장에 "45분은 선택 25분 + 홀드 10분 + 승인 10분이다(POL-009)."를 더한다.
- 무활동 5분 문장에 "5분은 선택 시계 안의 체크포인트이고, 4분에 경고하며 [계속하기]로 이어 간다."를 더한다.
- "최대 체류 기준 20분이 남았을 때 '예매 시간이 20분 남았습니다. 좌석을 잡고 결제를 시작해 주세요'를 보인다. 25분은 사용자에게 숫자로 약속하지 않는다."를 더한다.

- [ ] **Step 2: Paying과 최대 체류를 명시한다**

- "Paying이면 무활동으로 끝내지 않는다. 최대 체류 45분에 세션은 끝내되, 이미 접수된 결제는 승인 시계 안에서 계속한다. 새 홀드·새 결제는 받지 않는다."를 더한다.

- [ ] **Step 3: 문서 점검**

Run: `python tools/doc-check/check_all.py`
Run: `rg -n "25분|20분 남았습니다|Paying" docs/features/queue-admission.md`
Expected: 새 문장이 있고 오류 0.

- [ ] **Step 4: 커밋**

```bash
git add docs/features/queue-admission.md
git commit -m "docs(queue): 선택 예산과 최대 체류 분해를 적는다 (TIME-BUDGET-01)"
```

---

### Task 5: payment 기능 문서

**Files:**
- Modify: `docs/features/payment.md` (§2 결제사 호출 보호, §9 장애·한도 표, 시험 표 P-T22·P-T34·P-T40·P-T43)

**Interfaces:**
- Consumes: Task 2의 POL-009·POL-012·POL-013.
- Produces: 접수(202)·pin·승인 시계, PG 창 30분의 의미, 시험 목표 0.5%/0.1%.

- [ ] **Step 1: §2에 접수·pin·승인 시계를 더한다**

- "결제 접수(202)는 홀드 시계의 끝이자 승인 시계의 시작이다. 접수 때 `pin`으로 좌석을 고정하고, 승인은 승인 시계(인증+10분)에서 처리한다."를 더한다.
- "PG 창 30분은 세션 상한이다. 홀드 10분을 넘기면 좌석이 비어 있을 때만 PENDING을 시도하는 베스트에포트다(POL-012)."를 더한다.
- "PG 인증 뒤 홀드가 만료됐어도 1분 유예를 두지 않는다."를 더한다.

- [ ] **Step 2: §9 표에 최대 체류·Paying 행을 더한다**

- "Paying이 최대 체류 45분에 닿음: 세션은 끝내고 이미 접수된 결제는 승인 시계 안에서 계속한다. 새 홀드·새 결제는 받지 않는다. 결과는 결과 화면·알림으로 보낸다."
- "PG 창 10분 초과: R1 조기 경보(0.5%), 잃은 좌석 0.1%는 R0. 지표는 `pg_window_over_10m_ratio`·`hold_expired_in_checkout_total{result}`다."

- [ ] **Step 3: 시험 표 목표를 고친다**

- P-T22: "PG 창 10분 초과 0.5% 이하, 잃은 좌석 0.1% 이하(1만 홀드당 10건)"를 판정에 더한다.
- P-T40: "홀드 만료 뒤 좌석이 비면 PENDING 성공, 차면 무과금 실패"를 더한다.
- P-T43: "Paying이 최대 체류에 닿아도 이미 접수된 결제는 승인 시계 안에서 계속"을 더한다.

- [ ] **Step 4: 문서 점검**

Run: `python tools/doc-check/check_all.py`
Run: `rg -n "승인 시계|베스트에포트|0\.5%|0\.1%|Paying" docs/features/payment.md`
Expected: 새 문장이 있고 오류 0. 기존 "PG 창 30분"이 좌석 보장처럼 읽히는 문장이 없어야 한다.

- [ ] **Step 5: 커밋**

```bash
git add docs/features/payment.md
git commit -m "docs(payment): 접수·pin·승인 시계와 베스트에포트 경계를 적는다 (TIME-BUDGET-01)"
```

---

### Task 6: 01-overview 판정 규칙

**Files:**
- Modify: `docs/planning/01-overview.md` (§3.2 결정 규칙 표, 현재 138~154행)

**Interfaces:**
- Consumes: Task 1의 ADR, Task 2의 POL-009·POL-012.
- Produces: 새 지표와 R0~R2 판정 규칙. 값은 POL-009·POL-012를 가리킨다.

- [ ] **Step 1: 결정 규칙 표에 행을 더한다**

기존 표에 다음 행을 더한다.

| 지표 | 조건 | 적용 조건 | 확정 | 검토할 결정 | 근거 |
|---|---|---|---|---|---|
| PG 창 10분 초과 비율 | 0.5% 초과 [가정] | 홀드 1,000건 이상 [가정] | R1 | 9분 경고, 보장 경계 재검토 | POL-012, P-T22·P-T40 |
| 홀드 만료로 잃은 좌석 | 0.1% 초과(1만 홀드당 10건) [가정] | 홀드 1,000건 이상 [가정] | R0 | 즉시 조사, PG 창·홀드 예산 재검토 | POL-012, P-T40 |
| 최대 체류로 끝난 결제 | 1건 이상 | 결제 접수 100건 이상 [가정] | R2 | 세션만 끝내고 승인을 계속한 건이 실패로 이어졌는지 확인 | POL-009, P-T43 |

- [ ] **Step 2: 기존 홀드 만료율 행과의 관계를 적는다**

"홀드 만료율 30% R1은 넓은 지표이고, 잃은 좌석 0.1% R0는 결제 의사가 있었는데 좌석을 잃은 건만 센다. 둘을 같은 분모로 읽지 않는다."를 표 아래에 더한다.

- [ ] **Step 3: 문서 점검**

Run: `python tools/doc-check/check_all.py`
Run: `rg -n "PG 창 10분|잃은 좌석|최대 체류로 끝난 결제" docs/planning/01-overview.md`
Expected: 새 행이 있고 오류 0.

- [ ] **Step 4: 커밋**

```bash
git add docs/planning/01-overview.md
git commit -m "docs(plan): 세 시계 지표와 판정 규칙을 더한다 (TIME-BUDGET-01)"
```

---

### Task 7: verification 측정 항목

**Files:**
- Modify: `docs/verification.md` (K7 절, 현재 351~368행 부근)

**Interfaces:**
- Consumes: Task 6의 지표·판정 규칙.
- Produces: K7·P-T22 측정 항목과 새 세 시계 시험의 자리.

- [ ] **Step 1: K7 절에 새 측정 항목을 더한다**

- "K7은 `pg_window_over_10m_ratio`, `hold_expired_in_checkout_total{result}`, `session_max_stay_total{reason}`, `purchase_session_selection_seconds`, `hold_to_accept_seconds`를 함께 남긴다."를 더한다.
- "P-T22는 300 TPS와 100 TPS에서 PG 창 10분 초과 0.5%, 잃은 좌석 0.1%를 판정한다."를 더한다.

- [ ] **Step 2: 새 세 시계 시험의 자리를 만든다**

`docs/verification.md`의 시험 목록에 절을 하나 더한다.

- **세 시계 예산 시험**: 선택 25분·홀드 10분·승인 10분을 각각 넘길 때 어디서 끊기는지. 20분 경고, 9분 경고, `MAX_STAY` 종료, Paying 지속을 본다.
- **PG 창 30분 베스트에포트 시험**: 홀드 만료 뒤 좌석이 비었을 때와 찼을 때.
- **최대 체류 경계 시험**: 선택을 오래 해 45분에 닿았을 때, 결제 중 최대 체류에 닿았을 때.
- 새 시험 ID는 장부 규칙에 따라 실행 단계에서 부여한다.

- [ ] **Step 3: 문서 점검**

Run: `python tools/doc-check/check_all.py`
Run: `rg -n "세 시계 예산|PG 창 30분 베스트에포트|최대 체류 경계" docs/verification.md`
Expected: 새 절이 있고 오류 0.

- [ ] **Step 4: 커밋**

```bash
git add docs/verification.md
git commit -m "docs(verification): 세 시계 측정 항목과 시험 자리를 더한다 (TIME-BUDGET-01)"
```

---

### Task 8: d5 화면 문구

**Files:**
- Modify: `docs/design/d5-screen-blueprint.md` (§5.10 SCR-010 좌석 선택, 현재 1216~1290행, §5.11 SCR-011 주문·결제, 현재 1291~1346행)

**Interfaces:**
- Consumes: Task 2의 POL-009·POL-012.
- Produces: 20분·9분 경고 문구, 세션 종료 사유 문구, 베스트에포트 안내.

- [ ] **Step 1: §5.10에 세션 경고를 더한다**

- "최대 체류 기준 20분이 남았을 때 대화상자(`role=alertdialog`) '예매 시간이 20분 남았습니다. 좌석을 잡고 결제를 시작해 주세요'와 [계속하기]를 보인다. 초점은 [계속하기]에 둔다. 25분은 화면에 쓰지 않는다."를 더한다.
- "세션 종료 사유 `IDLE`과 `MAX_STAY`를 다른 문구로 안내한다."를 더한다.

- [ ] **Step 2: §5.11에 PG 창 경고를 더한다**

- "PG 창에 9분 넘게 머물면 '홀드가 곧 만료됩니다. 결제를 서둘러 주세요'를 보인다."를 더한다.
- "홀드가 만료되면 '좌석이 남아 있으면 결제가 진행됩니다'를 보이고, 접수 결과에 따라 성공·무과금 실패를 나눠 안내한다."를 더한다.
- "Paying이 최대 체류에 닿으면 세션만 끝나고 이미 접수된 결제는 계속된다는 것을 결과 화면·알림으로 안내한다."를 더한다.

- [ ] **Step 3: 문서 점검**

Run: `python tools/doc-check/check_all.py`
Run: `rg -n "20분 남았습니다|9분|베스트에포트|MAX_STAY" docs/design/d5-screen-blueprint.md`
Expected: 새 문구가 있고 오류 0.

- [ ] **Step 4: 커밋**

```bash
git add docs/design/d5-screen-blueprint.md
git commit -m "docs(design): 20분·9분 시간 경고와 베스트에포트 안내를 적는다 (TIME-BUDGET-01)"
```

---

### Task 9: ASVS 추적 표 갱신

**Files:**
- Modify: `docs/security/asvs/seat-hold.md` (v5.0.0-2.1.3 현재 79행, v5.0.0-15.1.3 현재 212행, v5.0.0-15.2.2 현재 214행)

**Interfaces:**
- Consumes: Task 2의 POL-009·POL-012.
- Produces: 시간 제한·세션 종료의 보안 추적 행. 새 ASVS 항목은 만들지 않는다.

- [ ] **Step 1: 2.1.3 행을 고친다**

기존 "홀드 TTL 7분·연장 1회 3분(POL-012), 구매 세션 최대 체류 45분·무활동 5분" 문장에 "세 시계와 보장 경계는 POL-009·POL-012를 따른다. 홀드 10분까지 좌석 보장, 그 뒤 PG 창 30분은 베스트에포트, 45분에 세션 종료·접수된 결제는 승인 시계에서 계속"을 더한다.

- [ ] **Step 2: 15.1.3·15.2.2 행에 만료·세션 종료를 더한다**

- 15.1.3: "최대 체류 45분·PG 창 30분·승인 10분의 상한과 20분·9분 경고를 문서화한다."를 더한다.
- 15.2.2: "세션 종료와 만료 작업이 최대 체류·승인 기한을 넘기지 않고, 결제 중 세션 종료가 접수된 결제를 취소하지 않는다."를 더한다.

- [ ] **Step 3: 문서 점검**

Run: `python tools/doc-check/check_all.py`
Run: `rg -n "2\.1\.3|15\.1\.3|15\.2\.2" docs/security/asvs/seat-hold.md`
Expected: 세 행에 새 문장이 있고 오류 0. ASVS ID 수가 늘지 않아야 한다.

- [ ] **Step 4: 커밋**

```bash
git add docs/security/asvs/seat-hold.md
git commit -m "docs(asvs): 세 시계 시간 제한의 보안 추적을 갱신한다 (TIME-BUDGET-01)"
```

---

### Task 10: 전체 정합 점검

**Files:**
- Modify: 필요하면 위 문서 중 어긋난 곳
- Verify: 모든 변경 파일

**Interfaces:**
- Consumes: Task 1~9의 결과.
- Produces: 일관된 정본 문서 묶음과 최종 커밋.

- [ ] **Step 1: 값의 잔재를 찾는다**

Run: `rg -n "7분|3분|45분|30분|0\.5%|0\.1%|1%" docs/adr/0408-*.md docs/planning/03-policies-glossary.md docs/features/seat-hold.md docs/features/queue-admission.md docs/features/payment.md docs/planning/01-overview.md docs/verification.md docs/design/d5-screen-blueprint.md docs/security/asvs/seat-hold.md`
Expected: 값이 정본(POL-009·POL-012)과 측정·판정 규칙(01-overview·verification)에만 있고, 다른 문서는 위치를 가리킨다. "30분 동안 좌석 보장", "1% PG 창", "45분에 결제 취소" 문장이 없어야 한다.

- [ ] **Step 2: 링크와 용어를 확인한다**

Run: `rg -n "베스트에포트|선택 시계|홀드 시계|승인 시계" docs/`
Expected: 처음 나오는 곳에서 쉬운 말로 풀었고, 같은 뜻으로 쓴다.

- [ ] **Step 3: 문서 점검과 diff 검사**

Run: `python tools/doc-check/check_all.py`
Run: `git diff --check`
Expected: 오류 0, 공백 오류 0.

- [ ] **Step 4: 최종 커밋**

```bash
git add docs/adr/0408-*.md docs/planning/03-policies-glossary.md docs/features/seat-hold.md docs/features/queue-admission.md docs/features/payment.md docs/planning/01-overview.md docs/verification.md docs/design/d5-screen-blueprint.md docs/security/asvs/seat-hold.md
git commit -m "docs(policy): 세 시계 시간 예산 정본 반영을 마무리한다 (TIME-BUDGET-01)"
```

## Self-Review

- **Spec coverage:** Spec §4(세 시계) → Task 1·2·3·4·5. §5(예산·보장 경계) → Task 1·2·3·5. §6(화면·문서) → Task 2~9. §7(측정·판정) → Task 6·7. §8(실패 시나리오) → Task 3·5·8. §9(위험) → Task 1의 되돌릴 조건. §11(추천안) → Task 1~9.
- **Step scan:** 각 단계는 한 가지 문서 변경이나 한 가지 확인 명령이다. "적절히 고친다" 같은 빈 단계는 없다.
- **Type consistency:** 용어 `선택 시계`·`홀드 시계`·`승인 시계`·`보장 구간`·`베스트에포트 구간`을 모든 작업에서 같은 뜻으로 쓴다. 값 25/10/10·5/45·7+3·30·0.5%·0.1%는 Task 2에서 한 번 정의하고 뒤 작업은 가리킨다.
- **Review Focus:** PG 창 30분의 오해, 7+3과 승인 10의 혼동, Paying 최대 체류, 1% 잔재, 25분 UI 약속, 1분 유예를 Task 1·2·3·5·8과 Task 10의 확인 단계가 덮는다.
- **Proportion:** 코드 계획이 아니라 문서 계획이라 테스트 코드가 없다. 검증은 doc-check·rg·diff로 한다.

## 리뷰

(실행 뒤 리뷰 담당이 채운다. 보는 것: 세 시계 용어의 일관성, PG 창 30분이 좌석 보장으로 읽히지 않는지, Paying 최대 체류, 0.5%/0.1% 값, 25분 UI 약속, 정본 값이 POL-009·POL-012에만 있는지, doc-check 오류 0.)

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
|---|---|---|---|---|
| 계획 | | | | |
| 리뷰 | | | | |
| 검증 | | | | |

## 검증

(실행 뒤 검증 담당이 채운다. `python tools/doc-check/check_all.py` 결과, `rg` 잔재 확인, `git diff --check`, 바뀐 파일 목록.)
