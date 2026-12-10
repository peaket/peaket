# ADR-0447: ops-svc 경보 웹훅은 전용 포트 8081과 메시 포트 종류 `webhook`으로 받고, Bearer 토큰 파일을 함께 쓴다(2026-12-08)

- **상태**: 채택(2026-12-08, 감독 결정, F-01-11-s5 계획 [docs/review/plans/F-01-11-s5.md](../review/plans/F-01-11-s5.md) §7 1·2). [ADR-0285](0285-mesh-port-allow-source-generated-policies.md) 결정 6(포트 번호)·결정 9(REST 포트의 내부 HTTP 부르는 쪽)를 보충한다. ADR-0285 본문은 고치지 않는다.
- **관련**: [ADR-0145](0145-api-contract-gaps-logout-scanner-version-telemetry-labels.md) 결정 9(경보를 ops-svc가 받는 길), [ADR-0082](0082-istio-ambient-mesh-app-boundary-meshless-portfolio-runs.md)(메시와 메시 없는 실행), [docs/architecture.md](../architecture.md) §3.2 REST 행 끝·§5 '포트별 허용 표', [docs/observability.md](../observability.md) §5 '콘솔이 경보를 받는 길', [docs/security/secrets-and-keys.md](../security/secrets-and-keys.md) 'ops-svc 경보 웹훅 토큰', [docs/security/asvs/control-tower.md](../security/asvs/control-tower.md) 12.1.3·13.2.1.
- **관련 ID**: OPS-140, C-T55, C-T32

## 맥락

- ops-svc는 Alertmanager(경보를 받아 묶고 정한 곳으로 보내는 프로그램)의 웹훅(일이 생기면 상대 서버가 우리 주소를 불러 알려 주는 방식)으로 경보를 받는다(ADR-0145 결정 9). 정본은 '경보 웹훅 포트는 메시 신원 alertmanager만 받는다'고 적는다([docs/architecture.md](../architecture.md) §3.2 REST 행 끝, 286행).
- 그런데 ADR-0285 결정 6의 포트 번호는 REST 8080·지표 9464·업무 gRPC 50051·제어 50061뿐이고, 원천 `deploy/platform/mesh/port-allow.yaml`의 포트 종류도 `rest`·`grpc`·`control`·`metrics` 넷뿐이다. 경보 웹훅 포트의 번호와 꼴이 없다.
- 메시(서비스 사이 연결을 앱 대신 암호화하고 신원을 확인하는 층)는 운영 설계에만 있다. 포트폴리오의 로컬·CI·데모는 메시가 없어 같은 원천으로 만든 NetworkPolicy(파드 라벨로 거르는 쿠버네티스 규칙)만 건다(ADR-0082, ADR-0285).

## 결정

1. **전용 포트 8081.** ops-svc는 경보 웹훅 하나만 받는 리스너를 8081에 따로 연다. 이 포트에는 웹훅 경로 하나만 있다. REST 8080과 지표 9464는 그대로다.
2. **메시 포트 종류 `webhook`.** 포트별 허용 원천에 포트 종류 `webhook`(칸은 `port`·`callers`)을 더하고, ops-svc에 `webhook: { port: 8081, callers: [alertmanager] }`를 둔다. 부르는 쪽 `alertmanager`의 주체는 `cluster.local/ns/observability/sa/alertmanager`, 메시 없는 고르개는 observability 네임스페이스의 `app.kubernetes.io/name: alertmanager` 파드다. 생성기가 운영 정책과 메시 없는 NetworkPolicy를 함께 만든다. REST 8080의 부르는 쪽(ADR-0285 결정 9 표)에는 alertmanager를 넣지 않는다.
3. **Bearer 토큰 파일을 함께 쓴다.** Alertmanager는 비밀 파일 `ops-svc-webhook-token`의 Bearer 토큰을 싣고, ops-svc는 같은 길이로 비교해 없거나 틀리면 401과 보안 사건 로그 줄을 남긴다. 메시가 없는 로컬·CI·데모에서는 NetworkPolicy가 파드 라벨만 보므로, 같은 라벨을 단 다른 파드나 정책이 없는 클러스터에서 경보를 꾸며 넣는 것을 토큰이 막는다. 티켓 중계·증거 수집기 웹훅과 같은 꼴이다(docs/observability.md §5 '경보 보내는 길'). 토큰 보관·교체는 [docs/security/secrets-and-keys.md](../security/secrets-and-keys.md)가 정본이다.

## 검토한 대안

- **REST 8080을 함께 쓰고 alertmanager를 내부 HTTP 부르는 쪽으로 넣는다**: 새 포트 종류가 없어 단순하다. 버린 까닭: 메시의 노드 프록시는 포트 단위로만 거르므로 alertmanager가 ops-svc의 바깥 경로(관제 API 전체)에도 닿는다. 정본의 '경보 웹훅 포트는 메시 신원 alertmanager만 받는다'(architecture.md 286행)와 어긋난다.
- **메시 신원만 쓰고 토큰은 두지 않는다**: ASVS 13.2.1(고정 키 대신 서비스 신원)에 더 맞는다. 버린 까닭: 포트폴리오 실행은 메시가 없어 운영과 같은 보호를 시험할 수 없다.

## 결과와 트레이드오프

- 경보 웹훅이 닿는 범위가 경로 하나로 좁아진다. 대신 ops-svc 파드의 포트가 하나 늘고(공용 차트 `service.extraPorts`), 생성기에 포트 종류 하나가 는다.
- 토큰은 고정 비밀이라 1년마다 교체하고 노출이 의심되면 폐기한다(RB-26).

## 되돌릴 조건

- 운영 메시에서 웨이포인트(경로 단위로 거르는 대리인)를 ops-svc에 붙이게 되면, 경로 단위 규칙으로 8080을 함께 쓰는 안을 다시 본다.
- 포트폴리오 실행에도 메시를 띄우게 되면 토큰을 뺄지 다시 본다.

## 확인

- `tools/ci/alertmanager-config.test.mjs`(받는 곳 `ops-svc`의 Bearer 토큰 파일), `deploy/platform/mesh/test/mesh-policies.test.mjs`(8081은 alertmanager만, 8080·9464에는 alertmanager 없음), `services/ops-svc/test/alertmanager-webhook.test.ts`(401·보안 사건 로그). 시험 ID는 F-01-11-s5 계획 §4.
