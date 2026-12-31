# ADR-0717: 파트너 웹훅은 전용 시작점으로 띄우고, 28일 오류 예산을 다 쓰면 운영 승격만 잠근다

- **상태**: 채택 (2026-12-31, 추천 적용. 설계와 코드의 최종 대조에서 나온 배포 설정의 빈칸 RX-05·RC-05·RC-06을 메우며 정한 것이다)
- **관련**: ADR-0078, ADR-0162, ADR-0349, ADR-0351, docs/infra.md §9, docs/devops.md §5.3·§8.2, docs/observability.md §4, docs/features/control-tower.md §5, C-T44, C-T58

## 맥락

- 문서는 파트너 웹훅을 전용 파드 `core-webhook-dispatcher`에서만 보낸다고 적었다. 실제로는 core-svc의 모든 파드가 보냈고, 그 파드들은 DB 비밀 다섯을 함께 가졌다. 파트너가 적은 주소로 요청을 보내는 곳이라 비밀과 떼어 두어야 한다.
- 문서는 28일 오류 예산(최근 28일에 허용한 실패의 몫)을 다 쓰면 운영 배포를 잠근다고 적었다. 실제로는 경보만 있었다.
- 관제가 CDN과 앞단 방화벽을 바꾸는 권한은 문서에만 있고 Terraform에 없었다.

## 결정

1. **웹훅 발송은 core-svc 이미지의 다른 시작점으로 띄운다.** `dist/webhook-dispatcher/main.js`는 발송 원장(core_notify 역할) 주소만 받는다. 다른 DB나 Redis 주소가 있으면 시작하지 않는다. core-svc와 `core-notify-sender`는 `PEAKET_WEBHOOK_WORKER`를 `off`로 둔다. 복제는 둘이다 [가정]. 발송 행을 2분씩 빌려 쓰므로 둘이 같은 웹훅을 함께 보내지 않는다.
2. **예산 잠금은 변경 동결 달력에 함께 적는다.** `freeze-calendar`가 10분마다 Mimir의 `slo:error_budget_remaining:ratio28d`를 읽어 `freeze.json`의 `budgetLock`에 적고, 승격 게이트 `freeze-gate`가 그것을 본다. 새 저장소나 권한을 더하지 않는다.
   - 여정 하나라도 0 이하면 잠근다. 모두 0보다 커지면 저절로 풀린다.
   - 15분 안의 값을 읽지 못하면 앞의 상태를 그대로 둔다. 앞의 상태도 없으면 잠근다. 잠근 여정의 값이 사라진 것은 회복으로 읽지 않는다.
   - 막는 것은 운영 값 파일(`deploy/envs/prod/`)의 승격뿐이다. 게이트웨이·인프라·애드온 변경은 막지 않는다. 긴급 변경(되돌리기, 플래그 끄기, 오토스케일 정지)은 RB-23대로 통과한다.
3. **관제의 엣지 권한은 이름을 정한 자원만 연다.** `infra/modules/ops-edge-control`이 관제용 IP 집합 둘을 만들고, ops-svc에는 그 둘과 대기열 파일 배포 하나를 바꾸는 정책을, `waf-block-expirer`에는 IP 집합 둘만 바꾸는 역할을 준다.

## 고르지 않은 안

- **core-svc를 그대로 띄우고 스위치만 끄기**: 발송 파드도 `dist/main.js`로 뜨면 DB 비밀 다섯과 Kafka 소비까지 함께 가진다. 나누는 까닭이 없어진다.
- **예산 잠금을 CI가 Mimir에 직접 묻기**: CI 러너가 클러스터 안 관측 저장소에 닿아야 한다. 달력은 이미 같은 길로 게이트에 닿는다.
- **예산을 다 쓰면 인프라 변경까지 막기**: 신뢰성을 고치는 변경이 거기에 있다.

## 결과

- 아직 없는 것: 신뢰성을 고치는 새 이미지를 잠금 중에 통과시키는 절차, commander가 잠금을 연장하는 절차, 웹 ACL이 관제용 IP 집합을 보고 막는 규칙, `freeze.json`을 Git에 올리는 봇(T4). 앞의 둘은 소유자가 정한다.
- 실제 클러스터와 AWS에서는 확인하지 않았다. 확인할 것은 docs/review/kubernetes-checklist.md에 있다.
