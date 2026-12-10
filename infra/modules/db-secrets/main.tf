# F-09-4 저장소 비밀(교대 사용자) 교체(T3). 정본: docs/devops.md:688~698(§8.3)·D-T34,
# docs/security/asvs/delivery.md:147(13.3.4), docs/security/secrets-and-keys.md 관리 규칙 1·6·9.
# 값의 원천은 같은 폴더의 secrets-plan.json이다. 실제 Secrets Manager·Lambda·Aurora 호출은 T4(미실행)다.
# 30일마다 04:00~06:00 KST(UTC 19:00)에 교대 사용자(`<서비스>_app`·`<서비스>_app_clone`) 가운데
# 지금 쓰지 않는 쪽의 비밀번호만 바꾼다. 교체 함수 코드는 packages/platform/src/secret-rotation.ts다.
locals {
  plan = jsondecode(file("${path.module}/secrets-plan.json"))
  # 비밀 이름은 계획의 secretSuffix에서 만든다. HCL에 경로를 따로 적지 않는다.
  secret_names = { for db in local.plan.databases : db.name => "peaket/${var.environment}/${db.secretSuffix}" }
}

resource "aws_secretsmanager_secret" "purchase" {
  name                    = local.secret_names["purchase"]
  description             = "PEAKET purchase DB 교대 사용자 (purchase_app·purchase_app_clone, F-09-4)"
  recovery_window_in_days = 30
  kms_key_id              = var.kms_key_arn == "" ? null : var.kms_key_arn
}

resource "aws_secretsmanager_secret" "payment" {
  name                    = local.secret_names["payment"]
  description             = "PEAKET payment DB 교대 사용자 (payment_app·payment_app_clone, F-09-4)"
  recovery_window_in_days = 30
  kms_key_id              = var.kms_key_arn == "" ? null : var.kms_key_arn
}

resource "aws_secretsmanager_secret" "ticket" {
  name                    = local.secret_names["ticket"]
  description             = "PEAKET ticket DB 교대 사용자 (ticket_app·ticket_app_clone, F-09-4)"
  recovery_window_in_days = 30
  kms_key_id              = var.kms_key_arn == "" ? null : var.kms_key_arn
}

resource "aws_secretsmanager_secret" "ops" {
  name                    = local.secret_names["ops"]
  description             = "PEAKET ops DB 교대 사용자 (ops_app·ops_app_clone, F-09-4)"
  recovery_window_in_days = 30
  kms_key_id              = var.kms_key_arn == "" ? null : var.kms_key_arn
}

resource "aws_secretsmanager_secret" "identity" {
  name                    = local.secret_names["identity"]
  description             = "PEAKET identity DB 교대 사용자 (identity_app·identity_app_clone, F-09-4)"
  recovery_window_in_days = 30
  kms_key_id              = var.kms_key_arn == "" ? null : var.kms_key_arn
}

resource "aws_secretsmanager_secret" "core" {
  name                    = local.secret_names["core"]
  description             = "PEAKET core DB 교대 사용자 (core_app·core_app_clone, F-09-4)"
  recovery_window_in_days = 30
  kms_key_id              = var.kms_key_arn == "" ? null : var.kms_key_arn
}

# 교체 Lambda 실행 역할과 최소 권한. 교체 대상 비밀만 다루고, KMS는 복호·데이터 키 생성만 한다.
resource "aws_iam_role" "rotation" {
  name = "peaket-db-secret-rotation"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_policy" "rotation" {
  name = "peaket-db-secret-rotation"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = local.plan.iam.secretActions
        Resource = [
          aws_secretsmanager_secret.purchase.arn,
          aws_secretsmanager_secret.payment.arn,
          aws_secretsmanager_secret.ticket.arn,
          aws_secretsmanager_secret.ops.arn,
          aws_secretsmanager_secret.identity.arn,
          aws_secretsmanager_secret.core.arn,
        ]
      },
      {
        Effect   = "Allow"
        Action   = local.plan.iam.kmsActions
        Resource = var.kms_key_arn == "" ? "*" : var.kms_key_arn
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.region}:${data.aws_caller_identity.current.account_id}:log-group:/aws/lambda/${local.plan.rotationLambda.name}:*"
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "rotation" {
  role       = aws_iam_role.rotation.name
  policy_arn = aws_iam_policy.rotation.arn
}

data "aws_caller_identity" "current" {}

# 교체 함수 껍데기. zip은 소유자·CI가 올린다(T4). 올리기 전에는 함수를 만들지 않는다.
resource "aws_lambda_function" "rotation" {
  count             = var.rotation_lambda_bucket == "" ? 0 : 1
  function_name     = local.plan.rotationLambda.name
  role              = aws_iam_role.rotation.arn
  runtime           = local.plan.rotationLambda.runtime
  handler           = local.plan.rotationLambda.handler
  timeout           = local.plan.rotationLambda.timeoutSeconds
  memory_size       = local.plan.rotationLambda.memoryMb
  s3_bucket         = var.rotation_lambda_bucket
  s3_key            = var.rotation_lambda_key
  s3_object_version = var.rotation_lambda_version == "" ? null : var.rotation_lambda_version
}

# 교체 일정. Lambda가 없으면 일정도 만들지 않는다(교체 없는 비밀을 30일마다 부르지 않게 한다).
resource "aws_secretsmanager_secret_rotation" "purchase" {
  count               = var.rotation_lambda_bucket == "" ? 0 : 1
  secret_id           = aws_secretsmanager_secret.purchase.id
  rotation_lambda_arn = aws_lambda_function.rotation[0].arn
  rotation_rules {
    schedule_expression = local.plan.scheduleExpression
  }
}

resource "aws_secretsmanager_secret_rotation" "payment" {
  count               = var.rotation_lambda_bucket == "" ? 0 : 1
  secret_id           = aws_secretsmanager_secret.payment.id
  rotation_lambda_arn = aws_lambda_function.rotation[0].arn
  rotation_rules {
    schedule_expression = local.plan.scheduleExpression
  }
}

resource "aws_secretsmanager_secret_rotation" "ticket" {
  count               = var.rotation_lambda_bucket == "" ? 0 : 1
  secret_id           = aws_secretsmanager_secret.ticket.id
  rotation_lambda_arn = aws_lambda_function.rotation[0].arn
  rotation_rules {
    schedule_expression = local.plan.scheduleExpression
  }
}

resource "aws_secretsmanager_secret_rotation" "ops" {
  count               = var.rotation_lambda_bucket == "" ? 0 : 1
  secret_id           = aws_secretsmanager_secret.ops.id
  rotation_lambda_arn = aws_lambda_function.rotation[0].arn
  rotation_rules {
    schedule_expression = local.plan.scheduleExpression
  }
}

resource "aws_secretsmanager_secret_rotation" "identity" {
  count               = var.rotation_lambda_bucket == "" ? 0 : 1
  secret_id           = aws_secretsmanager_secret.identity.id
  rotation_lambda_arn = aws_lambda_function.rotation[0].arn
  rotation_rules {
    schedule_expression = local.plan.scheduleExpression
  }
}

resource "aws_secretsmanager_secret_rotation" "core" {
  count               = var.rotation_lambda_bucket == "" ? 0 : 1
  secret_id           = aws_secretsmanager_secret.core.id
  rotation_lambda_arn = aws_lambda_function.rotation[0].arn
  rotation_rules {
    schedule_expression = local.plan.scheduleExpression
  }
}

# Secrets Manager가 교체 함수를 부를 수 있게 한다. 대상 비밀마다 하나다.
resource "aws_lambda_permission" "purchase" {
  count         = var.rotation_lambda_bucket == "" ? 0 : 1
  statement_id  = "AllowSecretsManagerPurchase"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.rotation[0].function_name
  principal     = "secretsmanager.amazonaws.com"
  source_arn    = aws_secretsmanager_secret.purchase.arn
}

resource "aws_lambda_permission" "payment" {
  count         = var.rotation_lambda_bucket == "" ? 0 : 1
  statement_id  = "AllowSecretsManagerPayment"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.rotation[0].function_name
  principal     = "secretsmanager.amazonaws.com"
  source_arn    = aws_secretsmanager_secret.payment.arn
}

resource "aws_lambda_permission" "ticket" {
  count         = var.rotation_lambda_bucket == "" ? 0 : 1
  statement_id  = "AllowSecretsManagerTicket"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.rotation[0].function_name
  principal     = "secretsmanager.amazonaws.com"
  source_arn    = aws_secretsmanager_secret.ticket.arn
}

resource "aws_lambda_permission" "ops" {
  count         = var.rotation_lambda_bucket == "" ? 0 : 1
  statement_id  = "AllowSecretsManagerOps"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.rotation[0].function_name
  principal     = "secretsmanager.amazonaws.com"
  source_arn    = aws_secretsmanager_secret.ops.arn
}

resource "aws_lambda_permission" "identity" {
  count         = var.rotation_lambda_bucket == "" ? 0 : 1
  statement_id  = "AllowSecretsManagerIdentity"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.rotation[0].function_name
  principal     = "secretsmanager.amazonaws.com"
  source_arn    = aws_secretsmanager_secret.identity.arn
}

resource "aws_lambda_permission" "core" {
  count         = var.rotation_lambda_bucket == "" ? 0 : 1
  statement_id  = "AllowSecretsManagerCore"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.rotation[0].function_name
  principal     = "secretsmanager.amazonaws.com"
  source_arn    = aws_secretsmanager_secret.core.arn
}
