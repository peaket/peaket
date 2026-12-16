# F-01-1 · INF-020 ⑩ 진단 증거 버킷 모듈 입력.
# 정본: docs/infra.md 563행, docs/observability.md §9 681행, docs/security/secrets-and-keys.md 85행 '진단 증거 KMS 키'.

variable "name_prefix" {
  description = "자원 이름 앞부분(스테이징은 local.name_prefix). 버킷·KMS 별칭·역할 이름에 붙는다"
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9-]{1,40}$", var.name_prefix))
    error_message = "name_prefix는 소문자·숫자·하이픈 40자 이하여야 한다."
  }
}

variable "kms_deletion_window_in_days" {
  description = "전용 KMS 키 삭제 대기 일수(7~30). 기본은 KMS 최대값 30일(docs/security/secrets-and-keys.md 관리 규칙 9)"
  type        = number
  default     = 30

  validation {
    condition     = var.kms_deletion_window_in_days >= 7 && var.kms_deletion_window_in_days <= 30
    error_message = "kms_deletion_window_in_days는 7 이상 30 이하여야 한다."
  }
}

variable "emergency_access_role_arns" {
  description = "진단 증거를 복호화할 긴급 접근 IAM 역할 ARN 목록. 비면 복호화 문을 만들지 않는다. 키 정책에서 kms:Decrypt는 이 역할들만 받는다"
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for arn in var.emergency_access_role_arns : can(regex("^arn:[^:]+:iam::[0-9]{12}:role/.+$", arn))])
    error_message = "emergency_access_role_arns에는 IAM 역할 ARN만 넣는다."
  }
}

variable "enable_pod_identity" {
  description = "증거 수집기 역할을 EKS Pod Identity로 연결할지. EKS 클러스터와 서비스 계정이 준비된 뒤(T4) 켠다"
  type        = bool
  default     = false
}

variable "cluster_name" {
  description = "Pod Identity 연결을 붙일 EKS 클러스터 이름(enable_pod_identity=true일 때 필수)"
  type        = string
  default     = ""
}

variable "namespace" {
  description = "증거 수집기 파드의 네임스페이스(docs/devops.md 462행, platform)"
  type        = string
  default     = "platform"

  validation {
    condition     = can(regex("^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$", var.namespace))
    error_message = "namespace는 DNS-1123 이름이어야 한다."
  }
}

variable "service_account" {
  description = "증거 수집기 배포의 서비스 계정 이름(deploy/workloads/evidence-collector/values.yaml의 name과 같다)"
  type        = string
  default     = "evidence-collector"

  validation {
    condition     = can(regex("^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$", var.service_account))
    error_message = "service_account는 DNS-1123 이름이어야 한다."
  }
}

variable "tags" {
  description = "모든 자원에 붙는 태그"
  type        = map(string)
  default     = {}
}
