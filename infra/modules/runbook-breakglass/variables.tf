# F-02-7-t3 비상 런북 모듈 입력(계획 docs/review/plans/F-02-7-t3.md §3.2).
# 값의 정본은 docs/security/secrets-and-keys.md '비상 런북 운영자 서명 키'와 docs/infra.md §9 '비상 런북 통제'다.
# 실제 apply는 T4(소유자 몫)이고, 이 모듈은 fmt·validate·정적 검사까지만 확인한다.

variable "name_prefix" {
  description = "자원 이름 앞부분(스테이징은 local.name_prefix). KMS 키 설명·IAM 이름·버킷 이름·추적 이름에 붙는다"
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9-]{1,40}$", var.name_prefix))
    error_message = "name_prefix는 소문자·숫자·하이픈 40자 이하여야 한다."
  }
}

variable "operator_ids" {
  description = "운영자 키 ID 목록. 키 ID는 op-key-<임의 값> 꼴의 가명이다(ADR-0149 결정 5). 사람 이름·계정·이메일을 넣지 않는다"
  type        = list(string)

  validation {
    condition     = length(var.operator_ids) > 0 && alltrue([for id in var.operator_ids : can(regex("^op-key-[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$", id))])
    error_message = "operator_ids는 비어 있지 않아야 하고 각 값은 op-key-<소문자·숫자·하이픈> 꼴이어야 한다."
  }
}

variable "operator_role_names" {
  description = "키 ID → 그 키로 서명할 IAM 역할 이름. 값은 역할 이름(ARN 아님)이고 서명 동작의 주체가 이 역할 하나뿐이다"
  type        = map(string)

  validation {
    condition     = alltrue([for id in var.operator_ids : contains(keys(var.operator_role_names), id)])
    error_message = "operator_role_names는 operator_ids의 키 ID마다 역할 이름이 있어야 한다."
  }

  validation {
    condition     = alltrue([for role in values(var.operator_role_names) : can(regex("^[A-Za-z0-9+=,.@_-]{1,64}$", role))])
    error_message = "operator_role_names의 값은 IAM 역할 이름이어야 한다(경로·ARN 없음)."
  }
}

variable "key_admin_role_names" {
  description = "키 정책 관리 문(DescribeKey·GetKeyPolicy·PutKeyPolicy·ScheduleKeyDeletion 등)을 받을 플랫폼 역할 이름 목록. 비면 관리 문을 만들지 않는다"
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for role in var.key_admin_role_names : can(regex("^[A-Za-z0-9+=,.@_-]{1,64}$", role))])
    error_message = "key_admin_role_names의 값은 IAM 역할 이름이어야 한다(경로·ARN 없음)."
  }
}

variable "tags" {
  description = "모든 자원에 붙는 태그"
  type        = map(string)
  default     = {}
}

variable "cluster_name" {
  description = "Pod Identity 연결을 붙일 EKS 클러스터 이름. create_pod_identity_association이 참이면 필수다"
  type        = string
  default     = ""
}

variable "create_pod_identity_association" {
  description = "Job 역할을 ops-breakglass/ops-breakglass 서비스 계정에 Pod Identity로 붙일지. EKS 클러스터가 생긴 뒤(T4) 켠다"
  type        = bool
  default     = false
}

variable "audit_bucket_name" {
  description = "S3 Object Lock 앵커 버킷 이름. 비면 <name_prefix>-audit-anchor를 만든다(Object Lock은 만든 뒤 켤 수 없다)"
  type        = string
  default     = ""

  validation {
    condition     = var.audit_bucket_name == "" || can(regex("^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$", var.audit_bucket_name))
    error_message = "audit_bucket_name은 비었거나 S3 버킷 이름이어야 한다."
  }
}

variable "cloudtrail_s3_bucket_name" {
  description = "CloudTrail 로그를 받을 S3 버킷 이름. 비면 추적을 만들지 않는다(T4 소유자 몫)"
  type        = string
  default     = ""
}

variable "key_deletion_window_in_days" {
  description = "KMS 키 삭제 대기 일수(7~30). 기본은 KMS 최대값 30일(docs/security/secrets-and-keys.md 관리 규칙 9). 운영자 서명 키·도쿄 복제 키·감사 버킷 키가 함께 쓴다"
  type        = number
  default     = 30

  validation {
    condition     = var.key_deletion_window_in_days >= 7 && var.key_deletion_window_in_days <= 30
    error_message = "key_deletion_window_in_days는 7 이상 30 이하여야 한다."
  }
}
