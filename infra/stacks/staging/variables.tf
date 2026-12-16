variable "region" {
  description = "스테이징 스택의 기본 리전(ADR-0031)"
  type        = string
  default     = "ap-northeast-2"
}

variable "domain_name" {
  description = "CloudFront 별칭과 ACM 인증서의 이름(스테이징 호스트 하나)"
  type        = string
  default     = "staging.peaket.example"
}

variable "hosted_zone_id" {
  description = "Route 53 공개 호스팅 영역 `peaket.example`의 ID(docs/infra.md §4.4). cert-manager도 이 영역 하나만 바꾼다"
  type        = string
}

variable "vpc_id" {
  description = "스테이징 VPC ID(EKS·데이터 스택이 만든 것을 받는다)"
  type        = string
}

variable "vpc_cidr_block" {
  description = "스테이징 VPC 대역. 사설 NLB의 443 허용 목록이 이 대역이다(ASVS 13.2.4)"
  type        = string
  default     = "10.0.0.0/16"
}

variable "private_subnet_ids" {
  description = "사설 서브넷 셋(3 가용 영역). NLB·MSK가 쓴다"
  type        = list(string)
}

variable "public_subnet_ids" {
  description = "공개 서브넷 셋(3 가용 영역). 공개 스캐너 NLB만 쓴다"
  type        = list(string)
}

variable "cluster_name" {
  description = "cert-manager Pod Identity를 붙일 EKS 클러스터 이름(F-09-8 몫)"
  type        = string
}

variable "ttl_hours" {
  description = "측정 자원 TTL 시간(docs/devops.md §11, 기본 6시간 [가정]). 정리 스크립트가 이 값을 읽는다"
  type        = number
  default     = 6

  validation {
    condition     = var.ttl_hours > 0 && var.ttl_hours <= 24
    error_message = "TTL은 0보다 크고 24시간 이하여야 한다(스테이징 측정 창)."
  }
}

variable "budget_alert_emails" {
  description = "Budgets 경보를 받을 메일 주소(docs/devops.md §11)"
  type        = list(string)
}

variable "enable_msk" {
  description = "MSK 클러스터 셋을 만들지. 비용 때문에 기본 false이고 측정 창에서만 켠다(ADR-0141)"
  type        = bool
  default     = false
}

variable "enable_cert_manager" {
  description = "cert-manager Helm 릴리스와 Pod Identity 연결을 만들지. EKS 클러스터가 생긴 뒤에 켠다"
  type        = bool
  default     = false
}

variable "web_acl_arns" {
  description = "CloudFront 배포에 붙일 WAF 웹 ACL ARN(키 `edge`). 규칙표는 F-09-4 몫이라 이 스택은 받기만 한다"
  type        = map(string)
  default     = {}
}

variable "enable_karpenter" {
  description = "Karpenter 노드 IAM 역할·인스턴스 프로파일·EKS 접근 항목·discovery 태그를 만들지. 비용·클러스터가 필요해 기본 false다(T4)"
  type        = bool
  default     = false
}

variable "karpenter_node_security_group_id" {
  description = "EKS 노드 보안 그룹 ID. `karpenter.sh/discovery` 태그를 붙여 EC2NodeClass가 찾게 한다(비우면 노드가 보안 그룹을 못 찾는다)"
  type        = string
  default     = ""
}

variable "enable_observability_storage" {
  description = "F-01-8·F-01-9 관측 저장소(Loki·Tempo)·법정 접속기록 사본 S3 버킷과 KMS·IAM을 만들지. 비용 때문에 기본 false다(T4)"
  type        = bool
  default     = false
}

variable "access_log_copy_bucket_name" {
  description = "법정 접속기록 하루 사본 버킷(S3 Object Lock 준수 모드). 전 세계에서 유일해야 한다(docs/infra.md §6)"
  type        = string
  default     = "peaket-access-log-copy"
}

variable "loki_bucket_name" {
  description = "Loki 청크·색인 버킷(docs/observability.md §1·§9, loki/config.yaml과 같은 이름)"
  type        = string
  default     = "peaket-obs-loki-chunks"
}

variable "tempo_bucket_name" {
  description = "Tempo 블록 버킷(docs/observability.md §1·§9, tempo/config.yaml과 같은 이름)"
  type        = string
  default     = "peaket-obs-tempo-traces"
}

variable "pyroscope_bucket_name" {
  description = "Pyroscope 프로파일 버킷(docs/observability.md §1·§9, pyroscope/values.yaml과 같은 이름)"
  type        = string
  default     = "peaket-obs-pyroscope-profiles"
}

variable "enable_notify" {
  description = "F-06-6 알림 메일 발송(SES identity·DKIM·configuration set, KMS 암호화 SNS 결과 토픽·웹훅 구독, 발송 IAM)을 만들지. 결과 토픽의 고객 관리 KMS 키가 월 비용을 내므로 기본 false다(T4, ADR-0420)"
  type        = bool
  default     = false
}

variable "enable_notify_pod_identity" {
  description = "발송 역할을 EKS Pod Identity로 core/core-notify-sender에 붙일지. EKS 클러스터가 생긴 뒤 켠다(기본 false)"
  type        = bool
  default     = false
}

variable "notify_mail_from_domain" {
  description = "스테이징 알림 발신 도메인(SES identity·DKIM·MAIL FROM·DMARC). 호스팅 영역 peaket.example 아래다 [가정]"
  type        = string
  default     = "notify.staging.peaket.example"
}

variable "notify_mail_from_address" {
  description = "스테이징 알림 발신 주소. 발송 IAM 정책의 ses:FromAddress 조건이 이 주소 하나만 허락한다 [가정]"
  type        = string
  default     = "no-reply@notify.staging.peaket.example"
}

variable "notify_webhook_endpoint" {
  description = "SES 결과를 받는 gw-partner 입구(/v1/notify-webhooks/ses, docs/features/notify.md §4.9.3) [가정]"
  type        = string
  default     = "https://partner-api.staging.peaket.example/v1/notify-webhooks/ses"
}

variable "notify_sandbox_recipient_emails" {
  description = "SES 샌드박스에서 검증할 시험 수신 주소. 개인정보라 값은 커밋하지 않는 terraform.tfvars에만 둔다"
  type        = list(string)
  default     = []
}

variable "enable_security_audit" {
  description = "WAF 로그·CloudTrail 보안 감사 스캔 IAM 역할을 만들지. T4 전 기본 false(ADR-0441 결정 7)"
  type        = bool
  default     = false
}

variable "security_audit_waf_log_bucket_arns" {
  description = "WAF 로그 S3 버킷 ARN 목록. F-09-4 T4가 만든 버킷을 넘긴다"
  type        = list(string)
  default     = []
}

variable "security_audit_waf_log_kms_key_arns" {
  description = "WAF 로그 버킷의 SSE-KMS 키 ARN 목록. 비우면 복호화 권한을 만들지 않는다"
  type        = list(string)
  default     = []
}

variable "security_audit_cloudtrail_regions" {
  description = "CloudTrail LookupEvents를 읽을 지역 목록"
  type        = list(string)
  default     = ["ap-northeast-2", "us-east-1"]
}

variable "enable_security_audit_pod_identity" {
  description = "스캔 서비스 계정에 Pod Identity를 붙일지. EKS 클러스터와 서비스 계정이 준비된 T4에서 켠다"
  type        = bool
  default     = false
}

variable "enable_runbook_breakglass" {
  description = "F-02-7-t3 비상 런북 운영자 KMS 키·도쿄 복제·Job IAM·S3 Object Lock 앵커 버킷을 만들지. KMS 키 월 비용과 T4 apply 때문에 기본 false다"
  type        = bool
  default     = false
}

variable "enable_runbook_breakglass_pod_identity" {
  description = "비상 런북 Job 역할을 ops-breakglass/ops-breakglass에 Pod Identity로 붙일지. EKS 클러스터가 생긴 T4에서 켠다"
  type        = bool
  default     = false
}

variable "runbook_operator_ids" {
  description = "비상 런북 운영자 키 ID 목록(op-key-<임의 값> 꼴의 가명, ADR-0149 결정 5). 개인을 가리키는 값은 넣지 않는다"
  type        = list(string)
  default     = []
}

variable "runbook_operator_role_names" {
  description = "운영자 키 ID → 그 키로 서명할 IAM 역할 이름(kms:Sign 주체). operator_ids의 키마다 있어야 한다"
  type        = map(string)
  default     = {}
}

variable "runbook_key_admin_role_names" {
  description = "비상 런북 키 정책 관리 문(DescribeKey·GetKeyPolicy·ScheduleKeyDeletion 등)을 받을 플랫폼 역할 이름 목록"
  type        = list(string)
  default     = []
}

variable "runbook_cloudtrail_s3_bucket_name" {
  description = "KMS Sign 데이터 사건을 남기는 CloudTrail 로그 버킷 이름. 비면 추적을 만들지 않는다(T4 소유자 몫)"
  type        = string
  default     = ""
}

variable "enable_evidence_bucket" {
  description = "F-01-1·INF-020 진단 증거 버킷·전용 KMS 키·증거 수집기 서비스 역할을 만들지. KMS 키 월 비용·T4 apply 때문에 기본 false다"
  type        = bool
  default     = false
}

variable "enable_evidence_pod_identity" {
  description = "증거 수집기 역할을 EKS Pod Identity로 platform/evidence-collector 서비스 계정에 붙일지. EKS 클러스터가 생긴 T4에서 켠다"
  type        = bool
  default     = false
}

variable "evidence_emergency_access_role_arns" {
  description = "진단 증거를 복호화할 긴급 접근 IAM 역할 ARN 목록. 비면 복호화 문을 만들지 않는다. 실제 ARN은 terraform.tfvars에만 적는다"
  type        = list(string)
  default     = []
}
