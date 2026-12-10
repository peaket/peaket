# 작업 계획: FIX-ci-onsale-window-2026-12-09 — ops-svc 타입 검사가 purchase-svc를 거쳐 @peaket/onsale-window를 못 찾는 의존성 고침

- **무엇**: `develop` CI 실행 48218537297의 `node / node` 잡이 `@peaket/ops-svc#typecheck`에서 멈춘 까닭과 고칠 방향, 시험 목록이다. 제품 코드는 바꾸지 않고 `services/ops-svc/package.json`의 devDependencies에 `@peaket/onsale-window`를 더해 turbo의 `^build`가 그 패키지를 먼저 빌드하게 한다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **바탕**: worktree `D:/ticketpass/.claude/worktrees/fix-ci-onsale-window`, 가지 `fix/ci-onsale-window-2026-12-09`, 기준 `origin/develop` `e7a952e9d`.
- **묶음 ID와 차례**: `FIX-ci-onsale-window-2026-12-09`. **B등급 코드 묶음, 시험 먼저**(계획 → 시험(기준 트리 실패) → 시험 리뷰(고정) → 구현 → 기록, `docs/architecture.md` §8.6). `Batch-Grade`·`Batch-Kind`·`Batch-Order` 없음. B라 구현 리뷰 없음.
- **정본**: `docs/architecture.md` §3.1(서비스 경계)·§8.6(묶음 절차), `docs/devops.md` §4.4(의존성·설치·`workspace:`), [ADR-0442](../../adr/0442-onsale-window-shared-package.md) 결정 1·5(공용 패키지와 turbo `^build` 순서), ADR-0165(내부 패키지는 `workspace:`로만). 관측 기록(정본 아님): [F-11-2-t2](F-11-2-t2.md) `## 실패 확인`의 같은 오류 줄, [CIFIX-mq-2026-12-07](CIFIX-mq-2026-12-07.md)(같은 패키지가 Dockerfile에서 빠져 TS2307이 난 선례), [FIX-f0111s5-ci-2026-12-09](FIX-f0111s5-ci-2026-12-09.md)(바로 앞 CI 고침 묶음).
- **말 풀이**: '타입 검사(typecheck)'는 `tsc --noEmit`으로 타입만 맞춰 보는 것이다. '의존성 그래프'는 package.json의 dependencies·devDependencies로 만든 패키지 사이의 연결이다. 'turbo `^build`'는 그 연결에서 이 패키지가 기대는 패키지의 build를 먼저 돌리라는 규칙이다(`turbo.json`의 `typecheck.dependsOn`). 'devDependencies'는 시험·빌드 도구처럼 운영 이미지에 싣지 않는 의존이다. '`workspace:*`'는 레지스트리 판 대신 이 저장소의 같은 작업 공간 패키지를 쓰라는 표기다. 'TS2307'은 TypeScript가 모듈이나 그 타입 선언을 찾지 못할 때 내는 오류 번호다.

## 1. 목표

1. **CI의 `@peaket/ops-svc#typecheck`가 깨끗한 러너에서도 통과한다.** ops-svc의 시험이 상대 경로로 읽는 purchase-svc 환불 소스가 쓰는 `@peaket/onsale-window`를 ops-svc의 의존성 그래프에 넣어, turbo가 그 `dist`를 먼저 빌드하게 한다. 제품 코드·동작은 바꾸지 않는다.
2. **CI 통합 빌드 줄(`.github/workflows/ci-node.yml` 177행)도 같은 고침으로 덮인다.** 별도 필터를 더하지 않고 `@peaket/ops-svc^...`가 `@peaket/onsale-window#build`를 포함하는지 확인한다.
3. **다음에 같은 선언이 빠지면 정적 시험이 빨개진다.** ops-svc 시험의 상대 경로 사슬이 `@peaket/onsale-window`에 닿는데 ops-svc `devDependencies`에 없으면 실패하는 시험을 둔다.

## 2. 비목표

- `services/ops-svc/src`·`test`·`test-int`의 제품·시험 코드를 바꾸지 않는다. purchase-svc·core-svc·`packages/onsale-window`의 구현·exports·버전을 바꾸지 않는다.
- `tsconfig.json`의 `paths`에 `@peaket/onsale-window`를 더하지 않는다. turbo 그래프는 그대로 모르고 ops-svc의 tsc가 남의 패키지 소스를 자기 프로그램에 넣게 된다(4.4).
- `.github/workflows/ci-node.yml`을 고치지 않는다. 177행에 `--filter=@peaket/onsale-window`를 더하는 안은 4.3에서 다룬다.
- `services/ops-svc/Dockerfile`·`deploy/`·계약(`docs/api/`)·`packages/contracts`·`packages/api-client`·마이그레이션을 바꾸지 않는다.
- F-11-2-t2의 다른 작업, 다른 CI 잡의 실패, ops-svc 시험이 purchase-svc 원본을 상대 경로로 읽는 구조 자체의 개편은 범위 밖이다(11절).
- `skip`·`todo`·`.only`·재시도·고정 대기로 통과시키지 않는다.

## 3. 원인과 증거

### 3.1 CI 실패

- 실행 48218537297(`develop` `e7a952e9d`), 잡 `node / node`. `.github/workflows/ci-node.yml` 63~78행이 `TURBO_SCM_BASE=... pnpm exec turbo run typecheck test build --affected`를 돌렸고, ops-svc가 범위에 들어 `@peaket/ops-svc#typecheck`가 실행됐다.
- 실패한 줄은 정확히 이것이다.

```text
../purchase-svc/src/modules/refund/domain/onsale-deferral.ts(18,8): error TS2307: Cannot find module '@peaket/onsale-window' or its corresponding type declarations.
```

- 오류 경로가 `services/ops-svc` 기준 상대 경로로 찍힌 것은 ops-svc의 `tsc`가 purchase-svc 원본 파일을 자기 컴파일 대상으로 따라갔다는 뜻이다.

### 3.2 import 사슬

- `services/ops-svc/tsconfig.json`의 `include`는 `src`·`test`·`test-int`·`scripts`다. 그래서 `tsc --noEmit`이 시험 파일까지 컴파일한다.
- 사슬은 이렇게 이어진다.
  1. `services/ops-svc/test/cs-cases-intake.test.ts` 8~9행이 `../../purchase-svc/src/modules/refund/adapters/http-compensation-case-notice.js`와 `http-refund-failure-notice.js`를 가져온다.
  2. `services/purchase-svc/src/modules/refund/adapters/http-refund-failure-notice.ts` 8행이 `type { EventRefundFailureNotice }`를 `../domain/event-refund-ports.js`에서 가져온다.
  3. `services/purchase-svc/src/modules/refund/domain/event-refund-ports.ts` 6행이 `./onsale-deferral.js`에서 `OnsaleDeferral`·`OnsaleOpen`·`OnsaleWindow`를 가져온다.
  4. `services/purchase-svc/src/modules/refund/domain/onsale-deferral.ts` 18행이 `@peaket/onsale-window`에서 재수출한다.
- `services/purchase-svc/package.json` 36행은 `@peaket/onsale-window: workspace:*`를 `dependencies`에 둔다. 그래서 pnpm은 `services/purchase-svc/node_modules/@peaket/onsale-window` 링크를 만든다.
- 그러나 `packages/onsale-window/package.json` 7~12행의 `exports`는 `dist/index.d.ts`·`dist/index.js`만 가리킨다(소스 경로 조건 없음). ops-svc의 turbo 그래프가 그 `build`를 돌리지 않아 `dist`가 없으면 TypeScript는 패키지를 찾지 못해 TS2307을 낸다.

### 3.3 turbo가 `@peaket/onsale-window`를 빌드하지 않은 까닭

- `turbo.json`의 `typecheck`는 `dependsOn: ["^build", "^typecheck"]`다. `^build`는 그 패키지의 **선언된** 의존성 그래프에서 build를 먼저 돌린다. 그래프는 package.json의 dependencies·devDependencies로 만든다.
- `services/ops-svc/package.json`의 선언은 dependencies에 `@peaket/contracts`·`@peaket/platform`, devDependencies에 `@peaket/config`·`@peaket/pg-simulator`·`@peaket/shuffle`·`@peaket/validation`뿐이다. `@peaket/onsale-window`가 없다.
- ops-svc는 purchase-svc를 package dependency로 선언하지 않는다. 시험이 상대 경로로 purchase-svc 원본을 읽을 뿐이라 그래프에 purchase-svc와 그 의존성이 들어오지 않는다. 그래서 purchase-svc가 쓰는 `@peaket/onsale-window`의 build도 ops-svc의 `^build`에 없다.
- [ADR-0442](../../adr/0442-onsale-window-shared-package.md) 결정 5는 "새 패키지는 빌드가 서비스보다 먼저 돌도록 turbo의 `^build` 순서를 그대로 쓴다"고 정했다. purchase-svc·core-svc는 `dependencies`에 넣어 그 순서를 얻었고, ops-svc만 선언이 빠져 있었다.
- CI 통합 빌드 줄(177행)도 `pnpm exec turbo run build --filter=@peaket/ops-svc^... ...`라 같은 이유로 그 패키지를 빌드하지 않는다. 지금은 typecheck가 먼저 막아 이 줄까지 못 간다.

### 3.4 왜 지금 드러났나

- `b7079fc41`(2026-12-05, F-07-16-g34, [ADR-0442](../../adr/0442-onsale-window-shared-package.md))이 purchase-svc·core-svc의 도메인 파일을 `@peaket/onsale-window` 재수출로 바꿨다. 그 전에는 `onsale-deferral.ts`가 자기 정의를 갖고 있어 ops-svc의 상대 경로 시험이 공용 패키지에 닿지 않았다.
- F-11-2-t2 시험 담당이 2026-12-08에 같은 오류 줄을 관측하고 "이 묶음과 상관없다. ops-svc 의존 빌드에 그 패키지가 없어서 나는 오류다"라고 적었다([F-11-2-t2](F-11-2-t2.md) `## 실패 확인`, 168행). 그때는 범위 밖으로 남겼다.
- FIX-f0111s5 시험 담당은 로컬에서 `@peaket/onsale-window` `dist`를 먼저 build한 뒤 ops-svc typecheck를 돌려 이 줄을 가렸다([FIX-f0111s5-ci-2026-12-09](FIX-f0111s5-ci-2026-12-09.md) 8절, 189행). 그래서 그 묶음의 로컬 게이트는 초록이었고, 깨끗한 러너와 turbo 캐시에서는 ops-svc 그래프에 `dist`가 없어 CI에서 드러났다.

## 4. 고칠 방향

### 4.1 한 줄

- `services/ops-svc/package.json`의 `devDependencies`에 `"@peaket/onsale-window": "workspace:*"`를 더한다. 알파벳 순서상 `@peaket/config` 다음, `@peaket/pg-simulator` 앞이다.
- `pnpm install`(고정 아님)로 `pnpm-lock.yaml`의 `services/ops-svc` importer에 `link:../../packages/onsale-window` 한 줄을 갱신한다. 그 뒤 `pnpm install --frozen-lockfile`로 선언과 잠금 파일이 맞는지 확인한다. 새 패키지 스냅샷·버전 변경은 없어야 한다.
- 제품 코드·tsconfig·Dockerfile·CI 워크플로는 바꾸지 않는다.

### 4.2 왜 `devDependencies`인가

- ops-svc의 `src`는 `@peaket/onsale-window`를 쓰지 않는다. `test/cs-cases-intake.test.ts`만 상대 경로로 purchase-svc 환불 소스를 읽는다. `tsconfig.build.json`은 `src`만 include하고, Dockerfile은 `pnpm --filter @peaket/ops-svc deploy --prod`라 devDependency는 운영 이미지에 실리지 않는다.
- turbo의 `^build`와 `--filter`는 기본값이 devDependencies를 포함한다(`--filter-prod`가 devDependencies를 빼는 옵션이다). 그래서 typecheck·test·통합 build가 선언 하나로 같이 고쳐진다.
- `dependencies`에 넣어도 동작은 하지만, 런타임에 쓰지 않는 패키지를 운영 의존으로 넓히고 "왜 런타임 의존인가"를 설명해야 한다. 시험만 쓰므로 dev가 맞다.

### 4.3 CI 통합 빌드 줄은 고치지 않는다

- 63~78행의 `turbo run typecheck test build --affected`와 177행의 `turbo run build --filter=@peaket/ops-svc^... ...`는 둘 다 turbo 필터·그래프를 쓴다. `@peaket/ops-svc^...`는 "ops-svc의 의존(자신 제외)"이고 기본값이 devDependencies를 포함한다. devDep 하나로 두 줄이 함께 덮인다.
- 177행에 `--filter=@peaket/onsale-window`를 더하는 안은 통합 빌드만 고치고, 실제로 실패한 63~78행의 typecheck는 그대로 둔다. 63~78행에 또 더하면 같은 사실을 두 곳에 적게 되고, 로컬 `pnpm exec turbo run typecheck --filter=@peaket/ops-svc`는 여전히 깨진다. 그래서 선언 한 곳이 낫다.
- 구현 담당은 `pnpm exec turbo run build --filter=@peaket/ops-svc^... --filter=@peaket/payment-svc^... --filter=@peaket/admission-ctrl^... --filter=@peaket/pg-simulator --dry=json`으로 작업 목록에 `@peaket/onsale-window#build`가 있는지 확인한다. 없으면 계획과 다른 turbo 동작이므로 더 고치지 말고 감독에게 알린다.

### 4.4 다른 안

- **tsconfig `paths` 매핑**: `@peaket/onsale-window`를 `../../packages/onsale-window/src/index.ts`로 매핑하면 `dist` 없이 타입은 풀린다. 그러나 turbo 그래프는 여전히 그 패키지를 모르고, ops-svc의 tsc가 남의 패키지 소스를 자기 프로그램에 넣는다. ADR-0442 결정 5의 `^build` 순서와 어긋나므로 쓰지 않는다.
- **purchase-svc를 ops-svc의 package dependency로 선언**: 서비스끼리 패키지 의존을 만드는 큰 변경이고 서비스 경계 규칙과 맞지 않는다. 쓰지 않는다.
- **CI에만 explicit filter**: 4.3의 까닭으로 쓰지 않는다.

## 5. 시험 목록

이름 앞에 `FIXCIOW`와 세부 번호를 단다. 장부 기능이 아니라 `trace-check --ids` 대상이 아니다. 단언 값은 이 계획과 저장소 파일에서 가져온다. `skip`·`retry`·고정 대기 없음. `node --test`만 쓰고 `node_modules`·`dist`·Docker에 기대지 않는다.

| ID | 파일 | 층 | 지킬 것 | 기준 트리 |
| --- | --- | --- | --- | --- |
| `FIXCIOW ①` | `tools/ci/check-workspace-protocol.test.mjs` | `node --test` | ㉮ `services/ops-svc/test/cs-cases-intake.test.ts`가 purchase-svc 환불 어댑터(`http-refund-failure-notice.js`)를 상대 경로로 가져온다 ㉯ 그 어댑터 → `event-refund-ports` → `onsale-deferral` → `@peaket/onsale-window` 사슬이 남아 있다 ㉰ `services/ops-svc/package.json`의 `devDependencies['@peaket/onsale-window']`가 정확히 `workspace:*`다 | 실패: ㉰가 `undefined`(㉮㉯ 통과). 기존 13개는 통과 |
| 기존 | `tools/ci/check-workspace-protocol.test.mjs` 13개 | `node --test` | `workspace:` 표기·`npm:` 별칭·overrides·`pnpm-workspace.yaml` 검사가 그대로 통과 | 통과. 고친 트리도 통과 |
| 기존 | `services/ops-svc/test/cs-cases-intake.test.ts` | Vitest 단위 | 사슬의 실제 호출부가 `@peaket/onsale-window` `dist`가 있을 때 통과 | dist를 먼저 build하면 통과. CI typecheck 실패가 이 사슬의 증거 |

- **왜 `check-workspace-protocol.test.mjs`인가**: 이 파일을 먼저 읽었다. 그 검사는 `workspace:` 표기만 보고 "선언이 아예 빠진" 의존은 대상이 아니다. 그래도 이 파일에는 저장소 자체를 돌리는 시험(33행)이 이미 있고 package.json 의존 선언을 다루는 가장 가까운 검사라, 저장소 수준 단언 하나를 여기에 더한다. `onsale-window-shared.test.mjs`에 두면 패키지 소비처와 한 곳에 모이지만, 이번에 지킬 것은 "의존 선언"이라 이 파일이 더 맞다.
- **시험 모양**: `readFileSync`를 `node:fs` import에 더하고, `repoRoot` 기준으로 ㉮~㉰를 읽는다. ㉮~㉯는 사슬이 남아 있는지 보는 정규식 단언이고, ㉰가 이번 고침의 단언이다. ㉮~㉯가 먼저라 사슬이 바뀌면 "왜 이 의존이 필요한가"를 다시 보라는 메시지로 실패한다.
- **기준 트리 실패**: ㉰ `assert.equal(devDependencies?.['@peaket/onsale-window'], 'workspace:*')`가 `undefined`로 실패한다. 이때 ㉮~㉯는 통과해야 한다. 실패 수 1, 통과 13이다.
- **이 시험이 증명하지 않는 것**: turbo 그래프가 실제로 그 패키지를 빌드하는지는 시험이 아니라 7절의 `--dry=json`과 `typecheck` 게이트가 본다. 정적 시험은 선언이 다시 빠지는 회귀만 막는다.

## 6. 손댈 파일

- **시험 담당(시험 파일만)**: `tools/ci/check-workspace-protocol.test.mjs`(`FIXCIOW ①` 하나. 기존 13개 단언은 고치지 않는다).
- **구현 담당**: `services/ops-svc/package.json`(`devDependencies` 한 줄), `pnpm-lock.yaml`(`pnpm install`이 만든 `services/ops-svc` importer의 link 한 줄).
- **고치지 않는 곳**: `services/ops-svc/src`·`test`·`test-int`, `services/purchase-svc`, `services/core-svc`, `packages/onsale-window`, `services/ops-svc/tsconfig*.json`, `services/ops-svc/Dockerfile`, `.github/workflows/ci-node.yml`, `deploy/`, 계약 생성물, 이 계획 밖 문서.

## 7. 차례와 게이트

| 차례 | 하는 일 | 남기는 곳 |
| --- | --- | --- |
| 1. 계획 | 이 파일. 시험·제품 코드·설정은 고치지 않는다. | 이 파일, `docs(plan)` |
| 2. 시험 | `FIXCIOW ①`을 쓰고 기준 트리 실패를 `## 8. 실패 확인`에 적는다. | `test(...)`, `## 8` |
| 3. 시험 리뷰 | 시험을 쓰지 않은 새 세션이 계획·diff·기준 실패를 보고 `### 시험 리뷰`에 판정. B라 구현 리뷰 없음. | `docs(review)`, `## 9` |
| 4. 구현 | 6절 구현 파일만 고치고 고정 시험 통과. 시험 파일은 고치지 않는다. | `fix(...)`, `## 시험 결과` |
| 5. 기록 | 감독이 `docs/PROGRESS.md`·갈래 기록·R 번호를 정해 기록 커밋. | `docs(records)` |

게이트 명령(각 역할 커밋 뒤, 저장소 뿌리):

```bash
node --test tools/ci/check-workspace-protocol.test.mjs
pnpm install
pnpm install --frozen-lockfile
pnpm exec turbo run typecheck --filter=@peaket/ops-svc --dry=json
pnpm exec turbo run typecheck --filter=@peaket/ops-svc
pnpm --filter @peaket/ops-svc test test/cs-cases-intake.test.ts
pnpm lint
python -X utf8 tools/doc-check/check_all.py
node tools/ci/roles-check.mjs --base origin/develop --head fix/ci-onsale-window-2026-12-09
node --test tools/ci/dockerfile-workspace-deps.test.mjs
```

- `pnpm install --frozen-lockfile`은 `pnpm install`이 만든 잠금 파일이 선언과 정확히 맞는지 보는 게이트다. 잠금 파일을 손으로 고치지 않는다.
- `turbo run typecheck --filter=@peaket/ops-svc --dry=json`의 작업 목록에 `@peaket/onsale-window#build`가 있어야 한다. 이 줄이 이번 고침이 turbo 그래프에 닿았는지 보는 직접 증거다. `dist`가 이미 있는 PC에서는 `typecheck`만으로는 회귀가 가려질 수 있으므로 dry-run을 함께 본다.
- `pnpm exec turbo run typecheck --filter=@peaket/ops-svc`는 `^build`가 `@peaket/onsale-window`를 빌드한 뒤 `tsc --noEmit`을 돌린다. CI의 63~78행과 같은 그래프다.
- `pnpm --filter @peaket/ops-svc test test/cs-cases-intake.test.ts`는 사슬의 실제 호출부가 `dist`와 함께 도는지 보는 보조 게이트다.
- `roles-check`는 계획만 있을 때 `[구성]` 실패가 정상이다(시험·리뷰·구현 커밋이 아직 없다). 시험·리뷰·구현이 쌓인 뒤 초록을 본다. `Batch-Grade`가 없어 A 구현 리뷰 검사는 돌지 않는다.
- `dockerfile-workspace-deps.test.mjs`는 이번 devDependency가 Dockerfile COPY·build를 요구하지 않는지 보는 보조 게이트다. 그 검사는 운영 `dependencies`만 대조하고 devDependencies는 보지 않는다(파일 머리 주석 7행).

## 8. 실패 확인

시험 담당이 기준 트리(계획 커밋 `628e18ca2` + 이 시험 커밋)에서 아래를 돌린 결과다. 출력은 붙이지 않는다.

| 명령 | 결과 |
| --- | --- |
| `node --test tools/ci/check-workspace-protocol.test.mjs` | 14개 중 1개 실패(13 통과). `FIXCIOW ①`만 실패: ㉰ `devDependencies["@peaket/onsale-window"]`가 `undefined`(기대 `'workspace:*'`), ㉮㉯는 통과 |
| `node --check tools/ci/check-workspace-protocol.test.mjs` | 통과(exit 0) |
| `eslint tools/ci/check-workspace-protocol.test.mjs` | 통과(exit 0). 이 worktree에는 `node_modules`가 없어 `D:/ticketpass`의 ESLint 10.13.0과 뿌리 `eslint.config.mjs`로 돌렸다 |
| `python -X utf8 tools/doc-check/check_all.py` | 통과(오류 0, 경고 19 — 모두 이번 변경 밖의 기존 경고) |

- `pnpm exec turbo run typecheck --filter=@peaket/ops-svc --dry=json`과 typecheck는 시험 담당이 돌리지 않았다. 이 worktree에 `node_modules`가 없고 `pnpm install`은 의존 선언·잠금 파일을 만드는 구현 담당 몫이라 시험 커밋에 섞지 않았다. typecheck 실패의 오라클은 CI 실행 48218537297의 로그이고, dry-run은 구현 담당이 7절 게이트에서 채운다.
- 계획 담당이 2026-12-09 이 worktree에서 `node --test tools/ci/check-workspace-protocol.test.mjs`를 돌려 **13개 모두 통과**를 확인했다. 위 14개는 시험 담당이 `FIXCIOW ①`을 더한 뒤의 수다.

## 9. 리뷰

### 계획 자체 점검

- **오류 줄과 사슬**: CI 로그의 `onsale-deferral.ts(18,8)`과 저장소의 4단 사슬(ops 시험 8~9행 → 어댑터 8행 → ports 6행 → deferral 18행)을 줄 번호로 맞췄다. `tsconfig.json`의 `include`에 `test`가 있어 tsc가 시험을 컴파일하는 것도 확인했다.
- **고침이 최소**: package.json devDependencies 한 줄과 `pnpm install`이 만드는 잠금 파일 importer 한 줄뿐이다. 제품 코드·tsconfig·Dockerfile·CI yml을 건드리지 않는다.
- **devDependency 선택**: ops-svc `src`는 이 패키지를 쓰지 않고 `tsconfig.build.json`은 `src`만, Dockerfile은 `deploy --prod`라 운영 이미지에 실리지 않는다. turbo `^build`·`--filter` 기본값이 devDependencies를 포함하므로 typecheck·test·통합 build가 한 선언으로 덮인다.
- **통합 빌드 줄**: 177행의 `@peaket/ops-svc^...`가 devDependency를 포함하므로 별도 필터가 필요 없다고 판단했다. 구현 때 dry-run으로 `@peaket/onsale-window#build`를 확인하고, 없으면 멈추고 감독에게 올린다.
- **시험**: `check-workspace-protocol.test.mjs`를 먼저 읽고 이유를 적었다. 시험은 `dist`·`node_modules` 없이 돌고, ㉮~㉯로 사슬을, ㉰로 선언을 본다. 기준 트리에서 ㉰만 실패한다.
- **범위 밖**: F-11-2-t2의 다른 작업, 다른 CI 잡, 상대 경로 가져오기 구조 개편, Dockerfile·배포 값·계약을 2절·11절에 적었다.

### 시험 리뷰

- **받은 것**: 계획 커밋 `628e18ca2`, 시험 커밋 `8b23f7e09`(계획 §8·담당 표 갱신 + `tools/ci/check-workspace-protocol.test.mjs` 46줄 추가·1줄 수정), `git show --stat 8b23f7e09`, `git diff 628e18ca2..8b23f7e09 -- tools/ci/check-workspace-protocol.test.mjs`, 계획 §3(원인·사슬)·§4(`FIXCIOW ①`)·§5(시험 목록)·§8(실패 확인)·§11(감독에게), `peaket-test-antipatterns`. 이 세션은 시험을 쓰지 않았다.
- **명령과 결과**(2026-12-09, 이 worktree, Windows, Node 24):

| 명령 | 결과 |
| --- | --- |
| `node --test tools/ci/check-workspace-protocol.test.mjs` | 14개 중 13 통과, 1 실패. `FIXCIOW ①`만 실패: ㉰ `devDependencies["@peaket/onsale-window"]`가 `undefined`(기대 `'workspace:*'`). ㉮㉯는 통과. §8 기록과 같다 |
| `node --check tools/ci/check-workspace-protocol.test.mjs` | 통과(exit 0) |
| `node node_modules/eslint/bin/eslint.js --config eslint.config.mjs .claude/worktrees/fix-ci-onsale-window/tools/ci/check-workspace-protocol.test.mjs`(`D:/ticketpass`) | 통과(exit 0). worktree에 `node_modules`가 없어 뿌리 설정을 `--config`로 명시해야 했다 |
| `python -X utf8 tools/doc-check/check_all.py` | 오류 0, 경고 19 — §8 기록과 같다 |

- **diff 확인**: 시험 커밋은 `tools/ci/check-workspace-protocol.test.mjs`의 import 한 줄(`readFileSync`)과 새 시험 하나만 더했다. 기존 13개 시험 본문·단언은 바뀌지 않았다. `skip`·`only`·`todo`·`retry`·고정 대기·`as any`·`as unknown as` 없음.

| ID | 심각도 | 위치 | 내용 | 판정 |
| --- | --- | --- | --- | --- |
| — | — | — | 발견 없음 | — |

**확인했으나 문제 없음**

- **㉮㉯가 실제 파일을 읽는다**: `services/ops-svc/test/cs-cases-intake.test.ts` 9행의 `../../purchase-svc/src/modules/refund/adapters/http-refund-failure-notice.js` 상대 경로, `http-refund-failure-notice.ts` 8행 → `event-refund-ports.ts` 6행 → `onsale-deferral.ts` 18행의 `@peaket/onsale-window` 재수출을 각각 읽어 정규식으로 맞춘다. 사슬 파일을 지우거나 import를 바꾸면 ㉮㉯가 먼저 실패해 "왜 이 의존이 필요한가"를 다시 보게 한다. 주석만으로 통과할 만큼 느슨하지 않고, 각 정규식이 실제 `from '...'` 문장과 일치한다.
- **㉰가 이번 고침의 단언이다**: `services/ops-svc/package.json`의 `devDependencies["@peaket/onsale-window"]`를 `assert.equal`로 정확히 `'workspace:*'`와 비교한다. `dependencies`로 옮기거나 `workspace:^`로 적거나 값을 지우면 실패한다. 기준 트리에서 `undefined`로만 실패하는 것을 직접 확인했다.
- **거짓 통과 경로가 없다**: 정규식이 모두 모듈 지정자(`from '...'`)에 붙어 있고, ㉰는 JSON 파싱 뒤 정확한 값 비교다. 넓은 `@peaket/` 패턴으로 무엇이든 통과시키는 단언은 없다. 사슬이 사라지면 ㉮㉯가, 선언이 틀리면 ㉰가 빨개진다.
- **기존 13개 보존**: diff는 import 한 줄과 새 시험 추가뿐이다. 기존 시험의 기대값·skip·재시도를 약하게 바꾸지 않았다.
- **층과 게이트**: 이 시험은 `tools-check.yml` 32행 `node --test "tools/ci/*.test.mjs"`가 돈다. 계획 §5·§11 3이 "정적 시험은 보조 가드이고 실제 회귀 게이트는 `node / node`의 typecheck"라고 밝혀, 이 시험을 유일한 게이트로 오해하지 않게 했다.
- **기준 기록**: §8의 14/13/1, ㉰ `undefined`, ㉮㉯ 통과, doc-check 0/19가 이 세션의 실행과 같다. `node_modules`가 없다는 설명도 사실이고, ESLint 통과도 뿌리 설정을 명시하면 재현된다. turbo typecheck·dry-run을 시험 담당이 돌리지 않은 이유도 적혀 있다.

**판정: 시험 고정.** 발견 없음. 구현 담당은 계획 §6대로 `services/ops-svc/package.json`의 devDependencies와 `pnpm-lock.yaml` importer만 고치고 시험 파일은 건드리지 않는다.

## 시험 결과

구현 담당이 2026-12-09 이 worktree(`fix/ci-onsale-window-2026-12-09`, 기준 시험 고정 `05f0e1e8`)에서 계획 §7 게이트를 돌린 결과다. 출력 전문은 붙이지 않는다.

- **의존 선언**: `services/ops-svc/package.json`의 `devDependencies`에 `"@peaket/onsale-window": "workspace:*"`를 더했다. 알파벳 순서상 `@peaket/config` 다음, `@peaket/pg-simulator` 앞이다. `dependencies`·`tsconfig`·Dockerfile·CI 워크플로는 건드리지 않았다.
- **잠금 파일**: `corepack pnpm install`이 `pnpm-lock.yaml`의 `services/ops-svc` importer에 `@peaket/onsale-window`(specifier `workspace:*`, version `link:../../packages/onsale-window`) 세 줄만 더했다(빈 줄 포함). 다른 importer·패키지 버전·스냅샷 변경은 없다. 공용 저장소 `D:\.pnpm-store\v11`을 써서 내려받기 0건(`reused 1024`)이었고 1분 25초 걸렸다.
- **고정 설치**: `corepack pnpm install --frozen-lockfile`은 `Lockfile is up to date, resolution step is skipped`로 통과했다(160ms).

| 명령 | 결과 |
| --- | --- |
| `node --test tools/ci/check-workspace-protocol.test.mjs` | 14개 모두 통과(실패 0). 기준 트리에서 ㉰가 `undefined`로 실패하던 `FIXCIOW ①`이 이제 통과한다 |
| `corepack pnpm exec turbo run typecheck --filter=@peaket/ops-svc --dry=json` | 작업 15개. 목록에 `@peaket/onsale-window#build`(과 `#typecheck`)가 있다. 계획 4.3대로 별도 CI 필터를 더할 필요가 없다 |
| `corepack pnpm exec turbo run typecheck --filter=@peaket/ops-svc` | 13개 작업 모두 성공(캐시 12, 실행 1 — `@peaket/ops-svc:typecheck`의 `tsc --noEmit`), 24.7초. CI 로그의 TS2307이 재현되지 않는다 |
| `corepack pnpm --filter @peaket/ops-svc test test/cs-cases-intake.test.ts` | 1개 파일·5개 시험 통과(64.9초). 사슬의 실제 호출부가 `dist`와 함께 돈다 |
| `node --test tools/ci/dockerfile-workspace-deps.test.mjs` | 2개 모두 통과. devDependency라 Dockerfile COPY·build 요구가 없다 |
| `corepack pnpm lint` | 통과(exit 0) |
| `python -X utf8 tools/doc-check/check_all.py` | 오류 0, 경고 19(모두 이번 변경 밖의 기존 경고) |
| `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` | 구현 커밋을 쌓은 뒤 통과: `통과: 묶음 1개, 커밋 4개`(plan 1·test 1·impl 1·review 1). B 묶음이라 구현 리뷰 검사는 돌지 않는다 |

## 10. 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_da709751bffeLZnEVNtHcd9BPt | deepseek-v4.1-flash | 2026-12-09T13:08+09:00 | 2026-12-09T13:22+09:00 |
| test | ses_da6fb4292ffecYHJM6FqLyeU73 | deepseek-v4.1-flash | 2026-12-09T13:12+09:00 | 2026-12-09T13:23+09:00 |
| review | ses_da6f5bc51ffe0xRkKC6ekK1a7V | deepseek-v4.1-flash | 2026-12-09T13:23+09:00 | 2026-12-09T13:27+09:00 |
| impl | ses_da6ef7ee2ffe1bQEge4a0vbOWX | deepseek-v4.1-flash | 2026-12-09T13:27+09:00 | 2026-12-09T13:42+09:00 |

- 뒤 역할(test·review·impl)은 시작할 때 자기 줄을 더한다. 기록(`record`)은 표에 넣지 않는다. 시험·리뷰·구현은 다른 세션이어야 하고 리뷰 담당은 시험을 쓰지 않는다.

## 11. 감독에게

1. **devDependency로 둔다**: 시험만 상대 경로로 닿으므로 devDependencies가 맞다. turbo `^build`·`--filter` 기본값이 devDependencies를 포함해 CI typecheck와 통합 build가 함께 고쳐진다. `dependencies`로 옮기면 동작은 같지만 운영 의존 표면이 넓어진다.
2. **CI 워크플로는 고치지 않는다**: 177행에 `--filter=@peaket/onsale-window`를 더하지 않는다. 구현 때 dry-run에 `@peaket/onsale-window#build`가 없으면 계획과 다른 turbo 동작이므로 임의로 필터를 더하지 말고 감독에게 알린다.
3. **시험은 tools-check 잡에서 돈다**: `FIXCIOW ①`은 `tools/ci/*.test.mjs`라 `tools-check` 잡이 돌린다. 실제 회귀를 막는 직접 게이트는 `node / node`의 typecheck다. 정적 시험은 선언이 다시 빠지는 것을 막는 보조 가드다.
4. **Dockerfile은 그대로**: ops-svc Dockerfile은 이미 devDependencies의 `@peaket/shuffle`·`@peaket/validation`·`@peaket/pg-simulator`를 COPY하지 않고 같은 `--filter @peaket/ops-svc...` 설치를 한다. 운영 빌드는 `tsconfig.build.json`(`src`만)과 `deploy --prod`라 이번 devDependency도 이미지에 실리지 않는다. 최종 확인은 CI `image` 잡이다.
5. **잠금 파일**: `pnpm install` 뒤 `pnpm-lock.yaml` 변경은 `services/ops-svc` importer의 `@peaket/onsale-window` link 한 줄이어야 한다. 다른 importer·버전 변경이 보이면 다른 세션의 변경이 섞인 것이니 스테이징에서 빼고 감독에게 알린다.
6. **범위 밖**: F-11-2-t2의 다른 오류·작업, 다른 CI 잡, ops-svc 시험이 purchase-svc 원본을 상대 경로로 읽는 구조 개편은 하지 않는다. 그 구조는 CLAUDE.md '큰 그림' 끝 줄에 적힌 기존 부채이고, 이번에는 그 부채가 공용 패키지에 닿는 한 곳만 선언으로 잇는다.
