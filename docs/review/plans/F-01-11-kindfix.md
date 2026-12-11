# 작업 계획: F-01-11-kindfix — kind Kyverno 지표 e2e가 admission controller를 고르게 한다

- **무엇**: F-01-11-close가 만든 kind 지표 확인 스크립트 `tools/local/e2e/kyverno-metrics.e2e.mjs`(시나리오 `F011C ⑬`)가 `metrics-port`를 가진 **첫** Service를 골라 다른 컨트롤러의 `/metrics`를 읽을 수 있는 시험 결함을 고친다. 제품 코드·배포 값·경보 규칙은 바꾸지 않는 **시험만 묶음**이다.
- **왜**: Kyverno 차트 3.10.0은 지표 Service를 넷(admission·background·cleanup·reports) 만든다. 2026-12-10 kind 확인에서 고정 e2e의 `found[0]`이 background controller를 먼저 골라 `kyverno_image_validating_policy_results_total`을 찾지 못했고, 그때는 다른 지표 Service 셋을 지워 admission controller만 남겨 통과시켰다. 이 우회를 없애야 같은 확인을 다음 사람이 반복할 수 있다(`docs/review/plans/F-01-11-close.md:159`, `docs/lanes/owner-decisions-2026-12-10.md` F-6(148행), `docs/BUILD_ORDER.md:58` '남은 것').
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/lane-f0111-kindfix`, 가지 `test/f0111-kindfix`, 기준 `origin/develop` `4dd619088`(작업 지시 시점). 확인 시 `origin/develop`은 `6c01af19b`(12-11 열차)로 전진해 있다. 이 계획 커밋은 이 파일 하나만 바꾸며, 다음 열차에서 `6c01af19b` 위로 rebase해도 새 파일 하나라 충돌이 없다.
- **묶음 ID와 종류**: `F-01-11-kindfix`. B급 **시험만 묶음**(`Batch-Kind: test-only`, `docs/architecture.md` §8.6 '시험만 기능'). 계획 → 시험 → 시험 리뷰 → 기록이고 **구현·검증 커밋은 없다**. `Batch-Grade`·`Batch-Order`는 달지 않는다.
- **정본·근거**: `docs/BUILD_ORDER.md:58`, `docs/lanes/owner-decisions-2026-12-10.md` F-6, `docs/review/plans/F-01-11-close.md` §3.4·§4(`F011C ⑬`)·`## 시험 결과`(159행), `deploy/platform/observability/prometheus/scrape-kyverno.yaml:16-22`, `tools/local/cluster.mjs:95-97`과 `kyverno` 명령(1404-1409행), `docs/architecture.md` §8.6, `docs/planning/03-policies-glossary.md` §5.
- **말 풀이**: 'e2e'는 실제 kind 클러스터를 띄워 끝에서 끝까지 확인하는 시험이다. 'Service'는 쿠버네티스에서 파드 묶음에 붙는 고정 주소이고, 'selector'는 그 Service가 어떤 파드를 가리킬지 정하는 라벨 조건이다. '라벨'은 자원에 붙는 이름표다. `metrics-port`는 지표를 내는 포트의 이름이다.

## 1. 지금 상태와 결함

| 무엇 | 지금 | 근거 |
| --- | --- | --- |
| e2e의 Service 선택 | `metrics`가 든 포트를 모두 모은 뒤 `found.find((f) => f.port === 'metrics-port') ?? found[0]`로 고른다. 같은 이름의 포트가 여럿이면 **API가 돌려준 순서의 첫 Service**가 이긴다 | `tools/local/e2e/kyverno-metrics.e2e.mjs:34-43` |
| 실제 kind에서 | 차트 3.10.0의 지표 Service 넷 가운데 background가 먼저 잡혀 admission controller 지표가 없다고 실패했다. 당시에는 나머지 셋을 지워 통과시켰다 | `docs/review/plans/F-01-11-close.md:159` |
| 제품 스크레이프 | 이미 올바르다. namespace `kyverno`에서 Service 라벨 `app.kubernetes.io/component: admission-controller`, endpoint 포트 `metrics-port`, path `/metrics`를 고른다 | `deploy/platform/observability/prometheus/scrape-kyverno.yaml:16-22` |
| 차트 고정 | Kyverno 차트 3.10.0(appVersion v1.20.0). admission controller 지표 Service는 `kyverno-svc-metrics`이고, 차트의 admission controller 라벨 묶음에 `app.kubernetes.io/component: admission-controller`가 들어간다 | `tools/local/cluster.mjs:95-97`·`:1404-1409`, 차트 3.10.0 `templates/admission-controller/_helpers.tpl`·`service.yaml`(계획 단계에서 tgz를 풀어 확인) |
| 행 상태 | F-01-11은 `일부 완료`다. 이 묶음은 kind e2e의 **시험 결함**만 닫고 기능 행은 움직이지 않는다 | `docs/BUILD_ORDER.md:58` |

- 이 결함은 **제품 결함이 아니다**. 제품의 스크레이프 설정은 라벨로 admission controller를 고르므로, 시험도 같은 규칙을 써야 한다. 제품 쪽 `scrape-kyverno.yaml`을 고치지 않는다.
- `docs/lanes/owner-decisions-2026-12-10.md` F-6은 제목을 `F-01-12 kind e2e`로 적었지만, 정본 칸이 가리키는 R-996 기록과 `docs/BUILD_ORDER.md` F-01-11 비고, 실제 파일(`F011C ⑬`, F-01-11-close)은 모두 F-01-11 몫이다. 이 계획은 **F-01-11의 시험 결함**으로 다룬다(기록 담당이 이 사실을 한 줄 남긴다).

## 2. 범위

**넣는다**

1. `tools/local/e2e/kyverno-metrics.e2e.mjs`의 Service 선택을 **제품 스크레이프와 같은 라벨+포트**(`app.kubernetes.io/component: admission-controller`, `metrics-port`)로 바꾼다.
2. admission controller 지표 Service가 없거나 둘 이상이면 **닫힌 실패**(exit 2)로 멈추고, 다른 컨트롤러의 `/metrics`를 대신 읽지 않는다.
3. 기존 지표·라벨 단언(`kyverno_image_validating_policy_results_total`의 `execution_cause="admission_request"`·`result=`)은 그대로 둔다.
4. 시험 ID `F0111K ①~③`을 e2e의 주석·출력과 이 계획에 남긴다.
5. 기준 실패(임시 fixture/가짜 kubectl)와 실제 kind 수용(③)의 증거를 계획 파일 `## 실패 확인`·`## 시험 결과`에 남긴다.

**넣지 않는다**

- 제품 코드·배포 값·경보 규칙·ServiceMonitor(`deploy/platform/observability/prometheus/scrape-kyverno.yaml`). 이 시험은 이미 있는 제품 설정을 확인할 뿐이다.
- F-01-6·F-01-11의 파이프라인 경보·지표(B-1 결정으로 Pushgateway, F-01-6 R-1010은 별도 가지에서 끝남)와 월간 보고 실제 실행(T4). 이 묶음 뒤의 별도 묶음이다.
- CI 워크플로(`.github/workflows/ci-kind.yml`), `tools/local/README.md`, `tools/local/cluster.mjs`, 새 단위 시험 파일, 새 fixture 파일. e2e 파일 하나만 고친다.
- K5(F-01-12) 브라우저 시험, kind 전체 배포, k6·부하 시험.
- 계약·생성물·잠금 파일·디자인 토큰.

## 3. 고치는 법

### 3.1 선택 규칙(제품 스크레이프와 같은 자리)

`kyverno` 네임스페이스의 Service 가운데 다음 둘을 모두 만족하는 것을 고른다.

1. `metadata.labels["app.kubernetes.io/component"] === "admission-controller"`
2. `spec.ports`에 `name === "metrics-port"`인 포트가 있다.

이 둘은 `deploy/platform/observability/prometheus/scrape-kyverno.yaml:16-22`의 selector·endpoint와 같다. 이름(`kyverno-svc-metrics`)을 직접 비교하지 않는 까닭은 차트가 릴리스 이름으로 Service 이름을 만들기 때문이고, 라벨은 제품 스크레이프도 함께 쓰는 계약이기 때문이다. 차트 판올림으로 라벨이 바뀌면 제품 스크레이프도 함께 고쳐야 하므로, 시험만 조용히 따라가지 않는다.

모양(설명용, 그대로 커밋하는 코드가 아니다):

```js
// 제품 스크레이프(scrape-kyverno.yaml)와 같은 selector·port로 admission controller 지표 Service를 고른다.
const metricsPortServices = services.filter((svc) =>
  (svc.spec?.ports ?? []).some((port) => port.name === 'metrics-port'),
);
const candidates = metricsPortServices.filter((svc) => {
  const component = svc.metadata?.labels?.['app.kubernetes.io/component'];
  return component === 'admission-controller';
});
if (candidates.length !== 1) {
  stop(2, `F0111K ② admission controller 지표 Service를 하나로 고르지 못했다: ` +
    `label app.kubernetes.io/component=admission-controller, port metrics-port, 후보 ${candidates.length}개, ` +
    `metrics-port Service ${metricsPortServices.length}개. 다른 컨트롤러로 대신 읽지 않는다`);
}
const [target] = candidates;
console.log(`F0111K ① 선택: ${target.service}:metrics-port (metrics-port Service ${metricsPortServices.length}개)`);
```

- 후보가 0개면 **다른 컨트롤러로 폴백하지 않는다**. 후보가 2개 이상이면 어느 것이 제품 대상인지 알 수 없으므로 역시 멈춘다(닫힌 실패).
- `kyverno-svc`(admission controller의 본 Service)는 같은 라벨을 가질 수 있지만 `metrics-port`가 없어 후보에서 빠진다. profiling Service도 포트 이름이 달라 빠진다.
- 포트 이름을 `includes('metrics')`로 넓게 잡지 않는다. 제품 endpoint가 `metrics-port`이므로 정확히 그 이름만 본다.

### 3.2 바뀌는 출력과 끝 코드

| 상황 | 끝 코드 | 출력(요지) |
| --- | --- | --- |
| 정상(후보 1개) | 0 | `F0111K ① 선택: <service>:metrics-port (...)` 뒤에 기존 성공 줄. 성공 줄은 `F0111K ③ 통과(F011C ⑬): <service>:metrics-port/metrics에 ...`로 두 ID를 함께 남긴다 |
| 지표/라벨 없음 | 1 | 기존과 같은 `F011C ⑬ ... 없다` 문구. 지표 이름을 바꾸지 말라는 안내 유지 |
| 무대 없음(kubectl·kind)·후보 0/2+ | 2 | `F0111K ② ...`와 필요한 라벨·포트, 본 Service 수, 후보 수. 다른 Service의 `/metrics`를 읽지 않았음을 알 수 있게 한다 |

- 기존 `stop()`의 끝 코드 뜻(0 있음, 1 지표/라벨 없음, 2 무대·kubectl 없음)을 유지하고, 2에 '대상 선택 실패'를 더한다.
- 지표 줄을 읽는 부분(`kyverno-metrics.e2e.mjs:51-58`)은 바꾸지 않는다. 단언을 약화하지 않는다.
- `F011C ⑬`은 원래 시나리오 ID로 남기고, `F0111K ①~③`은 이 시험 전용 단계 ID다. 둘 다 장부 시나리오 ID가 아니어서 `trace-check`·`ledger`의 대상은 아니다(기록에 그 뜻을 적는다).

## 4. 시험 계획(`F0111K ①~③`)

시험 파일은 **`tools/local/e2e/kyverno-metrics.e2e.mjs` 하나**다. 새 시험 파일·fixture 파일을 만들지 않는다. ①·②는 임시 fixture(커밋하지 않음)로 결정적으로 보고, ③은 실제 kind에서 본다.

| ID | 무엇을 단언하는가 | 어떻게 | 기준(고치기 전) | 수용(고친 뒤) |
| --- | --- | --- | --- | --- |
| `F0111K ①` | 지표 Service가 넷이고 그 가운데 admission controller가 **마지막**에 와도, 라벨+`metrics-port`로 `kyverno-svc-metrics`를 고른다. `kyverno-svc`(본 Service)와 다른 컨트롤러 셋은 고르지 않는다 | 임시 가짜 kubectl(`PEAKET_KUBECTL` 또는 `execFileSync` 가로채기)로 `kubectl -n kyverno get services -o json`에 fixture를 준다. fixture 순서는 background·cleanup·reports·admission, 본 Service `kyverno-svc`를 맨 앞에 둔다. 가짜 kubectl은 admission의 `/metrics`에만 대상 지표를 준다 | 옛 코드는 `found[0]`(background)를 골라 `F011C ⑬ ... 시계열이 kyverno-background-controller-metrics:metrics-port/metrics에 없다`로 exit 1 | `F0111K ① 선택: kyverno-svc-metrics:metrics-port`, 지표·라벨 단언 통과, exit 0 |
| `F0111K ②` | 닫힌 실패: admission controller 지표 Service가 없거나, 있더라도 `metrics-port`가 없거나, 후보가 둘 이상이면 exit 2. 다른 컨트롤러의 `/metrics`를 읽지 않는다 | fixture 셋: (a) admission Service 자체가 없음 (b) admission Service는 있으나 포트가 `https`뿐이고 background에 `metrics-port`가 있음 (c) admission 지표 Service가 둘. (b)에는 background `/metrics`에 대상 지표를 넣어, 옛 코드의 폴백이면 거짓 통과할 수 있게 한다 | 옛 코드는 (a)에서 background를 읽어 exit 1, (b)에서는 background의 지표를 읽어 **exit 0(거짓 통과)** 할 수 있다. (c)는 첫 하나를 골라 거짓 통과할 수 있다 | 셋 다 exit 2, `F0111K ② ...`에 필요한 라벨·포트와 후보/Service 수가 보이고, background `/metrics` 요청 0 |
| `F0111K ③` | 실제 kind의 Kyverno 3.10.0 차트가 만든 **네 지표 Service를 그대로 둔 채** admission controller의 `/metrics`에서 `kyverno_image_validating_policy_results_total`과 `execution_cause="admission_request"`·`result=` 라벨을 본다 | `node tools/local/cluster.mjs kyverno --env demo` 뒤 `node tools/local/e2e/kyverno-metrics.e2e.mjs`. Service를 지우지 않는다 | 2026-12-10 R-996: 다른 셋을 지워야 통과했다. 지우지 않은 상태의 옛 실행은 background를 골라 실패했다 | exit 0, `F0111K ① 선택: kyverno-svc-metrics:metrics-port`, `F0111K ③ 통과`, 지표 줄 수·라벨 수·error 수가 출력에 남는다 |

- ①·②의 fixture/가짜 kubectl은 **임시 파일**이다(저장소에 커밋하지 않는다). Windows에서 `execFileSync`의 `.cmd` 실행 문제를 피하려면 `node --require <임시 preload>`로 `child_process.execFileSync`를 가로채는 방법을 쓴다(계획 단계에서 `kyverno-metrics.e2e.mjs`가 `execFileSync`만 쓴다는 것을 확인했다). 다른 동등한 가짜로 바꿔도 된다.
- ③은 kind가 있는 환경에서만 한다. 이 계획 역할은 kind를 띄우지 않았고, 시험 담당이 시도해 결과를 남긴다. 못 띄우면 `미실행+이유`로 남기고 초록이라고 하지 않는다. 그때 ③은 다음 kind 창/CI의 게이트로 남는다.
- 기존 단언(지표 이름, `execution_cause="admission_request"`, `result` 값, 줄 수 출력)은 빼지 않는다. `skip`·`only`·`todo`·고정 대기·`as any`를 쓰지 않는다.

## 5. 실패 확인

이 계획 역할은 시험 파일을 고치지 않으므로 아래는 **시험 담당이 고치기 전에** 돌려 채운다. 계획 단계에서 확인한 기준 evidence는 다음과 같다.

| 확인 | 명령(저장소 뿌리) | 기준 결과 |
| --- | --- | --- |
| 실제 kind 기준선 | `node tools/local/e2e/kyverno-metrics.e2e.mjs`(Kyverno 3.10.0, 지표 Service 넷) | 2026-12-10 R-996: `found[0]`이 `kyverno-background-controller-metrics`를 골랐고 지표가 없어 실패. 다른 셋을 지운 뒤에만 `F011C ⑬ 통과: kyverno-svc-metrics:metrics-port/metrics에 ...`(`docs/review/plans/F-01-11-close.md:159`) |
| fixture 기준선 ① | 옛 e2e + 임시 가짜 kubectl(background가 첫 지표 Service) | exit 1. 실패 문구의 대상이 `kyverno-background-controller-metrics:metrics-port`임을 확인 |
| fixture 기준선 ② | 옛 e2e + admission 없음/포트 없음 fixture | (a) exit 1(background를 읽음), (b) background에 지표를 넣으면 **exit 0(거짓 통과)**. 고친 코드는 둘 다 exit 2 |
| 문법·문서 | `node --check tools/local/e2e/kyverno-metrics.e2e.mjs`, `python -X utf8 tools/doc-check/check_all.py` | 계획 역할 확인(2026-12-11): `node --check` 0, doc-check 오류 0·경고 19. 시험 담당이 고친 뒤 다시 본다 |

### 시험 담당 기준 실패 확인(2026-12-11, 고치기 전)

기준 `1972fa49e`의 e2e 사본을 `node --require <임시 preload>`로 돌렸다. preload는 `child_process.execFileSync`를 가로채 `kubectl -n kyverno get services -o json`에는 fixture를 주고, `/metrics` 요청은 Service:port별로 로그에 남긴다. fixture는 실제 `kubectl get services -o json` 모양(`items`·`metadata.labels`·`spec.ports`)을 흉내 냈고, fixture 파일·preload는 저장소 밖 임시 파일이라 커밋하지 않는다.

| 확인 | 무엇을 넣었나 | 기준 결과 |
| --- | --- | --- |
| fixture ① | `fixture-1`: `kyverno-svc`(본 Service, `https`·`profiling`) 맨 앞, 그 뒤 background·cleanup·reports·admission 지표 Service. 대상 지표는 admission에만 | exit 1, `F011C ⑬ kyverno_image_validating_policy_results_total 시계열이 kyverno-background-controller-metrics:metrics-port/metrics에 없다…`. 로그의 `/metrics` 요청은 background 하나 |
| fixture ②(a) | `fixture-2a`: admission controller 지표 Service 없음(본 Service만 `https`) | exit 1, background의 `/metrics`를 읽고 같은 '시계열이 없다' 문구 |
| fixture ②(b) | `fixture-2b`: admission Service는 `https`뿐, background에 `metrics-port`와 대상 지표 | **exit 0(거짓 통과)**, `F011C ⑬ 통과: kyverno-background-controller-metrics:metrics-port/metrics에 …`. 옛 코드의 폴백이 제품 대상이 아닌 컨트롤러를 통과시켰다 |
| fixture ②(c) | `fixture-2c`: admission 라벨+`metrics-port` Service 둘, 첫째에 대상 지표 | **exit 0(거짓 통과)**, `F011C ⑬ 통과: kyverno-admission-metrics-a:metrics-port/metrics에 …` |
| 실제 kind | 2026-12-10 R-996 실행(지표 Service 넷) | `found[0]`이 `kyverno-background-controller-metrics`를 골라 exit 1. 다른 지표 Service 셋을 지운 뒤에만 통과했다(`docs/review/plans/F-01-11-close.md:159`) |

- `node --check tools/local/e2e/kyverno-metrics.e2e.mjs` 0, `pnpm.cmd exec eslint tools/local/e2e/kyverno-metrics.e2e.mjs` 0(고치기 전 기준). 2026-12-11 실제 kind 기준선은 Docker 잠금(`lane-measure-f08`) 때문에 다시 돌리지 못했고, R-996 기록을 기준선으로 인용한다.

- 실패를 보지 못한 시험은 완료 근거로 세지 않는다. ①·②는 fixture로, ③은 실제 kind로 한 번씩 실패/통과를 본다. ③을 못 돌리면 그 이유를 적고, ①·②만으로 ③을 대신했다고 말하지 않는다.
- fixture는 실제 `kubectl get services -o json`의 모양(`items`, `metadata.labels`, `spec.ports`)을 그대로 흉내 낸다. 그래야 선택 함수가 실제 API 응답에서 동작한다.
- 지표 이름·라벨이 실제로 없을 때는 구현이 아니라 시험이 멈추고 보고한다(기존 규칙 그대로). 이 묶음에서 제품 규칙을 바꾸지 않는다.

## 6. 시험 결과

시험 담당(2026-12-11)이 고친 뒤 같은 임시 대역으로 돌린 결과다. fixture 파일·preload는 저장소에 커밋하지 않았다.

| 증거 | 결과 |
| --- | --- |
| fixture ① | `F0111K ① 선택: kyverno-svc-metrics:metrics-port (metrics-port Service 4개)` → `F0111K ③ 통과(F011C ⑬): kyverno-svc-metrics:metrics-port/metrics에 kyverno_image_validating_policy_results_total 2줄(admission_request 2, result 2, error 1)` exit 0. 로그의 `/metrics` 요청은 admission 하나 |
| fixture ②(a) | exit 2, `F011C ⑬ F0111K ② admission controller 지표 Service를 하나로 고르지 못했다: label app.kubernetes.io/component=admission-controller, port metrics-port, kyverno 네임스페이스 Service 3개 가운데 후보 0개, metrics-port Service 2개. 다른 컨트롤러의 /metrics를 대신 읽지 않는다`. 로그는 `get services` 하나(다른 `/metrics` 요청 0) |
| fixture ②(b) | exit 2, 같은 `F0111K ②` 문구에 `Service 2개 가운데 후보 0개, metrics-port Service 1개`. background `/metrics` 요청 0 |
| fixture ②(c) | exit 2, 같은 `F0111K ②` 문구에 `Service 3개 가운데 후보 2개, metrics-port Service 3개`. `/metrics` 요청 0 |
| kind ③ | **미실행(Docker 잠금)** — `D:/ticketpass-locks/docker`의 주인이 `lane-measure-f08`(2026-12-11 08:21 시작)이고 F-08 측정이 Docker를 쓰는 중이라 kind 무대를 세우지 않았다. ③ 통과를 주장하지 않는다. 다음 확인은 CI kind 창 또는 측정이 끝난 뒤 `lane-f0111-kindfix` 잠금으로 §7 명령 |
| 정적 | `node --check` 0, `pnpm.cmd exec eslint tools/local/e2e/kyverno-metrics.e2e.mjs` 0, `python -I -X utf8 tools/doc-check/check_all.py` 오류 0, `git diff --check` 0 |
| 행 상태 | F-01-11은 `일부 완료` 그대로다. 이 묶음은 kind e2e의 시험 결함만 닫고 장부·행 상태를 바꾸지 않는다 |

## 7. 게이트

저장소 뿌리에서(작업 폴더에 의존성이 없으면 먼저 `corepack pnpm install --frozen-lockfile`):

```bash
node --check tools/local/e2e/kyverno-metrics.e2e.mjs
pnpm exec eslint tools/local/e2e/kyverno-metrics.e2e.mjs
node tools/local/e2e/kyverno-metrics.e2e.mjs          # fixture 모드(임시 가짜 kubectl)에서 ①·②
# kind가 있으면(전용 클러스터; 다른 세션의 클러스터를 내리지 않는다):
$env:PEAKET_CLUSTER = 'lane-f0111-kindfix'
node tools/local/cluster.mjs up --v0-only
node tools/local/cluster.mjs kyverno --env demo
$env:PEAKET_KIND_CONTEXT = 'kind-lane-f0111-kindfix'  # e2e의 kubectl 문맥
node tools/local/e2e/kyverno-metrics.e2e.mjs          # ③
node tools/local/cluster.mjs down
python -X utf8 tools/doc-check/check_all.py
node tools/ci/roles-check.mjs --base origin/develop --head HEAD
git diff --check
```

- Docker/kind를 쓰면 저장소 규칙대로 Docker 잠금(`bash D:/ticketpass-locks/lock.sh take docker lane-f0111-kindfix`)을 잡고 끝나면 놓는다. 다른 세션의 kind·측정 무대와 겹치지 않게 클러스터 이름을 따로 정하고, 내가 만든 전용 클러스터만 `down`한다. e2e의 `kubectl`은 기본 kubeconfig를 보므로, `cluster.mjs`가 쓰는 `.cache/peaket-tools/kubeconfig-lane-f0111-kindfix`를 `KUBECONFIG`로 넘기거나 같은 문맥을 기본 kubeconfig에 둔다. `kubectl`이 PATH에 없으면 `PEAKET_KUBECTL`을 `.cache/peaket-tools`의 받은 실행 파일로 넘긴다.
- `roles-check`는 계획 커밋만 있을 때 시험·리뷰가 없다고 실패하는 것이 정상이다. 시험·리뷰 커밋이 쌓인 뒤 0을 확인한다.
- 장부(`node tools/ci/ledger.mjs --batch F-01-11 --require`)는 이 묶음의 게이트가 아니다. F-01-11 장부는 이미 `C-T32 ①` ID만으로 실패하는 상태이고(`docs/review/plans/F-01-11-close.md:272`), 이 묶음은 장부 범위를 바꾸지 않는다. 행 상태도 바꾸지 않는다.

## 8. 차례와 기록

1. **계획**(이 커밋): 이 파일만. 꼬리말 `Batch-Kind: test-only`. `Batch-Grade`·`Batch-Order` 없음.
2. **시험**: `tools/local/e2e/kyverno-metrics.e2e.mjs`만 고친다. 고치기 전/뒤 결과를 이 파일 `## 실패 확인`·`## 시험 결과`에 적는다. 커밋 꼬리말 `Role: test`( `Batch-Kind`는 계획 커밋에만).
3. **시험 리뷰**: 리뷰 담당이 계획·시험 diff·`scrape-kyverno.yaml`·F-01-11-close 기록을 대조하고 `## 리뷰` 아래 `### 시험 리뷰`를 채운다. 판정이 '시험 고정'이면 다음, 결함이면 `review-fix`(`Fix-By: test`)로 시험을 다시 고친 뒤 다시 본다.
4. **기록**: 기록 담당이 `node tools/ci/records.mjs --next-r`로 R 번호를 고른다. `docs/BUILD_ORDER.md:58` F-01-11 비고의 '남은 것'에서 `kind e2e 서비스 선택 시험 수정`을 빼고, `F-01-11-kindfix(R-XXXX)`가 **시험만** 고쳤으며 행은 `일부 완료` 그대로임을 적는다. `docs/lanes/lane1-cleanup.md`의 F-01-11 자리에 같은 취지의 한 줄(또는 작은 절)을 더한다. 계획 파일 `## 기록`에도 R 번호와 바뀐 자리를 적는다. 레코드 표·PROGRESS 등 기록 담당의 평소 파일은 그 규칙대로 맞춘다.
5. **다음 열차**: 이 가지는 푸시·합치기를 하지 않는다. 감독이 다음 열차에서 `6c01af19b` 위로 rebase해 합친다. 합친 뒤 실제 kind ③을 한 번 더 돌릴 수 있으면 기록에 남긴다.

- 기록은 **F-01-11을 `완료`로 바꾸지 않는다**. 남은 것은 ① B-1로 정한 파이프라인 경보·지표(F-01-6 R-1010 Pushgateway는 별도 가지에서 끝났고, F-01-11 몫은 다음 묶음), ② 월간 경보 위생 보고의 실제 실행 T4(GitHub 앱 키·Secrets Manager·운영 저장소, `suspend: true` 해제)다. 이 둘은 이 묶음에서 시작하지 않는다.

## 9. Train notes

- 바탕 `4dd619088`(작업 지시 시점 `origin/develop`). 확인 시 원격 `develop`은 `6c01af19b`(12-11 열차, R-1005~R-1009 등)로 전진해 있다. 이 파일 하나만 더하므로 rebase 충돌이 없다. 계획 커밋에는 R 번호를 달지 않는다.
- 코드 diff는 `tools/local/e2e/kyverno-metrics.e2e.mjs` **하나**로 유지한다. 계획·리뷰·기록 커밋은 이 묶음 계획 파일과 기록 파일만 고친다.
- `deploy/`, `services/`, `packages/`, `apps/`, `infra/`, `.github/`, 잠금 파일, 생성 파일은 건드리지 않는다.
- 같은 파일을 다른 열차 가지가 먼저 고쳤으면 강제로 덮지 말고 멈춰 감독에게 알린다.
- 2026-12-10 F-6의 제목(`F-01-12 kind e2e`)과 실제 파일(`F-01-11-close`의 `F011C ⑬`)이 어긋난다. 이 묶음은 실제 파일 기준으로 F-01-11-kindfix라 하고, 기록에 그 사실을 한 줄 남긴다.

## 10. 리뷰

### 계획 자체 점검

- 선택 규칙을 `deploy/platform/observability/prometheus/scrape-kyverno.yaml:16-22`(Service 라벨 `app.kubernetes.io/component: admission-controller`, endpoint `metrics-port`)과 대조했다. 제품 설정은 이미 옳고, 시험만 같은 규칙을 쓰게 한다.
- Kyverno 차트 3.10.0 tgz를 풀어 admission controller의 Service 라벨·포트를 확인했다: `templates/admission-controller/_helpers.tpl`이 `app.kubernetes.io/component: admission-controller`를 붙이고, `templates/admission-controller/service.yaml`이 `...-metrics` Service에 `ports[].name: metrics-port`를 둔다. background·cleanup·reports도 각자의 component 라벨과 `metrics-port`를 가진다.
- 옛 코드의 `found[0]` 폴백과 `includes('metrics')` 넓은 수집을 대조했다. 새 규칙은 후보가 정확히 하나가 아니면 멈추므로, 다른 컨트롤러를 읽는 거짓 통과가 없다.
- 기존 지표·라벨 단언을 약화하지 않는다. `F011C ⑬` 원 시나리오와 새 `F0111K ①~③` 단계 ID의 관계를 적었다.
- 이 묶음은 장부·행 상태·제품 규칙을 바꾸지 않는다. 기록은 F-01-11을 `일부 완료`로 유지하고 B-1/T4를 남긴다.

### 시험 리뷰(2026-12-11, 리뷰 담당)

판정: **시험 고정**(①·②·정적 통과. ③ 실제 kind 증거는 후속).

- **선택·닫힌 실패**: `tools/local/e2e/kyverno-metrics.e2e.mjs:36-55`는 `spec.ports[].name === 'metrics-port'`와 `metadata.labels["app.kubernetes.io/component"] === 'admission-controller'`를 모두 만족하는 Service를 정확히 하나 고른다. 후보가 0개 또는 2개 이상이면 `/metrics`를 읽기 전에 exit 2로 멈추고, `found[0]`·`includes('metrics')` 폴백이 없다. 조건은 `deploy/platform/observability/prometheus/scrape-kyverno.yaml:16-22`의 selector(`app.kubernetes.io/component: admission-controller`)·endpoint(`metrics-port`, `/metrics`)와 같다.
- **기존 단언 유지**: 지표 이름 필터(`:64-65`), `execution_cause="admission_request"`, `result="(?:error|fail|pass)"`, `result="error"` 수 출력은 바뀌지 않았다. 성공 줄만 `F0111K ③ 통과(F011C ⑬)`로 두 ID를 남긴다(계획 §3.2).
- **시험 위생**: `skip`·`only`·`todo`·재시도·고정 대기·`as any`가 없다(파일 grep 0). diff는 `tools/local/e2e/kyverno-metrics.e2e.mjs`와 계획 파일뿐이고, 제품·배포 값·경보 규칙·ServiceMonitor를 바꾸지 않았다(시험만 묶음).
- **① 다시 돌림**: 같은 임시 fixture·preload(저장소 밖, 커밋 안 함)로 `node --require <preload> tools/local/e2e/kyverno-metrics.e2e.mjs` → exit 0. `F0111K ① 선택: kyverno-svc-metrics:metrics-port (metrics-port Service 4개)`, `F0111K ③ 통과(F011C ⑬): … 2줄(admission_request 2, result 2, error 1)`. 로그의 `/metrics` 요청은 `kyverno-svc-metrics:metrics-port` 하나.
- **② 다시 돌림**: (a) admission 지표 Service 없음, (b) admission은 `https`뿐·background에 `metrics-port`와 대상 지표, (c) admission 지표 Service 둘. 셋 다 exit 2였고, 문구의 수가 fixture와 맞았다: (a) `Service 3개 가운데 후보 0개, metrics-port Service 2개`, (b) `Service 2개 가운데 후보 0개, metrics-port Service 1개`, (c) `Service 3개 가운데 후보 2개, metrics-port Service 3개`. 세 로그 모두 `get services` 한 줄뿐이고 `/metrics` 요청은 0이다.
- **기준 실패 대조**: 같은 fixture로 기준 `1972fa49e`의 e2e 사본을 돌려, ①과 ②(a)는 background를 골라 exit 1, ②(b)는 background 지표로, ②(c)는 admission 후보 첫째로 **exit 0(거짓 통과)**임을 다시 확인했다. 고친 코드가 그 거짓 통과를 닫는다.
- **정적**: `node --check` 0, `pnpm.cmd exec eslint tools/local/e2e/kyverno-metrics.e2e.mjs` 0, `node --test tools/ci/kyverno-scrape.test.mjs` 3/3(pass 3, fail 0, skipped 0), `python -I -X utf8 tools/doc-check/check_all.py` 오류 0·경고 19, `node tools/ci/records.mjs --check` 0, `git diff --check` 0.
- **③ 미실행·후속**: `D:/ticketpass-locks/docker/owner.txt`가 `lane-measure-f08`(2026-12-11 08:21:42 시작)이고 F-08 측정이 Docker를 쓰는 중이라 kind 무대를 세우지 않았다. ③ 통과를 주장하지 않는다. 후속은 CI kind 창 또는 측정이 끝난 뒤 `lane-f0111-kindfix` Docker 잠금 + 전용 클러스터(`PEAKET_CLUSTER=lane-f0111-kindfix`, `PEAKET_KIND_CONTEXT=kind-lane-f0111-kindfix`)로 계획 §7 명령을 돌리는 것이다. 그 증거가 남기 전까지 `F0111K ③`은 미완으로 둔다.
- **행·기록**: `docs/BUILD_ORDER.md:58` F-01-11은 `일부 완료` 그대로다. 기록 담당은 행을 `완료`로 바꾸지 않는다. 기록은 시험 선택 결함 수정과 ①·②·정적 증거를 적고, ③ 실제 kind 증거가 후속임을 남긴다. `docs/lanes/owner-decisions-2026-12-10.md` F-6 제목(`F-01-12 kind e2e`)과 실제 파일(`F-01-11-close`의 `F011C ⑬`)이 어긋난 사실도 한 줄 남긴다. 이 리뷰는 `record` 행을 더하지 않는다.

## 시험 이의

- **선택 규칙(2026-12-11, 시험 담당)**: e2e는 `spec.ports[].name === 'metrics-port'`를 가진 Service 가운데 라벨 `app.kubernetes.io/component=admission-controller`가 붙은 것을 정확히 하나 고른다. `deploy/platform/observability/prometheus/scrape-kyverno.yaml:16-22`의 selector·endpoint와 같은 조건이며, Service 이름(`kyverno-svc-metrics`)은 비교하지 않는다. 포트 이름은 `includes('metrics')`로 넓히지 않고 `metrics-port`만 본다.
- **닫힌 실패(exit 2)**: 후보가 0개 또는 2개 이상이면 `/metrics`를 읽기 전에 멈춘다. 0개일 때 다른 컨트롤러로 폴백하지 않으므로 옛 코드의 거짓 통과(②b·②c)가 재현되지 않는다. 대역 로그로 `get services` 뒤 `/metrics` 요청이 0임을 확인했다.
- **출력 ID**: 기존 `stop()`이 `F011C ⑬`를 앞에 붙이므로 선택 실패 줄은 `F011C ⑬ F0111K ② …` 꼴이다. `F0111K ①`·`③`은 각각 선택·통과 줄에 남고, 지표/라벨 없음(exit 1) 문구는 기존 그대로다.
- **③ 미실행**: Docker 잠금(`lane-measure-f08` 측정) 때문에 실제 kind 확인을 하지 못했다. ①·② fixture 결과로 ③을 대신했다고 말하지 않는다. 시험 리뷰는 ③을 미실행으로 두고 ①·②·정적 증거로 판정해야 한다.

## 11. 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_d9d63bff6ffeLRPd7uQWN27Bft | deepseek-v4.1-flash | 2026-12-11T10:08+09:00 | 2026-12-11T10:14+09:00 |
| test | ses_d9d545eecffeJXSwYOxDrw2xZJ | deepseek-v4.1-flash | 2026-12-11T10:15+09:00 | 2026-12-11T10:30+09:00 |
| review | ses_d9d4e231effedamMRfL3PoOADG | deepseek-v4.1-flash | 2026-12-11T10:27+09:00 | 2026-12-11T10:35+09:00 |

## 기록

- **R-1014(2026-12-11, 기록 담당)**: 이 파일과 기록 파일만 고쳤다. `docs/PROGRESS.md` 진행 로그에 한 줄, `docs/BUILD_ORDER.md` F-01-11 비고의 '남은 것'에서 `kind e2e 서비스 선택 시험 수정`을 빼고 이 묶음 기록을 더했다(행은 `일부 완료` 그대로). `docs/lanes/lane1-cleanup.md`에 F-01-11-kindfix 절(③ 후속), `docs/lanes/owner-decisions-2026-12-10.md` F-6 제목 정정 줄(결정 문안 불변)을 더했다. `docs/review/consistency-review.md`·`docs/00-summary.md` §4는 `node tools/ci/records.mjs`가 채웠다.
- `F0111K ①~③`은 이 시험 전용 단계 ID이고 `F011C ⑬`은 원 시나리오 ID라 둘 다 장부·`trace-check` 대상이 아니다. 장부(`ledger --batch F-01-11 --require`)와 `## 담당 표`의 `record` 행은 더하지 않았다(기록만 묶음의 세션은 담당 표에서 빼는 규칙).
- **③ 실제 kind 증거는 미실행**이다. Docker 잠금(`lane-measure-f08` 측정) 때문에 지표 Service 넷을 둔 채 `kyverno-svc-metrics:metrics-port`가 선택되고 exit 0이 되는 것을 보지 못했다. ①·② fixture로 ③을 대신했다고 말하지 않으며, 후속은 CI kind 창 또는 측정 뒤 전용 클러스터로 §7 명령을 돌리는 것이다. 그 증거가 남기 전까지 `F0111K ③`은 미완이고 F-01-11은 `일부 완료`다.

## 감독에게

1. **선택 고침**: `kyverno-metrics.e2e.mjs`가 `metrics`가 든 포트의 첫 Service를 고르는 대신, 제품 스크레이프와 같은 **라벨 `app.kubernetes.io/component=admission-controller` + 포트 `metrics-port`**로 정확히 하나를 고르게 한다. 후보가 0/2+면 exit 2로 멈추고 다른 컨트롤러를 읽지 않는다. 이름(`kyverno-svc-metrics`) 직접 비교는 쓰지 않는다(차트 릴리스 이름 의존).
2. **F-01-11 상태**: 이 묶음은 kind e2e의 시험 결함만 닫는다. `docs/BUILD_ORDER.md` 행은 `일부 완료` 그대로다. F-01-6·F-01-11의 파이프라인 경보·지표는 B-1(Pushgateway) 결정에 따라 **다음 묶음**에서 만들고(F-01-6 R-1010은 별도 가지에서 이미 끝남), 월간 보고 실제 실행은 T4다. 이 묶음에서 시작하지 않는다.
3. **B-1/T4**: B-1은 소유자 결정이 났고(Pushgateway), R-1010이 F-01-6 몫을 끝냈다. F-01-11 몫의 파이프라인 지표·경보와 T4는 이 시험-only 묶음의 범위 밖이다. 기록에 '남음'으로만 적는다.
4. **시험 차례**: 계획 → 시험(기준 실패 확인) → 시험 리뷰 → 기록. **구현·검증 커밋은 없다.** 기록 담당은 `records.mjs --next-r`로 R 번호를 고르고 `BUILD_ORDER` F-01-11 비고와 `lane1-cleanup` F-01-11 자리를 고친 뒤, 다음 열차에서 합친다(이 가지는 푸시하지 않는다).
5. **기준 SHA 확인**: 지시서의 `origin/develop`은 `4dd619088`이었고 그 기준으로 가지를 만들었다. 확인 시 원격은 `6c01af19b`로 전진해 있다. 새 파일 하나만 더하므로 다음 열차에서 그 위로 rebase하면 된다. 열차 기준을 달리 잡아야 하면 알려 달라.
