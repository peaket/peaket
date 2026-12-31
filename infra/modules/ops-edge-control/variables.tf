variable "name_prefix" {
  description = "IP 집합·역할 이름 앞에 붙는 접두사(스택의 이름 규칙, 예: peaket-staging)"
  type        = string
}

variable "queue_files_distribution_arn" {
  description = "명령 6이 전환 설정을 바꾸는 대기열 파일 CloudFront 배포(queue-files) 하나의 ARN"
  type        = string

  validation {
    condition     = can(regex("^arn:aws:cloudfront::[0-9]{12}:distribution/[A-Z0-9]+$", var.queue_files_distribution_arn))
    error_message = "배포 하나의 ARN만 받는다(와일드카드 자원을 넣지 않는다, C-T58)."
  }
}

variable "enable_pod_identity" {
  description = "EKS Pod Identity 연결을 만들지. EKS 클러스터가 있고 서비스 계정이 배포된 뒤(T4) 켠다"
  type        = bool
  default     = false
}

variable "cluster_name" {
  description = "Pod Identity를 붙일 EKS 클러스터 이름(enable_pod_identity=true일 때만 쓴다)"
  type        = string
  default     = ""
}

variable "cluster_region" {
  description = "EKS 클러스터가 있는 리전. 이 모듈의 provider는 us-east-1이라 연결만 리전을 따로 적는다(AWS 제공자 6판)"
  type        = string
  default     = "ap-northeast-2"
}

variable "namespace" {
  description = "정리 작업의 네임스페이스(deploy/jobs/waf-block-expirer.yaml과 같아야 한다)"
  type        = string
  default     = "platform"
}

variable "service_account" {
  description = "정리 작업의 서비스 계정 이름(deploy/jobs/waf-block-expirer.yaml과 같아야 한다)"
  type        = string
  default     = "waf-block-expirer"
}

variable "tags" {
  description = "모든 자원에 붙는 태그"
  type        = map(string)
  default     = {}
}
