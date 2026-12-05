variable "name_prefix" {
  description = "역할·정책 이름 앞에 붙는 접두사(스택의 이름 규칙, 예: peaket-staging)"
  type        = string
}

variable "waf_log_bucket_arns" {
  description = "WAF 로그를 읽을 S3 버킷 ARN 목록. 비우면 S3 권한 문장을 만들지 않고 CloudTrail 문장만 남긴다(F-09-4 T4가 값을 넘긴다)"
  type        = list(string)
  default     = []
}

variable "waf_log_kms_key_arns" {
  description = "WAF 로그 버킷의 SSE-KMS 키 ARN 목록. 비우면 KMS 복호화 문장을 만들지 않는다(SSE-S3 버킷은 이 권한이 필요 없다)"
  type        = list(string)
  default     = []
}

variable "cloudtrail_regions" {
  description = "LookupEvents를 읽을 지역. 조직 추적 S3가 아니라 계정의 기본 이벤트 기록(90일)을 읽는다"
  type        = list(string)
  default     = ["ap-northeast-2", "us-east-1"]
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

variable "namespace" {
  description = "스캔 CronJob의 네임스페이스(deploy/jobs/security-log-scan.yaml과 같아야 한다)"
  type        = string
  default     = "platform"
}

variable "service_account" {
  description = "스캔 CronJob의 서비스 계정 이름(deploy/jobs/security-log-scan.yaml과 같아야 한다)"
  type        = string
  default     = "security-log-scan"
}

variable "tags" {
  description = "모든 자원에 붙는 태그"
  type        = map(string)
  default     = {}
}
