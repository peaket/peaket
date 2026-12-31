# data/

분석 저장소의 ClickHouse 이전 파일과 dbt 모델(브론즈 → 실버 → 골드)을 둔다.

- 무엇을 어느 팀이 맡는지: [docs/architecture.md](../docs/architecture.md) §10, 분석 설계: [docs/features/analytics.md](../docs/features/analytics.md)
- `clickhouse/rt/`: 관제 실시간 표(F-04-1, `services/ops-rt`가 이전 실행기로 만든다)
- `clickhouse/bronze/`: 분석 브론즈(F-04-3, `services/analytics-ingest`가 이전 실행기로 만든다)
- `clickhouse/analytics/`: 층별 ClickHouse 사용자·설정 프로필·GRANT와 실버 조회 2년 기록(OPS-210, ADR-0399). 적용 차례는 폴더의 README에 있다
- dbt 프로젝트(F-04-4, wbs 4.3.5): `dbt_project.yml`, `models/`(staging·silver·gold), `macros/`, `seeds/`(고정 차원), `tests/`(A-T21 등), `tests_int/`(실제 ClickHouse 통합 시험)
- 지표 사전·결정 규칙(F-04-5, analytics §6·§7): `models/metrics/metrics.yml`(지표 사전)·`rules.yml`(결정 규칙), 판마다 쌓는 `metric_value`·`quality_check`·`fct_rule_check`(F12)와 현재 판만 읽는 지표 뷰 `mtr_*`. 마감 실행기가 바깥 품질 검사 실패를 `--vars '{quality_failed: [<지표 코드>]}'`로 넘긴다
- 마감 실행기(F-04-6, analytics §3.2·§4·§7): `services/close-runner`가 R0~R3 예정을 찾아 `--vars`로 회차·판·단계를 넘기고, 마감마다 실시간 표(`rt.v_cumulative`)와 골드를 대조하고(어긋난 퍼널 지표는 판정 보류, 못 읽으면 대상 전부 보류, A-T8) R3이면 정산서와 F15·F8도 대조한 뒤 현재 판을 바꾼다. `macros/close.sql`은 R2 판의 온세일 사실(`onsale_run`)과 앞 판의 오래된 날짜별 사실·차원(`carry_run`·`carry_before`)을 잇는다. 기준 자료 파일은 `ref-event/`·`ref-seat-map/`에서 실어 `bronze.brz_intake_log`에 남긴다
- 공연 리포트·파트너 공연 결과(F-04-7·F-04-25·F-07-17~19, analytics §8): `models/metrics/mtr_event_report.sql`(현재 판의 지표 카드·결정 규칙 판정·품질과 단계·판매·결제·공정의 절)과 `models/metrics/partner_sales_gold.sql`(R1부터의 현재 판. 오픈 결과와 최종 결과를 `edition`이 가른다. 단계·판매 속도와 판매량·매진 시각·등급별 판매·환불·판매 곡선, 작은 칸 합치기). ops-svc 리포트 생성기와 파트너 API가 읽는다

로컬 서버(`tools/local/dev-stack.mjs`)는 적재기와 마감 실행기를 함께 돌린다. dbt만 `cd data; uv sync --locked`로 한 번 설치해 두면, 기준 자료 쓰기 → 적재 → 마감 → 리포트가 1분마다 이어지고 관제 대시보드 [종료 후] 탭과 파트너 [공연 결과] 탭에 나온다(ADR-0664).

### 답을 아는 시험 회차

매진, 비매진, 자동 배정, 매표소 판매, 취소가 많은 회차, 회차 전체가 취소된 공연, 같은 공연의 앞 회차까지 일곱과, 매진 회차에서 이름만 지시문으로 바꾼 회차 하나를 로컬 분석 저장소에 싣고, 운영과 같은 마감을 돌려 숫자가 답과 같은지 본다. 모델을 고치면 다시 돌린다. 로컬 ClickHouse 컨테이너와 dbt, 서비스 빌드(`pnpm build`)가 있어야 한다. 다른 회차의 자료는 건드리지 않는다.

```bash
node tools/local/warehouse-fixtures.mjs load     # 싣고 마감하고 견준다(20분 안팎)
node tools/local/warehouse-fixtures.mjs check    # 견주기만
node tools/local/warehouse-fixtures.mjs remove   # 시험 회차만 지우기
```

모델을 고치는 중에는 개발 서버의 마감이 같은 저장소의 뷰를 덮어쓴다. 따로 띄운 ClickHouse에 돌리려면 `PEAKET_FIXTURE_CLICKHOUSE=<컨테이너 이름>:<호스트 포트>`를 준다.

### 분석 도우미의 자료(F-04-32, ADR-0669)

- AI에 보이는 뷰: `models/metrics/assistant/ast_*.sql` 열하나와 설명 `_schema.yml`. 지표를 부르는 말과 기간은 `models/metrics/metrics.yml`에 있다. 고친 뒤 `node tools/ci/assistant-guide.mjs --write`로 ops-svc가 읽는 설명을 다시 만든다(`--write`가 없으면 견주기만 한다).
- AI에 보이는 예시는 `assistant/examples.yml`, 시험에 쓰는 정답 질문 120개는 `assistant/golden-questions.yml`이다. 둘에 같은 질문이나 SQL이 있으면 시험이 실패한다.

```bash
node tools/local/assistant-eval.mjs answers      # 정답 SQL이 모두 도는지. AI를 부르지 않는다
node tools/local/assistant-eval.mjs rehearse     # 흉내 AI로 채점기 보기. 돈이 들지 않는다
node tools/local/assistant-eval.mjs run --yes    # 실제 AI로 재기. 접속 키 둘이 있어야 하고 돈이 든다
```

## dbt 실행

의존성은 해시가 든 잠금 파일로만 설치한다(docs/devops.md §4.4).

```bash
cd data
uv sync --locked
# 연결: PEAKET_ANALYTICS_CLICKHOUSE_HOST·_PORT·_USER·_PASSWORD (운영 사용자 an_transform)
PYTHONUTF8=1 .venv/Scripts/dbt build --profiles-dir . --vars '{event_id: <회차 UUID>, run_id: <판 UUID>, stage: R0}'
PYTHONUTF8=1 .venv/Scripts/dbt run-operation swap_current_run --profiles-dir . --args '{event_id: <회차>, run_id: <판>}'
# 통합 시험(Docker 잠금을 잡은 뒤, 먼저 `pnpm --filter @peaket/close-runner build`)
PYTHONUTF8=1 .venv/Scripts/python -m unittest tests_int.test_dbt_models tests_int.test_metrics_rules tests_int.test_close_runner -v
```

마감 실행기 한 번(데모 시계)은 저장소 뿌리에서 다음과 같이 돌린다. 기준 자료 폴더가 있으면 먼저 싣는다.

```bash
PEAKET_ENV=local PEAKET_ANALYTICS_CLICKHOUSE_HOST=127.0.0.1 PEAKET_ANALYTICS_CLICKHOUSE_USER=... PEAKET_ANALYTICS_CLICKHOUSE_PASSWORD=... \
PEAKET_DBT_BIN=data/.venv/Scripts/dbt.exe PEAKET_DBT_PROJECT_DIR=data PEAKET_CLOSE_INTAKE_DIR=<수집 폴더> \
node services/close-runner/dist/main.js run-once --now 2026-03-06T03:40:00Z
```

단계 마감(`STAGE`)은 사실·지표 빌드 뒤 ops-svc 내부 경로로 통계작성 가명정보 처리 기록을 남긴다(OPS-210). local·ci는 이 호출을 끄고, 운영·스테이징·데모는 `PEAKET_OPS_HTTP_URL`과 `PEAKET_INTERNAL_TOKEN`이 없으면 시작하지 않는다.

Windows는 `PYTHONUTF8=1`이 있어야 한글이 든 파일을 읽는다. 리눅스는 `.venv/bin/dbt`다.
