variable "account_id" {
  type = string
}

variable "region" {
  type    = string
  default = "ap-northeast-2"
}

# 세션 이름 `<워크로드>-<환경>`과 소비자 그룹 `peaket.<작업자>.<환경>`에 쓰는 환경 이름. 앱의 PEAKET_ENV와 같은 값이다.
# 기본값을 두지 않는다: 빠뜨리면 다른 환경의 그룹 이름으로 만들어지지 않고 계획이 멈춘다.
variable "environment" {
  type = string

  validation {
    condition     = contains(["staging", "demo", "prod"], var.environment)
    error_message = "environment는 staging, demo, prod 가운데 하나다(PEAKET_ENV와 같은 값)."
  }
}
