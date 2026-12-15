variable "region" {
  description = "데모 스택의 기본 리전(ADR-0031)"
  type        = string
  default     = "ap-northeast-2"
}

variable "instance_type" {
  description = "단일 노드 k3s용 EC2 인스턴스 종류(05-portfolio-scope §3.1 데모 D, 고정 요금 [가정])"
  type        = string
  default     = "c7g.xlarge"
}

variable "root_volume_gb" {
  description = "k3s 노드 루트 EBS gp3 볼륨 크기(GB)"
  type        = number
  default     = 50

  validation {
    condition     = var.root_volume_gb >= 20 && var.root_volume_gb <= 100
    error_message = "루트 볼륨은 20GB 이상 100GB 이하여야 한다."
  }
}

variable "vpc_cidr_block" {
  description = "데모 전용 VPC 대역(공개 서브넷 하나만 만든다)"
  type        = string
  default     = "10.50.0.0/16"
}

variable "ttl_hours" {
  description = "데모 자원 TTL 시간(docs/devops.md §11, 기본 6시간 [가정]). 넘기면 정리 작업이 지운다"
  type        = number
  default     = 6

  validation {
    condition     = var.ttl_hours > 0 && var.ttl_hours <= 6
    error_message = "TTL은 0보다 크고 6시간 이하여야 한다(데모 D 상한, cloud-plan.yaml ttlHours)."
  }
}

variable "budget_limit_usd" {
  description = "데모 월 예산 한도(달러). 총 5만 원 ÷ 환율 1,450원 = 34.48달러 [가정]이라 34로 둔다"
  type        = number
  default     = 34

  validation {
    condition     = var.budget_limit_usd > 0 && var.budget_limit_usd <= 100
    error_message = "예산 한도는 0보다 크고 100달러 이하여야 한다."
  }
}

variable "budget_alert_emails" {
  description = "Budgets 경보를 받을 메일 주소. 실제 주소는 저장소에 적지 않고 terraform.tfvars에만 둔다(docs/devops.md §11)"
  type        = list(string)
}

variable "demo_domain" {
  description = "면접 데모의 공개 호스트 이름(예시 도메인은 terraform.tfvars에만 실제 값으로 바꾼다)"
  type        = string
  default     = "demo.peaket.example"
}
