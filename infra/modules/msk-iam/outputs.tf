# 생성 파일이다. 손으로 고치지 않는다(원천 deploy/data/peaket-data.yaml mskIam, node tools/ci/kafka-acl.mjs --write).
output "pod_identity_role_arns" {
  description = "워크로드 → Pod Identity 역할 ARN. EKS Pod Identity 연결은 스택(F-09-1)이 만든다."
  value = {
    purchase-svc-outbox-relay = aws_iam_role.purchase_svc_outbox_relay_pod_identity.arn
    purchase-svc              = aws_iam_role.purchase_svc_pod_identity.arn
    queue-svc                 = aws_iam_role.queue_svc_pod_identity.arn
    core-svc                  = aws_iam_role.core_svc_pod_identity.arn
    core-webhook-dispatcher   = aws_iam_role.core_webhook_dispatcher_pod_identity.arn
    ops-svc                   = aws_iam_role.ops_svc_pod_identity.arn
    trust-svc                 = aws_iam_role.trust_svc_pod_identity.arn
    identity-svc              = aws_iam_role.identity_svc_pod_identity.arn
    payment-svc               = aws_iam_role.payment_svc_pod_identity.arn
    ticket-svc                = aws_iam_role.ticket_svc_pod_identity.arn
    realtime-gw               = aws_iam_role.realtime_gw_pod_identity.arn
    admission-ctrl            = aws_iam_role.admission_ctrl_pod_identity.arn
    core-svc-outbox-relay     = aws_iam_role.core_svc_outbox_relay_pod_identity.arn
    identity-svc-outbox-relay = aws_iam_role.identity_svc_outbox_relay_pod_identity.arn
    ops-svc-outbox-relay      = aws_iam_role.ops_svc_outbox_relay_pod_identity.arn
    payment-svc-outbox-relay  = aws_iam_role.payment_svc_outbox_relay_pod_identity.arn
    ticket-svc-outbox-relay   = aws_iam_role.ticket_svc_outbox_relay_pod_identity.arn
    ops-svc-bot-sample        = aws_iam_role.ops_svc_bot_sample_pod_identity.arn
    ops-rt                    = aws_iam_role.ops_rt_pod_identity.arn
    analytics-ingest          = aws_iam_role.analytics_ingest_pod_identity.arn
    inv-ingest                = aws_iam_role.inv_ingest_pod_identity.arn
    trust-reassess            = aws_iam_role.trust_reassess_pod_identity.arn
    rt-pulse                  = aws_iam_role.rt_pulse_pod_identity.arn
    schema-registry           = aws_iam_role.schema_registry_pod_identity.arn
  }
}

output "msk_role_arns" {
  description = "워크로드 → MSK 전용 역할 ARN. 앱은 이 역할만 맡고 고정 세션 이름을 쓴다(D-T30 ②)."
  value = {
    purchase-svc-outbox-relay = aws_iam_role.purchase_svc_outbox_relay_msk.arn
    purchase-svc              = aws_iam_role.purchase_svc_msk.arn
    queue-svc                 = aws_iam_role.queue_svc_msk.arn
    core-svc                  = aws_iam_role.core_svc_msk.arn
    core-webhook-dispatcher   = aws_iam_role.core_webhook_dispatcher_msk.arn
    ops-svc                   = aws_iam_role.ops_svc_msk.arn
    trust-svc                 = aws_iam_role.trust_svc_msk.arn
    identity-svc              = aws_iam_role.identity_svc_msk.arn
    payment-svc               = aws_iam_role.payment_svc_msk.arn
    ticket-svc                = aws_iam_role.ticket_svc_msk.arn
    realtime-gw               = aws_iam_role.realtime_gw_msk.arn
    admission-ctrl            = aws_iam_role.admission_ctrl_msk.arn
    core-svc-outbox-relay     = aws_iam_role.core_svc_outbox_relay_msk.arn
    identity-svc-outbox-relay = aws_iam_role.identity_svc_outbox_relay_msk.arn
    ops-svc-outbox-relay      = aws_iam_role.ops_svc_outbox_relay_msk.arn
    payment-svc-outbox-relay  = aws_iam_role.payment_svc_outbox_relay_msk.arn
    ticket-svc-outbox-relay   = aws_iam_role.ticket_svc_outbox_relay_msk.arn
    ops-svc-bot-sample        = aws_iam_role.ops_svc_bot_sample_msk.arn
    ops-rt                    = aws_iam_role.ops_rt_msk.arn
    analytics-ingest          = aws_iam_role.analytics_ingest_msk.arn
    inv-ingest                = aws_iam_role.inv_ingest_msk.arn
    trust-reassess            = aws_iam_role.trust_reassess_msk.arn
    rt-pulse                  = aws_iam_role.rt_pulse_msk.arn
    schema-registry           = aws_iam_role.schema_registry_msk.arn
  }
}

output "msk_session_names" {
  description = "워크로드 → 고정 세션 이름. `<워크로드>-<환경>` 꼴이며 앱 환경 값이 같은 값을 쓴다."
  value       = { for workload in jsondecode(file("${path.module}/iam-plan.json")).workloads : workload.name => replace(workload.sessionName, "{env}", var.environment) }
}
