# 엣지 저장소 쓰기 전용 함수(HOT-012, T3). 정본: ADR-0456 결정 1·5·6·7, ADR-0234, docs/infra.md §4.1.
# 값의 원천은 같은 폴더의 writer-plan.json이다. 실제 Lambda·IAM·저장소 적용은 T4(미실행)다.
# 함수 코드는 services/edge-flag-writer다. 코드는 하나이고, 쓰는 키의 범위(sale·mode)마다 나눠 배포해 부르는 권한을 가른다.
# 부르는 쪽·파일 버킷의 정책 문서는 outputs.tf가 낸다. 워크로드 역할에 붙이는 일은 스택 몫이다.
locals {
  plan      = jsondecode(file("${path.module}/writer-plan.json"))
  functions = { for f in local.plan.functions : f.name => f }
  # 함수 묶음(zip)은 CI가 올린다(T4). 올리기 전에는 함수와 별칭을 만들지 않는다
  deployed = toset(var.function_bucket == "" ? [] : keys(local.functions))
}

# 함수가 로그 묶음을 스스로 만들지 않게(권한을 주지 않는다) 먼저 만든다
resource "aws_cloudwatch_log_group" "writer" {
  for_each          = local.functions
  name              = "/aws/lambda/${each.key}"
  retention_in_days = var.log_retention_days
}

resource "aws_iam_role" "writer" {
  for_each = local.functions
  name     = each.key
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

# IAM은 저장소의 키 이름을 가르지 못한다. 받은 키만 다루는 것은 함수 코드가 지킨다(ADR-0456 결정 6)
resource "aws_iam_role_policy" "writer" {
  for_each = local.functions
  name     = each.key
  role     = aws_iam_role.writer[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = local.plan.iam.writer
        Resource = var.key_value_store_arn
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.writer[each.key].arn}:*"
      },
    ]
  })
}

resource "aws_lambda_function" "writer" {
  for_each                       = local.deployed
  function_name                  = each.key
  role                           = aws_iam_role.writer[each.key].arn
  runtime                        = local.functions[each.key].runtime
  handler                        = local.functions[each.key].handler
  timeout                        = local.functions[each.key].timeoutSeconds
  memory_size                    = local.functions[each.key].memoryMb
  reserved_concurrent_executions = local.functions[each.key].reservedConcurrency
  s3_bucket                      = var.function_bucket
  s3_key                         = var.function_key
  s3_object_version              = var.function_version == "" ? null : var.function_version
  # 별칭이 가리킬 판을 낸다. 되돌리기는 별칭을 앞 판으로 옮기는 것이다(런북 F-09-4 6절)
  publish = true

  environment {
    variables = {
      PEAKET_ENV                 = var.environment
      PEAKET_EDGE_WRITER_SCOPE   = local.functions[each.key].scope
      PEAKET_EDGE_WRITER_KVS_ARN = var.key_value_store_arn
    }
  }

  depends_on = [aws_iam_role_policy.writer]

  # 변수를 빠뜨린 적용이 함수를 지우지 않게 막는다(HOT-012 IR-04).
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_lambda_alias" "writer" {
  for_each         = local.deployed
  name             = local.functions[each.key].alias
  function_name    = aws_lambda_function.writer[each.key].function_name
  function_version = aws_lambda_function.writer[each.key].version

  # 함수와 함께 별칭이 지워져 부르는 쪽이 닿지 않게 막는다(HOT-012 IR-04).
  lifecycle {
    prevent_destroy = true
  }
}
