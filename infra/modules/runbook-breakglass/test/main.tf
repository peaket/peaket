# F-02-7-t3 runbook-breakglass 모듈 검증 틀(.github/workflows/iac-check.yml이 init -backend=false·validate한다).
# 별칭(aws.tokyo)이 있는 모듈은 모듈 폴더만 validate하면 provider["registry.terraform.io/hashicorp/aws"].tokyo가 없다고 실패한다.
# 그래서 이 틀이 서울·도쿄 provider를 만들고 providers를 넘긴다. 실제 자원은 만들지 않는다(plan·apply 없음).
provider "aws" {
  region = "ap-northeast-2"
}

provider "aws" {
  alias  = "tokyo"
  region = "ap-northeast-1"
}

module "runbook_breakglass" {
  source = "../"

  providers = {
    aws.tokyo = aws.tokyo
  }

  name_prefix          = "peaket-test"
  operator_ids         = ["op-key-test"]
  operator_role_names  = { "op-key-test" = "peaket-test-runbook-operator" }
  key_admin_role_names = ["peaket-test-key-admin"]
}
