# 작업 계획: FIX-alert-count-f063-2026-12-16 — F-06-3-notice가 더한 경보 셋에 맞춰 전역 경보 수 시험 기대를 23·44·149·17로 맞춘다

- **무엇**: `F-06-3-notice` 구현이 경보 규칙을 더한 뒤 `tools/ci/alert-check.test.mjs`의 `F0410P ③`이 낡은 수를 박고 있어 빨개진 것을 고치는 시험만 묶음이다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/lane5-F-06-3-notice-2026-12-16`, 가지 `feature/lane5-F-06-3-notice-2026-12-16`, `F-06-3-notice` 커밋(`16d1ea046`) 위에 이어 쌓는다. 기준 `origin/develop`은 `2e7cb615f`다.
- **묶음 ID와 차례**: 파일 이름 `FIX-alert-count-f063-2026-12-16`. `Batch-Kind: test-only`(시험만 묶음)다. 계획 → 시험 → 시험 리뷰로 끝내고 구현은 없다(`docs/architecture.md` §8.6, ADR-0372 T5). `Batch-Grade`는 달지 않는다.
- **정본**: `docs/observability.md` §5 '경보 규칙 검사'와 `deploy/platform/observability/alert-check.yaml`, ADR-0372(시험 먼저). `alert-check` 검사 도구와 경보 규칙·제품 코드는 옳고, 시험이 적어 둔 저장소 모습만 낡았다.
- **말 풀이**: '규칙 파일'은 경보 규칙을 담은 YAML 파일, '묶음'은 그 안의 규칙 묶음(같은 간격으로 함께 긁는 단위), '경보'는 그 안의 개별 경보 규칙이다. '`F0410P ③`'은 전역 경보 규칙·시험 파일 수를 정확한 수로 견주는 시험이다.
- **손대지 않는 곳**: 경보 규칙 YAML, `tools/ci/alert-check.mjs`, 규칙 시험 파일(`deploy/platform/observability/test/*`), `F-06-3-notice`의 이미 만든 커밋, 다른 시험, 남의 미완 변경.

## 계획

### 1. 목표

`tools/ci/alert-check.test.mjs`의 `F0410P ③`을 `F-06-3-notice` 뒤 실제 저장소 모습인 규칙 파일 23개·묶음 44개·경보 149개·규칙 시험 파일 17개에 맞춘다. 단언을 느슨하게 하지 않고 정확한 수와 기여 목록 주석을 갱신한다.

### 2. 원인

- 기준 `develop`(`2e7cb615f`)에서는 규칙 파일 23개·묶음 43개·경보 146개·규칙 시험 파일 17개다.
- `F-06-3-notice` 구현(커밋 `38b1820c2`)이 `deploy/platform/observability/alerts/payout-expiry.yaml`의 기존 묶음에 `settlement_batch_unapproved` 경보 1개를 더하고, `deploy/platform/observability/alerts/notify.yaml`에 `notify-partner` 묶음 1개와 그 안의 `notify_partner_stuck`·`notify_partner_undelivered` 경보 2개를 더했다. 파일은 둘 다 이미 있어 규칙 파일 수는 그대로이고, 묶음 +1·경보 +3이 된다.
- 그래서 `node tools/ci/alert-check.mjs`는 `규칙 파일 23개(묶음 44개, 경보 149개)·규칙 시험 파일 17개 통과`를 내고 끝 코드 0으로 끝나는데, `F0410P ③`은 낡은 43묶음·146경보를 기대해 실패한다.
- `F-06-3-notice` 구현 리뷰가 이 시험 기대 고침을 별도 시험 고침으로 남겼다(계획 `docs/review/plans/F-06-3-notice.md` 구현 리뷰).

### 3. 고칠 방향

- `tools/ci/alert-check.test.mjs`의 `F0410P ③` 주석에 `F-06-3-notice`가 더한 것(payout-expiry.yaml 경보 1, notify.yaml 새 묶음 1·경보 2)을 적고, 시험 이름과 기대 정규식을 `23파일·44묶음·149경보`·`규칙 파일 23개(묶음 44개, 경보 149개)·규칙 시험 파일 17개 통과`로 맞춘다.
- 기대 수를 범위나 `\d+` 같은 느슨한 꼴로 바꾸지 않고 정확한 수 그대로 둔다.
- 경보 규칙 YAML과 `tools/ci/alert-check.mjs`는 고치지 않는다.

### 4. 시험 목록(시험 먼저, ADR-0372)

| ID | 시험(파일) | 지킬 것 | 기준 트리(`16d1ea046`, 고침 전)에서 기대 |
| --- | --- | --- | --- |
| F0410P ③ | **고친** `tools/ci/alert-check.test.mjs` — 전역 alert-check가 23파일·44묶음·149경보·17시험 파일을 막지 않고 통과한다 | `node tools/ci/alert-check.mjs`를 사본 저장소에서 돌린 결과가 `규칙 파일 23개(묶음 44개, 경보 149개)·규칙 시험 파일 17개 통과`와 맞는다. 경보 하나를 빼거나 규칙 파일을 하나 더하면 이 시험이 실패해야 한다 | 실패(기대 정규식이 23·43·146을 박고 있어 실제 출력 `23·44·149`와 어긋난다) |

- 시험 이름·주석·정규식만 바꾸고 다른 시험(13개 중 나머지 12개)은 건드리지 않는다.
- 값이 맞는지 구현 커밋 없이 이 시험 커밋 하나로 초록이 되는지 본다(시험만 묶음).

### 5. 범위 밖(감독에게 넘길 일)

| 일 | 근거 | 넘길 곳 |
| --- | --- | --- |
| `deploy/platform/observability/test/payout-expiry.test.yaml`·`notify.test.yaml`의 합성 경보 시험 실행 | 이 환경에 Docker·`promtool`이 없어 `F-06-3-notice` 구현 리뷰가 미실행으로 남겼다 | 감독(통합 검증) |

### 6. 게이트와 명령

모두 `D:/ticketpass/.claude/worktrees/lane5-F-06-3-notice-2026-12-16`에서 돌린다.

1. `node --test tools/ci/alert-check.test.mjs` — 고치기 전 12/13(1 실패), 고친 뒤 13/13 통과
2. `node tools/ci/alert-check.mjs` — 끝 코드 0, `규칙 파일 23개(묶음 44개, 경보 149개)·규칙 시험 파일 17개 통과`
3. `python -X utf8 tools/doc-check/check_all.py`
4. `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`

### 7. 차례

1. **계획**(이 커밋).
2. **시험**: `F0410P ③`을 고치고 기준 트리에서 실패를 '실패 확인'에 적는다. 시험 커밋은 시험 파일과 계획 파일만 바꾼다.
3. **시험 리뷰**(새 세션): 정확한 수를 유지하는지, 고친 뒤 13/13 통과와 `alert-check` 끝 코드 0인지, 범위 밖 파일을 건드리지 않았는지 본다.
4. **게이트·기록**(감독): 6절을 돌리고 `F-06-3-notice`와 함께 합친 뒤 CI를 본다.

## 실패 확인

- 시험 담당(`f063alertfix-20261216-test`)이 `16d1ea046`에서 2026-12-16에 `node --test tools/ci/alert-check.test.mjs`를 돌렸다. 시험 13개 중 12개 통과·1개 실패(`F0410P ③ 전역 alert-check는 23파일·43묶음·146경보를 막지 않고 통과한다`), 실패 메시지의 실제 출력은 `alert-check: 규칙 파일 23개(묶음 44개, 경보 149개)·규칙 시험 파일 17개 통과`다. `node tools/ci/alert-check.mjs`는 끝 코드 0이다.
- 같은 날 `F0410P ③`을 고친 뒤 `node --test tools/ci/alert-check.test.mjs` → 시험 13, 통과 13, 실패 0. `node tools/ci/alert-check.mjs` → 끝 코드 0, `alert-check: 규칙 파일 23개(묶음 44개, 경보 149개)·규칙 시험 파일 17개 통과`.

## 리뷰

### 시험 리뷰

- **일시**: 2026-12-16 (세션 `f063alertfix-20261216-review`, 모델 `deepseek-v4.1-flash`).
- **본 것**: 계획 커밋 `0dfa57a6d`와 시험 커밋 `884656166`의 변경, `F-06-3-notice` 구현 커밋 `38b1820c2`의 `deploy/platform/observability/alerts/` 변경, `tools/ci/alert-check.test.mjs`의 `F0410P ③`을 대조했다. 시험 커밋은 `tools/ci/alert-check.test.mjs`의 `F0410P ③` 주석·시험 이름·기대 정규식만 바꾸고 다른 시험 12개는 건드리지 않았다. 기대 수는 `23·44·149·17`을 정확한 수와 정확한 정규식으로 유지했고 `\d+` 같은 느슨한 꼴로 바꾸지 않았다. 주석의 기여 내역은 실제 YAML 변경과 맞다: `payout-expiry.yaml`의 기존 묶음에 `settlement_batch_unapproved` 경보 1, `notify.yaml`에 새 묶음 `notify-partner`와 `notify_partner_stuck`·`notify_partner_undelivered` 경보 2(규칙 파일 수 변화 0·묶음 +1·경보 +3). 경보 규칙 YAML과 `tools/ci/alert-check.mjs`는 바뀌지 않았다. 계획 파일은 이 절만 바꿨다.
- **실행**: 고친 시험에 `node --test tools/ci/alert-check.test.mjs` → 시험 13, 통과 13, 실패 0, 끝 코드 0. 고치기 전 시험(`884656166^` 사본을 임시 파일로 돌리고 지움) → 시험 13, 통과 12, 실패 1(`F0410P ③`, 기대 `23·43·146`과 실제 `23·44·149`가 어긋남), 끝 코드 1. `node tools/ci/alert-check.mjs` → 끝 코드 0, `alert-check: 규칙 파일 23개(묶음 44개, 경보 149개)·규칙 시험 파일 17개 통과`. `python -X utf8 tools/doc-check/check_all.py` → 오류 0(경고 23) 통과.
- **판정**: 통과. 시험 기대가 F-06-3-notice 뒤 저장소 모습과 맞고, 고치기 전 실패와 고친 뒤 통과를 모두 확인했으며, 범위 밖 파일을 건드리지 않았다. 이 리뷰 커밋은 계획 파일의 이 절만 바꾼다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | f063alertfix-20261216-plan | deepseek-v4.1-flash | 2026-12-16T01:24+09:00 | 2026-12-16T01:28+09:00 |
| test | f063alertfix-20261216-test | deepseek-v4.1-flash | 2026-12-16T01:28+09:00 | 2026-12-16T01:33+09:00 |
| review | f063alertfix-20261216-review | deepseek-v4.1-flash | 2026-12-16T01:33+09:00 | 2026-12-16T01:40+09:00 |
