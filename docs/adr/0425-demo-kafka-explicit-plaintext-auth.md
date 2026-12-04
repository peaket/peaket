# ADR-0425: 데모 환경은 `PEAKET_KAFKA_AUTH=plaintext`를 적었을 때만 평문 Kafka에 붙는다

- **상태**: 승인(소유자 결정 2026-12-04 "허용하고 진행"). 계획 [docs/review/plans/F-03-7-demo.md](../review/plans/F-03-7-demo.md) '감독 결정' D-1 (가). 값이 없을 때의 규칙(로컬·CI만 평문, 그 밖 시작 실패, 코드 리뷰 2026-11-01)은 그대로 두고, 데모의 명시 평문 하나만 더한다.
- **관련**: [docs/streaming.md](../streaming.md) §2.6 'Kafka 연결'·§10 ST-T14, [docs/architecture.md](../architecture.md) §8.3 '전송 구간 암호화 강제', [docs/devops.md](../devops.md) §4.3 '그 밖의 정책'(데모 환경 표시와 `PEAKET_ENV` 일치), [docs/features/control-tower.md](../features/control-tower.md) §9 '접속기록 점검'·C-T60, [ADR-0162](0162-data-request-commander-approval-demo-self-review-waf-expirer-settlement-views.md) 결정 2, [ADR-0418](0418-step-lines-close-at-target-grade.md) 결정 3, [ADR-0410](0410-production-design-and-low-cost-demo-deployment.md) 결정 3
- **관련 ID**: OPS-400, C-T60, ST-T14

## 맥락

- Kafka는 서비스 사이에 사건을 나르는 우편함이다. 운영은 AWS MSK를 쓰고, 서비스는 MSK IAM 인증(AWS 역할로 만든 토큰을 TLS 위에서 내미는 방식)으로 붙는다. 공용 뼈대 `kafkaAuthFromEnv`(`packages/platform/src/msk-iam.ts`)가 환경 값으로 인증을 고른다.
- 지금 규칙: `PEAKET_KAFKA_AUTH`가 없으면 `PEAKET_ENV`가 local·ci일 때만 평문(암호화·인증 없음)이고, 그 밖(demo 포함)은 시작 실패다. 값은 `msk-iam`만 받는다. 값이 빠졌을 때 조용히 평문으로 붙는 일(평문 폴백)을 막으려는 규칙이다(코드 리뷰 2026-11-01, architecture §8.3 '평문 폴백을 막는다').
- 관제 콘솔의 접속기록 점검에는 commander가 한 명뿐인 데모 환경에서만 본인 기록을 '자기 점검(시연)'으로 닫는 길이 있다(ADR-0162 결정 2). 서버가 데모 환경인지는 설정값 `PEAKET_ENV=demo` 하나로 정한다(devops §4.3 '같은 설정값').
- 그런데 데모 모드 ops-svc는 Kafka가 꼭 있어야 뜬다(제어 토픽 소비·명령 사건 소비자가 local·ci 밖에서 필수다). 이 PC에서 띄울 수 있는 Kafka는 Docker 무대의 브로커든 로컬 kind의 브로커든 모두 평문이다. 그래서 지금 코드로는 데모 모드 ops-svc를 로컬 어디에서도 띄울 수 없고, C-T60의 데모 쪽 성공 흐름을 이 PC에서 보는 확인(ADR-0418 결정 3의 T2)을 할 수 없었다.

## 결정

1. **`PEAKET_KAFKA_AUTH=plaintext`를 더한다.** `PEAKET_ENV`가 local·ci·demo일 때만 이 값을 받아 평문을 고른다. 그 밖의 환경(staging·prod 등)이나 `PEAKET_ENV`가 없을 때 이 값이면 시작 실패다.
2. **값이 없을 때의 규칙은 그대로다.** demo에서 `PEAKET_KAFKA_AUTH`가 없거나 빈 글자면 지금처럼 시작 실패다. 평문은 일부러 적어야만 고른다(조용한 폴백 없음).
3. **글자는 정확히 `plaintext`만 받는다.** `plain`·`PLAINTEXT`·`none` 같은 다른 철자는 demo에서도 시작 실패다(`msk-iam`을 정확히 같은 글자로만 받는 것과 같은 규칙).
4. **`msk-iam` 갈래는 바꾸지 않는다.** demo가 실제 MSK를 쓰면 지금처럼 `msk-iam`으로 붙고 세션 이름은 `<작업자>-demo`다.
5. 같은 함수를 쓰는 곳(서비스 소비자·생산자, 제어 토픽 소비, Outbox 릴레이)은 모두 같은 규칙을 받는다. 함수 모양은 그대로라 서비스 코드는 바뀌지 않는다.
6. 이 값을 쓰는 첫 자리는 관제 콘솔 무대의 데모 켜기(`tools/web-checks/console-commands/stage-demo.mjs`, 플래그 `PEAKET_CONSOLE_STAGE_DEMO=1`)다. 무대는 ops-svc 하나만 `PEAKET_ENV=demo`·`PEAKET_KAFKA_AUTH=plaintext`로 띄우고 무대 안 평문 브로커에 붙인다.

## 검토한 대안

| 대안 | 낫다 | 걸린다 | 판단 |
| --- | --- | --- | --- |
| (가) 데모에서만 명시 평문을 받는다(이 결정) | 코드 몇 줄과 단위 시험 하나로 데모 모드 ops-svc를 이 PC에서 띄운다. 조용한 폴백은 여전히 막힌다 | 데모에서 전송 구간 암호화를 느슨하게 하는 결정이라 소유자 확인이 필요했다 | 고른다(소유자 결정) |
| (나) 막힘으로 적고 면접 데모(D, 클라우드)로 넘긴다 | 코드를 바꾸지 않는다 | 데모 쪽 성공 흐름을 면접 기간 전에는 아무도 보지 못한다. D가 MSK(또는 TLS·인증을 갖춘 대체물)를 띄워야 하고 면접 기간에만·예산 안이다 | 쓰지 않는다 |
| (다) 무대 전용 시작 파일로 ops-svc를 `PEAKET_ENV=local`에 데모 모드만 켜서 흉내 낸다 | 플랫폼을 고치지 않는다 | 서버의 데모 판정(`PEAKET_ENV=demo`)과 감사 기록의 데모 표시를 실제로 거치지 않는 가짜라 C-T60 '같은 설정값'을 보지 못한다. 서비스 시작 파일을 따로 베껴 두게 되어 둘이 갈라진다 | 쓰지 않는다 |
| (라) 로컬 Kafka에 TLS·OAUTHBEARER를 켜고 흉내 STS로 MSK IAM 토큰을 받게 한다 | 운영과 같은 인증 길을 탄다 | 토큰은 MSK만 검증하는 AWS 서명 주소라 일반 Kafka 브로커가 검증할 길이 없다(브로커에 따로 만든 자바 검증기가 필요하다) | 할 수 없다 |

## 결과와 위험

- 데모 모드 ops-svc를 이 PC의 Docker 무대에서 띄워 C-T60의 데모 쪽 성공 흐름(T2-15)을 실제 서버와 브라우저로 본다.
- **위험 — 클라우드 데모가 실수로 이 값을 가지면 평문이다.** demo는 이 값을 받으므로, 클라우드 데모 D가 MSK를 쓰는데 배포 값에 `plaintext`가 들어가면 함수는 막지 않는다(브로커가 평문 리스너를 열지 않았다면 연결이 실패해 드러나고, MSK가 평문 리스너를 열었다면 그대로 붙는다).
  - 지금 막는 겹(2026-12-04 확인): ① 스테이징·운영은 함수가 `plaintext`를 던진다. ② 스테이징·운영 정책 `peaket-pod-baseline`(거부 모드)은 파드의 본 컨테이너마다 `PEAKET_ENV`가 env에 직접 있고 그 환경 이름(`staging`·`prod`)과 같아야 받는다(`deploy/policies/kyverno/envs/<환경>/policies.yaml`, 시험 KV-05). 그래서 `PEAKET_ENV=demo`·`local`로 평문을 고르는 파드는 스테이징·운영에 서지 못한다. ③ 클라우드 데모 값(`deploy/envs/demo`)과 스테이징·운영 값(`deploy/envs/staging`·`prod`)은 아직 README뿐이다.
  - ④ 평문 값 자체를 보는 정책(2026-12-05 더함, 같은 묶음 F-03-7-demo의 감독 결정 D-5, 시험 [docs/devops.md](../devops.md) D-T54): `peaket-pod-baseline`이 모든 컨테이너(초기·임시 포함)의 env에 `PEAKET_KAFKA_AUTH=plaintext`가 있으면 거절한다. 세 환경이 같은 식이고 모드만 다르다(스테이징·운영 거부, 데모 감사 — 클라우드 데모에서 실수로 들어가면 기록으로 드러난다). 원천은 `deploy/policies/kyverno/policy-values.yaml`·생성기 `tools/ci/kyverno-policies.mjs`다. 평문 명시만 거부하고, `msk-iam`이나 변수 없음은 통과시킨다(값이 없을 때의 규칙은 함수가 맡는다).
  - 비는 곳: 정책은 env에 값을 직접 적은 항목만 본다. `valueFrom`(ConfigMap·Secret 참조)이나 `envFrom`으로 넣은 값은 입장 때 보이지 않아 거부하지 못한다(`PEAKET_ENV` 검사와 같은 한계). `value` 없는 항목은 `has(e.value)`로 먼저 갈라 통과시킨다(가르지 않으면 평가 오류가 나서 스테이징·운영 Fail은 거부, 데모 Ignore는 통과로 환경마다 갈린다). 이 길은 겹 ①(함수가 스테이징·운영의 `plaintext`를 던짐)이 막는다. 차트(`deploy/charts/peaket-service`)는 `env` 맵을 그대로 내므로 값 파일에 `PEAKET_KAFKA_AUTH: plaintext`를 넣을 수는 있다. 데모 정책은 감사라 클라우드 데모에서 막지 않는다. 클라우드 데모 값 파일의 `plaintext`를 gitops-check가 PR에서 막는 일은 남았다(클라우드 데모 D를 처음 켜는 묶음이 함께 정한다).
- 데모 모드는 그 무대에서 ops-svc 하나뿐이고 나머지 서비스는 local이다. 로컬 kind 데모 오버레이는 ops-svc를 `local`로 띄워(BAT-087) 이 값을 쓰지 않는다.

## 되돌릴 조건과 확인

- 확인: `packages/platform/test/msk-iam.test.ts` 'ST-T14 ④'(local·ci·demo의 `plaintext`만 평문, 그 밖과 환경 없음은 시작 실패, 값 빈 demo는 시작 실패, 다른 철자는 거절, demo `msk-iam` 그대로)와 기존 '인증 값이 빠지면 평문으로 붙지 않는다' 시험. 무대는 `tools/web-checks/console-commands/self-review-demo.spec.mjs`(F-03-7 T2-15 C-T60 ①~③). 정책은 D-T54 ①(정적 `deploy/policies/test/kyverno-policies.test.mjs`)·②(kind 입장 `tools/local/e2e/kyverno.e2e.mjs`).
- 되돌릴 조건: 클라우드 데모가 MSK(또는 TLS·인증을 갖춘 대체물)로만 돌고 로컬 데모 무대가 더는 필요 없으면 demo를 받는 환경에서 빼는 새 ADR을 쓴다.
