# F-06-6 알림 메일 발송(SES)·결과 통로(SNS)·발송 권한(IAM, Pod Identity)(T3, ADR-0420 결정 3).
# 모듈 infra/modules/notify-ses를 스위치로만 부른다. 결과 토픽의 고객 관리 KMS 키가 월 비용을 내므로 기본은 꺼짐이다.
# 켜기·SNS 구독 확인·키 교체·끄기 차례는 docs/runbooks/F-06-6-notify-providers.md다. 실제 plan·apply는 T4(소유자 몫)이고 미실행이다.

module "notify_ses" {
  count  = var.enable_notify ? 1 : 0
  source = "../../modules/notify-ses"

  name_prefix                     = local.name_prefix
  region                          = var.region
  hosted_zone_id                  = var.hosted_zone_id
  cluster_name                    = var.cluster_name
  create_pod_identity_association = var.enable_notify_pod_identity
  mail_from_domain                = var.notify_mail_from_domain
  mail_from_address               = var.notify_mail_from_address
  webhook_endpoint                = var.notify_webhook_endpoint
  sandbox_recipient_emails        = var.notify_sandbox_recipient_emails
}
