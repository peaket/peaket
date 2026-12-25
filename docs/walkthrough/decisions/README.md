# 결정 카드 목록

- **이 문서가 하는 일**: 면접에서 따로 물을 만한 결정 34개를 카드로 모으고, 모든 ADR(아키텍처 결정 기록)이 해설서 어디에 나오는지 적는다. 정본은 `docs/adr/`이고, 둘이 다르면 정본이 맞다([ADR-0177](../../adr/0177-walkthrough-explain-in-interview.md)).
- **함께 읽기**: [한 판 문서](../01-system-design.md), [현황 한 장](../00-status.md)
- **숫자 읽는 법**: 카드의 성능 값은 따로 말하지 않으면 설계 목표다. 잰 값은 언제 어디서 쟀는지 함께 적는다. AWS 운영에 올린 적은 없다.

---

## 1. 무엇을 다루나

| 묶음 | 카드 | 풀려는 것 |
| :--- | :--- | :--- |
| **대기열과 입장** | D-01 ~ D-05 | 몇 명이 와도 순서를 지키고 견디는 만큼만 들이기 |
| **좌석과 실시간** | D-06 · D-07 | 같은 좌석을 두 번 팔지 않고 바뀐 것을 빨리 알리기 |
| **결제와 정산** | D-08 ~ D-10 · D-30 | 돈을 두 번 받지 않고, 받은 돈에는 표를 주기 |
| **서비스와 통신** | D-11 ~ D-16 · D-28 | 한 곳의 몰림과 장애를 가두기 |
| **운영과 관측** | D-17 ~ D-21 · D-27 | 빨리 알아채고 사람이 책임지고 멈추기 |
| **현장** | D-22 | 망이 끊겨도 입장시키기 |
| **저장소** | D-23 ~ D-26 | 무엇을 어디에 둘지 |
| **증명과 개발** | D-29 · D-31 | 재지 못한 것을 어떻게 말하나, 코드를 어떻게 두나 |
| **화면** | D-32 ~ D-34 | 가볍고 안전한 화면 |

**먼저 볼 여섯 장**: D-02(순번), D-05(입장 속도), D-06(좌석), D-08(결제), D-18(운영 명령), D-29(무엇으로 말하나). 한 판 문서의 핵심 줄기와 같다.

---

## 2. 카드 34장과 주고받은 것

| 카드 | 질문 | 주요 ADR | 얻은 것(+)과 치른 값(-) | 관련 편 |
| :--- | :--- | :--- | :--- | :--- |
| **[D-01](D01-queue-status-cdn-polling.md)** | 대기 상태를 왜 CDN 파일과 폴링으로 알리나? | [ADR-0003](../../adr/0003-waiting-room-adaptive-polling.md)<br>[ADR-0058](../../adr/0058-cdn-distributions-quotas-and-shuffle-fetch-spread.md)<br>[ADR-0110](../../adr/0110-latency-budgets-nfr002-nfr004-aligned-expiry-100ms-batches-ms-clock.md)<br>[ADR-0144](../../adr/0144-edge-load-balancer-shared-fate-separation-and-failure-response.md) | **+** 원 서버 요청이 사람 수가 아니라 파일 수에 묶인다(설계 식)<br>**-** 멀리 있는 사람은 화면이 20초쯤 늦고, CDN에 기댄다 | 9, 20 |
| **[D-02](D02-queue-number-incr.md)** | 순번을 왜 카운터와 빠진 번호 비트맵으로 주나? | [ADR-0002](../../adr/0002-queue-sequence-incr-over-sorted-set.md)<br>[ADR-0176](../../adr/0176-foundation-poc-results.md)<br>[ADR-0179](../../adr/0179-entry-number-per-pod-batch.md)<br>[ADR-0181](../../adr/0181-queue-failover-pause-numbers-until-rb05.md) | **+** 서버마다 2ms를 모아 떼어 저장소 부담이 준다<br>**-** 한 서버 안의 순서가 조금 섞이고, 저장소가 바뀌면 번호를 건너뛴다 | 9 |
| **[D-03](D03-lobby-shuffle-ordering.md)** | 정각 순서를 왜 추첨과 공개 난수로 정하나? | [ADR-0012](../../adr/0012-queue-ordering-hybrid-shuffle-default.md)<br>[ADR-0041](../../adr/0041-fifo-speed-bot-countermeasures.md)<br>[ADR-0050](../../adr/0050-crypto-corrections-and-key-management.md)<br>[ADR-0118](../../adr/0118-queue-ordering-two-settings-lobby-shuffle-open-batch.md) | **+** 빠른 기계의 이점이 줄고 누구나 검산한다<br>**-** 첫 입장이 11~19초쯤 늦다 | 9, 14 |
| **[D-04](D04-bot-defense-and-evaluation.md)** | 봇으로 의심되면 왜 막지 않고 확인을 한 번 더 하나? | [ADR-0039](../../adr/0039-bot-detection-evaluation-protocol.md)<br>[ADR-0048](../../adr/0048-bot-evaluation-sample-tiers-cost.md)<br>[ADR-0112](../../adr/0112-human-false-positive-sample-one-session-per-person.md)<br>[ADR-0156](../../adr/0156-bot-defense-detail-allow-or-challenge-two-layer-degraded-appeal-path.md)<br>[ADR-0174](../../adr/0174-human-false-positive-public-data-and-post-launch.md) | **+** 잘못 의심받아도 기회를 잃지 않는다<br>**-** 빌린 명의로 확인을 통과하는 봇은 막지 못한다 | 14 |
| **[D-05](D05-admission-control-loop.md)** | 몇 명씩 들여보낼지 왜 되먹임으로 정하나? | [ADR-0005](../../adr/0005-admission-confirmed-by-first-booking-request.md)<br>[ADR-0056](../../adr/0056-admission-leader-fencing-and-admission-person-recheck.md)<br>[ADR-0104](../../adr/0104-admission-loop-in-flight-and-ordered-soon-queue.md)<br>[ADR-0182](../../adr/0182-admission-leader-loop-first-implementation.md) | **+** 뒤쪽이 견디는 만큼만 부른다<br>**-** 리더 하나에 기대고 규칙이 복잡하다 | 9 |
| **[D-06](D06-seat-soft-hold-hard-sale.md)** | 좌석을 왜 Redis와 DB에서 두 번 확인하나? | [ADR-0014](../../adr/0014-soft-hold-hard-sale.md)<br>[ADR-0121](../../adr/0121-seat-redis-failover-defer-purchase-drop-db-hold-path.md) | **+** 고를 때 빠르고 결제 직전에 다시 막는다<br>**-** 두 곳을 맞추는 코드가 필요하고, 저장소가 바뀌는 몇 초 동안 멈춘다 | 10 |
| **[D-07](D07-realtime-transport-per-screen.md)** | 실시간 전달을 왜 화면마다 다르게 하나? | [ADR-0027](../../adr/0027-realtime-transport-per-client.md)<br>[ADR-0100](../../adr/0100-console-rest-sse-drop-trpc-module-federation-showcase-baseline.md)<br>[ADR-0110](../../adr/0110-latency-budgets-nfr002-nfr004-aligned-expiry-100ms-batches-ms-clock.md) | **+** 화면마다 필요한 만큼만 연결한다<br>**-** 다루는 방법이 여럿이다 | 6, 10, 16 |
| **[D-08](D08-payment-two-phase-forward-recovery.md)** | 승인 뒤에는 왜 취소하지 않고 끝까지 발권하나? | [ADR-0015](../../adr/0015-tosspayments-two-phase-approval.md)<br>[ADR-0106](../../adr/0106-forward-recovery-after-payment-approval-ticket-issue-retry.md)<br>[ADR-0140](../../adr/0140-payment-result-pull-fallback-when-kafka-is-late.md) | **+** 돈을 낸 사람이 잠깐의 장애로 표를 잃지 않는다<br>**-** ‘결제됨, 발급 중’을 화면과 CS가 다뤄야 한다 | 11 |
| **[D-09](D09-dual-pg-and-failover.md)** | 결제사를 왜 둘 두고 전환은 사람이 하나? | [ADR-0029](../../adr/0029-pg-adapter-toss-default-portone-compatible.md)<br>[ADR-0044](../../adr/0044-dual-pg-selection-and-switchover.md)<br>[ADR-0105](../../adr/0105-payment-entry-pause-probe-trial-reopen-manual-release.md) | **+** 한쪽이 멈춰도 길이 남고 두 번 결제되지 않는다<br>**-** 대체 쪽이 작아 입장 속도도 낮춰야 한다 | 11 |
| **[D-10](D10-order-history-polling-outbox.md)** | 주문을 왜 상태와 이력으로 두고 Outbox를 읽나? | [ADR-0113](../../adr/0113-order-state-with-append-only-history-event-sourcing-only-for-ops-commands.md)<br>[ADR-0116](../../adr/0116-single-polling-outbox-relay-drop-debezium-place-pgbouncer-schema-registry.md) | **+** 상태와 사건이 한 번에 저장된다<br>**-** 조금 늦고 DB를 계속 읽는다 | 11, 18 |
| **[D-11](D11-service-boundaries.md)** | 서비스를 왜 부하와 멈춰도 되는 정도로 나눴나? | [ADR-0007](../../adr/0007-service-boundaries-by-load-availability-runtime.md)<br>[ADR-0096](../../adr/0096-evidence-design-entry-capacity-split-comparison-v0-baseline.md) | **+** 몰리는 곳만 늘리고 장애를 가둔다<br>**-** 서비스 사이의 호출과 배포가 는다 | 20, 22 |
| **[D-12](D12-backend-stack-nestjs-fastify-drizzle.md)** | 서버 틀과 DB 도구로 왜 Fastify와 Drizzle을 골랐나? | [ADR-0023](../../adr/0023-fastify-adapter-hot-path.md)<br>[ADR-0037](../../adr/0037-orm-back-to-drizzle.md)<br>[ADR-0176](../../adr/0176-foundation-poc-results.md) | **+** 칸을 바꾸면 컴파일이 틀린 곳을 알려 준다<br>**-** 무거운 계산은 따로 떼야 하고 Drizzle은 아직 1.0 전이다 | 7, 20 |
| **[D-13](D13-thin-gateways-and-ambient-mesh.md)** | 게이트웨이를 왜 다섯으로, 서비스 메시는 왜 Ambient로 두나? | [ADR-0008](../../adr/0008-client-specific-thin-gateways.md)<br>[ADR-0010](../../adr/0010-service-discovery-and-internal-calls.md)<br>[ADR-0082](../../adr/0082-istio-ambient-mesh-app-boundary-meshless-portfolio-runs.md) | **+** 한쪽 몰림이 다른 입구를 막지 않는다<br>**-** 입구 설정이 다섯 벌이다 | 8, 20 |
| **[D-14](D14-tokens-and-per-request-authz.md)** | 토큰은 왜 15분이고 역할은 왜 넣지 않나? | [ADR-0011](../../adr/0011-token-lifecycle-and-login-responsibilities.md)<br>[ADR-0119](../../adr/0119-partner-login-via-gateway-thin-oidc-client-default.md)<br>[ADR-0172](../../adr/0172-judge-roles-per-request-not-in-tokens.md) | **+** 역할을 바꾸면 다음 요청부터 바뀐다<br>**-** 사건 전달이 멈추면 끝난 세션이 최대 15분 통한다 | 8 |
| **[D-15](D15-circuit-breakers-fail-fast.md)** | 느린 의존은 왜 빨리 끊고 두 번 보내지 않나? | [ADR-0009](../../adr/0009-two-layer-circuit-breakers-fail-fast.md)<br>[ADR-0117](../../adr/0117-no-hedged-requests-snapshot-timeout-and-browser-retry.md) | **+** 느려진 곳에 일을 더 얹지 않는다<br>**-** 잠깐의 지연에도 실패를 볼 수 있다 | 10, 20 |
| **[D-16](D16-kafka-topics-and-clusters.md)** | Kafka를 왜 셋으로 나누고 키를 회차로 두나? | [ADR-0026](../../adr/0026-kafka-topic-separation.md)<br>[ADR-0077](../../adr/0077-observability-book-review-buckets-storage-retention.md)<br>[ADR-0141](../../adr/0141-msk-cluster-settings-brokers-version-alerts-dr-rebuild.md)<br>[ADR-0142](../../adr/0142-consumer-key-concurrency-held-events-client-required-settings.md) | **+** 로그가 몰려도 거래가 따로 흐르고 한 회차의 차례를 지킨다<br>**-** 클러스터가 셋이고 인기 회차는 한 줄에 몰린다 | 18 |
| **[D-17](D17-prescale-and-auto-actions.md)** | 온세일 전에 왜 40분 앞서 미리 늘리나? | [ADR-0069](../../adr/0069-ops-control-principles-audit-self-safety-alert-hygiene-wide-events.md)<br>[ADR-0078](../../adr/0078-aiops-review-demand-forecast-action-exits-correlation.md) | **+** 뜨는 시간을 정각이 기다리지 않는다<br>**-** 쓰지 않는 서버 값을 낸다. 실제 AWS에서 켜 보지는 않았다 | 16, 19, 20 |
| **[D-18](D18-control-as-state-grpc.md)** | 운영 명령을 왜 저장된 상태와 전용 gRPC로 다루나? | [ADR-0022](../../adr/0022-control-plane-tcp-out-of-band.md)<br>[ADR-0102](../../adr/0102-control-plane-direct-grpc-dedicated-pool-ops-db-audit-chain-worker-break-glass.md)<br>[ADR-0103](../../adr/0103-control-as-state-startup-sync-broadcast-topics-compacted-settings.md)<br>[ADR-0143](../../adr/0143-settings-commands-pg-switch-over-grpc-applied-version-outbox.md) | **+** 새로 뜬 서버도 멈춤 상태를 읽고 시작한다<br>**-** 제어 길을 따로 관리한다 | 16 |
| **[D-19](D19-observability-stack.md)** | 관제 화면과 관측 도구를 왜 나누나? | [ADR-0067](../../adr/0067-console-vs-observability-tools-and-measured-backend-choice.md)<br>[ADR-0068](../../adr/0068-observability-stack-rationale-and-managed-alternatives.md)<br>[ADR-0077](../../adr/0077-observability-book-review-buckets-storage-retention.md)<br>[ADR-0120](../../adr/0120-long-term-metrics-keep-mimir-classic-after-thanos-comparison.md)<br>[ADR-0125](../../adr/0125-entry-path-head-sampling-collector-sizing-shared-sample-threshold.md) | **+** 조작에 승인과 감사가 붙고 기록이 서울에 남는다<br>**-** 콘솔과 관측 저장소를 직접 돌본다 | 19 |
| **[D-20](D20-onsale-alerts-error-budget.md)** | 온세일 경보를 왜 짧은 창으로 보나? | [ADR-0049](../../adr/0049-onsale-alert-windows-and-ops-metrics.md)<br>[ADR-0126](../../adr/0126-error-budget-reduction-only-for-admission-bound-journeys.md) | **+** 허용 실패의 70%쯤이 남았을 때 안다<br>**-** 요청이 적으면 짧은 창이 흔들린다 | 9, 19 |
| **[D-21](D21-command-approval-and-audit-anchor.md)** | 멈추기는 한 명, 다시 열기는 왜 두 명인가? | [ADR-0075](../../adr/0075-public-audit-anchor-signed-merkle-checkpoints.md)<br>[ADR-0095](../../adr/0095-sale-pause-single-commander-and-two-person-approval-demo.md) | **+** 피해를 빨리 멈추고 성급히 열지 않는다<br>**-** 다시 여는 데 시간이 걸린다 | 12, 16, 21 |
| **[D-22](D22-offline-gate-device-key-qr.md)** | 현장 입장을 왜 휴대폰 서명 QR로 하나? | [ADR-0025](../../adr/0025-rotating-qr-device-key-signature.md)<br>[ADR-0051](../../adr/0051-gate-process-end-to-end.md)<br>[ADR-0130](../../adr/0130-tech-review-medium-doc-fixes-accounts-security-privacy.md) | **+** 망이 끊겨도 위조를 가린다<br>**-** 끊긴 동안의 중복은 나중에 찾는다 | 13 |
| **[D-23](D23-postgresql-no-sharding.md)** | 원장 DB를 왜 쪼개지 않나? | [ADR-0028](../../adr/0028-postgres-no-sharding-cell-scaling.md)<br>[ADR-0083](../../adr/0083-keep-postgresql-partition-keys-transaction-scoped-settings-global-replica.md)<br>[ADR-0114](../../adr/0114-no-monthly-partitions-for-order-payment-ticket-batched-retention-delete.md) | **+** 한 트랜잭션으로 규칙을 지킨다<br>**-** 한 대의 쓰기 한계에 닿으면 회차 묶음으로 나눠야 한다 | 10, 11 |
| **[D-24](D24-redis-roles-and-db-jobs.md)** | 발송 작업을 왜 Redis가 아니라 DB에 두나? | [ADR-0109](../../adr/0109-delivery-jobs-in-postgres-drop-bullmq-cache-redis-key-classes-noeviction.md)<br>[ADR-0176](../../adr/0176-foundation-poc-results.md) | **+** 일꾼이 죽어도 할 일이 남는다<br>**-** 드물게 두 번 보낼 수 있다 | 15 |
| **[D-25](D25-drop-mongodb.md)** | 상품 정보를 왜 MongoDB에서 PostgreSQL로 옮겼나? | [ADR-0013](../../adr/0013-mongodb-for-product-catalog.md)<br>[ADR-0101](../../adr/0101-product-catalog-postgres-jsonb-drop-mongodb.md) | **+** 상품과 재고를 한 번에 저장하고 저장소가 하나 준다<br>**-** 자유로운 속성은 앱이 모양을 검사한다 | DB-2 |
| **[D-26](D26-analytics-clickhouse-parquet.md)** | 분석을 왜 ClickHouse와 Parquet로 하나? | [ADR-0004](../../adr/0004-drop-cassandra-from-runtime.md)<br>[ADR-0042](../../adr/0042-analytics-store-and-decision-rules.md)<br>[ADR-0052](../../adr/0052-analytics-medallion-star-schema-close-stages.md)<br>[ADR-0115](../../adr/0115-analytics-archive-per-event-parquet-files-read-with-clickhouse-s3.md) | **+** 거래 DB를 건드리지 않고 정산서와 맞춰 확정한다<br>**-** 확정 숫자는 다음 영업일이나 7일 뒤에 나온다 | 17 |
| **[D-27](D27-region-failure-stop-and-restore.md)** | 서울 전체가 멈추면 왜 자동으로 넘기지 않나? | [ADR-0031](../../adr/0031-environments-and-region-dr.md)<br>[ADR-0152](../../adr/0152-ops-bundle-approval-paging-region-dr-slack-residency.md) | **+** 두 곳에서 같은 좌석을 팔지 않는다<br>**-** 복구하는 동안 판매가 멈춘다. 복구 시간은 목표이고 실제로 해 보지 않았다 | 20 |
| **[D-28](D28-drop-flink-stream-workers.md)** | Flink를 왜 작은 작업자로 바꿨나? | [ADR-0071](../../adr/0071-flink-design-verification-rt-upsert-heartbeat-bot-reassess.md)<br>[ADR-0099](../../adr/0099-drop-flink-typescript-stream-workers-read-time-aggregation.md) | **+** 작업자가 죽어도 복구할 상태가 없다<br>**-** 묶음·재시도·중복 처리를 직접 시험한다 | 17, 18 |
| **[D-29](D29-prove-without-full-scale.md)** | 100만 명을 직접 재지 않고 무엇으로 말하나? | [ADR-0057](../../adr/0057-verification-without-full-scale-infra.md)<br>[ADR-0096](../../adr/0096-evidence-design-entry-capacity-split-comparison-v0-baseline.md)<br>[ADR-0176](../../adr/0176-foundation-poc-results.md)<br>[ADR-0179](../../adr/0179-entry-number-per-pod-batch.md) | **+** 규칙과 용량을 나눠 볼 수 있다<br>**-** 함께 돌 때만 나오는 문제는 놓칠 수 있다 | 22 |
| **[D-30](D30-payout-via-pg-agency.md)** | 판매 대금을 왜 우리가 받지 않나? | [ADR-0047](../../adr/0047-settlement-payout-via-pg-agency.md)<br>[ADR-0108](../../adr/0108-portone-console-payout-reconciliation-and-account-rules.md) | **+** 남의 돈을 맡지 않는다<br>**-** 결제사 수수료와 대사가 든다. 실제 계약 전이다 | 1, 12 |
| **[D-31](D31-one-monorepo.md)** | 저장소를 왜 공개 하나와 비공개 하나로 두나? | [ADR-0016](../../adr/0016-polyrepo-hybrid.md)<br>[ADR-0165](../../adr/0165-four-repositories-monorepo-gitops-shared-workflows-private-loadtest.md)<br>[ADR-0169](../../adr/0169-one-public-monorepo-and-private-bot-repository.md) | **+** 한 번 받으면 다 빌드된다<br>**-** 배포 변경이 코드 이력에 섞인다 | 20, 23 |
| **[D-32](D32-frontend-rendering-per-route.md)** | 화면을 왜 경로마다 다르게 그리나? | [ADR-0079](../../adr/0079-frontend-radio-detailed-design.md)<br>[ADR-0094](../../adr/0094-search-redesign-autocomplete-read-model-search-port.md)<br>[ADR-0110](../../adr/0110-latency-budgets-nfr002-nfr004-aligned-expiry-100ms-batches-ms-clock.md) | **+** 몰리는 화면이 앱 서버에 거의 닿지 않는다<br>**-** 규칙이 여럿이고 대기실 부품을 따로 만든다 | 6 |
| **[D-33](D33-client-state-one-tool.md)** | 전역 상태 도구를 왜 Zustand 하나로 줄였나? | [ADR-0024](../../adr/0024-state-ownership-matrix.md)<br>[ADR-0092](../../adr/0092-single-client-state-library-zustand.md)<br>[ADR-0100](../../adr/0100-console-rest-sse-drop-trpc-module-federation-showcase-baseline.md) | **+** 배울 것이 하나이고 Canvas에서도 읽는다<br>**-** 규칙을 사람이 지켜야 한다 | 6 |
| **[D-34](D34-styling-forms-test-tools.md)** | 스타일·폼·시험 도구를 왜 이렇게 골랐나? | [ADR-0018](../../adr/0018-reject-enzyme.md)<br>[ADR-0019](../../adr/0019-reject-aphrodite-fela.md)<br>[ADR-0020](../../adr/0020-forms-rhf-zod-over-formik.md)<br>[ADR-0111](../../adr/0111-csp-style-src-attr-for-server-rendered-seed-style-props.md) | **+** 브라우저가 스타일을 계산하지 않는다<br>**-** 스타일 속성을 허용한 만큼 위험이 남는다 | 5, 6, 21 |

---

## 3. ADR 자리표(501건)

ADR마다 설명을 찾아갈 자리 하나를 적는다. 번호는 0001부터 0558까지이고 빈 번호가 있다. '이 표만'은 해설서 본문에 넣지 않은 것이다. 작은 구현 결정까지 외울 필요는 없어서 까닭만 적었다. 제목은 ADR의 첫 줄을 줄여 옮겼고, 나중에 바뀐 결정은 그 ADR의 상태 줄에 적혀 있다.

| ADR 번호 | 제목 | 설명하는 곳 |
| :--- | :--- | :--- |
| ADR-0001 | [팬 계정은 소셜 로그인 단일 요소 인증 + 보완 통제](../../adr/0001-fan-social-login-single-factor.md) | 분야 편 8 |
| ADR-0002 | [대기열 순번은 INCR + 빠진 번호 비트맵, 앞 인원은 대기표 기준으로 정확히](../../adr/0002-queue-sequence-incr-over-sorted-set.md) | D-02 |
| ADR-0003 | [대기실 상태 갱신은 적응형 폴링, SSE는 쓰지 않음](../../adr/0003-waiting-room-adaptive-polling.md) | D-01 |
| ADR-0004 | [Cassandra를 운영 경로에서 제외 (실험 후 기각)](../../adr/0004-drop-cassandra-from-runtime.md) | D-26 |
| ADR-0005 | [대기열은 서버가 옮기고, 입장 확정은 첫 예매 요청으로](../../adr/0005-admission-confirmed-by-first-booking-request.md) | D-05 |
| ADR-0006 | [입장권 구매자 본인확인은 모든 정렬 방식에서, 순번을 받기 전에](../../adr/0006-ticket-buyer-identity-verification-before-queue.md) | 분야 편 8 |
| ADR-0007 | [서비스는 부하·가용성·실행 방식이 다른 경계로 나눈다](../../adr/0007-service-boundaries-by-load-availability-runtime.md) | D-11 |
| ADR-0008 | [게이트웨이는 클라이언트 유형별로 나누고 얇게 유지한다](../../adr/0008-client-specific-thin-gateways.md) | D-13 |
| ADR-0009 | [장애 격리는 게이트웨이 1차, 서비스 내부 2차 차단기와 빨리 실패하기로](../../adr/0009-two-layer-circuit-breakers-fail-fast.md) | D-15 |
| ADR-0010 | [서비스 디스커버리는 쿠버네티스 Service 이름으로, 내부 호출은 메시가 요청 단위로 분산](../../adr/0010-service-discovery-and-internal-calls.md) | D-13 |
| ADR-0011 | [토큰 수명주기 — 액세스 토큰은 자체 포함, 입장 토큰은 구매 세션 전용, 세션 종료는 이벤트로 전파](../../adr/0011-token-lifecycle-and-login-responsibilities.md) | D-14 |
| ADR-0012 | [대기열 정렬 방식은 공연별 선택, 기본값은 하이브리드(프리큐 셔플 + 오픈 후 FIFO)](../../adr/0012-queue-ordering-hybrid-shuffle-default.md) | D-03 |
| ADR-0013 | [굿즈·티켓 연동 부가 상품 정의는 MongoDB에, 돈과 재고는 PostgreSQL에](../../adr/0013-mongodb-for-product-catalog.md) | D-25 |
| ADR-0014 | [좌석은 Soft Hold(Redis Lua) + Hard Sale(PostgreSQL 유니크 제약)의 2단계로](../../adr/0014-soft-hold-hard-sale.md) | D-06 |
| ADR-0015 | [토스페이먼츠의 '인증 → 승인' 2단계를 좌석 일관성에 활용한다](../../adr/0015-tosspayments-two-phase-approval.md) | D-08 |
| ADR-0016 | [리포는 프론트엔드 모노레포 + 백엔드 폴리레포 + 계약 리포의 하이브리드](../../adr/0016-polyrepo-hybrid.md) | D-31 |
| ADR-0017 | [ORM은 Drizzle](../../adr/0017-orm-drizzle.md) | D-12 |
| ADR-0018 | [Enzyme은 채택하지 않는다](../../adr/0018-reject-enzyme.md) | D-34 |
| ADR-0019 | [Aphrodite·Fela는 PoC 후 기각한다](../../adr/0019-reject-aphrodite-fela.md) | D-34 |
| ADR-0020 | [폼 검증 라이브러리로 React Hook Form과 Zod 채택 (Formik 및 Yup 배제)](../../adr/0020-forms-rhf-zod-over-formik.md) | D-34 |
| ADR-0021 | [CockroachDB 도입 검토 및 실험 후 기각 결정](../../adr/0021-reject-cockroachdb.md) | D-23 |
| ADR-0022 | [운영 관제 제어 평면을 위한 TCP 대역 외(Out-of-Band) 통신 채널 채택](../../adr/0022-control-plane-tcp-out-of-band.md) | D-18 |
| ADR-0023 | [대규모 트래픽 핫패스 서비스(queue-svc, purchase-svc)의 NestJS Fastify 어댑터 채택](../../adr/0023-fastify-adapter-hot-path.md) | D-12 |
| ADR-0024 | [프론트엔드 상태 관리 도구의 영역별 단일 소유권 원칙 (상태 소유권 매트릭스)](../../adr/0024-state-ownership-matrix.md) | D-33 |
| ADR-0025 | [오프라인 회전 QR 코드 검증을 위한 비대칭 기기 키 서명 채택 (대칭키 TOTP 배제)](../../adr/0025-rotating-qr-device-key-signature.md) | D-22 |
| ADR-0026 | [카프카(Kafka) 토픽의 도메인 성격별 3단계 분리 원칙 (거래·텔레메트리·제어/보안)](../../adr/0026-kafka-topic-separation.md) | D-16 |
| ADR-0027 | [클라이언트 유스케이스별 실시간 전송 프로토콜 최적 분리 채택](../../adr/0027-realtime-transport-per-client.md) | D-07 |
| ADR-0028 | [PostgreSQL 데이터베이스의 샤딩 배제 및 셀(Cell) 기반 수평 확장 전략](../../adr/0028-postgres-no-sharding-cell-scaling.md) | D-23 |
| ADR-0029 | [결제 게이트웨이 다중화를 위한 PG 어댑터 패턴 채택 (토스페이먼츠 기본, 포트원 V2 호환)](../../adr/0029-pg-adapter-toss-default-portone-compatible.md) | D-09 |
| ADR-0030 | [현장 게이트 검표 요원을 위한 회차 한정 역할(RBAC) 및 기기 승인 로그인(RFC 8628) 채택](../../adr/0030-gate-staff-event-scoped-role-device-approval.md) | 분야 편 13 |
| ADR-0031 | [4단계 배포 환경 분리 및 리전 재난 복구(DR) 전략](../../adr/0031-environments-and-region-dr.md) | D-27 |
| ADR-0032 | [관리형 무료 티어 조합을 활용한 온콜·알림·외부 상태 페이지 도구 체인 채택](../../adr/0032-oncall-alerting-status-tools.md) | 분야 편 19 |
| ADR-0033 | [백오피스 관리자 계정의 비밀번호 일방향 암호화 알고리즘으로 PBKDF2-HMAC-SHA256 채택 (Argon2id 대체)](../../adr/0033-admin-password-hash-pbkdf2.md) | 분야 편 21 |
| ADR-0034 | [ORM 기술 선정 근거 보강 (SQL 지향 타입 안전 쿼리 채택 및 런타임 성능 가설 검증)](../../adr/0034-orm-rationale-sql-like-typed-queries.md) | D-12 |
| ADR-0035 | [NestJS 환경을 고려한 TypeORM 일시 채택 결정 (추후 ADR-0037로 대체됨)](../../adr/0035-orm-typeorm.md) | D-12 |
| ADR-0036 | [확인 불가능한 외부 한도의 엔지니어링 추정치 수립 및 금전 안전 보장 원칙](../../adr/0036-external-limits-estimates.md) | D-11 |
| ADR-0037 | [최종 ORM 기술로 Drizzle 재선정 (조건식 타입 검증 지원 확인 및 미검증 성능 문구 배제)](../../adr/0037-orm-back-to-drizzle.md) | D-12 |
| ADR-0038 | [동일 이메일 기반 소셜 계정 연동 및 영구 병합 프로토콜 (OIDC 소유 증명 및 단방향 통합)](../../adr/0038-account-linking-and-merge.md) | DB 설계 편 13 |
| ADR-0039 | [매크로 봇 부정행위 탐지 성능의 다층 평가 프로토콜 및 실서비스 하한 표기 원칙](../../adr/0039-bot-detection-evaluation-protocol.md) | D-04 |
| ADR-0040 | [오픈소스 디자인 시스템 SEED Design을 기반으로 한 UI 토대 구축 및 브랜드 독자 자산 결합](../../adr/0040-design-system-base-seed.md) | 분야 편 5 |
| ADR-0041 | [선착순(FIFO) 오픈 시점의 속도형 매크로 무력화 대책 (동시 도착 구간 무작위 셔플 및 좌석 자동 배정 옵션)](../../adr/0041-fifo-speed-bot-countermeasures.md) | D-03 |
| ADR-0042 | [ClickHouse 기반 사후 분석 데이터 웨어하우스 구축 및 비즈니스 의사결정 규칙 체계화](../../adr/0042-analytics-store-and-decision-rules.md) | D-26 |
| ADR-0043 | [좌석 자동 배정 공연의 희망 조건 사전 입력과 차례 도래 자동 배정 (사람의 입력 시간을 배정 순서에서 분리)](../../adr/0043-auto-seat-preferences-before-turn.md) | 분야 편 21 |
| ADR-0044 | [토스페이먼츠·포트원 동시 운영 (결제 시도마다 결제사를 고르고, 승인 요청 뒤에는 고정하며, 장애 전환은 운영자가 승인한다)](../../adr/0044-dual-pg-selection-and-switchover.md) | D-09 |
| ADR-0045 | [PEAKET은 통신판매중개자다 (판매 당사자는 공연을 올린 파트너이고, PEAKET은 중개자 의무와 취소·환불 집행 책임을 진다)](../../adr/0045-intermediary-legal-status.md) | 분야 편 12 |
| ADR-0046 | [취소·양도·환불은 정책 안이면 자동, 정책 밖이면 승인한다 (양도는 수락형이고 취소·환불은 결제자에게만, 주최 측 귀책 배상은 PEAKET이 먼저 지급한다)](../../adr/0046-cancel-transfer-refund-approvals.md) | 분야 편 21 |
| ADR-0047 | [파트너 정산 지급은 결제사 지급대행으로 한다 (PEAKET은 판매 대금을 받아 두지 않고, 결제사가 회차가 끝난 뒤 파트너에게 직접 보낸다)](../../adr/0047-settlement-payout-via-pg-agency.md) | D-30 |
| ADR-0048 | [봇 탐지 평가를 보완한다 (사람 오탐은 미리 정한 고정 표본으로 한 번 판정하고, 12칸 등급표와 1장당 획득 비용 식을 정한다)](../../adr/0048-bot-evaluation-sample-tiers-cost.md) | D-04 |
| ADR-0049 | [온세일 경보를 예산 30% 소모 전에 울리고 관제 지표를 보강한다 (외부 의존, 보안 사고 법정 기한, 접속기록 점검, 위생 지표, 근거 표)](../../adr/0049-onsale-alert-windows-and-ops-metrics.md) | D-20 |
| ADR-0050 | [암호 사용을 정정하고 키 관리 기준과 보안 규칙 다섯 가지를 정한다 (기기 키의 실제 한계와 재발급 제한, 지연 환급 계좌 재입력, 키 목록·교체 주기, …](../../adr/0050-crypto-corrections-and-key-management.md) | D-03 |
| ADR-0051 | [현장 입장 과정을 처음부터 끝까지 설계한다 (스캐너 기기 등록, 초대 수락 조건, 해제의 서버 확인, 입장 상태 공유, 입장 중 소유권 동결, 현장 예외 …](../../adr/0051-gate-process-end-to-end.md) | D-22 |
| ADR-0052 | [분석 저장소를 확정·잠정으로 나누고 메달리온 층, 스타 스키마, 마감 단계, 결정 절차로 구체화한다 (ADR-0042 보완)](../../adr/0052-analytics-medallion-star-schema-close-stages.md) | D-26 |
| ADR-0053 | [암호 보강 제안 18건을 반영한다 (로그·탐지 가명 키, 도착 시각 쿠키, 결제사·파트너 웹훅 서명, 저장소 인증, 비상 런북 2인 서명, 감사 로그 해시 …](../../adr/0053-crypto-hardening-pseudonyms-webhooks-stores-runbook-audit.md) | D-21 |
| ADR-0054 | [변경은 작게 자주 내보내되, 온세일은 등급별 변경 동결 창으로 지킨다 (DevOps 상세 설계: 공용 CI·공급망 증명·GitOps 승격·워크로드별 …](../../adr/0054-delivery-pipeline-change-freeze-and-safe-deploys.md) | D-29 |
| ADR-0055 | [주문 생성의 본인확인 재확인은 identity-svc가 응답하지 못하면 토큰의 본인확인 표시로 판정한다](../../adr/0055-identity-recheck-fallback-to-token-claims.md) | 분야 편 21 |
| ADR-0056 | [입장 제어 리더의 쓰기는 리더 세대로 막고(펜싱), 입장 확정 때 1인 1순번을 다시 확인한다](../../adr/0056-admission-leader-fencing-and-admission-person-recheck.md) | D-05 |
| ADR-0057 | [100만 검증은 규칙 검사, 부품별 측정, 표시한 외삽으로 하고 운영·스테이징 인프라는 설계로만 둔다](../../adr/0057-verification-without-full-scale-infra.md) | D-29 |
| ADR-0058 | [CloudFront 배포를 셋으로 나누고 배포별 한도를 미리 올리며, 셔플 결과는 공개 예정 시각 뒤 0~8초에 나눠 받는다](../../adr/0058-cdn-distributions-quotas-and-shuffle-fetch-spread.md) | D-01 |
| ADR-0059 | [전체 화면설계 기준: 화면 68개, 앱 셸 공통화, 와이어프레임 문서와 프로토타입 범위](../../adr/0059-screen-blueprint-app-shells-and-prototype-scope.md) | D-19 |
| ADR-0060 | [전체 화면설계의 남은 결정(질문 26): 추천안 채택](../../adr/0060-screen-blueprint-open-decisions.md) | D-19 |
| ADR-0061 | [파트너·관제 콘솔의 휴대폰·태블릿 지원과 스캐너 태블릿](../../adr/0061-console-mobile-tablet-and-scanner-tablet.md) | D-19 |
| ADR-0062 | [미정 항목 추천 적용](../../adr/0062-open-items-delegated-decisions.md) | 분야 편 4 |
| ADR-0063 | [화면 개편 — 홈 구성, 공연 상세의 상세정보·관람 후기, 본인확인 흐름 등](../../adr/0063-screen-redesign-owner-feedback.md) | 분야 편 4 |
| ADR-0064 | [판매 종료는 공연 시작 24시간 전, 사전 셔플 공연도 그때까지 판다](../../adr/0064-sales-end-24h-before-start.md) | D-03 |
| ADR-0065 | [웹 프런트엔드 보안 보강 — ASVS V3 판정 뒤 정한 것](../../adr/0065-web-frontend-security-after-asvs-v3.md) | 분야 편 6 |
| ADR-0066 | [화면 피드백 12건 — 페이지별 보드, 후기 사진·신고, 문의 화면, 좌석맵 템플릿](../../adr/0066-screen-feedback-12-items.md) | D-11 |
| ADR-0067 | [관제 콘솔과 관측 도구의 역할 경계, 관측 백엔드는 재 보고 고른다](../../adr/0067-console-vs-observability-tools-and-measured-backend-choice.md) | D-19 |
| ADR-0068 | [관측 스택 선택 근거 — 대안 비교와 AWS 관리형(AMP·AMG) 추가](../../adr/0068-observability-stack-rationale-and-managed-alternatives.md) | D-19 |
| ADR-0069 | [관제 운영 원칙 대조와 보강 — 자동 제어의 자기 안전, 경보 관리, 넓은 이벤트](../../adr/0069-ops-control-principles-audit-self-safety-alert-hygiene-wide-events.md) | D-17 |
| ADR-0070 | [장애 대응 지침 대조와 보강 — 재시작 전 진단 증거, 프로브, 시간 초과 기본값, 처리량 급감 경보, 장시간 시험](../../adr/0070-incident-response-evidence-probes-timeouts-throughput-soak.md) | 분야 편 22 |
| ADR-0071 | [Flink 설계 검증과 구체화 — 실시간 표 덮어쓰기, 빈 파티션과 심장 박동, 봇 대기 중 재평가, 지표 출처 표, 실행 기반](../../adr/0071-flink-design-verification-rt-upsert-heartbeat-bot-reassess.md) | D-28 |
| ADR-0072 | [Flink 상세 설계 — 연산자·상태, 설정값, 표 정의, 용량, 실패 처리, 배포·시험, 운영](../../adr/0072-flink-detailed-design-operators-config-capacity-operations.md) | D-28 |
| ADR-0073 | [3차 전수 정합성 점검의 추천 적용 — 결제·셔플·경보 빈칸, 관제 숫자 정의, 상태 값, 개인정보 항목](../../adr/0073-third-consistency-audit-delegated-decisions.md) | 분야 편 23 |
| ADR-0074 | [코드 저장소는 git flow 가지 규칙을 따른다 — 트렁크 기반에서 바꿈, 가지 종류·병합 방식·릴리스와 핫픽스·같은 산출물 승격·버전과 태그·강제 장치](../../adr/0074-git-flow-branching-release-and-hotfix.md) | 분야 편 20 |
| ADR-0075 | [감사 기록을 피켓 밖에서도 확인하게 한다 — 서명한 머클 체크포인트를 공개 타임스탬프(OpenTimestamps·비트코인)에 고정해 게시하고, 누구나 돌리는 …](../../adr/0075-public-audit-anchor-signed-merkle-checkpoints.md) | D-21 |
| ADR-0076 | [관측 아키텍처를 레퍼런스와 대조해 보강한다 — 수집기 2단 구성, 지표는 Prometheus가 긁기, 수집 대상 목록, 브라우저 수집 경로, 이상 …](../../adr/0076-observability-reference-alignment-collector-tiers.md) | D-19 |
| ADR-0077 | [관측 책 대조로 보강한다 — SLO 기준값 칸 경계, 관측 저장소 쓰기 경로와 관측 전용 Kafka, 지표 원본 90일·5분 집계 13개월, 보호 조치 …](../../adr/0077-observability-book-review-buckets-storage-retention.md) | D-16 |
| ADR-0078 | [AIOps 관점으로 보강한다 — 수요 예측과 사후 대조, 자동 조치의 끝내는 조건, 운영 명령 주석·서비스 지도, 원인 유형, 경보 위생 보고, …](../../adr/0078-aiops-review-demand-forecast-action-exits-correlation.md) | D-17 |
| ADR-0079 | [프론트엔드를 RADIO 틀로 상세 설계한다 — 대기실 경량 페이지, 브라우저 저장소 규칙, 구매 세션 키 보관, 결제창 이동 통일, 실시간 채널 계약, 관제 …](../../adr/0079-frontend-radio-detailed-design.md) | D-32 |
| ADR-0080 | [포렌식 리플레이를 두 단계로 줄여 넣는다 — 1단계 합성 데이터 브라우저 데모, 2단계 운영 연결은 출시 뒤 선택](../../adr/0080-forensic-replay-synthetic-demo-first.md) | 분야 편 17 |
| ADR-0081 | [REST 설계 기준을 API 규칙으로 들이고, 기준에 어긋난 경로 64개 작업을 바꾼다 — 명사 경로, 복수 컬렉션, 2단계 깊이, 한 오류 형식](../../adr/0081-rest-api-design-criteria-audit.md) | 분야 편 7 |
| ADR-0082 | [서비스 메시는 Istio 앰비언트로 정하고, 메시와 앱의 일을 나누며, 포트폴리오 실행은 메시 없이 라이브러리 기본 기능과 정책으로 메운다](../../adr/0082-istio-ambient-mesh-app-boundary-meshless-portfolio-runs.md) | D-13 |
| ADR-0083 | [관계형 원장 DB는 PostgreSQL을 유지하고(MySQL 비교), 파티션 표의 키 규칙·트랜잭션 범위 설정·교차 리전 복제본의 빈칸을 채운다](../../adr/0083-keep-postgresql-partition-keys-transaction-scoped-settings-global-replica.md) | D-23 |
| ADR-0084 | [문서를 받는 사람별로 보강한다 — Git 저장소, arc42 안내, 인프라·관제 인수 문서, 계약 파일 초안(proto·Avro), 경영진 요약](../../adr/0084-docs-per-receiver-git-handover-contract-drafts-arc42.md) | 분야 편 23 |
| ADR-0085 | [새 결제 일시 정지 동안 결제 접수 전 홀드의 남은 시간을 멈춘다](../../adr/0085-freeze-unaccepted-holds-during-new-payment-pause.md) | 분야 편 10 |
| ADR-0086 | [쿼리·인덱스 규칙과 실행 계획 진단을 정하고, 데이터 설계 패턴 점검에서 찾은 빈칸을 채운다](../../adr/0086-query-index-rules-plan-diagnostics-data-pattern-gaps.md) | D-23 |
| ADR-0087 | [4차 전수 정합성 점검의 추천 적용 — 계약 예외, 데이터 보존, 세션·상태 규칙, ASVS 요약 통일](../../adr/0087-fourth-consistency-audit-recommended-decisions.md) | 분야 편 23 |
| ADR-0088 | [4차 전수 정합성 점검 3부의 추천 적용 — 병합 차단·재인증·인증 기록, 바뀌지 않는 외부 키, 월렛 QR 무늬](../../adr/0088-fourth-consistency-audit-part3-recommended-decisions.md) | 분야 편 23 |
| ADR-0089 | [4차 점검에서 남긴 값 정하기 — 요청 한도, 시간 초과, 의존성 고정, 관리 도구 접속, 대사, 환급 계좌, 접속기록, 데이터 분류, 비밀 목록, heat …](../../adr/0089-leftover-values-senior-engineer-decisions.md) | 분야 편 23 |
| ADR-0090 | [arc42 안내 문서를 없애고 내용을 제자리로 옮긴다 — C4 3단계 그림은 architecture §3.3, 대응표는 00-summary §2.1, 남은 …](../../adr/0090-dissolve-arc42-guide-into-canon.md) | 분야 편 23 |
| ADR-0091 | [콘솔이 켜져 있는 동안의 성능을 정한다 — 화면별로 늦게 싣기, 안 보이는 위젯의 구독 멈춤, Canvas 그래프와 보관 상한, 장시간 시험](../../adr/0091-console-runtime-performance-lazy-loading-subscriptions-charts.md) | 분야 편 6 |
| ADR-0092 | [전역 클라이언트 상태 도구를 Zustand 하나로 줄인다 — 파트너 에디터는 정규화한 문서 저장소, 관제는 호스트 저장소와 원격마다 저장소, 원격에는 읽기 전용](../../adr/0092-single-client-state-library-zustand.md) | D-33 |
| ADR-0093 | [공연(회차 묶음)을 데이터에 정식으로 두고 공연장·아티스트를 따로 관리한다 — 판매 승인·카드·찜·후기 보기·랭킹은 공연 단위, 대기열·좌석·주문·정산은 …](../../adr/0093-production-entity-place-artist-units.md) | 분야 편 3 |
| ADR-0094 | [검색을 다시 설계한다 — 입력 중 후보는 '자동완성', 결과는 DB 읽기 모델, 자동완성은 서버 메모리 사전, 검색 엔진은 검색 포트 뒤에 두고 바꿀 조건을 …](../../adr/0094-search-redesign-autocomplete-read-model-search-port.md) | 분야 편 15 |
| ADR-0095 | [판매 일시정지는 commander 한 명이 바로 걸고 재개만 두 사람이 확인한다 — 2인 승인 시연은 데모 승인자 계정과 데모 막대로 한다](../../adr/0095-sale-pause-single-commander-and-two-person-approval-demo.md) | D-21 |
| ADR-0096 | [핵심 증거의 실험을 다시 짠다 — 진입 용량은 설계 식으로 보고 USL은 보조로, 서비스 분리 효과는 세 구성으로, v1 합격은 목표 절대값으로 판정한다](../../adr/0096-evidence-design-entry-capacity-split-comparison-v0-baseline.md) | D-29 |
| ADR-0097 | [학습 지도 부록을 설계 근거로 쓰지 않고 없앤다 — 기술을 고른 이유와 일부러 쓰지 않은 기술은 정본에 두고, OWASP Top 10 대응 표는 …](../../adr/0097-remove-learning-map-appendix-rationale-in-canon.md) | 분야 편 23 |
| ADR-0098 | [원문 설계서(archive/)를 지우고 git 태그 `archive-original`로만 남긴다 — 원문은 판단 근거로 쓰지 않는다](../../adr/0098-remove-archive-original-design-doc-keep-git-tag.md) | 분야 편 23 |
| ADR-0099 | [Flink를 빼고 TypeScript 스트림 작업자와 ClickHouse 조회 시점 집계로 바꾼다 — 관제 실시간 표, 원본 적재, 봇 대기 중 재평가](../../adr/0099-drop-flink-typescript-stream-workers-read-time-aggregation.md) | D-28 |
| ADR-0100 | [관제 콘솔 통신을 REST와 SSE 둘로 줄이고, 파트너 콘솔의 tRPC를 빼며, Module Federation은 한 앱 기준선과 견주는 쇼케이스로 남긴다](../../adr/0100-console-rest-sse-drop-trpc-module-federation-showcase-baseline.md) | D-07 |
| ADR-0101 | [상품 정의를 MongoDB에서 PostgreSQL `product` 표(JSONB 속성)로 옮기고 MongoDB를 운영 설계에서 뺀다](../../adr/0101-product-catalog-postgres-jsonb-drop-mongodb.md) | D-25 |
| ADR-0102 | [제어 평면의 '독립'을 실제 의존에 맞춘다 — 제어 명령은 웨이포인트 없는 제어 전용 gRPC로, 관제 전용 노드 풀과 ops 전용 Aurora를 두고, …](../../adr/0102-control-plane-direct-grpc-dedicated-pool-ops-db-audit-chain-worker-break-glass.md) | D-18 |
| ADR-0103 | [제어는 메시지가 아니라 상태다 — 판매 일시정지·운영 설정·종료 세션 목록을 새로 뜬 파드도 받게 한다](../../adr/0103-control-as-state-startup-sync-broadcast-topics-compacted-settings.md) | D-18 |
| ADR-0104 | [입장 제어 루프는 '오는 중'과 '곧 입장 대기'를 빼고 serving을 올리고, 곧 입장 대기자는 번호 순으로 들인다](../../adr/0104-admission-loop-in-flight-and-ordered-soon-queue.md) | D-05 |
| ADR-0105 | [결제사 장애로 멈춘 새 결제 진입을 확인 호출과 시험 재개로 다시 열고, commander가 손으로 풀 길을 둔다](../../adr/0105-payment-entry-pause-probe-trial-reopen-manual-release.md) | D-09 |
| ADR-0106 | [결제 승인 뒤 발권은 되돌리지 않고 앞으로 다시 한다 — 발권 재시도 큐와 발권 기한, NFR-006 문구](../../adr/0106-forward-recovery-after-payment-approval-ticket-issue-retry.md) | D-08 |
| ADR-0107 | [결제하지 않은 주문을 만료로 끝낸다 — 티켓 주문 EXPIRED와 굿즈 재고 예약 유효 시간](../../adr/0107-expire-unpaid-orders-ticket-expired-merch-stock-reservation.md) | 분야 편 11 |
| ADR-0108 | [포트원 콘솔로 한 사람이 돈을 내보내는 길은 사후 대사로 잡는다 — 출금 대사, 파트너 계좌 대조, 잔액 대조, 콘솔 계정 규칙](../../adr/0108-portone-console-payout-reconciliation-and-account-rules.md) | D-30 |
| ADR-0109 | [알림·파트너 웹훅 발송 작업을 BullMQ(캐시 Redis)에서 core DB 원장으로 옮기고, 세션·캐시 Redis의 키를 유실 등급으로 나눠 메모리 정리 …](../../adr/0109-delivery-jobs-in-postgres-drop-bullmq-cache-redis-key-classes-noeviction.md) | D-24 |
| ADR-0110 | [대기 반영(NFR-002)과 좌석 전파(NFR-004)의 지연 예산을 단계별로 나누고 설계를 맞춘다 — 입장 임박 구간은 캐시 만료를 생성 시각에 맞추고 …](../../adr/0110-latency-budgets-nfr002-nfr004-aligned-expiry-100ms-batches-ms-clock.md) | D-01 |
| ADR-0111 | [서버가 그린 화면의 SEED 스타일 속성을 화면 CSP에서 받는다 — `style-src-attr 'unsafe-inline'`만 더하고 요소·스크립트 …](../../adr/0111-csp-style-src-attr-for-server-rendered-seed-style-props.md) | D-34 |
| ADR-0112 | [사람 오탐 판정의 단위를 사람으로 한다 — 판정 세션은 1인 1세션이고, 나머지 세션은 층별 참고와 사람 안 상관에만 쓴다](../../adr/0112-human-false-positive-sample-one-session-per-person.md) | D-04 |
| ADR-0113 | [주문은 '상태 + 덧붙이기 이력 + Outbox'로 두고, 이벤트 소싱은 운영 명령 기록에만 쓰며, CQRS라는 이름은 쓰지 않는다](../../adr/0113-order-state-with-append-only-history-event-sourcing-only-for-ops-commands.md) | D-10 |
| ADR-0114 | [주문·결제·티켓과 그 자식 표는 파티션하지 않고, 보존 기한이 지난 행은 정비 잡이 나눠 지운다 — ADR-0028 결정 3 다시 보기](../../adr/0114-no-monthly-partitions-for-order-payment-ticket-batched-retention-delete.md) | D-23 |
| ADR-0115 | [분석 아카이브는 Iceberg 표 대신 회차별 Parquet 파일로 S3에 두고, ClickHouse `s3()`로 읽는다 — ADR-0052 결정 2의 …](../../adr/0115-analytics-archive-per-event-parquet-files-read-with-clickhouse-s3.md) | D-26 |
| ADR-0116 | [Outbox 릴레이를 모든 환경에서 폴링 릴레이 하나로 정하고 Debezium(Kafka Connect)을 빼며, PgBouncer·Schema …](../../adr/0116-single-polling-outbox-relay-drop-debezium-place-pgbouncer-schema-registry.md) | D-10 |
| ADR-0117 | [헤지 요청을 쓰지 않는다 — 좌석 스냅샷 재요청은 시간 초과와 브라우저의 `Retry-After` 재요청으로 처리한다](../../adr/0117-no-hedged-requests-snapshot-timeout-and-browser-retry.md) | D-15 |
| ADR-0118 | [대기열 정렬은 두 설정(로비 셔플·오픈 직후 묶음)으로 정한다 — 세 이름은 고지와 화면에만 남긴다](../../adr/0118-queue-ordering-two-settings-lobby-shuffle-open-batch.md) | D-03 |
| ADR-0119 | [로그인 구현을 다시 정한다 — 파트너 로그인은 게이트웨이를 거쳐 identity로, 소셜 로그인은 얇은 OIDC 클라이언트를 기본안으로 두고 Auth.js와 …](../../adr/0119-partner-login-via-gateway-thin-oidc-client-default.md) | D-14 |
| ADR-0120 | [장기 지표 저장소는 Mimir 고전 구조를 그대로 둔다 — Thanos와 저장량·부품·고가용성으로 견주고, 긴 창 계산과 5분 집계의 자리를 정한다](../../adr/0120-long-term-metrics-keep-mimir-classic-after-thanos-comparison.md) | D-19 |
| ADR-0121 | [좌석 Redis 장애 조치 동안 그 회차의 구매 요청을 잠시 미루고, PostgreSQL 비상 홀드 경로를 없앤다](../../adr/0121-seat-redis-failover-defer-purchase-drop-db-hold-path.md) | D-06 |
| ADR-0122 | [회차 판매 상태를 정한다 — 일시 매진과 매진을 나누고, purchase-svc가 판정하며, 좌석이 돌아오면 매진을 푼다](../../adr/0122-event-sale-status-all-held-sold-out-reopen.md) | 분야 편 9 |
| ADR-0123 | [판매 승인에 판매 중지를 둔다 — 승인한 공연을 2인 승인으로 내리고, 판매 재개나 회차 취소로 넘긴다](../../adr/0123-sale-review-suspended-takedown-resume-or-cancel.md) | 분야 편 12 |
| ADR-0124 | [구매 세션 소지 증명은 막는 피해를 표로 따지고, 남길지는 탈취 재현 시험(S-T16)으로 정한다](../../adr/0124-purchase-session-proof-threat-table-theft-test-revert-condition.md) | 분야 편 10 |
| ADR-0125 | [진입 경로는 머리 표본으로 줄이고, 꼬리 표본 수집기의 크기를 피크로 정하며, 로그와 추적이 같은 문턱으로 표본을 고른다](../../adr/0125-entry-path-head-sampling-collector-sizing-shared-sample-threshold.md) | D-19 |
| ADR-0126 | [에러 버짓 연동 감축은 입장 목표가 부하를 정하는 여정에만 건다](../../adr/0126-error-budget-reduction-only-for-admission-bound-journeys.md) | D-20 |
| ADR-0127 | [기술 검토 높음 항목의 문서 수정 묶음 — 관측 간격·28일 버짓·결제사 대기·pid 키·금액 칸·법정 접속기록·날짜별 판매·검색 정규화·MSK IAM·WCAG](../../adr/0127-tech-review-high-doc-fixes-intervals-budget-keys-logs-search.md) | D-20 |
| ADR-0128 | [기술 검토 중간 항목의 문서 수정 묶음 1 — 범위·일정·증거와 기술 선택](../../adr/0128-tech-review-medium-doc-fixes-scope-evidence-tech-choices.md) | 분야 편 14 |
| ADR-0129 | [기술 검토 중간 항목의 문서 수정 묶음 2 — 대기열·입장 제어·좌석·결제·정산](../../adr/0129-tech-review-medium-doc-fixes-queue-seat-payment-settlement.md) | 분야 편 23 |
| ADR-0130 | [기술 검토 중간 항목의 문서 수정 묶음 3 — 계정·보안·공급망·개인정보](../../adr/0130-tech-review-medium-doc-fixes-accounts-security-privacy.md) | D-22 |
| ADR-0131 | [기술 검토 중간 항목의 문서 수정 묶음 4 — 관측·관제·데이터 계약·스트림](../../adr/0131-tech-review-medium-doc-fixes-observability-contracts-streams.md) | D-27 |
| ADR-0132 | [기술 검토 중간 항목의 문서 수정 묶음 5 — 프론트엔드·디자인·기획·정책·guide](../../adr/0132-tech-review-medium-doc-fixes-frontend-planning-guide.md) | 분야 편 23 |
| ADR-0133 | [기술 검토 낮음 항목의 문서 수정 묶음 1 — 범위·아키텍처·인프라·DevOps·API 계약](../../adr/0133-tech-review-low-doc-fixes-architecture-infra-devops-api.md) | D-07 |
| ADR-0134 | [기술 검토 낮음 항목의 문서 수정 묶음 2 — 데이터·보안·스트림·관측·대기열·좌석·결제·봇](../../adr/0134-tech-review-low-doc-fixes-data-streams-observability-hotpath.md) | 분야 편 23 |
| ADR-0135 | [기술 검토 낮음 항목의 문서 수정 묶음 3 — 현장 입장·계정·정산·환불·프론트엔드·화면](../../adr/0135-tech-review-low-doc-fixes-gate-accounts-settlement-frontend.md) | D-22 |
| ADR-0136 | [기술 검토 낮음 항목의 문서 수정 묶음 4 — 기획·정책·용어·guide](../../adr/0136-tech-review-low-doc-fixes-planning-policy-guide.md) | 분야 편 23 |
| ADR-0137 | [기술 검토 낮음 항목의 문서 수정 묶음 5 — ADR 0001~0094의 낡은 문장과 상태 줄](../../adr/0137-tech-review-low-doc-fixes-adr-0001-0094-status-lines.md) | 분야 편 23 |
| ADR-0138 | [문서 그림은 mermaid로 두고, 리더기를 mermaid 12(ELK 배치)로 올리며, 줄여 그린 그림과 전이 표로 선 겹침을 줄인다](../../adr/0138-mermaid-elk-layout-diagram-rules-transition-tables.md) | 분야 편 23 |
| ADR-0139 | [개인정보 국외 이전 목록을 정본으로 두고, 지점마다 근거와 줄이는 방법을 정한다](../../adr/0139-personal-data-cross-border-transfer-register.md) | 분야 편 21 |
| ADR-0140 | [결제 결과 사건이 늦으면 purchase-svc가 직접 묻는다(밀기와 당기기)](../../adr/0140-payment-result-pull-fallback-when-kafka-is-late.md) | D-08 |
| ADR-0141 | [MSK 클러스터 설정·브로커 수·Kafka 판·브로커 경보·도쿄 재구축을 정한다](../../adr/0141-msk-cluster-settings-brokers-version-alerts-dr-rebuild.md) | D-16 |
| ADR-0142 | [서비스 소비자는 파티션 안에서 업무 키 단위로 동시에 처리하고, 처리 못 하는 사건은 보류 표로 옮기며, Kafka 클라이언트 필수 설정을 검사한다](../../adr/0142-consumer-key-concurrency-held-events-client-required-settings.md) | D-16 |
| ADR-0143 | [설정형 운영 명령의 전파 — 대체 결제사 전환은 제어 gRPC로 보내고, 나머지는 적용한 판 번호로 확인하며, 제어 사건은 Outbox로 낸다](../../adr/0143-settings-commands-pg-switch-over-grpc-applied-version-outbox.md) | D-18 |
| ADR-0144 | [엣지·부하 분산의 공유 운명을 줄이고 장애 대응을 정한다 — 관제 원본 NLB 분리, AZ 여유와 영역 빼기, CloudFront 단계 배포, DNS·인증서](../../adr/0144-edge-load-balancer-shared-fate-separation-and-failure-response.md) | D-01 |
| ADR-0145 | [상위 설계와 하위 문서 대조에서 나온 API 계약 보완](../../adr/0145-api-contract-gaps-logout-scanner-version-telemetry-labels.md) | 분야 편 7 |
| ADR-0146 | [상위 설계와 하위 문서 대조에서 나온 데이터·보존 보완](../../adr/0146-data-retention-gaps-idempotency-records-log-retention.md) | 분야 편 21 |
| ADR-0147 | [상위 설계와 하위 문서 대조에서 나온 보안·품질 문서 보완](../../adr/0147-security-quality-doc-gaps-human-access-boundary-quality-rows.md) | 분야 편 21 |
| ADR-0148 | [미뤄 둔 내부 gRPC 계약 초안(스캐너 기기 관리, 계정 병합 사전 확인, 관제의 CS·카탈로그 반영, 이미지 처리)](../../adr/0148-deferred-internal-grpc-contract-drafts.md) | 분야 편 7 |
| ADR-0149 | [운영 명령 감사 기록의 사람 칸은 가명 참조와 역할로 적고, 관리 계정 대응은 3년 뒤 지운다](../../adr/0149-command-audit-actor-pseudonym-reference-and-3-year-mapping.md) | 분야 편 21 |
| ADR-0150 | [이벤트 스키마에서 늘 값이 있는 칸은 필수로 하고, 사건 종류에 따라 있는 칸만 빈 값을 허용한다](../../adr/0150-event-schema-required-fields-always-present.md) | 분야 편 7 |
| ADR-0151 | [품질 목표 다섯의 순서를 정하고, NFR마다 품질 시나리오를 두며, 위험에 대응 뒤 등급을 매기고 기술 부채를 따로 적는다](../../adr/0151-quality-goal-order-scenarios-risk-grades-tech-debt.md) | 분야 편 2 |
| ADR-0152 | [2인 승인 대기를 온콜 앱 푸시로도 알리고, 리전 장애 대비 두 가지와 Slack 저장 위치를 정하며, 이미 정한 두 항목을 닫는다](../../adr/0152-ops-bundle-approval-paging-region-dr-slack-residency.md) | D-27 |
| ADR-0153 | [설계 문서는 실제 값 없이 공개하고, 클릭 시연은 만들지 않으며, 회차 상세는 저마다 정규 주소를 두고, 둘러보기 페이지는 출시 뒤 정한다](../../adr/0153-public-docs-scope-no-click-demo-session-canonical-browse-pages.md) | 분야 편 23 |
| ADR-0154 | [미룬 문서 가운데 지금 쓸 것을 가르고, 카프카 재인증은 선택 보정에서 확인하며, 네트워크 큐는 튜닝하지 않고 측정 무효 규칙만 두고, 사라진 용어 풀이를 …](../../adr/0154-deferred-docs-timing-msk-iam-calibration-no-network-queue-tuning-glosses.md) | 분야 편 23 |
| ADR-0155 | [오픈 알림은 세 단계로 나눠 로비가 열린 동안 흩어 보내고, 대량 발송은 조각 원장으로 하며, 웹 푸시 구독·수신 거부·파트너 웹훅의 규칙을 정한다](../../adr/0155-notify-three-stage-open-alert-chunked-broadcast-webhook-rules.md) | 분야 편 15 |
| ADR-0156 | [봇 탐지는 대기열 경로에서 막지 않고 '통과'나 '추가 확인'만 내며, 점수기 여섯을 모두 돌리고, 장애 때는 두 층으로 축소 운영하고, 이의 제기 경로를 정한다](../../adr/0156-bot-defense-detail-allow-or-challenge-two-layer-degraded-appeal-path.md) | D-04 |
| ADR-0157 | [관리 계정 로그인에 줄지 않는 실패 누계와 출발지 단위 계수를 두고, 금칙어는 비밀번호 전체로 대조하며, 권한은 데이터·칸 단위 규칙과 토큰 역할로 검사한다](../../adr/0157-auth-controls-cumulative-failure-cap-context-blocklist-authz-data-field-rules.md) | 분야 편 8 |
| ADR-0158 | [내부 관리계획은 설계본으로 쓰고 사람 칸을 채워 승인한 날부터 시행하며, 접속기록 점검은 바뀐 고시에 따라 계획이 정한 주기(월 1회)로 한다](../../adr/0158-internal-privacy-management-plan-design-copy-and-access-log-review-basis.md) | 분야 편 21 |
| ADR-0159 | [좌석·관제 보안 추적 표를 판정하며 찾은 빈틈을 막는다 — 입장 토큰의 회차 묶기, 자기 홀드만, 서버의 좌석 확인, 구독 상한, 가져오기 파일과 관제 …](../../adr/0159-seat-and-control-asvs-gaps-event-binding-own-hold-import-and-console-rules.md) | 분야 편 21 |
| ADR-0160 | [굿즈 주문 요청 본문은 수령 방식으로 갈리고 판매자 제공 동의를 고지 문안 판과 함께 받으며, 서비스 넷의 C4 3단계 구성 요소를 정한다](../../adr/0160-shop-order-request-body-consent-version-and-c4-component-names.md) | 분야 편 7 |
| ADR-0161 | [로비 참가 버튼을 기기마다 0~60초 사이에 열고, 방금 놓은 좌석은 30초 동안 다시 잡지 못하며, 예매 제한은 입장 확정과 주문 생성에서 막고, 좌석맵 …](../../adr/0161-lobby-join-spread-rehold-cooldown-booking-restriction-seatmap-worker.md) | 분야 편 10 |
| ADR-0162 | [수사기관 제공 자료는 commander 승인 뒤에만 추출·제출하고, 1인 기간 자기 점검은 시연에서만 허용하며, 만료 차단은 따로 뗀 작업이 거두고, 정산 …](../../adr/0162-data-request-commander-approval-demo-self-review-waf-expirer-settlement-views.md) | 분야 편 21 |
| ADR-0163 | [관리 계정 관리 API를 ops-svc를 거쳐 identity-svc가 처리하게 정하고, 스캐너 승인 화면의 파트너 이름은 회차 공개 요약에서 읽는다](../../adr/0163-admin-account-management-api-and-public-event-summary-seller-name.md) | 분야 편 8 |
| ADR-0164 | [openapi 작업마다 허용 역할을 적고 점검 도구가 검사하며, 링크·위치 표시와 차단 조건 목록을 검사하고, 캔버스는 아티팩트를 직접 고치며, 소명은 고객 …](../../adr/0164-allowed-roles-on-every-operation-link-and-blocker-checks-canvas-direct-edit.md) | 분야 편 7 |
| ADR-0165 | [저장소를 14개에서 4개로 줄인다 — 모노레포 `peaket`과 GitOps·조직 공용 워크플로·비공개 부하 시험](../../adr/0165-four-repositories-monorepo-gitops-shared-workflows-private-loadtest.md) | D-31 |
| ADR-0166 | [5차 정합성 점검(구현 전 마지막 점검)에서 정본끼리 갈린 곳을 정한다](../../adr/0166-fifth-consistency-audit-recommended-details.md) | 분야 편 23 |
| ADR-0167 | [코드는 OpenSpec 사이클로 만든다 — Verify 뒤 Claude in Chrome 브라우저 확인, E2E는 따로](../../adr/0167-spec-driven-cycle-openspec-browser-check-after-verify.md) | 분야 편 23 |
| ADR-0168 | [문서를 `docs/` 한 폴더로 모은다 — 코드가 중심이 되는 저장소](../../adr/0168-collect-documents-under-docs-folder.md) | 분야 편 23 |
| ADR-0169 | [저장소를 공개 모노레포 하나와 비공개 봇 저장소 하나로 줄인다 — 포트폴리오에 맞춘 구성](../../adr/0169-one-public-monorepo-and-private-bot-repository.md) | D-31 |
| ADR-0170 | [화면 퍼블리싱을 기능 구현보다 먼저 한다 — 목업 데이터로 69개 화면을 그리고 연결은 원래 단계에서](../../adr/0170-publish-screens-before-functional-build.md) | 분야 편 23 |
| ADR-0171 | [사후 포렌식을 출시 범위에 넣는다 — 조사·연구 두 갈래, 사람이 결정하는 사후 조치, 묶음 분석에 필요한 수집 보강](../../adr/0171-post-sale-forensics-in-launch-scope.md) | 분야 편 17 |
| ADR-0172 | [역할과 테넌트를 토큰에 싣지 않고 요청마다 판정한다](../../adr/0172-judge-roles-per-request-not-in-tokens.md) | D-14 |
| ADR-0173 | [사후 포렌식의 법률 확인 30~37번을 자체 법률 조사로 검토하고 설계에 반영한다](../../adr/0173-post-sale-forensics-self-legal-review.md) | 분야 편 17 |
| ADR-0174 | [판정용 사람을 모으지 않는다 — 출시 전 사람 오탐은 공개된 실제 사람 기록으로 재고, 실제 사람 기준은 출시 뒤 그림자 실행과 R2 표본 검토로 확인한다](../../adr/0174-human-false-positive-public-data-and-post-launch.md) | D-04 |
| ADR-0175 | [설계를 처음부터 쌓아 이해하는 해설서를 `docs/walkthrough/`에 새로 둔다 — 배우는 순서로, 한 걸음에 새 문제 하나씩](../../adr/0175-design-walkthrough-docs.md) | 분야 편 23 |
| ADR-0176 | [기반 PoC 판정(wbs 0.5.1) — Redis 한 키는 묶음 없이 `INCR`, Redis 클라이언트는 판정 보류(추천 node-redis), 좌석 …](../../adr/0176-foundation-poc-results.md) | D-29 |
| ADR-0177 | [설계 해설서를 면접관 앞에서 설명할 수 있게 다시 짠다 — 시스템 디자인 면접 순서의 '한 판 문서'를 뼈대로 두고, 분야 편·결정 카드·DB 설계 편·현황 …](../../adr/0177-walkthrough-explain-in-interview.md) | 분야 편 23 |
| ADR-0178 | [OpenSpec을 빼고 정본을 명세로 읽어 개발한다](../../adr/0178-drop-openspec-develop-from-canon.md) | 분야 편 23 |
| ADR-0179 | [진입 ②(회차 슬롯 번호)를 파드별 2ms 묶음 Lua 한 번으로 한다 — ADR-0176 결정 1을 바꿈](../../adr/0179-entry-number-per-pod-batch.md) | D-02 |
| ADR-0180 | [실패 목록 셋(경합·외부 호출·자원 한도)을 정본 표로 두고, 기능을 더할 때 데이터 구조보다 먼저 줄을 쓴다](../../adr/0180-three-failure-lists-contention-external-calls-resource-limits.md) | 분야 편 22 |
| ADR-0181 | [대기열 Redis 장애 전환 뒤 RB-05가 끝날 때까지 번호를 내지 않는다 — 세대 키로 알아채고 진입 파드가 RB-05를 돈다](../../adr/0181-queue-failover-pause-numbers-until-rb05.md) | D-02 |
| ADR-0182 | [admission-ctrl 리더와 serving 루프의 첫 구현 — Lease 세대, 회차 목록, 펜싱 Lua, 첫 전진 문, 묶음 닫기·게시 호출](../../adr/0182-admission-leader-loop-first-implementation.md) | D-05 |
| ADR-0183 | [입장 확정의 첫 구현 — 확인·1인 1순번 키·입장 Lua 세 단계, 지금 목표, 다시 시도 시간, 입장 토큰](../../adr/0183-admission-confirm-first-implementation.md) | DB 설계 편 14 |
| ADR-0184 | [대기열·입장 제어 명세를 구현에 맞추고 모델 기반 시험·이름 목록 검사·동작 기록 재생으로 잇는다](../../adr/0184-queue-spec-aligned-model-based-testing.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0185 | [NFR-002 입장 임박 대기자의 차례 반영 목표를 p99 3초로 바꾼다](../../adr/0185-nfr002-imminent-reflect-target-p99-3s.md) | D-01 |
| ADR-0186 | [RB-05의 건너뛰기가 붙어 있는 복제본에 닿은 것을 확인한 뒤에야 번호를 다시 낸다](../../adr/0186-rb05-resume-after-replication-confirm.md) | DB 설계 편 14 |
| ADR-0187 | [규칙 전수 검사를 검사 묶음별 CI 잡으로 나눈다](../../adr/0187-spec-check-ci-jobs-per-shard.md) | 이 표만 — 일하는 방법·검사 순서라 설계 설명에 필요 없음 |
| ADR-0188 | [운영 홀드·만료 Lua로 다시 잰 S-T27 — 한 샤드에 회차 다섯을 몰면 샤드 CPU 기준을 넘으므로 큰 회차 배치 규칙을 필수로 하고, 홀드 Lua …](../../adr/0188-st27-prod-lua-remeasure-placement-required.md) | D-06 |
| ADR-0189 | [남은 단계를 한 줄 대신 구간 넷 × 갈래 셋으로 한다 — 임계 경로는 루프가 맡고, 결과를 남기는 측정은 구간 끝 측정 창에 모은다](../../adr/0189-execution-order-segments-and-lanes.md) | 분야 편 23 |
| ADR-0190 | [단계 하나의 값을 줄인다 — 단계 안 기다림을 겹치고, 리뷰는 한 바퀴, 기록은 한 번만 쓰고, 작은 이웃 단계는 합친다](../../adr/0190-step-cost-waits-reviews-records.md) | 이 표만 — 일하는 방법·검사 순서라 설계 설명에 필요 없음 |
| ADR-0191 | [출처 증명이 빠진 판은 판 번호까지 콕 집어 예외로 받는다 — 지금은 semver 6.3.1 하나, SEED 둘은 스타일 부품을 붙일 때](../../adr/0191-trust-policy-exact-version-exceptions-seed-semver.md) | 이 표만 — 보안 규칙을 구현한 세부. 원칙은 보안 편에 있음 |
| ADR-0192 | [SEED React는 동작 부품으로 쓰고 모양은 캔버스 키트를 따른다 — 대화상자부터 바꾸고, 네이티브 입력은 그대로 둔다](../../adr/0192-seed-react-headless-behavior-canvas-kit-look.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0193 | [캐시 화면 CSP는 응답 때 인라인 스크립트 해시로 막는다 — Next.js 해시 방식(SRI)이 App Router 인라인 스크립트를 덮지 못해서](../../adr/0193-cached-screen-csp-response-time-inline-hashes.md) | D-32 |
| ADR-0194 | [계약 보강 ① — 모든 작업에 이름을 달고, 오류 이름 목록을 계약에 두며, 요청 본문은 닫고 응답은 연다](../../adr/0194-contract-operation-ids-problem-types-closed-requests.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0195 | [관리 계정 TOTP 시드 봉투 암호화는 KMS 데이터 키를 바로 쓴다 — 새 의존성 없이 같은 계정 결속을 얻어서](../../adr/0195-admin-totp-seed-envelope-direct-kms.md) | 이 표만 — 보안 규칙을 구현한 세부. 원칙은 보안 편에 있음 |
| ADR-0196 | [api-client는 계약에서 작업 서술 표를 만들고, orval 훅·MSW 처리기는 사용자 함수 하나로 같은 실행 정책을 거친다](../../adr/0196-api-client-generated-operations-orval-hooks-msw.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0197 | [부정 예매 운영자 취소는 purchase-svc FraudCancellationService로 부르고, 공제 없는 환급은 정산서 환급에 모두 넣는다 — …](../../adr/0197-fraud-cancellation-call-settlement-screen-contract-additions.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0198 | [공연 등록·회차 더하기·찜 API의 본문과 저장 규칙 — 판매 승인 뒤 더한 회차는 변경분에만 둔다](../../adr/0198-production-registration-event-add-wish-api.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0199 | [화면을 먼저 잇고 서버가 생기기 전에는 계약 모양의 가짜 API로 띄운다 — 홈 데이터 경로와 이미지 파생본 주소](../../adr/0199-screens-first-contract-mock-api-home-data-image-derivatives.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0200 | [공연 상세 계약은 회차 공개 요약(`GET /v1/events/{eventId}`)에 칸을 더해 만든다 — 상세 화면의 정적 부분과 개인·실시간 부분 나누기](../../adr/0200-event-detail-public-contract.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0201 | [캐시 화면의 404·410 상태 코드는 화면이 그린 상태 표시를 앞 서버가 읽어 맞추고, 공연 상세의 없는 회차는 proxy가 먼저 거른다](../../adr/0201-cached-screen-status-codes-front-server.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0202 | [로그인 여부·본인확인 상태는 팬 계정 요약 경로로 화면 스크립트가 받고, 로그인 경로의 실패는 로그인 화면 상태로 돌려보낸다](../../adr/0202-fan-account-summary-login-screen-states.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0203 | [가입 마무리(SCR-005)는 세 경로로 한다 — 가입 마무리·닉네임 확인·만 14세 미만 가입 취소](../../adr/0203-signup-completion-contract.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0204 | [서식 글 편집기(CMP-070)는 Lexical로 하고, 붙여넣은 HTML은 걷어 낸 뒤 해석 전용 Trusted Types 정책으로 해석한다](../../adr/0204-rich-text-editor-lexical.md) | 이 표만 — 보안 규칙을 구현한 세부. 원칙은 보안 편에 있음 |
| ADR-0205 | [2026-11-05 소유자 결정 다섯 — 흔한 비밀번호 목록, 패스키 확인 라이브러리, 같은 종류 로그인 수단 병합, 흡수 계정의 기기 행, 봇 시뮬레이터 미룸](../../adr/0205-owner-decisions-open19-23.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0206 | [관리 계정 패스키는 콘솔마다 따로 묶고, 재인증 두 단계에서 확인한 요소만 토큰에 싣는다](../../adr/0206-admin-passkey-step-up.md) | DB 설계 편 14 |
| ADR-0207 | [대기실 오픈 뒤 경로를 계약에 잇는 데 필요한 빈칸을 채운다](../../adr/0207-queue-room-after-open-wiring.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0208 | [대기실 로비 경로·여러 탭·차례 도래 유예·로그아웃을 잇는 데 필요한 빈칸을 채운다](../../adr/0208-queue-room-lobby-tabs-grace-logout.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0209 | [팬의 로그인한 기기는 기기마다 한 줄로 보이고, 로그인 수단이 바뀌면 다른 세션을 모두 끝낸다](../../adr/0209-fan-device-sessions.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0210 | [좌석 회차 세대는 좌석을 쓰는 Lua가 그 자리에서 올리고, 감시 반복이 조용한 회차를 받친다](../../adr/0210-seat-epoch-bump-in-write-lua.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0211 | [공연 상세에서 사전 검증 토큰을 받아 대기실로 넘기는 데 필요한 빈칸을 채운다](../../adr/0211-event-detail-preverify-entry.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0212 | [대기실의 자동 배정 희망 조건·차례 직전 직접 확인·차례 알림을 잇는 데 필요한 빈칸을 채운다](../../adr/0212-queue-room-auto-assign-turn-alert.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0213 | [예매 버튼·대기실의 예매 제한, 매진 화면의 취소표 알림, 앞 인원 숫자 굴림을 잇는 데 필요한 빈칸을 채우고 선예매·판매 정책 표시는 나눈다](../../adr/0213-booking-restriction-cancel-alert-roll.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0214 | [대기열은 회차 판매 상태를 Kafka로 받아 판 번호로 쓰고, 소비자의 보류 사건과 미룬 탈퇴 사건은 대기열 Redis에 둔다](../../adr/0214-queue-sale-state-consumers-redis-held.md) | DB 설계 편 14 |
| ADR-0215 | [로그인·재인증 화면의 form-action에 소셜 제공자 인가 출처를 넣는다](../../adr/0215-social-login-form-action-origins.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0216 | [대기실의 좌석 자원 미리 받기 규칙을 정하고, 세 엔진 검사와 QueuePanel 비교는 나눈다](../../adr/0216-queue-room-seat-preload-and-check-split.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0217 | [대기실 T=0 세 엔진 검사를 같은 출처 검사 틀과 가짜 API의 검사 기록으로 한다](../../adr/0217-queue-room-three-engine-t0-checks.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0218 | [대기실 여러 탭 세 엔진 검사를 한 브라우저 문맥의 탭 셋과 탭마다의 요청 세기로 한다](../../adr/0218-queue-room-multi-tab-three-engine-checks.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0219 | [엣지 매진 표시는 queue-svc가 판매 상태 사건마다 판 번호와 함께 맞추고, 대기 상태 파일의 남은 좌석 수는 판매 상태 사건의 다시 내기로 받는다](../../adr/0219-edge-sold-out-flag-port-and-queue-state-seat-counts.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0220 | [React 대기 패널(CMP-015 QueuePanel)을 대기실 셸과 같은 마크업·같은 CSS로 두고, 셸 화면 위에서 견준다](../../adr/0220-queue-panel-react-and-shell-visual-parity.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0221 | [좌석·결제·결과 화면(HOT-350)을 열셋으로 나누고, 구매 세션 서명기 핵심을 먼저 만든다](../../adr/0221-booking-flow-split-and-purchase-signer-core.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0222 | [갈래가 단계마다 develop을 원격에 푸시하고 CI를 기다리지 않는다](../../adr/0222-push-develop-each-step-no-ci-wait.md) | 이 표만 — 일하는 방법·검사 순서라 설계 설명에 필요 없음 |
| ADR-0223 | [도착 시각 쿠키는 시청자 요청 함수가 바로 응답해 주고, 진입 Degraded의 번호는 칸마다 Lua로 뗀다](../../adr/0223-arrival-cookie-degraded-slots-and-poll-hint.md) | D-02 |
| ADR-0224 | [좌석 화면을 실제 좌석맵 엔진에 잇고, 아직 잇지 않은 상태의 미리보기를 개발 서버에만 남긴다](../../adr/0224-seat-screen-real-seatmap-engine.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0225 | [좌석 고르기와 홀드를 예매 흐름 기계로 잇는다](../../adr/0225-seat-selection-and-hold-flow.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0226 | [AIMD·안전 한계·결제사 상한·합산 상한과 제어 입력 없음의 첫 구현](../../adr/0226-aimd-safety-limits-and-control-input-first-implementation.md) | D-05 |
| ADR-0227 | [접근성 좌석 목록은 Worker가 구역 자료까지 주고, DOM은 한 줄로 늘어놓는다](../../adr/0227-accessible-seat-list-messages-and-flat-tree.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0228 | [결제 화면은 결제창보다 먼저 주문을 만들고, 미리보기는 개발 서버에만 남긴다](../../adr/0228-checkout-order-creation-before-payment-window.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0229 | [결제창 복귀는 스크립트가 값을 읽어 지우고, 접수 사실만 탭 저장소에 둔다](../../adr/0229-payment-return-landing-and-acceptance.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0230 | [결제 결과는 기계가 정하고, 주문 조회가 생길 때까지 주문 ID를 예매번호로 보인다](../../adr/0230-payment-result-machine-and-screen.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0231 | [로비 참가 토큰, 커밋 공시, 로비 셔플 게시와 비콘 대기의 첫 구현](../../adr/0231-lobby-token-commit-publication-and-beacon-wait.md) | DB 설계 편 14 |
| ADR-0232 | [셔플 결과 파일의 객체 저장소, 머클 루트 먼저 공시, 시드 공개와 셔플 검증 정보](../../adr/0232-shuffle-result-object-store-root-first-seed-reveal-proof.md) | D-03 |
| ADR-0233 | [대기 취소·로비 참가 취소의 첫 구현과 사람 키의 대기표 해시](../../adr/0233-queue-leave-and-rejoin-first-implementation.md) | 분야 편 9 |
| ADR-0234 | [엣지 저장소의 매진 표시·진입 모드는 쓰기 전용 작은 함수가 쓴다](../../adr/0234-edge-store-write-only-function.md) | 분야 편 9 |
| ADR-0235 | [팬 계정 요약과 가입 마무리의 서버 구현, 그리고 세션이 끝난 까닭을 갱신 응답으로 알리는 길](../../adr/0235-fan-account-summary-session-ended-reason-signup-completion.md) | 분야 편 8 |
| ADR-0236 | [좌석맵은 마우스를 올린 좌석을 키워 보이고, 낮은 배율의 좌석 클릭은 확대로 답한다](../../adr/0236-seatmap-hover-and-low-zoom-click.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0237 | [화면 낭독기 수동 시험의 iOS VoiceOver 몫은 기기를 구할 때까지 미실행으로 남긴다](../../adr/0237-ios-voiceover-manual-run-left-unexecuted.md) | 분야 편 5 |
| ADR-0238 | [화면이 쓰는 나머지 경로의 계약 초안을 더한다 — 굿즈 결제는 굿즈 주문 아래에 두고, 인기 MD 대기열은 상품 ID를 쓴다](../../adr/0238-screen-contract-drafts-shop-payment-md-queue.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0239 | [셔플 시드의 KMS 봉인, drand 서명 검증, 운영 조립과 RB-35 런북 CLI](../../adr/0239-seed-kms-sealing-drand-bls-verification-and-rb35-cli.md) | D-03 |
| ADR-0240 | [좌석 연결은 Worker가 맡고, 핸드셰이크 거절은 HTTP로 다시 확인한다](../../adr/0240-seat-connection-in-worker-handshake-rejection-probe.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0241 | [core-svc의 파트너 경로를 전용 DB 사용자와 행 보안으로 막는다](../../adr/0241-core-svc-partner-row-security.md) | 분야 편 21 |
| ADR-0242 | [파트너의 아티스트·공연장 찾기는 공용 한글 규칙 패키지와 파드 메모리 목록으로 한다](../../adr/0242-partner-name-lookup-search-normalize-package.md) | 분야 편 15 |
| ADR-0243 | [도착 시각 칸 떼기에 시간 창 상한을 두고 RB-05 건너뛰기를 42만으로 올린다](../../adr/0243-arrival-carve-rate-window-and-rb05-skip.md) | D-02 |
| ADR-0244 | [공연 설명은 구조 문서와 글자판을 함께 저장하고, 전산망 항목은 파트너가 적는 두 칸만 받는다](../../adr/0244-production-description-doc-and-kopis-fields.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0245 | [공연 등록 위저드는 입력을 브라우저에 임시저장하고 판매 정책 단계에서 한 번에 등록한다](../../adr/0245-partner-wizard-local-draft-single-create.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0246 | [사람 오탐 사전 등록의 공개·비공개 경계를 나누고, 등록 해시를 측정 전에 저장소에 고정한다](../../adr/0246-human-fp-registration-public-private-boundary.md) | 이 표만 — 보안 규칙을 구현한 세부. 원칙은 보안 편에 있음 |
| ADR-0247 | [공연 설명 편집기를 위저드에 붙이고 공연 상세는 구조 문서를 그린다](../../adr/0247-description-editor-in-wizard-and-consumer-render.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0248 | [trust-svc 첫 위험 판정 구현의 경계(비공개 규칙 파일, 판정을 못 받을 때의 처리)](../../adr/0248-trust-svc-first-scoring-pipeline.md) | 분야 편 14 |
| ADR-0249 | [최초 방문 쿠키를 사전 검증 응답에서 주고, 판정 기록·행동 신호는 버퍼를 넘기면 버리며, 허니팟 경로는 설정으로 넣는다](../../adr/0249-first-visit-cookie-telemetry-sink-honeypot-gate.md) | DB 설계 편 14 |
| ADR-0250 | [새 결제 진입 정지의 commander 해제는 새 제어 종류와 `{pg}`로 정하고, 이 단계는 쓰임새까지만 만든다](../../adr/0250-payment-entry-pause-manual-release-contract.md) | 분야 편 16 |
| ADR-0251 | [기기 공유 수는 사람 확인 결과와 상관없이 세고, trust-svc의 기기 가명은 identity-svc와 같은 라벨 키 링으로 만든다](../../adr/0251-device-share-any-human-check-result-shared-label-key-ring.md) | 분야 편 14 |
| ADR-0252 | [해설서 맞추기를 구간마다 하지 않고 개발이 다 끝난 뒤 한 번에 한다](../../adr/0252-walkthrough-sync-after-development.md) | 이 표만 — 일하는 방법·검사 순서라 설계 설명에 필요 없음 |
| ADR-0253 | [결제창 창 메시지는 우리 코드가 받지 않고, 두 결제사 SDK는 좁은 창 인터페이스 뒤에서 동적으로 싣는다](../../adr/0253-payment-window-sdk-messages-and-loading.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0254 | [홀드 해제·연장·다시 읽기와 결제 정지 멈춤의 Lua·순서를 정한다](../../adr/0254-hold-release-extend-read-and-payment-pause-freeze.md) | 분야 편 10 |
| ADR-0255 | [같은 구매 세션의 409 `hold-already-ordered`는 주문 ID를 함께 돌려준다](../../adr/0255-hold-already-ordered-order-recovery.md) | 분야 편 10 |
| ADR-0256 | [단계 대신 기능 묶음으로 만들고, 완성 장부와 위험 등급으로 실패를 증명한다](../../adr/0256-feature-batches-completion-ledger-risk-grades.md) | 분야 편 23 |
| ADR-0257 | [공연 이미지 올리기 API와 좌석맵 가져오기 해석 작업을 만든다](../../adr/0257-production-images-api-seatmap-import-worker.md) | DB 설계 편 13 |
| ADR-0258 | [라벨 반영은 판을 두 번 견줘 한 번만 반영하고, 그림자 판은 규칙 파일의 둘째 판으로 두며, 기기 키 회전 이음은 판정 때 옮기고 이어 달기를 남긴다](../../adr/0258-label-apply-versioned-block-list-shadow-profile-device-key-bridge.md) | 분야 편 14 |
| ADR-0259 | [추가 검증 제출은 본인확인 재통과를 먼저 묻고, 이의 접수는 대기열 Redis에 처음 것만 둔 뒤 2초 안에 건 요청을 내며, 보안 검사 게이트는 외부 도구 …](../../adr/0259-verification-submit-appeal-first-implementation.md) | 분야 편 14 |
| ADR-0260 | [공연용 배치본 저장·가격 등급·팬 좌석맵 파일 게시를 한 저장 경로로 만들고, 오픈 뒤 도형 잠금을 그 경로에 둔다](../../adr/0260-production-layout-copy-price-tiers-fan-seatmap-file.md) | DB 설계 편 13 |
| ADR-0261 | [판매 정책 규칙은 공연 단위로 저장하고 한 평가 함수로 진입·홀드·공개 요약을 판정하며, 판매 자격 명단은 core-svc가 올리기·잠금·파기를 하고 사본은 …](../../adr/0261-sale-policy-rules-eligibility-lists-first-implementation.md) | DB 설계 편 13 |
| ADR-0262 | [증명 핵심 측정 앞에 측정 무대 단계(PRF-215)를 두고, 서비스 분리 효과 비교가 그 무대를 그대로 쓴다](../../adr/0262-proof-core-measurement-stage-before-prf220.md) | 이 표만 — 일하는 방법·검사 순서라 설계 설명에 필요 없음 |
| ADR-0263 | [외부 보안 검사 게이트는 gitleaks를 체크섬 고정 실행 파일로 CI에서만, CodeQL·Scorecard는 커밋 고정 액션으로, Trivy는 다이제스트 …](../../adr/0263-external-security-scan-tools-pinned-semgrep-replaced.md) | 분야 편 21 |
| ADR-0264 | [좌석맵 에디터는 Konva 편집 캔버스를 실제 저장 경로에 잇고 명시 저장으로 바꾸며, 템플릿·휠체어석·겹침·도형 밖 경고는 화면과 서버가 같은 검사기를 쓴다](../../adr/0264-seatmap-editor-konva-canvas-save-and-shared-checks.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0265 | [queue-svc의 판매 자격 대조는 로비를 오픈 시각으로, 진입을 지금으로 보고 번호를 내는 회차 슬롯 Lua 안에서 하며, 사본 표지가 없거나 설정이 …](../../adr/0265-queue-sale-eligibility-check-timing-copy-marker-admission-lists.md) | 분야 편 9 |
| ADR-0266 | [P3 시작 시각을 결제사 승인과 결과 모름 해소 가운데 늦은 쪽으로 바꾼다](../../adr/0266-p3-start-at-later-of-approval-and-unknown-resolution.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0267 | [기능 묶음을 웨이브로 묶어 비싼 검사를 웨이브 끝에 한 번 한다](../../adr/0267-wave-delivery-group-batches-expensive-gates-at-end.md) | 이 표만 — 일하는 방법·검사 순서라 설계 설명에 필요 없음 |
| ADR-0268 | [검색 읽기 모델 1차는 뷰로 두고, 순위·필터·0건 제안을 core-svc에서 한다](../../adr/0268-search-read-model-view-and-ranking-first-implementation.md) | 분야 편 15 |
| ADR-0269 | [K7 결제 확정은 20초 드레인 뒤 실제 시간으로 판정한다](../../adr/0269-k7-payment-drain-20s.md) | 이 표만 — 일하는 방법·검사 순서라 설계 설명에 필요 없음 |
| ADR-0270 | [계획·시험·구현·리뷰·검증을 서로 다른 에이전트가 맡고, 시험을 먼저 쓴다](../../adr/0270-independent-agents-per-role-test-first.md) | 분야 편 23 |
| ADR-0271 | [검색 읽기 모델을 정본대로 표로 바꾸고, 검색은 후보만 읽으며, 자동완성 사전은 판으로 증분 갱신한다](../../adr/0271-search-read-model-tables-incremental-dictionary.md) | 분야 편 15 |
| ADR-0272 | [공연 상세는 대기 상태 파일 구간 0으로 등급·회차 매진을 얹고, 팬별 판매 자격으로 선예매 안내와 이유 있는 비활성 버튼을 그리며, 대기실의 명단 밖 …](../../adr/0272-event-detail-sale-state-presale-eligibility.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0278 | [탈퇴 계정 후기는 파기하고 15분 뒤 한 번 더 정리하며, 파트너 명단 접속기록은 ops 감사 저장소로 옮긴다](../../adr/0278-withdrawn-review-purge-and-partner-access-log-to-ops-audit.md) | DB 설계 편 13 |
| ADR-0280 | [회차 취소 확정은 판매를 먼저 멈추고, 좌석을 다시 팔지 않으며, 늦게 끝난 주문까지 쓸어 담는다](../../adr/0280-event-cancellation-confirm-stops-sale-keeps-seats-sweeps-late-orders.md) | 분야 편 10 |
| ADR-0281 | [구현을 먼저 하고, 독립 시험 담당이 뒤에 시험을 쓴다](../../adr/0281-implementation-first-independent-tests.md) | 분야 편 23 |
| ADR-0282 | [진행 기록을 계획표에서 떼어 내고 체크를 실제에 맞춘다](../../adr/0282-separate-progress-records-from-plans.md) | 이 표만 — 일하는 방법·검사 순서라 설계 설명에 필요 없음 |
| ADR-0283 | [묶음의 부대 비용을 줄이고 잘 잡히는 검사를 꼭 한다](../../adr/0283-cut-batch-overhead-keep-high-yield-checks.md) | 분야 편 23 |
| ADR-0284 | [탈퇴 참여자는 identity-svc가 묻고, 미룬 탈퇴는 identity-svc의 다시 하기 고리가 끝낸다](../../adr/0284-withdrawal-participant-contract-and-deferred-finish.md) | 분야 편 8 |
| ADR-0285 | [메시 포트별 허용 정책과 메시 없는 실행의 NetworkPolicy를 한 원천에서 만든다](../../adr/0285-mesh-port-allow-source-generated-policies.md) | D-13 |
| ADR-0286 | [갈래를 셋에서 코드 영역별 다섯으로 늘리고(첫 바퀴 뒤 일곱까지), 합치기는 한 줄로 세운다](../../adr/0286-five-lanes-by-code-area-single-merge-queue.md) | 분야 편 23 |
| ADR-0287 | [게이트웨이 프록시의 Envoy 일꾼 수를 파드 CPU에 맞추고 그 무대에서 차단 상한의 k를 다시 잰다](../../adr/0287-gateway-proxy-workers-match-pod-cpu-remeasure-k.md) | D-15 |
| ADR-0288 | [입장 토큰 공개키 묶음은 queue-svc가 내고, gw-fan은 그 사본으로 공통 Lua에서 확인하며, purchase-svc는 주기로 읽는다](../../adr/0288-admission-token-jwks-gateway-lua-check-periodic-read.md) | D-13 |
| ADR-0293 | [팬 재인증 토큰에 받는 쪽 작업(`op`)을 싣고, 받는 서비스는 자기 작업의 토큰만 받는다](../../adr/0293-fan-reauth-token-bound-to-receiving-operation.md) | D-14 |
| ADR-0296 | [realtime-gw의 첫 구현은 입장 토큰을 스스로 확인하고, 구역 수는 좌석맵 판 파일에서 읽고, 묶음은 파드 하나의 100ms 박자로 보낸다](../../adr/0296-realtime-gw-first-build-own-token-check-section-count-from-layout-file.md) | D-07 |
| ADR-0297 | [realtime-gw의 구독 상태는 구독기 하나가 들고 물러서며 맞추고, 연결 수에 상한을 두며, 클라이언트 Ping은 받지 않는다](../../adr/0297-realtime-gw-review-fixes-subscription-owner-connection-caps-ping.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0298 | [realtime-gw의 전파 Degraded 자동 전환은 '박자 늦음'으로 파드를, 보내기 버퍼로 연결을 바꾼다](../../adr/0298-realtime-gw-degraded-switch-excess-wait-pod-window-connection-buffer.md) | D-07 |
| ADR-0299 | [굿즈 결제는 결제 원장에서 주문 종류로 가르고 회차 칸을 비운다](../../adr/0299-merch-payments-order-kind-nullable-event-id.md) | 분야 편 11 |
| ADR-0300 | [굿즈 주문·한정 재고·재고 예약의 첫 구현](../../adr/0300-merch-order-stock-reservation-first-implementation.md) | D-25 |
| ADR-0301 | [티켓 연동 부가 상품·수령 방식·미수령 자동 취소의 첫 구현](../../adr/0301-ticket-addons-fulfillment-unclaimed-auto-cancel.md) | 분야 편 12 |
| ADR-0303 | [우아한 종료는 공용 gRPC 서버와 종료 차례로 하고, 파드 진단 수집의 첫 구현 값을 정한다](../../adr/0303-graceful-shutdown-shared-grpc-server-pod-diagnose-defaults.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0313 | [택배 결제대금예치 결제의 첫 구현](../../adr/0313-merch-delivery-escrow-checkout.md) | 분야 편 12 |
| ADR-0314 | [굿즈 가상계좌 입금 대기의 첫 구현](../../adr/0314-merch-virtual-account-deposit.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0315 | [굿즈 취소·반품 상태 기계의 첫 구현](../../adr/0315-merch-cancel-return-state-machine.md) | 분야 편 12 |
| ADR-0316 | [지연 환급 계좌를 다시 받을 때 같은 취소 ID의 새 시도 번호와 앞 진행 중 행 닫기](../../adr/0316-delayed-refund-account-new-attempt-and-prior-cancel-close.md) | 분야 편 11 |
| ADR-0317 | [배상금 지급 경로 — purchase-svc가 송금을 요청하고, PAID일 때만 COMPENSATION_ADVANCE 미수금을 만든다](../../adr/0317-compensation-transfer-path-and-advance-receivable.md) | 분야 편 12 |
| ADR-0318 | [Kyverno CEL 입장 정책과 오프라인 검증](../../adr/0318-kyverno-image-admission-policies-and-offline-verification.md) | 분야 편 20 |
| ADR-0319 | [gitops-check의 몫과 공급망 검증](../../adr/0319-gitops-check-scope-and-supply-chain-verification.md) | 이 표만 — 보안 규칙을 구현한 세부. 원칙은 보안 편에 있음 |
| ADR-0320 | [파트너 계약 조건(수수료율·보증)의 저장·2인 승인·판매 승인 때 고정](../../adr/0320-promoter-contract-terms-approval-and-freeze.md) | 분야 편 12 |
| ADR-0321 | [관리 인증 게이트웨이 — Set-Cookie 전달·출처 확인·gw-ops 허용 IP](../../adr/0321-admin-auth-gateway-cookies-origin-ops-allowed-ips.md) | 분야 편 8 |
| ADR-0322 | [관제 관리 계정 REST·세션 강제 종료·commander 역할 변경 승인·위험 명령 재인증](../../adr/0322-admin-account-rest-session-and-role-change-approval.md) | 분야 편 8 |
| ADR-0323 | [DAST 기준선 — ZAP 고정 이미지·SARIF 판정·야간 kind 점검](../../adr/0323-dast-baseline-zap-pinned-nightly-kind.md) | 분야 편 21 |
| ADR-0325 | [데모는 로컬·클라우드 두 경로로 재생한다](../../adr/0325-two-demo-paths-local-and-cloud.md) | 이 표만 — 로컬 확인이나 데모에만 쓰는 결정 |
| ADR-0326 | [ASVS 3.6.1 같은 출처 스크립트 무결성 — 우리가 싣는 스크립트는 빌드 SRI, Next.js 덩어리는 빌드 SRI 표·바이트 대조](../../adr/0326-csp-same-origin-script-integrity.md) | 분야 편 21 |
| ADR-0327 | [파트너 판매 승인 요청·승인 뒤 판매 열기·대기열 세대 writer](../../adr/0327-sale-review-request-and-sale-open.md) | DB 설계 편 13 |
| ADR-0328 | [예매 취소 POST의 구매 세션 서명을 재인증·Origin 검사로 바꾼다](../../adr/0328-ticket-cancellation-reauth-instead-of-purchase-signature.md) | 분야 편 12 |
| ADR-0329 | [화면 앱 구조를 공용 ESLint 규칙으로 막는다(층 방향·조각 공개 파일·이름·경로 파일)](../../adr/0329-web-app-structure-lint.md) | 분야 편 6 |
| ADR-0330 | [에이전트 훅으로 저장소 절대 규칙을 막는다(셸 명령·생성 파일·원천 고친 뒤 할 일)](../../adr/0330-agent-hooks-enforce-repo-rules.md) | 이 표만 — 일하는 방법·검사 순서라 설계 설명에 필요 없음 |
| ADR-0331 | [묶음마다 하는 검증을 등급에 맞춰 줄이고, kind 배포 시험은 배포 구간으로 미룬다](../../adr/0331-trim-per-batch-checks-defer-kind.md) | 이 표만 — 일하는 방법·검사 순서라 설계 설명에 필요 없음 |
| ADR-0332 | [기능 구현을 끝낸 뒤 '구간 5: 인프라 구축'을 두고, kind를 쓰는 CI는 그때까지 예약 실행도 멈춘다](../../adr/0332-infra-build-out-segment-five.md) | 분야 편 23 |
| ADR-0333 | [신원을 받는 업무 서비스 일곱은 시작 때 플랫폼 도우미 하나로 종료 세션 목록을 채우고, 대기열은 탈퇴 15분 미루기를 뺀다](../../adr/0333-service-pods-consume-terminated-sessions-drop-queue-withdrawal-delay.md) | D-14 |
| ADR-0334 | [온세일 구간의 정상 로그 줄 표본은 ops-svc가 `LOG_SAMPLING` 설정으로 내고, 바깥 호출과 지표 라벨은 정적 검사로 지킨다](../../adr/0334-onsale-log-sampling-signal-and-outbound-call-audit.md) | 분야 편 19 |
| ADR-0335 | [스트림 작업자의 Avro 읽기는 `avsc`와 직접 짠 레지스트리 조회로 한다](../../adr/0335-stream-worker-avro-avsc-own-registry-lookup.md) | D-28 |
| ADR-0336 | [월렛 기기 키 서버 등록을 늘 잇고, 같은 키 다시 등록은 바꾸지 않고 받으며, 런타임 캐시에 판을 붙인다](../../adr/0336-wallet-device-key-server-registration-and-cache-version.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0337 | [core-svc 멱등 기록 표를 역할·작업마다 행 보안으로 나누고, 굿즈 작업의 재생을 지금 요청과 대조한다](../../adr/0337-core-idempotency-record-role-row-security.md) | 분야 편 7 |
| ADR-0338 | [core-svc 웹훅 끝점·굿즈 주문·상품 수수료율의 앱 역할 쓰기 권한을 칸과 상태로 좁힌다](../../adr/0338-core-webhook-endpoint-merch-order-write-grants.md) | 이 표만 — 보안 규칙을 구현한 세부. 원칙은 보안 편에 있음 |
| ADR-0339 | [명령 4(대역 차단)의 2인 승인 조건과 보호 대역 목록을 정한다](../../adr/0339-block-command-protected-ranges-and-two-person-rule.md) | 분야 편 16 |
| ADR-0340 | [운영 명령 수명주기의 첫 구현 세부 — dry-run 미리보기·기록·실행 뒤 비교, 승인 기한, 되돌리기·연장·자동 만료, 멱등, 사람 칸의 가명 참조](../../adr/0340-ops-command-lifecycle-dry-run-expiry-revert-actor-refs.md) | DB 설계 편 13 |
| ADR-0341 | [감사 체인 mac의 첫 구현 — 입력 바이트, 키와 복제 키, 체인 작업자, 빈 행 경보, 5분 앵커, 검증 잡, 다른 서비스의 감사 기록](../../adr/0341-audit-chain-mac-worker-five-minute-anchor-verification-job.md) | D-21 |
| ADR-0345 | [지급 묶음 승인 ID는 ops-svc 내부 HTTP로 대조한다](../../adr/0345-payout-batch-approval-lookup-via-ops-internal-http.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0348 | [감사 공개 앵커를 ADR-0075 꼴로 맞추는 첫 구현 — 머클 잎 바이트, 정규화한 체크포인트, KMS 서명, 공개 타임스탬프 파일, 게시 자리, 검증 …](../../adr/0348-public-audit-checkpoint-standard-merkle-ecdsa-ots-publish-verify-tool.md) | D-21 |
| ADR-0349 | [결제사 지정 명령 12·결제 감내 모드·사후 검토 보고서·운영 사건 줄·만료 차단 정리 작업의 첫 구현 세부](../../adr/0349-pg-assign-command-payment-degraded-post-review-ops-event-waf-expirer.md) | 분야 편 16 |
| ADR-0351 | [core-svc 웹훅 발송기를 전용 DB 역할 core_notify로 옮긴다](../../adr/0351-core-notify-sender-dedicated-db-role.md) | D-24 |
| ADR-0352 | [굿즈 결제 시도의 멱등 결과 참조를 시도 ID로 줄이고 재생 때 결제창 값을 다시 만든다](../../adr/0352-merch-payment-replay-rebuilds-checkout.md) | 분야 편 7 |
| ADR-0353 | [파트너 현장 스태프 초대의 회차 판매자 대조는 core-svc 내부 HTTP로 한다](../../adr/0353-staff-invitation-event-owner-lookup-via-core-internal-http.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0354 | [전환점 뒤에는 2~5일 수직 기능 단위로 만들고 기능마다 합친다](../../adr/0354-feature-vertical-slices-after-cutover.md) | 분야 편 23 |
| ADR-0355 | [PRF-173을 보상 핵심과 CS 건 마감으로 나누고, 빠진 발권 막기 RPC를 HOT-161로 더한다](../../adr/0355-prf-173-split-compensation-fence.md) | D-08 |
| ADR-0356 | [대시보드·Grafana 접근·보존 설정을 저장소 파일로 두고, 서버 오류 수집 SDK를 공용 서버 패키지에 잠가 넣는다](../../adr/0356-dashboards-grafana-access-retention-as-code-and-server-error-sdk.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0357 | [사건을 내는 서비스의 Avro 바이트는 공용 인코더가 설정의 스키마 ID로 만든다 — 주문 사건과 텔레메트리 토픽부터](../../adr/0357-producer-avro-encoder-schema-ids-startup-check-telemetry-topics.md) | D-16 |
| ADR-0359 | [앞 서버는 정적 덩어리(/_next/static/)에만 손님의 압축 요청을 넘긴다 — HTML 해시는 그대로, CSS·JS는 원 서버가 압축](../../adr/0359-front-server-compresses-static-assets-only.md) | 이 표만 — 보안 규칙을 구현한 세부. 원칙은 보안 편에 있음 |
| ADR-0360 | [관제 SSE 흐름 둘을 알림 표·트리거로 잇고, 팀 위젯 둘을 Module Federation 원격으로 실으며, 관제·파트너 콘솔 보안 헤더를 …](../../adr/0360-ops-live-push-table-widgets-module-federation-console-headers.md) | 분야 편 16 |
| ADR-0361 | [관제 원격 위젯을 원격 목록·sha384 무결성으로 한 파일씩 싣고, 켜 둔 동안 안 보이는 위젯의 흐름과 그리기를 멈춘다(F-03-2, …](../../adr/0361-console-remote-integrity-single-file-remotes-and-widget-lifecycle.md) | 분야 편 6 |
| ADR-0362 | [현장 스태프 휴대폰 화면을 실제 서버에 이으며 계약의 빈칸을 채운다](../../adr/0362-staff-phone-screens-live-wiring.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0363 | [월렛 재발급·웹 푸시 구독·월렛 워커 위치와 로그아웃 정리를 실제 서버에 잇는다](../../adr/0363-wallet-reissue-push-and-logout-cleanup.md) | DB 설계 편 13 |
| ADR-0364 | [CS 처리함 첫 구현 — 영업일 달력, 건 종류별 기한, 기한 알림, 배정 규칙](../../adr/0364-cs-inbox-business-days-deadlines-and-assignment.md) | 분야 편 12 |
| ADR-0365 | [제어 gRPC `ApplyControl`의 첫 전면 구현 — 판 번호 원장, 받는 파드 찾기와 ack, 받는 쪽 칸 이름, 판매 일시정지 중 유휴 시계, …](../../adr/0365-apply-control-dispatch-version-ledger-receiver-fields-settings-apply-check.md) | D-18 |
| ADR-0366 | [명령 6 결제 갈래의 전송 — 대체 결제사 전환·해제를 제어 gRPC로 payment-svc와 admission-ctrl에 보내고, 낮춘 채널 상한을 입장 …](../../adr/0366-degraded-pg-switch-release-control-grpc-payment-receiver-limit-ratio.md) | 분야 편 16 |
| ADR-0368 | [정산서 통지·이의·확정·수기 조정은 조건부 상태 전이와 한 트랜잭션 Outbox로 하고, 조정 적용은 ops 승인 기록과 대조한다](../../adr/0368-settlement-statement-notify-dispute-adjust-flow.md) | 분야 편 12 |
| ADR-0369 | [토스페이먼츠 지급대행은 상점별 셀러와 JWE 전송 어댑터로 잇고, 지급 결과는 단건 조회로 정산서 전이·지급 사건에 반영하며, 실패 세 갈래 재요청과 결제사 …](../../adr/0369-toss-payout-agency-transport-seller-retry-balance-recon.md) | D-30 |
| ADR-0370 | [지급대행 등록과 정산 계좌 변경은 payment-svc 한 길이 예금주 조회부터 세 곳 등록·수정까지 하고, 판매 승인 조건은 켜진 결제사에만 걸며, 포트원 …](../../adr/0370-portone-payout-agency-account-change-registration.md) | D-30 |
| ADR-0371 | [관제 대시보드의 회차 단계·T-30분 점검·Go/No-Go 판정을 서버가 정하고, 자동 제어 상태를 대기열 Redis에서 직접 읽으며, 경보 목록 REST를 …](../../adr/0371-ops-dashboard-stages-go-no-go-control-watch-alert-list.md) | D-17 |
| ADR-0372 | [시험 먼저 쓰고 시험 리뷰로 고정한 뒤, 구현은 그 시험만 통과하면 합친다](../../adr/0372-tdd-frozen-tests-no-post-impl-review.md) | 분야 편 23 |
| ADR-0373 | [7일 안에 완성하려고 범위를 잘라 동결하고 절차를 가볍게 한다](../../adr/0373-seven-day-completion-scope-and-light-process.md) | 분야 편 23 |
| ADR-0380 | [회차 취소·연기 환급의 정산 다시 계산 — 확정 때 지급을 막고, 일괄 환불이 끝나면 새 판으로 한 번 다시 계산한다](../../adr/0380-event-cancellation-settlement-recalculation.md) | 분야 편 12 |
| ADR-0381 | [A등급 코드 기능은 구현 뒤에 리뷰를 한다](../../adr/0381-agrade-post-impl-review.md) | 분야 편 23 |
| ADR-0382 | [SLO 규칙의 원천을 게이트웨이 지표가 생길 때까지 서비스 쪽 지표로 두고, 회차 상태는 진행 중인 회차마다 붙이며, 50% 소진선은 지난 70분으로 잰다](../../adr/0382-slo-interim-service-side-sources-event-fanout-trailing-70m.md) | D-20 |
| ADR-0383 | [양도 앞 몫의 서버·화면 결정 — 티켓 상세·받은 요청 목록·조회 한도·돌려주기 멱등](../../adr/0383-transfer-f052-front-half.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0384 | [관제 콘솔 테마·좁은 화면·사이드바 역할을 창 폭과 화면별 목업에서 분리한다](../../adr/0384-console-theme-independent-of-width-phone-grid.md) | 분야 편 5 |
| ADR-0385 | [우선 구매 권리 상태 대조와 q:prio의 USED·EXPIRED 계약](../../adr/0385-priority-grant-state-sync.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0386 | [v1 릴리스 범위는 manifest로 고정하고 동결 기능은 로컬 트랙에서만 개발한다](../../adr/0386-release-scope-and-local-frozen-tracks.md) | 이 표만 — 일하는 방법·검사 순서라 설계 설명에 필요 없음 |
| ADR-0387 | [알림 발송 업체 선정 — Amazon SES·Solapi·웹 푸시 표준](../../adr/0387-notification-provider-amazon-ses-solapi-web-push.md) | 분야 편 15 |
| ADR-0388 | [예매 확정 알림의 데이터·템플릿·제공자 이벤트 상세](../../adr/0388-booking-confirmed-data-template-provider-event-detail.md) | 분야 편 15 |
| ADR-0389 | [예매 확정 알림 운영 — CS 다시 보내기·발신자/카카오·관측/비용](../../adr/0389-notification-operations-cs-resend-sender-kakao-observability-cost.md) | 분야 편 15 |
| ADR-0390 | [알림함(인앱 알림 이력) 설계](../../adr/0390-notification-inbox-design.md) | 분야 편 15 |
| ADR-0391 | [알림 템플릿 제작·심사·활성 설계](../../adr/0391-notification-template-review-and-activation.md) | 분야 편 15 |
| ADR-0392 | [예매 확정(발권) 알림의 트리거·문안·발송 규칙](../../adr/0392-booking-confirmed-notification-trigger-copy-and-send-rules.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0393 | [포트폴리오 동결 해제와 검증 등급](../../adr/0393-portfolio-unfreeze-and-verification-tiers.md) | 이 표만 — 일하는 방법·검사 순서라 설계 설명에 필요 없음 |
| ADR-0394 | [알림 템플릿 런타임 매핑의 원천과 경계](../../adr/0394-notification-template-runtime-mapping.md) | DB 설계 편 13 |
| ADR-0395 | [본인확인 충돌 연결(`IDENTITY_CONFLICT`)의 값과 방향](../../adr/0395-identity-conflict-link-pair-key.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0396 | [굿즈 주문번호의 꼴·저장 칸·유일성](../../adr/0396-merch-order-number.md) | DB 설계 편 13 |
| ADR-0397 | [조사 저장소 읽기 — 판 범위·`inv_link` 관측 시각·회차별 적재 진행·취소 중복 제거](../../adr/0397-inv-read-range-and-aggregation.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0398 | [사람별 대기 기록을 Redis 원장과 텔레메트리 사건으로 낸다](../../adr/0398-queue-entry-record-redis-ledger.md) | 분야 편 9 |
| ADR-0399 | [분석 저장소의 층별 접근과 실버 조회 기록](../../adr/0399-analytics-layer-access-and-silver-audit.md) | 분야 편 17 |
| ADR-0400 | [닫힌 주문 과금 CS 건과 통보 조치 결과서](../../adr/0400-charged-closed-order-case-and-takedown-report.md) | 분야 편 11 |
| ADR-0401 | [판매 승인의 운영자 휠체어석 확인을 jsonb에 합치고, 재개 뒤 남은 판매 중지 회차를 공연 행에 남긴다](../../adr/0401-sale-review-seating-ops-check-and-suspension-leftovers.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0402 | [후기 작성자 닉네임 조회와 후기 쓰기·신고의 멱등 키 저장](../../adr/0402-review-author-nickname-and-write-idempotency.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0403 | [조사 계산기 이미지, Mimir·Alertmanager 배포 직전 값, 게이트웨이 502·504 수](../../adr/0403-inv-forensics-image-mimir-alertmanager-t3-gateway-502-504.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0404 | [일괄 환불의 온세일 윈도우 미루기 — core-svc 온세일 일정으로 창을 판정하고 요청에 미룸을 남긴다](../../adr/0404-event-refund-onsale-window-deferral-source.md) | 분야 편 12 |
| ADR-0405 | [접속기록 점검의 근무 일정·허용 IP 원천, 이상 건 근거, 실행 방식](../../adr/0405-access-review-sources-and-runner.md) | DB 설계 편 13 |
| ADR-0406 | [봇 판정 표본 후보 원장의 적재 주인과 보존](../../adr/0406-bot-sample-review-ledger-owner.md) | 분야 편 17 |
| ADR-0408 | [좌석 선택·결제 시간 예산을 세 시계로 분리한다](../../adr/0408-three-clocks-time-budget.md) | D-08 |
| ADR-0409 | [개발 개념 교재를 docs/study/에 비정본으로 둔다](../../adr/0409-study-concept-textbook.md) | 이 표만 — 일하는 방법·검사 순서라 설계 설명에 필요 없음 |
| ADR-0410 | [실서비스 설계와 저비용 데모 배포를 두 갈래로 나눈다](../../adr/0410-production-design-and-low-cost-demo-deployment.md) | D-29 |
| ADR-0412 | [재승인 뒤 판매 중지 표시 풀기는 그 회차의 판매 중지가 승인 대기·실행 중이면 409로 거절한다](../../adr/0412-sale-reopen-refuses-in-flight-sale-stop.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0414 | [결과 0건 검색어 주간 목록을 검색 원본의 주간 횟수 표로 모은다](../../adr/0414-search-zero-result-weekly-list-store.md) | DB 설계 편 13 |
| ADR-0415 | [예매 제한 집행 사본의 영속 보낼 사본과 소명 건의 계정 병합 막기](../../adr/0415-booking-restriction-dispatch-outbox-and-appeal-account-hold.md) | DB 설계 편 8 |
| ADR-0416 | [수요 예측은 ops-svc가 계산하고, 오픈 30분 전 구독 수는 T_MINUS_30 줄에, 비율 원천은 대기 기록으로 만든 골드 뷰에 둔다](../../adr/0416-demand-forecast-in-ops-and-ratio-source.md) | D-17 |
| ADR-0417 | [Trivy 설정 검사의 AWS-0011(대기열 파일·개발자 포털 배포에 웹 ACL 없음)과 AWS-0053(스캐너 NLB 공개)은 설계로 받아들인 결과로 둔다](../../adr/0417-trivy-accepted-results-queue-files-developers-waf-scanner-nlb.md) | 분야 편 20 |
| ADR-0418 | [단계 줄도 목표 등급에서 닫고, 이 PC에서 되는 몫은 T4로 적지 않는다](../../adr/0418-step-lines-close-at-target-grade.md) | D-04 |
| ADR-0420 | [알림 실발송은 운영 밖에서 허용 목록이 없으면 시작하지 않고, SES·SNS·발송 권한은 재사용 Terraform 모듈과 …](../../adr/0420-notify-demo-allowlist-and-ses-terraform-design.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0421 | [알림 kind 확인은 로컬 데모 무대에 시험이 켜고 끄는 알림 덧씌우기로 하고, 웹 푸시는 CDP로 브라우저에 넣는다](../../adr/0421-notify-kind-check-on-local-demo-stage-with-cdp-push.md) | 이 표만 — 로컬 확인이나 데모에만 쓰는 결정 |
| ADR-0422 | [예매 제한 승인이 두 곳 반영을 기다리고 처리 기한 뒤 실행 실패가 되며, 반영 실패 경보·남용 표시의 사람 확인 제한·소명 계정 링크 파기를 둔다](../../adr/0422-restriction-execution-wait-dispatch-alert-abuse-flag.md) | DB 설계 편 13 |
| ADR-0423 | [건에서 만든 시스템 잘못 환불은 건마다 승인 하나이고, 닫힌 주문의 남은 환급액은 티켓 없는 환급과 보상 취소를 뺀다](../../adr/0423-case-system-refund-one-approval-and-closed-order-refundable.md) | DB 설계 편 13 |
| ADR-0424 | [명령 7 대기실 공지는 접수 때 승인 템플릿의 ko 문구 하나를 고정해 싣는다](../../adr/0424-lobby-banner-approved-template-ko-text-fixed-at-intake.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0425 | [데모 환경은 `PEAKET_KAFKA_AUTH=plaintext`를 적었을 때만 평문 Kafka에 붙는다](../../adr/0425-demo-kafka-explicit-plaintext-auth.md) | 이 표만 — 로컬 확인이나 데모에만 쓰는 결정 |
| ADR-0426 | [포렌식 Arrow 파일의 압축 몸통(LZ4·ZSTD)은 풀기 전에 거절한다](../../adr/0426-forensics-arrow-compressed-body-rejected.md) | 분야 편 17 |
| ADR-0428 | [payment-svc는 라벨 키 pay를 공용 라벨 키 링으로, 가상계좌 번호 필드 키를 KMS 데이터 키로 받는다](../../adr/0428-payment-kms-label-key-and-va-field-key.md) | 분야 편 21 |
| ADR-0429 | [좌석 델타 WebSocket의 게이트웨이 확인은 공통 Lua가 하위 프로토콜의 입장 토큰을 보고, 회차 대조는 realtime-gw에 둔다](../../adr/0429-seat-stream-gateway-subprotocol-token-check.md) | 이 표만 — 보안 규칙을 구현한 세부. 원칙은 보안 편에 있음 |
| ADR-0430 | [수사기관 자료 추출은 자료 주인 넷의 내부 gRPC와 추출 전용 접속기록 자격으로 하고, 제출 파일은 CSV로 고정한다](../../adr/0430-authority-data-extraction-sources.md) | 분야 편 16 |
| ADR-0433 | [공연예술통합전산망 1일 전송의 첫 구현 — 원장 읽기 포트, 원장 대조 해시, 전송 기록 칸, 하루 넘김 판정](../../adr/0433-kopis-daily-report-first-implementation.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0434 | [공연예술통합전산망이 읽는 대사 완료 원장 — payment 금액·건수와 purchase 표 수를 나눠 읽는다](../../adr/0434-kopis-reconciled-ledger-day-sources.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0437 | [로비와 좌석 화면도 대기 상태 파일 구간 0의 공지를 읽는다 — 명령 7의 purchase-svc 몫을 없애고, core가 거절한 홈 구성은 되돌린다](../../adr/0437-lobby-and-seat-screen-read-queue-file-segment0-banner.md) | D-01 |
| ADR-0438 | [월렛 열기 안내 예약 생산자 — core-svc가 회차 일정을 정하고 ticket-svc에서 현재 보유자·키를 읽는다](../../adr/0438-wallet-open-reminder-producer-core-svc.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0439 | [화면 텔레메트리 `/_t/*` 입구는 `services/telemetry-ingest`가 받고, OTel Collector는 추적·로그를 맡는다](../../adr/0439-telemetry-ingest-service.md) | 분야 편 18 |
| ADR-0440 | [조사 적재 지연 경보를 토픽별로 내고 `topic`을 허용 라벨에 더한다](../../adr/0440-inv-ingest-lag-topic-label-alert.md) | 분야 편 18 |
| ADR-0441 | [WAF 로그·CloudTrail 탐지는 스캔 작업이 Pushgateway 지표를 내고 Alertmanager가 경보한다](../../adr/0441-security-log-detection-scan-and-cloudtrail-alerts.md) | 분야 편 19 |
| ADR-0442 | [온세일 미루기 규칙을 공용 패키지 `@peaket/onsale-window`로 모은다](../../adr/0442-onsale-window-shared-package.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0443 | [동결 범위를 모두 해제한다](../../adr/0443-unfreeze-all-frozen-scope.md) | 분야 편 23 |
| ADR-0444 | [`trust_raw_writer`의 쓰기를 `trust.behavior_raw` 표 단위로 좁힌다](../../adr/0444-trust-raw-writer-table-grant-only.md) | 이 표만 — 보안 규칙을 구현한 세부. 원칙은 보안 편에 있음 |
| ADR-0445 | [명령 9 '배경 작업 멈춤'의 공연예술통합전산망 전송 대상을 일감별 키 `kopis-report`로 정한다](../../adr/0445-kopis-report-pause-feature-flag-key.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0446 | [측정 판정 조건 둘 — 좌석맵 랩은 대기 중 미리 받은 캐시에서 재고, 스캐너 O-T40은 2초 고정 일정의 미달을 받아들인다](../../adr/0446-seatmap-lab-warm-cache-and-o-t40-accept-miss.md) | 분야 편 13 |
| ADR-0447 | [ops-svc 경보 웹훅은 전용 포트 8081과 메시 포트 종류 `webhook`으로 받고, Bearer 토큰 파일을 함께 쓴다](../../adr/0447-ops-svc-alert-webhook-port-and-token.md) | 분야 편 16 |
| ADR-0448 | [소유자 결정 둘 — SCR-049 미수금 표에 청구·회수·손실 단추를 두고, 명령 9로 공연예술통합전산망 전송을 6일 넘게 멈추면 SEV2 경보를 한 번 낸다](../../adr/0448-scr049-receivable-buttons-and-kopis-long-pause-alert.md) | DB 설계 편 13 |
| ADR-0449 | [런북 CLI의 로컬 KMS 서명·S3 Object Lock 감사 sink·실패 주소만 다시 보내기](../../adr/0449-runbook-local-kms-s3-audit-replay.md) | 이 표만 — 보안 규칙을 구현한 세부. 원칙은 보안 편에 있음 |
| ADR-0450 | [조사 적재 지연에 `partition` 라벨을 더하고 파티션 경보를 낸다](../../adr/0450-inv-ingest-lag-partition-label-alert.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0451 | [연기된 회차의 월렛 안내를 새 일정으로 다시 만들고, 중복 키에 일정 시각을 더한다](../../adr/0451-postponed-wallet-reminder-reschedule.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0452 | [만료 응답을 잃어도 지급 묶음의 알림·경보를 한 번은 내도록 만든다](../../adr/0452-payout-expiry-unknown-response.md) | 분야 편 12 |
| ADR-0453 | [develop 푸시를 하루 한두 번으로 묶고 긴 CI 잡 셋을 나눈다](../../adr/0453-split-ci-jobs-and-batch-develop-pushes.md) | D-31 |
| ADR-0454 | [서비스 일곱의 단위 시험은 위험한 파일만 격리하고 나머지는 불러온 모듈을 함께 쓴다](../../adr/0454-share-module-loads-between-safe-unit-tests.md) | 이 표만 — 일하는 방법·검사 순서라 설계 설명에 필요 없음 |
| ADR-0455 | [CSP 권한이 더 필요한 화면으로 갈 때는 문서를 새로 연다](../../adr/0455-document-navigation-when-csp-needs-grow.md) | D-32 |
| ADR-0456 | [엣지 쓰기 함수의 계약·한도·권한과 대기열 공개 파일의 S3 쓰기](../../adr/0456-edge-flag-writer-contract-and-queue-files-s3-store.md) | D-02 |
| ADR-0457 | [브라우저 오류는 같은 출처 `/_t/err` 터널로 받고, 수집기가 검사·가림해 Sentry로 넘긴다](../../adr/0457-browser-error-tunnel-and-ingest-forward.md) | 분야 편 19 |
| ADR-0458 | [정비 역할은 표 주인의 함수 둘로만 파티션을 붙이고 지운다](../../adr/0458-partition-maintenance-security-definer-functions.md) | D-23 |
| ADR-0459 | [머클 루트는 계산을 빠르게 해 라운드 전에 공시하고, 순수 선착순은 로컬 시험에서만 켠다](../../adr/0459-shuffle-root-before-round-and-plain-fifo-baseline.md) | D-03 |
| ADR-0460 | [판매자 정보 변경 요청의 결과를 파트너 화면에 사유 범주로 보인다](../../adr/0460-seller-change-result-on-partner-screen.md) | DB 설계 편 13 |
| ADR-0461 | [소비자 웹은 접속 위치에 맞는 언어로 열고, 지도·공유·움직임을 더한다](../../adr/0461-fan-web-language-content-and-motion.md) | 분야 편 4 |
| ADR-0464 | [조사 적재 진행 표는 가장 늦은 행을 남기고, 진행은 읽은 레코드의 시각으로 잰다](../../adr/0464-inv-ingest-progress-keeps-latest-row.md) | D-28 |
| ADR-0465 | [옛 지급 승인 표는 두 판에 걸쳐 지우고, 그 사이 공용 표가 옛 표를 따라오게 한다](../../adr/0465-drop-legacy-payout-approval-in-two-releases.md) | DB 설계 편 13 |
| ADR-0466 | [결제사를 부르기 전에 지급 건을 적고, 결과를 확인하기 전에는 정산서를 묶음에서 빼지 않는다](../../adr/0466-record-payout-intent-before-calling-pg.md) | D-30 |
| ADR-0467 | [앱만 되돌릴 때 옛 이미지의 마이그레이션 잡은 앞선 DB를 확인하고 성공으로 끝낸다](../../adr/0467-app-only-rollback-over-newer-schema.md) | 분야 편 20 |
| ADR-0468 | [지급 연기를 판매자 이메일과 관제 경보로 실제로 보낸다](../../adr/0468-deliver-payout-postponed-notice-by-partner-email.md) | 분야 편 12 |
| ADR-0469 | [임시 데모 D 단일 노드의 공개 인터넷 송신을 받아들인다](../../adr/0469-demo-public-egress-accepted.md) | 분야 편 20 |
| ADR-0470 | [부정 예매 집계 표의 칸 이름과 지표 32 카드의 원천을 정한다](../../adr/0470-lch330-fraud-summary-schema.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0471 | [판매 자격 명단 파일의 확인 값은 비밀 키를 섞어 저장한다](../../adr/0471-keyed-hash-for-sale-eligibility-file.md) | 분야 편 21 |
| ADR-0472 | [오류 도구 Sentry는 미국 저장 위치를 쓴다](../../adr/0472-sentry-us-storage-location.md) | D-19 |
| ADR-0473 | [승인 환불은 취소 행을 먼저 적고, 취소 행 하나마다 결제 취소 하나를 부른다](../../adr/0473-record-approval-refund-rows-before-calling-payment.md) | 분야 편 11 |
| ADR-0474 | [앞 취소의 반영은 같은 취소 ID일 때만 새 시도의 끝으로 본다](../../adr/0474-settle-prior-cancel-by-cancellation-id.md) | 분야 편 11 |
| ADR-0475 | [좌석 화면의 늦은 묶음도 대기 중에 미리 받는다](../../adr/0475-preload-late-seat-chunks-in-queue.md) | 분야 편 6 |
| ADR-0476 | [운영 일일 대사의 온세일 창은 core-svc 온세일 오픈 일정에서 읽는다](../../adr/0476-payment-reconciliation-onsale-calendar-source.md) | 분야 편 11 |
| ADR-0477 | [운영 결제 도구 셋과 돈을 움직이는 도구의 2인 승인](../../adr/0477-payment-ops-tools-two-person-approval.md) | 분야 편 11 |
| ADR-0478 | [로컬 데모 좌석맵 파일은 core-svc 공개 파일 저장소에서 내고, 판매 설정 사실은 core DB에서 읽는다](../../adr/0478-local-demo-seatmap-file-and-sale-config-facts.md) | 이 표만 — 로컬 확인이나 데모에만 쓰는 결정 |
| ADR-0479 | [팬 좌석맵 좌석은 칸의 80%인 원으로 그리고 로컬 데모 시드도 50cm 칸에 맞춘다](../../adr/0479-seatmap-circular-seats-and-demo-grid.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0480 | [입장 뒤 창을 닫아 sessionStorage 입장 값이 사라져도 저장한 대기표로 좌석 화면에 돌아온다](../../adr/0480-resume-admission-ticket-after-tab-close.md) | 분야 편 9 |
| ADR-0481 | [대기실 머리에도 팬 계정 요약의 닉네임을 보여 준다](../../adr/0481-queue-room-header-account-nickname.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0482 | [좌석맵 전체 배치도에서도 구역 배경 대신 좌석별 상태를 그린다](../../adr/0482-seatmap-overview-per-seat-status.md) | 분야 편 10 |
| ADR-0483 | [좌석 선택 화면에 예매 세션 남은 시간과 홀드 남은 시간을 함께 보인다](../../adr/0483-seat-screen-purchase-and-hold-timers.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0484 | [로컬 데모 purchase 좌석맵 판 파일은 core가 매긴 좌석 ID·판 번호를 쓴다](../../adr/0484-demo-purchase-seatmap-uses-core-seat-ids.md) | 이 표만 — 로컬 확인이나 데모에만 쓰는 결정 |
| ADR-0485 | [좌석맵은 진한 테두리·연한 배경, 작은 좌석, 경기장 외곽 틀로 그리고 전체 보기에서도 고른다](../../adr/0485-seatmap-light-fill-frame-and-overview-selection.md) | 분야 편 5 |
| ADR-0486 | [첫 홀드 순간 선택 시계를 끝내고 홀드 시계로 교체한다](../../adr/0486-hold-clock-replaces-selection-clock.md) | 분야 편 10 |
| ADR-0487 | [오픈 알림 신청 때 브라우저·계정 알림함·휴대폰 채널을 고른다](../../adr/0487-open-alert-channel-choices.md) | 분야 편 15 |
| ADR-0488 | [로그아웃 확인은 이 기기에 티켓·입장 키가 있을 때만 띄운다](../../adr/0488-logout-confirm-only-with-stored-wallet.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0489 | [알림 수신 방법은 마이페이지에서 정하고, 오픈 알림은 모달 없이 추가한다](../../adr/0489-alert-settings-in-account-settings.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0490 | [현장 스태프 계정을 팬 계정과 분리하고 스태프 전용 호스트로 옮긴다](../../adr/0490-separate-staff-accounts-and-host.md) | D-13 |
| ADR-0491 | [구매 세션 TTL을 홀드와 분리하고 결제 진입·연장 3분을 둔다](../../adr/0491-session-ttl-and-checkout-grace.md) | D-06 |
| ADR-0492 | [좌석 클릭 즉시 홀드·해제와 기존 홀드 좌석 변경 API](../../adr/0492-click-seat-immediate-hold-and-amend-api.md) | D-06 |
| ADR-0493 | [계정 입장 기기 자동 등록·활성 1대와 티켓 키 자동 연결](../../adr/0493-account-admission-device-registry.md) | D-22 |
| ADR-0494 | [굿즈 배송지 주소 찾기는 카카오 우편번호 검색 서비스를 누를 때만 싣는다](../../adr/0494-kakao-postcode-checkout-address-search.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0495 | [소비자 웹 다크 모드 스위치를 푸터 언어 메뉴 아래에 두고 선택을 저장한다](../../adr/0495-footer-theme-toggle-preference.md) | 분야 편 5 |
| ADR-0496 | [구매 세션 화면 프레즌스와 이탈 유예](../../adr/0496-purchase-session-presence-and-leave-grace.md) | 분야 편 10 |
| ADR-0497 | [입장 기기 등록 기능 자가 점검과 미지원 브라우저 안내](../../adr/0497-admission-device-capability-gate.md) | 분야 편 8 |
| ADR-0498 | [입장 확정 전 purchase-svc 1인 구매 한도 확인](../../adr/0498-admission-purchase-limit-precheck.md) | D-05 |
| ADR-0499 | [굿즈 주문서 주소는 주소 찾기로만 넣는다](../../adr/0499-checkout-address-search-only.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0500 | [공연 상세에서 회차를 고르면 페이지를 옮기지 않고 그 자리에서 바꾼다](../../adr/0500-round-switch-in-place.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0501 | [공연 상세 장소 지도는 카카오 지도 JavaScript SDK로 그리고, 못 싣으면 오픈스트리트맵으로 유지한다](../../adr/0501-kakao-maps-venue-map.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0502 | [로컬 데모의 사람 인증은 Turnstile 공개 테스트 키와 www 기기실 경로로 연다](../../adr/0502-local-demo-turnstile-test-key-and-www-queue-room.md) | 이 표만 — 로컬 확인이나 데모에만 쓰는 결정 |
| ADR-0503 | [주문 연락처는 계정에 등록한 휴대폰 번호로 고정하고, 없으면 주문서에서 휴대폰 인증으로 등록한다](../../adr/0503-order-contact-from-account-phone.md) | 분야 편 8 |
| ADR-0504 | [로그인 전용 기능은 로그인했을 때만 보이고 막으며, 로그아웃은 묻지 않고 바로 한다](../../adr/0504-login-only-header-and-immediate-logout.md) | 분야 편 8 |
| ADR-0505 | [파트너 콘솔은 세션이 끝나면 로그인 화면으로 보내고, 개발 빌드의 미리보기는 로그인 없이 연다](../../adr/0505-partner-console-session-redirect.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0506 | [파트너 홈 할 일 카드의 세 칸은 core-svc가 원천 서비스 셋에 gRPC로 개수를 묻는다](../../adr/0506-partner-todo-sources-via-grpc.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0507 | [공연 등록은 고를 수 있는 값만 받고, 회차 시각은 공연 시작에서 채우며, 승인 요청은 이미지를 요구한다](../../adr/0507-partner-wizard-times-images-address.md) | 분야 편 4 |
| ADR-0508 | [파트너 콘솔 셸은 내 세션 정보와 판매자 정보를 읽어 그리고, 로그아웃은 묻지 않고 서버 세션을 끝낸다](../../adr/0508-partner-shell-reads-own-session.md) | 분야 편 4 |
| ADR-0509 | [파트너 콘솔 알림함은 core-svc의 판매자별 표에 두고, 읽음은 사람마다 따로 센다](../../adr/0509-partner-console-inbox.md) | DB 설계 편 13 |
| ADR-0511 | [좌석 바꾸기가 5xx면 화면이 같은 요청을 한 번 다시 보내고, 그래도 안 되면 다음 동작 앞에 먼저 맞춘다](../../adr/0511-resend-amend-after-503.md) | 분야 편 6 |
| ADR-0512 | [홀드 좌석 목록을 좌석 기록과 같은 회차 슬롯에 두고, 좌석을 바꾸는 Lua가 함께 쓴다](../../adr/0512-hold-seat-list-in-event-slot.md) | D-06 |
| ADR-0513 | [좌석 바꾸기가 두 번 다 5xx면 화면이 홀드를 다시 읽어 스스로 맞춘다](../../adr/0513-read-back-hold-after-amend-5xx.md) | 분야 편 6 |
| ADR-0514 | [확대해서 보는 동안에도 30초마다 전체 좌석 상태를 받고, 좌석 경합 409를 받으면 그 구역을 바로 다시 받는다](../../adr/0514-seat-stage-30s-full-snapshot-and-conflict-resync.md) | D-07 |
| ADR-0515 | [화면의 자동 재시도는 모두 합쳐 10초까지만 기다리고, 그보다 길면 바로 실패를 알린다](../../adr/0515-cap-automatic-retry-wait.md) | D-15 |
| ADR-0516 | [코드 묶음은 역할별 커밋으로 나누고, develop에 합치거나 올리기 직전에 역할 확인을 훅이 돌린다](../../adr/0516-run-roles-check-in-agent-hook.md) | 분야 편 23 |
| ADR-0517 | [파트너 알림함의 정산 알림은 정산 사건을 받아서, 회차 취소 판정은 ops-svc가 보내서 채운다](../../adr/0517-partner-inbox-settlement-and-cancellation-sources.md) | 분야 편 15 |
| ADR-0518 | [파트너 긴급 공지는 ops-svc가 core-svc로 넘기고, 콘솔은 1분 조회에 실린 가장 최근 공지 하나만 팝업으로 띄운다](../../adr/0518-partner-urgent-notice-delivery.md) | DB 설계 편 13 |
| ADR-0519 | [파트너 로그인의 막힌 길(사람 확인·잠금 해제·비밀번호 바꾸기)과 패스키·팀 계정을 실제 서버에 잇는다](../../adr/0519-partner-account-security-screens.md) | 이 표만 — 화면을 서버에 이으며 정한 세부. 큰 구조는 바뀌지 않음 |
| ADR-0520 | [파트너 공연 화면은 읽지 못한 것을 '없음'이라 하지 않고, 실제 공연의 값으로만 그린다](../../adr/0520-partner-event-screens-tell-truth.md) | 분야 편 4 |
| ADR-0521 | [스캐너 앱은 회차마다 나눠 올리고, 예외 통과의 권한은 기록을 만든 세션으로 보며, 마감 보고는 로그인 없이 기기가 보낸다](../../adr/0521-scanner-app-live-wiring.md) | 분야 편 13 |
| ADR-0522 | [자동 배정이 실패로 끝나기 전에 좌석 비트맵을 읽어 남은 빈자리를 찾는다](../../adr/0522-find-leftover-seats-by-reading-bitmap.md) | 분야 편 10 |
| ADR-0523 | [구현 중에는 필요한 곳만 시험하고, 넓은 시험은 플랫폼 단위 QA에서 한다](../../adr/0523-build-first-then-platform-qa.md) | 분야 편 2 |
| ADR-0524 | [게이트 구역은 구매 서비스가 좌석맵에서 읽어 발권에 싣고, 스캐너 로그아웃은 서버 세션도 끝낸다](../../adr/0524-ticket-gate-zone-from-layout-and-scanner-sign-out.md) | 분야 편 13 |
| ADR-0525 | [상품 정산 대기 금액은 정산서에 들지 않은 항목으로 세고, 처음 배송비는 주문마다 한 번만 정산한다](../../adr/0525-product-awaiting-amount-and-single-shipping-fee.md) | 분야 편 12 |
| ADR-0526 | [연구 내보내기는 좌석 변경 기록에서 결제·판매를 뽑고, 부정 예매 요약은 아침 CronJob 하나가 쓴다](../../adr/0526-research-export-silver-mapping-and-fraud-summary-producer.md) | 분야 편 17 |
| ADR-0528 | [로컬 데모의 사진은 게시된 파생본만 읽어 주는 이미지 출처 대역이 낸다](../../adr/0528-local-demo-image-origin.md) | 이 표만 — 로컬 확인이나 데모에만 쓰는 결정 |
| ADR-0529 | [봇 표본 판정은 세션 단위로 잠그고, 라벨은 보내기 전에 적어 둔다](../../adr/0529-bot-review-session-claim-and-label-intent.md) | 분야 편 14 |
| ADR-0530 | [파이프라인 지표는 주간 보고가 읽기 권한만으로 내고, 원천이 없는 값은 비워 둔다](../../adr/0530-weekly-pipeline-metrics-with-read-only-token.md) | 이 표만 — 일하는 방법·검사 순서라 설계 설명에 필요 없음 |
| ADR-0531 | [굿즈 배송지는 주문마다 열어 보고, 볼 때마다 ops 접속기록에 남긴다](../../adr/0531-partner-merch-delivery-view-and-access-log.md) | 분야 편 12 |
| ADR-0532 | [현장 확인 '부정 의심' 건은 사람이 남용 표시로 넘기고, 넘긴 사람은 제한을 승인하지 못한다](../../adr/0532-gate-suspect-case-handover-to-abuse-flag.md) | 분야 편 13 |
| ADR-0533 | [차례 임박 웹 푸시는 신청한 사람만 회차 목록에 두고, 대기열 서비스의 배경 일꾼이 몇 초마다 앞부분만 훑어 알림 서비스로 넘긴다](../../adr/0533-queue-turn-soon-web-push.md) | D-01 |
| ADR-0535 | [비상 런북의 앵커는 복구 뒤 일회 작업이 다시 확인해 감사 체인에 한 줄씩 넣는다](../../adr/0535-import-runbook-anchors-into-audit-chain.md) | D-21 |
| ADR-0536 | [파트너가 재입장 정책과 기기 배치를 콘솔에서 바꾸고, 입장이 시작된 뒤에는 재입장 정책을 바꾸지 못한다](../../adr/0536-partner-entry-policy-and-device-placement.md) | 분야 편 13 |
| ADR-0537 | [정산서 파일은 payment-svc가 저장된 값으로 만들고, 상품 정산서는 하나씩 받는다](../../adr/0537-partner-settlement-files.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0538 | [늦게 들어온 상품 항목은 다음 정산서에 싣고, 정산서를 만든 뒤의 상품 환급은 미수금으로 잡는다](../../adr/0538-product-late-items-and-refunds-after-statement.md) | 분야 편 12 |
| ADR-0539 | [환급액에서 뺀 반품 배송비는 수수료 없이 판매자에게 주고, 반품 택배는 판매자가 부르고 비용을 낸다](../../adr/0539-return-shipping-fee-to-seller.md) | 분야 편 12 |
| ADR-0540 | [우리 쪽 초당 한도에 막힌 알림 발송 바퀴는 5초를 기다리지 않고 1초 뒤에 이어 돈다](../../adr/0540-continue-notify-round-after-local-limit.md) | D-24 |
| ADR-0541 | [스태프 화면에서 스캐너를 로그아웃하고, 그 재인증은 스태프 전용 토큰으로 한다](../../adr/0541-staff-reauth-for-scanner-logout.md) | 분야 편 4 |
| ADR-0542 | [폐기된 옛 QR로 통과한 기록은 입장으로 세고 표시한다](../../adr/0542-revoked-key-pass-counts-as-entry-with-flag.md) | 분야 편 13 |
| ADR-0543 | [ticket-svc는 회차마다 입장 시작을 한 줄로 두고 core-svc에서 채우며, 모르면 닫힌 쪽으로 판정한다](../../adr/0543-entry-start-time-per-event-in-ticket-svc.md) | 분야 편 3 |
| ADR-0544 | [리플레이와 연구 파일 받기는 정해 둔 관제 콘솔 출처의 요청도 받는다](../../adr/0544-console-origin-for-replay-downloads.md) | 이 표만 — 보안 규칙을 구현한 세부. 원칙은 보안 편에 있음 |
| ADR-0545 | [취소를 모르는 스캐너가 들여보낸 기록은 입장으로 세고 표시한다](../../adr/0545-pass-after-cancel-counts-as-entry.md) | 분야 편 12 |
| ADR-0546 | [판매 일시정지 동안 흐른 시간만큼 구매 세션을 돌려준다](../../adr/0546-pause-returns-session-time.md) | D-06 |
| ADR-0547 | [HTML에 실린 우리 스크립트 태그는 모두 integrity를 달고, 실행 중 넣는 조각은 같은 빌드의 /_next/static/에서만 온다](../../adr/0547-html-script-integrity-and-runtime-chunk-scope.md) | D-32 |
| ADR-0548 | [통보받은 글쓴이가 같은 공연에 쓴 다른 후기를 자동으로 가리고 사람이 확인한다](../../adr/0548-notified-author-other-reviews.md) | 분야 편 21 |
| ADR-0549 | [허가서 없이 온 긴급 통신사실확인 요청은 설정으로 닫아 두고, 열면 확인과 승인을 거쳐 최소 범위로 낸다](../../adr/0549-emergency-communication-record-requests.md) | 분야 편 21 |
| ADR-0550 | [가입 동의를 나누고, 계약에 필요한 처리는 동의 대신 알린다](../../adr/0550-signup-consents-split.md) | 분야 편 8 |
| ADR-0551 | [고객 문의의 보관 기간을 셋으로 나눈다](../../adr/0551-inquiry-retention-split.md) | DB 설계 편 11 |
| ADR-0552 | [오류 도구로 보내는 사건에서 이용자 가명과 추적 ID를 뺀다](../../adr/0552-error-tool-without-user-and-trace-ids.md) | 분야 편 21 |
| ADR-0553 | [알림톡이 문자로 바뀔 때 발송사가 붙이는 버튼 주소만 '문자에 링크 금지'의 예외로 둔다](../../adr/0553-vendor-button-link-in-sms-fallback.md) | 이 표만 — 앞선 결정의 값과 순서를 구현하며 정한 세부 |
| ADR-0554 | [입장 게이트 구역이 빠진 좌석맵은 판매 승인을 받지 못한다](../../adr/0554-block-sale-review-without-gate-zone.md) | 분야 편 4 |
| ADR-0555 | [개인정보를 지울 때마다 무엇을 지웠는지 남기고, 백업을 되살리면 그 기록대로 다시 지운다](../../adr/0555-erasure-record-and-reapply-after-restore.md) | D-27 |
| ADR-0556 | [소비자분쟁해결기준의 나머지 공연 기준 셋을 따른다](../../adr/0556-remaining-performance-dispute-standards.md) | 이 표만 — CS가 건마다 처리하는 배상 기준. 시스템 구조는 바뀌지 않음 |
| ADR-0557 | [오픈 알림과 취소표 알림을 조각으로 나눠 보내고, 보내기 직전에 회차를 다시 본다](../../adr/0557-open-and-cancellation-alert-broadcast.md) | D-08 |
| ADR-0558 | [소명 요청이 고객에게 전달됐다는 기록이 없으면 표 취소와 이용 제한을 실행하지 않는다](../../adr/0558-appeal-notice-delivery-before-fraud-action.md) | D-01 |
| ADR-0595 | [화면 폼에 폼 라이브러리를 쓰지 않고, 앱 시험은 Node 내장 시험 실행기와 Playwright로 한다](../../adr/0595-no-form-library-and-node-test-for-apps.md) | D-34 |
| ADR-0596 | [좌석 Redis 키는 판매 종료 하루 뒤에, 구매 세션 키는 처음 정한 만료 1분 뒤에 지운다](../../adr/0596-seat-redis-key-expiry-follows-sale-end.md) | DB 설계 편 14 |
| ADR-0597 | [만들지 않은 표 셋을 정본에서 뺀다](../../adr/0597-drop-unused-tables-from-canon.md) | DB 설계 편 13 |
| ADR-0598 | [거래기록 5년은 그 거래에서 마지막으로 일어난 일부터 센다](../../adr/0598-five-years-counted-from-last-transaction-event.md) | DB 설계 편 11 |

---

## 4. 카드 읽는 법

카드는 같은 차례로 되어 있다.

1. **풀려던 문제와 한계**: 단순하게 하면 무엇이 먼저 무너지나.
2. **후보 비교**: 견준 것과 버린 까닭.
3. **어떻게 도나**: 그림과 핵심 규칙.
4. **얻는 것과 치르는 값**: 좋아진 점과 나빠진 점.
5. **바꿀 조건**: 무엇이 달라지면 다시 정하나.
6. **꼬리 질문**: 왜, 대안, 장애, 숫자, 확인.
7. **30초 답**: 말로 할 짧은 답.

말할 때는 '증명했다'보다 '이 조건에서 이렇게 쟀다'고 한다. 모르는 것과 재지 않은 것은 그대로 말한다.
