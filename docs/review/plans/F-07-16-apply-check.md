# 기능 계획: F-07-16-apply-check (적용 확인 파드 목록에서 Outbox 릴레이를 뺀다)

- **무엇**: F-07-16의 남은 로컬 코드 몫이다. ops-svc 설정형 명령 적용 확인이 파드 목록을 `up{app="<서비스>"} == 1`로 물어 Outbox 릴레이 파드까지 세고, 그 파드가 `control_settings_applied_version`을 내지 않아 '판 없음'으로 잘못 세는 문제를 고친다. 파드 목록 질의에 `component!="outbox-relay"`를 더해 릴레이를 뺀다. 새 시험은 `F0716A ①~③`이다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/lane-f0716-apply`, 가지 `feature/f0716-apply-check`, 출발 `origin/develop` `4dd619088`(2026-12-11). 이 기준에는 F-07-16-g3(R-956)·F-07-16-g3b(R-983)가 들어 있다. 계획을 쓰는 사이 `origin/develop`이 다음 열차로 `6c01af19b`까지 앞서 이 계획 커밋을 그 위에 얹었다(관련 ops-svc·F-07-16 행은 바뀌지 않았다). 기록 전에 다시 앞서면 그때 새 기준으로 옮긴다.
- **묶음 ID와 등급·차례**: `F-07-16-apply-check`, B등급 코드 묶음이고 시험 먼저다(ADR-0372: 계획 → 시험(실패 확인) → 시험 리뷰(시험 고정) → 구현 → 기록). B등급이라 구현 리뷰 커밋은 두지 않고, `Batch-Grade`·`Batch-Kind`·`Batch-Order`를 달지 않는다.
- **정본**: ADR-0365 결정 10·15(적용 확인·Prometheus 질의), ADR-0143 결정 2(적용 판 지표), `docs/observability.md` §5 '설정형 명령의 적용 확인', `docs/features/control-tower.md` §5, `docs/review/plans/F-07-16-g3.md` §0·Q2, `docs/BUILD_ORDER.md` F-07-16 행. 파드 이름표는 `deploy/charts/peaket-service/templates/_helpers.tpl`·`outbox-relay.yaml`, 로컬 긁기 규칙은 `deploy/local/observability.yaml`의 `pods` 작업이다.
- **말 풀이**: '적용 확인'은 설정형 명령이 나간 뒤 받는 서비스의 준비된 파드가 그 설정 판을 실제로 적용했는지 Prometheus 즉시 질의로 보는 일이다. '릴레이'는 서비스 DB의 Outbox를 Kafka로 보내는 별도 Deployment(`<서비스>-outbox-relay`)다. '판'은 설정 사건의 `occurredAt`(유닉스 ms)이고, '파드 목록 질의'는 `up{...} == 1`, '판 질의'는 `control_settings_applied_version{...}`다.

## 1. 목표와 비목표

### 목표

1. 파드 목록 질의에서 Outbox 릴레이 파드를 뺀다. 질의는 `up{app="<서비스>",component!="outbox-relay"} == 1`이 된다.
2. 릴레이 파드가 판 지표를 내지 않아도 적용 확인이 그 파드를 '판 없음'으로 세지 않는다.
3. 거짓 정상을 만들지 않는다. 릴레이를 뺀 뒤 실제 서비스 파드가 판을 내지 않으면 지금처럼 `UNCONFIRMED`와 SEV3 경보이고, 서비스 파드가 하나도 안 보이면 `UNKNOWN`(`no-targets`)이며 `CONFIRMED`가 아니다.
4. 라벨 검사(`PROBE_SERVICES`·`PROM_LABEL_VALUE`)·2초 한도·두 질의 동시 실행·판 비교·상태 기계·경보 종류는 그대로 둔다.

### 비목표

- 모든 서비스의 릴레이에 `control_settings_applied_version`을 새로 내게 하지 않는다. core-svc 릴레이가 G-3에서 이미 내는 지표는 그대로 두되, 이 적용 확인의 파드 목록에는 넣지 않는다.
- Prometheus 긁기 규칙·차트 라벨·경보 규칙을 바꾸지 않는다. 운영 긁기 작업의 `component` 이름표 의존은 T4 메모로 남긴다(§감독에게 3).
- F-07-16 T4(실제 공연예술통합전산망 연동)·측정·소유자 결정을 시작하지 않는다.
- `docs/BUILD_ORDER.md`·`docs/PROGRESS.md`·`docs/release/v1-scope.md`·장부·기록은 기록 커밋 몫이다. 이 계획 커밋은 계획 파일 하나만 바꾼다.
- ASVS 추적 표에 새 행을 만들지 않는다. 새 입력·저장·비밀·권한이 없고, 질의 라벨은 지금처럼 목록 값과 `PROM_LABEL_VALUE` 검사를 지난다(ASVS 1.3.6).

## 2. 정본 위치와 지금 상태

### 2.1 정본이 정한 것

- 적용 확인의 `CONFIRMED`는 받는 서비스마다 Prometheus에서 `up`인 파드가 모두 `control_settings_applied_version{service,key}` ≥ 그 판을 낸 상태다(ADR-0365 결정 10). 질의는 즉시 질의 둘이고, 파드는 `pod` 라벨로 잇는다(같은 ADR 결정 15).
- 파드 목록을 `app` 라벨로 고르는 까닭과 로컬 긁기 규칙의 이름표는 ADR-0365 결정 15·F-02-5-close에 적혀 있다. `up`은 긁기 대상마다 만들어지는 시계열이라 대상 라벨만 갖고, 서비스 이름은 `app`, 지표 자체 라벨은 `service`다.
- 정본은 아직 '릴레이를 뺀다'고 적지 않았다. F-07-16-g3 계획 Q2가 이 어긋남을 열린 질문으로 남겼고, 이 묶음이 그 답을 정본 문장(ADR-0365 결정 10·15)에 함께 적는다.

### 2.2 지금 코드(기준 트리 `4dd619088`)

- `services/ops-svc/src/modules/commands/adapters/prometheus-settings-probe.ts:80-110`이 적용 확인의 Prometheus 어댑터다. 88행이 `up{app="<서비스>"} == 1`, 89행이 `control_settings_applied_version{service,key}`를 보낸다.
- 같은 파일 91-95행이 `up` 결과의 `pod` 라벨만 모아 파드 목록을 만들고, 106행이 판 질의에 없는 파드를 `version` 없이 남긴다. `services/ops-svc/src/modules/commands/domain/apply-check.ts:105-133`이 그 파드를 못 미친 파드로 세어 30초 뒤 `UNCONFIRMED`·경보를 연다. 파드 목록이 비면 `UNKNOWN`(`no-targets`)이다.
- 차트는 서비스 API 파드에 `app.kubernetes.io/name: <서비스>`, `app.kubernetes.io/component: service`를 붙이고(`_helpers.tpl:18-22,41-44`), Outbox 릴레이 Deployment에도 같은 `app.kubernetes.io/name: <서비스>`와 `component: outbox-relay`를 붙인다(`outbox-relay.yaml:52-76`). 그래서 `up{app="<서비스>"}`에 릴레이 파드가 함께 들어온다.
- 로컬 긁기 규칙 `deploy/local/observability.yaml:81-89`는 파드 이름표 `app.kubernetes.io/name`을 `app`, `app.kubernetes.io/component`를 `component`로 옮긴다. 그래서 local·kind의 `up`에는 `component="outbox-relay"`가 있다.
- 기존 시험: `services/ops-svc/test/f025-prometheus-probe.test.ts:52-73`이 파드 목록 질의 글을 정확히 단언하고, 236행이 `up{app="trust-svc"} == 1`을 찾는다. `services/ops-svc/test-int/f025-apply-check.int.test.ts:163-192`의 가짜 Prometheus는 `up` 질의를 `app` 하나만 받고 모든 파드를 `component: "api"`로 돌려준다. `services/ops-svc/test-int/f025-prometheus-real.int.test.ts`는 실제 Prometheus와 로컬 긁기 규칙으로 파드 셋을 긁고, 모두 `component: "api"`다.

### 2.3 원인

- Outbox 릴레이는 서비스와 같은 `app` 이름표로 긁히지만, 설정을 받는 서비스 파드가 아니다. 릴레이 코드가 있는 purchase·payment·ticket·identity·ops의 릴레이는 `control.settings`를 읽지 않고, 판 지표도 내지 않는다(배포 값에서 릴레이를 켠 곳은 지금 identity-svc·local purchase·payment다). core-svc 릴레이만 G-3에서 명령 9 멈춤을 위해 설정을 읽고 지표를 낸다.
- 지금 질의는 `up{app}`로 릴레이까지 세므로, 릴레이가 있는 서비스는 그 파드가 늘 '판 없음'이 된다. 서비스 API 파드가 모두 판을 내도 30초 뒤 `UNCONFIRMED`·SEV3가 열려 거짓 경보가 된다. 적용 확인이 '적용 안 됨'을 보이는 것이 아니라, 적용할 필요가 없는 파드를 대상으로 센 것이다.
- 완화책 둘 중 릴레이에 지표를 내게 하는 쪽은 더 크고 위험하다. 설정을 읽지 않는 릴레이에 Kafka 소비자를 붙여 지표를 내게 하면, 그 릴레이가 설정을 적용한 것처럼 보이는 거짓 정상이 된다. 질의에서 릴레이를 빼는 쪽이 작고 의미가 맞다.

## 3. 고치는 모양

### 3.1 질의 한 줄

`services/ops-svc/src/modules/commands/adapters/prometheus-settings-probe.ts`의 파드 목록 질의만 바꾼다.

```ts
this.#query(`up{app="${q.service}",component!="outbox-relay"} == 1`),
this.#query(`control_settings_applied_version{service="${q.service}",key="${q.messageKey}"}`),
```

- 판 질의·라벨 검사·동시 실행·2초 한도·`pod` 잇기는 그대로다.
- 같은 파일 84-86행 주석에 릴레이를 빼는 까닭을 한 줄 더한다: "릴레이는 같은 `app` 이름표로 긁히지만 설정을 받는 서비스 파드가 아니고 판 지표를 내지 않는다."
- 새 공개 이름·포트·환경 값은 없다.

### 3.2 왜 릴레이 지표를 내게 하지 않는가

- 적용 확인의 대상은 "받는 서비스의 준비된 파드"다. 릴레이는 Outbox를 보내는 배경 작업자이고, 대부분 서비스에서 설정을 읽지 않는다. 읽지도 않는 릴레이에 판 지표를 내게 하면 그 파드가 '적용 확인됨'으로 세어져 오히려 거짓 정상이 된다.
- core-svc 릴레이는 G-3에서 `control.settings`를 읽고 `control_settings_applied_version{service="core-svc"}`를 낸다. 이 지표는 릴레이 자체의 관측에 남기되, 명령 카드의 적용 확인 대상에는 넣지 않는다. 이 묶음은 그 지표를 지우거나 바꾸지 않는다.
- 릴레이 Deployment·긁기 규칙·차트를 건드리지 않으므로 바뀌는 면적이 한 질의와 시험뿐이다.

### 3.3 손댈 파일

| 파일 | 담당 | 바꿀 것 |
| --- | --- | --- |
| `services/ops-svc/src/modules/commands/adapters/prometheus-settings-probe.ts` | impl | 파드 목록 질의에 `component!="outbox-relay"`를 더하고 주석을 고친다 |
| `docs/adr/0365-apply-control-dispatch-version-ledger-receiver-fields-settings-apply-check.md` | impl(정본 문장) | 결정 10의 `CONFIRMED` 문장과 결정 15의 질의 글을 새 질의로 고치고, 릴레이를 빼는 까닭을 한 문장 더한다(F-02-5-close가 `up{service}`를 `up{app}`으로 고친 선례와 같다) |
| `services/ops-svc/test/f0716-apply-check-relay.test.ts` | test | 새 시험 `F0716A ①~③`(§4.1) |
| `services/ops-svc/test/f025-prometheus-probe.test.ts` | test | F025-PROM ①의 질의 글 단언(70-73행)·236행·머리 주석(6-8행)을 새 질의로 고친다. 시험 이름·ID·다른 단언은 그대로다 |
| `services/ops-svc/test-int/f025-apply-check.int.test.ts` | test | 가짜 Prometheus가 `component!="outbox-relay"`를 읽고 릴레이 파드를 빼게 한다. purchase-svc 시나리오에 릴레이 파드를 더해 `targetCount`가 늘지 않는지 본다. 435행의 질의 글 단언을 고친다 |
| `services/ops-svc/test-int/f025-prometheus-real.int.test.ts` | test(회귀) | 고치지 않는다. 모든 대상이 `component: "api"`라 새 질의에서도 파드 A·B가 그대로 보이는지 게이트에서 돌린다 |
| `deploy/local/observability.yaml` | 없음 | 이미 `component`를 옮긴다(81-89행). 고치지 않는다 |
| `deploy/platform/observability/prometheus/scrape-slo-fast.yaml` | 없음(T4 메모) | 운영 PodMonitor는 `app`만 옮기고 `component`를 옮기지 않는다. 운영 일반 긁기를 붙이는 T4/INF-020에서 `component` 이름표를 함께 옮겨야 이 질의가 운영에서도 듣는다. 이 묶음은 T4를 시작하지 않는다 |

### 3.4 정본 문장(ADR-0365)

- 결정 10 `CONFIRMED` 줄의 `up{app="<서비스>"} == 1`을 `up{app="<서비스>", component!="outbox-relay"} == 1`로 고친다.
- 결정 15 첫 질의 글을 같은 새 질의로 고치고, 이어서 다음 뜻의 문장을 더한다: "Outbox 릴레이 파드는 서비스와 같은 `app` 이름표로 긁히지만 설정을 받는 서비스 파드가 아니고 판 지표를 내지 않아 '판 없음'으로 잘못 세므로 뺀다. core-svc 릴레이의 판 지표는 남기되 명령 카드의 대상에는 넣지 않는다(F-07-16-apply-check, 2026-12-11)."
- `docs/observability.md` §5와 `docs/features/control-tower.md` §5는 질의 글을 옮겨 적지 않으므로 고치지 않는다. 정본 값을 다른 곳에 옮겨 적지 않는다.

## 4. 시험 목록

새 시험 파일은 `services/ops-svc/test/f0716-apply-check-relay.test.ts` 하나다. 진짜 `PrometheusSettingsProbe`와 진짜 `nextApplyCheck`를 쓰고, 바깥 경계인 `fetch`만 짝 가짜로 바꾼다. `fetch` 가짜는 PromQL 부분집합(`app` 같음, `component` 다름)을 읽어 픽스처를 고른다. 고정 대기·내부 업무 로직 모킹은 없다.

시작 값(시험 파일 안에 적는다, 코드 상수를 가져오지 않는다): `KEY = 'PLATFORM:LOG_LEVEL:purchase-svc'`, `V = 1_764_812_345_678`, API 파드 `purchase-svc-api-0`(`component: "api"`), 릴레이 파드 `purchase-svc-outbox-relay-0`(`component: "outbox-relay"`), `now = 1_764_812_400_000`.

| 번호 | 내용(단언) | 기대하는 기준 트리 실패 |
| --- | --- | --- |
| F0716A ① | 8개 서비스(core·identity·ops·payment·purchase·queue·ticket·trust)마다 파드 목록 질의가 정확히 `up{app="<서비스>",component!="outbox-relay"} == 1`이고, 판 질의는 `control_settings_applied_version{service="<서비스>",key="<키>"}` 그대로다 | 실제 질의는 `up{app="<서비스>"} == 1`이라 첫 단언에서 실패한다 |
| F0716A ② | API 파드가 판 `V`를 내고 릴레이 파드는 판을 내지 않는 픽스처에서, `probe()` 결과가 `{ok:true,pods:[{pod:"purchase-svc-api-0",version:V}]}`다. 릴레이 파드는 파드 목록에 없다(판 없음으로 세지 않는다). 가짜는 `component!="outbox-relay"`를 읽어 릴레이를 뺀다 | 필터가 없어 `up` 결과에 릴레이가 남고 `pods`가 `[{API,V},{RELAY}]` 두 개가 되어 실패한다 |
| F0716A ③ | 거짓 정상 없음. ⓐ `up`에 릴레이만 있으면 `probe()`가 `{ok:true,pods:[]}`이고, 31초 지난 행에 `nextApplyCheck`를 적용하면 `status:'UNKNOWN'`, `reason:'no-targets'`, 경보 없음이다. ⓑ `up`에 API 파드가 있고 판 질의가 비면 `probe()`가 `{ok:true,pods:[{pod:API}]}`이고, 같은 행에 적용하면 `status:'UNCONFIRMED'`, `targetCount:1`, `ackedCount:0`, `alert:'OPEN'`이다 | ⓐ 필터가 없어 릴레이가 파드로 남아 `UNKNOWN`이 아니라 `UNCONFIRMED`·경보 OPEN이 된다. ⓑ `targetCount`가 2(API+릴레이)가 되어 1 단언에서 실패한다 |

- **경계**: F0716A ③의 ⓐ·ⓑ는 같은 시험 안에서 차례로 본다. ⓐ가 기준 트리에서 먼저 빨강이 되어 ③ 전체가 실패한다.
- **가짜 경계**: `fetch` 가짜 하나뿐이다. `PrometheusSettingsProbe`·`nextApplyCheck`·`ProbeResult`·상태 상수는 진짜다. `apply-check.ts`의 시간 상수는 시험 파일에 `31_000` 같은 단언값으로 적고 코드 상수를 가져오지 않는다.
- **고정 대기 금지**: 모두 즉시 응답하는 가짜 `fetch`와 고정 `now`만 쓴다. `setTimeout`·`Date.now()`에 기대는 단언이 없다.

### 4.1 새 시험 이름(그대로 쓴다)

```
F0716A ① 파드 목록 질의는 서비스마다 up{app="<서비스>",component!="outbox-relay"} == 1이고 판 질의는 그대로다
F0716A ② 판 지표를 내지 않는 Outbox 릴레이 파드는 파드 목록에서 빠져 '판 없음'으로 세지 않는다
F0716A ③ 릴레이만 보이면 no-targets(UNKNOWN)이고 실제 API 파드가 판을 내지 않으면 UNCONFIRMED 경보를 연다(거짓 정상 없음)
```

### 4.2 기존 시험 고침

- `f025-prometheus-probe.test.ts` F025-PROM ①: 70-73행의 기대 질의 배열에서 파드 목록 질의를 새 질의로 바꾼다. 236행의 `toContain('up{app="trust-svc"} == 1')`도 새 질의로 바꾼다. 머리 주석 6-8행의 질의 설명에 릴레이 제외를 더한다. 시험 이름·ID·다른 단언은 그대로다.
- `f025-apply-check.int.test.ts`: `ReceiverPod`에 `component`(기본 `"api"`)를 더하고, purchase-svc 시나리오에 `purchase-svc-outbox-relay-0`(`component: "outbox-relay"`)를 더한다. 가짜 Prometheus는 `app` 같음과 `component` 다름을 읽어 `up` 결과를 거른다. 새 코드에서는 `targetCount`가 2 그대로이고 `unackedTargets`에 릴레이가 없으며, 필터가 없는 기준 트리에서는 `targetCount`가 3이 되어 실패한다. 435행의 기대 질의도 새 질의로 바꾼다.
- `f025-prometheus-real.int.test.ts`는 고치지 않는다. 모든 대상이 `component: "api"`라 새 질의에서도 파드 A·B가 그대로 보인다. Docker가 있으면 게이트에서 돌려 질의 글이 실제 Prometheus에서 유효한지 확인한다.

### 4.3 회귀

- ops-svc 단위 시험 전체, `f025-check-settings-apply.test.ts`·`f025-get-command-delivery.test.ts`·`f025-setting-commands.test.ts`, `f025-prometheus-probe.test.ts`가 그대로 통과해야 한다.
- Docker가 있으면 `f025-apply-check.int.test.ts`·`f025-prometheus-real.int.test.ts`도 통과해야 한다. Docker가 없으면 `## 시험 결과`에 '미실행(Docker 없음)'으로 적고 CI가 지킨다.
- 다른 서비스의 시험은 이 묶음이 ops-svc 밖 코드를 바꾸지 않아 돌리지 않는다(CI 전체 실행이 지킨다).

## 5. 차례

1. **시험 담당**: 새 시험 파일을 쓰고 `f025-prometheus-probe.test.ts`·`f025-apply-check.int.test.ts`를 새 질의에 맞춘다. 기준 트리에서 새 시험 파일을 돌려 `## 실패 확인`에 돌린 명령·시험 수·실패 수·실패 까닭 한 줄을 적는다. F025-PROM ①도 기준 트리에서 빨강인 까닭을 한 줄 적는다.
2. **시험 리뷰 담당**(새 세션): 계획·시험·정본·장부만 보고 판정 기준과 단언을 대조한다. 지적은 `RV-NN`으로 `## 리뷰` 아래 `### 시험 리뷰`에 적고, 시험 담당이 고친 뒤 고친 곳만 다시 본다.
3. **구현 담당**: §3.1·§3.4를 구현한다. 시험 파일은 고치지 않는다. 시험이 정본과 어긋나 보이면 `## 시험 이의`에 적고 멈춘다. 구현 뒤 `## 시험 결과`에 패키지별 시험 수를 적는다.
4. **기록 담당**: §기록과 다음의 기록 커밋 하나를 만든다(감독이 정한 범위).

## 6. 게이트(구현 뒤, 작업 폴더 뿌리에서)

```bash
corepack pnpm exec turbo run build --filter=@peaket/ops-svc^...
corepack pnpm --filter @peaket/ops-svc exec vitest run test/f0716-apply-check-relay.test.ts test/f025-prometheus-probe.test.ts test/f025-check-settings-apply.test.ts test/f025-get-command-delivery.test.ts test/f025-setting-commands.test.ts
corepack pnpm --filter @peaket/ops-svc typecheck
corepack pnpm --filter @peaket/ops-svc test
corepack pnpm lint
python -I -X utf8 tools/doc-check/check_all.py
node tools/ci/records.mjs --check
node tools/ci/roles-check.mjs --base origin/develop --head HEAD
```

- Docker가 있는 PC에서는 다음 둘을 더한다(없으면 `## 시험 결과`에 미실행으로 적고 CI가 지킨다).
  ```bash
  corepack pnpm --filter @peaket/ops-svc test:integration test-int/f025-apply-check.int.test.ts
  corepack pnpm --filter @peaket/ops-svc test:integration test-int/f025-prometheus-real.int.test.ts
  ```
- `doc-check`는 오류 0을 요구한다(경고는 기준 트리와 같은 수). `roles-check`는 plan → test → review → impl 차례와 꼬리말, 계획 파일의 `실패 확인`·`리뷰`·`담당 표` 절을 본다. `records.mjs --check`는 R 번호·커밋 대조를 본다.
- 알림 규칙·긁기 규칙을 바꾸지 않아 `alert-check`·`prom-rules`는 이 묶음에서 돌리지 않는다(CI의 slo-rules가 지킨다). `ledger.mjs --batch F-07-16`은 범위 `-`라 항목 0이다(기준 트리에서 확인).

## 실패 확인

시험 담당이 채웠다(2026-12-11, 작업 폴더 `lane-f0716-apply`, 기준 트리 `8d5b25ed5`(이 계획 커밋), 구현 전).

- **새 시험**: `corepack pnpm --filter @peaket/ops-svc exec vitest run test/f0716-apply-check-relay.test.ts`
  - 결과: `Test Files 1 failed (1)`, `Tests 3 failed (3)`(9.29s). 세 시험 모두 §4 표의 기대대로 빨강이다.
  - ①: 실제 파드 목록 질의가 `up{app="<서비스>"} == 1`이라 기대 질의 `up{app="<서비스>",component!="outbox-relay"} == 1`과 다르다(여덟 서비스 모두).
  - ②: 필터가 없어 up 결과에 릴레이가 남아 `pods`가 `[{pod:"purchase-svc-api-0",version:V},{pod:"purchase-svc-outbox-relay-0"}]` 두 개가 된다.
  - ③: ⓐ 릴레이만 있는데 `probe()`가 릴레이를 파드로 남겨 31초 뒤 `UNKNOWN`이 아니라 `UNCONFIRMED`가 되고 경보를 연다. ⓑ까지 가지 못했다(ⓐ에서 먼저 실패).
- **기존 시험**: `corepack pnpm --filter @peaket/ops-svc exec vitest run test/f025-prometheus-probe.test.ts`
  - 결과: `Tests 2 failed | 34 passed (36)`. 둘 다 같은 질의 글 단언이다(§4.2에서 고친 줄).
  - F025-PROM ①: 기대 배열의 `up{app="purchase-svc",component!="outbox-relay"} == 1`과 실제 `up{app="purchase-svc"} == 1`이 다르다.
  - '200자 키와 trust-svc …' 시험: 238행 `toContain('up{app="trust-svc",component!="outbox-relay"} == 1')`이 실제 `up{app="trust-svc"} == 1`과 맞지 않는다.
- **회귀 기준**: `test/f025-apply-check.test.ts`·`test/f025-check-settings-apply.test.ts`·`test/f025-get-command-delivery.test.ts`·`test/f025-setting-commands.test.ts`는 구현 전에도 `Test Files 4 passed (4)`, `Tests 51 passed (51)`이다.
- **Docker 통합**: `test-int/f025-apply-check.int.test.ts`는 이 PC의 Docker 잠금이 F-08 측정에 잡혀 있어 **미실행(Docker 잠금)**. 구현 전 트리에서 purchase-svc 시나리오에 릴레이를 더하면 새 가짜가 `component!="outbox-relay"`가 없을 때 릴레이를 거르지 않아 `target_count`가 3이 되어 `2` 단언에서 실패할 것으로 본다(§4.2의 빨강 까닭). 실측은 구현 뒤 Docker가 풀리면 한다.
- **실행 환경 메모**: 이 서비스 시험은 Vitest(TypeScript·별칭)라서 `node --test services/ops-svc/test/f0716-apply-check-relay.test.ts`는 파일을 읽지 못한다(`ERR_MODULE_NOT_FOUND ... src/modules/commands/index.js`). §5·§6의 Vitest 명령으로 돌렸다.

## 리뷰

### 계획 자체 점검

| 항목 | 판정 | 근거 |
| --- | --- | --- |
| 정본 값을 한 곳에만 두는가 | 통과 | 질의 글·까닭은 ADR-0365 결정 10·15 한 곳에만 적고, 계획·시험은 그 문장을 인용한다. 30초·10분 30초 같은 경계 값은 계획에 옮겨 적지 않고 `apply-check.ts`를 가리킨다 |
| 가장 작은 고침인가 | 통과 | 바뀌는 제품 코드는 한 질의와 주석뿐이다. 릴레이 지표·차트·긁기 규칙·플랫폼을 바꾸지 않는다 |
| 거짓 정상을 만들지 않는가 | 통과 | 릴레이를 뺀 뒤 파드 목록이 비면 `UNKNOWN`(`no-targets`)이고, 실제 API 파드가 판을 내지 않으면 `UNCONFIRMED`·경보다(§4 F0716A ③) |
| 기존 동작을 깨지 않는가 | 통과 | 판 질의·라벨 검사·2초 한도·`pod` 잇기·상태 기계를 바꾸지 않는다. F025-PROM·F025-APPLY·실제 Prometheus 회귀를 게이트에 둔다 |
| 범위가 넘지 않는가 | 통과 | T4·측정·소유자 결정·BUILD_ORDER/PROGRESS/장부를 시작하지 않는다. 운영 긁기 작업의 `component` 의존은 T4 메모로만 남긴다 |
| 시험 먼저·가짜 경계인가 | 통과 | 새 시험을 먼저 쓰고 기준 트리에서 실패를 확인한다. 가짜는 `fetch` 하나이고 `PrometheusSettingsProbe`·`nextApplyCheck`는 진짜다. 고정 대기가 없다 |

### 시험 리뷰

판정: **통과 — 시험 고정(구현 시작 가능)**. 2026-12-11 시험 리뷰 담당이 계획 §4·ADR-0365 결정 10·15·바뀐 시험 셋을 대조하고 작업 폴더에서 Vitest로 다시 돌렸다. 시험을 고칠 지적은 없다. 구현 담당은 시험 파일을 고치지 않고 §3.1·§3.4를 구현하면 된다.

| 번호 | 본 것 | 판정 | 근거 |
| --- | --- | --- | --- |
| RV-01 | 새 시험 F0716A ①이 여덟 서비스의 파드 목록 질의를 `up{app="<서비스>",component!="outbox-relay"} == 1`로, 판 질의를 `control_settings_applied_version{service="<서비스>",key="<키>"}`로 정확히 단언하는가 | 통과 | 받은 질의 16개를 정렬해 통째로 비교하므로 옛 질의(`up{app="<서비스>"} == 1`)가 하나라도 섞이면 실패한다. `probe()` 여덟 번의 결과도 모두 `{ok:true,pods:[]}`다 |
| RV-02 | F0716A ②가 릴레이 파드를 빼고 '판 없음'으로 세지 않는가 | 통과 | `up`에 API·릴레이를 두고 판은 API만 낸 픽스처에서 결과가 `[{pod:API,version:V}]` 하나이고, `not.toContain(RELAY)`·질의 2회를 함께 단언한다 |
| RV-03 | F0716A ③이 거짓 정상을 양쪽에서 막는가 | 통과 | ⓐ 릴레이만 있으면 `probe()`가 빈 파드 목록이고 31초 지난 행에서 `UNKNOWN`·`no-targets`·`targetCount 0`·경보 없음이다. ⓑ API 파드가 판을 내지 않으면 `UNCONFIRMED`·`targetCount 1`·`ackedCount 0`·`alert OPEN`·`alertOpen true`다 |
| RV-04 | 기존 F025-PROM·F025-APPLY 단언이 약해지지 않았는가 | 통과 | F025-PROM ①은 받은 질의 배열을 정렬해 통째로 비교하므로 옛 질의가 있으면 실패한다(정확 비교라 `not.toContain`보다 강하다). trust-svc 단언도 새 질의를 찾는다. F025-APPLY는 새 질의를 `arrayContaining`으로 찾고 옛 질의를 `not.toContain`으로 막는다. `ReceiverPod.component` 기본값 `"api"`와 릴레이 파드 추가로 `targetCount 2`가 유지된다 |
| RV-05 | 금지된 시험 습관이 없는가 | 통과 | 새 시험·고친 단위 시험에 `skip`·`only`·재시도·고정 대기가 없다. 새 시험은 즉시 답하는 가짜 `fetch`와 주입한 `now`만 쓰고, 가짜 경계는 `fetch` 하나다(진짜 `PrometheusSettingsProbe`·`nextApplyCheck`). `f025-prometheus-probe.test.ts`의 가짜 타이머는 2초 한도 시험의 기존 장치이고, `f025-apply-check.int.test.ts`의 50ms 대기는 이번에 건드리지 않은 기존 줄이다 |
| RV-06 | 기준 트리 실패가 계획 §4·`## 실패 확인`과 같은가 | 통과 | 아래 '다시 돌린 결과'가 시험 수와 실패 까닭 모두 맞는다 |

**다시 돌린 결과**(2026-12-11, 작업 폴더 `lane-f0716-apply`, 기준 트리 `63c0d1c69`, 구현 전):

- 새 시험: `corepack pnpm --filter @peaket/ops-svc exec vitest run test/f0716-apply-check-relay.test.ts` → `Test Files 1 failed (1)`, `Tests 3 failed (3)`. ①은 옛 질의(여덟 서비스 모두), ②는 `pods`에 릴레이가 남아 두 줄, ③은 ⓐ가 `UNKNOWN`이 아니라 `UNCONFIRMED`라 실패한다.
- 기존 단위: `corepack pnpm --filter @peaket/ops-svc exec vitest run test/f025-prometheus-probe.test.ts` → `Tests 2 failed | 34 passed (36)`. 둘 다 같은 질의 글 단언이다(F025-PROM ①·trust-svc).
- 회귀 넷: `corepack pnpm --filter @peaket/ops-svc exec vitest run test/f025-apply-check.test.ts test/f025-check-settings-apply.test.ts test/f025-get-command-delivery.test.ts test/f025-setting-commands.test.ts` → `Test Files 4 passed (4)`, `Tests 51 passed (51)`.
- Docker 통합: `test-int/f025-apply-check.int.test.ts`·`test-int/f025-prometheus-real.int.test.ts`는 이 PC의 Docker 잠금(F-08 측정) 때문에 **미실행(잠금)**. 구현 뒤 Docker가 풀리면 purchase-svc 시나리오의 `targetCount 2`·`unackedTargets`에 릴레이 없음·옛 질의 `not.toContain`을 실측하고, 실제 Prometheus 회귀도 함께 돌린다. 그 전까지는 CI가 지킨다.
- `node --test`는 `.ts`를 읽지 못하므로(계획 `## 실패 확인` 실행 환경 메모) 위 Vitest 명령으로만 돌렸다.

**경미한 관찰(지적 아님)**: `f025-apply-check.int.test.ts` 127행 클래스 설명은 `up{app="<s>"} == 1`로 줄여 적은 옛 글이 남아 있다. 동작·단언이 아니고 173-178행이 새 질의와 필터를 설명하므로 이번에 고치지 않는다. 다음에 이 파일을 만질 때 함께 고친다.

## 시험 결과

구현 담당이 2026-12-11 작업 폴더 `lane-f0716-apply`(기준 트리 `9c9e3f4d8`, 시험 리뷰 커밋)에서 채웠다. 시험 파일은 고치지 않았다(§5 3). 바꾼 파일은 `services/ops-svc/src/modules/commands/adapters/prometheus-settings-probe.ts`(파드 목록 질의 `up{app="<서비스>",component!="outbox-relay"} == 1`·주석), `docs/adr/0365-apply-control-dispatch-version-ledger-receiver-fields-settings-apply-check.md`(결정 10·15 정본 문장), 이 계획(담당 표·이 절)이다.

- **새 시험·F025-PROM**: `corepack pnpm --filter @peaket/ops-svc exec vitest run test/f0716-apply-check-relay.test.ts test/f025-prometheus-probe.test.ts` → `Test Files 2 passed (2)`, `Tests 39 passed (39)`(F0716A 3/3, F025-PROM 36/36).
- **회귀 넷**: `corepack pnpm --filter @peaket/ops-svc exec vitest run test/f025-apply-check.test.ts test/f025-check-settings-apply.test.ts test/f025-get-command-delivery.test.ts test/f025-setting-commands.test.ts` → `Test Files 4 passed (4)`, `Tests 51 passed (51)`.
- **빌드·타입**: `corepack pnpm exec turbo run build --filter=@peaket/ops-svc^...` → `Tasks: 7 successful, 7 total`, `corepack pnpm --filter @peaket/ops-svc typecheck` → 출력 없음(exit 0).
- **lint**: `corepack pnpm lint` → 출력 없음(exit 0).
- **doc-check**: `python -I -X utf8 tools/doc-check/check_all.py` → `결과: 오류 0, 경고 23 → 통과`(경고는 기준 트리와 같은 문서 링크·API 대비 설명·mermaid 건너뜀이다).
- **records**: `node tools/ci/records.mjs --check` → `기록 표가 맞다`(기존 R 번호 경고만).
- **roles-check**: `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` → `통과`(구현 커밋 뒤, B등급: plan·test·review·impl, 구현 리뷰 없음).
- **ops 전체**: `corepack pnpm --filter @peaket/ops-svc test` → `Test Files 265 passed | 1 failed (266)`, `Tests 2156 passed | 7 skipped (2163)`. 실패 한 건은 이 묶음과 무관한 `test/event-report-domain.test.ts`의 `beforeAll` 10초 훅 시간 초과이고, 같은 파일만 다시 돌리면 `Tests 7 passed (7)`다(전체 실행의 자원 경합으로 본다).
- **Docker 통합**: `test-int/f025-apply-check.int.test.ts`·`test-int/f025-prometheus-real.int.test.ts`는 **미실행(잠금 — F-08 측정)**. 이 PC의 Docker 잠금이 F-08 측정에 잡혀 있어 돌리지 않았다. 새 질의의 purchase-svc 시나리오 `targetCount 2`·`unackedTargets`에 릴레이 없음과 실제 Prometheus 회귀는 Docker가 풀린 뒤 실측하고, 그 전까지 CI가 지킨다.
- **실행 환경 메모**: 이 서비스 시험은 Vitest(TypeScript·별칭)이므로 §6의 Vitest 명령으로 돌렸다(`node --test`는 `.ts`를 읽지 못한다, `## 실패 확인`).

## 시험 이의

구현 담당에게 넘기는 인터페이스 메모다. 시험이 정본과 어긋나 보이면 여기에 적고 멈춘다.

- 없음(정본·§4의 단언을 그대로 옮겼다). 구현이 바꾸는 인터페이스는 파드 목록 질의 글 하나다.
- **질의 글**: 새 시험 ①과 `f025-prometheus-probe.test.ts`가 `up{app="<서비스>",component!="outbox-relay"} == 1`을 **쉼표 뒤 공백 없이** 단언한다. §3.1의 코드 글과 같고, ADR-0365 결정 10·15의 정본 문장도 같은 글로 고쳐야 한다.
- **판 질의**: `control_settings_applied_version{service="<서비스>",key="<키>"}`는 글자 하나 바뀌지 않아야 한다. 새 시험 ①이 여덟 서비스의 글을 그대로 단언한다.
- **기존 시험 빨강 수**: §4.2에서 238행을 고쳤기 때문에 `f025-prometheus-probe.test.ts`는 구현 전 빨강이 2개다(F025-PROM ① + '200자 키와 trust-svc'). 238행도 같은 질의 변경이라 약해진 단언은 없다.
- **통합 가짜**: `f025-apply-check.int.test.ts`의 가짜 Prometheus는 `up` 질의에서 `app` 같음과 `component!="outbox-relay"` 다름만 읽고, 그 밖의 라벨·꼴은 400 `bad_data`로 답한다. `ReceiverPod`의 `component` 기본값은 `"api"`이고, purchase-svc 시나리오에 릴레이 파드 하나를 더했다.
- **trust-svc 키**: 새 시험 ①은 trust-svc만 실제 받는 `PLATFORM:BOT_LEVEL:`을 쓴다(결정 19). 나머지 일곱은 `PLATFORM:LOG_LEVEL:<서비스>`다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_d9d6433afffeWgh05Y3JjrIELV | deepseek-v4.1-flash | 2026-12-11T10:00+09:00 | 2026-12-11T10:20+09:00 |
| test | ses_d9d54c658ffe8iVAUauCQQM9Yz | deepseek-v4.1-flash | 2026-12-11T10:15+09:00 | 2026-12-11T10:35+09:00 |
| review | ses_d9d4deed9ffebVea795AwALjz0 | deepseek-v4.1-flash | 2026-12-11T10:22+09:00 | 2026-12-11T10:30+09:00 |
| impl | ses_d9d496b42ffey55NAVPm905Jpn | deepseek-v4.1-flash | 2026-12-11T10:20+09:00 | 2026-12-11T10:40+09:00 |

- 시험·시험 리뷰·구현 담당이 자기 역할 커밋에서 자기 줄을 더한다. 기록 담당은 roles-check가 받는 역할이 아니라 표에 넣지 않고 아래에 적는다.

## 감독에게

1. **고침 선택**: 릴레이에 지표를 내게 하는 대신 질의에서 `component!="outbox-relay"`로 뺀다. 릴레이는 설정을 받는 서비스 파드가 아니고, 설정을 읽지 않는 릴레이에 판 지표를 내게 하면 거짓 정상이 되기 때문이다. 이 선택으로 core-svc 릴레이의 판 지표는 명령 카드의 대상에서 빠진다(지표 자체는 남는다). core-svc 릴레이의 명령 9 적용까지 카드에서 확인해야 한다면, 서비스별 허용 목록을 두는 별도 결정이 필요하다. 이번 묶음은 그 결정을 시작하지 않는다.
2. **F-07-16 상태**: 이 묶음이 로컬 코드 몫을 닫으면 F-07-16은 T4(실제 전산망 연동)만 남아 `완료`가 될 수 있다. 기록 담당이 BUILD_ORDER F-07-16 행을 `일부 완료` → `완료`로 바꾸고, g3b(R-983)와 이 묶음(R-1014 예상)을 비고에 적으며, T4 문장은 그대로 남긴다. LCH-170 줄은 F-07-9의 T2·소유자 Q-1이 남아 있어 체크하지 않는다(ADR-0418 결정 1).
3. **T4 메모**: 운영 PodMonitor `deploy/platform/observability/prometheus/scrape-slo-fast.yaml`는 지금 `app`만 옮기고 `component`를 옮기지 않는다. 운영 일반 긁기를 붙이는 T4/INF-020에서 `component` 이름표를 함께 옮겨야 이 질의가 운영에서도 릴레이를 뺀다. 그 전에는 운영 적용 확인이 T4 밖이라 이 묶음의 수용 기준은 local·kind·CI다.
4. **정본 문장**: ADR-0365 결정 10·15를 구현 커밋에서 함께 고친다(F-02-5-close 선례). 정본을 코드와 다른 커밋으로 나누는 편이 좋으면 말해 달라.
5. **시험 차례**: 새 시험 3개를 먼저 쓰고 기준 트리에서 3/3 실패를 확인한 뒤, 시험 리뷰가 고정하면 구현한다. Docker 통합 시험 둘은 이 PC에 Docker가 있으면 돌리고, 없으면 CI가 지킨다.

## 기록과 다음

- 이 커밋: `docs(plan): F-07-16-apply-check — relay 적용 확인 지표를 바로잡는다 (F-07-16, LCH-170, R-T16)`. 꼬리말 `Role: plan`·`Agent-Session: ses_d9d6433afffeWgh05Y3JjrIELV`·`Agent-Model: deepseek-v4.1-flash`·`Batch: F-07-16-apply-check`. B등급이라 `Batch-Grade`·`Batch-Order`를 달지 않는다.
- 다음: 시험 담당이 §4의 `F0716A ①~③`을 쓰고 `## 실패 확인`을 채운다. 시험 리뷰가 고정하면 구현 담당이 §3.1·§3.4를 구현하고 `## 시험 결과`를 더한다. 기록 담당은 `node tools/ci/records.mjs --next-r`(기준 트리에서 R-1014)로 R 번호를 정해, BUILD_ORDER F-07-16(완료·g3b·이 묶음·T4 문장), PROGRESS(40KB를 넘으면 progress-archive로 옮긴다), `docs/release/v1-scope.md`·`v1-scope.json` F-07-16 상태, `docs/00-summary.md`·`docs/review/consistency-review.md`의 R 줄을 기록 커밋 하나에 넣는다. `records.mjs --check`·`release-scope.mjs --check`·`roles-check`를 통과시키고, 남은 T4만 다음 열차/소유자 몫으로 넘긴다.
- 기록(감독이 정하면): 기록 담당 줄은 여기에 적는다.
- **2026-12-11 기록(R-1015, 기록 담당)**: F-07-16-apply-check를 닫았다. `docs/PROGRESS.md` R-1015 줄(질의 `component!="outbox-relay"`, F0716A 3/3·F025-PROM 36/36·회귀 51/51, Docker 통합 미실행(잠금 — F-08 측정), T4 메모), `docs/BUILD_ORDER.md` F-07-16 행 `완료`(g3b R-983·이 묶음 R-1015·T4 실제 전산망·운영 PodMonitor `component` 메모, LCH-170 줄은 F-07-9 T2·소유자 Q-1 때문에 체크하지 않음), `docs/release/v1-scope.md`·`.json` F-07-16 `완료`(frozen-local, 남은 일 T4), `docs/lanes/lane6-cleanup.md`의 Docker 통합·T4 메모, `docs/00-summary.md`·`docs/review/consistency-review.md` 자동 채움. 게이트: `records --check` 0(기존 R 번호 경고만), `python -I -X utf8 tools/doc-check/check_all.py` 오류 0, `release-scope.mjs --check` 0, `roles-check.mjs --base origin/develop --head HEAD` 통과, `git diff --check` 0. 커밋 `docs(records): R-1015 F-07-16-apply-check — 릴레이 적용 확인 질의를 기록한다 (F-07-16, LCH-170)`.
