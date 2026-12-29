output "function_alias_arns" {
  description = "함수 이름 → 별칭 live의 ARN. queue-svc의 PEAKET_EDGE_WRITER_FUNCTION에 sale 함수의 것을, ops-svc의 PEAKET_ENTRY_MODE_WRITER_FUNCTION에 mode 함수의 것을 넣는다. 함수 묶음을 올리지 않았으면 비어 있다."
  value       = { for name, alias in aws_lambda_alias.writer : name => alias.arn }
}

output "caller_policies" {
  description = "워크로드 → 함수를 부르는 정책 문서(JSON). 별칭 하나만 연다. 함수 묶음을 올리지 않았으면 비어 있다."
  value = {
    for c in local.plan.iam.callers : c.workload => jsonencode({
      Version = "2012-10-17"
      Statement = [{
        Effect   = "Allow"
        Action   = c.actions
        Resource = aws_lambda_alias.writer[c.function].arn
      }]
    }) if contains(local.deployed, c.function)
  }
}

output "queue_files_policies" {
  description = "워크로드 → 대기열 공개 파일을 올리는 정책 문서(JSON). 정한 키 꼴에 쓰기만 연다."
  value = {
    for r in local.plan.iam.queueFiles : r.workload => jsonencode({
      Version = "2012-10-17"
      Statement = [{
        Effect   = "Allow"
        Action   = r.actions
        Resource = [for p in r.keyPatterns : "${var.queue_files_bucket_arn}/${p}"]
      }]
    })
  }
}
