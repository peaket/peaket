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

# 정책의 ARN에 적는 실제 MSK 클러스터 이름. 클러스터를 만드는 스택의 local.msk_cluster_names를 그대로 넘긴다
# (이름을 따로 적으면 권한이 없는 클러스터를 가리켜 모든 연결이 거부된다. tools/ci/kafka-acl.mjs가 견준다).
variable "cluster_names" {
  type = object({
    trade-control = string
    telemetry     = string
  })

  validation {
    condition     = alltrue([for name in values(var.cluster_names) : can(regex("^[A-Za-z0-9][A-Za-z0-9-]{0,63}$", name))])
    error_message = "cluster_names는 실제 MSK 클러스터 이름이다(영문·숫자·붙임표, 와일드카드와 자리 표시자 없음)."
  }
}
