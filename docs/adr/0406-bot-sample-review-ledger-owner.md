# ADR-0406: 봇 판정 표본 후보 원장의 적재 주인과 보존

- **상태**: 채택(2026-12-03, 추천 적용). BOT-080 잔여(표본 배정 대기)와 F-11-2 감독 결정 1의 '원장 적재 주인 미정'을 닫는다.
- **관련**: [docs/features/bot-defense.md](../features/bot-defense.md) §13·§14, [docs/data.md](../data.md) '봇 의심 판정 라벨' 행, [docs/features/analytics.md](../features/analytics.md) §11, [docs/security/secrets-and-keys.md](../security/secrets-and-keys.md), [docs/review/plans/F-11-2.md](../review/plans/F-11-2.md) '잔여 2026-12-03', [docs/review/plans/BAT-197.md](../review/plans/BAT-197.md), ADR-0171, ADR-0174, ADR-0399
- **관련 ID**: BOT-080, FR-049, OPS-180, OPS-220

## 맥락

- 표본 검토(봇 판정을 사람이 다시 보는 일)는 분석 저장소 ClickHouse의 표본 후보 원장 `bot_sample_review`에서 표본을 뽑는다. 읽는 쪽(ops-svc `bot-review` 모듈의 읽기 어댑터와 배정 작업 `bot-review-assign`)은 BAT-197에서 만들었지만, 표를 만들고 채우는 일은 정본이 'OPS-180·OPS-220'이라고만 적었다. OPS-220은 dbt 사실 15·차원 11로 끝났고 이 표를 만들지 않았다.
- 원장의 `pid`(사람 식별값)는 라벨 반영 호출 `ApplyLabel`에 그대로 넘겨야 한다. trust-svc가 판정 근거 키(`tr:vb:{pid}:E`)를 원문 pid로 찾기 때문이다. 그런데 분석 브론즈·실버는 적재 때 pid를 회차별 가명으로 바꾸므로(docs/features/analytics.md §3.3) dbt 모델로는 원문 pid를 만들 수 없다.
- 판정 사건 `TrustVerdict`의 실시간 판정에는 pid가 없고 대기 번호(`queueEntryId`)만 있다. pid는 사람별 대기 기록 `QueueEntryRecord`(토픽 `telemetry.queue`)에 있다. 두 사건은 다른 토픽에서 다른 때에 온다.
- 정본 보존: 원장(세션 ID와 판정 표시)은 30일이 지나면 세션 ID를 완전히 지우고 봇 탐지 등급별 통계 집계만 남긴다(FR-049, bot-defense §14).

## 결정

1. **원장 자리는 분석 저장소의 `trust` 데이터베이스다.** `trust`는 원문 식별값을 30일만 두는 층(`trust.behavior_raw`와 같은 층)이고 브론즈·실버·골드와 섞지 않는다. 표 셋을 `data/clickhouse/analytics/0004_bot_sample_review.sql`에 둔다.
   - `trust.bot_sample_verdict`: 판정 사본. 실시간 적용 판정(`PASS`·`CHALLENGED`), 그림자 판정(짝 판정 키), 근거가 되는 판정(`CHALLENGE_FAILED`·`HONEYPOT`·`BLOCKED`·사후 라벨 `LABELED_BOT`)만 싣는다. 사건 시각 + 30일 [가정] TTL.
   - `trust.bot_sample_queue`: 대기 기록 사본. 회차·대기 번호·pid·진입 시각만 싣는다. 사건 시각 + 30일 [가정] TTL.
   - `trust.bot_sample_review`: 표본 후보 원장. 읽기 어댑터의 칸 그대로이고, `retain_until`(= `open_at` + 30일)이 지나면 `TTL … GROUP BY event_id, review_batch, applied_verdict`로 세션 가명·pid·판정 키·타임라인·근거를 비우고 세션 수(`sessions`)만 합친 한 줄로 접는다. 이 집계가 정본의 '등급별 통계'이고, 등급은 묶음 × 적용 판정이다 [가정].
2. **적재 주인은 ops-svc `bot-review` 모듈이다.** 두 단계로 나눈다.
   - 사본 적재: ops-svc의 새 실행 파일 `dist/bot-sample-ingest.js`가 묶음 소비자(`runBatchWorker`, 그룹 `peaket.ops-svc-bot-sample.<환경>`)로 `telemetry.trust-verdicts`·`telemetry.queue`를 읽어 사본 두 표에 넣는다. 가명으로 바꾸지 않고, 조사 칸(`journeyId`·`deviceRef`)은 싣지 않는다.
   - 원장 만들기: 배정 작업(`bot-review-assign --due`)이 회차마다 한 번 사본 두 표를 대기 번호로 잇는 `INSERT … SELECT`를 돌린다. 원장에 그 회차 행이 이미 있으면 다시 만들지 않는다. 그 뒤 같은 작업이 `PASSED_SAMPLE`(그리고 둘째 묶음 후보가 있으면 `HUMAN_BASELINE`) 배치를 만든다.
3. **묶음 규칙**: 대기 번호마다 가장 늦은 실시간 적용 판정 하나를 후보로 삼는다. 그 판정의 짝 그림자 판정이 `CHALLENGED`이면 `SHADOW_CHALLENGED`, 아니고 적용 판정이 `PASS`이면 `PASSED`, 둘 다 아니면 후보가 아니다. 적용 판정은 `PASS`→`ALLOW`, `CHALLENGED`→`CHALLENGE`다. 대기 기록이 없는 판정(사전 검증만 하고 대기에 들지 않음)은 후보가 아니다.
4. **회차 오픈 시각**은 그 회차의 첫 실시간 적용 판정 시각으로 둔다 [가정]. 로비가 열린 때라 실제 판매 시작보다 이르거나 같으므로 30일 보존·R2(오픈 + 7일) 기한이 늦어지지 않는다.
5. **배정 스케줄**: CronJob `bot-review-assign`(`deploy/jobs/bot-review-assign.yaml`)이 한 시간마다 `--due`로 돈다. 오픈 24시간 뒤부터 R2 전까지의 회차만 다룬다 [가정]. 실제 이미지 다이제스트·Secret·Service 이름이 준비될 때까지 `suspend: true`다.
6. **사용자와 권한**: 새 쓰기 사용자 `bot_sample_writer`(비밀 `PEAKET_ANALYTICS_BOT_SAMPLE_WRITER_PASSWORD`)는 `trust`의 세 표에만 SELECT·INSERT를 갖는다. `an_ops_reader`는 원장 `trust.bot_sample_review`만 SELECT한다. 사본 두 표는 읽지 못한다.

## 검토한 대안

- **dbt 모델(OPS-220의 길)**: 실버가 pid를 회차 가명으로 바꿔 `ApplyLabel`에 쓸 원문 pid가 없다. 가명을 되돌리는 길을 만들면 ADR-0171의 '분석 갈래와 원문을 잇지 않는다'를 깬다.
- **조사 저장소 `inv`에서 만들기**: 원문 pid·여정 단계가 다 있지만 부정 거래 조사 목적의 자료이고, 분석 저장소와 잇지 않는다(ADR-0171 결정 2).
- **analytics-ingest·ops-rt에 싱크 더하기**: 이미 두 토픽을 읽지만 각각 '가명만 쓴다'·'세션 ID 없음'이 그 작업자의 약속이다. 원문 pid 쓰기를 섞으면 그 약속과 권한이 넓어진다.
- **원장을 뷰로 두기**: 적재 단계가 하나 줄지만 30일 뒤 집계만 남기는 보존을 표 TTL로 걸 수 없다.
- **ClickHouse Kafka 엔진**: DDL만으로 싣지만 local·ci는 스키마 레지스트리가 없고(ADR-0357 결정 4) 운영 Kafka 인증을 ClickHouse에 따로 줘야 한다.

## 결과

- 원장이 생겨 표본 배정이 시험 시드 없이 돈다. 위험 점수 범주·행동 요약 범주는 판정 사건에 없어 빈칸이고, 타임라인은 대기 진입(ENTRY)만 있다. HOLD·PAYMENT와 두 범주는 원천을 더 잇는 후속 몫이다.
- 작업자 배포 단위(Deployment), Kafka 읽기 권한, 실제 ClickHouse Service 이름·비밀, CronJob 이미지 다이제스트는 T4로 남는다.
- 되돌릴 조건: 판정 사건에 pid가 실리거나(계약 변경) 분석 저장소에 원문 30일 층을 따로 두는 결정이 나면, 사본 적재를 그쪽으로 옮긴다.
