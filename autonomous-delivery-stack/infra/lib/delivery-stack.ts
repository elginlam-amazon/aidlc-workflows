import * as cdk from "aws-cdk-lib";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import * as ssm from "aws-cdk-lib/aws-ssm";
import * as sns from "aws-cdk-lib/aws-sns";
import * as snsSubscriptions from "aws-cdk-lib/aws-sns-subscriptions";
import * as events from "aws-cdk-lib/aws-events";
import * as eventsTargets from "aws-cdk-lib/aws-events-targets";
import * as iam from "aws-cdk-lib/aws-iam";
import { Construct } from "constructs";

export interface DeliveryStackInfraProps extends cdk.StackProps {
  /** Environment name: production, staging, development */
  environment: string;
  /** Email for quality gate block notifications */
  notificationEmail: string;
  /** GitLab project path for OIDC trust (e.g., "your-group/your-project") */
  gitlabProjectPath: string;
}

export class DeliveryStackInfra extends cdk.Stack {
  /** S3 bucket for knowledge bases and report artifacts */
  public readonly knowledgeBucket: s3.Bucket;
  /** SNS topic for quality gate alerts */
  public readonly alertsTopic: sns.Topic;
  /** IAM role for GitLab CI runners */
  public readonly ciRunnerRole: iam.Role;
  /** IAM role for knowledge base administrators */
  public readonly kbAdminRole: iam.Role;
  /** EventBridge custom event bus */
  public readonly eventBus: events.EventBus;

  constructor(scope: Construct, id: string, props: DeliveryStackInfraProps) {
    super(scope, id, props);

    const { environment, notificationEmail, gitlabProjectPath } = props;

    // ─── S3: Knowledge Bases & Reports ───────────────────────────

    this.knowledgeBucket = new s3.Bucket(this, "KnowledgeBucket", {
      bucketName: `delivery-stack-knowledge-${cdk.Aws.ACCOUNT_ID}`,
      versioned: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      lifecycleRules: [
        {
          id: "ArchiveOldReports",
          prefix: "reports/",
          transitions: [
            {
              storageClass: s3.StorageClass.GLACIER,
              transitionAfter: cdk.Duration.days(90),
            },
          ],
        },
        {
          id: "CleanupTempArtifacts",
          prefix: "artifacts/",
          expiration: cdk.Duration.days(30),
        },
      ],
    });

    cdk.Tags.of(this.knowledgeBucket).add("Stack", "autonomous-delivery");
    cdk.Tags.of(this.knowledgeBucket).add("Environment", environment);

    // ─── Secrets Manager ─────────────────────────────────────────

    const kiroApiKeySecret = new secretsmanager.Secret(
      this,
      "KiroApiKeySecret",
      {
        secretName: `delivery-stack/${environment}/kiro-api-key`,
        description: "Kiro CLI API key for headless agent execution",
      }
    );

    const gitlabTokenSecret = new secretsmanager.Secret(
      this,
      "GitLabTokenSecret",
      {
        secretName: `delivery-stack/${environment}/gitlab-token`,
        description: "GitLab API token for posting MR comments and status",
      }
    );

    const jiraTokenSecret = new secretsmanager.Secret(
      this,
      "JiraTokenSecret",
      {
        secretName: `delivery-stack/${environment}/jira-token`,
        description: "Jira API token for creating quality gate tickets",
      }
    );

    const gitlabWebhookSecret = new secretsmanager.Secret(
      this,
      "GitLabWebhookSecret",
      {
        secretName: `delivery-stack/${environment}/gitlab-webhook-secret`,
        description: "Secret for validating GitLab webhook payloads",
        generateSecretString: {
          secretStringTemplate: JSON.stringify({}),
          generateStringKey: "webhook_secret",
          excludePunctuation: true,
          passwordLength: 64,
        },
      }
    );

    // ─── SSM Parameter Store (Thresholds & Config) ───────────────

    new ssm.StringParameter(this, "MaxHighFindingsParam", {
      parameterName: `/delivery-stack/${environment}/thresholds/max-high-findings`,
      stringValue: "0",
      description:
        "Maximum allowed high-severity findings before merge is blocked",
    });

    new ssm.StringParameter(this, "MaxMediumFindingsParam", {
      parameterName: `/delivery-stack/${environment}/thresholds/max-medium-findings`,
      stringValue: "10",
      description:
        "Maximum allowed medium-severity findings before warning is issued",
    });

    new ssm.StringParameter(this, "AgentConfigParam", {
      parameterName: `/delivery-stack/${environment}/agent-config`,
      stringValue: JSON.stringify({
        agents: ["coding", "testing", "security", "documentation"],
        timeout_seconds: 900,
        kiro_cli_flags: "--no-interactive --trust-tools=read,grep,glob,code",
        model: "auto",
      }),
      description: "Agent execution configuration",
    });

    // ─── SNS: Notifications ──────────────────────────────────────

    this.alertsTopic = new sns.Topic(this, "QualityGateAlertsTopic", {
      topicName: `delivery-stack-${environment}-alerts`,
      displayName: "AI Quality Gate Alerts",
    });

    this.alertsTopic.addSubscription(
      new snsSubscriptions.EmailSubscription(notificationEmail)
    );

    cdk.Tags.of(this.alertsTopic).add("Stack", "autonomous-delivery");

    // ─── EventBridge: Custom Event Bus ───────────────────────────

    this.eventBus = new events.EventBus(this, "DeliveryStackEventBus", {
      eventBusName: `delivery-stack-${environment}`,
    });

    // Rule: match GitLab MR events and notify via SNS
    new events.Rule(this, "MergeRequestEventRule", {
      ruleName: `delivery-stack-${environment}-mr-events`,
      description:
        "Triggers on GitLab MR events (when using AWS-native webhook receiver)",
      eventBus: this.eventBus,
      eventPattern: {
        source: ["custom.gitlab"],
        detailType: ["merge_request"],
        detail: {
          object_attributes: {
            action: ["open", "update", "reopen"],
          },
        },
      },
      targets: [new eventsTargets.SnsTopic(this.alertsTopic)],
    });

    // ─── IAM: CI Runner Role ─────────────────────────────────────

    // GitLab OIDC provider (create if not exists in your account)
    const gitlabOidcProvider = new iam.OpenIdConnectProvider(
      this,
      "GitLabOidcProvider",
      {
        url: "https://gitlab.com",
        clientIds: ["https://gitlab.com"],
        thumbprints: ["b3dd7606d2b5a8b4a13771dbecc9ee1cecafa38a"],
      }
    );

    this.ciRunnerRole = new iam.Role(this, "CIRunnerRole", {
      roleName: `delivery-stack-${environment}-ci-runner`,
      description: "Role assumed by GitLab CI runners for agent execution",
      assumedBy: new iam.FederatedPrincipal(
        gitlabOidcProvider.openIdConnectProviderArn,
        {
          StringLike: {
            "gitlab.com:sub": `project_path:${gitlabProjectPath}:*`,
          },
        },
        "sts:AssumeRoleWithWebIdentity"
      ),
    });

    // S3: read knowledge bases, write reports/artifacts
    this.knowledgeBucket.grantRead(this.ciRunnerRole, "shared/*");
    this.knowledgeBucket.grantRead(this.ciRunnerRole, "coding/*");
    this.knowledgeBucket.grantRead(this.ciRunnerRole, "testing/*");
    this.knowledgeBucket.grantRead(this.ciRunnerRole, "security/*");
    this.knowledgeBucket.grantRead(this.ciRunnerRole, "documentation/*");
    this.knowledgeBucket.grantRead(this.ciRunnerRole, "manifest.json");
    this.knowledgeBucket.grantWrite(this.ciRunnerRole, "reports/*");
    this.knowledgeBucket.grantWrite(this.ciRunnerRole, "artifacts/*");

    // Secrets Manager: read secrets needed by agents
    kiroApiKeySecret.grantRead(this.ciRunnerRole);
    gitlabTokenSecret.grantRead(this.ciRunnerRole);
    jiraTokenSecret.grantRead(this.ciRunnerRole);

    // SSM: read parameters
    this.ciRunnerRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ["ssm:GetParameter", "ssm:GetParameters"],
        resources: [
          `arn:aws:ssm:${cdk.Aws.REGION}:${cdk.Aws.ACCOUNT_ID}:parameter/delivery-stack/${environment}/*`,
        ],
      })
    );

    // SNS: publish alerts
    this.alertsTopic.grantPublish(this.ciRunnerRole);

    cdk.Tags.of(this.ciRunnerRole).add("Stack", "autonomous-delivery");

    // ─── IAM: Knowledge Base Admin Role ──────────────────────────

    this.kbAdminRole = new iam.Role(this, "KnowledgeBaseAdminRole", {
      roleName: `delivery-stack-${environment}-kb-admin`,
      description: "Role for managing knowledge base content in S3",
      assumedBy: new iam.AccountRootPrincipal(),
    });

    this.knowledgeBucket.grantReadWrite(this.kbAdminRole);

    cdk.Tags.of(this.kbAdminRole).add("Stack", "autonomous-delivery");

    // ─── Outputs ─────────────────────────────────────────────────

    new cdk.CfnOutput(this, "KnowledgeBucketName", {
      value: this.knowledgeBucket.bucketName,
      description: "S3 bucket for knowledge bases and artifacts",
      exportName: `${this.stackName}-KnowledgeBucket`,
    });

    new cdk.CfnOutput(this, "KnowledgeBucketArn", {
      value: this.knowledgeBucket.bucketArn,
      description: "ARN of the knowledge base bucket",
    });

    new cdk.CfnOutput(this, "CIRunnerRoleArn", {
      value: this.ciRunnerRole.roleArn,
      description: "IAM role ARN for GitLab CI runners (use in CI OIDC config)",
    });

    new cdk.CfnOutput(this, "KBAdminRoleArn", {
      value: this.kbAdminRole.roleArn,
      description: "IAM role ARN for knowledge base administrators",
    });

    new cdk.CfnOutput(this, "AlertsTopicArn", {
      value: this.alertsTopic.topicArn,
      description: "SNS topic ARN for quality gate alerts",
    });

    new cdk.CfnOutput(this, "EventBusName", {
      value: this.eventBus.eventBusName,
      description: "EventBridge event bus name",
    });

    new cdk.CfnOutput(this, "EventBusArn", {
      value: this.eventBus.eventBusArn,
      description: "EventBridge event bus ARN",
    });
  }
}
