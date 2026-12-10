# ADR-0420: 알림 실발송은 운영 밖에서 허용 목록이 없으면 시작하지 않고, SES·SNS·발송 권한은 재사용 Terraform 모듈과 `core-notify-sender` 배포 단위로 설계한다

- **상태**: 채택(2026-12-04, 추천 적용, 알림 갈래 계획 담당). [ADR-0410](0410-production-design-and-low-cost-demo-deployment.md) 결정 4(데모 D의 알림은 허용 목록 수신자만)를 코드 규칙으로 닫고, [ADR-0387](0387-notification-provider-amazon-ses-solapi-web-push.md) 결정 2(SES는 Pod Identity 역할로만)의 실서비스 설계(T3)를 정한다. 계획 [docs/review/plans/F-06-6.md](../review/plans/F-06-6.md) §12. 결정 5의 코드 몫과 결정 6의 새 배포 단위는 감독에게 범위 확인을 올렸다.
- **관련**: [ADR-0387](0387-notification-provider-amazon-ses-solapi-web-push.md), [ADR-0388](0388-booking-confirmed-data-template-provider-event-detail.md)(제공자 웹훅 입구), [ADR-0351](0351-core-notify-sender-dedicated-db-role.md), [ADR-0263](0263-external-security-scan-tools-pinned-semgrep-replaced.md)(Trivy 받아들인 결과), [ADR-0325](0325-two-demo-paths-local-and-cloud.md), [ADR-0418](0418-step-lines-close-at-target-grade.md), [docs/features/notify.md](../features/notify.md) §4.4·§4.9.3·§11, [docs/security/secrets-and-keys.md](../security/secrets-and-keys.md) 'Amazon SES 발송 권한'·'Solapi API 키·웹훅 비밀'·'Web Push VAPID 키쌍', [docs/planning/05-portfolio-scope.md](../planning/05-portfolio-scope.md) §1·§3.1·§7, `deploy/demo/cloud-plan.yaml`
- **관련 ID**: GAT-250, OPEN[58]

## 맥락

- `PEAKET_NOTIFY_TEST_ALLOWLIST`(실제 문자·메일을 받아도 되는 번호·주소 목록)는 2026-12-03 R-850에서 들어왔다. 값이 있으면 SES(아마존 메일 발송 서비스)·Solapi(문자·알림톡 대행사) 전송기가 목록 밖 수신자를 영구 거절한다. 그러나 값은 **선택**이라, 빠지면 아무에게나 보낸다. ADR-0410 결정 4는 D에서 허용 목록 수신자에게만 보낸다고 했는데 코드가 그것을 지키지 않는다(RECLASS 확인, GAT-250 꼬리 'T1 — 결함(D 몫)').
- 로컬 kind 데모(`PEAKET_ENV=local`)도 소유자 비밀 파일에 실제 SES·Solapi 값이 있으면 실제로 보낸다(`tools/local/demo-objects.mjs`의 `demoNotifyEnv`). 같은 위험이다.
- 정본은 SES 발송 권한을 `core-notify-sender` 배포의 서비스 계정에 Pod Identity(EKS가 파드의 서비스 계정에 IAM 역할을 붙여 주는 방식. 정적 키가 없다)로 준다고 적었다(secrets-and-keys, ADR-0387 결정 2). 메시 허용 정책도 identity-svc `BatchGetRecipients`를 `core-notify-sender`에서만 받는다(`deploy/platform/mesh/port-allow.yaml`). 그런데 SES identity(보내는 도메인 등록)·DKIM(메일에 도메인 서명을 붙이는 방식)·configuration set(발송 설정 묶음)·SNS 토픽(결과 사건을 HTTP로 밀어 주는 AWS 알림 통로)·웹훅 구독·발송 IAM을 만드는 Terraform이 없고, 배포 값에도 `PEAKET_NOTIFY_*`·`PEAKET_SES_*`와 ExternalSecret(Secrets Manager 값을 쿠버네티스 Secret으로 옮겨 주는 객체) 참조가 없다.
- SNS가 HTTPS 끝점에 구독을 걸면 끝점이 확인해야 사건이 온다. 지금 코드(`domain/provider-webhook.ts`)는 구독 확인 메시지를 자동 승인하지 않고 403으로 거절한다(F-06-6 C3·F-06-9 N-T29 ① 고정 시험). 확인에 필요한 `Token`은 그 메시지에만 있어 운영자가 확인할 길이 없다. 또 서명 문자열에 `Token`이 빠져 있고(AWS 규격은 구독 확인의 서명 문자열에 `Token`을 넣는다), 평문인 구독 확인 `Message`를 JSON으로 먼저 풀어 실제 확인 메시지는 '모양 오류'로 떨어진다. 정본 §4.9.3의 "기대한 토픽일 때만 확인한다"와 코드가 다르다.

## 결정

1. **허용 목록 필수 범위.** 실운영이 아닌 환경에서 실제 제공자를 쓰면 `PEAKET_NOTIFY_TEST_ALLOWLIST`가 필수다. 실운영은 `PEAKET_ENV`가 `staging`·`prod`·`production`(플랫폼 `PRODUCTION_PEAKET_ENVS`)이거나, `PEAKET_ENV`가 비었고 `NODE_ENV=production`인 경우(플랫폼이 운영으로 보는 경우)뿐이다. 그 밖(`local`·`ci`·`demo`·`test`, 환경 없음)은 `NODE_ENV=production`이어도(데모 D의 이미지가 그렇다) 필수다. 실제 제공자는 메일 `ses`, 문자 `solapi`(알림톡은 같은 Solapi 전송기)다. 채널마다 덮어야 한다: `ses`면 메일 주소 하나 이상, `solapi`면 전화번호 하나 이상. 빠지거나 채널을 덮지 않으면 notify 조립(`fanNotifyProviders`)이 `listen()` 전에 `PEAKET_NOTIFY_TEST_ALLOWLIST`를 가리키며 멈춘다. 전송기를 시험·조립에서 주입해도 이 검사는 건너뛰지 않는다. 오류 문구에는 목록 값을 싣지 않는다. `file`·`fake`·`off`·미설정과 staging·prod 동작은 바꾸지 않는다(운영에서는 지금처럼 선택값이고, 넣으면 그 목록으로 제한한다).
2. **웹 푸시는 허용 목록 대상이 아니다.** 웹 푸시는 사용자가 자기 브라우저에서 구독한 곳에만 가고, 건당 요금이 없고, 전화번호·메일이 없어 목록으로 가릴 수 없다. 데모의 VAPID 키(웹 푸시 서버 서명 키)는 데모 전용 키쌍이고 운영 키가 아니다(운영 키는 OPEN[58], T4).
3. **Terraform 배치.** 재사용 모듈 `infra/modules/notify-ses`가 SES 도메인 identity(DKIM 2048비트, custom MAIL FROM, DNS 레코드는 호스팅 영역이 있을 때만), configuration set `peaket-notify`, SNS 이벤트 목적지(`BOUNCE`·`COMPLAINT`·`DELIVERY`·`REJECT`·`DELIVERY_DELAY`, notify §4.9.3 대응표와 같다), 고객 관리 KMS 키(해마다 자동 교체)로 암호화한 SNS 토픽과 토픽 정책(SES가 이 계정·이 configuration set으로만 게시), 결과 웹훅 HTTPS 구독(원문 전달 끔), 발송 IAM 정책·역할·Pod Identity 연결을 만든다. 스테이징 스택은 `infra/stacks/staging/notify.tf`에서 `var.enable_notify`(기본 false)일 때만 부른다. 플랫폼 모듈(msk-iam·cloudfront-waf·db-secrets)과 스위치로 켜는 스택 파일(observability.tf·karpenter.tf)의 꼴을 따른다. 운영·데모 스택은 생길 때 같은 모듈을 부른다. `terraform apply`는 하지 않는다(T3의 끝).
4. **발송 IAM 최소 권한.** 허용 동작은 `ses:SendEmail`·`ses:SendRawEmail` 둘이고, 자원은 발신 도메인 identity와 configuration set(샌드박스에서 시험 수신 주소를 identity로 검증했으면 그 identity도)이며, 조건 `ses:FromAddress`로 발신 주소 하나만 허락한다. 정본이 허락한 `ses:GetSendQuota`는 지금 코드가 부르지 않고 자원을 `*`로만 줄 수 있어 주지 않는다. 쿼터 지표(notify §4.10.3)를 읽는 코드가 생기면 그 기능이 더하고, Trivy가 잡으면 이 ADR을 고쳐 받아들인 결과로 둔다. 신뢰 정책은 `pods.eks.amazonaws.com`의 `sts:AssumeRole`·`sts:TagSession`이고, Pod Identity 연결은 네임스페이스 `core`·서비스 계정 `core-notify-sender`(모듈 변수 기본값, 정본 이름)다. SMTP 자격 증명·정적 액세스 키는 만들지 않는다.
5. **SNS 구독 확인은 서비스가 하지 않고 운영자가 한다.** 서비스는 `SubscribeURL`을 부르지 않는다(바깥 주소를 대신 부르는 일을 늘리지 않는다, 고정 시험 C3·N-T29 ① 유지). 대신 ① 구독 확인 메시지의 서명 문자열에 `Token`이 있으면 넣고(AWS 규격), ② 서명 확인 뒤 평문 `Message`를 풀기 전에 종류를 갈라 `SUBSCRIPTION_CONFIRMATION`으로 거절하며, ③ 토픽·인증서 주소·서명이 모두 맞은 확인 메시지일 때만 운영 로그 한 줄(`kind: notify-sns-subscription-pending`, `topicArn`, `token`)을 남긴다. 운영자는 그 값으로 `aws sns confirm-subscription --authenticate-on-unsubscribe true`를 부른다(구독 해지에 AWS 인증을 요구해 남이 끊지 못하게 한다). 확인 토큰은 우리 토픽을 우리 끝점에 잇는 일만 할 수 있어 로그에 남겨도 해가 작다. 정본 notify §4.9.3 문장을 이 결정대로 고친다.
6. **배포 값.** 발송 워커는 정본대로 따로 띄우는 배포 단위 `deploy/workloads/core-notify-sender/values.yaml`(같은 core-svc 이미지, 앱 포트·Service 없는 작업자 모드, 선례 admission-ctrl-shadow)에 둔다. 환경과 무관한 값(메일 `ses`·리전 `ap-northeast-2`·configuration set `peaket-notify`·문자·알림톡 `off`·identity gRPC 주소)은 배포 단위 값에, 계정·도메인이 드는 값(`PEAKET_SES_SNS_TOPIC_ARN`, 환경별 발신 주소)은 환경 값(`deploy/envs/<환경>/core-notify-sender.yaml`, 승격이 만든다)에 Terraform 출력 `notify_env`로 채운다. 비밀은 ExternalSecret이 Secrets Manager `peaket/<환경>/notify/<이름>`에서 가져온다(차트가 환경을 붙인다): `notify/vapid-private-key`·`notify/vapid-public-key`·`notify/vapid-subject`·`notify/optout-key`·`notify/topic-key`. 문자를 켤 때 `notify/solapi-api-key`·`notify/solapi-api-secret`·`notify/solapi-webhook-secret`을, 데모 D에서만 `notify/test-allowlist`(허용 목록, 개인정보라 저장소에 두지 않는다)를 더한다. 로컬 kind 데모는 이 배포 단위를 띄우지 않고 지금처럼 core-svc와 데모 비밀(`demoNotifyEnv`, 허용 목록 포함)을 쓴다.
7. **런북 이름.** 사건 대응 런북 RB-01~RB-41은 정본 목차(docs/infra.md §10)와 시험(F0811-1 ①)이 41개로 고정한다. 기능의 켜기·키 교체 절차는 선례(F-09-4·F-09-8)대로 `docs/runbooks/F-06-6-<요약>.md`로 둔다. 비밀 유출 대응은 RB-26을 가리킨다.
8. **데모 비용 항목.** `deploy/demo/cloud-plan.yaml`에 `notify` 칸(기본 꺼짐, 허용 목록 수신자만, 채널별 상한 건수·단가)을 두고, 켜든 끄든 상한 비용을 예산 산술에 넣는다. 알림톡은 템플릿 심사 전(T4)이라 켤 수 없다. 정리 차례에 `notify`(데모 키·허용 목록 비우기)를 넣는다.

## 검토한 대안

| 대안 | 낫다 | 걸린다 | 판단 |
| --- | --- | --- | --- |
| 허용 목록을 `PEAKET_ENV=demo`일 때만 필수로 | 변경이 작다 | 로컬 kind 데모도 실제 값으로 아무에게나 보낸다 | 고르지 않음(결정 1) |
| 운영에서도 허용 목록이 있으면 시작 거부 | 실수로 켠 목록이 고객 알림을 막지 못한다 | staging·prod 동작을 바꾼다. 감독 지시 밖이다 | 고르지 않음. 소유자 결정 대기로 남긴다 |
| 정본대로 서비스가 `SubscribeURL`을 불러 자동 확인 | 운영자 손이 없다 | 바깥 호출이 늘고 고정 시험 C3·N-T29 ①을 뒤집는다 | 고르지 않음(결정 5) |
| SES 결과를 SNS 대신 EventBridge·SQS로 받기 | HTTPS 구독 확인이 없다 | 정본 입구(gw-partner `/v1/notify-webhooks/ses`)와 서명 검증을 버린다 | 고르지 않음 |
| 발송 권한을 core-svc 서비스 계정에 붙이기 | 지금 코드처럼 한 배포로 돈다 | API 파드까지 메일을 보낼 수 있고, 메시가 core-svc의 받는 사람 조회를 막는다 | 고르지 않음(결정 4·6) |
| Terraform을 스테이징 스택 파일 하나로만 | 파일이 적다 | 운영·데모 스택이 같은 자원을 다시 적는다 | 고르지 않음(결정 3) |
| RB-42로 런북을 더하기 | 번호 체계 하나 | RB 41종 고정 시험을 깨고, 사건 대응이 아니라 켜기 절차다 | 고르지 않음(결정 7) |

## 결과와 트레이드오프

- 데모·로컬에서 실제 값으로 시작하려면 허용 목록을 넣어야 한다. 빠지면 무엇이 빠졌는지 오류가 알려 준다.
- 실서비스 배포 전 남는 것(T4 전 코드·소유자 몫): ① `core-notify-sender`만 발송하고 core-svc API 파드는 발송 설정 없이 웹훅만 받게 하는 시작점·설정 범위(지금 `dist/main.js`는 API와 워커를 함께 띄우고, API 파드도 발송 설정을 요구한다), ② 흡수 계정 주소 inbox가 프로세스 메모리라 파드가 나뉘면 POL-034 통지가 실패하는 문제(notify §16, 소유자 결정), ③ 수신 거부 토큰 키의 옛 키 확인(교체하면 옛 메일의 수신 거부 링크가 끊긴다), ④ `ses:GetSendQuota`와 쿼터 지표, ⑤ 데모 D가 EKS가 아니면 Pod Identity가 없어 SES 자격을 어떻게 줄지와, D 이미지의 `NODE_ENV=production` 때문에 메일이 `ses`로 강제되는 문제(F-09-12 결정).
- 실제 SES 계정·도메인 검증·production access·Solapi 계약·VAPID 운영 키·`terraform apply`는 하지 않는다(T4, OPEN[58]).

## 되돌릴 조건

- 소유자가 운영에서도 허용 목록을 막기로 정하면 결정 1의 운영 줄을 고친다.
- 발송 전용 시작점이 생기면 결정 6의 배포 단위가 실제로 뜨고, core-svc 배포 값에서 발송 설정을 뺀다.
- 서비스가 구독을 자동 확인하기로 바꾸면 결정 5와 고정 시험 C3·N-T29 ①을 함께 고친다.
