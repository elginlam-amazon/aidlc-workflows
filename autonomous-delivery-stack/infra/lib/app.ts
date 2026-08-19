#!/usr/bin/env node
import * as cdk from "aws-cdk-lib";
import { DeliveryStackInfra } from "./delivery-stack";

const app = new cdk.App();

const environment = app.node.tryGetContext("environment") || "production";
const notificationEmail =
  app.node.tryGetContext("notificationEmail") || "security-team@company.com";
const gitlabProjectPath =
  app.node.tryGetContext("gitlabProjectPath") || "your-group/your-project";

new DeliveryStackInfra(app, `DeliveryStack-${environment}`, {
  environment,
  notificationEmail,
  gitlabProjectPath,
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION,
  },
  description:
    "Autonomous Delivery Stack — S3 knowledge bases, Secrets Manager, SNS, EventBridge, IAM for multi-agent quality gates",
});

app.synth();
