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
