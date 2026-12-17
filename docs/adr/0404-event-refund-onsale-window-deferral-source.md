# ADR-0404: 일괄 환불의 온세일 윈도우 미루기 — core-svc 온세일 일정으로 창을 판정하고 요청에 미룸을 남긴다(2026-12-03)

- **상태**: 채택(추천 적용, 2026-12-03, BUILD_ORDER GAT-120 잔여 '온세일 창 미루기', 계획 `docs/review/plans/F-07-8.md` '잔여 2026-12-03'). 원천을 일정 파일에서 core-svc 내부 경로로 바꾼 것(결정 1)은 정본 docs/devops.md §8.2와 다른 길이라 감독·소유자 검토 대상이다. 보충(2026-12-18, 소유자 결정 D18-1): payment-svc 일일 대사도 같은 core-svc 내부 경로를 쓴다([ADR-0476](0476-payment-reconciliation-onsale-calendar-source.md)).
- **관련**: [ADR-0069](0069-ops-control-principles-audit-self-safety-alert-hygiene-wide-events.md) 결정 10, [ADR-0145](0145-api-contract-gaps-logout-scanner-version-telemetry-labels.md) 상태 줄, [ADR-0334](0334-onsale-log-sampling-signal-and-outbound-call-audit.md) 결정 3, [ADR-0380](0380-event-cancellation-settlement-recalculation.md), [docs/devops.md](../devops.md) §8.2 '배경 작업 미루기', [docs/features/transfer-refund.md](../features/transfer-refund.md) §5 '나눠 실행'·§11 R-T53, [docs/planning/03-policies-glossary.md](../planning/03-policies-glossary.md) POL-028
- **관련 ID**: FR-055, POL-028, R-T53

## 맥락

- 정본은 대형·중형 온세일 윈도우(판매가 열리는 시각 앞뒤로 접속이 몰리는 기간, T-10분~T+60분)에 일괄 환불의 새 묶음을 시작하지 않고 미루며, 이미 시작한 묶음은 끝내고, 미루는 시간은 최대 70분이라고 정했다(ADR-0069 결정 10, POL-028). 창은 변경 동결 달력(배포를 멈추는 시간표)과 같은 온세일 일정 파일 `ops-calendar/upcoming-onsales.json`에서 계산하고, 읽지 못하면 마지막으로 읽은 일정을 쓰고 SEV3를 낸다(docs/devops.md §8.2).
- 2026-12-03 코드에서 그 일정 파일을 쓰는 쪽(ops-svc)은 아직 없다. `freeze-calendar`는 파일을 읽는 쪽만 있고 S3 연결은 구간 5(INF-020)다. 그래서 F-07-8 계획은 이 몫을 G-02로 넘겼다.
- 같은 내용(승인된 회차의 오픈 시각과 규모 등급)은 core-svc 내부 경로 `GET /internal/v1/events/onsale-opens`가 이미 낸다. ops-svc가 온세일 구간의 로그 표본 신호를 낼 때 같은 창 규칙([오픈 − 10분, 오픈 + 60분), 대형·중형만, 규모 없는 회차는 소형)으로 이 경로를 읽는다(ADR-0334 결정 3, F-02-5). purchase-svc는 이미 core-svc 내부 HTTP(`PEAKET_CORE_HTTP_URL`, 내부 토큰)를 판매 설정 사본 읽기에 쓴다.
- 미룸은 API 파드(Start·재개·신청)와 릴레이 리더(실행기 틱)가 함께 보아야 하고, 70분 상한은 파드를 다시 띄워도 이어서 세야 한다.

## 결정

1. **원천**: purchase-svc는 온세일 일정을 core-svc `GET /internal/v1/events/onsale-opens?from&to`에서 읽는다(포트 `OnsaleOpensSource`, 어댑터 `HttpCoreOnsaleOpens`, 한도 2초 [가정]). 지금 앞뒤 2시간 [가정]을 1분 [가정]마다 다시 읽어 프로세스 안에 들고 있다(`CachedOnsaleCalendar`). ops-svc를 업무 호출의 받는 쪽으로 만들지 않는다는 ADR-0145의 뜻은 그대로다(ops-svc를 부르지 않는다). 일정 파일과 S3 어댑터가 생기면 같은 포트의 어댑터만 바꾸고, 그때 이 결정을 다시 본다.
2. **창**: 대형·중형 회차의 [오픈 − 10분, 오픈 + 60분)이다. 소형과 규모가 없는 회차는 미루지 않는다(ADR-0334 결정 3과 같다). 겹치거나 맞닿은 창은 하나로 잇는다. 취소한 그 회차 자신의 오픈은 창으로 보지 않는다 [가정].
3. **새 묶음**: 실행기의 한 번 처리(`#run`)가 묶음이다. Start 첫 묶음, 재개, 연기 신청·신청 창 닫기 뒤 처리, 실행기 틱의 처리(보낼 항목이 있을 때)가 시작 전에 창을 본다. 창 안이면 그 묶음을 시작하지 않고, 시작한 묶음은 중간에 창이 열려도 끝까지 보낸다. 미룬 동안에도 확정 뒤 끝난 주문 쓸어 담기와 보상 큐 넣기, 정산 알리기는 그대로 한다(결제사 취소 호출이 아니다).
4. **미룸 기록**: 요청 행에 `onsale_deferred_since`(미룸 시작)·`onsale_deferred_until`(다시 볼 시각)을 남긴다(purchase 0047, 둘 다 있거나 둘 다 빔). `until` 전에는 달력을 다시 읽지 않고 미룬다. `until`은 min(이어진 창 끝, 시작 + 70분)이다. 지난 미룸이 지금 창에 이어지면(지난 끝 ≥ 창 시작) 시작을 이어 받고, 아니면 지금부터 센다. 상한에 닿으면 기록을 지우지 않은 채 보낸다(이어진 창 동안 다시 세지 않는다). 창 밖이 되면 지운다. 진행률 쓰기는 두 칸을 건드리지 않는다. 요청 상태는 `RUNNING` 그대로다(새 상태를 만들지 않는다).
5. **읽기 실패**: 원천을 읽지 못하면 마지막으로 읽은 일정으로 판정하고 SEV3 경보(`ONSALE_CALENDAR_UNAVAILABLE`, detail `fallback` `last-schedule`)를 실패가 이어지는 동안 한 번 낸다. 실패 뒤에도 1분 [가정] 안에는 다시 읽지 않는다. 한 번도 읽지 못했으면 미루지 않고 보내며 SEV3(`fallback` `none`)를 낸다 [가정](미루지 못해 생기는 부하는 명령 9 '배경 작업 멈춤'과 자동 정지가 지킨다). 일정 기록은 프로세스 메모리에만 둔다 [가정].
6. **보이기**: 미룸은 purchase-svc 요청 값(`onsaleDeferral`)과 로그(`event-refund-onsale-deferred`, 상한은 `event-refund-onsale-deferral-capped`)에만 남긴다. 관제 진행률 계약(openapi `EventCancellationRequest.progress`, `refund.proto` `GetEventRefundJob`)과 SCR-047 표시는 계약 변경이라 F-07-15(동결)에서 정한다.
7. **조립**: `start.ts`(API 파드)와 `relay-app.ts`(릴레이 리더)가 `PEAKET_CORE_HTTP_URL`로 달력을 만들어 넘긴다. 주소가 없으면(local·ci·demo) 미루지 않는다. 운영은 `start.ts`가 이미 그 주소 없이는 시작하지 않는다.

## 결과

- 대형·중형 온세일 중에도 일괄 환불의 결제사 취소 호출이 승인 한도와 DB를 나눠 쓰지 않는다. 미루는 시간은 최대 70분이라 환급 3영업일과 지급일 기한에 영향이 없다(ADR-0069 결정 10).
- purchase-svc가 core-svc 내부 경로 하나에 더 기댄다. core-svc가 오래 응답하지 않으면 마지막 일정으로 판정하므로 그 뒤에 승인된 오픈은 모른다(SEV3로 알린다).
- 파드마다 1분에 한 번 core-svc를 읽는다(두 프로세스 × 복제 수). 결과는 200건 [가정] 상한 안이다.

## 다른 선택지

- **정본대로 일정 파일을 읽는다**: 파일을 쓰는 쪽(ops-svc)과 S3가 없어 지금은 미루기가 아무 일도 하지 않는다. 포트를 두어 나중에 바꿀 수 있게 했다.
- **`control.settings`의 `LOG_SAMPLING` 사건(온세일 구간 신호)을 빌려 쓴다**: 이미 purchase-svc가 받지만 뜻이 로그 표본 비율이고 사람이 바꿀 수도 있다. 다른 뜻에 묶으면 한쪽을 고칠 때 다른 쪽이 조용히 깨진다.
- **미룸을 진행률 JSONB에 넣는다**: 진행률은 실행이 끝날 때마다 항목에서 다시 계산해 통째로 쓰므로 미룸이 지워진다. 칸을 따로 둔다.
