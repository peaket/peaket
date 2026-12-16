# 작업 계획: FIX-comment-audit-suspects-2026-12-16 — 주석 대조에서 나온 의심 넷을 재현하고 결함 셋을 고친다

- **묶음**: `FIX-comment-audit-suspects-2026-12-16`(FX-T14, C-T43, SCR-015). B등급 코드 기능이다. 계획 → 시험 → 시험 리뷰 → 구현. 소유자 승인 "재현하고 고치기"(2026-12-16).
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/suspects-1216`, 가지 `fix/comment-audit-suspects-2026-12-16`, 기준 `9a34625cc`.
- **출처**: `docs/lanes/lane2-cleanup.md` 'COMMENTS-2026-12-16 …' 절. 이 파일은 작업 계획이고 규범이 아니다.
- **말 풀이**: '판'은 회차의 조사 기록을 그 시각에 얼려 둔 사본 한 번, '증거 묶음'은 그 판에서 뽑아 봉인한 파일 꾸러미, '간격 예외'는 대형 공연끼리 오픈을 30분 벌리는 규칙을 commander가 넘기는 일, '폴링'은 결과가 나올 때까지 되풀이해 묻는 일이다.

## 계획

### 1. 목표와 비목표

- **목표**: 결함으로 확인된 1·2·4번을 정본대로 움직이게 하고, 결함이 아닌 3번은 단위를 오해하게 하는 주석만 바로잡는다.
- **비목표**
  - purchase-svc의 동작은 한 줄도 바꾸지 않는다. 3번을 보다 찾은 환불 문제 둘(§6)은 이 묶음에 넣지 않는다.
  - 관제 화면에 [간격 예외로 올리기] 단추를 만들지 않는다.
  - 운영 명령 `SCALE_CHANGE`가 재인증 토큰을 나르게 하지 않는다.
  - 하루 검증이 보는 판의 범위(마지막 판만), 오류 코드, openapi를 바꾸지 않는다.

### 2. 판정표

| 번호 | 판정 | 영향 | 심각도 |
| --- | --- | --- | --- |
| 1 ops-svc 내보내기 차단 | **실제 결함** | 고정한 뒤 바뀐 기록으로 만든 증거가 기관·기획사·고소용으로 나간다. 경보(SEV2)는 울린다. 지금 운영 조립은 조사 기록 읽기가 막힌 대역(`UnavailableEvidenceInventory`)이라 봉인되는 묶음이 없어 아직 드러나지 않는다 | 중간(잠재) |
| 2 core-svc 간격 예외 | **실제 결함** | 훔친 commander 세션만으로 재인증 없이 간격 예외를 쓸 수 있다. 돈·좌석은 바뀌지 않지만 대형 공연 둘의 오픈이 겹치고, 내리기가 없어 되돌리지 못한다 | 중간(보안) |
| 3 purchase-svc `deadlineMs` | **결함 아님** | 없다. 아래 §3.3 | 주석만 |
| 4 팬 웹 굿즈 결제 결과 | **실제 결함** | 결제 중 다른 탭에 다녀오면 '결제 확인 중'에 머문다. 새로고침해야 풀린다. 결제와 주문은 그대로다 | 낮음~중간 |

### 3. 재현과 근거

모두 커밋하지 않은 임시 시험으로 돌렸고 파일은 지웠다. 기준 트리 `9a34625cc`, 의존 패키지 build 뒤, Docker 없이 돌렸다. 서비스 시험은 그 서비스 폴더에서 `node node_modules/vitest/vitest.mjs run test/<임시 파일> --silent=false --disable-console-intercept`로 출력까지 봤다.

#### 3.1 ops-svc 증거 묶음 내보내기

- **정본**: `docs/features/forensic-replay.md` §6.7.2 '검증' 행. 다르면 SEV2와 보안 사고 기록이고 '그 판을 쓰는 증거 묶음 내보내기를 막는다'.
- **코드**: `VerifyDailySnapshots`는 `main.ts`의 하루 정비에 이어져 있고 `MISMATCH`를 적는다. 그 값을 읽는 `isSnapshotExportBlocked`는 저장소 둘에 구현만 있고 부르는 곳은 시험뿐이다. `EvidenceBundles.export`는 묶음 자신의 파일·기록 해시(`#verifyBundle`)만 본다. 계획 F-04-12가 '실제 내보내기 경로가 그 값을 보는 것은 F-04-14다'라고 넘겼는데 F-04-14 계획에 그 항목이 없다.
- **재현**: `fraud-evidence-http.test.ts`의 바탕으로 묶음을 만들어 봉인하고 그 판을 `MISMATCH`로 적은 뒤 HTTP로 내보냈다.

```
bundle.queries.snapshots [1] status SEALED
isSnapshotExportBlocked true
export COMPLAINT 200
export PROMOTER 200
```

#### 3.2 core-svc 간격 예외

- **정본**: ADR-0078 결정 1 '규모 올리기'(commander가 재인증하고 사유를 적어 올린다), openapi `createOpsEventScaleChange`의 `X-Reauth-Token`('intervalException=true일 때 필수')과 403('재인증 없음'), `docs/features/control-tower.md` C-T43. `docs/planning/03-policies-glossary.md` POL-030도 commander가 재인증하고 사유를 적은 '간격 예외'로만 올린다고 한다.
- **다른 곳에서 보는가**: 보지 않는다.
  - gw-ops: 이 경로를 core-svc로 바로 보내고 액세스 토큰만 확인한다. 재인증 토큰은 '받는 서비스가 검증'이다(`docs/security/authz-matrix.md` §5 표).
  - ops-svc: 운영 명령 `SCALE_CHANGE`는 1인 명령이라 `reauthRequiredFor`가 거짓이고, `HttpCommandExecutor`가 `intervalException`을 토큰 없이 core-svc로 넘긴다. 즉 두 번째 우회로다.
  - core-svc: 처리기가 머리를 읽지 않고 `checkScaleChange`는 역할만 본다.
  - 이미 알던 빈칸이다. `docs/review/plans/BAT-620.md`가 '아직 검증하지 않는다'로 남겼고 뒤이은 묶음이 없다. 그때 없다던 검증기는 지금 core-svc에 있다(예매자 명단·배송 명단).
- **재현**: `ops-event.http.test.ts`의 바탕으로, 29분 차이의 LARGE가 있는 회차를 commander가 올렸다.

```
보낸 머리 x-user-id,x-session-id,x-user-aud,x-user-scope
토큰 없음 200 {"applied":true} 규모 LARGE
엉터리 토큰 200 {"applied":true}
```

#### 3.3 purchase-svc 승인 환불의 마감

- **코드**: `ApprovalRefunds`는 `nowMs + 300_000`(약 1.8조)을 넘긴다. `GrpcPaymentCancellations.cancel`은 `min(5_000, …)`, `GrpcTicketCancellations.cancel`은 `min(2_000, …)`으로 자른다. 공용 gRPC 가로채기가 요청의 남은 시간으로 한 번 더 줄인다.
- **재현**: 답하지 않는 로컬 gRPC 서버에 실제 어댑터로 불렀다.

| 넘긴 값 | 결제 취소 | 티켓 취소 |
| --- | --- | --- |
| 절대 시각(지금 + 300초) | `UNKNOWN`, 5,023ms | 시간 초과(4), 2,018ms |
| 남은 300초 | `UNKNOWN`, 5,006ms | 시간 초과(4), 2,015ms |
| 상한과 같은 값(5초·2초) | `UNKNOWN`, 5,017ms | 시간 초과(4), 2,012ms |

- **까닭**: 뜻한 값(300초)도 상한보다 길어서 어느 쪽으로 읽든 늘 상한이 이긴다. 너무 긴 마감은 생기지 않고, 시간 초과는 결제에서 `UNKNOWN` → `REFUND_PENDING`으로 정상 처리된다. 마감 단위 때문에 환불이 두 번 나가거나 결과 모름이 사라지는 길은 없다. 회차 일괄 환불(`start.ts`·`relay-app.ts`)도 절대 시각을 넘기고 같은 까닭으로 괜찮다.
- **정한 것**: 값은 그대로 두고 주석만 고친다. 값을 바꾸면 얻는 것 없이 A등급 환불 코드를 건드린다.

#### 3.4 팬 웹 굿즈 결제 결과

- **정본**: `docs/frontend.md` §3.6 '결제 결과 기계'(화면이 보이는 동안 10분까지 확인한다). 부품 머리말이 이 절을 정본으로 든다. 같은 절을 구현한 예매 결과(`booking-result/model/result-runtime.ts`)는 조회를 시작할 때 `timer`를 비워 바르게 움직인다.
- **재현**: 부품을 esbuild로 묶고 React만 대역으로 바꿔 실제 `useEffect` 본문을 돌렸다. 서버 답은 늘 `ACCEPTED`다.

```
    5ms 조회 1회 (탭 visible)
  317ms 탭 → hidden
  969ms 조회 2회 (탭 hidden)
 3332ms 탭 → visible
 8340ms 다시 보인 뒤 5초 동안 조회 0회
```

- **까닭**: 타이머가 실행된 뒤에도 `timer`에 옛 번호가 남는다. 숨은 탭에서는 다음 타이머를 두지 않으므로 '예약 없음'인데, 다시 보일 때의 조건 `timer === undefined`는 '예약 있음'으로 읽는다.
- **같은 자리의 작은 결함**: 첫 조회가 바로 끝난 상태(예 `FAILED`)면 반대로 `timer`가 빈 채라 다시 볼 때마다 한 번 더 묻는다(재현: 조회 1회). 아래 고침이 함께 막는다.

### 4. 설계와 손댈 파일

| 번호 | 파일 | 고침 | 역할 |
| --- | --- | --- | --- |
| 1 | `services/ops-svc/src/modules/investigations/application/fraud-evidence.ts` | `export`에서 `#verifyBundle` 바로 뒤, 양식을 가르기 전에 묶음이 쓴 판(`bundle.queries.snapshots`)마다 `isSnapshotExportBlocked(bundle.eventId, 판)`을 본다. 하나라도 참이면 지금과 같은 409 `evidence-integrity-mismatch`다. `AUTHORITY`는 내보낼 때 마지막 판을 다시 읽으므로 그 판도 `inventory.read` 전에 본다. 봉인한 묶음에 판 목록이 없으면 마지막 판으로 본다 | impl |
| 1 | `…/application/verify-daily.ts` | 주석의 '내보내기 차단 판정'이 어디서 쓰이는지(`EvidenceBundles.export`)를 적는다 | impl |
| 2 | `services/core-svc/src/modules/catalog/domain/scale-change-reauth.ts`(새 파일) | 포트 `ScaleChangeReauth.verify(token: string \| undefined, o: { accountId: string; sessionId: string }): Promise<boolean>`와 주입 열쇠 `SCALE_CHANGE_REAUTH`. 확인하지 못하면 던진다 | impl |
| 2 | `…/catalog/adapters/jwks-scale-change-reauth.ts`(새 파일) | `shop/adapters/jwks-merch-export-reauth.ts`와 같은 꼴. 다른 값은 `audience: 'ops'`, `act: 'OPS_COMMAND'`다. 주소가 없을 때 쓰는 늘 거절하는 대역도 둔다 | impl |
| 2 | `…/application/change-event-scale.ts`, `…/inbound/ops-event.controller.ts` | 처리기가 `x-reauth-token`과 계정·세션을 넘긴다. 유스케이스는 `intervalException`이고 역할이 commander일 때 공연 행 잠금을 잡기 전에 확인한다. 거짓이면 403 `reauth-required`, 던지면 503 `reauth-unavailable`. commander가 아니면 지금처럼 `commander-required`가 난다 | impl |
| 2 | `…/catalog/catalog.module.ts`, `services/core-svc/src/app.module.ts` | 이미 있는 `exportJwks`·`reauthJti`로 조립한다. 새 환경 값은 없다. 메모리 조립은 시험이 `scaleChangeReauth`로 대역을 넘기고, 넘기지 않으면 늘 거절이다 | impl |
| 3 | `services/purchase-svc/src/modules/refund/application/approval-refund.ts`, `…/refund/domain/ports.ts` | 주석만. 어댑터가 `deadlineMs`를 남은 ms로 읽고 상한으로 자른다는 것, 승인 환불은 절대 시각을 넘겨 늘 상한이 된다는 것을 적는다 | impl |
| 4 | `apps/web/src/_pages/shop-checkout/ui/ShopResultLive.tsx` | 조회를 시작할 때 `timer`를 지우고 비운다. 지금 단계를 지역 변수에도 두고, 다시 보일 때 `nextShopPollMs(단계, 경과, true) !== null`일 때만 묻는다(예매 결과와 같은 조건). 머리말·`onVisible` 주석도 맞춘다 | impl |

4번 고침은 임시로 넣어 같은 스크립트로 확인하고 되돌렸다. 다시 보인 직후 조회가 이어졌고(5초 동안 5회), 첫 답이 `FAILED`면 더 묻지 않았다(0회).

**정본에 쓴 것**: 간격 예외 토큰의 작업 묶음 값이 정본에 없었다. `docs/security/authz-matrix.md` §6 표에 한 줄을 더해 `OPS_COMMAND`로 정했다(추천 적용 2026-12-16). 규모 올리기는 이미 운영 명령의 한 종류(`SCALE_CHANGE`)이고 identity-svc가 관제 세션에 주는 값이라 새 값이 필요 없다. 방향을 바꾸지 않아 ADR은 쓰지 않는다.

### 5. 시험 목록

| 이름 | 파일 | 단언 | 정본 자리 | 기준 트리 |
| --- | --- | --- | --- | --- |
| `FX-T14 ⑬ 세부 1 판이 MISMATCH면 그 판을 쓰는 묶음은 양식 셋 모두 409다` | `services/ops-svc/test/fraud-evidence-http.test.ts` | `AUTHORITY`(승인된 요청 포함)·`PROMOTER`·`COMPLAINT` 모두 409 `evidence-integrity-mismatch`, `EXPORTED` 기록 0, 제출 파일 만들기 0 | forensic-replay §6.7.2 '검증' | 실패 |
| `FX-T14 ⑬ 세부 2 판이 다시 OK가 되면 내보낸다` | 같음 | `OK`로 적은 뒤 200 | 같음 | 통과(회귀) |
| `FX-T14 ⑬ 세부 3 묶음이 쓰지 않은 판의 불일치는 PROMOTER·COMPLAINT를 막지 않고, 마지막 판을 다시 읽는 AUTHORITY는 막는다` | 같음 | 묶음은 판 1, 판 2가 `MISMATCH`: 200·200·409 | 같음 '그 판을 쓰는' | 실패 |
| `C-T43 ⑬ 세부 1 commander 간격 예외는 재인증 토큰이 없거나 거절되면 403이고 규모가 그대로다` | `services/core-svc/test/ops-event.http.test.ts` | 403 `reauth-required`, 규모 `MEDIUM`, 판 그대로 | openapi 403, ADR-0078 결정 1 | 실패 |
| `C-T43 ⑬ 세부 2 확인을 통과하면 올리고, 확인기 장애는 503이다` | 같음 | 200·`LARGE`, 503 `reauth-unavailable`·규모 그대로 | authz-matrix §6 | 실패(503 쪽) |
| `C-T43 ⑬ 세부 3 간격 예외가 아닌 올리기는 재인증을 묻지 않고, operator의 예외는 commander-required다` | 같음 | 확인기 호출 0 | ADR-0078 결정 1 | 통과(회귀) |
| `C-T43 ⑭ [ASVS v5.0.0-8.3.1] 재인증 토큰의 대상·작업 묶음·세션·계정·패스키·한 번 쓰기를 본다` | `services/core-svc/test/scale-change-reauth.test.ts`(새 파일) | `aud` ops·`act` `OPS_COMMAND`만 참. `BOOKER_EXPORT`·다른 세션·다른 계정·passkey 없음·같은 `jti` 둘째는 거짓. 키 묶음·jti 저장소 장애는 던진다 | authz-matrix §6, guidelines §7 | 실패(파일 없음) |
| `SCR-015 결과 ⑥ 숨은 탭에서 조회가 한 번 돈 뒤 다시 보이면 바로 이어 묻는다` | `apps/web/src/_pages/shop-checkout/ui/shop-result-polling.test.mjs`(새 파일) | 다시 보인 직후 조회 +1, 이어서 다음 예약이 있다. 숨은 동안에는 예약 0 | frontend §3.6 | 실패 |
| `SCR-015 결과 ⑦ 끝난 결제와 10분이 지난 결제는 다시 보여도 묻지 않는다` | 같음 | `FAILED` 뒤, 접수 10분 뒤 모두 조회 +0 | 같음 | 실패(`FAILED` 쪽) |

시험 담당에게:

- 지금 있는 `C-T43 LARGE 간격 충돌은 409이고 commander 예외로만 통과한다`(단위)와 `test-int/ops-event.int.test.ts`의 'commander 예외로 통과'는 재인증 없이 200을 기대한다. 결함을 굳힌 단언이므로 시험 담당이 토큰을 확인해 주는 대역을 넘기도록 고친다.
- 토큰 만들기는 `services/core-svc/test/shop-merch-export-reauth.test.ts`와 `shop-reauth-fixtures.ts`의 방법을 본다.
- 웹 시험은 소스 글자를 찾는 방식으로 쓰지 않는다. `esbuild`(apps/web의 개발 의존성)로 부품을 묶으며 `react`·`react/jsx-runtime`·`next/link`·`../api/orders`·`@/entities/product`(`/browser`)만 대역으로 바꾸고 `tsconfigRaw`의 `jsxImportSource`를 `react`로 덮으면 실제 `useEffect`가 돈다. 시계는 `node:test`의 가짜 타이머를 쓴다.

### 6. 새로 찾은 것(이 묶음에서 고치지 않는다)

3번의 '이중 환불·결과 모름'을 따지다 마감과 상관없는 문제 둘을 찾았다. 둘 다 돈이라 A등급이고 승인받은 넷에 들지 않으므로 소유자 결정을 받는다. 고치기로 하면 A등급 묶음(`Batch-Grade: A`) 하나로 따로 한다.

- **여러 주문을 묶은 재량 면제의 이중 환불**: 둘째 주문부터의 취소 ID가 실행할 때마다 `randomUUID()`다. 결제 취소 뒤 행 쓰기가 실패하고 같은 승인을 다시 실행하면(ops-svc는 FAILED 승인을 다시 실행하게 한다) 결제사 멱등키가 달라진다. 재현(주문 둘, 면제 150,000원, 첫 행 쓰기 실패): 첫 주문은 같은 ID로 두 번이라 안전하고, 둘째 주문은 다른 ID로 50,000원이 두 번 나갔다. payment-svc는 남은 결제액 안이면 새 ID의 부분 취소를 받는다(코드로 읽음).
- **표가 둘 이상인 주문의 결과 모름**: 결제에는 합계 200,000원을 취소 ID 하나로 보내고 행은 100,000원씩 둘로 적는다(재현). 환급 실행기는 행의 금액으로 다시 부르므로 payment-svc가 같은 ID의 금액 다름(`AMOUNT_MISMATCH`)으로 거절하고, 다시 시도가 다 차면 실패 건이 된다(코드로 읽음). 이중 환불은 아니고 자동 환불이 멈춘다.

그 밖의 작은 것 둘(규모 올리기 사유가 남지 않음, SCR-048 간격 예외 단추 없음)은 `docs/lanes/lane2-cleanup.md`에 적었다.

### 7. 차례와 명령

```bash
corepack pnpm install --frozen-lockfile --prefer-offline
corepack pnpm exec turbo run build --filter=@peaket/ops-svc^... --filter=@peaket/core-svc^... --filter=@peaket/purchase-svc^...
corepack pnpm --filter @peaket/ops-svc test test/fraud-evidence-http.test.ts
corepack pnpm --filter @peaket/core-svc test test/ops-event.http.test.ts test/scale-change-reauth.test.ts test/change-event-scale.test.ts
corepack pnpm --filter @peaket/web exec node --test src/_pages/shop-checkout/ui/shop-result-polling.test.mjs
corepack pnpm exec turbo run typecheck --filter=@peaket/ops-svc --filter=@peaket/core-svc --filter=@peaket/purchase-svc --filter=@peaket/web
corepack pnpm lint
# Docker가 필요하다(잠금을 잡고 돌린다). ops-svc 통합 시험은 core-svc 원본을 띄운다(CLAUDE.md)
corepack pnpm --filter @peaket/core-svc test:integration test-int/ops-event.int.test.ts
corepack pnpm --filter @peaket/ops-svc test:integration test-int/command-execution.int.test.ts
```

합치기 전에는 core-svc·ops-svc 통합 시험 전체와 웹의 첫 JS 예산을 본다(`docs/architecture.md` §8.6 절차 8).

### 8. 남은 위험

- 재인증 토큰은 확인하는 순간 쓰인다. 그 뒤 409·422로 끝나면 commander가 다시 인증해야 한다. 잠금 안에서 외부 키 묶음을 읽지 않으려고 받아들인다.
- 배포 값(N-4): 구현 때 `deploy/workloads/core-svc/values.yaml`에 공개키 묶음 주소를 ops-svc와 같은 값으로 넣었다. 대기열 Redis 주소는 Secret 몫이라 아직 비어 있고, 그대로 운영에 올리면 올바른 토큰도 여전히 403이다(닫힌 한 번 쓰기 저장소가 거절한다. 닫히는 쪽이고 예매자 명단 내려받기와 같다). 남은 값은 `docs/lanes/lane2-cleanup.md`에 적었다.
- 한 번 쓰기는 서비스마다 따로다(N-2, `docs/data.md` §3 `reauth:jti`). `OPS_COMMAND` 토큰 하나가 5분 안에 ops-svc와 core-svc에서 한 번씩 통할 수 있다. 토큰과 그 commander 세션을 함께 가져야 하므로 받아들인다.
- 하루 검증은 마지막 판만 본다. 옛 판으로 만든 묶음은 새 판이 생긴 뒤 그 옛 판이 바뀌어도 걸리지 않는다. 정본은 '회차의 판'이라고만 적어 모든 판인지 분명하지 않다. 묶음 파일 자체의 해시는 따로 매일 본다.
- 같은 멱등 키로 다시 온 내보내기는 막히기 전의 첫 답을 그대로 준다. 지금 묶음 해시 불일치도 같다.

## 실패 확인

시험 담당 `suspects-1216-test`, 2026-12-16, 작업 폴더. 아래의 '임시 구현'은 확인한 뒤 모두 되돌렸고 커밋에는 시험과 이 문서만 있다. 여기서 '잘못 만든 구현'은 있을 법한 실수를 일부러 넣은 것이다.

### 구현 전 트리

| 파일 | 명령(그 작업 공간 폴더에서) | 결과 | 실패한 까닭 |
| --- | --- | --- | --- |
| `services/ops-svc/test/fraud-evidence-http.test.ts` | `node node_modules/vitest/vitest.mjs run test/fraud-evidence-http.test.ts` | 39개 중 3개 실패(FX-T14 ⑬ 세부 1·3·4) | 판이 `MISMATCH`인데 `AUTHORITY` 201, `PROMOTER` 200, `COMPLAINT` 200 |
| `services/core-svc/test/ops-event.http.test.ts` | `… run test/ops-event.http.test.ts test/scale-change-reauth.test.ts test/change-event-scale.test.ts` | 12개 중 2개 실패(C-T43 ⑬ 세부 1·2) | 토큰이 없어도, 확인기가 장애여도 200 |
| `services/core-svc/test/change-event-scale.test.ts` | 같음 | 2개 중 1개 실패(C-T43 ⑬ 세부 4) | 거절하는 확인기를 넘겨도 올라감 |
| `services/core-svc/test/scale-change-reauth.test.ts`(새 파일) | 같음 | 파일째 실패(시험 5개) | 확인기 파일이 아직 없음 |
| `apps/web/src/_pages/shop-checkout/ui/shop-result-polling.test.mjs`(새 파일) | `node --test src/_pages/shop-checkout/ui/shop-result-polling.test.mjs` | 19개 중 9개 실패 | 숨었다 다시 보이면 조회가 이어지지 않음(⑥ 세부 1·3). 열자마자 끝났거나 10분이 지난 결제를 다시 물음(⑦ 일곱) |
| `services/core-svc/test-int/ops-event.int.test.ts`(Docker) | `corepack pnpm run test:integration test-int/ops-event.int.test.ts` | 6개 중 1개 실패 | 실제 DB에서도 토큰 없는 간격 예외가 200 |

통과한 새 시험은 지금 동작을 지키는 것이다(FX-T14 ⑬ 세부 2, C-T43 ⑬ 세부 3, 결과 ⑥ 세부 2·⑧ 등).

### 임시 구현

- **맞는 구현**: §4대로 넣으니 ops-svc 39개, core-svc 19개, 웹 19개, core-svc 통합 6개가 모두 통과했다. core-svc는 시험까지 타입 검사도 통과했다.
- **잘못 만든 구현**: 모두 한 개 넘게 실패했다.

| 대상 | 넣은 실수 → 걸린 시험 |
| --- | --- |
| 1 내보내기(⑬ 세부) | 마지막 판만 봄 → 3. 묶음의 판만 봄 → 3·4. `AUTHORITY`만 막음 → 1·4. 검증한 판을 모두 막음 → 2·3·4. 기록을 읽고 제출 파일을 만든 뒤에 막음 → 1·3 |
| 2 유스케이스·처리기 | 장애를 403으로, 장애를 통과로 → ⑬ 2, ⑭ 4. 머리가 있기만 하면 통과 → 여섯. 예외가 아니어도 물음 → 여덟. `LARGE`일 때만 물음 → ⑬ 1. 잠금 안에서 물음 → ⑬ 4. 세션을 잘못 넘김 → ⑬ 2, ⑭ 3·4 |
| 2 확인기·조립 | `BOOKER_EXPORT` 그대로, 한 번 쓰기 안 봄 → ⑭ 1~4. 계정 안 봄, 패스키 안 봄 → ⑭ 1·3. 키 묶음 장애나 한 번 쓰기 저장소 장애를 거짓으로 → ⑭ 2·4. 안 이으면 통과 → ⑭ 5. 운영 조립에 잇지 않음 → 통합 1개 |
| 4 이어 묻기 | `timer`만 비움 → ⑦ 열넷. 비우지 않음 → ⑥ 1·3. 답 기다림을 안 봄, 남은 예약을 안 봄 → ⑥ 2. 오류로 끝난 단계를 안 적음 → ⑦ 여섯. 10분을 안 봄 → ⑦ 둘. 숨은 탭에도 예약 → ⑥ 1, ⑦ 하나. 떠날 때 안 치움 → ⑧ |

### 계획에 더한 것과 구현 담당이 알 것

- **더한 시험**: FX-T14 ⑬ 세부 4(판 목록이 없는 봉인 묶음은 마지막 판으로 봄), C-T43 ⑬ 세부 4(잠금 전에 확인), C-T43 ⑭ 세부 2~5(장애는 던짐, 실제 토큰으로 HTTP 끝까지, 안 이은 조립은 403), 결과 ⑥ 세부 2·3과 ⑧(화면을 떠난 뒤).
- **시험이 정한 이름**: 생성자는 `new ChangeEventScale(sales, clock, reauth)`, `run` 입력에 `accountId`·`sessionId`·`reauthToken`이 더해진다. 확인기는 `catalog/adapters/jwks-scale-change-reauth.ts`의 `JwksScaleChangeReauth({ jwksUrl, issuer, jti, clock, fetch })`, 포트 타입은 `catalog/domain/scale-change-reauth.ts`의 `ScaleChangeReauth`다. 메모리 조립은 `AppModule.register({ memory: true, scaleChangeReauth })`다.
- **간격 예외는 부딪치는 공연이 없어도 토큰이 필수다.** openapi가 '`intervalException=true`일 때 필수'라고 적었다. 확인기는 한 요청에 한 번만 부른다.
- **통합 시험은 운영 조립을 그대로 쓴다.** 시험이 로컬 HTTP로 공개키 묶음을 주고 `exportJwks`·`reauthJti`만 넘긴다. 대역을 넘기지 않으므로 DB 조립에 잇는 것을 빠뜨리면 걸린다.
- **4번**: 끝난 단계에는 오류로 끝난 셋(`gone`·`notAccepted`·`expired`)도 든다. 지역 변수에 이 셋도 적어야 한다.
- 구현 전에는 core-svc 타입 검사가 새 파일·새 칸이 없다고 실패한다. 구현하면 풀린다.

## 시험 결과

구현 담당 `suspects-1216-impl`, 2026-12-16. 기준은 `origin/develop` `ca0a90bff` 위로 옮긴 가지다. 고정한 시험 파일은 고치지 않았다.

| 확인 | 결과 |
| --- | --- |
| 고정 시험 | ops-svc 39개, core-svc 19개, 웹 19개, core-svc 통합 `ops-event.int.test.ts` 6개(실제 DB) 모두 통과 |
| 타입 검사(ops·core·purchase·bundle·web), `pnpm lint` | 통과 |
| 단위 전체 | purchase-svc 4,821개, core-svc 1,707개 통과. ops-svc는 파일 287개 중 14개, 웹은 1,600개 중 3개가 첫 실행에서 실패 |
| 통합 전체 | 첫 실행에서 실패한 파일이 core-svc 95개 중 9개, ops-svc 97개 중 3개, purchase-svc 96개 중 3개 |
| 실패한 파일만 다시 | 단위 14개 파일과 웹 파일 하나, 통합 15개 파일 모두 통과 |
| 배포 값·메시 정적 시험 | 108개 통과 |
| 문서 점검 | 오류 0 |

- **첫 실행의 실패**: 다른 세션의 시험과 겹쳐 장비가 바쁠 때 났다. 단위와 core-svc 통합의 오류는 준비·시험·Redis 마감의 시간 초과와, 자식 프로세스가 제때 답하지 않은 것이었다. ops-svc·purchase-svc 통합은 시간 초과 말고 값이 다른 단언 실패도 있었다. 이번에 고친 코드의 시험이 아니고 다시 돌려 모두 통과했지만, 하나하나의 까닭은 파고들지 않았다. 한 번에 모두 통과한 전체 실행은 없으므로 CI에서 확인한다.
- **돌리지 않은 것**: 웹 첫 JS 예산과 브라우저 검사.
- **리뷰 참고의 처리**: N-1 공용 확인기를 쓴다. N-2 §8과 `docs/data.md` §3에 적었다. N-3 `Retry-After` 5초다. N-4 공개키 묶음 주소를 배포 값에 넣고 나머지는 `docs/lanes/lane2-cleanup.md`에 남겼다. N-5 빈 목록도 마지막 판으로 본다.

## 리뷰

### 1차 (2026-12-16, 시험 `dbeddfff0`)

- **판정**: 통과, 고침 필요 없음. **시험을 고정한다.**
- **돌린 것**: 지금 트리에서 ops-svc 39개 중 3개, 웹 19개 중 9개, core-svc는 시험 3개와 새 파일 하나가 '실패 확인'과 같은 까닭으로 실패한다. §4대로 리뷰 담당이 따로 쓴 임시 구현에서는 ops-svc 39개, core-svc 19개, 웹 19개가 모두 통과했고 core-svc 타입 검사도 통과했다(임시 구현은 되돌렸다). 통합 시험 `ops-event.int.test.ts`는 이 셸에서 Docker를 찾지 못해 돌리지 못했고 읽기만 했다.

| 본 것 | 결과 |
| --- | --- |
| 재인증 | 서명·토큰 종류·만료·계정·세션·대상·작업 묶음·패스키·한 번 쓰기를 실제 서명한 토큰으로 확인기와 HTTP 양쪽에서 본다. 공개키 묶음 장애와 한 번 쓰기 저장소 장애는 모두 503이고 규모가 그대로다. ops-svc `JwksApprovalVerifier`와 같은 규칙이다 |
| 작업 묶음 `OPS_COMMAND` | 맞다. openapi의 관제 재인증 요청이 받는 값이고, 관제 화면이 이미 이 값으로 패스키까지 확인한 토큰을 받는다(같은 SCR-048의 판매 중지도 이 값이다). 정상 commander가 막히지 않는다. 지금 화면은 간격 예외를 보내지 않으므로 깨지는 화면도 없다 |
| gw-ops | `X-Reauth-Token`을 지우지 않는다. 지우는 머리 목록에 없고 교차 출처 허용 머리에 있다. 로컬 관제 프록시도 그대로 넘긴다 |
| 고친 C-T43 시험 | 약해지지 않았다. 단위는 409·403 단언이 그대로고 마지막 200에만 토큰을 붙였다. 통합은 토큰 없음과 다른 작업 묶음의 403, 규모·판 그대로를 더했다 |
| 내보내기 | 양식 셋(`EvidenceExportKind` 전부)이 막히고 흔적이 남지 않는다. `OK`로 돌아온 판과 쓰지 않은 판은 나간다 |
| 이어 묻기 | 실제 부품의 `useEffect`와 실제 간격 함수를 가짜 시계로 돌려 조회 수와 화면 제목을 본다. 소스 글자를 찾지 않는다 |

**참고**(시험 고정을 막지 않는다)

- N-1 발급자가 다른 토큰은 틀린 토큰 목록에 없다. 공용 확인기가 발급자를 꼭 받고 그 시험(`packages/platform/test`)이 거절을 본다. 구현은 공용 확인기를 쓰고 직접 풀지 않는다.
- N-2 한 번 쓰기는 서비스마다 따로다(`docs/data.md` §3 `reauth:jti`). core-svc는 대기열 Redis, ops-svc는 재인증 Redis를 쓰므로 `OPS_COMMAND` 토큰 하나가 5분 안에 두 서비스에서 한 번씩 통할 수 있다. 토큰과 그 commander 세션을 함께 훔쳐야 하고 이미 있는 한계와 같은 종류라 받아들인다. §8에 남은 위험으로 더하고, 그 표의 'core-svc 명단 내려받기는 대기열 Redis'에 규모 올리기를 함께 적는다.
- N-3 503의 `Retry-After`는 시험이 보지 않는다. ops-svc와 같게 5초로 둔다(`docs/features/control-tower.md` §3). openapi의 이 경로에는 503 응답이 적혀 있지 않다.
- N-4 배포 값: 로컬 데모(`deploy/envs/local/demo/core-svc.yaml`)에는 공개키 묶음 주소·발급자·대기열 Redis가 다 있다. `deploy/workloads/core-svc/values.yaml`은 비어 있고 이를 보는 시험도 없다. 그대로 운영에 올리면 올바른 토큰도 늘 403이고 시작할 때 알리지 않는다. 운영은 아직 없고 다른 공통 값도 같은 자리에서 비어 있어 막지 않는다. §8이 넘긴 F-09-2의 단계 BAS-050·BAS-060은 이미 체크됐으므로, 기록 담당이 `docs/lanes/lane2-cleanup.md`에 '운영 값 세 개(`PEAKET_IDENTITY_JWKS_URL`·`PEAKET_IDENTITY_ISSUER`·`PEAKET_QUEUE_REDIS_URL`)'를 남긴다.
- N-5 판 목록이 빈 배열인 묶음은 시험이 보지 않는다(목록 칸이 없는 것만 본다). 구현은 빈 배열도 '목록 없음'으로 보고 마지막 판을 확인한다.
- N-6 서버 오류 뒤의 다시 묻기(2초)는 숨은 탭과 10분 상한을 보지 않는다. 전부터 있던 동작이고 이 묶음의 목표 밖이다. '숨은 동안 예약 0'은 정상 답일 때만 시험한다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | suspects-1216-plan | claude-opus-5-5 | 2026-12-16T19:15+09:00 | 2026-12-16T19:35+09:00 |
| test | suspects-1216-test | claude-opus-5-5 | 2026-12-16T19:37+09:00 | 2026-12-16T19:58+09:00 |
| review | suspects-1216-review | claude-opus-5-5 | 2026-12-16T20:00+09:00 | 2026-12-16T20:05+09:00 |
| impl | suspects-1216-impl | claude-opus-5-5 | 2026-12-16T20:06+09:00 | 2026-12-16T21:22+09:00 |
