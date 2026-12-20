import * as cdk from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as lambdaNodejs from "aws-cdk-lib/aws-lambda-nodejs";
import * as path from "path";
import { Construct } from "constructs";

export type LambdaBaseProps = Omit<lambda.FunctionProps, "code" | "functionName">;

export interface LambdaPropsContext {
  nodeModulesLayer: lambda.ILayerVersion;
  userPoolId: string;
  clientId: string;
  roles: {
    authCognito: iam.IRole;
    minimal: iam.IRole;
  };
}

export function lambdaCode(relativePath: string): lambda.Code {
  return lambda.Code.fromAsset(
    path.join(__dirname, "../../dist/lambdas", relativePath),
  );
}

export function createFn(
  scope: Construct,
  id: string,
  base: LambdaBaseProps,
  codePath: string,
  extra?: Partial<lambda.FunctionProps>,
): lambda.Function {
  const { environment: extraEnv, ...restExtra } = extra ?? {};
  return new lambda.Function(scope, id, {
    ...base,
    ...restExtra,
    code: lambdaCode(codePath),
    environment: {
      ...base.environment,
      ...extraEnv,
    },
  });
}

/** Amazon Nova Micro US cross-region profile — fast/cheap binary classification. */
export const BUSINESS_INTENT_MODEL_ID = "us.amazon.nova-micro-v1:0";

/** Amazon Nova Pro US cross-region profile — reply generation. */
export const ANSWER_MODEL_ID = "us.amazon.nova-pro-v1:0";

export function createWebhookLambdaProps(input: {
  role: iam.IRole;
  secretName: string;
  tableName: string;
}): LambdaBaseProps {
  return {
    runtime: lambda.Runtime.NODEJS_22_X,
    handler: "index.handler",
    timeout: cdk.Duration.seconds(5),
    memorySize: 256,
    role: input.role,
    environment: {
      META_WEBHOOK_SECRET_NAME: input.secretName,
      TABLE_NAME: input.tableName,
      BEDROCK_MODEL_ID: BUSINESS_INTENT_MODEL_ID,
      BEDROCK_ANSWER_MODEL_ID: ANSWER_MODEL_ID,
    },
  };
}

/**
 * Webhook POST Lambda bundled with esbuild (NodejsFunction) so LangChain
 * packages are tree-shaken into the bundle. `@aws-sdk/*` stays external
 * (provided by the Node.js 22 runtime).
 */
/** Backend analytics wiring: PostHog secret name and whether sending is on. */
export interface AnalyticsLambdaEnv {
  secretName: string;
  /** True only for the production stack. */
  enabled: boolean;
}

function analyticsEnvironment(analytics?: AnalyticsLambdaEnv): Record<string, string> {
  if (!analytics) return {};
  return {
    POSTHOG_SECRET_NAME: analytics.secretName,
    ANALYTICS_ENABLED: analytics.enabled ? "true" : "false",
  };
}

export function createWebhookReceiveFunction(
  scope: Construct,
  id: string,
  props: {
    role: iam.IRole;
    secretName: string;
    tableName: string;
    analytics?: AnalyticsLambdaEnv;
  },
): lambdaNodejs.NodejsFunction {
  return new lambdaNodejs.NodejsFunction(scope, id, {
    entry: path.join(__dirname, "../../src/lambdas/webhooks/meta/post/index.ts"),
    handler: "handler",
    runtime: lambda.Runtime.NODEJS_22_X,
    timeout: cdk.Duration.seconds(45),
    memorySize: 512,
    role: props.role,
    environment: {
      META_WEBHOOK_SECRET_NAME: props.secretName,
      TABLE_NAME: props.tableName,
      BEDROCK_MODEL_ID: BUSINESS_INTENT_MODEL_ID,
      BEDROCK_ANSWER_MODEL_ID: ANSWER_MODEL_ID,
      ...analyticsEnvironment(props.analytics),
    },
    bundling: {
      externalModules: ["@aws-sdk/*"],
      format: lambdaNodejs.OutputFormat.CJS,
      minify: false,
      sourceMap: true,
    },
  });
}

/**
 * DynamoDB stream Lambda bundled with esbuild (NodejsFunction) so LangChain
 * packages are tree-shaken into the bundle. Generates AI business profile summaries.
 */
export function createStreamSummaryFunction(
  scope: Construct,
  id: string,
  props: { role: iam.IRole; tableName: string; analytics?: AnalyticsLambdaEnv },
): lambdaNodejs.NodejsFunction {
  return new lambdaNodejs.NodejsFunction(scope, id, {
    entry: path.join(__dirname, "../../src/lambdas/streams/account-summary/index.ts"),
    handler: "handler",
    runtime: lambda.Runtime.NODEJS_22_X,
    timeout: cdk.Duration.seconds(60),
    memorySize: 256,
    role: props.role,
    environment: {
      TABLE_NAME: props.tableName,
      BEDROCK_MODEL_ID: BUSINESS_INTENT_MODEL_ID,
      ...analyticsEnvironment(props.analytics),
    },
    bundling: {
      externalModules: ["@aws-sdk/*"],
      format: lambdaNodejs.OutputFormat.CJS,
      minify: false,
      sourceMap: true,
    },
  });
}

export function createAccountLambdaProps(input: {
  role: iam.IRole;
  tableName: string;
  userPoolId: string;
}): LambdaBaseProps {
  return {
    runtime: lambda.Runtime.NODEJS_22_X,
    handler: "index.handler",
    timeout: cdk.Duration.seconds(10),
    role: input.role,
    environment: {
      TABLE_NAME: input.tableName,
      USER_POOL_ID: input.userPoolId,
    },
  };
}

export function createAuthLambdaProps(ctx: LambdaPropsContext): LambdaBaseProps {
  return {
    runtime: lambda.Runtime.NODEJS_22_X,
    handler: "index.handler",
    timeout: cdk.Duration.seconds(30),
    role: ctx.roles.authCognito,
    environment: {
      USER_POOL_ID: ctx.userPoolId,
      CLIENT_ID: ctx.clientId,
    },
  };
}
