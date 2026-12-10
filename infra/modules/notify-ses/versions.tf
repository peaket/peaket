# F-06-6 알림 메일 발송(SES)·결과 통로(SNS)·발송 권한(IAM) 모듈의 판 범위(ADR-0420 결정 3).
# 제공자 판은 이 모듈을 부르는 스택의 잠금 파일이 정한다(msk-iam과 같은 꼴). provider 블록은 두지 않는다.
terraform {
  required_version = ">= 1.11.0, < 2.0.0"

  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}
