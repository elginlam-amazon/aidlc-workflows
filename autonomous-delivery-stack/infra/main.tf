# ─── Data Sources ─────────────────────────────────────────────────────────────

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

data "tls_certificate" "gitlab" {
  url = "https://gitlab.com"
}

# ─── S3: Knowledge Bases & Reports ────────────────────────────────────────────

resource "aws_s3_bucket" "knowledge" {
  bucket = "delivery-stack-knowledge-${data.aws_caller_identity.current.account_id}"

  lifecycle {
    prevent_destroy = true
  }

  tags = {
    Name = "delivery-stack-knowledge"
  }
}

resource "aws_s3_bucket_versioning" "knowledge" {
  bucket = aws_s3_bucket.knowledge.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "knowledge" {
  bucket = aws_s3_bucket.knowledge.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "knowledge" {
  bucket = aws_s3_bucket.knowledge.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_lifecycle_configuration" "knowledge" {
  bucket = aws_s3_bucket.knowledge.id

  depends_on = [aws_s3_bucket_versioning.knowledge]

  rule {
    id     = "ArchiveOldReports"
    status = "Enabled"

    filter {
      prefix = "reports/"
    }

    transition {
      days          = 90
      storage_class = "GLACIER"
    }
  }

  rule {
    id     = "CleanupTempArtifacts"
    status = "Enabled"

    filter {
      prefix = "artifacts/"
    }

    expiration {
      days = 30
    }
  }
}

# ─── KMS: Encryption Key ──────────────────────────────────────────────────────

resource "aws_kms_key" "secrets" {
  description             = "CMK for Delivery Stack secrets and notifications"
  deletion_window_in_days = 30
  enable_key_rotation     = true

  tags = {
    Name = "delivery-stack-${var.environment}-secrets"
  }
}

resource "aws_kms_alias" "secrets" {
  name          = "alias/delivery-stack-${var.environment}-secrets"
  target_key_id = aws_kms_key.secrets.key_id
}

# ─── Secrets Manager ──────────────────────────────────────────────────────────

resource "aws_secretsmanager_secret" "kiro_api_key" {
  name        = "delivery-stack/${var.environment}/kiro-api-key"
  description = "Kiro CLI API key for headless agent execution"
  kms_key_id  = aws_kms_key.secrets.arn
}

resource "aws_secretsmanager_secret" "gitlab_token" {
  name        = "delivery-stack/${var.environment}/gitlab-token"
  description = "GitLab API token for posting MR comments and status"
  kms_key_id  = aws_kms_key.secrets.arn
}

resource "aws_secretsmanager_secret" "jira_token" {
  name        = "delivery-stack/${var.environment}/jira-token"
  description = "Jira API token for creating quality gate tickets"
  kms_key_id  = aws_kms_key.secrets.arn
}

resource "aws_secretsmanager_secret" "gitlab_webhook_secret" {
  name        = "delivery-stack/${var.environment}/gitlab-webhook-secret"
  description = "Secret for validating GitLab webhook payloads"
  kms_key_id  = aws_kms_key.secrets.arn
}

resource "random_password" "gitlab_webhook_secret" {
  length  = 64
  special = false # excludePunctuation equivalent
}

resource "aws_secretsmanager_secret_version" "gitlab_webhook_secret" {
  secret_id = aws_secretsmanager_secret.gitlab_webhook_secret.id
  secret_string = jsonencode({
    webhook_secret = random_password.gitlab_webhook_secret.result
  })
}

# ─── SSM Parameter Store (Thresholds & Config) ────────────────────────────────

resource "aws_ssm_parameter" "max_high_findings" {
  name        = "/delivery-stack/${var.environment}/thresholds/max-high-findings"
  description = "Maximum allowed high-severity findings before merge is blocked"
  type        = "String"
  value       = "0"
}

resource "aws_ssm_parameter" "max_medium_findings" {
  name        = "/delivery-stack/${var.environment}/thresholds/max-medium-findings"
  description = "Maximum allowed medium-severity findings before warning is issued"
  type        = "String"
  value       = "10"
}

resource "aws_ssm_parameter" "agent_config" {
  name        = "/delivery-stack/${var.environment}/agent-config"
  description = "Agent execution configuration"
  type        = "String"
  value = jsonencode({
    agents          = ["coding", "testing", "security", "documentation"]
    timeout_seconds = 900
    kiro_cli_flags  = "--no-interactive --trust-tools=read,grep,glob,code"
    model           = "auto"
  })
}

# ─── SNS: Notifications ──────────────────────────────────────────────────────

resource "aws_sns_topic" "alerts" {
  name              = "delivery-stack-${var.environment}-alerts"
  display_name      = "AI Quality Gate Alerts"
  kms_master_key_id = aws_kms_key.secrets.arn
}

resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.notification_email
}

resource "aws_sns_topic_policy" "allow_eventbridge" {
  arn    = aws_sns_topic.alerts.arn
  policy = data.aws_iam_policy_document.sns_topic_policy.json
}

data "aws_iam_policy_document" "sns_topic_policy" {
  statement {
    sid     = "AllowEventBridgePublish"
    effect  = "Allow"
    actions = ["SNS:Publish"]

    principals {
      type        = "Service"
      identifiers = ["events.amazonaws.com"]
    }

    resources = [aws_sns_topic.alerts.arn]
  }
}

# ─── EventBridge: Custom Event Bus ────────────────────────────────────────────

resource "aws_cloudwatch_event_bus" "delivery" {
  name = "delivery-stack-${var.environment}"
}

resource "aws_cloudwatch_event_rule" "merge_request" {
  name           = "delivery-stack-${var.environment}-mr-events"
  description    = "Triggers on GitLab MR events (when using AWS-native webhook receiver)"
  event_bus_name = aws_cloudwatch_event_bus.delivery.name

  event_pattern = jsonencode({
    source      = ["custom.gitlab"]
    detail-type = ["merge_request"]
    detail = {
      object_attributes = {
        action = ["open", "update", "reopen"]
      }
    }
  })
}

resource "aws_cloudwatch_event_target" "mr_to_sns" {
  rule           = aws_cloudwatch_event_rule.merge_request.name
  event_bus_name = aws_cloudwatch_event_bus.delivery.name
  target_id      = "quality-gate-alerts"
  arn            = aws_sns_topic.alerts.arn
}

# ─── IAM: GitLab OIDC Provider ────────────────────────────────────────────────

resource "aws_iam_openid_connect_provider" "gitlab" {
  url             = "https://gitlab.com"
  client_id_list  = ["https://gitlab.com"]
  thumbprint_list = [data.tls_certificate.gitlab.certificates[0].sha1_fingerprint]
}

# ─── IAM: CI Runner Role ──────────────────────────────────────────────────────

data "aws_iam_policy_document" "ci_runner_assume_role" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.gitlab.arn]
    }

    condition {
      test     = "StringLike"
      variable = "gitlab.com:sub"
      values   = ["project_path:${var.gitlab_project_path}:*"]
    }
  }
}

resource "aws_iam_role" "ci_runner" {
  name               = "delivery-stack-${var.environment}-ci-runner"
  description        = "Role assumed by GitLab CI runners for agent execution"
  assume_role_policy = data.aws_iam_policy_document.ci_runner_assume_role.json
}

# CI Runner — S3 read access (knowledge bases)
data "aws_iam_policy_document" "ci_runner_s3_read" {
  statement {
    sid    = "ReadKnowledgeBases"
    effect = "Allow"
    actions = [
      "s3:GetObject",
      "s3:GetObjectVersion",
      "s3:ListBucket",
    ]
    resources = [
      aws_s3_bucket.knowledge.arn,
      "${aws_s3_bucket.knowledge.arn}/shared/*",
      "${aws_s3_bucket.knowledge.arn}/coding/*",
      "${aws_s3_bucket.knowledge.arn}/testing/*",
      "${aws_s3_bucket.knowledge.arn}/security/*",
      "${aws_s3_bucket.knowledge.arn}/documentation/*",
      "${aws_s3_bucket.knowledge.arn}/manifest.json",
    ]
  }

  statement {
    sid    = "WriteReportsAndArtifacts"
    effect = "Allow"
    actions = [
      "s3:PutObject",
      "s3:PutObjectAcl",
    ]
    resources = [
      "${aws_s3_bucket.knowledge.arn}/reports/*",
      "${aws_s3_bucket.knowledge.arn}/artifacts/*",
    ]
  }
}

resource "aws_iam_role_policy" "ci_runner_s3" {
  name   = "s3-knowledge-access"
  role   = aws_iam_role.ci_runner.id
  policy = data.aws_iam_policy_document.ci_runner_s3_read.json
}

# CI Runner — Secrets Manager read access
data "aws_iam_policy_document" "ci_runner_secrets" {
  statement {
    sid    = "ReadSecrets"
    effect = "Allow"
    actions = [
      "secretsmanager:GetSecretValue",
      "secretsmanager:DescribeSecret",
    ]
    resources = [
      aws_secretsmanager_secret.kiro_api_key.arn,
      aws_secretsmanager_secret.gitlab_token.arn,
      aws_secretsmanager_secret.jira_token.arn,
    ]
  }
}

resource "aws_iam_role_policy" "ci_runner_secrets" {
  name   = "secrets-read"
  role   = aws_iam_role.ci_runner.id
  policy = data.aws_iam_policy_document.ci_runner_secrets.json
}

# CI Runner — SSM Parameter Store read access
data "aws_iam_policy_document" "ci_runner_ssm" {
  statement {
    sid    = "ReadParameters"
    effect = "Allow"
    actions = [
      "ssm:GetParameter",
      "ssm:GetParameters",
    ]
    resources = [
      "arn:aws:ssm:${data.aws_region.current.name}:${data.aws_caller_identity.current.account_id}:parameter/delivery-stack/${var.environment}/*",
    ]
  }
}

resource "aws_iam_role_policy" "ci_runner_ssm" {
  name   = "ssm-read"
  role   = aws_iam_role.ci_runner.id
  policy = data.aws_iam_policy_document.ci_runner_ssm.json
}

# CI Runner — SNS publish access
data "aws_iam_policy_document" "ci_runner_sns" {
  statement {
    sid       = "PublishAlerts"
    effect    = "Allow"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.alerts.arn]
  }
}

resource "aws_iam_role_policy" "ci_runner_sns" {
  name   = "sns-publish"
  role   = aws_iam_role.ci_runner.id
  policy = data.aws_iam_policy_document.ci_runner_sns.json
}

# ─── IAM: Knowledge Base Admin Role ───────────────────────────────────────────

data "aws_iam_policy_document" "kb_admin_assume_role" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "AWS"
      identifiers = ["arn:aws:iam::${data.aws_caller_identity.current.account_id}:root"]
    }
  }
}

resource "aws_iam_role" "kb_admin" {
  name               = "delivery-stack-${var.environment}-kb-admin"
  description        = "Role for managing knowledge base content in S3"
  assume_role_policy = data.aws_iam_policy_document.kb_admin_assume_role.json
}

data "aws_iam_policy_document" "kb_admin_s3" {
  statement {
    sid    = "FullS3Access"
    effect = "Allow"
    actions = [
      "s3:GetObject",
      "s3:GetObjectVersion",
      "s3:PutObject",
      "s3:PutObjectAcl",
      "s3:DeleteObject",
      "s3:ListBucket",
      "s3:GetBucketLocation",
    ]
    resources = [
      aws_s3_bucket.knowledge.arn,
      "${aws_s3_bucket.knowledge.arn}/*",
    ]
  }
}

resource "aws_iam_role_policy" "kb_admin_s3" {
  name   = "s3-full-access"
  role   = aws_iam_role.kb_admin.id
  policy = data.aws_iam_policy_document.kb_admin_s3.json
}
