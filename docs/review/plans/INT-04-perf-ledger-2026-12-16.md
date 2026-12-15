# 계획: INT-04 성능 장부 2026-12-11 실행 폴더와 표 맞추기

- **묶음**: `INT-04-perf-ledger-2026-12-16`(문서 묶음). 이 파일은 차례·확인한 사실·바꿀 것을 적는 계획이고 규범이 아니다. 정본은 `docs/perf-ledger.md` §2·§3·§5와 `docs/perf-ledger/runs/README.md`다.
- **배경**: `docs/lanes/lane6-cleanup.md` 189줄(2026-12-14 통합 R-1033 INT-04, 낮음)이 `docs/perf-ledger/runs/`의 2026-12-11 실행 폴더들이 `docs/perf-ledger.md` 표에 없다고 남겼다. 표를 다시 만들 때 `2026-12-11-f081-lab-net-r1`을 FE-T10 통과로 싣지 않는다(그 폴더 README).
- **비목표**: 기록 문서(`docs/PROGRESS.md`, `docs/progress-archive.md`, `docs/review/consistency-review.md`, `docs/00-summary.md`)와 다른 실행 폴더의 원자료, `tools/` 코드는 고치지 않는다. `docs/perf-ledger.md` §5 표는 `tools/perf-ledger/index.py`로만 다시 쓴다.

## 1. 확인한 것

- 2026-12-11 실행 폴더는 여섯이다: `2026-12-11-f048-s4-r1`·`r2`, `2026-12-11-f059-k10-r4`·`r5`·`r6`, `2026-12-11-f081-lab-net-r1`.
- 다섯 폴더에는 `manifest.json`이 있고, `2026-12-11-f059-k10-r4`에는 없었다. 그래서 `index.py`가 r4를 표에 싣지 못했고, 나머지 다섯도 지난 측정 문서 묶음 뒤 표를 다시 만들지 않아 표에 없었다.
- `2026-12-11-f081-lab-net-r1/README.md`는 이 실행을 **가지 쪽 랩으로 잰 참고값, develop 랩으로 다시 재야 함**으로 판정한다. 원 `manifest.json`의 `verdict: pass`와 notes의 'FE-T10 통과'는 가지에서 적은 원본 기록이고 FE-T10의 공식 통과가 아니다. `docs/perf-ledger.md` §2.2의 `verdict` 허용값은 `pass`·`fail`·`baseline`이다. `index.py`는 `valid: false`이면 `verdict`를 쓰지 않고 `invalid_reason` 앞 30자를 `무효(...)`로 싣는다.
- `index.py`는 `docs/perf-ledger/runs/*/manifest.json`을 전부 읽어 표를 다시 쓴다. 지금 표에는 manifest가 없는 폴더의 손 기록 행 다섯과 아직 표에 없는 오래된 manifest 다섯이 함께 있다.

## 2. 바꿀 것

1. `docs/perf-ledger/runs/2026-12-11-f059-k10-r4/manifest.json`을 그 폴더 README·실행 JSON에 맞춰 더한다(O-T40, v1, local-chromium, 유효하지만 150ms 미달이라 `verdict: fail`, evidence 측정함). 같은 폴더에 `SHA256SUMS`를 만든다.
2. `docs/perf-ledger/runs/2026-12-11-f081-lab-net-r1/manifest.json`은 `docs/perf-ledger.md` §2.2의 `verdict` 허용값을 지키도록 원래 `verdict: pass`와 `notes` 원문을 보존하고, `valid: false`와 `invalid_reason: "가지 쪽 랩 참고값, develop 랩 재측정 필요"`(28자, 표에서 잘리지 않음)로 바로잡는다. 그러면 `index.py`가 표 판정 칸에 `무효(가지 쪽 랩 참고값, develop 랩 재측정 필요)`로 싣고 FE-T10 통과로 보이지 않는다. 그 폴더 README에 이 정정을 적고 `SHA256SUMS`의 manifest·README 해시를 다시 맞춘다.
3. `python -X utf8 tools/perf-ledger/index.py`를 실행해 `docs/perf-ledger.md` §5 표를 다시 만든다. 2026-12-11 여섯 행이 들어가고 f081 행은 `무효(가지 쪽 랩 참고값, develop 랩 재측정 필요)`로 적히며 FE-T10 통과로 적히지 않는다.
4. `docs/lanes/lane6-cleanup.md` 189줄에 닫힘 사유를 덧붙인다.
5. 검증: `python -X utf8 tools/doc-check/check_all.py`, `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`, `node --test "tools/perf-ledger/*.test.mjs"`(도구 시험; 가능한 범위), 2026-12-11 폴더 `SHA256SUMS` 대조.

## 리뷰

- **상태**: 리뷰 완료(2026-12-16, review 역할). 이 문서 묶음(계획·문서)을 **통과(차단 지적 없음)**로 본다. `tools/`·제품 코드는 바꾸지 않았다.
- **검증한 것**:
  1. **2026-12-11 실행 여섯 행**: `docs/perf-ledger.md` §5 표에 `2026-12-11-f048-s4-r1`·`r2`(ST-T17, local-hot, 무효), `2026-12-11-f059-k10-r4`·`r5`·`r6`(O-T40, local-chromium, r4·r6 fail·r5 r1 하네스 무효), `2026-12-11-f081-lab-net-r1`(FE-T10, local-lab)이 모두 있다. r4는 README·실행 JSON과 맞춘 `manifest.json`(유효, 150ms 미달이라 `verdict: fail`, `queueReports` 기록 없음은 notes에 남김)과 `SHA256SUMS` 12줄을 더했고, r5·r6·f048 폴더의 기존 manifest와 원자료는 바꾸지 않았다.
  2. **f081 판정**: `docs/perf-ledger.md` §2.2의 `verdict` 허용값(`pass`·`fail`·`baseline`)을 지키도록 manifest의 원래 `verdict: pass`와 `notes` 원문은 보존하고, `valid: false`와 `invalid_reason: "가지 쪽 랩 참고값, develop 랩 재측정 필요"`(28자, 표에서 잘리지 않음)로 바로잡았다. `index.py`가 표 판정 칸에 `무효(가지 쪽 랩 참고값, develop 랩 재측정 필요)`로 싣고 FE-T10 통과로 보이지 않는다. README에 정정 경위를 적고 `SHA256SUMS` 8줄(manifest·README 포함)이 실제 파일과 맞는다. 여섯 폴더의 `SHA256SUMS`를 모두 대조해 9·9·12·12·12·8줄이 맞는 것을 확인했다.
  3. **표 생성기**: `python -X utf8 tools/perf-ledger/index.py`가 497행을 쓴 뒤 다시 실행해도 차이가 없었다. 표가 manifest에서 생성되는 정본 규칙 그대로다. 다만 표 전체를 다시 만들면서 이전에 손으로 넣었던 manifest 없는 행 다섯(2026-11-27 k10 수동 2행, 2026-12-08 f048 hot r2·r4, 2026-12-08 f059 k10 r3)이 빠지고, 표에 없던 오래된 manifest 다섯(`2026-11-27-f084-hybrid-ordering-r1`, `2026-12-02`·`2026-12-03` split·bundle 4행)이 들어왔다. INT-04 범위 밖의 변화지만 생성기 결과와 맞추는 정본 규칙상 그대로 둔다(손 기록 행을 장부에 남기려면 manifest·폴더를 따로 갖춰야 한다).
  4. **문서·시험**: `python -X utf8 tools/doc-check/check_all.py` 오류 0(경고 23), `node --test "tools/perf-ledger/*.test.mjs"` 113/113 통과, `node tools/ci/records.mjs --check` 기록 표가 맞다(exit 0). `docs/lanes/lane6-cleanup.md` 189줄은 doc 역할 커밋에서 닫힘 사유를 덧붙였고, 기록 문서(`docs/PROGRESS.md`, `docs/progress-archive.md`, `docs/review/consistency-review.md`, `docs/00-summary.md`)는 바꾸지 않았다.
- **남긴 지적(낮음, 판정을 막지 않음)**:
  1. f081 manifest `notes`에는 가지에서 적은 'FE-T10 통과' 문구와 `verdict: pass`가 원 기록으로 남아 있다. 표·`valid: false`·`invalid_reason`·README는 공식 통과가 아님을 분명히 하지만, manifest의 원래 `verdict`만 읽으면 오해할 수 있다.
  2. r4의 `manifest.json`과 `SHA256SUMS`는 이번에 README·실행 JSON을 옮겨 적어 새로 만든 기록이다. 원 플레이아웃 산출물과 대조했으나 r4에는 원래 `SHA256SUMS`가 없었고, 2026-12-11 실행 날짜의 OpenTimestamps 고정(`index.py --stamp`)은 소유자 몫으로 남는다.
  3. 생성기 재실행으로 빠진 수동 다섯 행은 원자료 폴더가 없거나 manifest가 없어 표에 다시 싣지 못했다. 필요하면 별도 기록으로 다룬다.
- **게이트**: doc-check 오류 0(경고 23), perf-ledger node 시험 113/113, records --check 0, 여섯 폴더 SHA256SUMS 대조, index.py 재실행 차이 없음을 확인했다. 계획·문서 커밋 단계에서 `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`는 이 리뷰 커밋 부재 하나만 남았다. 이 리뷰 커밋 뒤 같은 roles-check 명령이 통과하는 것을 확인했다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | lane13-int04-plan | deepseek-v4.1-flash | 2026-12-16T04:20+09:00 | 2026-12-16T04:32+09:00 |
| doc | lane13-int04-doc | deepseek-v4.1-flash | 2026-12-16T04:30+09:00 | 2026-12-16T04:55+09:00 |
| review | lane13-int04-review | deepseek-v4.1-flash | 2026-12-16T04:55+09:00 | 2026-12-16T05:10+09:00 |
