output "secret_arns" {
  description = "DB 이름 → 서비스 비밀 ARN. ExternalSecret(peaket/<환경>/db/<DB>-app)이 읽는 자리다."
  value = {
    purchase = aws_secretsmanager_secret.purchase.arn
    payment  = aws_secretsmanager_secret.payment.arn
    ticket   = aws_secretsmanager_secret.ticket.arn
    ops      = aws_secretsmanager_secret.ops.arn
    identity = aws_secretsmanager_secret.identity.arn
    core     = aws_secretsmanager_secret.core.arn
  }
}

output "rotation_role_arn" {
  description = "교체 Lambda 실행 역할 ARN."
  value       = aws_iam_role.rotation.arn
}

output "rotation_lambda_arn" {
  description = "교체 Lambda ARN. zip을 올리지 않았으면 빈 문자열이다(함수를 만들지 않는다)."
  value       = var.rotation_lambda_bucket == "" ? "" : aws_lambda_function.rotation[0].arn
}

output "rotation_schedule_expression" {
  description = "교체 일정(cron). UTC 19:00 = KST 04:00, 정비 시간 04:00~06:00 안이다."
  value       = jsondecode(file("${path.module}/secrets-plan.json")).scheduleExpression
}
