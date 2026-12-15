# 작업 계획: HOT-012-cleanup-doc-2026-12-16 — HOT-012 정리 목록의 닫힘과 판단을 적는다

- **묶음**: `HOT-012-cleanup-doc-2026-12-16`(문서 묶음, HOT-012 정리 목록 반영).
- **가지**: `feature/lane19-HOT-012-cleanup-2026-12-16`, 기준 `origin/develop` `858db705a`.
- **바탕**: 코드 묶음 `HOT-012-cleanup-2026-12-16`(계획 `530ae585f`·시험 `0d8056db3`·시험 리뷰 `a414150ed`·구현 `28c844752`, `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` 통과). 코드 변경은 없고 `docs/lanes/lane3-cleanup.md`의 HOT-012 구현 리뷰 줄만 고친다.
- **정본·근거**: `docs/lanes/lane3-cleanup.md` 26~29행, `docs/review/plans/HOT-012-cleanup-2026-12-16.md`, `docs/review/plans/HOT-012-edge-adapters.md` 구현 리뷰 IR-03·IR-04·IR-07·IR-08, ADR-0456 결정 3·5·6·7·10.

## 닫을 줄

- **26 IR-03**: 고치지 않고 판단·남김을 덧붙인다. 지금 `mode:entry`를 부르는 코드가 없고, `services/ops-svc/src/modules/commands/application/edge-command-executor.ts`의 `EntryModeStore.write`는 판 번호를 넘기지 않는다. 판을 더하면 ADR-0456 결정 3의 `mode` 값 두 칸 계약과 함수 시험·명령 6의 실제 어댑터(F-02-6의 T4)를 함께 바꿔야 하므로 이번에는 계약을 유지한다. 줄은 남겨 두고 F-02-6 T4에서 쓴 값과 차례를 다시 확인한다.
- **27 IR-04**: 닫힘. `infra/modules/edge-flag-writer/variables.tf`의 `function_bucket`에 `(var.function_bucket == "") == (var.function_key == "")` 검증을 더했고, `main.tf`의 `aws_lambda_function.writer`와 `aws_lambda_alias.writer`에 `lifecycle { prevent_destroy = true }`를 더했다. `tools/ci/platform-security.mjs`의 `checkEdgeWriterHcl()`이 두 결함을 막고, 정적 시험 41/41과 임시 사본 `terraform validate`로 확인했다.
- **28 IR-07**: 닫힘. `packages/config/eslint/service-layers.mjs`의 `serviceLayerConfigs`가 직접 뿌리 층을 받게 하고 `eslint.config.mjs`가 `services/edge-flag-writer/src`를 넘긴다. 직접층 금지·허용과 뿌리 설정 확인 시험을 더해 `@peaket/config` 시험 231/231로 확인했다.
- **29 IR-08**: 닫힘. `packages/platform/src/circuit-breaker.ts`가 `isFailure`가 거짓인 업무 거절을 판정 창의 호출 수·실패 수에 넣지 않게 `ignored`로 나눈다. 거절 10번 뒤 실패 3번 회귀 시험(platform 41/41)과 실제 엣지 차단기 사례(queue-svc 120/120)로 확인했다.

## 리뷰

- **세션**: `lane19-hot012-docreview`(모델 `deepseek-v4.1-flash`), 2026-12-16 06:16 KST. 문서 커밋 `aced5fe32`가 바꾼 `docs/lanes/lane3-cleanup.md` 26~29행과 코드 묶음 `HOT-012-cleanup-2026-12-16`의 계획(`530ae585f`)·시험(`0d8056db3`)·시험 리뷰(`a414150ed`)·구현(`28c844752`)을 대조했다. 코드·시험·다른 기록 문서는 바꾸지 않았다.
- **확인**: 26행 IR-03은 지우지 않고 판단·남김만 덧붙여, 부르는 코드가 없고 ADR-0456 결정 3의 두 칸 계약을 유지하며 F-02-6 T4에서 다시 확인한다는 계획과 같다. 27행 IR-04는 `variables.tf` 검증·`main.tf` 함수·별칭 `prevent_destroy`·`platform-security.mjs` 확인과 정적 시험 41/41·임시 사본 `terraform validate`를, 28행 IR-07은 직접 뿌리 층 규칙과 `@peaket/config` 231/231을, 29행 IR-08은 공용 차단기 `ignored` 분류와 platform 41/41·queue-svc 120/120을 각각 정확히 가리킨다. 원래 문구는 27~29행 취소선 안에 보존했고, 범위 밖 줄(25·30행 이후)은 그대로다.
- **판정**: **닫힘 문구 고정.** 고칠 지적이 없다. `docs/PROGRESS.md`·`docs/progress-archive.md`·`docs/review/consistency-review.md`·`docs/00-summary.md`는 건드리지 않았다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | lane19-hot012-docplan | deepseek-v4.1-flash | 2026-12-16T06:12+09:00 | 2026-12-16T06:14+09:00 |
| doc | lane19-hot012-doc | deepseek-v4.1-flash | 2026-12-16T06:14+09:00 | 2026-12-16T06:16+09:00 |
| review | lane19-hot012-docreview | deepseek-v4.1-flash | 2026-12-16T06:16+09:00 | 2026-12-16T06:18+09:00 |
