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
| AC-01·AC-02 | payment 정산 저장소 시험(메모리·Drizzle 둘, 같은 계약 파일), gRPC 처리기 시험(ADR-0506 결정 1) | 단위·통합(PostgreSQL) |
| AC-03 | ticket 스캐너 저장소 시험, gRPC 핸들러 시험 | 단위·통합 |
| AC-04 | identity 스태프 저장소 시험(메모리·Drizzle 둘, 같은 계약 파일), gRPC 처리기 시험(ADR-0506 결정 1) | 단위·통합 |
| AC-05·AC-06·AC-09 | core `partner-todo.http.test.ts`(새 파일, 원천 가짜가 실패·지연·모르는 답을 냄. §7.1 '시험 자리') | HTTP 단위 |
| AC-07 | 원천 gRPC의 토큰 없음·틀림 `UNAUTHENTICATED`, 호출자 머리가 없거나 core-svc가 아님 `PERMISSION_DENIED`, 모양 틀림 `INVALID_ARGUMENT`, core가 세션 테넌트만 넘기는지 | gRPC 단위·HTTP 단위 |
| AC-08 | 내부 응답 메시지에 개수·시각 밖 칸이 없는지(proto 필드 목록 단언) | 단위 |
| AC-10 | core 대상 회차 읽기(테넌트·공연 중·끝 시각 기준 30일·0개·501개, 메모리·Drizzle이 같은 계약 파일 `test/partner-todo-event-ids-contract.ts`), 501개에서 원천을 부르지 않음 | 단위·통합(PostgreSQL) |
| 끝에서 끝 | core-svc 통합 시험이 payment·identity·ticket gRPC 서버를 띄워 세 칸이 실제 값으로 차는지. ticket 원본은 이미 core 통합 시험이 가져오고, payment·identity 원본은 새로 가져오므로 CLAUDE.md의 의존 선언 밖 상대 경로 가져오기 문단에 더한다 | 통합(Docker) |

## 7. 실패 확인

구현 전 트리(`c862334c1` + 이 시험 커밋)에서 2026-12-21에 돌렸다. 새 시험은 모두 '메서드·모듈이 없다' 또는 '원천을 부르지 않아 칸이 null'로 실패한다. 계약(proto 셋·생성물)은 시험이 컴파일되려면 먼저 있어야 해서 이 커밋에 넣었다(§3.1).

| 명령 | 시험 | 실패 | 까닭 |
| --- | --- | --- | --- |
| `pnpm --filter @peaket/payment-svc exec vitest run test/partner-todo-settlement.test.ts` | 9 | 9 | `MemorySettlementStore.disputeDueSummary`·`settlement/inbound/partner-todo.grpc.ts` 없음 |
| `pnpm --filter @peaket/identity-svc exec vitest run test/partner-todo-staff.test.ts` | 8 | 8 | `countPendingInvitations`·`session/inbound/partner-todo.grpc.ts` 없음 |
| `pnpm --filter @peaket/ticket-svc exec vitest run test/partner-todo-gate.test.ts` | 7 | 7 | `countOpenFlags`·`scanner/inbound/partner-todo.grpc.ts` 없음 |
| `pnpm --filter @peaket/core-svc exec vitest run test/partner-todo.http.test.ts` | 11 | 11 | 원천을 부르지 않아 세 칸 null·지표 없음, `partnerTodoEventIds` 없음 |
| `pnpm --filter @peaket/payment-svc test:integration test-int/partner-todo-settlement.int.test.ts`(Docker) | 3 | 3 | `DrizzleSettlementStore.disputeDueSummary` 없음(심기는 실제 DB 제약을 통과) |
| `pnpm --filter @peaket/identity-svc test:integration test-int/partner-todo-staff.int.test.ts`(Docker) | 3 | 3 | `DrizzleStaffAssignmentStore.countPendingInvitations` 없음 |
| `pnpm --filter @peaket/ticket-svc test:integration test-int/partner-todo-gate.int.test.ts`(Docker) | 3 | 3 | `DrizzleScannerGateStore.countOpenFlags` 없음 |
| `pnpm --filter @peaket/core-svc test:integration test-int/partner-todo-sources.grpc.int.test.ts test-int/partner-todo-event-ids.int.test.ts`(Docker) | 6 | 6 | 원천 처리기 셋·`GrpcPartnerTodoSources`·`DrizzleCatalogRepository.partnerTodoEventIds` 없음 |

- 2026-12-22 시험 리뷰 고침(`Fix-By: test`, RV-01·02·03·05) 뒤 위 표의 단위 넷과 payment 통합·core 통합 둘을 한 번에 하나씩 다시 돌렸다. 모두 같은 까닭으로 실패했고(단위 9·8·7·11, 통합 3·6), 새로 심은 정산서(`CALCULATED`·`SUPERSEDED`·`HELD`)와 대상 회차 계약 경우는 실제 DB 제약을 통과했다. identity·ticket 통합 시험 파일은 바뀌지 않아 다시 돌리지 않았다.
  - RV-01: 대상 회차 경우를 `services/core-svc/test/partner-todo-event-ids-contract.ts`로 빼 메모리(AC-10 ①④)와 Drizzle(AC-10 ⑤)이 같이 돈다. 공연 중 회차 둘(그중 하나는 40일 전 시작)과 '31일 전 시작·29일 전 끝' 회차를 더해, 공연 중 회차를 빠뜨리거나 시작 시각으로 고르는 구현이 실패한다.
  - RV-02: 처리기 셋에 'AC-07 ⑦ 토큰은 맞고 호출자 머리가 없으면 `PERMISSION_DENIED`, 저장소 안 읽음'을 더했다.
  - RV-03: payment 계약 파일에 기한이 남은 `CALCULATED`·`SUPERSEDED`·`HELD`(`RECALCULATION`) 행을 더했다. 기대값은 그대로라 `DISPUTED·CONFIRMED만 뺀다`로 짜면 2가 아니라 5가 나와 실패한다.
- 시험이 맞는 구현에서 통과하는지: payment 단위 시험 8개를 버리는 참고 구현(메모리 저장소 메서드와 처리기)으로 한 번 돌려 8개 통과를 보고 참고 구현을 지웠다(커밋하지 않음).
- 타입 검사: payment·ticket·core·contracts `typecheck` 통과. identity는 `scripts/seed-demo.mjs`가 identity `dist`를 찾지 못하는 기존 오류만 있다(빌드 전 상태, 이 시험과 무관).

### 7.1 시험이 정한 공개 인터페이스(구현 담당이 맞출 것)

- payment: `SettlementStore.disputeDueSummary(promoterId, now: Date) → { dueCount, earliestDueAt: Date | null }`(메모리·Drizzle). `NOTIFIED`만 센다(`CALCULATED`·`SUPERSEDED`·`HELD`·`DISPUTED`·`CONFIRMED`는 기한이 남아도 뺀다, RV-03). `settlement/inbound/partner-todo.grpc.ts`의 `partnerTodoQueryHandlers({ store, now }, onError, { internalToken })` → `{ GetSettlementDisputeSummary }`.
- identity: `StaffAssignmentStore.countPendingInvitations({ promoterId, nowMs }) → number`. `session/inbound/partner-todo.grpc.ts`의 `partnerTodoQueryHandlers({ store, now }, onError, { internalToken })` → `{ CountPendingStaffInvitations }`.
- ticket: `ScannerGateStore.countOpenFlags(eventIds) → number`. `scanner/inbound/partner-todo.grpc.ts`의 `partnerTodoQueryHandlers({ store }, onError, { internalToken })` → `{ CountOpenGateFlags }`.
- 처리기 셋 공통: 토큰 없음·틀림 `UNAUTHENTICATED`, 호출자 머리가 없거나 그 값이 core-svc가 아니면 `PERMISSION_DENIED`(머리가 없을 때 통과시키지 않는다, RV-02), 모양 틀림 `INVALID_ARGUMENT`(저장소를 읽지 않음), 저장소 실패 `INTERNAL` 또는 `UNAVAILABLE`이고 `onError(메서드 이름, 오류)`를 한 번 부른다.
- core: 포트 `PartnerTodoSources { settlementDisputeSummary(promoterId), pendingStaffInvitationCount(promoterId), openGateFlagCount(eventIds) }`(실패는 거부), `AppModule.register({ memory: true, partnerTodoSources })`, `CatalogRepository.partnerTodoEventIds(tenantId, now) → string[]`(앞으로 있을·공연 중·끝난 지 30일 안 회차를 끝 시각으로 고른다, 500개를 넘으면 501개 이상을 줘 넘침을 알린다), 어댑터 `catalog/adapters/grpc-partner-todo-sources.ts`의 `GrpcPartnerTodoSources({ payment, identity, ticket, internalToken, deadlineMs })`와 `close()`. gRPC 실패는 `code`를 단 거부로 넘긴다.
- core 집계: 원천 상한은 전역 `setTimeout`(과 `clearTimeout`)으로 잰다. 단위 시험이 그 둘만 가짜 시계로 바꿔 진행하므로 `node:timers/promises`의 `setTimeout`이나 `AbortSignal.timeout`으로 짜면 AC-06 ①이 실패한다(시험 리뷰 RV-05, 결정 판정 1). 모르는 답(음수·소수·숫자 아님, `dueCount > 0`인데 기한 없음)은 그 칸 null·`result="error"`. 원천을 넘기지 않은 조립은 지금처럼 세 칸 null(PH-08·S-T42 ⑤ 그대로).
- 시험 자리: 계획 §6의 `partner-home.http.test.ts` 대신 새 파일 `services/core-svc/test/partner-todo.http.test.ts`에 두었다(시험마다 새 서비스와 원천 대역이 필요해서). '내부 경로 HTTP 시험'(§6 AC-01·AC-04 줄)은 ADR-0506 결정 1(셋 다 gRPC)에 따라 gRPC 처리기 시험으로 갈음했다.

### 7.2 남은 것(구현 담당 몫)

- 메시 원천 `deploy/platform/mesh/port-allow.yaml`에 세 줄(`peaket.{payment,identity,ticket}.v1.PartnerTodoQueryService: [core-svc]`)을 더하고 `node tools/ci/mesh-policies.mjs --write`(I-05). 지금 `--check`는 이 proto 셋 때문에 3건, develop에 이미 있던 `peaket.purchase.v1.PurchaseQuotaService` 누락 때문에 1건을 막는다. 후자가 `--write`를 막으므로 그것을 먼저 풀어야 생성물을 만들 수 있다.
- CLAUDE.md '의존 선언 밖 상대 경로 가져오기' 문단에 core-svc 통합 시험(`test-int/partner-todo-sources.grpc.int.test.ts`)이 payment-svc·identity-svc·ticket-svc 원본(`settlement`·`session`·`scanner`의 메모리 저장소와 `inbound/partner-todo.grpc.ts`)과 세 서비스의 `test/partner-todo-*-contract.ts`를 읽는다고 더한다(§6 끝에서 끝 줄, 시험 리뷰 RV-06). 시험 고침 커밋에 넣지 않았다: 에이전트 지시 파일이라 다른 세션의 요청만으로 고치지 않고 소유자에게 남긴다.
- 시험 담당 몫: `deploy/platform/mesh/test/mesh-policies.test.mjs`의 정본 표에 `PurchaseQuotaService`(queue-svc)와 `PartnerTodoQueryService` 셋(core-svc)이 없어 MS-02·MS-08·MS-10이 실패한다. 구현 커밋은 시험 파일을 바꿀 수 없어 남긴다(구현 전에는 MS-08과 생성 대조가 실패했고, 생성 대조는 이제 통과한다). **끝(2026-12-22 시험 담당)**: 부르는 쪽을 정본(`quota.proto`·`partner_todo.proto` 셋의 머리 주석, ADR-0498 결정 1, ADR-0506 결정 1)에서 확인해 표에 네 줄을 더했다. 단언은 바꾸지 않았다. 메시 시험은 27 통과·3 실패에서 30개 모두 통과로 바뀌었고 `node tools/ci/mesh-policies.mjs --check`도 통과한다.
- `buf lint`·`buf breaking`은 이 작업 환경에 buf가 없어 돌리지 못했다. protobufjs 설명자 생성(`gen`·`gen:check`)은 통과했다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | c1870866-86fe-4bc2-9e76-e39c9d3257dc | claude-opus-5-5 | 2026-12-21T20:20+09:00 | 2026-12-21T21:10+09:00 |
| test | 815fc9b9-ee5f-4345-b302-bb903a4e6b01 | claude-opus-5-5 | 2026-12-21T20:30+09:00 | 2026-12-21T21:25+09:00 |
| review | 53642b45-d6d1-430e-89b5-ad21e688e542 | claude-opus-5-5 | 2026-12-22T04:34+09:00 | 2026-12-22T04:43+09:00 |
| test | 815fc9b9-ee5f-4345-b302-bb903a4e6b01 | claude-opus-5-5 | 2026-12-22T04:35+09:00 | 2026-12-22T04:55+09:00 |
| review | 53642b45-d6d1-430e-89b5-ad21e688e542 | claude-opus-5-5 | 2026-12-22T05:00+09:00 | 2026-12-22T05:15+09:00 |
| impl | 0d34ad33-33e8-4011-955f-96fce37488b0 | claude-opus-5-5 | 2026-12-22T05:23+09:00 | 2026-12-22T06:05+09:00 |
| test | 815fc9b9-ee5f-4345-b302-bb903a4e6b01 | claude-opus-5-6 | 2026-12-22T06:08+09:00 | 2026-12-22T06:13+09:00 |
| review | 53642b45-d6d1-430e-89b5-ad21e688e542 | claude-opus-5-6 | 2026-12-22T06:17+09:00 | 2026-12-22T06:19+09:00 |

## 리뷰

### 시험 리뷰

- **본 것**: `git diff c862334c1 5149c8d60`(proto 셋·contracts 생성물·proto README·시험 13파일·계획 §7), 계획 전체, ADR-0506, 정본(settlement §4.4·상태 표, identity §6.1, proto README §2), `docs/architecture.md` §8.6 4의 5, 시험 안티패턴 지침(`.claude/skills/peaket-test-antipatterns`). 시험 담당의 설명은 계획 §7에 적힌 것만 읽었다.
- **기준 트리**: `5149c8d60`(구현 전). 2026-12-22에 아래 '실패 확인 대조'를 다시 돌렸다.

#### AC 덮개

| AC | 시험 | 판정 |
| --- | --- | --- |
| AC-01 | payment 메모리·Drizzle AC-01 ①④, gRPC ⑤⑥, core ⑦⑧, 끝에서 끝 ⑨ | 덮음. 다만 세지 않는 상태가 `DISPUTED`·`CONFIRMED`뿐이다(RV-03) |
| AC-02 | payment 메모리·Drizzle AC-02 ①②(now+1ms 셈, now 안 셈, now를 ±1ms 옮긴 양쪽) | 덮음 |
| AC-03 | ticket 메모리·Drizzle AC-03 ①②④, gRPC ③, 끝에서 끝 ⑤ | 덮음 |
| AC-04 | identity 메모리·Drizzle AC-04 ①②③, gRPC ④, 끝에서 끝 ⑤ | 덮음(초대 만료 now·now+1ms 양쪽). 역할 유효 끝은 한쪽만(RV-09) |
| AC-05 | 처리기 셋 AC-05 ①②③(저장소 실패), core AC-05 ①②③(한 원천·세 원천 실패, 모르는 답) | 덮음 |
| AC-06 | core AC-06 ①(병렬·상한 뒤 null·timeout), 끝에서 끝 AC-06 ②(gRPC 데드라인) | 덮음. 상한을 재는 방식은 결정 판정 1 |
| AC-07 | 처리기 셋 토큰 없음·틀림, 다른 호출자, 모양 틀림(500·501개 포함), core AC-07 ④, 끝에서 끝 ⑤ | 덮음. 호출자 머리가 **없는** 경우가 빠졌다(RV-02) |
| AC-08 | 처리기 셋 응답 칸 목록과 proto 칸 목록 단언 | 덮음 |
| AC-09 | core 지표 증분 단언(ok·error·timeout·too_many_events) | 덮음 |
| AC-10 | core AC-10 ①~④(메모리), Drizzle ⑤~⑦ | 빈틈: 공연 중 회차가 메모리 쪽에 없고, 끝 시각 기준과 시작 시각 기준을 가르는 경우가 없다(RV-01) |

- 실패 까닭: 모두 '메서드·모듈 없음' 또는 '원천을 부르지 않아 칸이 null·지표 없음'이다. 단언이 틀려서 실패하는 시험은 없었다(아래 대조).
- 경계: 정산 이의 기한 now·now+1ms(양쪽, 메모리·DB 둘 다), 회차 500·501(core·ticket 처리기·Drizzle 모두), 30일은 29일·31일(결정 판정 4).

#### 가짜 부품

| 가짜 | 바꾼 경계 | 짝(타입) | 짝(행동) | 판정 |
| --- | --- | --- | --- | --- |
| `SourcesDouble`(core 단위) | 원천 포트 `PartnerTodoSources`(서비스 사이 경계, 허용 목록 안) | 구현 뒤 `AppModule.register`의 옵션 타입에 대입되어 진짜 포트와 맞는지 컴파일이 본다 | `partner-todo-sources.grpc.int.test.ts`가 진짜 어댑터 + 세 서비스 진짜 처리기로 같은 포트를 본다 | 문제 없음 |
| `MemorySettlementStore`·`MemoryStaffAssignmentStore`·`MemoryScannerGateStore` | 저장소 포트 | 기존 `implements` 짝 | 같은 계약 파일(`test/partner-todo-*-contract.ts`)의 경우를 Drizzle 통합 시험이 돈다 | 문제 없음 |
| `MemoryCatalogRepository.partnerTodoEventIds` | 저장소 포트 | 기존 짝 | **경우가 다르다**: 메모리는 시험 파일 안 `world()`, Drizzle은 통합 시험 안 따로 심은 경우 | RV-01 |
| 처리기 시험의 `recording`·던지는 저장소 | 저장소 포트 | 포트 타입 | 값은 진짜 메모리 저장소가 낸다 | 문제 없음 |

- 업무 로직(집계·null 접기·지표·대상 회차 고르기·처리기 검사)을 가짜로 바꾼 곳은 없다. `as unknown as`는 셋 다 `type-escape` 표기가 있다(gRPC 이름공간, 시험용 공연 행, 숫자 아닌 개수 흉내).

#### 시험 담당이 넘긴 결정 넷

1. **원천 상한을 가짜 `setTimeout`으로 재는 것 — 받아들임(고정 가능).** 구현 방식을 묶는 것은 맞다. 저장소에는 두 선례가 다 있다(`packages/platform/src/http-client.ts:133`은 `AbortSignal.timeout`, `services/core-svc/src/modules/catalog/application/fan-file-publisher.ts:56`은 `setTimeout` + `Promise.race`). 그러나 (가) 계획 §7.1이 공개 인터페이스로 밝혔고, (나) 맞지 않는 방식(`AbortSignal.timeout`, `node:timers/promises`의 `setTimeout`)으로 구현하면 시험이 멈추지 않고 `expect(done).toBe(true)`(`test/partner-todo.http.test.ts:261`)에서 바로 실패한다. 거짓 통과로 가는 길이 아니라 구현 담당이 알아챌 실패다. 구현 담당은 전역 `setTimeout`을 쓰고 `node:timers/promises`를 쓰지 않는다(§7.1에 이 한 줄을 더해 두면 좋다, RV-05).
2. **'내부 경로 HTTP 시험'을 gRPC 처리기 시험으로 갈음한 것 — 맞음.** ADR-0506 결정 1(셋 다 gRPC)이 계획 §6보다 뒤의 판단이고, 처리기 시험이 토큰·호출자·모양·응답 칸·직렬화까지 본다. 계획 §6 표의 글은 낡았다(RV-05).
3. **core 시험을 새 파일 `test/partner-todo.http.test.ts`에 둔 것 — 맞음.** 시험마다 새 서비스와 원천 대역이 필요하고, 원천을 넘기지 않은 조립(PH-08·S-T42 ⑤)은 옛 파일이 그대로 지킨다. 시험 이름은 `F-07-12-todo AC-NN ①` 꼴이라 계획 §4의 'PH-08 계열' [가정]과 다르다. 장부 범위를 정할 때(감독 몫) 이 이름을 쓰면 된다.
4. **30일 경계를 29일·31일로만 시험한 것 — 받아들임.** 정본·ADR-0506은 '끝난 지 30일 [가정] 안'만 말하고 정확히 30일의 포함 여부를 정하지 않았다. 29일은 들고 31일은 빠진다는 단언이면 [가정] 값의 뜻은 지킨다. 다만 29·31일 회차 둘 다 시작과 끝이 30일 같은 쪽에 있어서 '끝 시각 기준'을 '시작 시각 기준'과 가르지 못한다. 이것은 RV-01로 고친다.

#### 지적

| 번호 | 심각도 | 무엇 | 근거(파일:줄) | 판정 |
| --- | --- | --- | --- | --- |
| RV-01 | 중간(통과 기준 AC-10) | 대상 회차 창의 경우가 모자라고 메모리·Drizzle 경우가 다르다. ① 메모리 `world()`에 **공연 중 회차**(시작은 지났고 끝은 앞)가 없다. 그래서 메모리 구현이 `startsAt >= now OR (endsAt <= now AND endsAt > now-30일)`처럼 공연 중 회차를 빠뜨려도 core 단위 시험이 모두 통과한다. 이상 표시는 공연 중에 생기므로 가장 중요한 회차다. ② 어느 쪽에도 시작과 끝이 30일 경계를 사이에 두는 회차가 없어, `startsAt > now-30일`(시작 기준)로 짜도 메모리·Drizzle 시험이 모두 통과한다(29일 회차는 시작도 30일 안, 31일 회차는 끝도 30일 밖). ADR-0506 결정 2는 '끝난 지' 기준이다 | `services/core-svc/test/partner-todo.http.test.ts:92~102`, `services/core-svc/test-int/partner-todo-event-ids.int.test.ts:78~84` | **고쳐야 고정 가능.** 다른 세 서비스처럼 대상 회차 경우를 계약 파일 하나(예 `test/partner-todo-event-ids-contract.ts`)로 빼서 메모리·Drizzle이 같이 돌게 하고, 공연 중 회차와 '31일 전 시작·29일 전 끝'(들어감) 회차를 더한다 |
| RV-02 | 중간(보안, AC-07·ASVS 8.2) | 처리기 셋 모두 **토큰은 맞고 호출자 머리가 없는** 호출을 시험하지 않는다. 저장소에는 머리가 없으면 통과시키는 선례(`caller && caller !== 'ops-svc'`)가 있어, 그것을 베끼면 시험은 통과하지만 proto 주석("core-svc가 아니면 PERMISSION_DENIED")과 어긋난다 | `services/payment-svc/test/partner-todo-settlement.test.ts:216~227`, `services/identity-svc/test/partner-todo-staff.test.ts:172~181`, `services/ticket-svc/test/partner-todo-gate.test.ts:154~162`; 선례 `services/core-svc/src/modules/catalog/inbound/publish-home-layout.grpc.ts:84~85`; 계약 `docs/api/proto/peaket/*/v1/partner_todo.proto` 머리 주석 | **고쳐야 고정 가능.** 세 시험에 `md(TOKEN)`(호출자 없음) → `PERMISSION_DENIED`와 저장소 안 읽음을 더한다 |
| RV-03 | 중간(통과 기준 AC-01·P-01) | 세지 않는 정산서 상태가 `DISPUTED`·`CONFIRMED`뿐이다. P-01은 `NOTIFIED`만 센다고 정했는데, `status NOT IN ('DISPUTED','CONFIRMED')`로 짜도 통과한다. 다시 계산(`NOTIFIED → CALCULATED`)이나 새 판으로 밀린 옛 판(`SUPERSEDED`)은 기한이 남은 채 있을 수 있다 | `services/payment-svc/test/partner-todo-settlement-contract.ts:61~79`; 정본 `docs/features/settlement.md` 상태 표(NOTIFIED 행 '다음'에 CALCULATED) | **고쳐야 고정 가능.** 계약 파일에 기한이 남은 `SUPERSEDED`·`CALCULATED`(가능하면 `HELD`도) 행을 더한다. 기대값은 그대로다 |
| RV-04 | 낮음 | 처리기 시험의 저장소 오류 경로가 `INTERNAL`·`UNAVAILABLE` 둘 다 받는다. 계획 §7.1과 같고 core는 둘 다 error로 접으므로 문제 없다(기록만) | 처리기 셋 AC-05 ①②③ | 고정 가능 |
| RV-05 | 낮음(문서) | 계획 §6 표가 아직 '내부 경로 HTTP 시험'과 `partner-home.http.test.ts`를 말한다. §7.1이 갈음을 적었지만 §6만 읽는 구현 담당이 헷갈린다. §7.1 core 집계 줄에 '전역 `setTimeout`(`node:timers/promises`·`AbortSignal.timeout` 아님)'을 밝히면 결정 판정 1의 함정이 없어진다 | `docs/review/plans/F-07-12-todo.md` §6 AC-01·AC-04 줄, §7.1 'core 집계' | 고정 가능(시험 반영 커밋에 함께 고치기를 권함) |
| RV-06 | 낮음(문서) | `CLAUDE.md` '의존 선언 밖 상대 경로 가져오기' 문단에 새 core 통합 시험(`test-int/partner-todo-sources.grpc.int.test.ts`)이 payment-svc·identity-svc·ticket-svc 원본(`settlement`·`session`·`scanner`의 메모리 저장소와 `inbound/partner-todo.grpc.ts`)과 세 서비스의 `test/partner-todo-*-contract.ts`를 읽는다는 줄이 없다. 지금 문단의 core-svc 통합 시험 줄은 ticket-svc 원본을 F-06-1-int 몫으로만 적는다. 없으면 세 서비스의 처리기나 계약 파일을 고칠 때 core 통합 시험을 돌리지 않게 된다(`--affected`가 못 잡는다) | `CLAUDE.md` '큰 그림' 마지막 줄, `services/core-svc/test-int/partner-todo-sources.grpc.int.test.ts:131~136·192~194` | 고정 가능. 의존을 만든 것은 시험 커밋이니 시험 반영 커밋에 넣기를 권한다(계획 §7.2는 구현 몫으로 둠). 늦어도 구현 커밋 전 |
| RV-07 | 낮음 | Drizzle 시험 이름 'AC-03 ④ … 한 쿼리로 센다'가 쿼리 수를 단언하지 않는다(이름만 달린 주장) | `services/ticket-svc/test-int/partner-todo-gate.int.test.ts:227~230` | 고정 가능. 이름에서 '한 쿼리로'를 빼거나 I-06 EXPLAIN 확인으로 넘긴다 |
| RV-08 | 낮음 | 같은 회차 ID가 두 번 들어온 목록을 시험하지 않는다(메모리 구현이 회차마다 더하면 두 번 셀 수 있다). core는 겹치지 않는 목록을 넘기므로 지금은 생기지 않는다 | `services/ticket-svc/test/partner-todo-gate.test.ts:113~122` | 고정 가능(기록만) |
| RV-09 | 낮음 | 역할 유효 끝(`valid_until`)은 now−1ms(안 셈) 한쪽만 있고 now·now+1ms가 없다. [가정] 값이라 큰 문제는 아니다 | `services/identity-svc/test/partner-todo-staff-contract.ts:55~56` | 고정 가능 |

#### 실패 확인 대조

2026-12-22, 기준 `5149c8d60`, 이 worktree에서 `corepack pnpm install --frozen-lockfile`와 의존 패키지 build 뒤 계획 §7의 명령 여덟을 그대로 돌렸다. 통합 시험은 한 번에 하나씩 돌렸고, 시험 컨테이너는 시험이 스스로 `docker rm -f -v`로 지웠다(남은 것 없음).

| 명령(계획 §7 차례) | 계획 | 다시 돌림 | 까닭 대조 |
| --- | --- | --- | --- |
| payment 단위 | 8/8 실패 | 8/8 실패 | 같다: `disputeDueSummary가 없다`(3), `partnerTodoQueryHandlers가 없다`(5) |
| identity 단위 | 7/7 | 7/7 | 같다: `countPendingInvitations가 없다`(3), 처리기 없음(4) |
| ticket 단위 | 6/6 | 6/6 | 같다: `countOpenFlags가 없다`(2), 처리기 없음(4) |
| core 단위 | 11/11 | 11/11 | 같다: 원천을 부르지 않아 세 칸 null·호출 0번(9), 지표 증분 없음, `partnerTodoEventIds가 없다`(1). AC-05 ②③은 지금 트리도 세 칸이 null이라 응답 본문 단언은 지나가고 지표 증분 단언에서 실패한다. 원천을 부르지 않는 구현은 지표 단언이 막으므로 올바른 까닭이다 |
| payment 통합 | 3/3 | 3/3 | 같다: `DrizzleSettlementStore.disputeDueSummary가 없다`. 심기는 실제 DB 제약을 통과했다 |
| identity 통합 | 3/3 | 3/3 | 같다: `DrizzleStaffAssignmentStore.countPendingInvitations가 없다`, 심기·상태 바꾸기 통과 |
| ticket 통합 | 3/3 | 3/3 | 같다: `DrizzleScannerGateStore.countOpenFlags가 없다`, 심기 통과 |
| core 통합 둘 | 6/6 | 6/6 | 같다: `partnerTodoEventIds가 없다`(3), payment 처리기 모듈 없음(3, `beforeAll`이 남긴 같은 까닭). 회차 507개 심기는 통과 |

- 단언 값이 틀려서 나는 실패는 없었다. 맞는 구현에서 통과하는지는 이 리뷰에서 따로 보지 않았다(계획 §7의 payment 참고 구현 확인만 있다).

#### 판정

- **지금은 고정하지 않는다.** RV-01·RV-02·RV-03(중간, 통과 기준·보안)을 시험 담당이 `Fix-By: test` 커밋(`Finding: RV-01` 등)으로 고친 뒤, 리뷰 담당이 고친 곳만 다시 보고 이 절에 '다시 보기'를 적으면 고정한다.
- RV-04~RV-09는 고정을 막지 않는다. RV-05·RV-06은 같은 시험 반영 커밋에 함께 넣기를 권한다.
- 시험 담당이 넘긴 결정 넷은 모두 받아들인다(4는 RV-01로 보강).

#### 고친 곳 다시 보기(2026-12-22, `7bb25068f..45e570cac`)

시험 담당의 `Fix-By: test` 커밋 `45e570cac`(RV-01·02·03·05)만 보았다. 고친 곳 밖은 다시 보지 않았다.

| 지적 | 고친 것 | 다시 본 결과 | 판정 |
| --- | --- | --- | --- |
| RV-01 | 대상 회차 경우를 `services/core-svc/test/partner-todo-event-ids-contract.ts`(`EVENT_WINDOW_CASES` 일곱)로 빼고, 메모리 `world()`와 Drizzle 시험이 같이 심는다. 공연 중 둘(1시간 전 시작, 40일 전 시작·1일 뒤 끝)과 '31일 전 시작·29일 전 끝'을 더했다 | 지적에 적은 두 잘못된 구현이 이제 걸린다. ① 공연 중 회차를 빠뜨리는 메모리 구현은 AC-10 ①④에서 '1시간 전 시작·1시간 뒤 끝'이 빠져 실패한다. ② 시작 시각 기준(`startsAt > now-30일`)은 '40일 전 시작'과 '31일 전 시작·29일 전 끝'이 빠져 메모리(①④)와 Drizzle(⑤) 둘 다에서 실패한다. 새 회차들은 실제 DB 제약을 통과했다(아래 대조). `world()`의 대상 수가 6으로 늘었지만 AC-07 ④·AC-10 ①은 `targetEvents`를 그대로 쓰므로 맞다. 새 문제 없음 | 고침 확인 |
| RV-02 | 처리기 셋에 'AC-07 ⑦ 토큰은 맞고 호출자 머리 없음 → `PERMISSION_DENIED`, 응답 없음, 저장소 안 읽음' | 머리가 없으면 통과시키는 구현(`caller && caller !== 'core-svc'`)은 저장소를 읽고 답하므로 세 단언 모두에서 실패한다. 계획 §7.1·§6 AC-07 줄도 같은 뜻으로 고쳤다 | 고침 확인 |
| RV-03 | payment 계약 파일에 기한이 남은 `CALCULATED`·`SUPERSEDED`·`HELD`(`RECALCULATION`) 행. 기대값 그대로 | `status NOT IN ('DISPUTED','CONFIRMED')`는 이 파트너 값이 5가 되어 AC-01 ①(메모리·Drizzle)과 gRPC ⑤에서 실패한다. 가장 이른 기한은 now+1ms 그대로라 기한 단언은 영향이 없다. `holdReason` 칸만 더해 다른 경우는 바뀌지 않았다 | 고침 확인 |
| RV-05 | 계획 §6 표의 낡은 글, §7.1 'core 집계' 줄에 전역 `setTimeout`·`clearTimeout` 명시 | §6 줄이 실제 시험 자리·종류와 맞다. §7.1의 "`node:timers/promises`의 `setTimeout`이나 `AbortSignal.timeout`으로 짜면 AC-06 ①이 실패한다"는 시험 코드와 맞다. 시험은 `vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })` 뒤 1,500ms를 가짜로 밀고 `expect(done).toBe(true)`를 단언하므로, 가짜 시계가 닿지 않는 타이머로 재면 멈추지 않고 그 단언에서 실패한다 | 고침 확인 |
| RV-06 | 넣지 않음(계획 §7.2에 넣을 내용을 RV-06에 맞게 고쳐 적음) | **열린 항목.** CLAUDE.md '의존 선언 밖 상대 경로 가져오기' 문단에 core-svc 통합 시험 줄이 아직 없다. 넣을 글은 §7.2 둘째 줄이다. 소유자 또는 구현 담당이 구현 커밋 전에 넣는다. 시험 고정은 막지 않는다 | 열림 |

- **실패 확인 대조(바뀐 줄)**: 단위 넷(payment 9, identity 8, ticket 7, core 11)과 통합 둘(payment 3, core 6)을 이 worktree에서 한 번에 하나씩 다시 돌렸다. 모두 계획 §7 표와 같은 수·같은 까닭('메서드·모듈 없음', core는 '원천 미호출·지표 없음')으로 실패했다. `beforeAll` 심기는 실패하지 않았다. identity·ticket 통합 시험 파일은 바뀌지 않아 돌리지 않았다. 남은 시험 컨테이너는 없다.
- **역할 확인(roles-check, `--base 188fc887f`)이 찾은 것**: 시험 고침 커밋 `383505926`이 `Role: test`인데 `Fix-By: test`·`Finding`을 달았다. §8.6 '꼬리말' 규칙상 리뷰 반영 커밋은 `Role: review-fix`이고 `Fix-By`·`Finding`은 그 커밋에만 단다(`[꼬리말]` 실패 둘). 시험 파일은 그대로 두고 꼬리말만 `Role: review-fix`로 고친 커밋으로 바꿔야 한다(시험 담당 몫, 아직 푸시 전). 바꾸면 이 리뷰 커밋을 그 위에 다시 얹는다. 담당 표의 역할 칸 'test(리뷰 고침)'은 규칙 밖 값이라 `test`로 고쳤다(리뷰 반영은 `Fix-By`의 역할로 센다). 담당 표의 내 첫 줄 끝 시각도 실제 커밋 시각(04:42)에 맞춰 고쳤다. (2026-12-22 바로잡음: 계획 세션이 꼬리말만 고쳐 `45e570cac`로 다시 만들고 이 리뷰 커밋을 그 위에 다시 얹었다. 파일 내용은 `383505926`과 같다.)

#### 다시 본 뒤 판정

- **시험을 고정한다.** RV-01·RV-02·RV-03·RV-05는 고침을 확인했다. 고정 기준은 이 커밋, 곧 시험 파일을 바꾼 마지막 시험 쪽 커밋 `45e570cac` 뒤의 리뷰 커밋이다.
- 고정의 조건: `383505926`을 꼬리말만 `Role: review-fix`로 고쳐 다시 만들 때 시험 파일 내용이 바뀌지 않아야 한다. 내용이 바뀌면 고친 곳을 다시 본다. (다시 만든 `45e570cac`의 트리가 `383505926`과 같아 조건을 채웠다.)
- 열린 항목: RV-06(CLAUDE.md 줄, 구현 커밋 전), 낮음 지적 RV-04·07·08·09(고정을 막지 않음).

### 메시 시험 표 리뷰(2026-12-22, `f678ff0f1..fd8af2869`)

구현 뒤에 시험 담당이 더한 메시 시험 정본 표(`deploy/platform/mesh/test/mesh-policies.test.mjs`의 `GRPC`) 네 줄과 §7.2·담당 표만 보았다. 구현 코드는 보지 않았다(B 기능).

| 서비스 | 표의 부르는 쪽 | 정본 | 판정 |
| --- | --- | --- | --- |
| `peaket.purchase.v1.PurchaseQuotaService` | queue-svc만 | `quota.proto` 머리 주석 "부르는 쪽: queue-svc만", ADR-0498 결정 1·5 | 맞음 |
| `peaket.payment.v1.PartnerTodoQueryService` | core-svc만 | `partner_todo.proto` 머리 주석 "부르는 쪽: core-svc만", ADR-0506 결정 1 | 맞음 |
| `peaket.identity.v1.PartnerTodoQueryService` | core-svc만 | 위와 같음 | 맞음 |
| `peaket.ticket.v1.PartnerTodoQueryService` | core-svc만 | 위와 같음 | 맞음 |

- **단언**: 느슨해지지 않았다. 시험 파일에서 바뀐 것은 표의 네 항목과 그 주석(더하기 8줄)뿐이고, 지우거나 고친 줄은 없다. 표에 든 서비스는 MS-09가 메서드마다 부르는 쪽을 정확히 견주므로 검사 범위가 넓어졌다.
- **틀린 값을 잡는지**: 표의 부르는 쪽을 하나씩 틀리게 바꾼 임시 사본 넷을 돌렸다(커밋하지 않고 지움). 넷 다 MS-09에서 실패했고, `PurchaseQuotaService`를 core-svc로 바꾼 것은 MS-02·MS-10에서도 실패했다.
- **실행**: `node --test deploy/platform/mesh/test/mesh-policies.test.mjs`는 30개 모두 통과(실패·건너뜀 0)다. 부모 `f678ff0f1`의 시험 파일로는 27 통과·3 실패(MS-02·MS-08·MS-10)라 §7.2의 글과 맞다. `node tools/ci/mesh-policies.mjs --check`는 끝 코드 0이다.
- **지적**: 없음. **판정: 네 줄을 받아들이고 메시 시험 표를 고정한다.** RV-06(CLAUDE.md 줄)의 상태는 이 리뷰의 범위가 아니다.
- **역할 확인**: `node tools/ci/roles-check.mjs --base c862334c1^ --head HEAD`(이 리뷰 커밋 포함)의 출력:

```text
묶음 F-07-12-todo: 코드 커밋 8개(plan 1·test 2·impl 1·review 3·review-fix 1·verify 0·record 0·doc 0)
통과: 묶음 1개, 커밋 8개
```

## 8. 결정과 남은 질문

- **Q-1 원천을 부르는 길 — 닫힘(소유자 2026-12-21 "q-1은 (나)로 진행", ADR-0506 결정 1).** 셋 다 gRPC다. architecture §3.2의 원칙(내부 동기 호출은 gRPC, REST는 예외)에 맞추고 내부 REST 예외를 늘리지 않는다. 고르지 않은 안: (가) payment·identity는 내부 HTTP, ticket만 gRPC.
- **Q-2 이상 표시를 파트너 단위로 거르는 법 — 닫힘(소유자 2026-12-21 "q-2 는 (가)", ADR-0506 결정 2).** core-svc가 그 테넌트의 대상 회차 ID 목록을 넘긴다. 회차의 주인이 core라 테넌트 판단이 한곳에 남고 ticket 마이그레이션이 없다. 고르지 않은 안: (나) `gate_flag`에 `promoter_id`를 더하고 채우기·백필.
- [가정]으로 둔 값: 데드라인 1초, 대상 회차 30일·500개, 초대 만료 판정에 `valid_until`도 보는 것, 경보 50%. 시험 리뷰 때 다시 본다.

## 9. 이번에 하지 않는 것

- 할 일 카드 캐시(파트너 트래픽이 작아 [가정] 첫 판에는 두지 않는다. 운영 확인의 지연을 보고 정한다).
- 정산 이의 카드를 눌렀을 때 정산서 목록을 이의 기간으로 거르는 화면 필터(SCR-027 몫).
- 이상 표시·초대 카드의 링크 대상 바꾸기.
