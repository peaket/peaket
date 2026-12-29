# ADR-0653: 관제 대시보드에 남아 있던 지표 열셋의 원천을 정하고 '준비 중' 자리를 없앤다

- **상태**: 채택(2026-12-29). 소유자가 "개발할 거면 개발하고 아니면 표시하지 않아야 한다"고 했고, 열셋이 모두 설계에 있어 개발했다. 아래 세부는 추천 적용이다. [ADR-0360](0360-ops-live-push-table-widgets-module-federation-console-headers.md) 결정 9와 [ADR-0356](0356-dashboards-grafana-access-retention-as-code-and-server-error-sdk.md) 결정 6을 잇는다.
- **관련**: [d5](../design/d5-screen-blueprint.md) §7.2, [docs/features/control-tower.md](../features/control-tower.md) §12, [docs/features/offline-gate.md](../features/offline-gate.md), [docs/observability.md](../observability.md) §5·§8, [docs/architecture.md](../architecture.md) §5 '상태가 남는 자동 조치'
- **관련 ID**: SCR-029, OPS-380, C-T30, GAT-360, FE-T46

말 풀이: '원천'은 화면의 숫자가 나오는 곳이다. '게이지'는 지금 값을 그대로 보여 주는 지표다(온도계와 같다).

## 맥락

- 대시보드의 T=0·판매 중 탭에 다섯, 입장 탭에 여덟 지표가 '아직 준비 중인 지표'라는 접힌 묶음에 이름만 있었다. 운영자는 이 묶음으로 아무 판단도 할 수 없다.
- 열셋 모두 d5 §7.2와 control-tower §2에 있는 지표다. 값의 일부는 서비스가 이미 세고 있었고, 일부는 세는 곳이 없었다.

## 결정

1. **화면에 '준비 중' 자리를 두지 않는다.** 값을 줄 서버가 없는 지표는 화면에 이름도 적지 않는다. 원천은 있는데 지금 읽지 못한 것은 '받지 못함'으로 보인다.
2. **대기 순번 게시·상태 조회·제공자 성공률은 Prometheus에서 읽는다**(위젯 키 `queue-file.summary`·`queue-cdn-edge.summary`·`providers.summary`). CDN이 없는 환경(local·ci·demo)은 CDN 칸을 '이 환경에 없음'으로 보인다. 받지 못한 것과 뜻이 다르기 때문이다.
3. **제공자 호출 지표는 정한 제공자만 낸다**(`dependency_requests_total`·`dependency_request_duration_seconds`, 본인확인과 팬의 사람 확인). 이 지표에는 오류 1%를 넘으면 울리는 SEV2 경보가 이미 걸려 있다. 바깥 호출을 모두 세면 파트너의 웹훅 서버가 멈춘 것으로도 새벽에 사람을 부른다. 이용자가 취소했거나 값이 틀린 것은 실패로 세지 않는다.
4. **'걸린 자동 조치'는 조치를 하는 서비스의 상태 게이지로 계산한다**(위젯 키 `ops-auto-actions.list`). 걸린 시각과 풀린 시각도 그 게이지의 지난 값에서 찾는다. 그래서 어느 파드가 답해도 같고, 관제 서버가 다시 떠도 잃지 않으며, 새 표가 필요 없다. 셸이 15초 [가정]마다 조회해 위 상태 바·대시보드·운영 명령이 같은 값을 본다. 늘 여는 흐름의 `autoAction` 사건은 쓰지 않는다.
5. **상태 지표가 있는 조치 일곱만 싣는다**: 자동 증액 멈춤, 결제 신규 진입 정지, 결제사 호출 차단, 결제사 요청 상한 낮춤, 의존 서비스 호출 차단, 실시간 표 대체 표시, 보류 사건. 진입 Degraded 자동 전환, 일괄 환불 자동 정지, 카나리 자동 중단, 배포 잠금은 상태를 내는 지표가 아직 없어 싣지 않는다. 앞의 둘은 경보와 운영 명령·회차 취소 화면에서, 뒤의 둘은 배포 도구에서 본다.
6. **'새로 생긴 오류'는 관제 서버가 Sentry의 읽기 API를 1분 [가정]마다 읽는다**(위젯 키 `errors.summary`). 읽기 전용 토큰(`event:read`)만 쓴다. 새 오류는 마지막 배포 판에서 처음 난 아직 닫지 않은 종류이고 100종까지 센다. 제목은 120자까지만 옮긴다. 주소·토큰·조직 이름(`PEAKET_SENTRY_API_URL`·`PEAKET_SENTRY_API_TOKEN`·`PEAKET_SENTRY_ORG`)이 없는 환경은 '받지 못함'이다. 위젯 값의 원천(`source`)에 `sentry`가 늘어, 이 칸을 앞으로 늘 수 있는 값(`x-extensible-enum`)으로 바꿨다(소유자 승인 2026-12-29).
7. **입장 탭의 집계는 ticket-svc가 더한다**(`GateStatusInsights`). 파트너 화면은 10초마다 현황을 읽으므로, 관제만 보는 집계는 따로 계산해 파트너 조회를 무겁게 하지 않는다. 옛 ticket-svc는 이 묶음을 싣지 않고, 화면은 0이 아니라 '세지 못함'으로 보인다.
   - 분당 입장은 최근 5분 [가정]의 통과 수를 5로 나눈다. 기기가 찍은 시각 기준이라 아직 올라오지 않은 기록은 빠진다.
   - 폐기 목록 판 차이는 기기가 마지막으로 동기화한 뒤 생긴 변경 수로 보인다. 판 번호의 차이보다 '무엇을 모르는가'에 가깝다.
   - 책임자별 예외 통과는 계정 대신 '책임자 1·2'로 보인다. 번호는 처음 올린 차례다([ADR-0643](0643-override-pass-review-in-cs-inbox.md)과 같다).
8. **기기에 스태프가 로그인했는지는 identity-svc가 답한다**(`ListActiveScannerSessions`, ADR-0148이 정했지만 구현이 없던 호출). 관제는 별명을 버리고 참·거짓만 쓴다. 이 호출이나 판정 시간 지표를 읽지 못하면 그 칸만 비우고 현황은 보인다.

## 버린 안

| 안 | 버린 까닭 |
| --- | --- |
| 묶음을 숨기고 개발은 미룬다 | 온세일 판단에 쓰기로 정한 지표다. 숨기면 운영자는 그 판단을 할 수 없다는 사실도 모른다 |
| 자동 조치를 ops-svc가 지켜보며 DB에 시작·끝을 적는다 | 표와 파드 사이 조율이 더 든다. 게이지의 지난 값으로 같은 답을 얻는다 |
| 모든 바깥 호출을 `dependency_requests_total`로 센다 | 결정 3의 까닭 |

## 남는 일

- CDN 적중률 기록 규칙(`peaket:cdn_edge_hit_ratio:15m`)과 한도 사용률(`cdn_quota_utilization_ratio`)은 CDN을 세우는 INF-020이 만든다. 그 전의 스테이징·운영에서는 두 줄이 '받지 못함'이다.
- 실제 Sentry에서 `first-release:latest`가 배포마다 바뀌는지는 토큰을 넣은 뒤 본다(docs/review/docker-checklist.md).
