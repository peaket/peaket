# ADR-0403: 조사 계산기 이미지, Mimir·Alertmanager 배포 직전 값, 게이트웨이 502·504 수

- **상태**: 채택(2026-12-03, 추천 적용). F-04-19·F-01-10의 남은 배포 쪽 몫(T3, 배포 직전 준비)을 닫는다.
- **관련**: [docs/devops.md](../devops.md) §4.1 산출물 표, [docs/observability.md](../observability.md) §1·§4 '엣지에서 끝난 실패'·§5 '경보 규칙 검사'·'OPS-100 규칙과 이름이 없던 지표', [docs/review/plans/F-04-19.md](../review/plans/F-04-19.md)·[F-04-12.md](../review/plans/F-04-12.md)·[F-01-10.md](../review/plans/F-01-10.md) '잔여 2026-12-03', [deploy/jobs/README.md](../../deploy/jobs/README.md), ADR-0144 결정 7, ADR-0373, ADR-0393
- **관련 ID**: F-04-19, F-01-10, OPS-100, V-T52 ④

## 맥락

- 조사 계산기 `services/inv-forensics`(부정 예매 후보 계산·기록 고정 CLI)에는 이미지가 없었다. ops-svc의 후보 계산 스케줄러는 ops-svc 프로세스 안의 타이머이고, 판마다 `node <PEAKET_INV_FORENSICS_CLI> cluster …`를 자식 프로세스로 띄운다(`deploy/jobs/README.md` '후보 계산 스케줄러'). 그래서 CLI 파일은 ops-svc 컨테이너 안에 있어야 한다. 별도 Job으로 나누면 스케줄러의 진행 중 잠금·마지막 판 기억을 공유하지 못한다는 까닭은 그 README가 이미 적었다.
- 관측 저장소 가운데 Loki·Tempo·Grafana는 F-01-9 T3에서 Helm 값과 Argo CD Application을 얻었지만, Mimir와 Alertmanager는 설정 원천(`mimir/config.yaml`·`runtime-overrides.yaml`, `alertmanager/alertmanager.yaml`·`templates/peaket.tmpl`)만 있고 배포 모양이 없었다.
- 엣지 502·504 기록 규칙(`rules/edge-failures.yaml`)은 게이트웨이가 같은 구간에 502·504로 답한 수 `gateway_502_responses_total`·`gateway_504_responses_total`을 읽는데, 이 이름을 내는 곳이 없었다. 또 규칙이 원천 라벨을 그대로 두고 더하고 빼서, ① 502만 있고 504 시계열이 없는 배포(Envoy는 그 응답 코드가 처음 날 때 통계를 만든다)는 두 값의 덧셈에서 빠지고 ② 게이트웨이 502·504가 한 번도 없는 평상시에는 뺄셈 자체가 비어 엣지 실패 몫이 생기지 않았다.

## 결정

1. **inv-forensics는 이미지 둘로 낸다.**
   - `services/inv-forensics/Dockerfile`: CLI 단독 이미지 `peaket/inv-forensics`. 다른 서비스와 같은 고정 Node 기본 이미지(다이제스트), 잠금 파일대로 설치, 실행 단계 `USER node`, 원본·시험 파일 없음. 듣는 포트가 없고 기본 명령이 `CMD ["node", "dist/main.js"]`라 `docker run <이미지> node dist/main.js snapshot|cluster|freeze …`로 부른다. ENTRYPOINT를 두지 않는 것은 CI 이미지 스모크가 `node /smoke.mjs`를 명령으로 넘기기 때문이다. 조사 담당자가 한 번 돌리는 재계산·고정 확인(T4의 일회 Job)과 CI 이미지 빌드 시험이 이 이미지를 쓴다.
   - `services/ops-svc/Dockerfile`: 같은 빌드 단계에서 inv-forensics를 함께 빌드해 실행 이미지의 `/opt/inv-forensics`에 넣는다(같은 이미지에 굽기). 운영 값은 `PEAKET_INV_FORENSICS_CLI=/opt/inv-forensics/dist/main.js`다. 이 환경 값은 이미지에 굽지 않는다. 켜는 것은 ClickHouse `inv_reader` 자격이 준비된 뒤 배포 값이 한다(T4). 이미지에 구우면 `PEAKET_CORE_HTTP_URL`만 있는 환경에서 스케줄러가 저절로 켜져 ClickHouse 없이 판마다 실패하기 때문이다.
   - CI 이미지 빌드 행렬·변경 범위(`image`), `.dockerignore`, 로컬 데모 이미지 목록(`tools/local/demo-images.mjs`의 도구 이미지)에 넣는다. devops §4.1 산출물 표의 작업 이미지에 더한다.
2. **Mimir·Alertmanager 배포 직전 값.** Loki·Tempo·Grafana와 같은 꼴(차트 저장소 + `$values` 참조, `peaket-platform` 프로젝트, `observability` 네임스페이스, 관측 풀 배치, `peaket-addon` 우선순위)로 둔다.
   - Mimir: `grafana/mimir-distributed` 6.2.3(Mimir 3.2.7) [가정, 2026-12-02 Grafana 차트 색인의 최신 정식 판]. 설정은 `mimir/config.yaml`의 값을 `mimir.structuredConfig`에, 테넌트 보존은 `runtime-overrides.yaml`의 값을 `runtimeConfig`에 같은 내용으로 싣는다. 이 판의 차트 기본은 Kafka 쓰기 큐 구조(ingest storage)이지만 정본 §1은 고전 구조(인제스터 링 3중 복제)이므로 `kafka.enabled: false`·`ingest_storage.enabled: false`로 끈다. 차트 안 MinIO·내장 Alertmanager는 끈다(객체 저장소는 S3, 경보 보내기는 따로 둔 Alertmanager).
   - Alertmanager: `prometheus-community/alertmanager` 2.5.3 [가정, 2026-12-03 차트 저장소 main의 판]. 이미지는 플랫폼 통합 시험과 같은 `prom/alertmanager:v0.35.0` 다이제스트로 고정한다(차트 기본 v0.35.1을 쓰지 않는다). 설정·문구 틀은 원천 파일과 같은 내용으로 싣고, 비밀 파일 일곱은 Secret `peaket-alertmanager-receivers`를 `/etc/alertmanager/secrets`에 읽기 전용으로 건다. Secret 자체와 ExternalSecret은 T4다.
   - 원천 파일과 값이 갈라지지 않는지는 `tools/ci/f01-10-t3.test.mjs`가 본다(Grafana 데이터 소스를 정본 YAML과 견주는 F-01-9 T3와 같은 방식).
3. **게이트웨이 502·504 수는 Envoy 업스트림 응답 통계에서 이름을 바꿔 받는다.**
   - 원천: Envoy Gateway 프록시가 내는 `envoy_cluster_upstream_rq{envoy_response_code, envoy_cluster_name}`. 라우터가 업스트림 응답과 업스트림 실패·시간 초과로 스스로 만든 응답을 이 통계에 함께 센다. 게이트웨이 라우트에는 재시도가 없어(ADR-0009 결정 3) 한 요청이 두 번 세지지 않는다.
   - 긁기: `deploy/platform/observability/prometheus/scrape-gateway-edge.yaml` PodMonitor가 gw-queue·gw-fan 프록시 파드의 `/stats/prometheus`를 15초마다 긁고, 지표 이름표 바꾸기(metric relabeling)로 응답 코드 502·504만 남겨 `gateway_502_responses_total`·`gateway_504_responses_total`로 이름을 바꾼다. Envoy Gateway의 클러스터 이름 `httproute/<네임스페이스>/<라우트>/rule/<n>`에서 라우트 이름으로 `distribution`(queue·api)을 붙이고, 두 배포의 라우트가 아닌 것은 버린다. 어느 라우트가 어느 호스트인지는 `deploy/gateways/gw-*.routes.yaml`이 정본이고, 시험이 그 파일의 호스트와 이 매핑이 같은지 본다.
   - 이름은 바꾸지 않는다. 규칙과 시험이 이미 이 이름을 쓰고 정본 §4 ②는 이름을 정하지 않았다. 이름은 §5 'OPS-100 규칙과 이름이 없던 지표'에 등재한다.
   - 규칙 고침: 기록 규칙 둘(1분 CloudFront 수·게이트웨이 수)을 `sum by (distribution)`으로 모으고, 502·504 한쪽만 있어도 더하며, 5분 뺄셈은 게이트웨이 시계열이 없으면 0을 뺀다.
   - `distribution`(CloudFront 배포 이름, 값은 queue·api 둘)을 §5 '경보 규칙 검사'의 이용자 식별값 허용 목록에 더한다. 이용자 식별값이 아니고 값이 둘뿐이라 시계열 수도 늘지 않는다. §8 허용 라벨(서비스 계측의 라벨)은 그대로다.

## 결과

- 좋은 점: ops-svc 이미지 하나로 스케줄러가 CLI를 부를 수 있고, 조사 담당자는 같은 코드의 단독 이미지를 쓴다. Mimir·Alertmanager도 다른 관측 저장소와 같은 경로로 Argo CD가 끌어갈 수 있다. 엣지 실패 몫이 평상시(게이트웨이 502·504 없음)와 한쪽 코드만 난 때에도 계산된다.
- 나쁜 점: inv-forensics 빌드가 ops-svc 이미지 빌드에 더해져 빌드 시간이 늘고, CLI 코드가 바뀌면 ops-svc 이미지도 새로 승격해야 한다(변경 범위 `image`가 둘 다 고른다). Mimir 차트 값의 키는 helm으로 그려 보지 않았다(이 PC에 helm이 없고 차트를 받지 않았다). Envoy 통계 이름·클러스터 이름 꼴은 Envoy Gateway v1.10 문서에 기댄 것이라 실제 프록시에서 확인해야 한다(T4).
- 되돌릴 조건: 스케줄러를 CronJob으로 나누면(README '나중에 CronJob으로 나눌 때') ops-svc 이미지에서 `/opt/inv-forensics`를 빼고 단독 이미지를 쓴다. 게이트웨이에 응답 코드별 내려보내기 통계나 게이트웨이 히스토그램(ADR-0382 결정 4)이 생기면 그 원천으로 바꾸고 이 PodMonitor를 지운다.
- T4로 남김: 실제 `helm template`·Argo CD 동기화, Mimir 규칙 평가기에 `mimir/rules/` 올리기, Alertmanager 비밀 Secret·ExternalSecret, 실제 Envoy에서 `envoy_cluster_upstream_rq` 이름·라벨 확인, 승격 이미지 다이제스트, ClickHouse `inv_reader` 자격과 `PEAKET_INV_FORENSICS_CLI` 주입.
