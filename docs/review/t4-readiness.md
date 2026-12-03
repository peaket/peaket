# T4 준비·결정 기록

- 이 문서는 T4 실행 전에 정한 값과 준비물을 모은 기록이다. 정본이 아니며, 실제 값·키는 저장소에 쓰지 않는다.
- 유료 T4(AWS apply·실결제·실발송)는 **보류**한다. 무료 로컬 T4와 T1~T3 개발을 먼저 끝낸 뒤, 이 문서의 준비물이 갖춰지면 시작한다.

## 1. T4 검증 픽스처(고정 UUID)

| 역할 | 값 |
| --- | --- |
| 공연 | `T4 검증 공연` |
| 회차 1 | `019b0000-0000-7000-8000-000000000102` (2026-12-20 19:00 KST) |
| 회차 2 | `019b0000-0000-7000-8000-000000000103` (2026-12-21 19:00 KST) |
| 팬 계정 | `019b0000-0000-7000-8000-000000000104` |
| commander | `019b0000-0000-7000-8000-000000000105` |
| operator | `019b0000-0000-7000-8000-000000000106` |
| 파트너 관리자 | `019b0000-0000-7000-8000-000000000107` |

- 가격은 10,000원, 1인 1매, 소액 결제·취소·환불 검증용이다.
- 주문·티켓·결제 ID는 시스템이 만들며, 만든 직후 이 표에 실제 값을 더한다.
- 알림은 팬 계정의 주문으로만 보낸다(다른 사용자에게 보내지 않는다).

## 2. 알림 수신 허용 목록

- 환경 값: `PEAKET_NOTIFY_TEST_ALLOWLIST`
- 꼴: 쉼표로 전화번호·메일을 섞는다. 전화번호는 숫자만 남긴 국내 번호, 메일은 소문자로 견준다.
- 설정되면 `SesMailTransport`·`SolapiSmsTransport`가 목록 밖 수신자를 `PERMANENT test-recipient-not-allowed`로 거부한다. 설정이 없으면 기존처럼 동작한다(운영 기본값).
- 실제 값은 저장소에 쓰지 않는다. 로컬 `.cache/peaket-tools/t4.env`(gitignore)에만 둔다.
- 이번 T4 수신자: 본인 휴대폰 1개, 본인 메일 1개. 문서에는 가린 값만 적는다.

## 3. 웹훅 주소

웹훅은 **결제사·알림사가 우리 서버를 부르는 주소**다. 클라이언트/팬 주소가 아니다. 경로는 계약에 고정되어 있고, 호스트는 우리가 정한다.

- TOSS: `https://partner-api.staging.peaket.site/v1/webhooks/toss`
- PORTONE: `https://partner-api.staging.peaket.site/v1/webhooks/portone`
- Solapi: `https://partner-api.staging.peaket.site/v1/notify-webhooks/solapi`
- SES: `https://partner-api.staging.peaket.site/v1/notify-webhooks/ses`

`partner-api.staging.peaket.site`는 `gw-partner`로 보낸다. `gw-partner`의 HTTPRoute가 이미 `/v1/webhooks`·`/v1/notify-webhooks`를 받는다.

### 스테이징 서브도메인 권장

- `www.staging.peaket.site` → 팬 웹
- `api.staging.peaket.site` → gw-fan
- `queue.staging.peaket.site` → gw-queue
- `partner.staging.peaket.site` → 파트너 콘솔
- `partner-api.staging.peaket.site` → gw-partner(웹훅·파트너 API)
- `ops.staging.peaket.site` → 관제 콘솔
- `scanner.staging.peaket.site` → 스캐너

준비물: 와일드카드 DNS(`*.staging.peaket.site`) 또는 호스트별 A/CNAME, 공인 TLS 인증서(와일드카드 권장), 로드밸런서/Ingress에서 각 게이트웨이로 라우팅. 결제·알림 제공자에는 **HTTPS 443 + 공인 인증서** 주소만 등록한다(자기서명 불가).

## 4. 실기기·접근성

| 항목 | 가능 여부 | T4 범위 |
| --- | --- | --- |
| Android | 가능 | TOTP 앱, Chrome, 스캐너 카메라(가능한 기기) |
| iPhone/iOS Safari | 불가 | VoiceOver(iOS) 포함 보류 |
| 스캐너 실기기 | 불가 | QR 카메라·부스 실기기 보류 |
| NVDA | 가능 | Windows Chrome/Firefox 화면 낭독 |
| VoiceOver | 불가 | macOS/iOS 모두 보류 |

- NVDA는 Windows용 무료 화면 낭독기, VoiceOver는 Apple 기기용 화면 낭독기다.
- 안드로이드 TOTP는 실제 인증 앱으로 확인하고, iPhone·스캐너는 BUILD_ORDER T4 BLOCKED로 남긴다.

## 5. 로컬 환경 파일

`D:/ticketpass/.cache/peaket-tools/t4.env`에만 실제 값을 둔다. `.cache/`는 커밋하지 않는다.

```text
# 알림 수신 허용 목록(전화번호는 숫자만, 메일은 소문자)
PEAKET_NOTIFY_TEST_ALLOWLIST=010********,********@gmail.com

# Solapi
PEAKET_SOLAPI_API_KEY=
PEAKET_SOLAPI_API_SECRET=
PEAKET_SOLAPI_SENDER_NUMBER=
PEAKET_SOLAPI_CHANNEL_ID=
PEAKET_SOLAPI_ALIMTALK_PF_ID=
PEAKET_NOTIFY_ALIMTALK_PROVIDER=solapi
PEAKET_NOTIFY_SMS_PROVIDER=solapi
PEAKET_NOTIFY_SMS_RATE_PER_SEC=5
PEAKET_NOTIFY_SMS_WEBHOOK_SECRET=

# SES
PEAKET_NOTIFY_MAIL_PROVIDER=ses
PEAKET_SES_REGION=ap-northeast-2
PEAKET_NOTIFY_MAIL_FROM=
PEAKET_NOTIFY_MAIL_FROM_DOMAIN=peaket.site
PEAKET_SES_CONFIGURATION_SET=
PEAKET_SES_SNS_TOPIC_ARN=
PEAKET_NOTIFY_MAIL_RATE_PER_SEC=5

# 결제(TOSS 테스트 키 우선)
PEAKET_PG_TOSS_SECRET_KEY=
PEAKET_PG_TOSS_CLIENT_KEY=

# 결제(PORTONE)
PEAKET_PG_PORTONE_SECRET=
PEAKET_PG_PORTONE_STORE_ID=
PEAKET_PG_PORTONE_CHANNEL_KEY=
PEAKET_PG_PORTONE_WEBHOOK_SECRET=

# AWS(실제 apply는 보류)
AWS_PROFILE=
AWS_REGION=ap-northeast-2
```

PowerShell에서 읽는 예:

```powershell
Get-Content .cache/peaket-tools/t4.env | ForEach-Object {
  if ($_ -match '^\s*([^#][^=]*)=(.*)$') { Set-Item "Env:$($matches[1].Trim())" $matches[2].Trim() }
}
```

## 6. 보류·남은 결정

- **보류**: AWS apply, 실제 TOSS/PORTONE 결제, Solapi/SES 실발송, 실제 S3/CloudFront, 유료 부하.
- **먼저 할 것**: 비용 없는 로컬 T4(유효 부하·WebKit HTTPS는 완료)와 BUILD_ORDER의 남은 개발 항목.
- **결정 필요**: AWS 월 예산 상한, 결제 테스트 금액·환불 절차, 알림 허용 수신자 최종 확인, 스테이징 DNS/TLS 담당.
