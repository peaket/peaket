# 기능 계획: F-07-12-todo(파트너 홈 할 일 카드 세 칸의 원천 연결, SCR-062)

- **무엇**: 이 기능을 시작할 때 만든 작업 목록이다(docs/architecture.md §8.6 4의 1). 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **바탕**: 작업 폴더 `D:/ticketpass-todo`(임시 worktree), 기준 `develop` = `188fc887f`. 2026-12-21 작성. §8의 결정 둘은 같은 날 소유자가 정했다(Q-1 (나) 셋 다 gRPC, Q-2 (가) 회차 목록 넘기기, ADR-0506).
- **Batch-Grade: B [가정]**. 파트너가 자기 숫자 셋을 읽기만 한다. 돈·좌석·대기 순번의 상태를 바꾸지 않는다. 정산 이의 기한은 돈과 이어지지만 표시용 개수와 가장 이른 기한만 읽고, 이의를 받는 판단(payment `transitionStatement`)은 건드리지 않는다. 다만 다른 파트너의 개수가 섞이지 않게 하는 테넌트 경계는 F-07-12처럼 A에 준해 시험한다.
- **차례**: 계획 → 시험(구현 전 트리에서 실패를 봄) → 시험 리뷰(새 세션) → 지적 반영 → 시험 고정 → 구현 → 기록(ADR-0372·0373).
- **정본**: openapi `PartnerTodoSummary`(설명 "정본 서비스가 답하지 않은 칸은 null"), d5 §6.2(SCR-062 할 일 카드), `docs/features/settlement.md` §4.4 '통지·이의·확정의 구현 규칙'(이의 기한·`NOTIFIED`)과 상태 표, `docs/features/identity.md` §6.1(현장 스태프 초대), 파트너 현장 운영(SCR-037, openapi `getPartnerEventGateStatus`의 `openFlags`), `docs/architecture.md` §3.2(서비스 사이 통신)·§5 '시간 초과 기본값', `docs/api/guidelines.md` §8.1, `docs/security/asvs/catalog-review.md`, `docs/api/proto/README.md` §2(패키지·데드라인·부르는 쪽 확인)·§3(호출 목록), ADR-0285 결정 9(메시 부르는 쪽 목록), ADR-0506(이 기능의 결정).
- **넘겨받은 위험**: `docs/review/plans/F-07-12.md` §0 '할 일 카드…이번엔 null', §3.2 운영 확인 '할 일 카드 원천 없음' 행, §8 RV-03.

## 0. 넘겨받은 것과 경계

지금 core-svc `partnerTodo`는 반려된 판매 승인 수만 세고 나머지 셋을 늘 `null`로 돌려준다(DB `drizzle-catalog-repository.ts:651`, 메모리 `memory-catalog-repository.ts:605`). 화면은 `null`을 '확인할 수 없음'으로 그린다(`apps/partner/src/_pages/partner-home/model/live.ts:198`). 이번에 core-svc가 세 원천 서비스에 개수를 물어 세 칸을 채운다.

| 칸 | 원천(소유 서비스·표) | 이번 기능 |
| --- | --- | --- |
| `settlementDisputeDueCount`·`settlementDisputeEarliestDueAt` | payment-svc `settlement_statement`(`promoter_id`·`status`·`dispute_due_at`) | **이번에 채움** |
| `openGateFlagCount` | ticket-svc `gate_flag`(`event_id`·`status`). **`promoter_id` 칸이 없다** | **이번에 채움**(테넌트 거르기는 Q-2) |
| `pendingStaffInvitationCount` | identity-svc `staff_assignment`(`promoter_id` nullable·`status`·`invite_expires_at`) | **이번에 채움** |
| `rejectedSaleReviewCount` | core-svc `production` | **바꾸지 않음** |
| 화면(`apps/partner`) | `live.ts` `todoCardsOf` | **바꾸지 않음**. 0은 '0건', null은 '확인할 수 없음' 그대로. 정산 이의 카드의 링크·문구는 회귀만 본다 |
| openapi `PartnerTodoSummary` | 공개 계약 | **바꾸지 않음**(칸·nullable 그대로) |

## 1. 선행 확인(2026-12-21, `2cd31f2e6`)

| # | 확인한 것 | 자리 | 뜻 |
| --- | --- | --- | --- |
| P-01 | 이의할 수 있는 정산서는 `NOTIFIED`이고 기한 시각부터 닫힌다(기한 1ms 전은 받음) | settlement.md §4.4 '이의 기한', 상태 표 `NOTIFIED` 행 | 개수 = `status = 'NOTIFIED' AND dispute_due_at > now`. `DISPUTED`는 이미 이의한 것이라 세지 않는다 |
| P-02 | `settlement_statement`에 `(promoter_id, kind, created_at, id)` 색인은 있고 `(promoter_id, status)` 색인은 없다 | payment `adapters/db/schema.ts:64` | 파트너 하나의 정산서는 많지 않아 지금 색인으로 충분한지 EXPLAIN으로 본다(I-06) |
| P-03 | 열린 이상 표시는 `gate_flag.status = 'OPEN'`이고 회차 단위로만 센다(`gateSummary`) | ticket `drizzle-scanner-gate-store.ts:591` | 파트너 단위로 세려면 회차 목록이 필요하다(Q-2) |
| P-04 | ticket-svc는 회차 소유를 core 판매 설정의 `promoterId`로만 확인한다 | ticket `application/partner-gate.ts:101~108` | 같은 원칙: 테넌트는 세션의 `tenantId`만 믿는다 |
| P-05 | 수락 전 초대는 `status = 'INVITED'`이고, 다시 보내기는 `validUntil < now`이면 막는다 | identity `application/partner-staff-invitations.ts:184` | 개수 = `promoter_id = $t AND status = 'INVITED' AND invite_expires_at > now AND valid_until > now` [가정]. 만료된 초대는 '수락 안 한 초대'로 세지 않는다 |
| P-06 | 메시 부르는 쪽: payment·identity·ticket 모두 gRPC 포트가 있고(payment·identity 50051, ticket 50052) core-svc가 이미 gRPC로 부르는 서비스가 있다(identity `MemberCodeService`·`RecipientQueryService`, ticket `TicketService`의 `CheckReviewEligibility`·`ListHeldTickets`) | `deploy/platform/mesh/port-allow.yaml:155~185·227~·349~` | 새 gRPC 서비스 셋을 core-svc만 부르게 더한다(Q-1 (나)) |
| P-07 | proto 규칙: 패키지는 `peaket.<받는 서비스>.v1`, 부르는 쪽이 다른 호출은 서비스를 나눈다, 데드라인 값은 §2 표에 적는다 | `docs/api/proto/README.md` §2 | 서비스 이름은 셋 다 `PartnerTodoQueryService`, 부르는 쪽 core-svc만 |

## 2. 수용 기준 표

| ID | 기준 |
| --- | --- |
| AC-01 | 이의 기간 안 정산서가 2건이면 `settlementDisputeDueCount: 2`, `settlementDisputeEarliestDueAt`은 둘 중 이른 기한이다. 기한이 지난 것·`DISPUTED`·`CONFIRMED`는 세지 않는다. 0건이면 `0`과 `null` 기한이다 |
| AC-02 | 기한 경계: `dispute_due_at = now + 1ms`는 세고, `= now`는 세지 않는다(settlement §4.4의 닫힘과 같은 쪽) |
| AC-03 | 자기 회차의 `OPEN` 이상 표시만 센다. `OK`·`SUSPECT`·`UNDETERMINED`와 다른 파트너 회차의 표시는 세지 않는다 |
| AC-04 | 자기 테넌트의 `INVITED`·만료 전 초대만 센다. `ASSIGNED`·`REVOKED`·`EXPIRED`, 만료 시각이 지난 `INVITED`, 다른 테넌트 초대는 세지 않는다 |
| AC-05 | 원천 하나가 실패(연결 실패·5xx·시간 초과·모르는 답)하면 그 칸만 `null`이고 응답은 200이다. 나머지 칸은 채워진다. 셋 다 실패해도 200이고 `rejectedSaleReviewCount`는 채워진다 |
| AC-06 | 세 원천은 함께(병렬로) 부르고, 원천 하나가 느려도 응답은 원천 상한 [가정 1초] + 여유 안에 온다 |
| AC-07 | 테넌트는 세션의 `tenantId`만 쓴다. 쿼리·머리로 다른 테넌트를 넣어도 무시된다. 원천 gRPC 서비스는 내부 gRPC 공유 토큰(`x-peaket-internal-grpc-token`)이 없거나 틀리면 `UNAUTHENTICATED`, 요청 모양이 틀리면(빈 `promoter_id`, UUID 아님, 회차 ID 500개 [가정] 초과) `INVALID_ARGUMENT`다 |
| AC-10 | 이상 표시 칸은 core-svc가 그 테넌트의 회차(끝난 지 30일 [가정] 안이거나 앞으로 있을 회차) ID만 넘겨 센다. 다른 테넌트 회차는 목록에 들지 않는다. 대상 회차가 500개 [가정]를 넘으면 원천을 부르지 않고 그 칸을 `null`로 두며 지표 `result="too_many_events"`로 센다. 대상 회차가 0개면 원천을 부르지 않고 `0`이다 |
| AC-08 | 내부 응답은 개수와 기한 시각만 싣는다(정산서 ID·금액·초대 이메일·티켓 ID 없음) |
| AC-09 | 원천 결과마다 지표 `partner_todo_source_total{source,result}`를 센다(`source` = payment·ticket·identity, `result` = ok·error·timeout) |

## 3. 이번에 하는 것

| # | 일 | 자리 |
| --- | --- | --- |
| I-00 | 계약: proto 셋에 `PartnerTodoQueryService`를 더하고 `buf lint`·`buf breaking`을 통과. 계약 생성물이 proto를 읽으면 `packages/contracts` gen도 함께 | `docs/api/proto/peaket/{payment,identity,ticket}/v1/*.proto`, `docs/api/proto/README.md` §2·§3 |
| I-01 | payment-svc: `GetSettlementDisputeSummary` gRPC 핸들러·쓰임새·저장소 개수 쿼리(메모리·Drizzle) | `services/payment-svc/src/modules/settlement/` |
| I-02 | identity-svc: `CountPendingStaffInvitations` gRPC 핸들러·저장소 개수 쿼리 | `services/identity-svc/src/modules/session/` |
| I-03 | ticket-svc: `CountOpenGateFlags` gRPC 핸들러·저장소 개수 쿼리(`event_id = ANY($ids) AND status = 'OPEN'`) | `services/ticket-svc/src/modules/scanner/` |
| I-04 | core-svc: 그 테넌트의 대상 회차 ID 읽기(저장소), 세 원천 포트와 gRPC 어댑터, `PartnerHomeRead.todo`가 병렬로 부르고 칸마다 실패를 `null`로 접기, 지표 | `services/core-svc/src/modules/catalog/`(domain 포트·adapters·application `partner-home.ts`), 저장소 `partnerTodo`의 null 셋은 원천 값으로 대체 |
| I-05 | 설정·배선: 원천 주소·토큰·데드라인 환경 값, 메시 부르는 쪽 목록 세 줄, 게이트웨이 라우트 없음(내부 전용) | `deploy/platform/mesh/port-allow.yaml`, 각 서비스 Helm 값, `tools/local`(로컬 클러스터 값이 있으면) |
| I-06 | 쿼리 확인: 세 개수 쿼리의 EXPLAIN(색인 사용, 순차 읽기 없음). 필요하면 부분 색인 하나씩 | payment·identity·ticket 마이그레이션(필요할 때만) |
| I-07 | 정본: architecture §3.2 통신 표, guidelines §8.1 실패 모양 표, ASVS 추적 표(계획 커밋에서 씀), ADR-0506(계획 커밋에서 씀) | docs |

### 3.1 일수, 차례

예상 3일 [가정](gRPC 서비스 셋을 새로 열어 HTTP 안보다 반나절 는다). 차례: 결정(끝) → ASVS·ADR·계획 커밋 → 계약(proto) → 시험(원천 셋 gRPC·저장소, core 집계, 통합) → 시험 리뷰 → 구현(payment·identity·ticket 원천 먼저, core 집계 마지막) → 통합 시험(core·payment·identity·ticket) → 기록. proto는 시험이 컴파일되려면 먼저 있어야 하므로 시험 커밋에 함께 넣는다(계약은 정본 문서라 시험 커밋의 허용 경로). 줄일 때는 ticket 칸을 떼어 뒤 기능으로 나눈다.

### 3.2 운영 확인(구현 뒤 볼 것)

| 무엇 | 지표·로그 | 기준 | 경보 | 확인 |
| --- | --- | --- | --- | --- |
| 원천 실패 | `partner_todo_source_total{source,result!="ok"}`(`result` = ok·error·timeout·too_many_events) | 원천별 실패 비율 | 1시간 동안 실패 비율 50% 넘음 [가정]이면 SEV3 | 파트너 홈에서 '확인할 수 없음'이 보이는 칸과 지표의 `source`를 맞춘다 |
| 응답 시간 | `getPartnerTodoSummary` 지연 p95 | 원천 상한 + 여유 안 | 기존 HTTP 지연 경보로 본다 | 원천 하나를 멈춘 로컬 무대에서 응답 시간과 null 칸을 본다 |

## 4. 장부 범위

`node tools/ci/ledger.mjs --batch F-07-12-todo`는 기능 표에 줄이 생긴 뒤 돌린다. 시험 ID는 F-07-12의 파트너 홈 시험(`services/core-svc/test/partner-home.http.test.ts` PH-08 계열)에 세부 번호를 더하는 꼴을 [가정]한다. 정할 것: 기능 표(`docs/BUILD_ORDER.md` '기능 단위 계획')에 이 기능 줄을 더할지, F-07-12 줄의 남은 위험 RV-03을 닫는 후속으로만 기록할지(감독 몫).

## 5. 손댈 파일·공개 인터페이스

- 공개 계약(openapi `PartnerTodoSummary`)은 바꾸지 않는다. 그래서 `packages/contracts`·`packages/api-client` 생성물도 바뀌지 않는다.
- 내부 gRPC(ADR-0506, 부르는 쪽 core-svc만, 데드라인 1초 [가정], 읽기라 멱등 키 없음):
  - `peaket.payment.v1.PartnerTodoQueryService.GetSettlementDisputeSummary({ promoter_id })` → `{ due_count, earliest_due_at? }`(`google.protobuf.Timestamp`, 0건이면 비움)
  - `peaket.identity.v1.PartnerTodoQueryService.CountPendingStaffInvitations({ promoter_id })` → `{ count }`
  - `peaket.ticket.v1.PartnerTodoQueryService.CountOpenGateFlags({ event_ids[] })` → `{ count }`(최대 500개 [가정])
- 응답은 개수와 시각만 싣는다. 정산서 ID·금액·이메일·티켓 ID는 싣지 않는다(AC-08).
- core-svc 포트: `PartnerTodoSources`(세 메서드, 각자 값 또는 실패). 메모리 어댑터는 시험용 고정값. 대상 회차 ID는 catalog 저장소의 새 읽기(`partnerTodoEventIds(tenantId, now)`).
- 공개 계약(openapi)·`packages/api-client`는 바뀌지 않는다.

## 6. 판정 항목별 시험

| 기준 | 시험 자리 | 종류 |
| --- | --- | --- |
| AC-01·AC-02 | payment 정산 저장소 시험(메모리·Drizzle 둘), 내부 경로 HTTP 시험 | 단위·통합(PostgreSQL) |
| AC-03 | ticket 스캐너 저장소 시험, gRPC 핸들러 시험 | 단위·통합 |
| AC-04 | identity 스태프 저장소 시험, 내부 경로 HTTP 시험 | 단위·통합 |
| AC-05·AC-06·AC-09 | core `partner-home.http.test.ts`(원천 가짜가 실패·지연·모르는 답을 냄) | HTTP 단위 |
| AC-07 | 원천 gRPC의 토큰 없음·틀림 `UNAUTHENTICATED`, 모양 틀림 `INVALID_ARGUMENT`, core가 세션 테넌트만 넘기는지 | gRPC 단위·HTTP 단위 |
| AC-08 | 내부 응답 메시지에 개수·시각 밖 칸이 없는지(proto 필드 목록 단언) | 단위 |
| AC-10 | core 대상 회차 읽기(테넌트·30일·0개·501개), 501개에서 원천을 부르지 않음 | 단위·통합(PostgreSQL) |
| 끝에서 끝 | core-svc 통합 시험이 payment·identity·ticket gRPC 서버를 띄워 세 칸이 실제 값으로 차는지. ticket 원본은 이미 core 통합 시험이 가져오고, payment·identity 원본은 새로 가져오므로 CLAUDE.md의 의존 선언 밖 상대 경로 가져오기 문단에 더한다 | 통합(Docker) |

## 7. 실패 확인

구현 전 트리(`c862334c1` + 이 시험 커밋)에서 2026-12-21에 돌렸다. 새 시험은 모두 '메서드·모듈이 없다' 또는 '원천을 부르지 않아 칸이 null'로 실패한다. 계약(proto 셋·생성물)은 시험이 컴파일되려면 먼저 있어야 해서 이 커밋에 넣었다(§3.1).

| 명령 | 시험 | 실패 | 까닭 |
| --- | --- | --- | --- |
| `pnpm --filter @peaket/payment-svc exec vitest run test/partner-todo-settlement.test.ts` | 8 | 8 | `MemorySettlementStore.disputeDueSummary`·`settlement/inbound/partner-todo.grpc.ts` 없음 |
| `pnpm --filter @peaket/identity-svc exec vitest run test/partner-todo-staff.test.ts` | 7 | 7 | `countPendingInvitations`·`session/inbound/partner-todo.grpc.ts` 없음 |
| `pnpm --filter @peaket/ticket-svc exec vitest run test/partner-todo-gate.test.ts` | 6 | 6 | `countOpenFlags`·`scanner/inbound/partner-todo.grpc.ts` 없음 |
| `pnpm --filter @peaket/core-svc exec vitest run test/partner-todo.http.test.ts` | 11 | 11 | 원천을 부르지 않아 세 칸 null·지표 없음, `partnerTodoEventIds` 없음 |
| `pnpm --filter @peaket/payment-svc test:integration test-int/partner-todo-settlement.int.test.ts`(Docker) | 3 | 3 | `DrizzleSettlementStore.disputeDueSummary` 없음(심기는 실제 DB 제약을 통과) |
| `pnpm --filter @peaket/identity-svc test:integration test-int/partner-todo-staff.int.test.ts`(Docker) | 3 | 3 | `DrizzleStaffAssignmentStore.countPendingInvitations` 없음 |
| `pnpm --filter @peaket/ticket-svc test:integration test-int/partner-todo-gate.int.test.ts`(Docker) | 3 | 3 | `DrizzleScannerGateStore.countOpenFlags` 없음 |
| `pnpm --filter @peaket/core-svc test:integration test-int/partner-todo-sources.grpc.int.test.ts test-int/partner-todo-event-ids.int.test.ts`(Docker) | 6 | 6 | 원천 처리기 셋·`GrpcPartnerTodoSources`·`DrizzleCatalogRepository.partnerTodoEventIds` 없음 |

- 시험이 맞는 구현에서 통과하는지: payment 단위 시험 8개를 버리는 참고 구현(메모리 저장소 메서드와 처리기)으로 한 번 돌려 8개 통과를 보고 참고 구현을 지웠다(커밋하지 않음).
- 타입 검사: payment·ticket·core·contracts `typecheck` 통과. identity는 `scripts/seed-demo.mjs`가 identity `dist`를 찾지 못하는 기존 오류만 있다(빌드 전 상태, 이 시험과 무관).

### 7.1 시험이 정한 공개 인터페이스(구현 담당이 맞출 것)

- payment: `SettlementStore.disputeDueSummary(promoterId, now: Date) → { dueCount, earliestDueAt: Date | null }`(메모리·Drizzle). `settlement/inbound/partner-todo.grpc.ts`의 `partnerTodoQueryHandlers({ store, now }, onError, { internalToken })` → `{ GetSettlementDisputeSummary }`.
- identity: `StaffAssignmentStore.countPendingInvitations({ promoterId, nowMs }) → number`. `session/inbound/partner-todo.grpc.ts`의 `partnerTodoQueryHandlers({ store, now }, onError, { internalToken })` → `{ CountPendingStaffInvitations }`.
- ticket: `ScannerGateStore.countOpenFlags(eventIds) → number`. `scanner/inbound/partner-todo.grpc.ts`의 `partnerTodoQueryHandlers({ store }, onError, { internalToken })` → `{ CountOpenGateFlags }`.
- 처리기 셋 공통: 토큰 없음·틀림 `UNAUTHENTICATED`, 호출자 머리 값이 core-svc가 아니면 `PERMISSION_DENIED`, 모양 틀림 `INVALID_ARGUMENT`(저장소를 읽지 않음), 저장소 실패 `INTERNAL` 또는 `UNAVAILABLE`이고 `onError(메서드 이름, 오류)`를 한 번 부른다.
- core: 포트 `PartnerTodoSources { settlementDisputeSummary(promoterId), pendingStaffInvitationCount(promoterId), openGateFlagCount(eventIds) }`(실패는 거부), `AppModule.register({ memory: true, partnerTodoSources })`, `CatalogRepository.partnerTodoEventIds(tenantId, now) → string[]`(500개를 넘으면 501개 이상을 줘 넘침을 알린다), 어댑터 `catalog/adapters/grpc-partner-todo-sources.ts`의 `GrpcPartnerTodoSources({ payment, identity, ticket, internalToken, deadlineMs })`와 `close()`. gRPC 실패는 `code`를 단 거부로 넘긴다.
- core 집계: 원천 상한은 `setTimeout`으로 잰다(단위 시험이 가짜 시계로 진행). 모르는 답(음수·소수·숫자 아님, `dueCount > 0`인데 기한 없음)은 그 칸 null·`result="error"`. 원천을 넘기지 않은 조립은 지금처럼 세 칸 null(PH-08·S-T42 ⑤ 그대로).
- 시험 자리: 계획 §6의 `partner-home.http.test.ts` 대신 새 파일 `services/core-svc/test/partner-todo.http.test.ts`에 두었다(시험마다 새 서비스와 원천 대역이 필요해서). '내부 경로 HTTP 시험'(§6 AC-01·AC-04 줄)은 ADR-0506 결정 1(셋 다 gRPC)에 따라 gRPC 처리기 시험으로 갈음했다.

### 7.2 남은 것(구현 담당 몫)

- 메시 원천 `deploy/platform/mesh/port-allow.yaml`에 세 줄(`peaket.{payment,identity,ticket}.v1.PartnerTodoQueryService: [core-svc]`)을 더하고 `node tools/ci/mesh-policies.mjs --write`(I-05). 지금 `--check`는 이 proto 셋 때문에 3건, develop에 이미 있던 `peaket.purchase.v1.PurchaseQuotaService` 누락 때문에 1건을 막는다. 후자가 `--write`를 막으므로 그것을 먼저 풀어야 생성물을 만들 수 있다.
- CLAUDE.md '의존 선언 밖 상대 경로 가져오기' 문단에 core-svc 통합 시험이 payment-svc·identity-svc 원본과 세 서비스의 `test/partner-todo-*-contract.ts`를 읽는다고 더한다(§6 끝에서 끝 줄).
- `buf lint`·`buf breaking`은 이 작업 환경에 buf가 없어 돌리지 못했다. protobufjs 설명자 생성(`gen`·`gen:check`)은 통과했다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | c1870866-86fe-4bc2-9e76-e39c9d3257dc | claude-opus-5-5 | 2026-12-21T20:20+09:00 | 2026-12-21T21:10+09:00 |
| test | 815fc9b9-ee5f-4345-b302-bb903a4e6b01 | claude-opus-5-5 | 2026-12-21T20:30+09:00 | 2026-12-21T21:25+09:00 |

## 리뷰

(시험 리뷰 담당이 적는다.)

## 8. 결정과 남은 질문

- **Q-1 원천을 부르는 길 — 닫힘(소유자 2026-12-21 "q-1은 (나)로 진행", ADR-0506 결정 1).** 셋 다 gRPC다. architecture §3.2의 원칙(내부 동기 호출은 gRPC, REST는 예외)에 맞추고 내부 REST 예외를 늘리지 않는다. 고르지 않은 안: (가) payment·identity는 내부 HTTP, ticket만 gRPC.
- **Q-2 이상 표시를 파트너 단위로 거르는 법 — 닫힘(소유자 2026-12-21 "q-2 는 (가)", ADR-0506 결정 2).** core-svc가 그 테넌트의 대상 회차 ID 목록을 넘긴다. 회차의 주인이 core라 테넌트 판단이 한곳에 남고 ticket 마이그레이션이 없다. 고르지 않은 안: (나) `gate_flag`에 `promoter_id`를 더하고 채우기·백필.
- [가정]으로 둔 값: 데드라인 1초, 대상 회차 30일·500개, 초대 만료 판정에 `valid_until`도 보는 것, 경보 50%. 시험 리뷰 때 다시 본다.

## 9. 이번에 하지 않는 것

- 할 일 카드 캐시(파트너 트래픽이 작아 [가정] 첫 판에는 두지 않는다. 운영 확인의 지연을 보고 정한다).
- 정산 이의 카드를 눌렀을 때 정산서 목록을 이의 기간으로 거르는 화면 필터(SCR-027 몫).
- 이상 표시·초대 카드의 링크 대상 바꾸기.
