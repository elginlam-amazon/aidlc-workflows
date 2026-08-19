output "knowledge_bucket_name" {
  description = "S3 bucket for knowledge bases and artifacts"
  value       = aws_s3_bucket.knowledge.id
}

output "knowledge_bucket_arn" {
  description = "ARN of the knowledge base bucket"
  value       = aws_s3_bucket.knowledge.arn
}

output "ci_runner_role_arn" {
  description = "IAM role ARN for GitLab CI runners (use in CI OIDC config)"
  value       = aws_iam_role.ci_runner.arn
}

output "kb_admin_role_arn" {
  description = "IAM role ARN for knowledge base administrators"
  value       = aws_iam_role.kb_admin.arn
}

output "alerts_topic_arn" {
  description = "SNS topic ARN for quality gate alerts"
  value       = aws_sns_topic.alerts.arn
}

output "event_bus_name" {
  description = "EventBridge event bus name"
  value       = aws_cloudwatch_event_bus.delivery.name
}

output "event_bus_arn" {
  description = "EventBridge event bus ARN"
  value       = aws_cloudwatch_event_bus.delivery.arn
}
