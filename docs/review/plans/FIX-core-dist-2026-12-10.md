# 작업 계획: FIX-core-dist-2026-12-10 — core-svc 통합 시험의 `buildDist`가 같은 `dist`를 동시에 빌드하지 않게 잠금·신선도 스탬프를 둔다

- **무엇**: `develop` CI 48429491810(`dad12dfc2`)의 `core-svc test:integration`이 `search-bat166.int.test.ts` A5에서 아이 `dist/main.js`가 준비 전에 끝나며 `SyntaxError: … does not provide an export named 'InternalNotifyTicketController'`로 실패했다. 일곱 통합 시험이 워커마다 `buildDist()`를 불러 같은 `dist`에 tsc가 동시에 쓰는 경쟁으로 본다. `buildDist()`에 **프로세스 간 잠금**과 **신선도 스탬프**를 넣어 tsc를 실행당 한 번만 돌리고, 성공한 빌드만 스탬프로 인정한다. 제품 코드는 바꾸지 않는다.
- **바탕·차례**: `D:/ticketpass/.claude/worktrees/fix-core-dist`, 가지 `fix/core-dist-2026-12-10`, 기준 `origin/develop` `dad12dfc2`(R-991 기록). 시험만 묶음(`Batch-Kind: test-only`)이라 계획 → 시험 → 시험 리뷰 → 기록이고 구현·`Batch-Grade`·`Batch-Order`는 없다([`docs/architecture.md`](../../architecture.md) §8.6). 기록은 **R-998**.
- **정본**: [`docs/architecture.md`](../../architecture.md) §8.6, `tools/ci/roles-check.mjs`, `turbo.json`의 `build.outputs`, `services/core-svc/vitest.integration.config.mjs`, `services/core-svc/tsconfig.build.json`.
- **말 풀이**: '경쟁'은 두 프로세스가 같은 파일을 동시에 써 반쯤 쓴 파일을 읽는 상황, '잠금'은 한 번에 하나만 들어가는 표지, '신선도 스탬프'는 마지막 성공 빌드의 소스 상태를 적은 파일, 'tsbuildinfo'는 TypeScript의 빌드 메모다.

## 1. 목표

1. **동시 빌드 경쟁을 없앤다.** 워커가 몇 개든 `dist`에 쓰는 tsc는 한 번에 하나만 돈다. 나머지는 잠금을 기다렸다가 먼저 끝난 빌드의 스탬프가 지금 소스와 맞으면 건너뛴다.
2. **낡은 출력을 신뢰하지 않는다.** 스탬프가 없거나 `dist/main.js`가 없거나, `src`의 최신 `.ts` 수정 시각·개수와 `tsconfig.build.json` 수정 시각이 스탬프 값과 다르면 빌드하고, tsbuildinfo가 있으면 지워 전체 출력을 다시 낸다.
3. **성공한 빌드만 신선하다.** 빌드 전에 스탬프를 지우고 tsc 성공 뒤에만 원자적으로 쓴다. 실패하면 다음 호출이 다시 시도하고, 잠금은 `finally`에서 푼다.
4. **A5를 초록으로 만든다.** 잠금 빌드 뒤에만 아이가 뜨므로, export가 마지막 줄인 파일을 반쯤 쓴 상태로 자식이 읽을 수 없다. `search-bat166` A5와 `buildDist` 사용 시험 여섯이 같은 보호를 받는다.

## 2. 비목표

- **`dist`를 통째로 지우지 않는다.** 각 워커가 먼저 지우면 다른 아이가 읽는 파일이 사라져 경쟁이 더 나빠진다. 현재 출력만 덮어쓰고 사라진 옛 파일은 남긴다(import되지 않아 무해).
- `fileParallelism: false`로 직렬화하지 않는다. core 통합 시험이 이미 약 19분이라 CI 시간이 크게 늘어난다.
- 시험마다 `dist`를 복사해 따로 쓰는 방식(경로·아이 환경 전달이 모든 시험에 번짐)은 쓰지 않는다.
- 제품 `src/`, `package.json` build, turbo·Vitest 설정, 워크플로, 계약·생성물은 고치지 않는다. `skip`·`only`·`retry`·`todo`·고정 대기 없음.

## 3. 근거

- **CI**: 48429491810(`dad12dfc2`)의 `core-svc test:integration`이 `search-bat166.int.test.ts` A5에서 실패했다. 아이 `dist/main.js`가 `/ready` 전에 끝나고 `SyntaxError: … does not provide an export named 'InternalNotifyTicketController'`가 남았다. R-991 첫 실행과 같은 SHA 재실행이 **같은 지점**에서 실패했으니 흔들림이 아니다.
- **경쟁 구조**: 소스 `internal-notify-ticket.controller.ts:26`은 클래스를 내보내고 로컬 `dist/...:67`도 `export { InternalNotifyTicketController };`를 갖는다. 이 줄은 **파일의 마지막 코드 줄**이다. tsc는 파일을 비운 뒤 쓰므로 다른 tsc가 같은 순간 다시 쓰면 자식이 마지막 줄 없이 읽을 수 있다. `vitest.integration.config.mjs:19`는 `fileParallelism`을 끄지 않고(Vitest 기본은 파일 병렬), `media-support.ts:16`의 `let built`는 한 프로세스에서만 유효하다. `buildDist()` 사용처 일곱 통합 시험 파일(`startup-db-role`, `image-worker`, `review-image-worker`, `sale-eligibility`, `search-bat166`, `seatmap-editor`, `seatmap-save`)이 모두 아이를 띄우기 전에 같은 `SERVICE_DIR/dist`에 쓴다.
- **캐시 가설도 함께 막는다**: `turbo.json`의 `build.outputs`에 `dist/**`가 있어 캐시가 `dist`를 복원할 수 있고 `*.tsbuildinfo`는 `.gitignore:34`로 무시된다. 그 출력이 낡았거나 tsbuildinfo가 남으면 tsc가 최신으로 착각한다. 잠금 안에서 tsbuildinfo를 지우고 tsc를 돌리면 캐시 출력이 있어도 현재 소스를 전체 다시 내고, 스탬프는 성공 뒤에만 써서 "낡은 `dist` + 새 스탬프"가 생기지 않는다. 로컬의 재빌드 관찰은 경쟁을 배제하지 못한다.

## 4. 고칠 코드

`media-support.ts`에 도우미를 더한다. 시험은 `serviceDir`(임시 폴더)와 가짜 `build`를 넘겨 실제 `dist` 없이 잠금·스탬프를 본다.

```ts
export interface DistBuildOptions { serviceDir?: string; build?: () => void; lockWaitMs?: number; staleLockMs?: number }
export function ensureDistBuilt(options?: DistBuildOptions): 'built' | 'fresh';
```

- **잠금**: `${serviceDir}/node_modules/.cache/peaket-core-svc-build.lock/`을 `mkdirSync`로 원자 생성한다. `dist` 밖이라 Turbo가 캐시에 싣지 않고, `node_modules`는 CI에서 매번 새로 깔린다. `EEXIST`면 `owner.json`(`{ pid, at }`)을 읽어 pid가 죽었거나(`process.kill(pid,0)`이 `ESRCH`; `EPERM`은 생존) 10분보다 오래됐으면 지우고 다시 잡는다. 아니면 `Atomics.wait`로 100ms씩 동기 대기(Windows·Linux 공통). 120초를 넘기면 잠금 경로를 담은 오류를 던지고, 잠금은 `finally`에서 푼다.
- **스탬프와 판정**: `${serviceDir}/dist/.build-stamp`(JSON)에 `src` 아래 `.ts`의 최신 `mtimeMs`·파일 수와 `tsconfig.build.json`의 `mtimeMs`를 적는다. 복원 도구가 mtime을 바꿔도 적힌 값과 지금 값을 비교하므로 캐시에 속지 않는다. `dist/main.js`가 있고 값이 같으면 `'fresh'`, 아니면 스탬프를 먼저 지우고 tsbuildinfo가 있으면 지우고 `build()` 뒤 `writeFileSync(tmp)`→`renameSync`로 스탬프를 쓰고 `'built'`. tsc가 던지면 스탬프 없이 던진다.
- **`buildDist`**: 기존 `let built`는 그대로 두고 `ensureDistBuilt()`를 부른다. 기존 오류 문구(`core-svc 빌드 실패: …`)·tsc 인자·`cwd`·stdio는 그대로다. `dist` 삭제, `fileParallelism: false`, `package.json` build·Vitest 설정 변경, 제품 코드의 잠금, 스탬프의 소스 내용 해시(매 시험 `src` 전체 읽기 비용)는 하지 않는다.

## 5. 시험 계획

`services/core-svc/test-int/media-support.int.test.ts`(새) 하나에 `FIXCD ①`~`③`을 둔다. 통합 설정이 `*.int.test.ts`만 모으므로 이 이름을 쓰고, 실제 `dist` 대신 `mkdtemp` 임시 폴더에서 돈다.

| ID | 지킬 것 | 기준 트리 |
| --- | --- | --- |
| `FIXCD ①` | 낡은 `dist/main.js`·낡은 스탬프·tsbuildinfo를 둔 임시 폴더에서 가짜 `build`를 부른다. build는 그때 tsbuildinfo가 없음을 확인하고 새 `main.js`를 쓴다. `'built'` + 스탬프가 지금 값과 같고, 다시 부르면 `'fresh'`·build 1회 | `ensureDistBuilt` 없음 → `expected undefined to be 'function'` |
| `FIXCD ②` | 임시 폴더에서 `node` 자식 둘을 동시에 띄워 각자 준비 파일을 쓴 뒤 `ensureDistBuilt`를 부른다. 가짜 build는 시작 줄을 남기고 두 준비 파일(최대 5초) 뒤 300ms 더 머물고 끝 줄을 남긴다. 시작 줄 1개, `'built'`/`'fresh'` 하나씩, 끝 코드 0 | 같음 |
| `FIXCD ③` | 가짜 build가 던지면 던지고 스탬프가 없다. 성공 build로 다시 부르면 `'built'`·스탬프 생김, 잠금이 남지 않아 멈추지 않는다 | 같음 |

- ②는 **진짜 OS 프로세스 둘**이다. `node`가 Node 24 타입 지우기로 `media-support.ts`를 직접 import하고(필요하면 `--experimental-strip-types`), `spawn(process.execPath, ['-e', …])`로 셸 없이 띄운다. 준비 파일 대기는 가짜 build가 잠금을 쥐는 시간을 만드는 장치이지 고정 대기가 아니다.
- 실제 게이트는 A5다. ①~③은 단위를 빠르게 지키고 A5는 자식이 실제 컨트롤러를 읽는 끝을 지킨다. 시험 담당은 새 파일만 먼저 넣어 기준 실패를 `## 8`에 적은 뒤 `media-support.ts`를 고쳐 ①②③을 통과시키고, 두 파일을 한 시험 커밋으로 낸다.

## 6. 손댈 파일

| 역할 | 파일 | 바꿀 것 |
| --- | --- | --- |
| 계획 | `docs/review/plans/FIX-core-dist-2026-12-10.md` | 이 문서만 |
| 시험 | `services/core-svc/test-int/media-support.int.test.ts`(새) | `FIXCD ①`~`③` |
| 시험 | `services/core-svc/test-int/media-support.ts` | `ensureDistBuilt`·잠금·스탬프, `buildDist` 얇게 |
| 리뷰·기록 | 같은 계획 파일 / 기록 문서 | `### 시험 리뷰` / R-998 |

- 이 작업 폴더에는 `node_modules`가 없다. 시험 담당이 `corepack pnpm install --frozen-lockfile`로 설치한다(잠금 파일 불변). `media-support.ts`는 `test-int/` 아래라 roles-check가 시험 파일로 본다.

## 7. 차례와 게이트

계획(`docs(plan)`) → 시험(`test(core)`, 기준 실패 기록 → 고침) → 시험 리뷰(`docs(review)`) → 기록(`docs(records)`). 게이트(각 역할 커밋 뒤, 저장소 뿌리):

```bash
corepack pnpm install --frozen-lockfile
pnpm --filter @peaket/core-svc test:integration test-int/media-support.int.test.ts
pnpm --filter @peaket/core-svc test:integration test-int/search-bat166.int.test.ts
pnpm --filter @peaket/core-svc test:integration test-int/startup-db-role.int.test.ts
pnpm exec turbo run typecheck --filter=@peaket/core-svc
pnpm lint
python -X utf8 tools/doc-check/check_all.py
node tools/ci/roles-check.mjs --base origin/develop --head HEAD
```

- **focused**: 기준 3 실패 → 고친 뒤 3 통과. Docker 불필요.
- **A5**: 실제 PostgreSQL 18, 약 9분. Docker가 없으면 건너뛰지 않고 실패한다. 이 시험 통과가 끝 판정이다.
- **나머지**: `startup-db-role` 우선, 나머지 다섯은 가능한 범위에서. 시간이 되면 전체(약 19분). 못 돌린 시험은 `## 8`에 이름·까닭.
- **검사**: typecheck는 `test-int`까지 보고, lint·doc-check(오류 0)·roles-check(계획만일 때 `[구성]` 실패는 정상, 시험·리뷰 뒤 초록)를 돌린다.

## 8. 실패 확인

계획 담당은 `node_modules`가 없어 실행하지 못했다. 시험 담당이 2026-12-10 `corepack pnpm install --frozen-lockfile` 뒤 채웠다.

| 검사 | 결과 | 근거 |
| --- | --- | --- |
| CI 48429491810 `core-svc test:integration` | A5 실패, `does not provide an export named 'InternalNotifyTicketController'`; 같은 SHA 재실행도 같은 지점 | 3절 |
| focused(기준 트리, `ensureDistBuilt` 없음) | 3 실패(640ms): ①·③은 `TypeError: … ensureDistBuilt … is not a function`, ②는 자식 둘 다 code 1 같은 `TypeError` | 2026-12-10 10:44 |
| focused(기준 트리, 프로세스 안 표시만 둔 임시 구현) | 3 실패(0.58s): ① `expected true to be false`(tsbuildinfo 잔존), ② **`expected [ 'start', 'start' ] to have a length of 1 but got 2`**(두 OS 프로세스가 각자 빌드), ③ `expected false to be true`(성공 빌드 뒤에도 스탬프 없음) | 2026-12-10 11:01 |
| focused(고친 뒤) | 3 통과(1.0~1.1s): ① `built`→`fresh`·빌드 1회, ② 시작 줄 1·`built`/`fresh` 하나씩, ③ 실패 뒤 스탬프 없음·잠금 없음·다음 호출 `built` | 2026-12-10 11:01 |
| A5(고친 뒤) | 10 통과(101.51s). 실제 tsc가 `dist`를 만들고 스탬프를 쓴 뒤 `dist/main.js`가 `/ready` 200까지 떴다 | 2026-12-10 10:46 |
| 나머지 사용처 | `startup-db-role`·`image-worker`·`review-image-worker`·`sale-eligibility`·`seatmap-editor`·`seatmap-save` 함께 109 통과(176.26s) | 2026-12-10 10:48 |
| 전체 통합 시험 | 로컬에서 시도했으나 한 번에 31개 컨테이너가 떠 준비 단계가 시간 초과(여러 파일 `skipped`, `image-worker`·`review-image-worker` 등 실패)해 11:00경 중단. 로컬 Docker 자원 한계라 판정 근거로 쓰지 않는다 | 2026-12-10 11:00 |
| typecheck·lint·doc-check | typecheck 통과(11 tasks, 14.9s), lint 통과(exit 0), doc-check 오류 0(경고 26, 기존) | 2026-12-10 |

- **기준 실패 해석**: `ensureDistBuilt`가 없을 때는 세 시험이 첫 단언에서 멈춘다. 프로세스 안 `built` 표시만 둔 임시 구현에서는 ②가 OS 프로세스 둘을 막지 못해 가짜 빌드가 **두 번** 시작됐고(①은 tsbuildinfo를 지우지 않아 잔존, ③은 스탬프를 쓰지 않아 없음), 이것이 CI의 `dist` 경쟁을 그대로 재현한다. `skip`·`only`·`retry`·고정 대기 없이 잠금·스탬프만으로 3 통과로 바뀌었다.
- **RV-01·RV-02 반영(2026-12-10 11:49)**: 낡은 잠금 정리를 `renameSync(lockPath, 고유 trash)`로 원자화하고, 새 `FIXCD ④`가 죽은 pid의 낡은 잠금에서 OS 자식 둘을 20회 반복(회당 자식 2개) 맞붙였다. `owner.json`이 없는 잠금은 폴더 mtime이 `staleMs`와 유예 2초 가운데 큰 값보다 오래됐을 때만 낡음으로 보고(`FIXCD ⑦`), 죽은 pid(`⑤`)·10분 경과(`⑥`)와 나란히 시험에 드러냈다. ①은 끝에 `dist/main.js`를 지워 `built`·빌드 2회를 단언한다. focused 7 통과(13.07s), A5 10 통과(33.26s, 스탬프를 지워 실제 tsc 강제). 자세한 수치는 `### 시험 리뷰` 아래 `#### 리뷰 반영`.
- **RV-03 반영(2026-12-10 12:40)**: 낡은 잠금 rename 뒤 owner token을 다시 대조해 다르면 되돌리고, acquire·tsc 직전에 내 token을 재확인한다. ④는 결정적 seam 10회 × 10회 연속(100 trial)으로 이중 빌드 0, focused 7 통과(16.16s), A5 10 통과(64.48s, 실제 tsc). 자세한 수치는 `#### 리뷰 반영(RV-03)`.
- **열린 질문 1(잠금 120초 vs hookTimeout)**: A5(101.51s 전체, tsc 포함)와 나머지 6파일(176.26s 전체)에서 잠금 대기가 120초에 가까운 파일이 없어 `beforeAll` 한도를 올리지 않았다. 6파일은 A5가 만든 신선한 스탬프를 보아 실제 대기는 ②의 가짜 빌드로만 확인했다.
- **열린 질문 2(CI 체크아웃 mtime)**: 체크아웃마다 `src` mtime이 새로 찍히므로 스탬프가 없거나 달라 실행당 전체 빌드가 한 번 돈다. 이 비용은 계획대로 받아들인다(잠금 뒤 tsc 1회).
- **열린 질문 3(Node 24 타입 지우기)**: Node v24.18.0에서 ②의 자식이 `media-support.ts`를 **플래그 없이** `import()`했고 정상 동작했다(`--experimental-strip-types` 불필요). 자식은 셸 없이 `spawn(process.execPath, ['--input-type=module', '-e', …])`로 띄웠다.

## 9. 리뷰

### 계획 자체 점검

- 잠금이 스탬프 확인·tsbuildinfo 삭제·tsc·스탬프 쓰기를 모두 감싸고 `finally`에서 풀린다. 스탬프는 빌드 전에 지우고 성공 뒤에만 쓴다.
- `dist` 삭제를 주 해법에서 뺐고(다른 아이가 읽는 파일이 사라지는 새 경쟁), `fileParallelism: false`는 약 19분 직렬화라 채택하지 않는다. 시험은 실제 `dist`를 건드리지 않고, ②는 OS 프로세스 둘로 확인한다.

### 시험 리뷰

- 받은 것: 계획 커밋 `19b9dfb34`, 시험 커밋 `b2c0f28b5`, `git diff origin/develop...HEAD`, `## 8. 실패 확인`, `peaket-test-antipatterns`. 이 작업 폴더에는 시험 담당이 설치한 `node_modules`가 있었고(Node v24.18.0, pnpm 12.16.0), 리뷰는 그 위에서 돌렸다.
- 확인한 것: ①~③이 실제 `ensureDistBuilt`·잠금·스탬프를 지나는가, ②가 진짜 OS 자식 둘인가, 잠금의 `mkdirSync` 원자성·`owner.json`·`finally` 해제·죽은 pid/10분 낡음 정리, `dist` 삭제 없음, `skip`·`only`·`retry`·고정 대기·`as any`·`as unknown as` 없음, 기존 시험 약화 없음, 변경 범위가 계획과 `test-int` 둘뿐인가. 정상 길(새 잠금)과 단일 프로세스의 낡음 판정(죽은 pid·10분 경과·`owner.json` 없음·대기 상한·손상 스탬프·`main.js` 없음)은 임시 스크립트로도 확인했고 설계대로였다.

**실행 결과**(2026-12-10, 이 작업 폴더)

| 명령 | 결과 |
| --- | --- |
| `pnpm --filter @peaket/core-svc test:integration test-int/media-support.int.test.ts` | **3 통과**(2.00s). ① 낡은 스탬프→`built`→`fresh`·빌드 1회, ② 시작 줄 1·`built`/`fresh` 하나씩, ③ 실패 뒤 스탬프·잠금 없음·다음 호출 `built` |
| `pnpm --filter @peaket/core-svc test:integration test-int/search-bat166.int.test.ts` | **10 통과**(60.80s). `dist/.build-stamp`를 지워 실제 tsc 빌드를 강제했고, 스탬프가 11:16:59에 새로 쓰인 뒤 `/ready` 200까지 갔다 |
| `pnpm exec turbo run typecheck --filter=@peaket/core-svc --force` | **11 통과**(11, 캐시 0, 22.24s) |
| `pnpm lint` | **통과**(끝 코드 0) |
| `python -X utf8 tools/doc-check/check_all.py` | **오류 0, 경고 26**(모두 기존) |
| `node --check`(두 시험 파일) | **0** |
| `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` | 리뷰 전: `[차례]`·`[구성]` review 없음(예상). 리뷰 커밋 뒤 다시 본다 |

- 전체 core 통합(약 19분)은 이번에도 돌리지 않았다. 로컬 Docker 자원 한계로 시험 담당이 중단한 기록(`## 8`)이 있고, 이번 리뷰는 focused 3 + A5 + 정적 검사로 닫는다. 시험 담당이 함께 돌린 여섯 파일 109 통과(176.26s)는 기록으로 받아들였다. A5는 Docker 잠금 `fix-core-dist-2026-12-10`을 잡고 돌린 뒤 놓았다.
- `git diff --name-only origin/develop...HEAD`는 계획 파일·`services/core-svc/test-int/media-support.ts`·`services/core-svc/test-int/media-support.int.test.ts` 셋뿐이다. 제품 코드는 바뀌지 않았다. 새 시험에 `skip`·`only`·`retry`·`todo`가 없고, `as any`·`as unknown as`도 없다. ②의 300ms는 결과를 기다리는 고정 대기가 아니라 가짜 빌드가 잠금을 쥐는 시간을 늘려 경쟁 창을 넓히는 값이다. 기존 일곱 `buildDist` 사용처의 단언은 바뀌지 않았다.
- 잠금의 정상 길(새 잠금)은 확인했다: ②가 OS 자식 둘을 맞붙여 한 번만 빌드하고, ③이 실패 뒤 `finally`로 풀어 다음 호출이 다시 빌드한다. `dist/main.js`가 없으면 다시 빌드하는 코드도 있다. 다만 아래 두 곳이 시험에 없다.

**발견: RV-01(중간)·RV-02(낮음). 판정은 시험 고칠 것.**

| ID | 위치 | 문제 | 근거 | 고칠 것 |
| --- | --- | --- | --- | --- |
| RV-01 (중간) | `services/core-svc/test-int/media-support.ts:118~133`(`owner.json` 쓰기와 낡음 판정 뒤 `rmSync`), `services/core-svc/test-int/media-support.int.test.ts` ② | 낡은 잠금을 걷어내는 길이 '읽고→지우고→다시 `mkdir`'이라 원자적이지 않다. 두 대기가 같은 낡은 잠금을 동시에 보면 한쪽이 다른 쪽이 방금 만든 새 잠금을 지울 수 있다. 그러면 둘 다 tsc에 들어가(계획 1의 '한 번에 하나' 위반) 같은 `dist`를 동시에 쓰고, `owner.json` ENOENT·`rmSync` EPERM으로 자식이 실패한다. FIXCD ②는 **새 잠금**만 보므로 이 길을 지나지 않는다 | 임시 폴더에 죽은 pid(`999999`)의 `owner.json`을 둔 낡은 잠금을 만들고, `media-support.ts`를 import한 OS 자식 둘을 준비 파일 장벽으로 맞붙여 100번 돌렸다(2026-12-10, Windows). 6번은 `start`가 둘(trials 19·26·60·61·75·96, 둘 다 `built`), 6번은 자식 실패(1·48·50·59·79·97; `ENOENT … owner.json` 또는 `EPERM … peaket-core-svc-build.lock`)이고 그중 trial 97은 둘 다 실패(starts 0)였다. 같은 check-then-remove 경쟁이라 Linux에서도 같은 이중 진입이 가능하고 오류 코드만 다르다. 낡은 잠금이 실제로 생기는 길은 워커가 tsc 도중에 죽는 때이고, 그때 대기하던 워커들이 이 경쟁을 한다 | 낡음 정리를 `renameSync(lockPath, 고유한-trash)`로 원자적으로 가져온 뒤 그 trash만 지우고 다시 `mkdir`을 시도한다(`ENOENT`/`EPERM`이면 다른 쪽이 가져간 것으로 보고 100ms 뒤 다시). 새 잠금을 `rmSync(lockPath)`로 지우는 문장은 없앤다. 시험은 죽은 pid의 낡은 잠금에서 자식 둘을 맞붙여 `start` 1·자식 오류 0·`built`/`fresh` 하나씩을 본다(`staleLockMs`를 작게 넘긴다). |
| RV-02 (낮음) | `services/core-svc/test-int/media-support.int.test.ts` ①, `services/core-svc/test-int/media-support.ts:167`(`existsSync(dist/main.js)`) | 계획 2의 '`dist/main.js`가 없으면 빌드'가 시험에 없다. ①은 낡은 `main.js`만 두고 지우지 않는다. `existsSync` 줄을 지운 구현도 ①②③을 통과한다 | ①의 fixture는 항상 `dist/main.js`를 만든다. 코드는 `existsSync`로 막지만, 그 줄을 지워도 ①~③의 단언은 모두 같다(가짜 빌드를 한 번 더 부르는 경로가 없다) | ① 끝에 `rmSync(dist/main.js)` 뒤 다시 불러 `built`·빌드 2회를 단언하거나 작은 시험 하나를 더한다. |

- **판정: 시험 고칠 것 — RV-01(중간) 1, RV-02(낮음) 1. 시험 고정 아님.** RV-01은 이 묶음의 목표(워커가 몇 개든 tsc 한 번)를 낡은 잠금 복구에서 깨고, 그 경로가 시험에 없어 초록불로 덮인다. 기록 전에 고친다. RV-02도 같은 시험 커밋에서 함께 채운다. **기록(R-998)은 고친 뒤 새 시험 리뷰가 끝난 다음이다.**
- **고친 뒤 다시 볼 것**: focused 3 + 새 낡은 잠금 시험(자식 둘) + A5. A5는 `dist/.build-stamp`를 지워 실제 tsc를 강제하고, Docker 잠금을 잡은 채 돈다. 정적 검사(typecheck·lint·doc-check)와 `roles-check`도 새 커밋에서 다시 본다.
- **A5/정적 검사**: 위 표가 이번 리뷰의 실제 결과다. A5 10/10과 focused 3/3은 RV-01과 별개로 통과했다. 전체 core 통합은 자원 때문에 돌리지 못했고, 시험 담당의 여섯 파일 109 통과 기록을 근거로 남긴다.

#### 리뷰 반영

RV-01(중간)·RV-02(낮음)을 시험만 고쳐 반영했다(2026-12-10 11:49). 리뷰 판정 문구는 그대로 두고 결과만 덧붙인다.

- **RV-01**: `media-support.ts`의 낡은 잠금 정리를 `reapStaleLock`으로 뺐다. `renameSync(lockPath, 고유 trash)`에 **성공한 쪽만** 그 trash를 지우고, 낡은 잠금을 `rmSync(lockPath)`로 지우는 문장은 없앴다. rename이 `ENOENT`/`EPERM`이면 다른 쪽이 먼저 가져갔거나 아직 쓰는 중으로 보고 100ms 기다린 뒤 `mkdir`부터 다시 시도한다. trash 삭제는 best effort라 `ENOENT`/`EPERM`이면 고유 trash를 남겨 두고 100ms 뒤 `mkdir`을 다시 시도한다. 걷기를 시도한 뒤 상한을 넘었으면 잠금 오류로 멈춰 무한 대기하지 않는다. 정상 해제(`finally`)는 자기 token이 적힌 잠금만 지운다. 새 `FIXCD ④`는 죽은 pid(`999999`)의 낡은 잠금에서 OS 자식 둘을 준비 파일 진입 장벽으로 맞붙이고, 가짜 빌드는 두 준비 파일 뒤 300ms를 더 쥔다. 20회 반복(회당 OS 자식 2개)해 `start` 1·자식 오류 0·`built`/`fresh` 하나씩을 매번 단언했다. RV-03에서 이 ④를 결정적 seam 10회로 바꿨다.
- **owner.json 없는 잠금의 유예(추가 보강)**: `owner.json`을 쓰기 전의 짧은 창에서 새 잠금을 빼앗지 않도록 `OWNERLESS_GRACE_MS = 2_000`을 두고, owner.json이 없을 때는 잠금 폴더 mtime이 `Math.max(staleLockMs, 2초)`보다 오래됐을 때만 낡음으로 본다. `FIXCD ⑤`는 죽은 pid(시각 최근), `⑥`은 살아 있는 pid+11분 전 기록, `⑦`은 owner.json 없음(fresh는 `staleLockMs: 0`·250ms 대기에서 걷지 않고 build 0, 11분 전 mtime은 걷음)을 각각 단언한다. 유예를 잠시 빼면 ⑦이 “즉시 걷음”으로 실패하는 것도 확인했다.
- **RV-01 재현 확인**: 고친 시험을 잠시 옛 `rmSync(lockPath)` 구현에 붙여 돌리자 trial 13/20에서 자식 B가 `Error: EPERM … peaket-core-svc-build.lock`(reapStaleLock의 `rmSync`)로 죽었다. 그때 실행에서는 고친 구현도 통과했지만, 재리뷰가 6회 중 1회(trial 18/20) 이중 빌드(RV-03)를 찾았다. 아래 `#### 리뷰 반영(RV-03)`에서 결정적 seam으로 덮었다.
- **RV-02**: `FIXCD ①` 끝에 `dist/main.js`를 지우고 다시 불러 `built`·빌드 2회를 단언한다. `existsSync(dist/main.js)` 줄을 지운 구현은 이제 ①에서 실패한다.
- **실행 수치**(2026-12-10, 이 작업 폴더): focused `media-support.int.test.ts` **7 통과**(13.07s, ④ 20회 반복 포함) · A5 `search-bat166.int.test.ts` **10 통과**(33.26s, `dist/.build-stamp`를 지워 실제 tsc를 강제하고 스탬프가 다시 쓰인 뒤 `/ready` 200) · typecheck **11/11**(6.06s) · lint **통과** · doc-check **오류 0, 경고 26**(기존) · `node --check` 두 파일 **0** · `git diff --check` **0**. Docker 컨테이너 `fix-core-dist-2026-12-10`은 A5 뒤 남지 않았고 잠금도 남지 않았다.
- **안 지킨 것 없음**: RV 반영 시험에도 `skip`·`only`·`retry`·`todo`·고정 대기가 없다. 준비 파일 대기와 ⑦의 250ms 대기는 조건·상한을 보는 값이고, 300ms는 가짜 빌드가 잠금을 쥐는 시간을 늘려 경쟁 창을 넓히는 값이다. 기존 ②③과 일곱 `buildDist` 사용처의 단언은 바뀌지 않았다.

#### 다시 보기(RV-01·RV-02·RV-03)

- 받은 것: 시험 커밋 `425f5858a`, `git diff 94edba8e8..425f5858a`(계획·`media-support.ts`·`media-support.int.test.ts`), 앞 `### 시험 리뷰`와 `#### 리뷰 반영`. 작업 트리의 시험·소스는 고치지 않고, 검출력은 임시 사본에서만 봤다(끝나고 지웠고 `git status`는 깨끗하다).
- **RV-02 닫힘**: `FIXCD ①` 끝의 `dist/main.js` 삭제→`built`·빌드 2회 단언을 확인했다. `existsSync(join(serviceDir, 'dist', 'main.js'))` 줄을 지운 임시 사본에서 ①이 `expected 'fresh' to be 'built'`로 실패했다. 이제 ①이 그 조건을 지킨다.
- **RV-01 코드·검출력 확인(부분 닫힘)**:
  - `reapStaleLock`이 `renameSync(lockPath, 고유 trash)`에 성공한 쪽만 trash를 지운다. 낡은 잠금을 `rmSync(lockPath)`로 지우는 문장은 없고(정상 해제 `releaseLock`의 token 확인만 남는다), rename `ENOENT`/`EPERM`은 100ms 뒤 `mkdir` 재시도, 걷기 뒤 상한 확인이 있다. `owner.json` 없음은 mtime이 `Math.max(staleLockMs, 2초)`보다 오래됐을 때만 낡음이다. ⑤~⑦이 이 갈래를 지킨다.
  - 옛 `rmSync(lockPath)`로 되돌린 임시 사본에서 ④가 **trial 11/20**에 `['start','start']`(빌드 2회)로 실패했다. `Math.max` 유예를 뺀 임시 사본에서 ⑦이 `expected [Function] to throw an error`로 실패했다. 시험 담당의 검출력 주장은 재현됐다.
- **새 RV-03(중간) 잔여 경쟁**: 고친 구현도 ④를 반복해서 통과하지 못했다. `-t RV-01`로 ④만 반복하니 **1회차 trial 18/20에서 `['start','start']`로 실패**했고, 이어 5회는 통과했다(총 6회 중 1회 실패). A5·focused 7 한 번은 통과했지만, 이 실패는 테스트가 잡은 실제 이중 빌드다.
  - 원인: `lockIsStale`의 읽기와 `renameSync` 사이에 다른 프로세스가 낡은 잠금을 걷고 새 잠금을 만들면, 늦은 쪽의 rename이 **그 새 잠금**을 trash로 옮겨 지운다. rename은 '그 순간의 경로'를 원자적으로 옮길 뿐 '내가 읽은 낡은 잠금'을 옮긴다는 보장이 없다. 두 프로세스가 각자 `built`가 된다. ④의 20회는 이 창을 확률적으로만 덮고, 계획의 '20회×20번'과 달리 코드의 `TRIALS`는 20이다. 앞 `#### 리뷰 반영`의 '고친 구현에서는 반복 실행에도 통과'도 이번 6회 중 1회 실패와 맞지 않는다.
  - 고칠 것: rename 뒤 trash의 `owner.json`을 다시 읽어 내가 판단한 낡은 owner와 다르면(살아 있는 pid·최근 `at`) trash를 지우지 말고 `lockPath`로 되돌리거나(경로가 비었을 때) 아무 것도 빌드하지 않고 다시 시도한다. 더 강하게는 `O_EXCL` claim·generation을 두고 acquire도 owner token을 다시 확인한다. ④가 결정적으로 재현되도록 테스트 전용 지연/seam을 두고, `TRIALS`를 20으로 둘지 400으로 늘릴지 계획과 코드를 맞춘다.
- **실행 수치**(2026-12-10, 이 작업 폴더): focused `media-support.int.test.ts` **7 통과**(13.11s, ④ 20회) — 한 번의 실행이고, 위 ④ 반복 실패가 있다. A5 `search-bat166.int.test.ts` **10 통과**(49.81s, `dist/.build-stamp`를 지워 실제 tsc를 강제하고 스탬프가 11:54:10에 새로 쓰인 뒤 `/ready` 200). typecheck **11/11**(캐시 0, 24.08s), `pnpm lint` **0**, doc-check **오류 0·경고 26**(기존), `node --check` 두 파일 **0**, `git diff --check` **0**. Docker 잠금 `fix-core-dist-2026-12-10`은 A5 뒤 놓았고 `who docker`는 비어 있다.
- **범위**: `git diff --name-only origin/develop...HEAD` = 계획 + `test-int` 두 파일. 제품 코드 0. 새 시험에 `skip`·`only`·`retry`·`todo`·`as any`·`as unknown as`가 없다. ④의 300ms는 가짜 빌드가 잠금을 쥐는 시간, ⑦의 250ms는 상한을 보는 값이고, 결과를 기다리는 고정 대기가 아니다. 기존 ②③·일곱 사용처의 단언은 바뀌지 않았다.
- **판정: 시험 고칠 것 — RV-02 닫힘, RV-01 부분 닫힘, 새 RV-03(중간). 시험 재고정 아님.** ④를 반복해서 통과시키는 것이 완료 조건이고 지금은 6회 중 1회 실패한다. RV-03을 고친 뒤 ④를 20회×20회(또는 결정적 seam)로 확인하고, A5·정적 검사를 다시 돌린 뒤 새 리뷰를 받는다. 기록(R-998)은 그 뒤다.

#### 리뷰 반영(RV-03)

RV-03(중간)을 시험 도우미와 시험만 고쳐 반영했다(2026-12-10 12:43). 리뷰 판정 문구는 그대로 두고 결과만 덧붙인다.

- **rename 뒤 token 재확인·복원**: `owner.json`의 고유 `token`을 낡음 판정 때 함께 읽어(`staleOwnerToken`, owner.json이 없으면 null) `reapStaleLock`에 넘긴다. rename 뒤 trash의 `owner.json` token을 다시 읽고, 옮긴 잠금이 그때 판단한 낡은 token과 다르거나 더 이상 낡음이 아니면(그 사이 새 소유자) trash를 지우지 않고 `lockPath`로 되돌린다. 되돌리기 rename이 `EEXIST`/`ENOENT`/`EPERM`이면 다른 쪽이 이미 잡은 것으로 보고 아무것도 빌드하지 않고 100ms 뒤 `mkdir`부터 재시도한다.
- **acquire·tsc 직전 재확인**: `mkdir` 뒤 owner.json을 쓰고 그 token을 다시 읽어 내 것이 아니면 잠금을 풀고 재시도한다. 스탬프·tsbuildinfo를 지운 뒤 tsc 직전에도 `readOwnerToken`으로 내 token인지 확인하고, 아니면 빌드하지 않고 잠금을 풀고 다시 잡는다. 정상 해제는 자기 token일 때만 지우고, owner.json 없음의 2초 유예는 그대로다.
- **결정적 ④ seam**: `DistBuildHooks`(`beforeReap`·`afterAcquire`·`onStaleMismatch`)를 두고 ④가 역할을 나눈다. 'late'는 낡음 판정 직후 rename 전에 멈추고, 'winner'가 먼저 낡은 잠금을 걷어 새 잠금·owner.json을 만든 뒤 신호를 준다. late의 rename이 그 새 잠금을 trash로 옮기면 token 대조가 이를 잡아 되돌린다. 매 trial마다 `onStaleMismatch` 표식이 실제로 찍혔는지 함께 단언한다. 회당 seam trial 10번이고, 이 시험을 **10회 연속** 돌려 100 trial 모두 `start` 1·자식 오류 0·`built`/`fresh` 하나씩이었다.
- **검출력**: token 대조·복원을 잠시 뺀 임시 구현에서 ④가 **trial 1/10**에 `['start','start']`로 실패했다. Windows에서 새 디렉터리 rename이 간헐 `EPERM`이 나와(초기 trial 4/10) seam이 헛도는 것도 확인해, rename `EPERM`은 같은 원자 이동을 최대 2회 더 시도한 뒤 실패하면 `mkdir` 재시도로 돌아가게 했다. 이동 뒤 token 대조가 있으므로 새 잠금을 잡아도 되돌린다.
- **실행 수치**(2026-12-10, 이 작업 폴더): focused `media-support.int.test.ts` **7 통과**(16.16s, ④ 결정적 seam 10회 포함, 이 시험을 10회 연속 실행해도 모두 통과) · A5 `search-bat166.int.test.ts` **10 통과**(64.48s, `dist/.build-stamp`를 지워 실제 tsc를 강제하고 스탬프가 다시 쓰인 뒤 `/ready` 200. 같은 트리에서 12:32 실행은 271s로 느려져 SR-T13 시간 단언 2개가 실패했고, 곧바로 다시 돌린 12:36 실행은 10/10이었다) · typecheck **11/11**(35.9s) · lint **통과** · doc-check **오류 0, 경고 26**(기존) · `node --check` 두 파일 **0** · `git diff --check` **0**. Docker 컨테이너 `fix-core-dist-2026-12-10`은 A5 뒤 남지 않았고 잠금도 남지 않았다.
- **TRIALS 정합**: 계획의 옛 “20회 × 20번” 표현은 실제 시험에 맞춰 “회당 seam trial 10번, 10회 연속”으로 고쳤다. ④의 `TRIALS`는 10이다.

#### 다시 보기(RV-03)

- 받은 것: 시험 커밋 `d1730fa7a`, `git diff 45ea01e9d..d1730fa7a`(계획·`media-support.ts`·`media-support.int.test.ts`), 앞 `### 시험 리뷰`·`#### 리뷰 반영(RV-03)`. 시험·소스는 고치지 않았고, 임시 사본은 끝나고 지웠다(`git status` 깨끗).
- **token 재확인·복원**: `staleOwnerToken`이 낡음 판정 때 owner token(owner.json이 없으면 null)을 함께 돌려주고, `reapStaleLock`이 rename 뒤 trash의 `readOwnerToken`·`staleOwnerToken`으로 다시 대조한다. 다르거나 더 이상 낡음이 아니면 `onStaleMismatch`를 부르고 trash를 `lockPath`로 되돌리며, 되돌리기 `EEXIST`/`ENOENT`/`EPERM`이면 빌드하지 않고 100ms 뒤 `mkdir`부터 재시도한다. rename `EPERM`은 최대 3회(2회 더) 시도하고, 그래도 실패하면 `mkdir` 재시도로 돌아간다. 낡은 잠금을 `rmSync(lockPath)`로 지우는 문장은 없다.
- **acquire·tsc 직전 재확인**: `mkdir` 뒤 owner.json을 쓰고 token을 다시 읽어 내 것이 아니면 `releaseLock`(자기 token만) 후 재시도한다. 스탬프·tsbuildinfo 삭제 뒤 tsc 직전에도 `readOwnerToken(lockPath) === token`을 확인하고, 아니면 `finally`로 풀고 다시 잡는다. 정상 해제는 자기 token만 지우고, owner.json 없음 2초 유예는 그대로다.
- **결정적 ④ seam**: `beforeReap`은 late가 낡음 판정 뒤 rename 전에 멈추고 winner가 새 잠금을 만든 뒤 풀리게 하고, `afterAcquire`는 winner가 새 잠금을 만들었음을 알리며, `onStaleMismatch`는 late가 실제로 새 소유자를 확인해 되돌렸음을 표시한다. ④는 매 trial마다 mismatch 표식이 있는지 단언하므로 seam이 헛돌면 실패한다. `TRIALS = 10`이고, 이 시험을 `-t RV-01`로 **10회 연속** 돌려 100 trial 모두 `start` 1·자식 오류 0·`built`/`fresh` 하나씩인 것을 확인했다(127.83s).
- **검출력**: token 대조·복원 블록만 뺀 임시 사본(`tmp-rerev3-no-token`)에서 ④가 **trial 1/10**에 `['start','start']`로 실패했다(852ms). token 대조·복원이 실제로 이 경쟁을 막는다. 임시 사본은 지웠다.
- **계획 문구**: 옛 “20회×20번”은 `## 8`·`#### 리뷰 반영`에서 “20회 반복(회당 자식 2개)”, 새 ④는 “회당 10 trial × 10회 연속(100 trial)”으로 고쳐졌다. 앞 리뷰 인용의 “20회×20번”은 옛 주장을 가리키는 기록으로 남는다. “고친 구현에서 반복 실행에도 통과”도 “재리뷰가 6회 중 1회(trial 18/20) 이중 빌드를 찾았다”로 정정됐다. RV-02(`main.js` 없음) 단언은 그대로다(① 152행).
- **A5/271초 SR-T13**: A5 `search-bat166.int.test.ts` **10 통과**(77.59s, `.build-stamp` 삭제로 실제 tsc 강제, 스탬프 12:52:44, Docker 잠금 `fix-core-dist-2026-12-10` 잡고 놓음). 기록의 12:32 271초 실행에서 SR-T13 R166-1 두 시험의 `held < busy/2` 시간 단언이 실패했고, 12:36 64초 재실행은 10/10, 내 77.59초 실행도 10/10이었다. 271초는 같은 트리·같은 코드에서 4배 느린 실행이라 Docker/CPU 부하가 `held`(pool acquire→release) 측정을 늘린 환경 지연으로 판단한다. 코드 실패가 아니고, 이 묶음이 바꾼 잠금·스탬프와 무관한 기존 시간 기반 시험이다. 새 지적(RV-04)으로 올리지 않는다.
- **정적 검사**: focused `media-support.int.test.ts` **7 통과**(16.86s), typecheck **11/11**(캐시 0, 16.29s), `pnpm lint` **0**, doc-check **오류 0·경고 26**(기존), `node --check` 두 파일 **0**, `git diff --check` **0**. Docker `who` 비어 있음.
- **범위·안티패턴**: `git diff --name-only origin/develop...HEAD` = 계획 + `test-int` 두 파일, 제품 코드 0. 두 파일에 `skip`·`only`·`retry`·`todo`·`as any`·`as unknown as` 없음. `hooks` seam은 `buildDist`가 넘기지 않고 ④만 쓴다. ④의 300ms는 가짜 빌드가 잠금을 쥐는 시간, ⑦의 250ms는 상한을 보는 값이고, 결과를 기다리는 고정 대기가 아니다. 기존 ②③·일곱 사용처 단언은 그대로다.
- **판정: 시험 재고정.** RV-03의 잔여 경쟁은 token 대조·복원과 acquire·tsc 직전 재확인으로 닫혔고, ④가 결정적 seam으로 100 trial을 통과하며, token 대조·복원을 뺀 사본은 trial 1/10에 실패한다. RV-02도 닫혀 있고 RV-04 없음. 기록(R-998)으로 간다.

## 기록

- **R-998(기록 담당, 2026-12-10)**: `docs/PROGRESS.md` 진행 로그 맨 위에 R-998을 남겼다. 계획 `19b9dfb34` → 시험(`b2c0f28b5`, 기준 실패 기록) → 시험 리뷰(`94edba8e8`) → 리뷰 반영(`425f5858a`·`d1730fa7a`) → 다시 보기(`45ea01e9d`·`f6a4d6d85`) → 기록 순서다. 고친 것은 시험용 `services/core-svc/test-int/media-support.ts`의 `ensureDistBuilt`(프로세스 간 잠금·`dist/.build-stamp` 신선도·성공 뒤에만 스탬프)와 `services/core-svc/test-int/media-support.int.test.ts`의 `FIXCD ①`~`⑦`뿐이고 제품 코드는 0이다. focused 7/7, A5 `search-bat166` 10/10, 나머지 `buildDist` 사용처 여섯 109/109, typecheck·lint·doc-check 통과. RV-01·RV-02·RV-03 닫힘(④ 결정적 seam 100 trial 이중 빌드 0). 정합 표·요약의 R-998 행은 두 번째 열차의 기록 단계가 넣는다(이 커밋은 `docs/review/consistency-review.md`·`docs/00-summary.md`를 건드리지 않는다).
- **남은 것(2026-12-10)**: 전체 core 통합(약 19분, 31 컨테이너)은 로컬 Docker 자원 한계로 돌리지 못했다(준비 단계 시간 초과, 여러 파일 `skipped`). A5·focused·나머지 사용처로 닫고 **전체 통합은 CI 최종 게이트**로 남긴다. 이 기록 커밋은 문서만 고쳐 제품 코드·계약·릴리스 범위는 그대로이고, `docs/BUILD_ORDER.md` 기능 행은 더하지 않는다(시험만 묶음).

## 10. 열차 메모

- 이 고침은 `dad12dfc2`(R-991 기록) 위에 있고 R-991 CI를 막는다. **두 번째 열차(T3·partner·reauth)보다 먼저 합치거나, 열차가 이 커밋 위로 rebase한다.** 시험만 묶음이라 구현 없이 시험·시험 리뷰만 쌓이고, 열차의 다른 후속과 섞지 않는다. `develop`이 움직였으면 기록 담당이 푸시 전에 rebase 여부를 감독에게 확인한다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_da27a147bffeBU1V37qeDjgbp4 | deepseek-v4.1-flash | 2026-12-10T10:04:00+09:00 | 2026-12-10T10:32:00+09:00 |
| test | ses_da26460f0ffexflalgiDmsrfqv | deepseek-v4.1-flash | 2026-12-10T10:42:00+09:00 | 2026-12-10T12:45:00+09:00 |
| review | ses_da24cb8a3ffezQvW1tZAaDNM0f | deepseek-v4.1-flash | 2026-12-10T11:07:00+09:00 | 2026-12-10T13:00:00+09:00 |

- 각 역할은 자기 커밋에서 자기 줄을 더한다. `roles-check`가 `Role`·`Agent-Session`과 대조한다(기록 제외).

## 감독에게

1. **경쟁 가설 확인**: ②가 두 OS 프로세스를 동시에 넣고 가짜 build가 두 준비 파일을 기다리게 해, 잠금이 없으면 시작 줄이 둘이 되는 창을 만든다. 실제 재현은 합치기 뒤 A5 한 번. 캐시 가설도 같은 설계로 막는다.
2. **최종안**: `buildDist` → `ensureDistBuilt`(잠금 → 스탬프 확인 → 스탬프·tsbuildinfo 지우기 → tsc → 성공 스탬프). `dist` 삭제·`fileParallelism: false`는 쓰지 않는다.
3. **CI 시간**: 지금은 워커마다 tsc, 고친 뒤에는 실행당 한 번이다. 첫 워커가 도는 동안 나머지는 기다린다. 잠금 상한 120초가 `beforeAll`의 `hookTimeout` 120초와 같아 아주 느린 날은 대기 워커의 훅이 먼저 끝날 수 있으니, 그때는 해당 `beforeAll` 한도를 올린다.
4. **범위**: tsbuildinfo는 지우기만 하고 `package.json` build는 고치지 않는다. turbo가 남긴 것은 `buildDist`가 지운다. Docker가 있으면 전체(약 19분)가 가장 강한 게이트, 없으면 A5 + `startup-db-role` + focused로 닫고 못 돌린 시험을 `## 8`에 남긴다.
