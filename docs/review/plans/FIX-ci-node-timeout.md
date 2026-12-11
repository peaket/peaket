# 작업 계획: FIX-ci-node-timeout — node 잡 시간 제한을 120분으로 올린다

- **묶음**: FIX-ci-node-timeout(B등급 CI 고침). CI `48762362265`(`9113c7a06`, 2026-12-11)의 `node / node`가 **시험 실패가 아니라 60분 시간 상한** 때문에 취소됐다. 전체 범위 실행에 120분을 주고, 그 값을 정적 시험으로 고정한다.
- **바탕**: `D:/ticketpass/.claude/worktrees/lane-fix-ci-node-timeout`, 가지 `fix/ci-node-timeout`, 기준 `origin/develop` `9113c7a06e47b2e2824454e5a666d8c2f718c07f`(2026-12-11T19:17+09:00, fetch 완료). 이 문서만 계획 커밋에서 바꾼다.
- **정본**: `docs/architecture.md` §8.6(묶음 절차·역할), `docs/devops.md` §3.1(`ci-node.yml` 행)·§4.5(워크플로 규칙 6 '잡마다 `timeout-minutes`'), `.github/workflows/ci-node.yml`, `tools/ci/check-workflows.mjs`(규칙 6), `docs/planning/03-policies-glossary.md` §5(문서 쓰기 규칙). GitHub의 잡 최대 시간은 360분이다(GitHub Actions 문서, 2026-12-11 확인).
- **말 풀이**: **잡(job)** 은 CI에서 러너 한 대가 맡아 도는 일 묶음이다. **`timeout-minutes`** 는 그 잡이 이 시간을 넘기면 GitHub가 강제로 끊는 상한이다. **전체 범위 실행(`js_all`)** 은 바뀐 패키지만 고르는 `--affected`와 달리 모든 자바스크립트 작업 공간의 타입 검사·시험·빌드를 도는 것이다. **콜드 캐시**는 앞선 실행이 남긴 Turborepo 결과를 이어받지 못해 처음부터 다시 빌드하는 상태다. **Rekor**는 Sigstore의 공개 서명 기록 서비스이고, **cosign**은 이미지 서명 도구다.
- **종류**: B CI 고침(계획 → 시험 → 시험 리뷰 → 시험 고정 → 구현 → 기록). B라 구현 리뷰·검증은 하지 않는다. `Batch-Grade`·`Batch-Kind`·`Batch-Order`는 달지 않는다. 시험 파일은 `tools/ci/ci-node-timeout.test.mjs`, 구현 파일은 `.github/workflows/ci-node.yml`과 `docs/devops.md` §3.1이다.

## 1. 목표

1. `.github/workflows/ci-node.yml`의 `node` 잡 시간 상한을 **60분에서 120분으로** 올리고, 왜 그 값인지(전체 범위 실행·2026-12-11 취소·약 72분 필요)를 바로 위 주석에 남긴다.
2. 새 정적 시험 `FIXNT ①`이 그 값을 **120분으로 고정**하고, 상한이 무한정 늘어나지 않도록 **180분 이하**를 함께 고정하며, 주석이 2026-12-11 취소와 약 72분 필요를 적었는지 본다. 기준 트리(60분)에서는 이 시험이 빨강이고, 구현 뒤 초록이 된다.
3. 다음 결합 열차의 `node / node`가 **20개 통합 시험을 모두 끝내고 취소되지 않는지**를 확인한다. 같은 실행의 이미지 `publish` 실패는 외부 Rekor 장애이므로 코드가 아니라 재실행으로 다룬다.
4. 기록 **R-1023**을 남긴다(형제 가지가 R-1018~R-1022를 쥐고 있다. `node tools/ci/records.mjs --next-r`로 확인).

## 2. 비목표

- 제품 코드·시험 선택 규칙(`--affected`)·통합 시험 단계 목록·Turborepo 캐시·잡 분할을 바꾸지 않는다. 이 묶음은 **시간 예산만** 다룬다.
- `ci-kind.yml`의 115분, `tools-check.yml`의 15분, 다른 잡의 상한을 바꾸지 않는다.
- 이미지 서명·출처 증명(cosign·Rekor·`build-image.yml`)을 바꾸지 않는다. 같은 실행의 `image / publish` 다섯 건은 이미지가 GHCR에 올라간 뒤 서명 단계에서 외부 Rekor가 응답하지 않아 실패한 것이다(§3.1).
- 개별 통합 단계에 `timeout-minutes`를 더하지 않는다. 지금 필요한 것은 잡 전체의 상한이고, 단계별 상한은 "행 걸린 한 단계"를 끊는 별도 고침이다(§8.4, 감독에게 6).
- `docs/BUILD_ORDER.md`·갈래 파일·기능 상태를 바꾸지 않는다. 이 묶음은 기능 행이 아니다.
- 실패한 실행 `48762362265`를 그대로 다시 돌려 이 고침을 증명하지 않는다. 그 실행은 같은 커밋(`9113c7a06`)과 60분 상한을 쓰므로 node가 또 취소된다(§8.1).
- 이 역할은 계획 파일 하나만 커밋한다. 합치기·푸시는 하지 않는다.

## 3. 근거와 기준선

### 3.1 CI `48762362265`는 시험 실패가 아니라 시간 초과다

- 실행 `48762362265`는 2026-12-11T10:18:22Z에 시작했고 `node / node`는 10:18:49Z에 시작해 **11:19:07Z에 60분 18초로 취소**됐다(`##[error]The operation was canceled.`). `timeout-minutes: 60`이 11:18:49Z에 닿았고, 취소가 단계 사이에서 처리되며 18초가 더 걸렸다.
- 같은 실행의 `changes` 잡은 범위로 **`js_all`** 을 골랐다(바뀐 39개 파일: docs, contracts, js, js_all, deploy, gitops, tools, kind, image, specs). 그래서 `--affected`와 상관없이 모든 작업 공간의 타입 검사·단위 시험·빌드가 돌았다.
- **끊기기 전까지 실패한 시험은 없다.** `turbo run typecheck test build`, `pnpm lint`, platform·identity-svc·core-svc·payment-svc·queue-svc·trust-svc·admission-ctrl·purchase-svc·realtime-gw·bundle·invariant-checker 통합 시험이 모두 통과했다. 같은 실행에서 N-T20 ②·V-T40 흔들림 고침도 초록이었다.
- 취소된 단계는 12번째 통합 시험인 `pnpm --filter @peaket/ops-svc test:integration`이었고, 그 단계는 3분 22초를 돌던 중이었다(따뜻한 비교 실행의 전체 길이는 5분 59초, §3.2).
- 남은 일은 **9개 통합 시험**(ops-svc의 나머지 + ops-rt·analytics-ingest·inv-ingest·inv-forensics·trust-reassess·ticket-svc·evidence-collector·web)과 **의존 빌드 7개**다. ci-node의 통합 시험은 모두 20개이고, 11개를 마친 뒤 12번째에서 끊겼다.
- 같은 실행의 `image / publish` 다섯 건(`pg-simulator`·`example-svc`·`v0-monolith`·`inv-forensics`·`bundle`)은 **외부 장애**다. 이미지는 GHCR에 푸시됐고(`pushing ghcr.io/peaket/bundle:9113c7a06…`), 그 뒤 `cosign sign`이 `https://rekor.sigstore.dev/api/v1/log/entries … giving up after 4 attempt(s)`로 끝났다. `ops-svc` publish는 성공했다. `ci-summary` 실패는 node 취소와 publish 실패를 모은 결과다.

### 3.2 남은 일은 약 12분, 전체는 약 72분으로 본다

같은 단계들을 모두 끝까지 돈 가까운 실행 `48685162643`(`6c01af19b`, train A, `node / node` 47분 06초 성공)의 단계별 시간을 비교한다. 그 실행은 캐시가 따뜻했으므로 **남은 시간의 하한**으로 쓴다.

| 단계 | `48762362265`(취소) | `48685162643`(전체 통과) |
| --- | --- | --- |
| turbo typecheck·test·build | **25분 00초** | 1분 38초 |
| platform 통합 | 5분 48초 | 5분 32초 |
| core 통합 | 8분 07초 | 7분 36초 |
| purchase 통합 | 5분 26초 | 5분 13초 |
| bundle·invariant 통합 | 1분 43초 | 1분 42초 |
| ops-svc 통합 | **3분 22초에서 취소** | 5분 59초 |
| ops-svc 뒤 8개 통합 | 실행 안 됨 | 8분 54초 |
| 그 앞 의존 빌드 7개 | 실행 안 됨 | 3초(캐시) |

- 취소 시점에 남은 일: ops-svc 통합의 나머지 `5분 59초 − 3분 22초 = 2분 37초` + 뒤 8개 통합 `8분 54초` + 빌드 `3초` = **11분 34초**.
- 그러므로 전체는 `60분 18초 + 11분 34초 =` **약 71분 52초(약 72분)** 로 본다. 이 값은 캐시가 따뜻한 비교 실행의 단계 시간을 쓴 하한이고, 콜드 캐시·Docker 이미지 받기·Kafka·ClickHouse 기동·러너 변동을 더하면 75~80분도 가능하다.
- 참고로 최근 develop 실행의 `node / node` 최장 성공은 54분 48초(`48499406117`)였고, 실패 실행 가운데 56분 30초(`48429491810`)도 있었다. 60분 상한은 이미 여유가 3~5분뿐이었다.

### 3.3 왜 120분인가(90·100분과 비교)

| 후보 | 72분 기준 여유 | 판단 |
| --- | --- | --- |
| 90분 | 18분(25%) | **부족.** 이 실행에서 turbo 단계만 따뜻한 실행보다 23분 22초 더 걸렸다. 콜드 캐시·새 통합 시험 하나(2~4분)·느린 러너를 더하면 90분에 닿는다. 다시 취소되면 1시간을 또 버린다. |
| 100분 | 28분(39%) | 산술적으로는 가능하지만, 72분 자체가 따뜻한 실행의 하한이라 여유가 28분뿐이다. 90과 100 사이에서 "왜 이 숫자인가"를 설명하기도 어렵다. |
| 120분 | 48분(67%) | **채택.** 2시간 경계라 뜻이 분명하고, 남은 8개 통합과 빌드를 넣고도 48분이 남는다. |

- **시간 상한은 목표가 아니라 행 걸림을 끊는 값이다.** 정상 실행은 72분 안팎에서 끝나므로 120분을 다 쓰지 않는다. GitHub는 실제 실행 시간으로 분을 세고 상한을 예약하지 않으므로, 상한을 올린다고 평소 비용이 늘지 않는다. 늘어나는 것은 **행 걸렸을 때의 최악**(60분 → 120분)뿐이다.
- 그 최악을 2시간으로 묶고, **180분을 넘겨야 하면 잡을 나눈다**는 규칙을 시험에 함께 둔다. GitHub 잡 최대 360분의 1/3이라 플랫폼 한도에도 여유가 있다.
- 다음 열차가 120분을 넘기면 상한을 또 올리지 않고 통합 시험을 병렬 잡으로 나눈다. 그때는 이 묶음의 후속으로 다룬다.

### 3.4 기준선: 지금 파일은 새 시험의 ⓐ·ⓒ에서 빨강이다

계획 시점의 `.github/workflows/ci-node.yml:28-31`은 `timeout-minutes: 60`이고, 주석 세 줄은 2026-12-04에 45분을 60분으로 올린 까닭만 적는다. 계획한 시험을 지금 파일에 대면:

| 검사 | 지금 값 | 결과 |
| --- | --- | --- |
| `FIXNT ① ⓐ` 시간 상한이 120분인가 | 60 | **실패**(`60 !== 120`) |
| `FIXNT ① ⓑ` 180분을 넘지 않는가 | 60 | 통과 |
| `FIXNT ① ⓒ` 주석에 2026-12-11·취소·72분·여유가 있는가 | 3줄, 2026-12-11·취소·72분 없음(60분·여유·통합은 있음) | **실패** |

- 위 값은 커밋된 시험이 아니라 계획 담당이 현재 YAML을 일회성 `node -e`로 읽어 확인한 것이다(Windows·Node 24.18.0, `yaml` 파서). 시험 담당은 시험 파일을 만든 뒤 **기준 트리에서 새 시험을 실제로 돌려** 3개 가운데 2개가 실패하는지 §6에 적는다.

## 4. 고침

### 4.1 `FIXNT ①`의 대상 — `ci-node.yml`의 상한과 주석

파일: `.github/workflows/ci-node.yml`(구현 담당만 고친다).

```diff
-    # 45분이던 한도를 60분으로 늘린다(2026-12-04): develop의 범위 실행 두 번(45358097255·45717805614)이 28~29분이었고 그 가운데 통합 시험 단계가 약 27분이다.
-    # 조사 저장소 통합 시험 둘(Kafka·ClickHouse를 띄운다, 같은 꼴의 analytics-ingest 약 2분·ops-rt 약 4분)을 더하고, 캐시가 없는 전체 실행의 Turborepo 단계는
-    # 재지 못해 여유를 둔다 [가정]
-    timeout-minutes: 60
+    # 45분이던 한도를 2026-12-04에 60분으로 올렸고, 2026-12-11 develop 9113c7a06 실행(48762362265)이 60분 상한(60분 18초)에 걸려 취소됐다:
+    # packages/platform이 바뀌어 전체 범위(js_all)가 돌았고, 그때 남은 통합 시험 8개와 의존 빌드 7개를 같은 단계의 걸린 시간(실행 48685162643)으로 더하면 약 72분이다.
+    # 90분은 여유가 18분뿐이라 러너가 느려지면 또 잘린다. 120분으로 올린다. 잡 상한은 목표가 아니라 행 걸림을 끊는 상한이고,
+    # 180분을 넘겨야 하면 통합 시험을 병렬 잡으로 나눈다.
+    timeout-minutes: 120
```

- 주석은 `timeout-minutes` 줄 **바로 위에 붙여 쓴다**(빈 줄을 넣지 않는다). 시험이 주석을 그 줄들에서만 읽기 때문이다.
- 주석에는 2026-12-11·취소·60분 18초·약 72분·여유·통합·180분이 들어간다. 문구를 다듬어도 이 낱말은 유지한다(§5의 ⓒ).
- 기존 주석의 2026-12-04 이력(45분→60분)은 지우지 않고 첫 줄에 남긴다.

### 4.2 `FIXNT ①` — 시간 상한을 고정하는 정적 시험

파일: `tools/ci/ci-node-timeout.test.mjs`(시험 담당만 만든다. 새 파일).

```js
// ci-node.yml node 잡 시간 한도(FIX-ci-node-timeout, INF-010). 2026-12-11 실행 48762362265가 60분 상한(60분 18초)에
// 취소됐고, 같은 단계들의 걸린 시간(실행 48685162643)으로 남은 일을 더하면 약 72분이다. 90분은 여유가 18분뿐이라
// 120분으로 올렸다. 이 시험은 그 결정을 값·상한·까닭 주석 셋으로 고정한다. 상한은 목표가 아니라 행 걸림을 끊는 값이고,
// 180분을 넘겨야 하면 잡을 나눈다. Docker는 쓰지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const FILE = '.github/workflows/ci-node.yml';
const raw = readFileSync(join(ROOT, FILE), 'utf8').replaceAll('\r\n', '\n');

function nodeJob() {
  const doc = parse(raw);
  const job = doc?.jobs?.node;
  assert.ok(job && typeof job === 'object', 'ci-node.yml에 node 잡이 없다');
  return job;
}

/** `timeout-minutes` 줄과 바로 위 주석 줄들(빈 줄이 나오면 멈춘다) */
function timeoutWithComment() {
  const lines = raw.split('\n');
  const at = lines.flatMap((l, i) => (/^    timeout-minutes:\s*\d+\s*$/.test(l) ? [i] : []));
  assert.equal(at.length, 1, `ci-node.yml의 잡 수준 timeout-minutes 줄이 하나가 아니다(${at.length})`);
  const comment = [];
  for (let j = at[0] - 1; j >= 0 && /^ {4}#/.test(lines[j]); j -= 1) comment.unshift(lines[j]);
  return { minutes: Number(lines[at[0]].split(':')[1].trim()), comment: comment.join('\n') };
}

test('FIXNT ① ⓐ ci-node node 잡 시간 한도는 120분이다', () => {
  assert.equal(nodeJob()['timeout-minutes'], 120, '2026-12-11 실행이 60분 상한에 취소됐다. 전체 범위 실행 약 72분에 여유를 두어 120분으로 고정한다');
});

test('FIXNT ① ⓑ ci-node node 잡 시간 한도는 행 걸림을 끊는 상한이다: 180분을 넘기지 않는다', () => {
  const minutes = nodeJob()['timeout-minutes'];
  assert.ok(Number.isInteger(minutes) && minutes >= 60, `시간 한도가 60분 이상의 정수가 아니다(${minutes})`);
  assert.ok(minutes <= 180, `시간 한도가 180분을 넘는다(${minutes}). 넘겨야 하면 통합 시험을 병렬 잡으로 나눈다`);
});

test('FIXNT ① ⓒ 한도 위 주석이 2026-12-11 취소와 약 72분 필요를 적는다', () => {
  const { comment } = timeoutWithComment();
  for (const token of ['2026-12-11', '취소', '60분', '72분', '여유', '통합']) {
    assert.ok(comment.includes(token), `timeout-minutes 위 주석에 '${token}'이 없다: ${comment}`);
  }
});
```

- `ⓐ`는 값을 120으로 못 박는다. 다음에 값을 바꾸려면 시험도 함께 바꿔야 하고, 그때 이 계획의 근거를 다시 본다.
- `ⓑ`는 "무한정 늘리기"를 막는 상한이다. 60분 기준선에서도 통과하므로 기준선의 빨강은 `ⓐ`·`ⓒ`가 만든다. 그래도 상한을 함께 고정해야 나중에 360분으로 늘려 행 걸림을 덮는 일을 막는다.
- `ⓒ`는 숫자만 바꾸고 까닭을 안 남기는 일을 막는다. 주석 토큰은 계획 §4.1의 문구와 맞춘다.
- `skip`·`only`·`retry`·고정 대기·`as any`·`as unknown as`를 쓰지 않는다.

### 4.3 정본 문서 — `docs/devops.md` §3.1의 `ci-node.yml` 행

파일: `docs/devops.md`(구현 담당만 고친다). `:188` `ci-node.yml` 행 끝, 서비스·패키지·앱 경로 칸(`services/`, `packages/`, `apps/`) 바로 앞에 한 문장을 더한다.

> node 잡 시간 상한은 120분이다(2026-12-11 실행 48762362265가 60분 상한에 걸려 ops-svc 통합 도중 취소됐고, 같은 단계의 걸린 시간으로 남은 8개 통합·7개 빌드를 더하면 약 72분이다. 90분은 여유가 18분뿐이라 120분으로 올렸고, 180분을 넘겨야 하면 통합 시험을 병렬 잡으로 나눈다. 그 값과 까닭 주석은 `tools/ci/ci-node-timeout.test.mjs`가 고정한다).

- 이 행이 `ci-node.yml`의 정본 설명이다. `ci-kind.yml` 행의 "잡 115분"과 같은 자리에 node의 120분을 적는다.
- 옛 기록(2026-12-04의 60분 서술 등)은 그때의 사실이므로 고치지 않는다.

### 4.4 바꿀 파일과 담당

| 담당 | 파일 | 내용 |
| --- | --- | --- |
| plan | `docs/review/plans/FIX-ci-node-timeout.md` | 이 계획만 |
| test | `tools/ci/ci-node-timeout.test.mjs` | 4.2의 `FIXNT ①` |
| review | 같은 계획 파일 `### 시험 리뷰` | B등급 시험 리뷰(구현 리뷰 없음) |
| impl | `.github/workflows/ci-node.yml` | 4.1의 120분·주석 |
| impl | `docs/devops.md` §3.1 `ci-node.yml` 행 | 4.3의 한 문장 |
| record | `docs/PROGRESS.md`, 이 계획 파일 | R-1023(§8.2) |

- **[시험 파일] 규칙**: 구현 담당은 `tools/ci/ci-node-timeout.test.mjs`를 고치지 않는다. 시험이 정본과 어긋나 보이면 `## 시험 이의`에 적고 그 항목을 멈춘다.
- 제품 코드(`services/`·`apps/`·`packages/`)와 다른 워크플로는 아무도 고치지 않는다.

## 5. 시험 계획(`FIXNT ①`)

| ID | 시험·명령 | 무엇을 보나 |
| --- | --- | --- |
| `FIXNT ① ⓐ` | `node --test tools/ci/ci-node-timeout.test.mjs` | `node` 잡의 `timeout-minutes`가 정확히 120이다 |
| `FIXNT ① ⓑ` | 같은 명령 | 그 값이 60 이상 180 이하의 정수다(행 걸림 상한) |
| `FIXNT ① ⓒ` | 같은 명령 | `timeout-minutes` 바로 위 주석에 2026-12-11·취소·60분·72분·여유·통합이 있다 |

- 기준 트리(60분)에서 **ⓐ·ⓒ 실패, ⓑ 통과**여야 한다. 구현이 YAML과 주석을 고치면 **3/3 통과**여야 한다.
- `FIXNT ①`은 Docker·네트워크가 필요 없다. `yaml` 패키지는 뿌리 개발 의존성이고 `tools-check`가 잠금 파일대로 설치한 뒤 `node --test "tools/ci/*.test.mjs"`로 돌린다.
- `skip`·`only`·`retry`·고정 대기·시간 한도 인상으로 시험을 통과시키지 않는다.

## 6. 실패 확인

계획 담당이 현재 YAML을 일회성으로 읽어 확인한 기준선이다(§3.4). 시험·구현 담당이 자기 커밋 뒤의 결과를 이 표에 더한다.

| ID | 기준선(`9113c7a06`) | 시험 커밋 뒤 | 구현 커밋 뒤 |
| --- | --- | --- | --- |
| `FIXNT ① ⓐ` | 실패(60 ≠ 120) | 실패(60) | 통과(120) |
| `FIXNT ① ⓑ` | 통과(60 ≤ 180) | 통과(60 ≤ 180) | 통과(120 ≤ 180) |
| `FIXNT ① ⓒ` | 실패(2026-12-11·취소·72분 없음) | 실패(같음) | 통과(4줄 주석) |

- '기준선'은 커밋된 시험이 아니라 계획 담당의 일회성 확인이다. 시험 담당은 시험 파일을 만든 뒤 **기준 트리에서 새 시험을 돌려** 실제 실패 수·까닭을 이 표에 적는다.
- 시험 커밋 뒤에도 `ⓐ`·`ⓒ`가 빨강인 것이 정상이다. 구현이 YAML·주석을 고친 뒤 3/3이 된다. 이 red→green이 시험/구현 분담의 증거다.
- `node --test --test-reporter=tap tools/ci/ci-node-timeout.test.mjs`로 통과·실패·건너뜀 수를 남긴다.

**시험 담당 실측(2026-12-11T21:04+09:00, 기준 트리 `3bd51a72c`, Node 24.18.0):**

```text
node --test --test-reporter=tap tools/ci/ci-node-timeout.test.mjs
# tests 3
# pass 1
# fail 2
```

| ID | 시험 커밋 뒤 실제 값 | 결과 |
| --- | --- | --- |
| `FIXNT ① ⓐ` | `timeout-minutes: 60` | **실패**(`60 !== 120`) |
| `FIXNT ① ⓑ` | 60(정수, 60 ≤ 180) | 통과 |
| `FIXNT ① ⓒ` | 주석 3줄(2026-12-04 이력만), 첫 빠진 낱말 `2026-12-11` | **실패**(`'2026-12-11'이 없다`) |

- 구현 담당이 `.github/workflows/ci-node.yml`을 계획 §4.1대로 고치면 `FIXNT ①`은 3/3이 되어야 한다. 실제 값은 구현 커밋 뒤 이 표의 마지막 칸에 더한다.

**구현 담당 실측(2026-12-11T21:22+09:00, 구현 커밋 직전 작업 트리, Node 24.18.0):**

```text
node --test --test-reporter=tap tools/ci/ci-node-timeout.test.mjs
# tests 3
# pass 3
# fail 0
```

- `ⓐ` 통과(정수 `120`), `ⓑ` 통과(`120 ≤ 180`), `ⓒ` 통과(4줄 주석에 여섯 낱말). 기준선의 빨강 둘이 초록으로 바뀌었고, 시험 파일은 고치지 않았다.

## 7. 게이트

저장소 뿌리에서 실행한다. Windows PowerShell에서는 `pnpm` 대신 `corepack pnpm`을 쓴다.

```powershell
# 1. 이 묶음의 시험
node --test tools/ci/ci-node-timeout.test.mjs

# 2. 넓은 정적 회귀(CI tools-check와 같은 명령)
node --test "tools/ci/*.test.mjs"
node tools/ci/check-workflows.mjs

# 3. 문서·기록·역할
python -I -X utf8 tools/doc-check/check_all.py
node tools/ci/records.mjs --check          # record 커밋 뒤
node tools/ci/release-scope.mjs --check    # record 커밋 뒤
node tools/ci/roles-check.mjs --base 9113c7a06 --head HEAD
git diff --check
```

- 기대: `FIXNT ①` **3/3**, `tools/ci/*.test.mjs`는 기존 통과 수를 유지하고 새 시험 3개가 더해진다, `check-workflows` 0, doc-check 오류 0(경고는 기존 것), `records --check`·`release-scope --check` 0, roles-check 통과(plan·test·review·impl·record, B라 verify 없음), `git diff --check` 0.
- 계획만 있는 커밋에서는 roles-check가 test·review·impl이 없다고 실패하는 것이 정상이다. 시험 리뷰·구현·기록이 끝난 머리에서 다시 돌린다.
- `node --test "tools/ci/*.test.mjs"`가 로컬에서 너무 무거우면 CI `tools-check`의 결과로 대신한다. 이 묶음의 시험은 Docker가 필요 없어 로컬에서 먼저 끝낼 수 있다.
- trace-check는 제품 요구사항 시험 ID(`N-T20` 같은)를 대조하는 도구라 이 묶음에는 해당하지 않는다. 기록의 게이트는 `records`·`release-scope`다.

## 8. 열차·기록

### 8.1 다음 결합 열차

- 기준 `9113c7a06`은 현재 `train/combined-2026-12-11`의 머리이고, 실행 `48762362265`가 실패한 커밋이다. 그 실행을 `gh run rerun 48762362265 --failed`로 다시 돌리면 **node는 같은 60분 상한으로 또 취소**된다. 이 고침은 그 실행에 들어 있지 않다.
- 형제 가지 다섯이 R-1018~R-1022를 쥐고 있다(`test/f0911-canary-tests`·`fix/f092-demo-roles`·`feature/f092-migration-tests`·`fix/train-a-flake`·`fix/demo-browser-repro`). 이 고침의 역할 커밋 네 개(계획·시험·시험 리뷰·구현)를 **다음 결합 열차**에 얹어 한 번 푸시하고 CI를 한 번 돌린다.
- 다음 열차의 `node / node`가 마지막 게이트다. 기대: 20개 통합 시험을 모두 끝내고 **약 72분(120분 미만)** 에 초록. 취소되면 상한을 또 올리지 않고 통합 시험을 병렬 잡으로 나눈다(§8.4). 시험 하나가 실패하면 그것은 시간이 아니라 별도 결함이다.
- 같은 열차의 `image / publish`는 외부 Rekor가 회복됐는지에 달렸다. 이미지는 GHCR에 있으므로, 실패한 실행을 기록상 초록으로 만들고 싶으면 **publish 잡만** 다시 돌린다(`gh run rerun 48762362265 --job <잡 ID>`). `--failed`는 취소된 node까지 다시 돌리므로 쓰지 않는다. 다음 열차의 publish가 어차피 같은 외부 의존을 다시 시험한다.

### 8.2 기록 R-1023

- `node tools/ci/records.mjs --next-r`가 2026-12-11 20:48 기준 **R-1023**을 낸다(형제 가지의 R-1018~R-1022가 이미 있다). 기록 담당은 커밋 직전에 다시 확인한다.
- `docs/PROGRESS.md` 진행 로그 맨 위에 R-1023 한 줄을 더한다. 지금 파일은 39,608바이트라 한 줄(약 1.2KB)은 40,960 이하에 들어갈 것으로 보지만, 넘으면 가장 오래된 진행 로그 줄을 `docs/progress-archive.md` 끝 절(지금 마지막은 §6.19)로 옮긴다.
- 형제 가지와 합칠 때 `docs/PROGRESS.md`가 충돌하면 **R-1018~R-1022를 살리고 R-1023을 맨 위에** 둔다. `docs/review/consistency-review.md`·`docs/00-summary.md` §4는 열차 머리에서 `node tools/ci/records.mjs`를 다시 돌려 채운다.
- `docs/BUILD_ORDER.md`·갈래 파일은 고치지 않는다(기능 행이 아니다). 커밋 꼬리의 추적 ID는 감독 지시대로 `INF-010`을 쓰되, F-09-8의 kind 복구·야간 실행 상태는 바꾸지 않는다(감독에게 4).
- 게이트: `node tools/ci/records.mjs --check`, `python -I -X utf8 tools/doc-check/check_all.py`, `node tools/ci/release-scope.mjs --check`, `node tools/ci/roles-check.mjs --base 9113c7a06 --head HEAD`, `git diff --check`.

### 8.3 계획 커밋

```
docs(plan): FIX-ci-node-timeout — node 잡 시간 제한을 계획한다 (INF-010)

Role: plan
Agent-Session: ses_d9b18ae98ffeDrlMM7VIpSfRdR
Agent-Model: deepseek-v4.1-flash
Batch: FIX-ci-node-timeout
```

- 이 커밋은 이 파일 하나만 담는다. `Batch-Grade`는 B라 달지 않는다.
- 뒤 역할의 커밋 꼬리말도 같은 `Batch`를 쓰고, 세션은 각자 실제 값을 적는다. 권장 제목: 시험 `test(ci): FIX-ci-node-timeout — node 잡 시간 한도 시험을 더한다 (INF-010)`, 시험 리뷰 `docs(review): FIX-ci-node-timeout — 시험을 고정한다 (INF-010)`, 구현 `fix(ci): FIX-ci-node-timeout — node 잡 시간 한도를 120분으로 올린다 (INF-010)`, 기록 `docs(record): FIX-ci-node-timeout — 120분 전환을 기록한다 (INF-010, R-1023)`.
- 푸시는 하지 않는다. 합치기·열차 다시 쌓기는 감독 몫이다.

### 8.4 남는 위험

- **잡이 길어진다**: node가 최대 120분 도는 잡이 되어, 행 걸리면 피드백이 2시간 늦어진다. 180분 상한과 "넘으면 잡을 나눈다" 규칙으로 묶는다. 단계별 상한은 후속 고침이다.
- **비용**: 정상 실행은 실제 72분만큼만 분을 쓴다. 상한을 올린다고 평소 비용이 늘지 않는다. 최악의 행 걸림 비용이 60분에서 120분으로 두 배가 된다.
- **플랫폼 한도**: GitHub 잡 최대 360분 안이다. 120분은 1/3이라 여유가 크다.
- **가림**: 상한을 올리면 느린 통합 시험이 더 오래 숨어 있을 수 있다. 다음 열차에서 단계별 시간을 기록해, 120분에 가까운 단계가 있으면 그 시험을 따로 최적화한다.
- **외부 Rekor**: 코드로 못 고친다. 이미지가 GHCR에 있어 배포·kind가 쓰는 데는 문제가 없고, 서명·출처 증명만 재시도가 필요하다.

## 9. 리뷰

### 시험 리뷰

**판정: 통과(조건부). 구현을 시작해도 된다.** `FIXNT ①`은 기준 트리에서 계획한 까닭 그대로 빨강이고, 계획 §4.1의 구현을 적용한 사본에서는 3/3이 된다. 시험 파일 자체의 결함 하나(ⓒ가 파일 전체에서 `timeout-minutes` 줄을 하나로 가정한다)를 조건 **C1**으로 남긴다. 이 묶음의 구현(잡 하나 유지)에는 영향이 없어 시작을 막지 않는다. 시험 파일은 고치지 않았다.

**재실행(2026-12-11T21:12+09:00, 머리 `8c13e435`, Node 24.18.0, Windows):**

```text
node --test --test-reporter=tap tools/ci/ci-node-timeout.test.mjs
# tests 3
# pass 1
# fail 2
```

- `FIXNT ① ⓐ` **실패** — `60 !== 120`. 지금 YAML의 `jobs.node.timeout-minutes`가 60이다.
- `FIXNT ① ⓑ` **통과** — 60은 정수이고 60 이상 180 이하다. 계획 §5대로 기준선의 빨강은 ⓐ·ⓒ가 만든다.
- `FIXNT ① ⓒ` **실패** — `timeout-minutes` 바로 위 주석 3줄(2026-12-04 이력)에 `'2026-12-11'`이 없다. 60분·여유·통합은 이미 있고 취소·72분도 없다.

**구현 뒤 초록 확인(모의):** 계획 §4.1의 diff 블록(더하는 줄 다섯)을 `ci-node.yml`의 메모리 사본에 그대로 적용해 같은 파싱을 돌렸다. `jobs.node['timeout-minutes']`는 정수 120, 4칸 `timeout-minutes` 줄은 하나, 바로 위 연속 주석 4줄에 여섯 낱말(2026-12-11·취소·60분·72분·여유·통합)이 모두 있었다. 제품·시험 파일은 건드리지 않았다. 실제 3/3은 구현 담당이 구현 커밋 뒤 §6 마지막 칸에 적는다.

**형제 시험·게이트(같은 머리):**

- `node --test tools/ci/ci-node-int-steps.test.mjs tools/ci/brief.test.mjs tools/ci/changes.test.mjs` → **67/67 통과**(0 실패, 0 건너뜀).
- `node tools/ci/check-workflows.mjs` → **통과: 워크플로 26개**(규칙 6 '잡마다 `timeout-minutes`' 유지).
- `python -I -X utf8 tools/doc-check/check_all.py` → **오류 0, 경고 23**(모두 기존 경고).
- `git diff --check` → **0**(공백 오류 없음).

**시험의 질:**

- **파싱**: 값은 `yaml`의 `parse`로 `jobs.node`만 읽는다(ⓐ·ⓑ). 주석은 파일에서 `^ {4}timeout-minutes: <정수>$` 줄을 찾아 바로 위의 연속 4칸 `#` 줄만 읽는다(ⓒ). 단계 줄(6칸 이상)·값 뒤 인라인 주석·탭은 대상이 아니고, 그런 꼴이면 조용히 통과하지 않고 빨강이 된다. CRLF는 LF로 정규화한다. 정규식은 줄 전체에 고정된 단순한 꼴이라 다른 줄에 걸리지 않는다.
- **의미**: ⓐ가 120을 못 박아 60으로 조용히 되돌리기를 막고, ⓑ가 60 이상 180 이하의 정수를 요구해 360분 같은 무한정 인상을 막는다. ⓒ가 여섯 낱말을 요구해 숫자만 바꾸고 까닭을 잃는 일을 막는다. 값·상한·까닭을 한 파일에서 보는 구성은 계획 §5와 맞는다.
- **가짜 통과 없음**: `skip`·`only`·`retry`·`setTimeout`·고정 대기·네트워크·Docker가 없다. 단언 여섯 개가 모두 실제 파일 내용을 본다. 빈 목록을 돌며 통과하는 자리는 없고, ⓒ는 기준선에서 첫 낱말이 없어 실제로 빨강이다.
- **주석 재배치 위험**: 주석을 다시 줄바꿈해도 4칸 `#` 줄이 `timeout-minutes` 바로 위에 연속으로 붙어 있고 여섯 낱말이 줄 가운데서 잘리지 않으면 통과한다. 빈 줄을 넣거나 들여쓰기를 바꾸면 빨강이 되는데, 계획 §4.1이 "바로 위에 붙여 쓴다"고 정했으므로 의도된 엄격함이다.

**조건:**

- **C1(비차단, 시험 결함)**: ⓒ의 `timeoutWithComment()`는 **파일 전체**에서 4칸 `timeout-minutes` 줄이 정확히 하나라고 가정한다. 지금은 잡이 `node` 하나뿐이라 그 줄이 곧 node 잡의 줄이지만, 이 묶음에서 잡을 나누거나 다른 잡에 잡 수준 상한을 더하면 node 잡 주석이 맞아도 ⓒ가 "줄이 하나가 아니다"로 빨강이 된다. 이번 구현은 잡을 나누지 않으므로 진행에 지장이 없다. 나중에 §8.4의 병렬 잡 분할을 할 때는 시험 담당이 이 함수를 `jobs.node` 블록 안으로 좁힌 뒤 구현한다(이 리뷰는 시험을 고치지 않는다).
- **C2(구현 제약)**: 계획 §4.1대로 주석 네 줄을 `timeout-minutes: 120` 바로 위에 빈 줄 없이 4칸 들여쓰기로 붙이고, 여섯 낱말을 유지한다.
- **C3(구현 제약)**: 값을 따옴표 없는 정수 `120`으로 쓴다. `'120'`(글자)은 ⓐ(`'120' !== 120`)와 ⓑ(`Number.isInteger` 거짓)가 빨강이다.
- **구현 확인(2026-12-11T21:22+09:00)**: C1 — 잡을 나누지 않아 4칸 `timeout-minutes` 줄이 하나 그대로이고 시험 파일도 고치지 않았다. C2 — 네 줄 주석을 `timeout-minutes: 120` 바로 위에 빈 줄 없이 4칸으로 붙였고 여섯 낱말을 유지했다. C3 — 값을 따옴표 없는 정수 `120`으로 썼다.

**구현 담당에게:** C1~C3만 지키면 계획 §4.1·§4.3 그대로 진행해도 된다. `tools/ci/ci-node-timeout.test.mjs`는 고치지 않는다. 구현 커밋 뒤 `node --test tools/ci/ci-node-timeout.test.mjs`가 3/3인지 확인해 §6의 구현 칸을 채운다.

## 10. 시험 이의

- **없음(계획 §4.1~4.3 그대로).** 시험 담당은 계획 §4.2의 코드를 그대로 `tools/ci/ci-node-timeout.test.mjs`로 커밋했고, 기준 트리 실행에서 `ⓐ`·`ⓒ` 빨강·`ⓑ` 초록을 확인했다(§6). `yaml` 파서(`parse`)로 잡 값을 읽고, 주석은 `timeout-minutes` 바로 위 4칸 들여쓰기 `#` 줄만 본다.
- `ⓒ`가 주석의 낱말을 요구하므로, 구현 담당이 문구를 다시 써도 2026-12-11·취소·60분·72분·여유·통합은 남긴다. 이는 숫자만 바꾸고 까닭을 잃는 일을 막기 위한 의도된 고정이다. 문구를 바꿔야 할 이유가 있으면 구현을 멈추고 `## 시험 이의`에 적는다.
- `ⓑ`는 기준선(60)에서도 통과한다. 기준선의 빨강은 `ⓐ`·`ⓒ`가 만든다. 세 검사를 한 파일에 두는 이유는 값·상한·까닭을 한자리에서 보기 위해서다.

## 구현

구현 담당(ses_d9af3c686ffeHTD4bYV3Z4VWUA, deepseek-v4.1-flash)이 2026-12-11T21:20~21:33+09:00에 했다. 시험 파일 `tools/ci/ci-node-timeout.test.mjs`·제품 코드·시험 선택 규칙(`--affected`·통합 단계 목록)은 고치지 않았다.

### 바꾼 것

- `.github/workflows/ci-node.yml:28-32`: `timeout-minutes: 60`을 따옴표 없는 정수 **120**으로 올리고, 바로 위에 4칸 들여쓰기 주석 네 줄을 빈 줄 없이 붙였다(계획 §4.1). 주석은 2026-12-04의 45분→60분 이력을 첫 줄에 남기고, 2026-12-11 실행 48762362265가 60분 상한(60분 18초)에 취소된 것, 전체 범위(`js_all`) 실행이 통합 시험 20개를 모두 돌면 약 72분인 것, 120분은 그 72분에 여유 48분을 더한 값이며 120분을 넘겨야 하면 상한을 더 올리지 않고 통합 시험을 병렬 잡으로 나눈다는 것을 적는다.
- `docs/devops.md:188` `ci-node.yml` 행: §4.3의 한 문장을 서비스·패키지·앱 경로 칸 앞에 더했다. 옛 기록(2026-12-04의 60분 서술)은 그대로다.
- C1 — 잡을 나누지 않아 `ci-node.yml`의 4칸 `timeout-minutes` 줄은 여전히 하나이고 시험 파일은 고치지 않았다. C2 — 네 줄 주석을 `timeout-minutes: 120` 바로 위에 4칸으로 붙였고 여섯 낱말을 유지했다. C3 — 값을 따옴표 없는 정수 `120`으로 썼다.

### 돌린 것

| 명령 | 결과 |
| --- | --- |
| `node --test --test-reporter=tap tools/ci/ci-node-timeout.test.mjs` | **3/3 통과**(`FIXNT ① ⓐ·ⓑ·ⓒ`, 0 실패·0 건너뜀) |
| `node --test tools/ci/ci-node-int-steps.test.mjs tools/ci/brief.test.mjs tools/ci/changes.test.mjs` | **67/67 통과**(0 실패·0 건너뜀) |
| `node tools/ci/check-workflows.mjs` | **통과: 워크플로 26개**(규칙 6 '잡마다 `timeout-minutes`' 유지) |
| `python -I -X utf8 tools/doc-check/check_all.py` | **오류 0, 경고 23**(모두 기존 경고) |
| `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` | 구현 커밋 전에는 `[구성] FIX-ci-node-timeout - 코드 묶음에 impl 커밋이 없다`로 실패(예상). 구현 커밋 뒤 **통과: 묶음 1개, 커밋 4개**(plan 1·test 1·impl 1·review 1, record 0) — 남은 역할은 기록뿐이다 |
| `git diff --check` | 0(공백 오류 없음) |

- **다음 CI가 최종 증거다.** 이 구현은 다음 결합 열차의 `node / node`가 20개 통합 시험을 모두 끝내고 약 72분(120분 미만)에 초록인지로 증명된다. 로컬에서 통합 시험·CI는 돌리지 않았다(계획 §8.1).

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_d9b18ae98ffeDrlMM7VIpSfRdR | deepseek-v4.1-flash | 2026-12-11T20:34+09:00 | 2026-12-11T21:05+09:00 |
| test | ses_d9b07dd44ffeGvD6nfGXIJB0Ag | deepseek-v4.1-flash | 2026-12-11T20:56+09:00 | 2026-12-11T21:08+09:00 |
| review | ses_d9afed4a7ffe4QntUI1qaqpqff | deepseek-v4.1-flash | 2026-12-11T21:09+09:00 | 2026-12-11T21:19+09:00 |
| impl | ses_d9af3c686ffeHTD4bYV3Z4VWUA | deepseek-v4.1-flash | 2026-12-11T21:20+09:00 | 2026-12-11T21:33+09:00 |

- 뒤 역할(test·review·impl·record)은 자기 커밋에서 이 표에 자기 줄을 더한다.
- 기록 담당(세션 `ses_d9ae52115ffeR2K6DpS7emn68g`, deepseek-v4.1-flash, 2026-12-11T21:36+09:00~21:50+09:00)은 roles-check의 표 역할 목록(plan·test·impl·review·verify·doc)에 `record`가 없어 표에 줄을 더하지 않고 이 줄과 `## 기록`으로 남긴다.

## 감독에게

1. **왜 120분인가(추천: 120).** 2026-12-11 실행은 60분 18초에 취소됐고, 같은 단계들의 걸린 시간으로 남은 9개 통합과 7개 빌드를 더하면 약 72분이다. 90분은 여유가 18분뿐이고, 이 실행에서 turbo 단계만 따뜻한 실행보다 23분 더 걸린 전례가 있다. 120분은 2시간 경계로 설명이 쉽고 48분 여유를 둔다. 시간 상한은 실제 실행 시간만 과금되므로 평소 비용을 늘리지 않고, 행 걸림 최악만 2시간으로 묶는다. 180분을 넘기면 잡을 나눈다는 규칙을 시험에 함께 넣었다.
2. **다음 실행이 증명할 것.** 다음 결합 열차의 `node / node`가 20개 통합 시험을 모두 끝내고 약 72분(120분 미만)에 초록이면 이 고침이 맞다. 아직 끝나지 않았던 ops-rt·analytics-ingest·inv-ingest·inv-forensics·trust-reassess·ticket-svc·evidence-collector·web 8개가 실제로 돌아 결과를 남긴다. 그래도 120분에 걸리면 상한을 올리지 말고 통합 시험을 병렬 잡으로 나눈다.
3. **이미지 서명 실패는 외부 장애다.** 같은 실행의 `image / publish` 다섯 건은 이미지를 GHCR에 올린 뒤 `cosign sign`이 `rekor.sigstore.dev … giving up after 4 attempt(s)`로 실패한 것이다. 코드 결함이 아니다. 기록상 초록이 필요하면 **publish 잡만** 다시 돌리고(`gh run rerun 48762362265 --job <잡 ID>`), `--failed`로 취소된 node까지 다시 돌리지 않는다. 다음 열차의 publish가 같은 외부 의존을 다시 시험한다.
4. **추적 ID 확인 부탁.** 커밋 제목의 `(INF-010)`은 지시대로 달았다. 다만 INF-010은 F-09-8의 kind 재가동 줄이고, 이 고침은 ci-node의 시간 예산이다. `docs/BUILD_ORDER.md` F-09-8 행과 갈래 파일은 건드리지 않았고 기록에도 상태를 바꾸지 않는다. CI 운영 ID를 따로 쓰고 싶으면 알려 달라.
5. **범위는 작다.** 바뀌는 것은 `.github/workflows/ci-node.yml`의 상한·주석, 새 정적 시험 `tools/ci/ci-node-timeout.test.mjs`, `docs/devops.md` §3.1 한 문장뿐이다. 제품 코드·시험 선택·통합 단계·캐시는 그대로다.
6. **후속 후보(이번에는 안 함).** 개별 통합 단계에 `timeout-minutes`를 두면 "한 단계가 행 걸려 잡 전체를 120분 채우는" 경우를 더 빨리 끊는다. 다음 열차에서 단계별 실제 시간을 본 뒤 필요하면 별도 묶음으로 다룬다.
7. **기록·열차 순서(추천).** 이 가지에서 R-1023까지 쓴 뒤, 형제 R-1018~R-1022 위로 다시 쌓아 다음 열차를 세우고 한 번 푸시한다. PROGRESS 충돌은 형제 줄을 살리고 R-1023을 맨 위에 두는 것으로 푼다. 기록을 열차 머리에서 다시 쓰는 편이 낫다고 보면 그렇게 해도 된다(§8.2).

## 기록

- **R-1024(2026-12-11, 기록 담당 세션 `ses_d9ae52115ffeR2K6DpS7emn68g`)**: 계획 `3bd51a72c`·시험 `8c13e435c`·시험 리뷰 `161fb7c14`·구현 `fb7592db9`. 계획 §8.2·§9의 R-1023은 계획 시점 값이고, 기록 직전 `node tools/ci/records.mjs --next-r`가 **R-1024**를 골랐다(다른 가지의 R-1023이 먼저 자리를 잡았다).
- **고침**: CI `48762362265`(`9113c7a06`, 2026-12-11)의 `node / node`가 시험 실패가 아니라 `timeout-minutes: 60` 때문에 60분 18초에 취소된 것을, `.github/workflows/ci-node.yml`의 `timeout-minutes: 60`→**120**과 바로 위 4줄 주석(2026-12-04 이력·60분 18초 취소·약 72분·48분 여유·180분 초과 시 통합 시험 병렬 분리)으로 풀었다. `docs/devops.md` §3.1 `ci-node.yml` 행에 같은 값과 까닭을 적었다. 제품 코드·시험 선택 규칙(`--affected`)·통합 단계 목록·캐시는 그대로다.
- **시험**: `FIXNT ① ⓐⓑⓒ` 3/3(기준선 60에서 ⓐ·ⓒ 빨강), 이웃 `tools/ci` 시험 3파일 67/67, `check-workflows` 26, doc-check 오류 0(경고 23, 모두 기존), `git diff --check` 0.
- **게이트(2026-12-11, 기록 커밋 뒤 작업 트리)**: `python -I -X utf8 tools/doc-check/check_all.py` 오류 0, `node tools/ci/records.mjs --check` "기록 표가 맞다", `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` 통과(묶음 1개, 커밋 5개 — plan 1·test 1·review 1·impl 1·record 1), `git diff --check` 출력 없음.
- **바꾼 기록 파일**: `docs/PROGRESS.md`(R-1024를 진행 로그 맨 위에, 가장 아래 R-1020은 `docs/progress-archive.md` §6.19로 옮겨 40,960바이트 이하 유지), 이 계획 파일, `docs/review/consistency-review.md`·`docs/00-summary.md`(`records.mjs`가 채움). `docs/BUILD_ORDER.md`·갈래 파일·F-09-8 상태는 바꾸지 않았다.
- **미실행·넘김**: **다음 결합 열차의 `node / node`는 아직 돌지 않았다.** 그 실행이 통합 시험 20개를 모두 끝내고 약 72분(120분 미만)에 초록이어야 이 고침이 증명된다. 120분에 걸리면 상한을 올리지 말고 통합 시험을 병렬 잡으로 나눈다. 같은 실행의 `image / publish` 다섯 건 실패는 Sigstore Rekor 장애(외부)이고 코드 결함이 아니며, 다음 열차의 publish가 같은 외부 의존을 다시 시험한다.
