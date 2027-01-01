import * as cdk from "aws-cdk-lib";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import { Construct } from "constructs";
import { AccountTable } from "./account-table";
import { addAccountRoutes } from "./account-routes";
import { addAuthRoutes } from "./auth-routes";
import { ApiGateway } from "./api-gateway";
import { ApiWaf } from "./api-waf";
import { CognitoUserPool } from "./cognito-user-pool";
import {
  createAccountLambdaProps,
  createAuthLambdaProps,
  createFn,
  createStreamSummaryFunction,
  createWebhookLambdaProps,
  createWebhookReceiveFunction,
} from "./lambda-props";
import { LambdaExecutionRoles } from "./lambda-roles";
import { NodeModulesLayer } from "./node-modules-layer";
import { addPlansRoutes } from "./plans-routes";
import { addSwaggerRoutes } from "./swagger-routes";
import { MetaWebhookSecret } from "./meta-webhook-secret";
import { addMetaWebhookRoutes } from "./meta-webhook-routes";
import { PayphoneSecret } from "./payphone-secret";
import { addPaymentRoutes, addPayphoneWebhookRoutes } from "./payment-routes";
import { Invoicing } from "./invoicing";
import { PostHogSecret } from "./posthog-secret";

interface RespondiBeStackProps extends cdk.StackProps {
  envName: string;
  stackName: string;
}

export class RespondiBeStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: RespondiBeStackProps) {
    super(scope, id, props);

    const userPool = new CognitoUserPool(this, "CognitoUserPool", {
      stackName: props.stackName,
    });

    const socialAuthSecret = new secretsmanager.Secret(this, "SocialAuthHmacSecret", {
      description: "HMAC key for Google custom auth",
      generateSecretString: {
        excludePunctuation: true,
        passwordLength: 48,
      },
    });

    const nodeModulesLayer = new NodeModulesLayer(this, "NodeModulesLayer", {
      envName: props.envName,
    });

    const accountTable = new AccountTable(this, "AccountTable", props.envName);

    const roles = new LambdaExecutionRoles(this, "LambdaExecutionRoles", {
      userPoolId: userPool.userPool.userPoolId,
    });
    accountTable.table.grantReadWriteData(roles.accountData);
    // Meta webhook reads account data and read/writes short-lived conversations.
    accountTable.table.grantReadWriteData(roles.webhook);

    // ── Backend analytics (PostHog) ────────────────────────────────────
    // Sent from the stream Lambda (state changes) and the Meta webhook
    // (message outcomes). Production only, like the frontend.
    const postHogSecret = new PostHogSecret(this, "PostHogSecret", props.stackName);
    postHogSecret.secret.grantRead(roles.streamSummary);
    postHogSecret.secret.grantRead(roles.webhook);
    const analyticsEnv = {
      secretName: postHogSecret.secret.secretName,
      enabled: props.envName === "production",
    };

    // ── AI Business Summary + analytics (DynamoDB Stream → Lambda) ────
    accountTable.table.grantReadWriteData(roles.streamSummary);
    const summaryFn = createStreamSummaryFunction(this, "AccountSummaryFunction", {
      role: roles.streamSummary,
      tableName: accountTable.table.tableName,
      analytics: analyticsEnv,
    });
    summaryFn.addEventSource(
      new cdk.aws_lambda_event_sources.DynamoEventSource(accountTable.table, {
        startingPosition: lambda.StartingPosition.TRIM_HORIZON,
        batchSize: 10,
        maxBatchingWindow: cdk.Duration.seconds(30),
        retryAttempts: 2,
        bisectBatchOnError: true,
      }),
    );

    userPool.attachPreSignUpLambda(roles.minimal, props.stackName);
    userPool.attachCustomAuthLambdas(
      roles.minimal,
      props.stackName,
      socialAuthSecret.secretValue.unsafeUnwrap(),
    );

    const authLambdaProps = createAuthLambdaProps({
      nodeModulesLayer: nodeModulesLayer.layer,
      userPoolId: userPool.userPool.userPoolId,
      clientId: userPool.userPoolClient.userPoolClientId,
      roles: {
        authCognito: roles.authCognito,
        minimal: roles.minimal,
      },
    });

    const signup = createFn(this, "SignupFunction", authLambdaProps, "auth/signup/post", {
      environment: { TABLE_NAME: accountTable.table.tableName },
    });
    accountTable.table.grantWriteData(signup);
    const signin = createFn(this, "SigninFunction", authLambdaProps, "auth/signin/post");
    const signout = createFn(this, "SignoutFunction", authLambdaProps, "auth/signout/post");
    const refresh = createFn(
      this,
      "RefreshTokenFunction",
      authLambdaProps,
      "auth/refreshToken/post",
    );
    const forgotPassword = createFn(
      this,
      "ForgotPasswordFunction",
      authLambdaProps,
      "auth/forgotPassword/post",
    );
    const confirmForgotPassword = createFn(
      this,
      "ConfirmForgotPasswordFunction",
      authLambdaProps,
      "auth/confirmForgotPassword/post",
    );
    const social = createFn(this, "SocialSignInFunction", authLambdaProps, "auth/social/post", {
      layers: [nodeModulesLayer.layer],
      environment: {
        ...authLambdaProps.environment,
        SOCIAL_AUTH_SECRET: socialAuthSecret.secretValue.unsafeUnwrap(),
        GOOGLE_CLIENT_IDS: process.env.GOOGLE_CLIENT_IDS || "",
      },
    });

    const api = new ApiGateway(this, "ApiGateway", {
      stackName: props.stackName,
      userPoolId: userPool.userPool.userPoolId,
    });

    addAuthRoutes(api.apiResource, api.authorizer, {
      signup,
      signin,
      social,
      signout,
      refresh,
      forgotPassword,
      confirmForgotPassword,
    });

    const accountLambdaProps = createAccountLambdaProps({
      role: roles.accountData,
      tableName: accountTable.table.tableName,
      userPoolId: userPool.userPool.userPoolId,
    });
    const accountFn = (id: string, codePath: string) =>
      createFn(this, id, accountLambdaProps, codePath);

    const metaWebhookSecret = new MetaWebhookSecret(
      this,
      "WhatsAppWebhookSecret", // Keep original construct id to avoid CloudFormation replacement
      props.stackName,
    );
    metaWebhookSecret.secret.grantRead(roles.webhook);

    const connectWhatsApp = createFn(
      this,
      "WhatsAppConnectFunction",
      {
        ...accountLambdaProps,
        timeout: cdk.Duration.seconds(30),
        environment: {
          ...accountLambdaProps.environment,
          WHATSAPP_WEBHOOK_SECRET_NAME: metaWebhookSecret.secret.secretName,
        },
      },
      "account/whatsapp/post",
    );
    metaWebhookSecret.secret.grantRead(connectWhatsApp);

    const connectMessenger = createFn(
      this,
      "MessengerConnectFunction",
      {
        ...accountLambdaProps,
        timeout: cdk.Duration.seconds(30),
      },
      "account/messenger/post",
    );

    const connectInstagram = createFn(
      this,
      "InstagramConnectFunction",
      {
        ...accountLambdaProps,
        timeout: cdk.Duration.seconds(30),
      },
      "account/instagram/post",
    );

    addAccountRoutes(api.apiResource, api.authorizer, {
      getAccount: accountFn("AccountGetFunction", "account/get"),
      putAccount: accountFn("AccountPutFunction", "account/put"),
      patchAccount: accountFn("AccountPatchFunction", "account/patch"),
      listAddresses: accountFn("AddressListFunction", "account/addresses/get"),
      createAddress: accountFn("AddressCreateFunction", "account/addresses/post"),
      getAddress: accountFn("AddressGetFunction", "account/addresses/addressId/get"),
      putAddress: accountFn("AddressPutFunction", "account/addresses/addressId/put"),
      patchAddress: accountFn("AddressPatchFunction", "account/addresses/addressId/patch"),
      deleteAddress: accountFn("AddressDeleteFunction", "account/addresses/addressId/delete"),
      listProducts: accountFn("ProductListFunction", "account/products/get"),
      createProduct: accountFn("ProductCreateFunction", "account/products/post"),
      getProduct: accountFn("ProductGetFunction", "account/products/productId/get"),
      putProduct: accountFn("ProductPutFunction", "account/products/productId/put"),
      patchProduct: accountFn("ProductPatchFunction", "account/products/productId/patch"),
      deleteProduct: accountFn("ProductDeleteFunction", "account/products/productId/delete"),
      listFaqs: accountFn("FaqListFunction", "account/faqs/get"),
      createFaq: accountFn("FaqCreateFunction", "account/faqs/post"),
      getFaq: accountFn("FaqGetFunction", "account/faqs/faqId/get"),
      putFaq: accountFn("FaqPutFunction", "account/faqs/faqId/put"),
      patchFaq: accountFn("FaqPatchFunction", "account/faqs/faqId/patch"),
      deleteFaq: accountFn("FaqDeleteFunction", "account/faqs/faqId/delete"),
      listAlerts: accountFn("AlertListFunction", "account/alerts/get"),
      resolveAlert: accountFn("AlertResolveFunction", "account/alerts/alertId/resolve/post"),
      getAlertConversation: accountFn(
        "AlertConversationFunction",
        "account/alerts/alertId/conversation/get",
      ),
      listPages: createFn(
        this,
        "ListPagesFunction",
        {
          ...accountLambdaProps,
          timeout: cdk.Duration.seconds(30),
        },
        "account/pages/post",
      ),
      getWhatsApp: accountFn("WhatsAppGetFunction", "account/whatsapp/get"),
      connectWhatsApp,
      disconnectWhatsApp: accountFn(
        "WhatsAppDisconnectFunction",
        "account/whatsapp/delete",
      ),
      getMessenger: accountFn("MessengerGetFunction", "account/messenger/get"),
      connectMessenger,
      disconnectMessenger: accountFn(
        "MessengerDisconnectFunction",
        "account/messenger/delete",
      ),
      getInstagram: accountFn("InstagramGetFunction", "account/instagram/get"),
      connectInstagram,
      disconnectInstagram: accountFn(
        "InstagramDisconnectFunction",
        "account/instagram/delete",
      ),
    });

    const webhookLambdaProps = createWebhookLambdaProps({
      role: roles.webhook,
      secretName: metaWebhookSecret.secret.secretName,
      tableName: accountTable.table.tableName,
    });
    addMetaWebhookRoutes(api.apiResource, {
      verify: createFn(
        this,
        "MetaWebhookVerifyFunction",
        webhookLambdaProps,
        "webhooks/meta/get",
      ),
      // POST Lambda bundled with esbuild (NodejsFunction) so LangChain is tree-shaken in.
      receive: createWebhookReceiveFunction(this, "MetaWebhookReceiveFunction", {
        role: roles.webhook,
        secretName: metaWebhookSecret.secret.secretName,
        tableName: accountTable.table.tableName,
        analytics: analyticsEnv,
      }),
    });

    // ── Payphone Payments ──────────────────────────────────────────────
    const payphoneSecret = new PayphoneSecret(this, "PayphoneSecret", props.stackName);

    const paymentLambdaProps = {
      ...accountLambdaProps,
      timeout: cdk.Duration.seconds(30),
      environment: {
        ...accountLambdaProps.environment,
        PAYPHONE_SECRET_NAME: payphoneSecret.secret.secretName,
        PAYPHONE_CONFIRM_URL:
          "https://pay.payphonetodoesposible.com/api/button/V2/Confirm",
      },
    };

    const preparePayment = createFn(
      this, "PaymentPrepareFunction", paymentLambdaProps, "account/payments/prepare/post",
    );
    payphoneSecret.secret.grantRead(preparePayment);

    const confirmPayment = createFn(
      this, "PaymentConfirmFunction", paymentLambdaProps, "account/payments/confirm/post",
    );
    payphoneSecret.secret.grantRead(confirmPayment);

    const cancelPayment = createFn(
      this, "PaymentCancelFunction", paymentLambdaProps, "account/payments/cancel/post",
    );

    addPaymentRoutes(api.apiResource, api.authorizer, {
      prepare: preparePayment,
      confirm: confirmPayment,
      cancel: cancelPayment,
    });

    const payphoneWebhookFn = createFn(
      this,
      "PayphoneWebhookFunction",
      {
        runtime: lambda.Runtime.NODEJS_22_X,
        handler: "index.handler",
        timeout: cdk.Duration.seconds(10),
        role: roles.minimal,
        environment: { TABLE_NAME: accountTable.table.tableName },
      },
      "webhooks/payphone/post",
    );
    accountTable.table.grantReadWriteData(payphoneWebhookFn);
    addPayphoneWebhookRoutes(api.apiResource, { receive: payphoneWebhookFn });

    // ── Electronic invoicing (Asapp / SRI) ─────────────────────────────
    const invoicing = new Invoicing(this, "Invoicing", {
      stackName: props.stackName,
      envName: props.envName,
      table: accountTable.table,
    });

    addSwaggerRoutes(
      api.apiResource,
      createFn(
        this,
        "SwaggerFunction",
        {
          runtime: lambda.Runtime.NODEJS_22_X,
          handler: "index.handler",
          timeout: cdk.Duration.seconds(10),
          role: roles.minimal,
        },
        "ops/swagger/get",
      ),
    );

    const plansFn = createFn(
      this,
      "PlansFunction",
      {
        runtime: lambda.Runtime.NODEJS_22_X,
        handler: "index.handler",
        timeout: cdk.Duration.seconds(10),
        role: roles.minimal,
        environment: { TABLE_NAME: accountTable.table.tableName },
      },
      "plans/get",
    );
    accountTable.table.grantReadData(plansFn);
    addPlansRoutes(api.apiResource, plansFn);

    // Production only: each web ACL has a fixed monthly cost.
    if (props.envName === "production") {
      new ApiWaf(this, "ApiWaf", {
        envName: props.envName,
        restApi: api.restApi,
      });
    }

    new cdk.CfnOutput(this, "ApiUrl", {
      value: api.restApi.url,
      description: "API Gateway base URL",
    });
    new cdk.CfnOutput(this, "SwaggerUrl", {
      value: `${api.restApi.url}api/swagger`,
      description: "Swagger UI",
    });
    new cdk.CfnOutput(this, "UserPoolId", {
      value: userPool.userPool.userPoolId,
    });
    new cdk.CfnOutput(this, "UserPoolClientId", {
      value: userPool.userPoolClient.userPoolClientId,
    });
    new cdk.CfnOutput(this, "AccountTableName", {
      value: accountTable.table.tableName,
      description: "DynamoDB single table for account data",
    });
    new cdk.CfnOutput(this, "MetaWebhookUrl", {
      value: `${api.restApi.url}api/webhooks/meta`,
      description: "Meta webhook callback URL (WhatsApp + Messenger)",
    });
    new cdk.CfnOutput(this, "MetaWebhookSecretName", {
      value: metaWebhookSecret.secret.secretName,
      description:
        "Secrets Manager name for Meta verifyToken and appSecret. Update those keys in the console.",
    });
    new cdk.CfnOutput(this, "PayphoneSecretName", {
      value: payphoneSecret.secret.secretName,
      description: "Secrets Manager name for Payphone token and storeId.",
    });
    new cdk.CfnOutput(this, "AsappSecretName", {
      value: invoicing.secret.secretName,
      description: "Secrets Manager name for the Asapp invoicing apiKey.",
    });
    new cdk.CfnOutput(this, "InvoiceStreamDlqUrl", {
      value: invoicing.deadLetterQueue.queueUrl,
      description: "Approved payments whose invoice could not be created after retries.",
    });
    new cdk.CfnOutput(this, "PayphoneWebhookUrl", {
      value: `${api.restApi.url}api/webhooks/payphone`,
      description: "Payphone external notification webhook URL",
    });
  }
}
