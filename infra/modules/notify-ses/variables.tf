# F-06-6 notify-ses 모듈 입력(계획 docs/review/plans/F-06-6.md §12.4.3, ADR-0420 결정 3·4).
# 값의 정본은 docs/features/notify.md §4.4(발신 도메인·configuration set·서울 리전)와 §4.9.3(결과 웹훅 입구)이다.

variable "name_prefix" {
  description = "자원 이름 앞부분(스테이징은 local.name_prefix). KMS 별칭·SNS 토픽·IAM 이름에 붙는다"
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9-]{1,40}$", var.name_prefix))
    error_message = "name_prefix는 소문자·숫자·하이픈 40자 이하여야 한다."
  }
}

variable "region" {
  description = "SES·SNS 리전. 서울 리전만 받는다(docs/features/notify.md §4.4). 부르는 스택의 aws 제공자 리전과 같아야 한다"
  type        = string
  default     = "ap-northeast-2"

  validation {
    condition     = var.region == "ap-northeast-2"
    error_message = "알림 메일은 서울 리전(ap-northeast-2)에서만 보낸다(docs/features/notify.md §4.4)."
  }
}

variable "mail_from_domain" {
  description = "발신 도메인(SES 도메인 identity). DKIM·custom MAIL FROM·DMARC가 이 도메인에 걸린다"
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$", var.mail_from_domain))
    error_message = "mail_from_domain은 소문자 도메인 이름이어야 한다."
  }
}

variable "mail_from_address" {
  description = "발신 주소. 발송 IAM 정책의 ses:FromAddress 조건이 이 주소 하나만 허락한다"
  type        = string

  validation {
    condition     = length(split("@", var.mail_from_address)) == 2 && try(lower(split("@", var.mail_from_address)[1]) == lower(var.mail_from_domain), false)
    error_message = "mail_from_address는 mail_from_domain의 주소(이름@발신 도메인)여야 한다."
  }
}

variable "mail_from_subdomain" {
  description = "custom MAIL FROM 하위 이름. 반송 주소 도메인은 <이 값>.<mail_from_domain>이다(SPF 정렬)"
  type        = string
  default     = "bounce"

  validation {
    condition     = can(regex("^[a-z0-9]([a-z0-9-]*[a-z0-9])?$", var.mail_from_subdomain))
    error_message = "mail_from_subdomain은 소문자·숫자·하이픈 이름 한 마디여야 한다."
  }
}

variable "configuration_set_name" {
  description = "SES configuration set 이름(정본 peaket-notify, docs/features/notify.md §4.4). core-svc PEAKET_SES_CONFIGURATION_SET과 같다"
  type        = string
  default     = "peaket-notify"
}

variable "hosted_zone_id" {
  description = "Route 53 호스팅 영역 ID. 비면 DNS 레코드(DKIM 셋·MAIL FROM MX·SPF·DMARC)를 만들지 않고 런북대로 손으로 넣는다"
  type        = string
  default     = ""
}

variable "dmarc_policy" {
  description = "DMARC 정책. none에서 시작해 집계 보고를 본 뒤 quarantine·reject로 올린다([가정], 런북 docs/runbooks/F-06-6-notify-providers.md §2)"
  type        = string
  default     = "none"

  validation {
    condition     = contains(["none", "quarantine", "reject"], var.dmarc_policy)
    error_message = "dmarc_policy는 none·quarantine·reject 가운데 하나여야 한다."
  }
}

variable "dmarc_report_email" {
  description = "DMARC 집계 보고(rua)를 받을 주소. 비면 rua를 붙이지 않는다"
  type        = string
  default     = ""

  validation {
    condition     = var.dmarc_report_email == "" || can(regex("^[^@\\s]+@[^@\\s]+$", var.dmarc_report_email))
    error_message = "dmarc_report_email은 비었거나 메일 주소여야 한다."
  }
}

variable "webhook_endpoint" {
  description = "SES 결과를 받는 HTTPS 입구(gw-partner의 /v1/notify-webhooks/ses, docs/features/notify.md §4.9.3)"
  type        = string

  validation {
    condition     = can(regex("^https://[^/?#@]+/v1/notify-webhooks/ses$", var.webhook_endpoint))
    error_message = "webhook_endpoint는 https://<호스트>/v1/notify-webhooks/ses 꼴이어야 한다(질의·조각·다른 경로 없음)."
  }
}

variable "sandbox_recipient_emails" {
  description = "SES 샌드박스에서 검증할 시험 수신 주소. 개인정보라 값은 커밋하지 않는 terraform.tfvars에만 둔다"
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for email in var.sandbox_recipient_emails : can(regex("^[^@\\s]+@[^@\\s]+$", email))])
    error_message = "sandbox_recipient_emails에는 메일 주소만 넣는다."
  }
}

variable "cluster_name" {
  description = "Pod Identity 연결을 붙일 EKS 클러스터 이름. create_pod_identity_association이 참이면 필수다"
  type        = string
  default     = ""
}

variable "create_pod_identity_association" {
  description = "발송 역할을 EKS Pod Identity로 sender_namespace/sender_service_account에 붙일지. 클러스터가 생긴 뒤 켠다"
  type        = bool
  default     = false
}

variable "sender_namespace" {
  description = "발송 워커의 네임스페이스(정본 core)"
  type        = string
  default     = "core"
}

variable "sender_service_account" {
  description = "발송 워커의 서비스 계정(정본 core-notify-sender, deploy/workloads/core-notify-sender/values.yaml의 name과 같다)"
  type        = string
  default     = "core-notify-sender"
}

variable "kms_deletion_window_in_days" {
  description = "결과 토픽 KMS 키 삭제 대기 일수(7~30). 기본은 KMS 최대값 30일(docs/security/secrets-and-keys.md 관리 규칙 9)"
  type        = number
  default     = 30

  validation {
    condition     = var.kms_deletion_window_in_days >= 7 && var.kms_deletion_window_in_days <= 30
    error_message = "kms_deletion_window_in_days는 7 이상 30 이하여야 한다."
  }
}
