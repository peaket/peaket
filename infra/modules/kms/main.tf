# F-09-4 KMS 키·별칭·키 정책(T3). 정본: docs/security/secrets-and-keys.md, docs/BUILD_ORDER.md:576.
# 값의 원천은 같은 폴더의 key-plan.json이고, keys 목록과 아래 리소스 이름이 1:1이다.
# 실제 키 생성·적용(apply)은 AWS 계정 뒤(T4)이고, 이 파일은 terraform validate까지만 확인한다.
locals {
  keys = jsondecode(file("${path.module}/key-plan.json"))

  # 권한 이름 → KMS 동작 이름. 정본의 Encrypt·Decrypt·GenerateMac·VerifyMac과 봉투 암호화의 GenerateDataKey(가상계좌 키·admin-totp 키, ADR-0428 결정 7·보강)만 쓴다.
  # 키의 암호화 컨텍스트 조건(kms:EncryptionContext:purpose)은 동작을 가리지 않고 그 키의 모든 문장에 붙는다(아래 key_policies).
  action_names = {
    encrypt         = "Encrypt"
    decrypt         = "Decrypt"
    generateMac     = "GenerateMac"
    verifyMac       = "VerifyMac"
    generateDataKey = "GenerateDataKey"
  }

  # [{ workload, action, key }]로 펼친 권한 목록. 키 하나가 워크로드 여럿에게 같은 동작을 줄 수 있다.
  grants = flatten([
    for key in local.keys.keys : [
      for action, principals in key.principals : [
        for workload in principals : {
          workload = workload
          action   = action
          key      = key.name
        }
      ]
    ]
  ])

  workloads = distinct([for grant in local.grants : grant.workload])

  # 키마다 붙는 정책. 계정 루트 주체(`arn:aws:iam::<계정>:root`)와 `kms:*`는 쓰지 않는다(정본).
  # 관리자 역할은 키 정책을 바꾸고 끄기·삭제 예약을 하는 플랫폼(SRE) 역할이다. 정본이 루트 주체를 금지하므로
  # 이름을 명시한다. 실제 역할 이름은 F-09-1/INF-020이 정한다([가정], var.key_admin_role_names).
  key_admin_statements = length(var.key_admin_role_names) == 0 ? [] : [{
    Effect = "Allow"
    Principal = {
      AWS = [for role in var.key_admin_role_names : "arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/${role}"]
    }
    Action = [
      "kms:CancelKeyDeletion",
      "kms:CreateAlias",
      "kms:CreateGrant",
      "kms:DeleteAlias",
      "kms:DescribeKey",
      "kms:DisableKey",
      "kms:DisableKeyRotation",
      "kms:EnableKey",
      "kms:EnableKeyRotation",
      "kms:GetKeyPolicy",
      "kms:GetKeyRotationStatus",
      "kms:ListGrants",
      "kms:PutKeyPolicy",
      "kms:ReplicateKey",
      "kms:RevokeGrant",
      "kms:ScheduleKeyDeletion",
      "kms:TagResource",
      "kms:UntagResource",
      "kms:UpdateAlias",
      "kms:UpdatePrimaryRegion",
    ]
    Resource = "*"
  }]

  key_policies = {
    for key in local.keys.keys : key.name => jsonencode({
      Version = "2012-10-17"
      Statement = concat(
        local.key_admin_statements,
        [
          for action, principals in key.principals : merge(
            {
              Effect = "Allow"
              Principal = {
                AWS = [for workload in principals : "arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/peaket-${workload}"]
              }
              Action   = concat(["kms:${local.action_names[action]}"], contains(["encrypt", "decrypt"], action) ? ["kms:DescribeKey"] : [])
              Resource = "*"
            },
            lookup(key, "encryptionContext", null) == null ? {} : {
              Condition = {
                StringEquals = { "kms:EncryptionContext:purpose" = key.encryptionContext }
              }
            },
          ) if length(principals) > 0
        ],
      )
    })
  }

  # 워크로드별 IAM 정책 문서. 이 모듈은 정책을 만들기만 하고, 역할에 붙이는 일은 스택(F-09-1)이 한다.
  # 키 ARN은 아래 리소스에서 오므로 apply 때 정해진다.
  key_arns = {
    admin-totp            = aws_kms_key.admin_totp.arn
    virtual-account       = aws_kms_key.virtual_account.arn
    admin-password-pepper = aws_kms_key.admin_password_pepper.arn
    ci-hmac               = aws_kms_key.ci_hmac.arn
    pid-hmac              = aws_kms_key.pid_hmac.arn
    analytics-pseudonym   = aws_kms_key.analytics_pseudonym.arn
    inv-ref-key-device    = aws_kms_key.inv_ref_key_device.arn
    inv-ref-key-contact   = aws_kms_key.inv_ref_key_contact.arn
    inv-ref-key-pay       = aws_kms_key.inv_ref_key_pay.arn
    shuffle-seed          = aws_kms_key.shuffle_seed.arn
  }

  workload_policy_documents = {
    for workload in local.workloads : workload => jsonencode({
      Version = "2012-10-17"
      Statement = [
        for action in distinct([for grant in local.grants : grant.action if grant.workload == workload]) : {
          Effect   = "Allow"
          Action   = concat(["kms:${local.action_names[action]}"], contains(["encrypt", "decrypt"], action) ? ["kms:DescribeKey"] : [])
          Resource = [for grant in local.grants : local.key_arns[grant.key] if grant.workload == workload && grant.action == action]
        }
      ]
    })
  }
}

data "aws_caller_identity" "current" {}

resource "aws_kms_key" "admin_totp" {
  description              = "PEAKET admin-totp (F-09-4)"
  customer_master_key_spec = "SYMMETRIC_DEFAULT"
  key_usage                = "ENCRYPT_DECRYPT"
  multi_region             = true
  deletion_window_in_days  = 30
  enable_key_rotation      = true
  rotation_period_in_days  = 365
  policy                   = local.key_policies["admin-totp"]
}

resource "aws_kms_alias" "admin_totp_alias" {
  name          = "alias/peaket-admin-totp"
  target_key_id = aws_kms_key.admin_totp.key_id
}

resource "aws_kms_key" "virtual_account" {
  description              = "PEAKET virtual-account (F-09-4)"
  customer_master_key_spec = "SYMMETRIC_DEFAULT"
  key_usage                = "ENCRYPT_DECRYPT"
  multi_region             = true
  deletion_window_in_days  = 30
  enable_key_rotation      = true
  rotation_period_in_days  = 365
  policy                   = local.key_policies["virtual-account"]
}

resource "aws_kms_alias" "virtual_account_alias" {
  name          = "alias/peaket-virtual-account"
  target_key_id = aws_kms_key.virtual_account.key_id
}

resource "aws_kms_key" "admin_password_pepper" {
  description              = "PEAKET admin-password-pepper (F-09-4)"
  customer_master_key_spec = "HMAC_256"
  key_usage                = "GENERATE_VERIFY_MAC"
  multi_region             = true
  deletion_window_in_days  = 30
  policy                   = local.key_policies["admin-password-pepper"]
}

resource "aws_kms_alias" "admin_password_pepper_alias" {
  name          = "alias/peaket-admin-password-pepper"
  target_key_id = aws_kms_key.admin_password_pepper.key_id
}

resource "aws_kms_key" "ci_hmac" {
  description              = "PEAKET ci-hmac (F-09-4)"
  customer_master_key_spec = "HMAC_256"
  key_usage                = "GENERATE_VERIFY_MAC"
  multi_region             = true
  deletion_window_in_days  = 30
  policy                   = local.key_policies["ci-hmac"]
}

resource "aws_kms_alias" "ci_hmac_alias" {
  name          = "alias/peaket-ci-hmac"
  target_key_id = aws_kms_key.ci_hmac.key_id
}

resource "aws_kms_key" "pid_hmac" {
  description              = "PEAKET pid-hmac (F-09-4)"
  customer_master_key_spec = "HMAC_256"
  key_usage                = "GENERATE_VERIFY_MAC"
  multi_region             = true
  deletion_window_in_days  = 30
  policy                   = local.key_policies["pid-hmac"]
}

resource "aws_kms_alias" "pid_hmac_alias" {
  name          = "alias/peaket-pid-hmac"
  target_key_id = aws_kms_key.pid_hmac.key_id
}

resource "aws_kms_key" "analytics_pseudonym" {
  description              = "PEAKET analytics-pseudonym (F-09-4)"
  customer_master_key_spec = "HMAC_256"
  key_usage                = "GENERATE_VERIFY_MAC"
  multi_region             = false
  deletion_window_in_days  = 30
  policy                   = local.key_policies["analytics-pseudonym"]
}

resource "aws_kms_alias" "analytics_pseudonym_alias" {
  name          = "alias/peaket-analytics-pseudonym"
  target_key_id = aws_kms_key.analytics_pseudonym.key_id
}

resource "aws_kms_key" "inv_ref_key_device" {
  description              = "PEAKET inv-ref-key-device (F-09-4)"
  customer_master_key_spec = "HMAC_256"
  key_usage                = "GENERATE_VERIFY_MAC"
  multi_region             = true
  deletion_window_in_days  = 30
  policy                   = local.key_policies["inv-ref-key-device"]
}

resource "aws_kms_alias" "inv_ref_key_device_alias" {
  name          = "alias/peaket-inv-ref-key-device"
  target_key_id = aws_kms_key.inv_ref_key_device.key_id
}

resource "aws_kms_key" "inv_ref_key_contact" {
  description              = "PEAKET inv-ref-key-contact (F-09-4)"
  customer_master_key_spec = "HMAC_256"
  key_usage                = "GENERATE_VERIFY_MAC"
  multi_region             = true
  deletion_window_in_days  = 30
  policy                   = local.key_policies["inv-ref-key-contact"]
}

resource "aws_kms_alias" "inv_ref_key_contact_alias" {
  name          = "alias/peaket-inv-ref-key-contact"
  target_key_id = aws_kms_key.inv_ref_key_contact.key_id
}

resource "aws_kms_key" "inv_ref_key_pay" {
  description              = "PEAKET inv-ref-key-pay (F-09-4)"
  customer_master_key_spec = "HMAC_256"
  key_usage                = "GENERATE_VERIFY_MAC"
  multi_region             = true
  deletion_window_in_days  = 30
  policy                   = local.key_policies["inv-ref-key-pay"]
}

resource "aws_kms_alias" "inv_ref_key_pay_alias" {
  name          = "alias/peaket-inv-ref-key-pay"
  target_key_id = aws_kms_key.inv_ref_key_pay.key_id
}

resource "aws_kms_key" "shuffle_seed" {
  description              = "PEAKET shuffle-seed (F-09-4)"
  customer_master_key_spec = "SYMMETRIC_DEFAULT"
  key_usage                = "ENCRYPT_DECRYPT"
  multi_region             = false
  deletion_window_in_days  = 30
  policy                   = local.key_policies["shuffle-seed"]
}

resource "aws_kms_alias" "shuffle_seed_alias" {
  name          = "alias/peaket-shuffle-seed"
  target_key_id = aws_kms_key.shuffle_seed.key_id
}

# 워크로드별 최소 권한 정책. 이 모듈은 정책을 만들기만 하고, 역할에 붙이는 일은 스택(F-09-1)이 한다.
resource "aws_iam_policy" "workload_kms" {
  for_each = local.workload_policy_documents
  name     = "peaket-${each.key}-kms"
  policy   = each.value
}
