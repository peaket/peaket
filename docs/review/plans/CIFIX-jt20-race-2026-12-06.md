# 작업 계획: CIFIX-jt20-race-2026-12-06(J-T20 ② 대사 경합 실패의 재현·진단과 시험 격리)

- **무엇**: payment-svc `test-int/settlement-portone.int.test.ts`의 J-T20 ② `portone_transfer` 0행 실패를 재현하고 원인을 가른다. 이 파일은 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **바탕**: 작업 폴더 `D:/ticketpass-opencode-CIFIX-jt20`, 가지 `bugfix/CIFIX-jt20-race-2026-12-06`, 기준 `origin/develop` `485e226e3`. CI 근거는 develop 실행 47243173202(node 잡 144,741,317,906, 2026-12-04)과 47645741744(node 잡 146,070,207,742, 2026-12-06)다. 두 실행 모두 `settlement-portone.int.test.ts` 11개 중 J-T20 ② 하나만 실패했고, 같은 파일의 J-T39 ① 칸 제약 시험은 통과했다.
- **묶음**: **시험만 묶음**(제품 코드 변경 없음). 계획 → 시험 → 시험 리뷰. 구현·검증 커밋은 없다(ADR-0372). 역할 확인을 위해 계획 커밋 꼬리말에 `Batch-Kind: test-only`를 넣었다.
- **손대지 않는 곳**: 제품 `src/`·마이그레이션·계약, 다른 서비스, kind/k6/AWS. Docker는 payment-svc 통합 시험 하나에만 쓴다.

## 계획

### 1. 목표와 비목표

- **목표**: `settlement-portone.int.test.ts`를 **전체 파일로** 돌려도 J-T20 ②가 순서·앞 시험의 잔여 행에 기대지 않고 통과하게 한다. 재현율과 원인을 숫자와 SQL로 남기고, 가장 작은 시험 고침을 정한다.
- **비목표**: `portone_transfer` 경합 자체를 제품에서 다시 설계하는 일, `portone_ledger_sync`의 워터마크 의미를 바꾸는 일, J-T39 ① 칸 제약 시험의 단언을 약하게 하는 일, 다른 통합 시험의 잔여 행 일반 정리(아래 '넘김').

### 2. 재현과 원인

#### 2.1 재현 결과(이 PC, Docker 29.8.1, PostgreSQL 18-alpine)

명령은 저장소 뿌리에서 `corepack pnpm --filter @peaket/payment-svc test:integration test-int/settlement-portone.int.test.ts`(전체 파일)와 같은 명령 뒤 `-t "J-T20 ② 두 연결"`(단독)이다. 통합 시험은 파일마다 새 컨테이너를 띄우고 `postgres.ts`의 `stop()`이 `rm -f -v`로 지운다.

| 실행 꼴 | 횟수 | 결과 |
| --- | --- | --- |
| 단독 `-t "J-T20 ② 두 연결"`(매번 새 컨테이너) | 10 | **10 통과**, 0 실패 |
| 단독 `-t`를 8개 사본으로 동시에(파일마다 새 컨테이너) | 8 | **8 통과**, 0 실패 |
| 전체 파일(11 시험)을 사본으로 실행 | 23 | **23 실패**, 모두 J-T20 ② 한 건 |
| 전체 파일 4개를 동시에(사본, 파일마다 새 컨테이너) | 4 | **4 실패**, 각 파일 J-T20 ② 한 건 |
| 위 4개에 아래 3의 한 줄 고침을 넣은 뒤 | 4 | **4 통과**, 44/44 시험 통과 |

- 전체 파일 실행은 이 PC에서 **한 번도 통과하지 못했다**. 단독 실행은 **한 번도 실패하지 않았다**. 그래서 이 실패는 두 연결의 타이밍에 따른 간헐적 경합이 아니라, **같은 파일 앞 시험이 남긴 DB 행에 따른 순서 의존 결정적 실패**다. CI에서 간헐적으로 보인 것은 실행마다 앞 시험의 실행 여부·순서가 달라서로 본다(아래 2.3).
- 23번의 전체 파일 실행은 계측을 넣은 일회용 사본을 포함한다. 계측은 `process.stderr.write`와 추가 `select`뿐이고 단언·제품 코드는 바꾸지 않았다. 사본은 모두 지웠고 커밋하지 않았다.

#### 2.2 확정 원인: 앞 시험이 남긴 미래 `read_through`

`payment 0030·0032 표와 칸`의 둘째 시험(J-T39 ① 칸 제약, 파일 141~163줄)이 제약을 보려고 161줄에서 직접 넣는다.

```sql
insert into portone_ledger_sync (name, last_success_at, read_through, updated_at)
values ('WITHDRAWAL', now(), now(), now()), ('PARTNER_ACCOUNT', now(), now(), now())
```

이 행은 **실제 시계의 `now()`**(예 `2026-12-06 14:14:10.655976+00`)이고, `beforeEach`(100~110줄)는 `test_hooks.fail_key`만 지우고 `portone_ledger_sync`는 지우지 않는다. J-T20 ②는 `fakeClock({ now: FRIDAY_10_KST })`(`2026-11-27T01:00:00Z`)를 쓰므로, 대사 함수가 읽는 창이 뒤집힌다.

- `PortonePayouts.reconcilePortoneTransfers`(`src/modules/settlement/application/portone-payouts.ts` 240~241줄)는 `from = sync.readThrough`(앞 시험이 넣은 2026-12-06)로 시작한다.
- `to = now`는 가짜 시계의 2026-11-27T01:00:00Z다.
- 대역 서버의 `GET /platform/account-transfers`는 `at >= from && at <= until`로 거르므로(`test/support/portone-platform-fake.ts` 311~319줄), 이체 `at-race`의 `tradedAt`(`2026-11-27T00:30:00Z`)이 **from보다 과거**라 0건이 된다.
- 계측에서 실제 요청은 `{from: "2026-12-06T14:14:10.655Z", until: "2026-11-27T01:00:00.000Z"}`이었다.
- 두 연결의 `reconcilePortoneTransfers`는 모두 `{checked:0, mismatched:0, unlinked:0, missing:0}`으로 끝났고, `portone_transfer`는 0행, payout은 `COMPLETED`·`transfer_check=null`이었다. 즉 **`onConflictDoNothing`이 겨루는 코드에 닿지도 않았다**.
- 단독 `-t` 실행에서는 J-T39 ① 칸 제약 시험이 실행되지 않아 `portone_ledger_sync`가 비어 있고, `from = now - 7일`(가짜 시계 기준)이라 `at-race`가 들어온다. 그래서 통과한다.

**증거 요약(일회용 계측, 커밋 안 함)**

```text
DEBUG sync clock=1795741200000 applied={"applied":1} before=[{"name":"WITHDRAWAL","ls":"2026-12-06 14:14:10.655976+00",...
DEBUG req [{"from":"2026-12-06T14:14:10.655Z","until":"2026-11-27T01:00:00.000Z"},{"from":"2026-12-06T14:14:10.655Z",...
DEBUG settle fulfilled {"checked":0,"mismatched":0,"unlinked":0,"missing":0}
DEBUG settle fulfilled {"checked":0,"mismatched":0,"unlinked":0,"missing":0}
DEBUG rows [] payout=[{"id":"…","status":"COMPLETED","pg_transfer_id":null,"transfer_check":null}]
```

`1795741200000`은 `2026-11-27T01:00:00.000Z`다. `before`는 J-T20의 `paid()` 안 `syncPortonePayouts()` **호출 전**에 읽은 값이므로, 이 행은 J-T20 자신이 아니라 앞 시험이 남긴 것이다.

#### 2.3 CI 근거

- 실행 47243173202(node 144,741,317,906): `settlement-portone.int.test.ts` 11개 중 1 실패, J-T20 ② `expected [] to deeply equal [ { check_result: 'MISMATCH' } ]`(313줄). 같은 파일의 J-T39 ① 칸 제약은 통과. 시험 시간 34ms, 파일 2392ms.
- 실행 47645741744(node 146,070,207,742, 2026-12-06): 같은 자리에서 같은 실패. J-T20 ② 42ms, 같은 파일의 나머지 10개는 통과, 파일 3334ms.
- 두 실행 모두 J-T39 ① 칸 제약이 161줄을 지나 `now()` 행을 남긴 뒤 J-T20 ②가 실행된 순서다. CI에서 이 시험이 통과한 실행이 있다면 그 실행은 앞 시험이 161줄에 닿기 전에 끝났거나 J-T20만 따로 돈 경우로 본다(추정, 이 PC에서는 전체 파일 23/23 실패로 확인).

### 3. 고칠 쪽과 가장 작은 고침

- **판정: 시험(격리)**. 제품의 `readThrough` 워터마크 의미는 정상 시계에서 옳고, 이 실패는 시험이 주입한 가짜 시계보다 **미래의 워터마크**를 앞 시험이 남긴 탓이다. 제품의 재시도·데드락·유니크 처리 문제가 아니다(2.2의 두 `checked:0`).
- **가장 작은 고침**: `beforeEach`에서 `delete from portone_ledger_sync`를 한 줄 더한다. 이미 `test_hooks.fail_key`를 지우는 자리(105줄)와 같은 자리다. J-T39 ① 칸 제약 시험의 삽입 자체는 그대로 둔다(제약을 `now()`로 보는 뜻이 있다).
- **왜 `beforeEach`인가**: J-T39 ① 칸 제약은 앞으로도 `now()` 행을 남길 수 있고, 다른 시험이 같은 표를 읽을 수 있다. 특정 시험의 끝에서 지우는 것보다 다음 시험의 시작을 깨끗하게 하는 편이 작고, 이 파일의 기존 정리 방식(`fail_key`)과 같다.
- **하지 않는 것**: ① 제품에서 `from > now`를 `now - 7일`로 되돌리는 방어(시계 되돌림 은폐), ② J-T39 ① 칸 제약의 `now()`를 가짜 시계 값으로 바꾸기(제약 시험의 뜻이 약해짐), ③ `portone_transfer`·`settlement_case_request`·`settlement_alert_request`까지 지금 함께 지우기(이 실패에 닿지 않고, 다른 시험의 뜻을 건드릴 수 있음). ③은 아래 '넘김'의 별도 정리 후보다.

### 4. 시험 목록(시험 먼저)

| ID | 파일·바꿀 곳 | 담당 | 기준 트리에서 기대 | 고친 뒤 기대 |
| --- | --- | --- | --- | --- |
| CIFIXJT20-T1 | `services/payment-svc/test-int/settlement-portone.int.test.ts` 105줄 뒤: `await db1.pool.query('delete from portone_ledger_sync');` 한 줄과 까닭 주석 | 시험 | 전체 파일 실행에서 J-T20 ② 실패(2.2의 0행) | 전체 파일 11/11 통과, 단독 `-t`도 통과 |
| CIFIXJT20-T2(선택) | 같은 파일 J-T20 ② 첫 시험 앞: `expect(await q('select name from portone_ledger_sync')).toEqual([])` 같은 **시험 시작 잔여 행 0** 단언 | 시험 | 전체 파일에서 실패(앞 시험이 남긴 두 행) | 통과 |

- T2는 제품 동작 시험이 아니라 **시험 격리 회귀**다. 넣으면 이 실패가 다시 순서 의존으로 숨지 않고, 넣지 않으면 기존 J-T20 ② 자체가 회귀 시험 역할을 한다. 가장 작은 고침을 원하면 T1만 하고, T2는 시험 리뷰가 "숨은 전제를 드러낼 가치가 있다"고 볼 때만 넣는다. T2를 넣을 경우 이름에 `CIFIXJT20 ①`을 달고, 장부 ID가 아닌 묶음 표시임을 주석에 적는다.
- 새 시험 이름은 기존 J-T20 ②를 바꾸지 않는다(장부·대조 스크립트가 이름으로 찾는다). T2를 넣을 때만 `CIFIXJT20 ①`을 더한다.
- `peaket-test-antipatterns`를 먼저 읽는다. 고정 대기·내부 업무 로직 모킹을 더하지 않는다. 이 고침은 **시험 데이터 정리** 한 줄이므로 제품 대역을 바꾸지 않는다.

### 5. 차례

1. 계획(이 커밋). `docs/review/plans/CIFIX-jt20-race-2026-12-06.md`만 바꾼다.
2. 시험: 기준 트리에서 **전체 파일** J-T20 ② 실패를 '실패 확인'에 적고(이미 2.1에 있음), T1을 넣는다. 전체 파일을 3번, 단독 `-t`를 10번 돌려 통과를 적는다. T2는 시험 리뷰 판단에 맡긴다.
3. 시험 리뷰(다른 세션): T1의 한 줄이 제품을 숨기지 않는지, T2가 안티패턴이 아닌지, 전체 파일 순서 의존이 사라졌는지 본다. 지적이 있으면 시험 담당이 고치고 다시 본다. 시험 고정.
4. 게이트(6): 전체 파일 3회, payment-svc typecheck·lint, doc-check, roles-check(계획 커밋에 `Batch-Kind: test-only`를 더한 뒤). CI는 감독이 초안 PR node 잡에서 확인한다(이 묶음은 푸시하지 않는다).
5. 기록(감독).

### 6. 로컬 재현·게이트 명령(저장소 뿌리에서)

Docker는 `D:/ticketpass-locks/docker` 잠금을 잡은 동안에만 쓴다. 이 계획 실행에서는 `owner.txt`에 lane·batch·시작·끝을 적고, 끝나면 지웠다.

1. `corepack pnpm install --frozen-lockfile`
2. `corepack pnpm exec turbo run build --filter=@peaket/payment-svc...`
3. 실패 재현(고치기 전, 전체 파일): `corepack pnpm --filter @peaket/payment-svc test:integration test-int/settlement-portone.int.test.ts` — J-T20 ② 1건 실패, 나머지 10건 통과.
4. 단독 대조: `corepack pnpm --filter @peaket/payment-svc test:integration test-int/settlement-portone.int.test.ts -t "J-T20 ② 두 연결"` — 10회 모두 통과.
5. 고친 뒤: 3번을 3회(매번 새 컨테이너), 필요하면 4번을 10회. 4개 사본을 동시에 돌려 44/44를 본 기록은 2.1에 있다(사본은 지웠다).
6. `corepack pnpm --filter @peaket/payment-svc typecheck`
7. `corepack pnpm lint`
8. `python -I -X utf8 tools/doc-check/check_all.py`
9. `node tools/ci/roles-check.mjs --base origin/develop --head bugfix/CIFIX-jt20-race-2026-12-06` — 계획 커밋에 `Batch-Kind: test-only`가 있어야 시험만 묶음으로 센다.
10. Docker 정리: `docker ps -a`로 이 묶음이 띄운 컨테이너가 0인지 확인하고, 잠금 `owner.txt`를 지운다. 다른 갈래의 kind 컨테이너는 건드리지 않는다.

## 실패 확인

- **기준 트리(고치기 전)**: 전체 파일 `settlement-portone.int.test.ts`를 23번(사본 포함) 돌려 **23번 모두 J-T20 ② 한 건 실패**. 실패 글은 `expected [] to deeply equal [ { check_result: 'MISMATCH' } ]`(313줄)이고, 같은 실행의 J-T39 ① 칸 제약·J-T20 ② 둘째(한 트랜잭션)·J-T21은 통과했다.
- **단독 대조**: `-t "J-T20 ② 두 연결"` 10번 + 8개 사본 동시 실행 8번 = **18번 모두 통과**. 전체 파일과 단독의 차이는 J-T39 ① 칸 제약 시험이 남긴 `portone_ledger_sync` 두 행이다.
- **원인 확인(일회용 계측)**: J-T20 ②의 `paid()` 안 `syncPortonePayouts()` 전에 `portone_ledger_sync`에 `WITHDRAWAL.last_success_at = 2026-12-06 14:14:10.655976+00`이 있었고, 대역 요청 창은 `from=2026-12-06T14:14:10.655Z`, `until=2026-11-27T01:00:00.000Z`였다. 두 대사 모두 `checked:0`이고 `portone_transfer` 0행, payout은 `COMPLETED`·`transfer_check=null`이었다. 계측 사본은 모두 지웠다.
- **고친 뒤 확인(일회용 사본)**: `beforeEach`에 `delete from portone_ledger_sync` 한 줄을 넣은 사본 4개를 동시에 전체 파일로 돌려 **44/44 통과**(파일 4개, 각 11 시험). 이 사본도 지웠다.
- **고침 적용(이 커밋, 실제 시험 파일)**: `beforeEach` 106~107줄에 `delete from portone_ledger_sync`와 까닭 주석, J-T20 ② 312줄에 `expect(await q<{ n: number }>('select count(*)::int as n from portone_ledger_sync')).toEqual([{ n: 0 }])`를 넣었다. 전체 파일 3회는 **3/3 회차, 매회 11/11 통과**(33/33). 단독 `-t "J-T20 ② 두 연결"` 10회는 **10/10 통과**.
- **회귀 단언 확인**: 고침의 `delete` 줄만 뺀 일회용 사본으로 전체 파일을 돌려 **1 실패 | 10 통과**, 실패는 새 단언에서 `expected [ { n: 2 } ] to deeply equal [ { n: +0 } ]`였다. `beforeEach` 정리가 빠지면 J-T20 ②가 다시 0행이 되는 것을 이 단언이 잡는다(사본은 지웠다).
- **정확한 원인(한 줄)**: J-T39 ① 칸 제약 161줄의 `insert into portone_ledger_sync … values ('WITHDRAWAL', now(), now(), now())`가 실제 시계의 `read_through`를 남기고, J-T20 ②의 가짜 시계(`2026-11-27T01:00:00Z`)보다 미래라 `from(2026-12-06T14:14:10.655Z) > until(2026-11-27T01:00:00Z)`이 되어 대역이 `at-race`를 0건으로 돌려준다. 두 대사는 `checked:0`이고 경합 코드에 닿지 않는다.
- **CI 근거**: 실행 47243173202·47645741744의 node 잡에서 같은 313줄 실패. 두 실행 모두 J-T39 ① 칸 제약은 통과했고 J-T20 ②만 실패했다.

## 시험 이의

- 없음. J-T39 ① 칸 제약의 `now()` 삽입은 제약을 실제 시계 값으로 보는 뜻이 있으므로 그대로 두고, 다음 시험의 시작에서 지우는 것이 맞다.

## 리뷰

시험 리뷰(opencode-cifix-jt20-review, 2026-12-06). 본 것: 계획 커밋 `072a3e89d`, 시험 커밋 `446a634bd`, 제품 `services/payment-svc/src/modules/settlement/application/portone-payouts.ts`(240~241·319줄), 대역 `test/support/portone-platform-fake.ts`(311~319줄), 시험 파일, §8.6 시험 규칙, `peaket-test-antipatterns`.

- **묶음 종류**: `072a3e89d`는 계획 md만, `446a634bd`는 계획 md와 `settlement-portone.int.test.ts`만 바꿨다. 제품 `src/`·마이그레이션·계약·다른 시험 변경은 0이고, 계획 커밋 꼬리말에 `Batch-Kind: test-only`가 있다. 계획 5줄의 꼬리말 안내가 amend 뒤 실제와 달라 이 리뷰 커밋에서 바로잡았다(동작·시험에는 영향 없음).
- **진단**: 맞다. J-T39 ① 칸 제약이 163줄에서 `now()`로 넣은 `portone_ledger_sync`의 `read_through`가 J-T20 ②의 가짜 시계(`2026-11-27T01:00:00Z`)보다 미래다. 제품은 `from = sync.readThrough`, `to = now`로 대역에 묻고(240~241줄), 대역은 `at >= from && at <= until`로 거르므로 `from > until`이면 0건이다. `at-race`(2026-11-27T00:30Z)가 `from`보다 과거라 두 대사가 0건이 되고 `portone_transfer`가 비어 단언이 실패한다. `paid()`의 `syncPortonePayouts()`는 이 표를 쓰지 않으므로 대사 전의 행은 앞 시험 잔여 행이다. 제품 경합 코드에 닿지 않는다는 진단도 계측 기록과 맞다.
- **고침**: `beforeEach`(106~107줄)의 `delete from portone_ledger_sync`가 순서 의존을 없애고 제품 경합은 그대로 둔다. J-T20 ② 315줄의 0행 단언은 정리가 빠지면 `n=2`로 실패하는 회귀 가드다. 계획 4의 T2는 별도 시험이 아니라 기존 J-T20 ② 앞 단언으로 들어갔고, 장부·대조가 찾는 기존 시험 이름은 바꾸지 않았다(계획 83줄). 계획 82줄의 `CIFIXJT20 ①` 이름 표시는 별도 시험을 만들 때의 규칙으로 읽었고, 이번처럼 기존 시험 안에 단언으로 넣을 때는 이름을 바꾸지 않는 쪽이 맞다고 본다. 줄 번호는 고침으로 161→163, 312→315로 밀렸을 뿐 뜻은 그대로다.
- **안티패턴**: `skip`·`.only`·재시도 설정·고정 대기·타입 탈출·가짜 교체 없음. 새 단언은 `count(*)::int`의 정확한 값 0을 보고, 정리 줄을 뺀 사본에서 실패를 본 기록이 계획에 있다. 층 구분(통합 `test-int/`)과 CI 연결도 그대로다.
- **돌린 것**: Docker 잠금 `D:/ticketpass-locks/docker`(owner `opencode-cifix-jt20-review`)을 잡고 전체 파일을 1회 돌려 **11/11 통과**(2026-12-06 23:45, 15.47초). 시험이 띄운 컨테이너·볼륨은 남지 않았고, 다른 갈래의 `lane4-demo-control-plane`은 건드리지 않았다. 잠금을 놓았다.
- **게이트**: `pnpm --filter @peaket/payment-svc typecheck` 0, `pnpm lint` 0, `python -I -X utf8 tools/doc-check/check_all.py` 오류 0(경고 13, 기존). roles-check는 이 리뷰 커밋 뒤 `plan 1·test 1·review 1`로 통과했다.

지적 없음. **고정 가능**.

## 넘김(잔여)

- **시험 잔여 행 일반 정리**: J-T39 ① 칸 제약은 `portone_transfer`·`settlement_case_request`·`settlement_alert_request`에도 행을 남긴다. 지금은 J-T20 ②의 단언을 방해하지 않지만, 앞으로 이 표를 전부 세는 시험이 생기면 같은 꼴의 순서 의존이 다시 생길 수 있다. `RESET_SQL`/`beforeEach`에서 정산 관련 표를 한 번에 비우는 별도 정리 묶음을 후보로 둔다(이 묶음에서는 하지 않는다).
- **제품 방어(별도 판단)**: `reconcilePortoneTransfers`가 `from > now`(시계 되돌림·미래 워터마크)일 때 아무것도 읽지 않고도 `lastSuccessAt`을 앞으로 옮긴다. 운영에서 시계가 뒤로 가는 경우를 어떻게 다룰지는 정본·ADR에 없다. 이 묶음의 실패는 시험 주입 탓이므로 제품을 바꾸지 않고, 필요하면 별도 OPEN으로 `from`을 `now`로 자르거나 경고를 남기는 방어를 검토한다. 근거 없는 제품 변경은 하지 않는다.
- **CI 관측**: 이 고침이 들어간 뒤 develop CI의 node 잡에서 `settlement-portone` 11/11이 실제로 통과하는지 한 번 본다. 이 PC의 전체 파일 23/23 실패와 4개 동시 44/44 통과가 근거다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | opencode-cifix-jt20-plan | deepseek-v4.1-flash | 2026-12-06T22:53+09:00 | 2026-12-06T23:50+09:00 |
| test | opencode-cifix-jt20-test | deepseek-v4.1-flash | 2026-12-06T23:29+09:00 | 2026-12-06T23:45+09:00 |
| review | opencode-cifix-jt20-review | deepseek-v4.1-flash | 2026-12-06T23:43+09:00 | 2026-12-06T23:57+09:00 |
