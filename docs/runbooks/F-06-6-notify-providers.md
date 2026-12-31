# F-06-6 알림 대행 켜기·키 교체: 메일(SES)·결과 구독(SNS)·문자(Solapi)·데모 허용 목록

- **독자와 용도**: 플랫폼 담당·알림 담당이 알림 발송 대행(메일 SES, 문자·알림톡 Solapi, 웹 푸시)을 실제로 켜고, 결과 웹훅 구독을 확인하고, 키를 바꾸고, 끌 때 따라 하는 절차다. SES(Amazon Simple Email Service)는 아마존의 메일 발송 서비스이고, SNS(Simple Notification Service)는 SES의 발송 결과(반송·스팸 신고·도착)를 우리 HTTPS 입구로 밀어 주는 AWS 알림 통로다. Solapi는 문자·카카오 알림톡 대행사다.
- **정본**: [ADR-0420](../adr/0420-notify-demo-allowlist-and-ses-terraform-design.md)(허용 목록 필수 범위·Terraform 배치·발송 IAM·구독 확인·배포 값·데모 비용), [ADR-0387](../adr/0387-notification-provider-amazon-ses-solapi-web-push.md), `docs/features/notify.md` §4.4(채널별 보내기)·§4.9.3(제공자 웹훅 입구)·§11(관측 지표·경보), `docs/security/secrets-and-keys.md`의 'Web Push VAPID 키쌍'·'Web Push Topic 키'·'수신 거부 토큰 키'·'Amazon SES 발송 권한(IAM 역할)'·'Solapi API 키·웹훅 비밀' 행과 관리 규칙 6·9. 정본과 다르면 정본이 이긴다.
- **경계**: 이 문서의 실제 실행(AWS `terraform plan`·`apply`, SES 도메인 검증·production access, SNS 구독 확인, Solapi 계약, VAPID 운영 키, 실제 발송)은 **T4**이고 아직 **미실행**이다. T3에서는 아래 정적 확인까지 했다. 예시의 주소는 `@peaket.example`, 번호는 `010-0000-0000` 꼴, 계정은 `<계정>` 자리표시만 쓴다.
- **정적 확인(저장소 뿌리)**:

  ```bash
  terraform fmt -check -recursive infra
  terraform -chdir=infra/modules/notify-ses init -backend=false
  terraform -chdir=infra/modules/notify-ses validate
  node --test tools/ci/f06-6-t3.test.mjs
  node --test deploy/workloads/test/notify-sender.test.mjs
  node --test tools/local/demo-notify.test.mjs
  node tools/local/demo.mjs cloud-plan --check
  ```

## 1. 준비(소유자 몫)

- **계정·상태**: 스테이징 AWS 계정, Terraform 상태 버킷, 공개 호스팅 영역 `peaket.example`(DNS 레코드를 자동으로 넣을 때), EKS 클러스터(Pod Identity를 붙일 때)가 있어야 한다. 순서는 `infra/stacks/staging/README.md` '적용 순서'다.
- **비용**: `var.enable_notify`를 켜면 결과 토픽의 고객 관리 KMS 키(우리가 만든 암호화 키) 하나가 달마다 요금을 낸다. 메일은 건당 요금이다(단가 `docs/features/notify.md` §4.10.4). 켜기 전에 가격표를 다시 읽고 소유자가 승인한다.
- **대행사 계약**: 문자·알림톡을 켤 때만 Solapi 계약·발신번호 등록·카카오 채널·템플릿 심사가 필요하다(§5).
- **승인**: 이 문서의 어느 단계도 소유자 승인 없이 실행하지 않는다. 온세일 윈도우(오픈 10분 전~60분 뒤)와 변경 동결 창은 피하고 정비 시간(04:00~06:00 KST [가정])에 한다(POL-028·POL-041).

## 2. 이메일(SES) 켜기

1. 커밋하지 않는 `infra/stacks/staging/terraform.tfvars`에 `enable_notify = true`를 넣는다. SES 샌드박스(새 계정은 검증한 주소에만, 하루 200통·초당 1통 보낼 수 있는 시험 상태)에서 받을 시험 주소는 `notify_sandbox_recipient_emails`에만 적는다(개인정보라 예시 파일·저장소에 두지 않는다).
2. `terraform -chdir=infra/stacks/staging plan`으로 계획을 본다(이 문서는 설명만 하고 실행하지 않았다). 계획에 다음이 있어야 한다: SES 도메인 identity `notify.staging.peaket.example`(DKIM 2048비트), custom MAIL FROM `bounce.notify.staging.peaket.example`, DNS 레코드(DKIM CNAME 셋, MAIL FROM MX·SPF, DMARC TXT), configuration set `peaket-notify`와 SNS 결과 목적지(사건 다섯), KMS 키·별칭, SNS 토픽·토픽 정책·HTTPS 구독, 발송 IAM 정책·역할. 교체(삭제 뒤 생성)가 있으면 소유자가 다시 승인한다.
3. 적용 뒤 도메인을 확인한다.
   - **DKIM**(메일에 도메인 서명을 붙여 위조를 막는 방식): `aws sesv2 get-email-identity --email-identity notify.staging.peaket.example`의 `DkimAttributes.Status`가 `SUCCESS`, `VerifiedForSendingStatus`가 `true`여야 한다. 호스팅 영역을 주지 않았으면(`hosted_zone_id = ""`) 출력 `dkim_tokens` 셋으로 `<토큰>._domainkey.<도메인>` CNAME `<토큰>.dkim.amazonses.com`을 손으로 넣는다.
   - **MAIL FROM**(반송 주소 도메인을 발신 도메인 아래로 맞춰 SPF를 통과시키는 설정): 같은 명령의 `MailFromAttributes.MailFromDomainStatus`가 `SUCCESS`여야 한다. MX를 못 찾으면 SES는 보내지 않는다(`REJECT_MESSAGE`).
   - **DMARC**(받는 쪽이 SPF·DKIM 실패 메일을 어떻게 다룰지 알리는 정책): `_dmarc.notify.staging.peaket.example` TXT가 `v=DMARC1; p=none`으로 시작해야 한다. 집계 보고를 2주 [가정] 본 뒤 모듈 변수 `dmarc_policy`를 `quarantine`, 다시 `reject`로 올린다.
4. **샌드박스에서 production access로**: 샌드박스에서는 검증한 수신 주소에만 보낸다(시험 주소는 받는 사람이 검증 메일의 링크를 누른다). 실제 고객에게 보내려면 소유자가 SES production access를 요청한다(심사는 보통 96시간 안). 승인 뒤 쿼터를 확인하고 `PEAKET_NOTIFY_MAIL_RATE_PER_SEC`를 계약 한도 안으로 올린다(§4).
5. 결과 웹훅 구독은 이 단계에서 '확인 대기'다. §3으로 간다.

## 3. SNS 결과 구독 확인

서비스는 구독 확인 주소(`SubscribeURL`)를 부르지 않는다(바깥 주소를 대신 부르는 일을 늘리지 않는다, ADR-0420 결정 5). 대신 운영자가 확인한다.

1. 적용 직후 SNS가 gw-partner 입구 `/v1/notify-webhooks/ses`로 구독 확인 메시지를 보낸다. core-svc는 토픽(`PEAKET_SES_SNS_TOPIC_ARN`)·인증서 주소(`sns.ap-northeast-2.amazonaws.com`)·시각·서명이 모두 맞을 때만 403으로 거절하면서 운영 로그 한 줄을 남긴다.

   ```json
   {"level":"warn","kind":"notify-sns-subscription-pending","topicArn":"arn:aws:sns:ap-northeast-2:<계정>:peaket-staging-notify-ses-events","token":"<확인 토큰>"}
   ```

2. 로그 저장소에서 `notify-sns-subscription-pending` 줄을 찾는다(예: Loki `{namespace="core"} |= "notify-sns-subscription-pending"`). `topicArn`이 우리 토픽이 아니면 멈추고 알림 담당에게 알린다(토픽이 다르면 서비스는 로그를 남기지 않으므로 설정이 틀린 것이다).
3. 그 값으로 구독을 확인한다. `--authenticate-on-unsubscribe true`는 구독 해지에 AWS 인증을 요구해 남이 구독을 끊지 못하게 한다.

   ```bash
   aws sns confirm-subscription \
     --topic-arn "<로그의 topicArn>" \
     --token "<로그의 token>" \
     --authenticate-on-unsubscribe true
   ```

4. `aws sns list-subscriptions-by-topic --topic-arn "<토픽 ARN>"`에서 그 구독의 `SubscriptionArn`이 `PendingConfirmation`이 아니어야 한다. 이후 `notify_provider_webhook_rejected_total{provider="ses",reason="SUBSCRIPTION_CONFIRMATION"}`가 더 오르지 않는다.
5. 확인을 오래 미뤄 구독이 사라졌거나 토큰이 듣지 않으면 `terraform -chdir=infra/stacks/staging apply`로 구독을 다시 만들고 이 절을 다시 한다. 확인하지 않은 HTTPS 구독은 Terraform이 지우지 못하니 콘솔에서 지운다.
6. 확인 토큰은 우리 토픽을 우리 끝점에 잇는 일만 할 수 있어 로그에 남겨도 해가 작다(ADR-0420 결정 5). 그래도 로그를 바깥에 붙여 넣지 않는다.

## 4. core-notify-sender 값 채우기

`core-notify-sender`는 같은 core-svc 이미지로 발송 워커만 따로 띄우는 배포 단위다(앱 포트·Service 없음). 서비스 계정 이름이 `core-notify-sender`이고, SES 발송 권한은 이 서비스 계정에 EKS Pod Identity(EKS가 파드의 서비스 계정에 IAM 역할을 붙여 주는 방식, 정적 키 없음)로만 붙는다.

1. **환경과 무관한 값**은 `deploy/workloads/core-notify-sender/values.yaml`에 있다(메일 `ses`, 리전 `ap-northeast-2`, configuration set `peaket-notify`, 초당 1통, 문자·알림톡 `off`, identity gRPC 주소).
2. **환경 값**(`deploy/envs/<환경>/core-notify-sender.yaml`, 승격이 만든다)에 Terraform 출력 `notify_env`를 옮긴다: `terraform -chdir=infra/stacks/staging output -json notify_env`의 `PEAKET_SES_SNS_TOPIC_ARN`·`PEAKET_NOTIFY_MAIL_FROM`·`PEAKET_NOTIFY_MAIL_FROM_DOMAIN`. 발송 IAM 정책의 `ses:FromAddress` 조건이 Terraform의 발신 주소 하나만 허락하므로 두 값이 같아야 한다.
3. **비밀**은 ExternalSecret(Secrets Manager 값을 쿠버네티스 Secret으로 옮겨 주는 객체)이 `peaket/<환경>/<경로>`에서 가져온다. 값 파일에는 환경 안쪽 경로만 있다.

   | 서비스가 읽는 이름 | Secrets Manager 경로(환경 안쪽) | 값 |
   | --- | --- | --- |
   | `PEAKET_VAPID_PRIVATE_KEY` | `notify/vapid-private-key` | 웹 푸시 서버 서명 개인키(P-256, PEM 또는 JWK) |
   | `PEAKET_VAPID_PUBLIC_KEY` | `notify/vapid-public-key` | 그 공개키(비압축 점 base64url). 시작할 때 개인키에서 다시 계산해 견준다 |
   | `PEAKET_VAPID_SUBJECT` | `notify/vapid-subject` | `mailto:` 또는 `https:` 연락 주소(예 `mailto:notify@peaket.example`) |
   | `PEAKET_NOTIFY_OPTOUT_KEY` | `notify/optout-key` | 수신 거부 토큰 키(base64url 32바이트 이상) |
   | `PEAKET_NOTIFY_TOPIC_KEY` | `notify/topic-key` | 웹 푸시 Topic 키(base64url 32바이트 이상) |
   | `PEAKET_INTERNAL_TOKEN` | `shared/internal-token` | 보내기 직전에 purchase-svc에서 주문의 알림 내용을 읽는 내부 토큰. purchase-svc와 같은 값이다. 틀리면 예매 확정 알림이 나가지 않는다 |

   32바이트 키는 운영자 PC에서 `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`로 만들어 바로 Secrets Manager에 넣고 화면·파일에 남기지 않는다. VAPID 키쌍은 Node `crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })`로 만든다.
4. 클러스터가 생겼으면 `enable_notify_pod_identity = true`로 다시 적용해 역할을 `core/core-notify-sender`에 붙인다.
5. 이 값 파일만으로는 아직 파드가 뜨지 않는다. 지금 `dist/main.js`는 API와 발송 워커를 함께 띄우고, DB 주소(`core_notify` 역할)·내부 토큰 같은 core-svc 공통 비밀의 배선이 없다(ADR-0420 남는 것 ①, §10).

## 5. 문자·알림톡(Solapi) 켜기

1. 소유자가 Solapi 계약·발신번호 등록을 끝내고, 문자 발송 키의 허용 IP에 `core-notify-sender`의 고정 NAT 공인 IP만 넣는다(전송자격인증제, secrets-and-keys 'Solapi API 키·웹훅 비밀' 행). 키 권한은 문자·알림톡 발송과 템플릿 등록·조회·검수만 준다.
2. Secrets Manager에 세 값을 넣는다.

   | 서비스가 읽는 이름 | Secrets Manager 경로(환경 안쪽) |
   | --- | --- |
   | `PEAKET_SOLAPI_API_KEY` | `notify/solapi-api-key` |
   | `PEAKET_SOLAPI_API_SECRET` | `notify/solapi-api-secret` |
   | `PEAKET_NOTIFY_SMS_WEBHOOK_SECRET` | `notify/solapi-webhook-secret`(원래 비밀이 아니라 `SHA1(secret)`의 소문자 hex 40자, 아래 단계 4) |

3. 값 파일의 `externalSecret.data`에 위 세 행을 더하고, env를 `PEAKET_NOTIFY_SMS_PROVIDER: solapi`로 바꾸며 `PEAKET_SOLAPI_SENDER_NUMBER`(등록한 발신번호, 예 `02-0000-0000`)와 `PEAKET_NOTIFY_SMS_RATE_PER_SEC`(계약 한도 안)를 더한다.
4. 웹훅 비밀은 원래 비밀(base64url 32바이트 이상)을 만든 뒤 `SHA1(secret)`의 소문자 hex 40자를 계산해 `notify/solapi-webhook-secret`에 넣는다(코드는 그 hex를 그대로 HMAC 키로 쓰며 SHA-1을 계산하지 않는다, notify §4.9.3). Solapi 콘솔의 결과 웹훅 주소를 gw-partner `/v1/notify-webhooks/solapi`로 두고 콘솔에는 **원래 비밀**을 넣는다. 틀리면(원래 비밀을 넣었거나 hex가 아니면) 서비스가 시작을 거부하거나 결과 웹훅이 모두 서명 거절로 바로 드러난다(상태 코드는 아래 교체 표 참고).
5. 알림톡은 카카오 채널(PF)·템플릿 심사가 끝난 뒤에만 `PEAKET_NOTIFY_ALIMTALK_PROVIDER: solapi`와 `PEAKET_SOLAPI_ALIMTALK_PF_ID`를 넣는다(T4). 템플릿 번호는 관제 '알림 템플릿'에서 사용 중으로 바꾼 것을 읽으므로 `PEAKET_OPS_HTTP_URL`과 `PEAKET_INTERNAL_TOKEN`이 있어야 한다(ADR-0660). `PEAKET_SOLAPI_TEMPLATE_IDS`는 관제 서버를 읽지 못할 때의 비상 기본값이고 없어도 된다. 문안이 틀려 멈출 때는 관제에서 긴급 중지한다. 발송 서버가 관제 서버에 닿지 못하는 때(로그 `notify-template-ledger-unreadable`)는 긴급 중지가 반영되지 않으므로 `PEAKET_NOTIFY_ALIMTALK_PROVIDER`를 `off`로 바꾼다. 문자가 `solapi`가 아니면 알림톡은 켤 수 없다. 템플릿을 제출하기 전에 ops-svc 환경 값에 `PEAKET_PUBLIC_ORIGIN`(팬 웹의 실제 https 출처)과 `PEAKET_SOLAPI_CHANNEL_ID`를 넣는다. 버튼 주소가 이 값에서 나오고 승인 뒤에는 고칠 수 없다. 출처가 없으면 제출이 503으로 닫힌다. 반려 경보를 세려면 core-svc에 `PEAKET_SOLAPI_TEMPLATE_REJECT_CODES=1042,1043,1057,3103,3105`를 넣는다(notify §18).

## 6. 데모(D)에서 켜고 끄기

데모는 운영이 아니므로 실제 대행사(메일 `ses`, 문자 `solapi`)를 쓰면 **허용 목록이 필수**다(ADR-0420 결정 1). 목록(`PEAKET_NOTIFY_TEST_ALLOWLIST`, 받아도 되는 번호·메일을 쉼표로 이은 값)이 없거나 켠 채널을 덮지 않으면(메일이면 주소 하나 이상, 문자면 번호 하나 이상) core-svc가 시작하지 않는다. 목록 밖 수신자는 대행사를 부르기 전에 영구 거절된다. 웹 푸시는 사용자가 자기 브라우저에서 구독한 곳에만 가므로 목록 대상이 아니고, 데모 전용 VAPID 키쌍을 쓴다.

- **켜기(클라우드 데모)**:
  1. Secrets Manager `peaket/demo/notify/test-allowlist`에 목록을 넣는다(예 `010-0000-0000, demo-owner@peaket.example`). 개인정보라 저장소에 두지 않는다.
  2. 데모 환경 값의 ExternalSecret에 `PEAKET_NOTIFY_TEST_ALLOWLIST ← notify/test-allowlist` 행을 더한다(`deploy/envs/demo/README.md`).
  3. `deploy/demo/cloud-plan.yaml`의 `notify.enabled`를 `true`로 바꾸고 `node tools/local/demo.mjs cloud-plan --check`로 알림 상한 비용(켠 채널의 상한 건수 × 단가)까지 예산 안인지 본다. 알림톡은 켤 수 없다.
- **켜기(로컬 kind 데모)**: `.cache/peaket-tools/demo-secrets/secrets.json`의 `notify`에 SES·Solapi 값과 `testAllowlist`(글자 또는 배열)를 넣는다. `demoNotifyEnv`가 Secret `demo-core`로만 옮긴다. `notify.sms.webhookSecret`에는 원래 비밀이 아니라 Secrets Manager에 넣는 것과 같은 `SHA1(secret)`의 소문자 hex 40자를 넣는다(§5 단계 4). 원래 비밀은 Solapi 콘솔에만 두며, 꼴이 틀리면 무대가 올리기 전에 칸 이름만 적고 멈춘다(값은 찍지 않는다).
- **끄기**: `notify.enabled`를 `false`로 되돌리고 `cloud-plan.yaml`의 정리 차례 `notify`(데모 발송 키 폐기와 허용 목록 비우기)를 한다: 데모용 Solapi 시험 키를 폐기하고, SES 샌드박스 수신 identity를 지우고, `notify/test-allowlist` 값을 지운다.
- **남는 것**: 데모 D가 EKS가 아니면 Pod Identity가 없어 SES 자격을 어떻게 줄지, D 이미지의 `NODE_ENV=production` 때문에 메일이 `ses`로 강제되는 문제는 F-09-12 결정이다(ADR-0420 남는 것 ⑤).

## 7. 키 교체

정비 시간(04:00~06:00 KST [가정])에 하고 온세일 윈도우·변경 동결 창·대량 발송 창은 피한다(secrets-and-keys 관리 규칙 6). 환경 값은 파드가 뜰 때 읽으므로 Secrets Manager 새 판을 넣은 뒤 `core-notify-sender`(지금은 core-svc도)를 다시 띄운다.

| 키 | 주기 | 차례 | 주의 |
| --- | --- | --- | --- |
| Web Push VAPID 키쌍 | 노출 사고 때만 | 개인키·공개키·`sub` 세 값을 함께 새 판으로 넣고 다시 띄운다 | 바꾸면 모든 브라우저 구독을 다시 받아야 한다. 공개키가 개인키와 맞지 않으면 시작하지 않는다(§9) |
| Solapi API 키·시크릿 | 1년(또는 계약 주기) | 새 키 발급(같은 허용 IP·권한) → `notify/solapi-api-key`·`notify/solapi-api-secret` 새 판 → 다시 띄움 → 발송 확인 → 옛 키 폐기 | 옛 키를 먼저 폐기하면 그 사이 문자가 재시도로 밀린다 |
| Solapi 웹훅 비밀 | 1년 | Solapi 콘솔의 웹훅 비밀(원래 비밀)과 `notify/solapi-webhook-secret`(그 `SHA1(secret)` hex)을 같은 창에 바꾼다 | 두 값이 다른 동안 결과 웹훅이 서명 거절(403)되고 Solapi가 다시 보낸다 |
| 수신 거부 토큰 키 | 1년 [가정] | `notify/optout-key` 새 판 → 다시 띄움 | 지금 코드는 옛 키로 확인하지 않아, 바꾸면 이미 보낸 메일의 수신 거부 링크가 끊긴다(ADR-0420 남는 것 ③). 노출이 의심될 때만 바로 바꾼다 |
| Web Push Topic 키 | 1년 [가정] | `notify/topic-key` 새 판 → 다시 띄움 | 그 순간 보내는 중인 알림만 옛 알림을 대신하지 못한다 |
| SES 발송 권한(IAM 역할) | 1년 검토 | 정적 키가 없으므로 교체할 값이 없다. 신뢰 정책·권한을 Terraform(`infra/modules/notify-ses`)으로 검토한다 | 노출이 의심되면 역할 세션을 끊고 정책을 고친다 |
| 결과 토픽 KMS 키 | 해마다 자동 | KMS 자동 교체(`enable_key_rotation`) | 끄기·삭제 예약은 두 사람 승인, 삭제 대기 30일(관리 규칙 9) |

비밀이 새었거나 새었을 수 있으면 이 표가 아니라 [RB-26](RB-26.md)을 따른다.

## 8. 끄기·되돌리기

- **메일 발송만 잠시 멈추기**: `aws sesv2 put-configuration-set-sending-options --configuration-set-name peaket-notify --no-sending-enabled`. 작업은 재시도로 쌓이고 쓸모 기한을 넘으면 `EXPIRED`가 된다. 되돌리기는 `--sending-enabled`다.
- **발송 워커 멈추기**: `kubectl -n core scale deploy/core-notify-sender --replicas=0`. 지금은 core-svc API 파드도 워커를 돌리므로 그것만으로는 멈추지 않는다(§10 남는 것 ①).
- **문자 끄기**: env `PEAKET_NOTIFY_SMS_PROVIDER: "off"`로 되돌리고 Solapi 세 행을 뺀다. 알림톡도 함께 꺼진다.
- **자원 지우기**: `enable_notify = false`로 계획·적용한다. 확인하지 않은 HTTPS 구독은 Terraform이 지우지 못하니 콘솔에서 지운다. KMS 키는 30일 삭제 대기 뒤 사라진다. 지우기 전 결과 토픽에 남은 사건은 버려진다.
- **허용 목록 실수**: 운영(staging·prod)에서는 허용 목록이 필수가 아니다. 운영에 목록을 넣으면 목록 밖 고객 알림이 모두 영구 거절(`DEAD`)되므로, 운영 값에서 `PEAKET_NOTIFY_TEST_ALLOWLIST`를 빼고 다시 띄운다.

## 9. 시작 거부·오류별 조치

core-svc는 아래 문구로 `listen()` 전에 멈춘다(fail-closed). 문구에 목록 값·비밀 값은 없다.

| 문구(앞부분) | 까닭 | 조치 |
| --- | --- | --- |
| `PEAKET_NOTIFY_TEST_ALLOWLIST가 메일(…)·문자·알림톡(…) 채널을 덮지 않는다` | 운영 밖(demo·local·ci·test, 환경 없음)에서 실제 제공자를 쓰는데 목록이 없거나 그 채널을 덮지 않는다 | §6대로 목록을 넣는다. 실제 발송이 필요 없으면 provider를 `file`·`fake`·`off`로 둔다 |
| `PEAKET_NOTIFY_TEST_ALLOWLIST의 메일이 올바르지 않다`·`…전화번호가 국내 번호가 아니다` | 목록 값 모양이 틀렸다 | 쉼표로 이은 국내 번호·메일만 넣는다 |
| `PEAKET_SES_SNS_TOPIC_ARN가 없다(SES 결과 SNS 토픽, Secrets Manager)` | 환경 값에 결과 토픽이 없다 | §4의 `notify_env`에서 옮긴다 |
| `PEAKET_VAPID_PRIVATE_KEY·PEAKET_VAPID_PUBLIC_KEY가 없다(운영 VAPID 키쌍, Secrets Manager)` | ExternalSecret이 VAPID 값을 못 가져왔다 | `notify/vapid-private-key`·`notify/vapid-public-key` 경로와 ExternalSecret 상태(`kubectl -n core get externalsecret core-notify-sender`)를 본다 |
| `PEAKET_VAPID_PUBLIC_KEY가 개인키에서 나온 공개키와 다릅니다` | 키쌍의 한쪽만 바뀌었다 | §7대로 세 값을 함께 넣는다 |
| `PEAKET_NOTIFY_MAIL_FROM가 발신 도메인(PEAKET_NOTIFY_MAIL_FROM_DOMAIN)과 다릅니다` | 환경 값의 발신 주소와 도메인이 다르다 | `notify_env`의 두 값을 함께 옮긴다 |
| `PEAKET_NOTIFY_OPTOUT_KEY가 없다(수신 거부 토큰 키, Secrets Manager)` | 운영에 수신 거부 키가 없다 | `notify/optout-key`를 넣는다 |
| `PEAKET_NOTIFY_MAIL_PROVIDER=file은 local·ci·demo에서만 쓴다` | 운영 값에 파일 대역이 남았다 | 운영은 `ses`만 쓴다 |

발송·결과 단계의 오류:

- **SES `AccessDenied`**: 발신 주소가 IAM 조건(`ses:FromAddress`)과 다르거나, 샌드박스에서 수신 주소를 검증하지 않았거나, Pod Identity 연결이 없다(`aws eks list-pod-identity-associations --cluster-name <클러스터>`).
- **결과 웹훅 403이 이어짐**(`notify_provider_webhook_rejected_total{provider="ses"}`의 `reason`): `TOPIC`이면 `PEAKET_SES_SNS_TOPIC_ARN`이 실제 토픽과 다르다. `SIGNATURE`면 구독의 원문 전달(raw message delivery)이 켜져 서명 봉투가 사라졌는지 본다(모듈은 끈다). `SUBSCRIPTION_CONFIRMATION`이면 §3을 한다. `CERT_HOST`면 리전·인증서 주소를 본다.

## 10. 미실행과 남는 것

- **미실행(T4, OPEN[58])**: `terraform plan`·`apply`, SES 도메인 검증·DKIM·MAIL FROM·DMARC 실제 확인, production access, SNS 구독 확인, Pod Identity 연결, Solapi 계약·발신번호·허용 IP, 알림톡 템플릿 심사, VAPID 운영 키, 실제 메일·문자 발송, 데모 D 실제 켜기. 이 문서의 명령은 하나도 실제 계정에 돌리지 않았다.
- **남는 것**(ADR-0420 '결과와 트레이드오프'): ① 발송 전용 시작점(지금 `dist/main.js`는 API와 워커를 함께 띄우고, API 파드도 발송 설정을 요구한다) ② 흡수 계정 주소 inbox가 프로세스 메모리라 파드가 나뉘면 POL-034 통지가 실패하는 문제 ③ 수신 거부 토큰 키의 옛 키 확인 ④ `ses:GetSendQuota`와 쿼터 지표 ⑤ 데모 D의 SES 자격과 `NODE_ENV=production`.
