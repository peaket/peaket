variable "environment" {
  type    = string
  default = "prod"
}

# 원본 NLB(또는 게이트웨이) 도메인. 실제 값은 스택(F-09-1)이 넘긴다.
variable "origin_domain_name" {
  type    = string
  default = "origin.peaket.example"
}

# ACM 인증서 ARN(us-east-1). CloudFront 기본 인증서는 TLS 1.2를 받을 수 없어 반드시 넘긴다.
variable "certificate_arn" {
  type = string
}

# CloudFront 표준 접근 로그 버킷 도메인(예: peaket-edge-logs.s3.amazonaws.com). 비우면 로그 설정을 만들지 않는다.
variable "cloudfront_log_bucket_domain_name" {
  type    = string
  default = ""
}

# WAF 로그 S3 버킷 ARN. 비우면 WAF 로그 설정을 만들지 않는다. CloudFront 범위 WAF 로그 버킷은 us-east-1이다.
variable "waf_log_bucket_arn" {
  type    = string
  default = ""
}

# 화면 배포 /_t/* 텔레메트리 원본(① 팬·파트너 원본 NLB). console·scanner 배포가 쓴다.
variable "telemetry_origin_domain_name" {
  type    = string
  default = "origin.peaket.example"
}

# CloudFront가 원본 요청에 붙이는 원본 확인 헤더 값(x-peaket-origin-verify). 값은 저장소에 두지 않고 terraform.tfvars·CI 비밀로만 넘긴다.
variable "origin_verify_value" {
  type      = string
  sensitive = true
}
