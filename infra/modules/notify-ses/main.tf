# F-06-6 알림 메일 발송 설계(T3): SES 도메인 identity·DKIM·custom MAIL FROM·DMARC, configuration set과 결과 사건,
# 고객 관리 KMS 키로 암호화한 SNS 결과 토픽·토픽 정책·HTTPS 웹훅 구독, 발송 IAM 정책·역할·Pod Identity 연결.
# 정본: ADR-0420 결정 3·4·5, ADR-0387 결정 2, docs/features/notify.md §4.4·§4.9.3, docs/security/secrets-and-keys.md
# 'Amazon SES 발송 권한(IAM 역할)'. 실제 적용(apply)은 AWS 계정 뒤(T4)이고, 이 모듈은 fmt·validate·Trivy까지만 확인한다.
# 켜기·구독 확인·키 교체 차례는 docs/runbooks/F-06-6-notify-providers.md다.

data "aws_caller_identity" "current" {}

data "aws_partition" "current" {}

data "aws_region" "current" {}

locals {
  account_id = data.aws_caller_identity.current.account_id
  partition  = data.aws_partition.current.partition

  # 결과 토픽 이름(KMS 별칭과 같은 앞부분). 키 정책·토픽 정책이 이 이름을 가리킨다
  events_name = "${var.name_prefix}-notify-ses-events"

  # 호스팅 영역이 있을 때만 DNS 레코드를 만든다(없으면 런북 §2대로 손으로 넣는다)
  create_dns = var.hosted_zone_id != ""

  # DMARC 집계 보고 주소(rua). 비면 붙이지 않는다
  dmarc_rua = var.dmarc_report_email == "" ? "" : "; rua=mailto:${var.dmarc_report_email}"

  # 키 관리 동작(계정 IAM에 맡기는 관리 문). kms:* 대신 관리 동작만 적어 계정 IAM이 이 키로 암·복호화하지 못하게 한다.
  # 암·복호화는 SES 문만 갖는다(infra/modules/kms의 관리 목록과 같은 꼴, CreateGrant는 주지 않는다)
  key_admin_actions = [
    "kms:CancelKeyDeletion",
    "kms:CreateAlias",
    "kms:DeleteAlias",
    "kms:DescribeKey",
    "kms:DisableKey",
    "kms:DisableKeyRotation",
    "kms:EnableKey",
    "kms:EnableKeyRotation",
    "kms:GetKeyPolicy",
    "kms:GetKeyRotationStatus",
    "kms:ListGrants",
    "kms:ListResourceTags",
    "kms:PutKeyPolicy",
    "kms:RevokeGrant",
    "kms:ScheduleKeyDeletion",
    "kms:TagResource",
    "kms:UntagResource",
    "kms:UpdateAlias",
    "kms:UpdateKeyDescription",
  ]
}

# --- configuration set: TLS 필수, 평판 지표, 반송·스팸 신고 주소 억제 ---

resource "aws_sesv2_configuration_set" "notify" {
  configuration_set_name = var.configuration_set_name

  delivery_options {
    tls_policy = "REQUIRE"
  }

  reputation_options {
    reputation_metrics_enabled = true
  }

  sending_options {
    sending_enabled = true
  }

  suppression_options {
    suppressed_reasons = ["BOUNCE", "COMPLAINT"]
  }

  lifecycle {
    precondition {
      condition     = data.aws_region.current.region == var.region
      error_message = "notify-ses 모듈을 부르는 aws 제공자 리전이 var.region(서울)과 다르다."
    }
  }
}

# --- 발신 도메인 identity: Easy DKIM 2048비트, 위 configuration set을 기본으로 ---

resource "aws_sesv2_email_identity" "domain" {
  email_identity         = var.mail_from_domain
  configuration_set_name = aws_sesv2_configuration_set.notify.configuration_set_name

  dkim_signing_attributes {
    next_signing_key_length = "RSA_2048_BIT"
  }
}

# custom MAIL FROM(반송 주소 도메인을 발신 도메인 아래로 맞춰 SPF 정렬). MX를 못 찾으면 보내지 않는다
resource "aws_sesv2_email_identity_mail_from_attributes" "domain" {
  email_identity         = aws_sesv2_email_identity.domain.email_identity
  behavior_on_mx_failure = "REJECT_MESSAGE"
  mail_from_domain       = "${var.mail_from_subdomain}.${var.mail_from_domain}"
}

# SES 샌드박스의 시험 수신 주소(받는 쪽도 검증해야 보낼 수 있다). 값은 커밋하지 않는 tfvars에만 둔다
resource "aws_sesv2_email_identity" "sandbox_recipient" {
  for_each = toset(var.sandbox_recipient_emails)

  email_identity = each.value
}

# --- DNS 레코드(호스팅 영역이 있을 때만): DKIM CNAME 셋, MAIL FROM MX·SPF, DMARC ---

resource "aws_route53_record" "dkim" {
  count = local.create_dns ? 3 : 0

  zone_id = var.hosted_zone_id
  name    = "${aws_sesv2_email_identity.domain.dkim_signing_attributes[0].tokens[count.index]}._domainkey.${var.mail_from_domain}"
  type    = "CNAME"
  ttl     = 1800
  records = ["${aws_sesv2_email_identity.domain.dkim_signing_attributes[0].tokens[count.index]}.dkim.amazonses.com"]
}

resource "aws_route53_record" "mail_from_mx" {
  count = local.create_dns ? 1 : 0

  zone_id = var.hosted_zone_id
  name    = aws_sesv2_email_identity_mail_from_attributes.domain.mail_from_domain
  type    = "MX"
  ttl     = 1800
  records = ["10 feedback-smtp.${var.region}.amazonses.com"]
}

resource "aws_route53_record" "mail_from_spf" {
  count = local.create_dns ? 1 : 0

  zone_id = var.hosted_zone_id
  name    = aws_sesv2_email_identity_mail_from_attributes.domain.mail_from_domain
  type    = "TXT"
  ttl     = 1800
  records = ["v=spf1 include:amazonses.com ~all"]
}

resource "aws_route53_record" "dmarc" {
  count = local.create_dns ? 1 : 0

  zone_id = var.hosted_zone_id
  name    = "_dmarc.${var.mail_from_domain}"
  type    = "TXT"
  ttl     = 1800
  records = ["v=DMARC1; p=${var.dmarc_policy}${local.dmarc_rua}"]
}

# --- 결과 토픽 암호화 키: 고객 관리 키(AWS 관리 키는 SES가 게시에 쓸 수 없다), 해마다 자동 교체 ---

resource "aws_kms_key" "events" {
  description             = "PEAKET notify SES event topic (${local.events_name})"
  enable_key_rotation     = true
  deletion_window_in_days = var.kms_deletion_window_in_days

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "AccountIamManagesKey"
        Effect    = "Allow"
        Principal = { AWS = "arn:${local.partition}:iam::${local.account_id}:root" }
        Action    = local.key_admin_actions
        Resource  = "*"
      },
      {
        Sid       = "SesEncryptsEventsForThisAccount"
        Effect    = "Allow"
        Principal = { Service = "ses.amazonaws.com" }
        Action    = ["kms:GenerateDataKey*", "kms:Decrypt"]
        Resource  = "*"
        Condition = {
          StringEquals = { "aws:SourceAccount" = local.account_id }
        }
      },
    ]
  })
}

resource "aws_kms_alias" "events" {
  name          = "alias/${var.name_prefix}-notify-ses-events"
  target_key_id = aws_kms_key.events.key_id
}

# --- SES 결과 SNS 토픽과 정책: SES만, 이 계정·이 configuration set에서만 게시. TLS 아닌 게시는 거부 ---

resource "aws_sns_topic" "events" {
  name              = "${var.name_prefix}-notify-ses-events"
  kms_master_key_id = aws_kms_key.events.arn
}

resource "aws_sns_topic_policy" "events" {
  arn = aws_sns_topic.events.arn

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "SesPublishesFromNotifyConfigurationSet"
        Effect    = "Allow"
        Principal = { Service = "ses.amazonaws.com" }
        Action    = "SNS:Publish"
        Resource  = aws_sns_topic.events.arn
        Condition = {
          StringEquals = {
            "AWS:SourceAccount" = local.account_id
            "AWS:SourceArn"     = aws_sesv2_configuration_set.notify.arn
          }
        }
      },
      {
        Sid       = "DenyPublishWithoutTls"
        Effect    = "Deny"
        Principal = "*"
        Action    = "SNS:Publish"
        Resource  = aws_sns_topic.events.arn
        Condition = {
          Bool = { "aws:SecureTransport" = "false" }
        }
      },
    ]
  })
}

# configuration set의 결과 사건 다섯을 토픽으로(docs/features/notify.md §4.9.3 대응표와 같다. 더도 덜도 아니다)
resource "aws_sesv2_configuration_set_event_destination" "sns" {
  configuration_set_name = aws_sesv2_configuration_set.notify.configuration_set_name
  event_destination_name = "notify-sns"

  event_destination {
    enabled              = true
    matching_event_types = ["BOUNCE", "COMPLAINT", "DELIVERY", "REJECT", "DELIVERY_DELAY"]

    sns_destination {
      topic_arn = aws_sns_topic.events.arn
    }
  }

  # SES가 게시할 수 있게 토픽 정책이 먼저 있어야 한다
  depends_on = [aws_sns_topic_policy.events]
}

# 결과 웹훅 구독(gw-partner /v1/notify-webhooks/ses). 원문 전달을 켜면 SNS 서명 봉투가 사라져 모든 결과가 서명 거절이 된다.
# 서비스는 구독을 자동 확인하지 않는다(ADR-0420 결정 5): apply 뒤 구독은 '확인 대기'이고, 운영자가 로그
# notify-sns-subscription-pending의 토큰으로 aws sns confirm-subscription을 부른다(런북 §3).
resource "aws_sns_topic_subscription" "webhook" {
  topic_arn              = aws_sns_topic.events.arn
  protocol               = "https"
  endpoint               = var.webhook_endpoint
  raw_message_delivery   = false
  endpoint_auto_confirms = false
}

# --- 발송 권한: ses:SendEmail·ses:SendRawEmail 둘, 이 identity·configuration set(·샌드박스 수신 identity), 발신 주소 하나 ---
# ses:GetSendQuota는 지금 코드가 부르지 않고 자원을 좁힐 수 없어 주지 않는다(ADR-0420 결정 4). 정적 키·SMTP 자격 증명은 만들지 않는다.

resource "aws_iam_policy" "send" {
  name        = "${var.name_prefix}-notify-ses-send"
  description = "PEAKET core-notify-sender: send mail from ${var.mail_from_address} via ${var.configuration_set_name}"

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "SendFromNotifyDomainOnly"
        Effect = "Allow"
        Action = ["ses:SendEmail", "ses:SendRawEmail"]
        Resource = concat(
          [aws_sesv2_email_identity.domain.arn, aws_sesv2_configuration_set.notify.arn],
          [for recipient in aws_sesv2_email_identity.sandbox_recipient : recipient.arn],
        )
        Condition = {
          StringEquals = { "ses:FromAddress" = var.mail_from_address }
        }
      },
    ]
  })
}

data "aws_iam_policy_document" "sender_assume" {
  statement {
    actions = ["sts:AssumeRole", "sts:TagSession"]

    principals {
      type        = "Service"
      identifiers = ["pods.eks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "sender" {
  name               = "${var.name_prefix}-core-notify-sender"
  description        = "PEAKET core-notify-sender (EKS Pod Identity, SES send only)"
  assume_role_policy = data.aws_iam_policy_document.sender_assume.json
}

resource "aws_iam_role_policy_attachment" "sender" {
  role       = aws_iam_role.sender.name
  policy_arn = aws_iam_policy.send.arn
}

# 발송 워커의 서비스 계정에만 붙인다(정본 core/core-notify-sender). 클러스터가 생긴 뒤 스위치로 켠다
resource "aws_eks_pod_identity_association" "sender" {
  count = var.create_pod_identity_association ? 1 : 0

  cluster_name    = var.cluster_name
  namespace       = var.sender_namespace
  service_account = var.sender_service_account
  role_arn        = aws_iam_role.sender.arn

  lifecycle {
    precondition {
      condition     = !var.create_pod_identity_association || var.cluster_name != ""
      error_message = "create_pod_identity_association이 참이면 cluster_name이 있어야 한다."
    }
  }
}
