output "ses_identity_arn" {
  description = "발신 도메인 SES identity ARN"
  value       = aws_sesv2_email_identity.domain.arn
}

output "configuration_set_name" {
  description = "SES configuration set 이름(core-svc PEAKET_SES_CONFIGURATION_SET)"
  value       = aws_sesv2_configuration_set.notify.configuration_set_name
}

output "sns_topic_arn" {
  description = "SES 결과 SNS 토픽 ARN(core-svc PEAKET_SES_SNS_TOPIC_ARN, 웹훅 검증의 허용 토픽)"
  value       = aws_sns_topic.events.arn
}

output "kms_key_arn" {
  description = "결과 토픽 암호화 KMS 키 ARN"
  value       = aws_kms_key.events.arn
}

output "send_policy_arn" {
  description = "발송 IAM 정책 ARN(ses:SendEmail·ses:SendRawEmail)"
  value       = aws_iam_policy.send.arn
}

output "sender_role_arn" {
  description = "core-notify-sender가 Pod Identity로 맡는 IAM 역할 ARN"
  value       = aws_iam_role.sender.arn
}

output "mail_from_domain" {
  description = "custom MAIL FROM 도메인(<mail_from_subdomain>.<mail_from_domain>)"
  value       = aws_sesv2_email_identity_mail_from_attributes.domain.mail_from_domain
}

output "dkim_tokens" {
  description = "Easy DKIM 토큰 셋. 호스팅 영역이 없으면 이것으로 CNAME을 손으로 넣는다(런북 §2)"
  value       = aws_sesv2_email_identity.domain.dkim_signing_attributes[0].tokens
}

output "webhook_subscription_arn" {
  description = "결과 웹훅 HTTPS 구독 ARN. 확인 전에는 대기 상태다(런북 §3)"
  value       = aws_sns_topic_subscription.webhook.arn
}

# 환경 값 파일(deploy/envs/<환경>/core-notify-sender.yaml)에 그대로 옮기는 값(ADR-0420 결정 6).
# 키 이름은 core-svc services/core-svc/src/modules/notify/adapters/config.ts의 상수와 같다
output "notify_env" {
  description = "core-notify-sender 환경 값 여섯(메일 제공자·리전·발신 주소·발신 도메인·configuration set·결과 토픽)"
  value = {
    PEAKET_NOTIFY_MAIL_PROVIDER    = "ses"
    PEAKET_SES_REGION              = var.region
    PEAKET_NOTIFY_MAIL_FROM        = var.mail_from_address
    PEAKET_NOTIFY_MAIL_FROM_DOMAIN = var.mail_from_domain
    PEAKET_SES_CONFIGURATION_SET   = aws_sesv2_configuration_set.notify.configuration_set_name
    PEAKET_SES_SNS_TOPIC_ARN       = aws_sns_topic.events.arn
  }
}
