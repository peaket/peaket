# 작업 계획: FIX-train-a-flake — 결합 열차 CI의 두 흔들림을 시험만으로 고친다

- **묶음**: FIX-train-a-flake(시험만, `Batch-Kind: test-only`). 결합 열차 CI `48704404986`(`6a2927ebd`, R-1017 열차)의 `node / node` 잡이 두 번 다시 돌았는데(attempt 1·2) 서로 다른 시험에서 한 번씩 실패했다. 둘 다 시험 쪽 결함으로 보고, 제품 코드는 그대로 두고 시험과 시험 하네스만 고친다.
- **바탕·차례**: 작업 폴더 `D:/ticketpass/.claude/worktrees/lane-fix-train-a-flake`, 가지 `fix/train-a-flake`, 기준 `origin/develop` = `6a2927ebd`. 차례는 계획 → 시험 → 시험 리뷰 → 검증 → 기록이고 구현 커밋은 없다(§8.6 '시험만 기능').
- **정본**: `docs/verification.md` §2.4와 V-T40 행(모델 기반 시험, `MBT_SEED`·`MBT_PATH` 재현), `docs/features/payment.md` §2 '승인 기한(`expireCommand`)'과 '승인 실행기의 첫 구현', `specs/payment.qnt`(`send`·`expireCommand`·`restart`), `docs/features/notify.md` §7.4(한 번 누름 수신 거부 토큰), `docs/architecture.md` §8.6.
- **말 풀이**: '판'은 속성 시험 한 번의 실행, '걸음'은 명세 동작 하나(`newAttempt`, `send`, `restart` 등), '흔들림'은 같은 코드에서 때에 따라 실패하는 시험, '열차'는 여러 묶음을 한 번에 올려 CI를 한 번만 돌리는 가지, '하네스'는 명세 걸음을 운영 코드에 이어 주는 `payment-model/system.ts`다.

## 1. 목표

1. **N-T20 ②**: 위조 토큰이 실제 토큰과 **반드시 다른 바이트**가 되게 만든다. 지금은 `good.slice(0, -2) + 'AA'`가 실제 토큰과 같아질 수 있어(약 1/256), 위조 토큰이 유효 토큰으로 통과해 신청이 지워진다.
2. **V-T40**: 상한이 찬 `send`(blockedSend)가 승인 작업 행을 '때가 됨'으로 남긴 채 끝나, 뒤의 `deadlinePasses` 뒤 `restart`의 틱이 접수된 결제를 T11(`expiredCommand`)로 실패시키는 숨은 상태를 없앤다. 명세의 `restart`는 `SENT`만 `UNKNOWN`으로 바꾼다.
3. 같은 결함이 다시 들어오지 않게 **결정적 집중 시험 하나**를 더한다(상한 찬 send → 기한 지남 → 재시작 → 접수 그대로, 이어서 `expireCommand`가 T11로 끝냄).
4. 다음 열차의 `node / node`를 초록불로 만든다. 제품 코드·계약·마이그레이션·명세는 바꾸지 않는다.

## 2. 비목표

- 제품 코드(`services/*/src/`), 계약(`docs/api/`, `packages/contracts`, `packages/api-client`), 마이그레이션, `specs/`를 고치지 않는다.
- `retry`·고정 대기·`skip`/`only`·시간 한도 인상·시드 고정으로 덮지 않는다. 반복은 셸 루프다.
- 단언을 약화하지 않는다: N-T20 ②는 여전히 "위조 토큰은 200이지만 아무것도 지우지 않는다"를 보고, V-T40은 T11(기한 지난 접수 명령은 과금 없이 실패)과 재시작의 결과 모름 처리를 그대로 본다.
- 다른 V-T40 시험·경합 시험·재생 시험·불변식 검사·이중 승인 검사를 고치지 않는다.
- 시험 이름·ID(`N-T20 ②`, `V-T40`, `PRF-210`)를 바꾸지 않는다(장부·대조 스크립트가 이름으로 찾는다).
- 계획 담당은 Docker를 쓰지 않는다. V-T40 통합 시험은 시험 담당이 Docker 차례를 잡아 돌린다.

## 3. 근거

### 3.1 CI `48704404986` (R-1017 열차, `6a2927ebd`)

| 시도 | `node / node` 작업 | 실패 시각(UTC) | 실패한 시험 |
| --- | --- | --- | --- |
| attempt 1 | 첫 번째 `node / node` | 2026-12-11T03:46:30Z | purchase-svc `test-int/payment-model.int.test.ts` > `V-T40 모델 기반 무작위 명령 순서(payment_proposed: 주문 2·시도 1)` |
| attempt 2 | 다시 돈 `node / node` | 2026-12-11T04:16:26Z | core-svc `test/fan-notify-http.test.ts` > `N-T20 ② 위조 토큰·맞지 않는 HMAC은 200이지만 아무것도 지우지 않고 GET은 없다` |

- 같은 실행의 `tools-check`·`kind`(f028 포함)·이미지 빌드/게시·`migration-check`·`contract-check`·`security-scan`·`docs-check`는 초록불이었다. `ci-summary`는 `node`가 실패해서 같이 빨간불이 됐을 뿐이다.
- attempt 2의 로그는 `fan-notify-http.test.ts:243:76`에서 `AssertionError: expected false to be true`로 끝난다. 신청 행이 지워지지 않았기를 바랐는데 지워졌다는 뜻이다.
- attempt 1의 로그는 `{ seed: -1539867928, path: "5:4:2:9:20:21", endOnFailure: true }`, `Property failed after 6 tests`, `Shrunk 5 time(s)` 뒤에 아래 불변식 위반을 남긴다.

```
불변식 위반:
명세 다음 상태와 다름: pay.2,1 운영 "FAILED" ≠ 명세 "ACCEPTED"
[걸음 15: newAttempt(1) → auth(2, 1) → toggleSwitch() → accept(2, 1) → reserve(2, RESERVED)
 → auth(1, 1) → command(2) → accept(1, 1) → reserve(1, RESERVED) → command(1) → send(1, 1)
 → 상한 찬 send(2, 1) → 상한 찬 send(2, 1) → deadlinePasses(2) → deadlinePasses(1) → restart()]
```

### 3.2 N-T20 ②의 토큰

- 토큰은 `base64url(신청 ID ASCII 36바이트 ‖ HMAC-SHA256(키, ID) 앞 16바이트)`다(`services/core-svc/src/modules/notify/domain/fan-notify.ts` `optOutTokenFor`). 52바이트라 base64url 문자열은 70자이고, 마지막 글자는 2비트만 뜻이 있으며 나머지 4비트는 버려진다.
- 시험은 `good.slice(0, -2)`에 `'AA'`를 붙여 위조 토큰을 만든다(`services/core-svc/test/fan-notify-http.test.ts:239`). 실제 토큰의 끝 두 글자가 `A` + (`A`·`Q`·`g`·`w`) 가운데 하나면(약 1/256), `forged`는 글자가 같거나(`AA`) 같은 바이트로 풀려 MAC 검증을 통과한다.
- 그때 제품은 **정상 토큰**으로 받아 신청을 지운다. 제품의 HMAC 검증은 옳고, 시험이 '위조'라고 부른 값이 위조가 아니었던 것이다. CI의 `expected false to be true`가 정확히 이 경우다.

### 3.3 V-T40의 숨은 '때가 됨' 작업 행

- `blockedSend`(`services/purchase-svc/test-int/payment-model/system.ts:1191-1207`)는 상한이 찬 동안 `payment_confirm_job.next_attempt_at`을 지금으로 당기고 실행기를 한 번 돌린 뒤, 작업 행이 남았는지만 보고 끝난다. 행은 **때가 된 채** 남는다.
- 뒤에서 `deadlinePasses(2)`가 접수 시각을 기한 밖으로 밀고, `restart()`가 실행기를 다시 돌린다. 실행기는 때가 된 접수를 집고, `confirmGateOf`(`services/payment-svc/src/modules/payment/domain/confirm-runner.ts:257-263`)가 "기한 지남 + `CONFIRM_SENT` 없음"을 보고 `EXPIRE`를 고른다. `payment-confirm-runner.ts:389-400`이 결제를 `FAILED(EXPIRED)`로 끝낸다.
- 이는 정본 `docs/features/payment.md` §2 '승인 기한(`expireCommand`)'의 T11 그대로다. 제품은 옳다. 명세의 `restart`(`specs/payment.qnt`)는 `SENT`만 `UNKNOWN`으로 바꾸고, `expireCommand`는 별도 걸음이다. 하네스가 명세에 없는 '때가 됨' 상태를 남겨, `restart` 걸음 하나가 명세의 두 걸음(`restart` + `expireCommand`)을 한꺼번에 한 셈이다.

### 3.4 기존 흔들림 기록

- `docs/lanes/lane2-cleanup.md:336`은 2026-12-10 FIX-train3 때 "V-T40 흔들림은 이번 고침과 무관하게 그대로 남아 있다. 다음 실패 증거를 모아 갈래 2가 가린다"고 적었다. 이번 attempt 1이 그다음 증거다.
- `docs/review/plans/FIX-vt40-2026-12-10.md`는 같은 파일의 **다른** V-T40 시험(집중 경합의 두 갈래 관측)을 고쳤다. 이번 실패는 그 고침의 회귀가 아니라, 같은 파일의 무작위 모델 시험이 가진 또 다른 하네스 결함이다.
- `docs/lanes/lane5-cleanup.md:19`의 흔들림 목록에는 core-svc `fill-search-guard`·`internal-notify` 등이 있지만 `fan-notify-http` N-T20 ②는 없다. 이번에 처음 드러난 시험 설계 결함이다.

## 4. 원인과 경계

### 4.1 N-T20 ② — 시험만

- 원인은 시험의 위조 토큰 만들기 한 줄이다. 제품의 토큰 검증(`readOptOutToken`의 `timingSafeEqual`)은 바이트가 다르면 거절하므로 고칠 것이 없다.
- 고침: 실제 토큰을 base64url로 풀어 **MAC의 마지막 바이트 하나를 뒤집고** 다시 base64url로 만든다. 글자로 자르지 않으므로 실제 토큰과 절대 같아질 수 없고, 같은 바이트로 풀릴 수도 없다.

### 4.2 V-T40 — 시험만

- 원인은 하네스의 `blockedSend`가 작업 행을 때가 된 채 남기는 것이다. 제품의 T11은 정본대로다.
- 고침: `blockedSend`가 확인을 마친 뒤 `next_attempt_at`을 다시 먼 미래(`FAR_MS`)로 돌린다. 때를 바꾸는 일은 명세 걸음인 `send`·`expireCommand`만 하게 한다.
- 새 집중 시험은 이 경계를 결정적으로 지킨다. 재시작만으로는 접수가 실패하지 않고, 이어서 `expireCommand`를 부르면 T11로 실패한다.

### 4.3 제품 결함으로 판정이 바뀌는 조건

아래 가운데 하나라도 재현되면 이 묶음을 멈추고 B급(계획 → 시험 → 시험 리뷰 → 구현 → 구현 리뷰 → 기록)으로 다시 계획한다.

- V-T40 시드 재현에서 실패한 결제의 `failure_category`가 `EXPIRED`가 아니거나, **때가 되지 않은** 접수가 재시작만으로 실패한다.
- V-T40 실패가 `restart` 걸음이 아니라 `move`·`send`·`blockedSend`의 다른 자리에서 나거나, 하네스를 고쳐도 같은 시드가 계속 실패한다.
- N-T20 ②에서 바이트가 다른 위조 토큰을 제품이 받아들인다(그러면 HMAC 검증 결함이다).
- 위 셋은 계획 담당이 코드 읽기로 배제했지만, 시험 담당의 재현이 최종 판정이다.

## 5. 고칠 시험·하네스

### 5.1 N-T20 ② (`services/core-svc/test/fan-notify-http.test.ts` 238~240줄)

지금:

```ts
const good = optOutTokenFor(row.id, OPTOUT_KEY);
const forged = `${good.slice(0, -2)}AA`;
```

바꿀 것:

```ts
const good = optOutTokenFor(row.id, OPTOUT_KEY);
// 위조 토큰은 실제 토큰과 반드시 다른 바이트여야 한다. 끝 두 글자를 'AA'로 바꾸면
// base64url 마지막 글자의 남는 비트 때문에 실제 토큰과 같은 바이트로 풀릴 수 있다(약 1/256, CI 48704404986).
const raw = Buffer.from(good, 'base64url');
const forgedRaw = Buffer.from(raw);
forgedRaw[forgedRaw.length - 1] = forgedRaw[forgedRaw.length - 1]! ^ 0x01;
const forged = forgedRaw.toString('base64url');
expect(forged).not.toBe(good);
expect(Buffer.from(forged, 'base64url').equals(raw)).toBe(false);
```

- `241~244`줄의 단언(200, `not-a-token` 200, 신청 남음, GET 404)은 그대로 둔다.
- `0x01` 뒤집기는 MAC의 마지막 바이트만 바꾼다. 길이·ID는 그대로라 `readOptOutToken`의 형 검사를 통과하고, `timingSafeEqual`에서만 거절된다.

### 5.2 V-T40 하네스 (`services/purchase-svc/test-int/payment-model/system.ts` `blockedSend` 1196~1206줄)

`noChange` 본문 안, 작업 행이 남았는지 확인한 뒤에 한 줄을 더한다.

```ts
// 모델의 send 걸음은 작업 행의 때를 바꾸지 않는다. 상한이 찬 send는 행을 때가 되게 해 실행기를 돌려 보지만,
// 그대로 두면 뒤의 deadlinePasses 뒤 restart의 틱이 기한 지난 접수를 T11(expireCommand)로 실패시켜
// 명세의 restart(SENT → UNKNOWN)와 다른 상태가 된다. 확인 뒤에는 다시 먼 때로 돌려, 때를 바꾸는 일은
// send·expireCommand 걸음만 하게 한다(CI 48704404986, seed -1539867928).
await this.payment.pool.query('update payment_confirm_job set next_attempt_at = $2 where payment_id = $1', [id, new Date(this.clock.now() + FAR_MS)]);
```

- `FAR_MS`는 같은 파일 115줄의 상수이고, `command` 걸음이 작업 행을 미룰 때 쓰는 값과 같다(893줄).
- 작업 행을 지우지 않는다. "상한이 찼는데 실행기가 잡지 않았고 작업 행이 남는다"는 기존 단언(1201·1204줄)은 그대로다.

### 5.3 새 집중 시험 (`services/purchase-svc/test-int/payment-model.int.test.ts`)

`V-T40 집중(상한)` 시험(673~686줄) 바로 뒤에 넣는다. 기존 `make`·`run`·`upToSent`·`PROPOSED`를 그대로 쓴다.

```ts
test('V-T40 집중(상한·재시작): 상한이 찬 send를 미룬 접수는 기한이 지나고 재시작해도 접수 그대로이고, 실행기가 때가 되면 T11로 끝낸다(코드 리뷰)', async () => {
  const s = await make(PROPOSED, { bulkhead: 1 });
  await using(s, async () => {
    await run(s, [...upToSent(1), { a: 'newAttempt', o: 2 }, { a: 'auth', o: 2, k: 1 }, { a: 'accept', o: 2, k: 1 }, { a: 'reserve', o: 2, c: 'RESERVED' }, { a: 'command', o: 2 }]);
    await s.blockedSend(2, 1);
    await run(s, [{ a: 'deadlinePasses', o: 2 }, { a: 'restart' }]);
    expect([s.obs.pay['1,1'], s.obs.pay['2,1']]).toEqual(['UNKNOWN', 'ACCEPTED']);
    await run(s, [{ a: 'expireCommand', o: 2, p: 1 }]);
    expect(s.obs.pay['2,1']).toBe('FAILED');
  });
}, 60_000);
```

- 고치기 전에는 `restart` 걸음의 명세 대조에서 `pay.2,1 운영 "FAILED" ≠ 명세 "ACCEPTED"`로 실패해야 한다(§8의 `FIXF ④`).
- 고친 뒤에는 `restart`가 `pay.1,1`만 `UNKNOWN`으로 바꾸고, `pay.2,1`은 접수 그대로다. 이어서 `expireCommand`가 T11로 실패시켜, 고침이 T11을 숨기지 않았음을 보인다.
- 이 시험은 시험 파일의 52번째 시험이 된다(51 → 52). 기록에서 `docs/verification.md` V-T40 행의 수를 맞춘다.

### 5.4 바꾸지 않는 것

- `specs/payment.qnt`·`payment-model/spec.ts`·`commands.ts`·`actions.ts`·`itf.ts`·`pg-proxy.ts`·`compensation-adapter.ts`.
- 제품 `confirmGateOf`·`payment-confirm-runner`·`blockedSend`의 판정·`noChange`·`restart`·`send` 걸음 자체.
- N-T20의 다른 시험, V-T40의 다른 집중·경합·재생 시험, 시험 이름·ID.

## 6. 시험 계획

| ID | 검사 | 기준(고치기 전) | 기대(고친 뒤) |
| --- | --- | --- | --- |
| `FIXF ①` | N-T20 토큰 성질 확인(스크래치 `node -e`, 커밋 안 함) | 끝 두 글자가 `A`+`A/Q/g/w`인 ID를 찾으면 `good.slice(0,-2)+'AA'`가 `good`과 같거나 같은 바이트로 풀린다 | 같은 스크립트에서 `forged`가 절대 같지 않다(바이트 뒤집기) |
| `FIXF ②` | `pnpm --filter @peaket/core-svc exec vitest run test/fan-notify-http.test.ts -t "N-T20 ②"` 20회 | 실제 토큰 끝이 `AA`인 판에서 243줄 실패(CI와 같은 꼴) | 20/20 통과, 매번 `forged !== good`·바이트 다름 |
| `FIXF ③` | `pnpm --filter @peaket/core-svc exec vitest run test/fan-notify-http.test.ts` 3회 | 통과(우연 실패 가능) | 3/3 파일 통과 |
| `FIXF ④` | 새 집중 시험 `-t "V-T40 집중(상한·재시작)"` (Docker) | `pay.2,1` 운영 `FAILED` ≠ 명세 `ACCEPTED` | 1/1 통과, 재시작 뒤 `ACCEPTED`, `expireCommand` 뒤 `FAILED` |
| `FIXF ⑤` | 시드 재현 `MBT_RUNS=1 MBT_SEED=-1539867928 MBT_PATH="5:4:2:9:20:21" MBT_NO_SHRINK=1` (Docker) | CI attempt 1과 같은 `pay.2,1 FAILED ≠ ACCEPTED` | 10/10 통과(같은 시드·경로) |
| `FIXF ⑥` | `pnpm --filter @peaket/purchase-svc test:integration test-int/payment-model.int.test.ts` 2회 (Docker) | — | 2/2 파일 통과(52시험, 실패 0) |
| `FIXF ⑦` | `pnpm exec turbo run typecheck --filter=@peaket/core-svc --filter=@peaket/purchase-svc`, `pnpm lint`, `python -X utf8 tools/doc-check/check_all.py` | — | 오류 0 |
| `FIXF ⑧` | 다음 열차 `node / node` | `48704404986` 빨강 | 초록불 |

- `FIXF ④~⑥`은 Docker가 필요하다. 시험 전에 `pnpm exec turbo run build --filter=@peaket/purchase-svc^...`를 돌리고(CI와 같은 순서), Docker 잠금 `D:/ticketpass-locks/docker`를 `bash D:/ticketpass-locks/lock.sh take docker lane-fix-train-a-flake`로 잡은 뒤 끝나면 놓는다.
- `FIXF ④`의 정확한 명령: `pnpm --filter @peaket/purchase-svc test:integration test-int/payment-model.int.test.ts -t "V-T40 집중(상한·재시작)"`.
- `FIXF ⑤`의 정확한 명령: `MBT_RUNS=1 MBT_SEED=-1539867928 MBT_PATH="5:4:2:9:20:21" MBT_NO_SHRINK=1 pnpm --filter @peaket/purchase-svc test:integration test-int/payment-model.int.test.ts -t "V-T40 모델 기반 무작위 명령 순서(payment_proposed: 주문 2·시도 1)"`.
- `FIXF ②`·`③`은 Docker가 필요 없다. Docker 잠금이 밀려 있으면 N-T20부터 끝내고 V-T40을 기다린다.
- `retry`·고정 대기·`skip`/`only`를 쓰지 않는다. 반복은 셸 루프다.

## 7. 손댈 파일과 차례

| 역할 | 파일 | 바꿀 것 |
| --- | --- | --- |
| 계획 | `docs/review/plans/FIX-train-a-flake.md` | 이 문서 |
| 시험 | `services/core-svc/test/fan-notify-http.test.ts` | 5.1 |
| 시험 | `services/purchase-svc/test-int/payment-model/system.ts` | 5.2 |
| 시험 | `services/purchase-svc/test-int/payment-model.int.test.ts` | 5.3 |
| 시험 리뷰 | 같은 계획 파일 | `### 시험 리뷰` |
| 검증 | 같은 계획 파일 | `## 10. 검증` |
| 기록 | `docs/PROGRESS.md`, `docs/lanes/lane2-cleanup.md`, `docs/verification.md`, 이 계획 파일 | R-1018(예상) |

- 커밋 차례: 계획(`docs(plan)`) → 시험(`test(core)`·`test(purchase)`) → 시험 리뷰(`docs(review)`) → 검증(`docs(verify)`) → 기록(`docs(records)`).
- 시험만 묶음이라 구현·`Fix-By: impl`·`Batch-Grade`·`Batch-Order`가 없다. 계획 커밋에 `Batch-Kind: test-only`를 단다.

## 8. 실패 확인

계획 담당이 확인한 것:

| 검사 | 결과 | 근거 |
| --- | --- | --- |
| CI attempt 1 | V-T40 무작위 시험 1건 실패 | 3.1, `{ seed: -1539867928, path: "5:4:2:9:20:21" }` |
| CI attempt 2 | N-T20 ② 1건 실패, `fan-notify-http.test.ts:243:76` | 3.1 |
| N-T20 토큰 성질 | 실제 토큰 끝 두 글자가 `A`+`A/Q/g/w`면 위조가 실제와 같아진다 | 3.2, `optOutTokenFor`·`readOptOutToken` 읽음 |
| V-T40 제품 경로 | 기한 지남 + `CONFIRM_SENT` 없음 → `FAILED(EXPIRED)` | 3.3, `confirmGateOf`·`payment-confirm-runner` 읽음 |
| V-T40 하네스 경로 | `blockedSend`가 `next_attempt_at`을 지금으로 둔 채 끝난다 | 3.3, `system.ts` 1191~1207줄 읽음 |
| 로컬 Docker 실행 | 하지 않음(계획 담당) | V-T40 재현·새 시험은 시험 담당이 채운다 |

### 시험 담당 실행 결과(2026-12-11)

- **환경**: 작업 폴더 `D:/ticketpass/.claude/worktrees/lane-fix-train-a-flake`(머리 `51f5cd4e8`), Node 24.18.0·pnpm 12.16.0. 워크트리의 `node_modules`가 부분 설치라 `pnpm install --frozen-lockfile` 뒤 `pnpm exec turbo run build --filter=@peaket/core-svc^... --filter=@peaket/purchase-svc^...`(8/8 성공)를 먼저 돌렸다. Docker는 공용 잠금 `docker-2`를 잡아 썼고 끝난 뒤 놓았다(`docker`는 demo가 쥔 채 그대로).
- **명령 주의**: Vitest `-t`는 정규식이다. 계획 §6의 `-t "V-T40 집중(상한·재시작)"`처럼 괄호를 그대로 쓰면 그룹으로 읽혀 0개가 선택되고, Vitest는 실패가 아니라 **52 skipped·exit 0**을 낸다(아래 시험 이의 TO-2). 실제 실행은 괄호를 뺀 `-t "상한·재시작"`과 `-t "무작위 명령 순서\(payment_proposed: 주문 2·시도 1\)"`를 썼고, 매회 `Tests` 줄의 `1 passed`를 확인했다. N-T20은 `-t "N-T20 ②"`. PowerShell 5.1에서 `pnpm.cmd`를 거치면 한글 인자가 깨져 `node node_modules/vitest/vitest.mjs`를 직접 불렀다.

| ID | 결과 | 실제 실행·근거 |
| --- | --- | --- |
| `FIXF ①` | 결함 확인 | 스크래치 `node -e`(커밋 안 함). 고정 키로 UUID 1,622개를 돌려 옛 `slice(0,-2)+'AA'`가 실제 토큰과 **문자열까지 같아진 3건**을 봤다(예 `f62f2595-36c7-4e06-bb27-2a699362427e`, 토큰 끝 `dUAA`). 같은 키로 바이트 뒤집기는 20,000개 모두 달랐다(문자열 0·디코드 바이트 0). |
| `FIXF ②` | 20/20 통과 | `node node_modules/vitest/vitest.mjs run test/fan-notify-http.test.ts -t "N-T20 ②"` 20회. 매회 `Tests`가 `1 passed`(7 skipped, 총 8), exit 0. |
| `FIXF ③` | 3/3 파일 통과 | 같은 파일 전체 3회. 매회 `Test Files 1 passed (1)`, `Tests 8 passed (8)`(예 12.85s). |
| `FIXF ④` 기준(고치기 전) | 예상대로 1건 실패 | 하네스 고침을 되돌린 트리에서 새 시험 1건 실패. `명세 다음 상태와 다름: pay.2,1 운영 "FAILED" ≠ 명세 "ACCEPTED" [걸음 13: … restart()]`, `Tests`가 `1 failed`(51 skipped, 총 52). |
| `FIXF ④` 고친 뒤 | 1/1 통과 | `-t "상한·재시작"`: `Tests`가 `1 passed`(51 skipped, 총 52), 48.66s. 재시작 뒤 `['UNKNOWN','ACCEPTED']`, 이어 `expireCommand` 뒤 `FAILED` 단언 통과. |
| `FIXF ⑤` 기준(고치기 전) | CI attempt 1과 같은 꼴로 1건 실패 | `MBT_RUNS=1 MBT_SEED=-1539867928 MBT_PATH="5:4:2:9:20:21" MBT_NO_SHRINK=1`. `Property failed after 1 tests`, `{ seed: -1539867928, path: "5:4:2:9:20:21", endOnFailure: true }`, `pay.2,1 운영 "FAILED" ≠ 명세 "ACCEPTED" [걸음 15: … restart()]`. |
| `FIXF ⑤` 고친 뒤 | 10/10 통과 | 같은 시드·경로·`MBT_RUNS=1` 10회. 매회 `Tests`가 `1 passed`(51 skipped, 총 52), exit 0. |
| `FIXF ⑥` 고친 뒤 | 2/2 파일 통과 | 전체 파일 2회. 매회 `Test Files 1 passed (1)`, `Tests 52 passed (52)`(369.43s·327.70s). **새 집중 시험이 52번째**다. |
| `FIXF ⑦` | 통과 | `turbo run typecheck --filter=@peaket/core-svc --filter=@peaket/purchase-svc`: 14/14 성공(캐시 12). `pnpm lint`: exit 0, eslint 출력 없음. `python -I -X utf8 tools/doc-check/check_all.py`: 오류 0·경고 23(기존) → 통과. |
| `FIXF ⑧` | 다음 열차에서 확인 | 이 가지에서는 돌리지 않는다. 다음 결합 열차의 `node / node`가 마지막 게이트다. |

- **§4.3 판정**: 시드 재현은 계획의 진단과 일치했다. 고치기 전 트리에서 `blockedSend` 뒤 `payment_confirm_job.next_attempt_at <= now()`가 참(때가 됨)이었고, `deadlinePasses(2)` 뒤 `restart`가 그 접수를 `payment.status = 'FAILED', failure_category = 'EXPIRED'`로 끝냈다(같은 하네스 경로를 고정 순서로 재현한 스크래치 시험, 커밋 안 함). 실패 자리는 `restart` 걸음이었고 `move`·`send`·`blockedSend`가 아니었다. 고친 뒤 같은 시드는 10/10 통과했다. B급 재계획 조건에 걸리지 않았다.
- **Docker**: `bash D:/ticketpass-locks/lock.sh take docker lane-fix-train-a-flake`로 `docker-2`를 잡고(2026-12-11 17:53:07) V-T40 시험을 모두 끝낸 뒤 `drop`으로 놓았다. demo의 `docker` 잠금은 건드리지 않았다.
- `git diff --check` 이상 없음.

## 9. 리뷰

### 계획 자체 점검

- **약화 없음**: N-T20 ②는 여전히 위조 토큰·잘못된 형 토큰이 아무것도 지우지 않음을 보고, GET 404도 본다. V-T40은 T11과 재시작의 결과 모름 처리를 그대로 두고, 하네스가 만든 명세 밖 상태만 없앤다. 새 집중 시험은 T11이 여전히 동작함을 이어서 확인한다.
- **결정성**: N-T20의 위조는 바이트 뒤집기라 확률이 없다. V-T40의 새 집중 시험은 `bulkhead: 1`과 정해진 걸음 순서로 같은 결과를 낸다. 시드 재현은 `MBT_SEED`·`MBT_PATH`로 같은 걸음 순서를 다시 돈다(경합 시험과 달리 무작위 모델은 스케줄러를 쓰지 않는다).
- **범위**: 시험 파일 셋과 계획 파일 하나뿐이다. 제품·계약·마이그레이션·명세·다른 시험은 그대로다.
- **열차**: 이 묶음은 `6a2927ebd` 위의 시험만 고침이다. `kind`·`tools` 잡은 이 변경과 무관해 그대로 초록불이어야 한다.
- **남는 위험**: Docker 잠금이 밀리면 V-T40 재현이 늦어진다. 그때는 N-T20을 먼저 끝내고, V-T40 재현 없이 완료라고 하지 않는다.

### 시험 리뷰

**판정: 통과.** 두 고침 모두 시험 쪽 결함을 정확히 닫았고, 새 집중 시험은 고치기 전 트리에서 실패하고 고친 뒤 통과하는 것을 시험 담당이 봤다. 바뀐 경로는 이 계획 파일과 시험 셋(`services/core-svc/test/fan-notify-http.test.ts`, `services/purchase-svc/test-int/payment-model.int.test.ts`, `services/purchase-svc/test-int/payment-model/system.ts`)뿐이고 제품 `services/*/src/`·계약·명세·마이그레이션은 그대로다. 그래서 이 묶음은 **시험만(test-only)으로 기록할 수 있다**. 시험 담당에게 남길 시험 결함은 없고, 검증·기록 담당이 지킬 것은 마지막 줄에 적는다.

- **N-T20 ②**: `good`을 base64url로 풀어 **MAC의 마지막 바이트 하나**를 `^ 0x01`로 뒤집고 다시 base64url로 만든다. 실제 토큰과 문자열이 같아질 수도, 같은 바이트로 풀릴 수도 없다. 시험은 제품을 부르기 전에 `forged !== good`과 디코드 바이트 다름을 단언해 그 전제를 스스로 지키고, 제품 단언(두 번 200·신청 남음·GET 404)은 그대로다. 독립 확인: 새 난수 키로 UUID 20,000개를 돌려 옛 `slice(0,-2)+'AA'`는 문자열 82·바이트 82건이 실제 토큰과 같아졌고(≈1/256), 그 82건은 모두 `AA`로 끝났다. 새 뒤집기는 문자열 0·바이트 0·제품 MAC 검증 통과 0이었다. 파일 3회 `8 passed (8)`, exit 0(15.08s·13.43s·13.80s).
- **V-T40 하네스**: `blockedSend`는 기존 두 위반 단언(작업 행 1개·대역에 요청 없음)을 그대로 둔 채 그 뒤에 `next_attempt_at`을 `command` 걸음과 같은 `FAR_MS`(115·893줄)로 되돌린다. 작업 행은 지우지 않는다. `restart`는 `CONFIRM_SENT`가 있는 행만 때가 되게 하므로(system.ts 946~952), 이 되돌리기는 '모델의 send는 작업 행의 때를 바꾸지 않는다'는 하네스 규칙을 복원할 뿐 T11을 숨기지 않는다. T11은 `expireCommand` 걸음(896~903줄)이 그대로 부르고 `confirmGateOf`(261줄) → `EXPIRE` → `FAILED(EXPIRED)`(runner 397~398줄)로 이어진다. 새 집중 시험은 재시작 뒤 `['UNKNOWN','ACCEPTED']`, `expireCommand` 뒤 `FAILED`를 둘 다 단언한다(1 passed·51 skipped, 총 52, 12.70s).
- **시드 재현**: 같은 시드 `-1539867928`·경로 `5:4:2:9:20:21`·`MBT_RUNS=1`·`MBT_NO_SHRINK=1`로 10회 모두 `1 passed`(51 skipped, 총 52, 55~61초). 고치기 전 같은 시드의 `pay.2,1 운영 "FAILED" ≠ 명세 "ACCEPTED"`·걸음 15 `restart()` 실패는 시험 담당이 FIXF ⑤에 기록했고, 실패 자리가 `restart`이며 `blockedSend`가 때가 된 작업 행을 남긴 것이 원인이라는 진단과 맞는다(§4.3의 B급 조건에 걸리지 않았다).
- **범위·안티패턴·수**: `git diff 6a2927ebd..HEAD`의 바뀐 경로는 계획 파일과 시험 셋뿐이다(`services/*/src` 0). `skip`·`only`·`todo`·`retry`·고정 대기·시간 한도 인상 없음(시험 파일 grep 0, 설정 무변경). `payment-model.int.test.ts`는 `test()` 27개 + 재생 19개 + `VARIANTS` 3개×2블록 = 52개이고, 새 집중 시험이 포함된 52가 계획 §5.3·§11과 맞는다.
- **검사·Docker**: `turbo run typecheck --filter=@peaket/core-svc --filter=@peaket/purchase-svc --force` 14/14(캐시 0), `pnpm lint` exit 0(출력 없음), `python -X utf8 tools/doc-check/check_all.py` 오류 0·경고 23(기존), `git diff --check` 0. Docker `docker-2`를 2026-12-11 18:44:27에 잡아 집중·시드를 돌린 뒤 놓았고, `who`가 `docker-2: 비어 있음`을 확인했다. demo `docker`는 `lane-local-demo` 그대로였다.
- **시험 이의 둘**: TO-1은 정확하다. 실제 충돌은 마지막 MAC 바이트가 `0x00`이라 토큰이 `AA`로 끝나는 1/256뿐이고, 20,000개 확인의 옛 충돌 82건도 모두 그 꼴이었다(`A`+`Q`/`g`/`w`는 Node 인코더가 내지 않으며 와도 바이트가 다르다). TO-2도 정확하다. 리뷰가 `-t "V-T40 집중(상한·재시작)"`를 그대로 돌려 `52 skipped`, exit 0을 재현했고(0개 실행이 초록불), 고친 `-t "상한·재시작"`은 `1 passed`였다.
- **검증·기록 조건**: 검증 담당은 계획 §6의 `-t` 원문 대신 TO-2의 고친 패턴을 쓰고 매회 `Tests 1 passed`를 확인한다. `test-int`를 `node node_modules/vitest/vitest.mjs`로 직접 돌릴 때는 `--config vitest.integration.config.mjs`를 붙인다(빠뜨리면 'No test files found'). 기록 담당은 `node tools/ci/records.mjs --next-r`가 2026-12-11 18:48 기준 **R-1020**을 내므로 계획의 R-1018(예상) 대신 도구 값으로 R을 정하고, `docs/verification.md` V-T40 행에 2026-12-11 집중 시험·52시험을, `lane2-cleanup.md:336`에 닫힘을 적는다. `docs/BUILD_ORDER.md`는 고치지 않는다.

## 시험 이의

### TO-1 시험 담당: 계획 §3.2의 '끝 두 글자 A + (A·Q·g·w)'는 실제 충돌 조건보다 넓다

- **관찰**: base64url 마지막 글자는 2비트만 뜻이 있고 나머지 4비트는 버려진다. 실제 토큰 끝 두 글자가 `AA`일 때(마지막 MAC 바이트 `0x00`)만 옛 `good.slice(0,-2)+'AA'`가 문자열까지 같아진다. `AQ`·`Ag`·`Aw`는 바이트 1·2·3이라 `AA`(0)와 다른 바이트로 풀린다. 스크래치에서 충돌 3건은 모두 끝이 `AA`였고, `A`+(`Q`·`g`·`w`) 꼴의 충돌은 1,622개 가운데 없었다(문자열·디코드 바이트 모두).
- **판정**: 고침(마지막 MAC 바이트 뒤집기)과 시험 판정에는 영향이 없다. §3.2의 원인 문장만 실제 조건보다 넓게 적혀 있다. §5.1의 주석과 시험은 그대로 두면 되고, 기록 담당이 §3.2를 인용할 때는 이 줄을 함께 본다.

### TO-2 시험 담당: 계획 §6의 `-t` 명령은 괄호 때문에 0개를 고른다

- **관찰**: Vitest `-t`는 정규식이다. `-t "V-T40 집중(상한·재시작)"`은 괄호를 그룹으로 읽어 실제 이름 `V-T40 집중(상한·재시작): …`과 맞지 않는다. 이때 Vitest는 실패가 아니라 **52 skipped, exit 0**을 낸다(시험 담당이 처음 받은 결과). `-t "V-T40 모델 기반 무작위 명령 순서(payment_proposed: 주문 2·시도 1)"`도 같은 이유로 0개다.
- **대신**: 괄호를 뺀 `-t "상한·재시작"`과 `-t "무작위 명령 순서\(payment_proposed: 주문 2·시도 1\)"`를 썼고, 모든 반복에서 `Tests` 줄의 `1 passed`를 확인했다. 검증 담당이 §6 명령을 그대로 쓸 때는 `Tests 1 passed`를 반드시 확인한다(0개 실행이 초록불처럼 보인다).

## 10. 검증

(검증 담당이 채운다. 돌릴 것: `FIXF ②~⑦`, `node tools/ci/trace-check.mjs --ids "N-T20,V-T40" --report <보고서>`, `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`. Docker가 필요한 `FIXF ④~⑥`은 Docker 차례를 잡아 돌린다.)

## 11. 기록

- **R-1018**(예상, 기록 담당이 `node tools/ci/records.mjs --next-r`로 확인): `docs/PROGRESS.md` 진행 로그에 한 줄, `docs/lanes/lane2-cleanup.md:336`의 V-T40 흔들림 줄을 이 고침으로 닫고, `docs/verification.md` V-T40 행에 2026-12-11 '상한 찬 send 뒤 재시작' 집중 시험과 52시험을 한 줄 더한다(과거 51시험·15:1 관측은 덮지 않는다).
- `docs/BUILD_ORDER.md`는 고치지 않는다(FIX 묶음). `node tools/ci/records.mjs`로 `docs/review/consistency-review.md` R 표와 `docs/00-summary.md` §4 줄을 맞춘다.
- 기록 커밋 게이트: `node tools/ci/records.mjs --check`, `python -X utf8 tools/doc-check/check_all.py`, `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`, `git diff --check`.

## 12. 열차 메모

- 이 묶음은 `6a2927ebd`(R-1017 결합 열차 머리) 위의 시험만 고침이다. 합친 뒤 `develop`에서 다음 결합 열차를 다시 세운다(현재 `train/combined-2026-12-11`은 실패한 커밋에 머물러 있다).
- 이미 실패한 실행 `48704404986`을 `gh run rerun --failed`로 다시 돌려도 같은 커밋이라 이 고침을 포함하지 않는다. **다음 열차**의 `node / node`에서 확인한다.
- `kind`·`tools`·`f028`·이미지 잡은 이 변경과 무관하다. 다음 열차에서 그 잡들이 다시 도는 것은 열차 규칙 때문이지 이 고침 때문이 아니다.
- 감독이 현재 열차를 급히 살려야 하면 이 가지의 시험 커밋을 열차 가지에 체리픽할 수 있다. 다만 기록·리뷰·검증은 `develop` 합친 뒤에 남기는 것이 원칙이다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_d9bd12cb6ffeBiq3JUSmKwKDVH | deepseek-v4.1-flash | 2026-12-11T16:55:00+09:00 | 2026-12-11T17:30:00+09:00 |
| test | ses_d9bbf33c5ffeLzRFCefYn6ID3K | deepseek-v4.1-flash | 2026-12-11T17:37:00+09:00 | 2026-12-11T18:40:00+09:00 |
| review | ses_d9b88f4f9ffebgInZKbtH03NG2 | deepseek-v4.1-flash | 2026-12-11T18:43:00+09:00 | 2026-12-11T18:58:00+09:00 |

## 기록

- **R-1021(2026-12-11, 기록 담당)**: 계획 `51f5cd4e8`·시험 `078c31368`·시험 리뷰 `45c8acd1a` 위에 기록 파일만 고쳤다. `docs/PROGRESS.md` 진행 로그에 R-1021 한 줄(크기 상한 40,960바이트를 지키려고 가장 오래된 R-1014 줄을 `docs/progress-archive.md` §6.19로 옮겼다), `docs/verification.md` V-T40 행에 2026-12-11 집중 시험·52시험, `docs/lanes/lane2-cleanup.md:336`의 V-T40 흔들림 줄을 이 고침으로 닫는 문장을 더했다. `docs/review/consistency-review.md`·`docs/00-summary.md` §4는 `node tools/ci/records.mjs`가 채웠다. `docs/BUILD_ORDER.md`는 고치지 않았다(FIX 묶음).
- **다음 열차가 마지막 게이트**: 이 가지에서는 CI를 돌리지 않았다. 다음 결합 열차의 `node / node`가 CI `48704404986`의 두 실패 자리(N-T20 ②·V-T40)에서 초록불이 되는지 확인하기 전에는 열차 CI를 통과했다고 말하지 않는다.
- 게이트: `python -I -X utf8 tools/doc-check/check_all.py` 오류 0(경고 23, 기존), `node tools/ci/records.mjs --check` 0, `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` 통과(시험만: plan 1·test 1·review 1·record 1), `git diff --check` 0.

## 감독에게

1. **판정: 시험만(test-only)**. N-T20 ②는 시험이 만든 '위조' 토큰이 실제 토큰과 같아질 수 있는 시험 설계 결함이다. V-T40은 제품이 정본 T11대로 기한 지난 접수를 `FAILED(EXPIRED)`로 끝낸 것이고, 하네스의 `blockedSend`가 명세에 없는 '때가 됨' 작업 행을 남겨 `restart` 걸음이 `expireCommand`까지 한꺼번에 한 것이다. 제품 코드·계약·명세는 바꾸지 않는다. 시드 재현이 §4.3의 조건에 걸리면 멈추고 B급으로 다시 계획한다.
2. **Docker**: 계획 담당은 Docker를 쓰지 않았다. N-T20은 Docker 없이 끝난다. V-T40 재현·새 집중 시험·전체 파일은 시험 담당이 Docker 잠금을 잡아 돌려야 한다. 잠금이 밀리면 N-T20을 먼저 끝내고, V-T40 재현 없이 완료라고 하지 않는다.
3. **열차**: 이 고침을 `develop`에 합친 뒤 다음 결합 열차를 다시 세워 `node / node`를 확인한다. 실패한 실행을 그대로 다시 돌리는 것으로는 이 고침이 들어가지 않는다. `kind`·`tools`·`f028`은 이 변경과 무관해 다음 열차에서도 초록불이어야 한다.
4. **새 시험 하나**: 계획은 52번째 집중 시험(`V-T40 집중(상한·재시작)`)을 더해 이 경계를 CI가 계속 지키게 한다. 최소 변경을 원하면 이 시험을 빼고 하네스 고침 + 시드 재현만 남길 수 있다. 그때는 `docs/verification.md`의 51시험 수를 그대로 둔다.
5. **기록**: R-1018(예상). `lane2-cleanup:336`의 V-T40 흔들림 줄을 닫고, `docs/verification.md` V-T40 행에 2026-12-11 집중 시험·52시험을 더한다. `docs/BUILD_ORDER.md`는 고치지 않는다.
6. **다음 열차 이름**: 감독이 정한다. 이 계획은 `train/combined-2026-12-11`을 이 커밋 위로 다시 세우거나 새 `train/next-*`를 만드는 두 길을 모두 열어 둔다. 어느 쪽이든 마지막 게이트는 다음 열차의 `node / node`다.
