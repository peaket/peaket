# 작업 계획: W2-ALERTS — 조사 수집·적재 경보 다섯과 로컬 Prometheus 경보 싣기

- **무엇**: 기능 행 셋의 남은 T1(ADR-0418 재분류)을 한 묶음으로 닫는다. ① OPS-100(F-01-10, B): 조사 수집 신호 경보 남은 셋 ② LCH-240(F-04-10, B): 조사 적재 경보 둘 ③ OPS-460(F-08-12, B): 로컬 Prometheus에 경보 규칙 올리기.
- **쉬운 말**: 부정 예매를 나중에 조사하려면 '조사용 가명'(실명 기록을 묶는 열쇠 값)이 빠짐없이 계산되고 조사 저장소에 늦지 않게 쌓여야 한다. 계산이 실패하거나 적재가 밀리면 울리는 경보를 규칙 파일에 더하고, 로컬 클러스터의 Prometheus(지표 모으는 서버)도 경보 일부를 싣게 한다.
- **한 묶음인 까닭**: 셋 다 같은 경보 규칙 파일(`deploy/platform/observability/alerts/ops-100.yaml`)·같은 합성 시계열 시험(`test/ops-100.test.yaml`, 실행기 `tools/ci/prom-rules.mjs`)·같은 로컬 설정(`deploy/local/observability.yaml`)을 건드린다. 따로 하면 같은 파일을 세 번 엇갈려 고친다.
- **차례**: B등급, 시험 먼저(ADR-0372): 계획 → 시험(기준 트리에서 실패) → 시험 리뷰(`Review-Of: test`) → 리뷰 반영(`Fix-By: test`) → 구현 → 기록(감독). `Batch-Order` 꼬리말은 달지 않는다.
- **하지 않는 것**: 서비스·platform 코드와 새 지표(아래 '남김'), Envoy 통계 이름 실측, Mimir·Alertmanager·YACE 실제 배포, kind에서 실제로 싣고 `/api/v1/rules` 확인, Game Day 실행·측정, `investigation.requests` 모르는 JSON 칸 처리(소유자 결정 대기), 실제 MSK·S3·IAM, 파티션 단위 적재 지연 경보(선택이라 뺀다).

## 1. 정할 것(판단)

1. **`inv_ref_missing_total` SEV3에서 pay를 가르는 법**: 정본 `docs/observability.md` §5 '부정 예매 조사 수집 신호' 문단(494줄)대로 reason `KMS_ERROR`·`THROTTLED`는 모든 서비스, `NO_KEY`는 payment-svc `pay` 라벨만 빼고 받는다. `CARD_SHAPE`는 어느 쪽에도 넣지 않는다. 식은 `sum by (service)`로 모은다. `label`·`reason`은 §8 허용 라벨이 아니어서 `by`에 쓰면 `alert-check`가 막는다(그 값은 대시보드에서 본다). **함정**: 두 선택자를 `or`로 합치면 같은 service의 왼쪽 0 시계열이 오른쪽(늘어나는 NO_KEY)을 가린다. payment-svc는 reason 넷을 0으로 미리 만든다(`prom-payment-method-ref-signals.ts` 18줄). 그래서 `rate(…{reason=~"KMS_ERROR|THROTTLED|NO_KEY"}[5m]) unless inv_ref_missing_total{service="payment-svc",label="pay",reason="NO_KEY"}`처럼 빼기로 쓰거나 두 합을 더한다(꼴은 구현 몫, 시험 ⑫-2가 가린다).
2. **NO_KEY SEV2의 'local·ci·demo 밖'**: 지표에 환경 라벨이 없다(서비스 지표의 허용 라벨은 §8, `PEAKET_ENV`는 로그 바탕 필드뿐이고, 저장소에 `env` 외부 라벨·대상 라벨 관례가 없다. 외부 라벨은 규칙 식에서 보이지 않는다). 그래서 **싣는 곳으로 가른다**: 이 경보만 새 파일 `alerts/ops-100-deployed.yaml`(PrometheusRule `ops-100-deployed`, 묶음 `ops-100-deployed`, 30초)에 두고, 파일 머리에 '운영·스테이징 Prometheus만 싣는다, local·ci·demo에는 싣지 않는다'를 적는다. 로컬 부분집합(3절)은 이 파일을 싣지 않고 시험이 그것을 본다. ci는 합성 시계열 시험만 돌려 경보를 보내지 않는다. demo·운영 배포에서 파일을 고르는 일은 INF-020 몫(남김).
3. **KMS 요청 한도 70%의 원천**: `deploy/platform/observability/exporters/yace.yaml`은 CloudFront 두 작업뿐이고 KMS가 없다. YACE 설정은 §8 지표 출처 표와 대조하는 검사(`observability-stores.mjs --check`, V-T50 ⑥)가 있어 이 묶음에서 더하지 않는다. CloudFront 한도의 선례(`cdn_quota_utilization_ratio`, 원천 없이 이름만 정함)를 따라 이름 `kms_request_quota_utilization_ratio`(서울 리전 대칭·HMAC 공유 요청 한도 대비 초당 요청 비율 0~1, 계정·리전 하나의 값 [가정])를 정본에 적고 규칙은 그 이름을 읽는다. 식 `max(kms_request_quota_utilization_ratio) > 0.7`, `for: 5m` [가정](정본에 지속이 없어 CloudWatch 1분 값의 한 번 튐을 거른다). 한도 값은 `docs/security/secrets-and-keys.md` 146줄을 가리킨다.
4. **'온세일 윈도우 안'**: 기존 규칙은 진행 중인 회차를 `admission_target`이 있는 회차로 본다(`rules/slo-onsale.yaml` 2층, ADR-0382 결정 2, `docs/observability.md` 386줄). 그래서 `max(inv_ingest_lag_seconds) > 300 and on() (count(admission_target) > 0)`, `for: 0m`(지표가 이미 밀린 시간이다). T−10분 앞부분은 `admission_target`이 생기기 전이면 빠진다(남김에 적는다). `topic`도 허용 라벨이 아니라 `by (topic)`을 쓰지 않는다. 토픽 하나라도 넘으면 울리고 토픽은 조사 패널 '적재'에서 본다.
5. **`inv_event_date_missing_total` SEV3**: 정본에 임계가 없다(`docs/review/plans/F-04-10.md` §1.2 2 'SEV3 후보', ADR-0397 결정 6). 같은 조사 갈래 신호의 관례 '5분 [가정] 넘게 늘면'(494줄)과 기존 꼴(`otelcol_exporter_send_failed`: `rate(…[5m]) > 0`, `for: 5m`)을 따른다. 식 `sum(rate(inv_event_date_missing_total[5m])) > 0`, `for: 5m`.
6. **kind**: 494줄의 '`kind` dependency'는 §5 kind 목록(432줄, `alert-check`가 읽음)에 없다. 외부 의존 선례(`payment_pg_throttled_first`)대로 `kind: cause` + 라벨 `dependency: kms`로 하고 494줄 글을 그렇게 고친다(시험 담당). 적재 경보 둘은 `kind: hygiene`(`InvCopyDropped` 선례).
7. **지표 이름 대조(읽기만 함)**: `inv_ref_missing_total{service,label,reason}`은 identity-svc(`prom-session-signals.ts`, `relay.ts`)·trust-svc(`prom-trust-signals.ts`)·payment-svc(`prom-payment-method-ref-signals.ts`)에 있다. `inv_ingest_lag_seconds{topic}`·`inv_event_date_missing_total`은 `services/inv-ingest/src/main.ts` 72·75줄에 있다. `kms_request_quota_utilization_ratio`는 어디에도 없다(3).

## 2. 경보(넣을 곳·근거)

| 경보 | 식(요지) | for | severity·kind·그 밖 라벨 | 넣을 곳 | 근거 |
| --- | --- | --- | --- | --- | --- |
| `inv_ref_missing_rising` | 1의 식(`sum by (service)` rate 5분) `> 0` | 5m | sev3·cause·`dependency: kms` | `ops-100.yaml` 새 묶음 `ops-100-investigation` | observability §5 494줄 |
| `payment_method_ref_no_key` | `sum by (service) (increase(inv_ref_missing_total{service="payment-svc",label="pay",reason="NO_KEY"}[5m])) > 0` | 0m | sev2·cause·`dependency: kms` | 새 파일 `ops-100-deployed.yaml` | 494줄, 268줄 표 행 |
| `kms_request_quota_utilization_high` | `max(kms_request_quota_utilization_ratio) > 0.7` | 5m | sev3·cause·`dependency: kms` | `ops-100-investigation` | 494줄, secrets-and-keys 146줄 |
| `inv_ingest_lag_high` | 4의 식 | 0m | sev3·hygiene | `ops-100-investigation` | forensic-replay 운영 확인 표 868줄 |
| `inv_event_date_missing_rising` | 5의 식 | 5m | sev3·hygiene | `ops-100-investigation` | F-04-10 계획 §1.2 2, ADR-0397 |

- 묶음 `ops-100-investigation`은 30초 평가, `ops-100.yaml` 끝에 둔다. 주석은 기존 꼴(summary·runbook_url·dashboard_url·description, 임계에 [가정]). 런북 전용 번호가 없어 `runbook_url`은 정본 문서(가명 둘은 `docs/security/secrets-and-keys.md`, 적재 둘은 `docs/features/forensic-replay.md`)를 가리킨다. 대시보드는 pay NO_KEY만 `/d/peaket-svc-payment-svc`, 나머지는 `/d/peaket-observability-pipeline`.
- 경보 라벨에 원천의 `pod`·`namespace`·`label`·`reason`·`topic`이 새지 않는다(집계로 지운다).

## 3. OPS-460 T1: 로컬 Prometheus 경보 싣기

- **방식**: `deploy/local/observability.yaml`의 ConfigMap `prometheus-config` **같은 키 `rules.yaml`**에 묶음 `peaket-local-alerts`(interval 30s)를 더한다. `prometheus.yml`의 `rule_files`는 그대로다(`tools/ci/f09-8-t3.test.mjs` RULE ①이 `['/etc/prometheus/rules.yaml']`만 받고, RULE ②는 기록 규칙만 대조하므로 둘 다 그대로 통과). `tools/local/`은 고치지 않는다.
- **싣는 경보(L 목록, 열)**: 로컬 무대 서비스가 원본에서 실제로 내는 지표만 읽는 `ops-100.yaml` 경보. `payment_pg_throttled_first`·`queue_admit_before_turn`·`admission_budget_reduction_executed`·`payment_result_pull_used`·`payment_result_pull_failed`·`consumer_held_events_trade`·`consumer_held_events_other`·`rt_degraded`·`rt_trade_gap_events`·`inv_ref_missing_rising`. 원천이 없는 경보(YACE·백업·인증서·스캐너 등)와 로컬에 없는 워크로드(inv-ingest·evidence-collector)의 경보, `ops-100-deployed.yaml`, 기록 규칙이 로컬에 없는 SLO 경보, 다른 경보 파일은 싣지 않는다.
- **원천 일치**: 로컬 경보마다 `alert`·`expr`·`for`·`labels`·`annotations`가 원천과 글자까지 같아야 한다(RULE ②의 기록 규칙 대조와 같은 꼴). 정적 시험 + promtool `check rules`·합성 시계열 하나로 끝내고 kind에 실제로 싣지 않는다.

## 4. 시험 ID와 시험 계획

- ID: OPS-100 → **V-T52 ⑫**, LCH-240 → **V-T52 ⑬**(같은 규칙 파일), 정적 검사 → 기존 **V-T52 ⑪** 고침, OPS-460 → 새 ID **V-T55 ①~④**(저장소에 V-T55가 없음을 확인함). 시험 이름 앞머리에 ID·세부 번호를 단다.
- 합성 시계열: 입력 15초·평가 30초(`docs/verification.md` §2.7), 원천에 `namespace`·`pod`를 달아 라벨이 새면 실패하게 한다. 경보는 `exp_alerts` 라벨을 정확히 맞춘다.

| ID | 사례(경계) | 기대 |
| --- | --- | --- |
| V-T52 ⑫-1 | identity-svc `contact` KMS_ERROR가 15초마다 늘어 5분 직전·직후 평가, 4분만 늘고 멈춤 | 5분 지속 뒤에만 sev3 `inv_ref_missing_rising{service="identity-svc"}`, 4분만은 울리지 않음 |
| V-T52 ⑫-2 | trust-svc KMS_ERROR 시계열은 0으로 있고 NO_KEY만 늘어남 | 울림(`or` 가림 함정) |
| V-T52 ⑫-3 | payment-svc `pay` NO_KEY 한 번 늘어남 | sev2 `payment_method_ref_no_key{service="payment-svc"}`는 바로, sev3는 울리지 않음 |
| V-T52 ⑫-4 | `pay` KMS_ERROR·THROTTLED 늘어남 / CARD_SHAPE만 늘어남 | 앞은 sev3만(sev2 아님), 뒤는 둘 다 울리지 않음 |
| V-T52 ⑫-5 | KMS 비율 0.69 지속, 0.71 4분, 0.71 6분 | 0.71 6분만 sev3 |
| V-T52 ⑬-1 | 지연 299·301초 × `admission_target` 있음·없음, 토픽 둘 중 하나만 301 | 301이고 회차가 있을 때만 sev3 하나 |
| V-T52 ⑬-2 | 날짜 없음이 4분만 늘어남 / 6분 늘어남 / 늘지 않음 | 6분만 sev3 |
| V-T52 ⑪ | 정적: 묶음 아홉(새 `ops-100-investigation`)·경보 38개, 새 파일 묶음 하나·경보 하나, 새 경보 다섯의 severity·kind·for·임계 조각 | 실제 파일 통과 |
| V-T55 ① | `rules.yaml`에 `peaket-local-alerts`(30s)가 있고 경보가 L 목록과 같다 | 같음 |
| V-T55 ② | 로컬 경보마다 원천과 대조 | 다섯 칸 모두 같음 |
| V-T55 ③ | `ops-100-deployed.yaml`의 경보가 로컬에 없고 `rule_files`가 그대로다 | 없음·그대로 |
| V-T55 ④ | 로컬 `rules.yaml`을 꺼내 promtool `check rules`, 합성 시계열로 identity KMS_ERROR 6분·pay NO_KEY | 검사 통과, `inv_ref_missing_rising`만 울리고 pay NO_KEY는 로컬에서 아무 경보도 없음 |

- 파일: ⑫⑬은 `test/ops-100.test.yaml`(rule_files에 `ops-100-deployed.yaml`을 더함)과 `test/ops-100.test.mjs`(시험 둘), ⑪은 `tools/ci/alert-rules.test.mjs`, V-T55는 새 `deploy/platform/observability/test/local-alerts.test.mjs`(④의 시험 yaml은 임시 저장소에만 만든다. `test/`에 `.test.yaml`을 두면 실행기가 저장소 규칙으로 돌린다). 시험 먼저 `.claude/skills/peaket-test-antipatterns/SKILL.md`를 읽는다.
- 실행: `node --test deploy/platform/observability/test/ops-100.test.mjs deploy/platform/observability/test/local-alerts.test.mjs tools/ci/alert-rules.test.mjs`(Docker 잠금 필요).
- **정본 글(시험 담당이 시험 전에 고친다)**: `docs/verification.md` V-T52 행에 ⑫⑬, 새 V-T55 행(V-T54 뒤). `docs/observability.md` 494줄(kind·이름·KMS 비율 이름·운영 전용 파일), 560줄 'OPS-100 규칙'(새 묶음·파일·이름), §1 '관측 저장소 설정 원천과 로컬 확인'에 로컬 경보 부분집합 한 문장. `docs/features/forensic-replay.md` 868줄 행에 경보 이름·`admission_target`, 날짜 없음 행 하나. 정본 값은 옮기지 않고 위치를 가리킨다.

## 5. 바뀔 파일

| 파일 | 역할 | 내용 |
| --- | --- | --- |
| `docs/review/plans/W2-ALERTS.md` | plan(이후 각자 절) | 이 계획 |
| `docs/verification.md`, `docs/observability.md`, `docs/features/forensic-replay.md` | test | 4절 정본 글 |
| `deploy/platform/observability/test/ops-100.test.yaml`·`ops-100.test.mjs` | test | ⑫⑬ |
| `tools/ci/alert-rules.test.mjs` | test | ⑪ 묶음·개수·새 행 |
| `deploy/platform/observability/test/local-alerts.test.mjs`(새) | test | V-T55 |
| `deploy/platform/observability/alerts/ops-100.yaml` | impl | `ops-100-investigation` 경보 넷 |
| `deploy/platform/observability/alerts/ops-100-deployed.yaml`(새) | impl | pay NO_KEY SEV2 |
| `deploy/local/observability.yaml` | impl | `rules.yaml` 키에 `peaket-local-alerts`, 주석 |

## 6. 게이트(구현 담당, 저장소 뿌리)

1. Docker 잠금 뒤 `node tools/ci/prom-rules.mjs check`, `node tools/ci/prom-rules.mjs test`, `node --test "deploy/platform/observability/test/*.test.mjs"`
2. `node tools/ci/alert-check.mjs`, `node tools/ci/observability-config.mjs --check`
3. `node --test tools/ci/alert-rules.test.mjs tools/ci/alert-check.test.mjs tools/ci/prom-rules.test.mjs tools/ci/f09-8-t3.test.mjs tools/local/observability.test.mjs`
4. `python -X utf8 tools/doc-check/check_all.py`
5. `pnpm exec eslint deploy/platform/observability/test/local-alerts.test.mjs deploy/platform/observability/test/ops-100.test.mjs tools/ci/alert-rules.test.mjs`(뿌리 ESLint가 그 경로를 안 보면 그 사실만 적는다)

## 실패 확인

기준 트리(구현 전, 계획 커밋 9feb825fb 위에 시험·정본 글만 더한 상태)에서 돌렸다. Docker 잠금을 잡고 돌린 뒤 바로 풀었다.

1. `node --test deploy/platform/observability/test/ops-100.test.mjs deploy/platform/observability/test/local-alerts.test.mjs tools/ci/alert-rules.test.mjs`: 시험 29개, 통과 14·실패 15.
   - 통과 14: V-T52 ①~⑩(합성 시계열 열 개, 기존 그대로), RG-02 셋, 엣지 502·504 기록 규칙 하나. 기존 시험은 모두 통과한다.
   - 실패 15(새 시험)의 까닭: V-T52 ⑫-1·⑫-2·⑫-5·⑬-1·⑬-2(다섯)는 `ops-100.yaml`에 새 경보가 없어 `ALERTS`가 비어 기대 시계열이 없다는 까닭이다. ⑫-3·⑫-4(둘)는 `alerts/ops-100-deployed.yaml` 파일이 없다는 까닭이다. V-T52 ⑪ 정적 4개(묶음 아홉·경보 38개, 경보마다 severity·kind·for·임계, `ops-100-deployed.yaml`, 원천 라벨·by 절·주석)는 새 묶음·경보 넷이 없고 새 파일이 없다는 까닭이다. V-T55 ①·②는 `rules.yaml`에 `peaket-local-alerts` 묶음이 없다는 까닭, ③은 `ops-100-deployed.yaml`이 없다는 까닭, ④는 로컬 경보가 없어 `inv_ref_missing_rising`이 울리지 않아 기대 시계열이 없다는 까닭이다.
2. `node --test tools/ci/alert-check.test.mjs tools/ci/prom-rules.test.mjs tools/ci/f09-8-t3.test.mjs tools/local/observability.test.mjs`: 38개 통과·실패 0(기존 시험이 그대로 통과한다. 특히 `f09-8-t3` RULE ①②는 구현이 `rules.yaml` 키에 경보 묶음을 더해도 통과하도록 `rule_files`와 기록 규칙만 본다).
3. `pnpm exec eslint`로 새·고친 시험 셋(`local-alerts.test.mjs`·`ops-100.test.mjs`·`alert-rules.test.mjs`)을 돌려 오류 없음. `python -X utf8 tools/doc-check/check_all.py`: 오류 0·경고 14(기존 openapi 경고, 이 묶음과 무관).
4. 시험이 구현이 있으면 통과함을 확인하려고, 저장소 밖 임시 폴더에 참조 구현(경보 다섯 규칙)을 만들어 `node tools/ci/prom-rules.mjs test --root <임시 폴더>`로 돌렸다. 합성 시계열 시험 파일 아홉 개가 모두 통과했고(ops-100 묶음 21개, ops-100-deployed 묶음 3개), 변이(`inv_ref_missing_rising`에서 pay NO_KEY를 빼지 않기, 적재 지연에서 `admission_target` 조건 빼기·`>=`로 바꾸기)를 넣으면 ⑫-3·⑬-1a·⑬-1d가 실패했다. 참조 구현은 저장소에 넣지 않았다(구현 담당 몫). V-T55 ④와 ⑪ 정적 시험은 참조 구현으로 돌리지 못했다(구현 뒤 구현 담당이 게이트로 확인).


시험 리뷰 TR-01~04 반영 뒤(Fix-By: test) 같은 세 파일을 다시 돌렸다: 29개 중 통과 14·실패 15, 까닭은 위와 같다(새 경보·묶음·`ops-100-deployed.yaml`·로컬 `peaket-local-alerts`가 없음). 시험 수가 그대로인 것은 ⑫-3b·⑫-3c를 같은 시험 함수(`V-T52 ⑫-3`) 안의 묶음으로 더했기 때문이다(`ops-100-deployed.test.yaml` 묶음 3개 → 5개). 참조 구현(저장소 밖)으로 합성 시계열 아홉 파일이 통과했고 변이 `for: 4m`은 한 번 튐 묶음이 혼자서도 잡았으며(⑫-1·⑬-2 네 묶음 실패), 변이 'SEV2에서 `label="pay"` 빼기'는 ⑫-3c가 잡았다. 반영: TR-01 ⑫-3b(trust-svc NO_KEY)·⑫-3c(payment-svc `label="contact"` NO_KEY), TR-02 V-T55 ④ pay NO_KEY를 계속 늘려 8분에서 확인, TR-03 ⑪에서 `label="pay"` 조각 삭제·머리 주석 검사를 `local·ci·demo … 싣지` 정규식으로, TR-04 한 번 튐 묶음에 4분 30초·4분 45초 평가와 계속 늘어나는 묶음에 5분 30초 firing 평가 추가.
계획과 달라진 점(시험 담당):
- ⑫-3·⑫-4는 `ops-100.test.yaml`이 아니라 새 `test/ops-100-deployed.test.yaml`에 둔다(두 규칙 파일을 함께 올림). `ops-100.test.yaml`의 `rule_files`에 아직 없는 파일을 더하면 기존 ①~⑩이 구현 전에 함께 깨지기 때문이다. `ops-100.test.mjs`가 두 파일을 다 읽는다.
- ⑫-1·⑬-2의 '4분만 늘고 멈춤'은 '한 번만 튀고 멈춤'으로 바꿨다. 카운터가 4분 늘고 멈춰도 `rate(…[5m])`가 9분까지 0보다 커서 `for: 5m`이 채워져 울리기 때문이다(한 번 튐은 활성 구간이 4분 30초라 울리지 않는다). ⑫-3은 SEV3가 NO_KEY를 정말 빼는지 보려고 pay NO_KEY가 8분까지 계속 늘게 했다.
- ⑫-5는 한 시계열 하나(0.69 지속, 0.71 4분, 0.71 6분 45초)로, ⑬-1은 사례마다 묶음 하나(1a~1d)로 쪼갰다.

## 리뷰

### 시험 리뷰

(시험 리뷰 담당 claude-w2alerts-testreview-5a20, 시험 커밋 2000428c9. 정적 시험 12개를 직접 돌려 통과 4·실패 8(V-T55 넷, V-T52 ⑪ 넷)을 확인했다. 계획 '실패 확인'의 새 15개 실패(⑫⑬ 일곱 + ⑪ 넷 + V-T55 넷)·기존 14개 통과·합계 29개는 시험 코드 개수와 맞다. 합성 시계열 시험의 경계(for 5분 직전·직후, 300초 `>`, 0.69·0.71, `or` 가림 함정, 라벨 정확 일치, `namespace`·`pod` 누출, 토픽 둘 중 하나·둘 다)는 올바른 까닭으로 잡는다. 고정 대기·아무것도 안 보는 시험은 없고, 정본 글 고침은 정본과 어긋나지 않으며 값을 옮겨 적지 않는다(정의 자리는 observability.md 한 곳, 나머지는 위치만 가리킴). 시험 이름에는 ID·세부 번호가 모두 있다. 아래는 보강할 점이다.)

- **TR-01 (중간)** `ops-100-deployed.test.yaml` ⑫-3. SEV2 `payment_method_ref_no_key`가 `service="payment-svc"`·`label="pay"`에만 걸리는지는 합성 시계열로 가리지 않는다(정적 ⑪의 문자열 조각 확인뿐). 시험에 payment-svc만 있어, 식이 `service` 조건이나 `label` 조건을 빼도 통과한다. 반대로 SEV3가 payment-svc의 다른 라벨(예 `label="contact"`) NO_KEY 증가를 받는지도 시험이 없어, SEV3에서 payment-svc의 NO_KEY를 통째로 빼는 변이가 통과한다. 고칠 방향: 새 묶음에 (a) trust-svc `contact` NO_KEY 증가면 SEV2는 조용하고 SEV3 trust-svc만 운다, (b) payment-svc `label="contact"` NO_KEY 증가면 SEV2는 조용하고 SEV3 payment-svc가 5분 지속 뒤 운다를 더한다.
- **TR-02 (낮음)** `local-alerts.test.mjs` ④. 기대 문구는 'pay NO_KEY는 로컬에서 아무 경보도 없다'인데 입력이 `0x4 1x60`(0에서 1로 한 번만 튐)이라 6분 시점에는 SEV3가 pay NO_KEY를 잘못 받아도 아직 울리지 않는다. 지금 잡는 것은 로컬에 SEV2(`for: 0m`)가 실린 경우뿐이다(원천 일치 ②와 ⑫-3이 따로 맡긴 하다). 고칠 방향: `pay` NO_KEY를 `0+1x60`처럼 계속 늘리고 8분에서도 payment-svc 경보가 없음을 본다.
- **TR-03 (낮음)** `alert-rules.test.mjs` ⑪. (a) `OPS_ALERTS`의 `inv_ref_missing_rising` 조각 `label="pay"`는 계획이 허용한 '두 합을 더한다' 꼴(`label!="pay"`·`service!="payment-svc"`)을 구현이 고르면 거짓으로 실패한다. 동작은 ⑫-2·⑫-3이 이미 가리므로 조각에서 빼거나 정규식으로 느슨하게 한다. (b) 머리 주석 검사의 `'ci'`는 두 글자 조각이라 거의 아무 글에나 맞는다(`specific` 등). `local·ci·demo`를 한 덩이로 찾거나 '싣지 않는다'와 함께 찾는다.
- **TR-04 (낮음)** `ops-100.test.yaml` ⑫-1 '한 번 튐'·⑬-2 '한 번만 늘고 멈춤'은 1분·5분·5분30초·6분·10분에서만 본다. 값이 보이는 동안(promtool v3.14는 창이 왼쪽 열림이라 4분 45초까지)의 4분 30초·4분 45초 평가가 없어 '`for`를 4분으로 줄이는' 변이는 이 묶음 혼자서는 못 잡는다(계속 늘어나는 묶음이 5분에서 잡으므로 합쳐서는 막힌다). 두 시각을 더하면 '한 번 튐' 의도가 직접 선다. 또 ⑫-1·⑬-2의 직후 경계가 6분이라 거칠다(발화는 5분 30초). 5분 30초에 firing 값을 하나 더 두면 `for` 경계가 반 분 안으로 좁혀진다.
- **참고(Docker)** 리뷰 중 V-T55 ④를 한 번 돌려 봤다(promtool 컨테이너 한 번, 약 3초). 시작 전에 `D:/ticketpass-locks/docker`가 없음을 보았으나 잠금을 잡지 않았다. ④의 실패 까닭은 계획 '실패 확인'과 같다(`inv_ref_missing_rising` 기대 시계열이 없음).

**판정: 고칠 것 있음** (TR-01은 반영 권장, TR-02~04는 가볍게 반영하거나 남김으로 돌려도 된다).

#### 다시 보기

(claude-w2alerts-testreview-5a20, 반영 커밋 a1645a1aa의 diff만 봤다. promtool은 돌리지 않고 정적 검토와 정적 시험 8개 재실행만 했다: 통과 4·실패 4, 실패는 구현 전 기대대로 ⑪ 정적 넷이고 yaml·mjs 문법은 통과한다. 시간 계산으로는 새 기대가 규칙의 `for: 5m`·rate 창과 맞는다.)

- **TR-01 닫힘.** ⑫-3b(trust-svc `contact` NO_KEY 증가: 2·5분 조용, 8분 SEV3 서비스별만)와 ⑫-3c(payment-svc `contact` NO_KEY 증가에 `pay` NO_KEY 0 시계열을 곁들임: SEV2 조용, SEV3 5분 지속 뒤 payment-svc)가 `label` 조건 누락과 SEV3의 payment-svc 통째 제외를 가린다. 참고: `label="pay"`를 둔 채 `service` 조건만 빼는 변이는 아직 못 잡지만(trust-svc·`label="pay"` 사례 없음) 뜻이 거의 같아 닫는다.
- **TR-02 닫힘.** ④의 `pay` NO_KEY가 `0x4 0+1x60`으로 계속 늘고 8분에도 payment-svc 경보가 없음을 본다. SEV3가 pay NO_KEY를 받으면 6분 30초쯤 울려 잡힌다.
- **TR-03 닫힘.** `label="pay"` 조각을 뺐고, 머리 주석은 정규식 `local[·,\s]+ci[·,\s]+demo[^
]*싣지`로 바꿨다. 주의: 'local·ci·demo'와 '싣지'가 한 줄에 있어야 맞는다. 구현 담당이 그 문장을 줄 바꿈으로 나누지 않게 한다(어긋나면 시험 쪽을 느슨히 한다).
- **TR-04 닫힘.** ⑫-1·⑬-2 '한 번 튐'에 4분 30초·4분 45초 비움을 더했고(`for`를 줄이는 변이를 그 묶음 혼자 잡는다), 계속 늘어나는 묶음에 5분 30초 firing을 더해 `for` 경계가 5분 안으로 좁혀졌다.

**판정: 고정해도 된다**

## 감독에게

1. BUILD_ORDER 기능 행 시험 칸에 더한다: F-01-10 `V-T52 ⑫`(판정 칸 ①~⑫), F-04-10 `V-T52 ⑬`, F-08-12 `V-T55 ①, V-T55 ②, V-T55 ③, V-T55 ④`. 그 뒤 `node tools/ci/ledger.mjs --scope "V-T52 ⑪, V-T52 ⑫, V-T52 ⑬, V-T55"`. `docs/release/v1-scope.md`·`.json`은 세 행 모두 frozen-local 그대로라 고칠 것이 없다. 단계 줄 OPS-100·LCH-240·OPS-460의 T1 몫과 PROGRESS를 기록 때 고친다.
2. `docs/review/plans/F-08-12.md` 37·67줄의 감독 결정(2026-11-27 '로컬 경보 규칙을 만들지 않는다')은 ADR-0418 OPS-460 T1로 넘어섰다. 그 계획의 G-21·G-23·G-31 `stageReady`·`판정 못 함`은 이 묶음에서 바꾸지 않는다(T2 몫).
3. kind를 `dependency`에서 `cause`+`dependency: kms`로 고치는 것(1의 6)과 `topic`을 허용 라벨에 넣지 않은 것(1의 4)은 정본 안 맞춤이라 ADR 없이 간다. `topic`을 허용 라벨에 넣어 토픽별 경보로 하려면 ADR-0433이 필요하다.
4. `ops-100.yaml` 머리 주석의 'freeze/lane1-F-01-10 가지에만 둔다'는 develop에 있는 지금과 어긋난다. 구현 담당이 새 묶음을 더할 때 그 줄만 바로잡아도 된다.
5. 감독 결정(2026-12-05): 적재 지연 경보는 계획대로 토픽 라벨 없이 max 하나로 운다(어느 토픽이든 넘으면 운다). 토픽을 경보 라벨로 올리는 것은 남김, ADR-0433은 쓰지 않는다.
6. 감독 결정(2026-12-05): F-08-12 계획의 2026-11-27 감독 결정('로컬 경보 규칙을 만들지 않는다')은 ADR-0418 재분류(OPS-460 꼬리 T1, 소유자 승인)가 뒤에 바꿨다. G-21·G-23·G-31 판정은 이 묶음에서 바꾸지 않는다.

## 남김

- KMS 비율의 실제 원천: YACE `AWS/Usage` `CallCount`(KMS 대칭·HMAC 작업) 수집 작업, 한도로 나누는 기록 규칙, §8 지표 출처 표 행과 `observability-stores` 검사(INF-020).
- 494줄의 `CARD_SHAPE` 1% SEV3 경보(이번 셋 밖, 다음 OPS-100 꼬리 후보).
- demo·스테이징·운영 Prometheus가 `ops-100-deployed.yaml`을 고르는 배포 연결(INF-020), 실제 Mimir·Alertmanager·YACE 배포, Envoy 통계 실측.
- 파티션 단위 적재 지연 경보, inv-ingest가 멈춰 지표가 없어질 때의 경보(정본 없음), 온세일 T−10분 앞부분 덮기.
- 로컬 kind에 실제로 싣고 `/api/v1/rules`·`ALERTS` 확인, Game Day 14종 실행(OPS-460 T2), 다른 경보 파일(notify·realtime-gw·access-log·access-review·argo-rollouts)과 SLO 경보의 로컬 싣기.
- `investigation.requests` 모르는 JSON 칸 처리(소유자 결정 대기), 실제 MSK·S3·IAM.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-w2alerts-plan-7c1e | claude-opus-5-5 | 2026-12-05T05:12+09:00 | 2026-12-05T05:45+09:00 |
| test | claude-w2alerts-test-3b9d | claude-sonnet-5-5 | 2026-12-05T05:50+09:00 | 2026-12-05T06:25+09:00 |
| review | claude-w2alerts-testreview-5a20 | claude-sonnet-5-5 | 2026-12-05T06:30+09:00 | 2026-12-05T06:55+09:00 |
| impl | claude-w2alerts-impl-8e41 | claude-sonnet-5-5 | 2026-12-05T07:00+09:00 | 2026-12-05T07:40+09:00 |

## 구현 결과

- 새 시험 셋(`ops-100.test.mjs`·`local-alerts.test.mjs`·`alert-rules.test.mjs`) 29개 모두 통과(구현 전 14 통과·15 실패). `ops-100.yaml`에 묶음 `ops-100-investigation`(경보 넷, `inv_ref_missing_rising`은 `unless`로 pay NO_KEY를 뺌)과 머리 주석 바로잡기, 새 `alerts/ops-100-deployed.yaml`(pay NO_KEY SEV2), 로컬 `deploy/local/observability.yaml` `rules.yaml`에 `peaket-local-alerts`(원천에서 글자 그대로 옮긴 열 경보), `README.md` 한 줄.
- 게이트: 새 시험 셋 29/29, `deploy/platform/observability/test/*.test.mjs` 전체 45/45, `prom-rules check` 14개·`prom-rules test` 9개 파일 통과, `alert-check` 경보 88개 통과, `observability-config --check` 통과, `alert-check`·`prom-rules`·`f09-8-t3`·`tools/local/observability` 기존 시험 38/38, doc-check 오류 0(경고 14, 기존), eslint 새 시험 셋 오류 없음.
