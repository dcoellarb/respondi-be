import * as apigateway from "aws-cdk-lib/aws-apigateway";
import * as lambda from "aws-cdk-lib/aws-lambda";

export interface PaymentRouteFunctions {
  prepare: lambda.IFunction;
  confirm: lambda.IFunction;
  cancel: lambda.IFunction;
}

export interface PayphoneWebhookFunctions {
  receive: lambda.IFunction;
}

/**
 * Authenticated payment routes under /account/payments.
 */
export function addPaymentRoutes(
  apiResource: apigateway.Resource,
  authorizer: apigateway.IAuthorizer,
  functions: PaymentRouteFunctions,
): void {
  const integrate = (fn: lambda.IFunction) => new apigateway.LambdaIntegration(fn);
  const authMethod = {
    authorizer,
    authorizationType: apigateway.AuthorizationType.COGNITO,
    authorizationScopes: ["aws.cognito.signin.user.admin"],
  };

  const account = apiResource.getResource("account") ?? apiResource.addResource("account");
  const payments = account.addResource("payments");
  payments.addResource("prepare").addMethod("POST", integrate(functions.prepare), authMethod);
  payments.addResource("confirm").addMethod("POST", integrate(functions.confirm), authMethod);
  payments.addResource("cancel").addMethod("POST", integrate(functions.cancel), authMethod);
}

/**
 * Public Payphone webhook under /webhooks/payphone.
 */
export function addPayphoneWebhookRoutes(
  apiResource: apigateway.Resource,
  functions: PayphoneWebhookFunctions,
): void {
  const integrate = (fn: lambda.IFunction) => new apigateway.LambdaIntegration(fn);
  const publicMethod = {
    authorizationType: apigateway.AuthorizationType.NONE,
  };

  const webhooks = apiResource.getResource("webhooks") ?? apiResource.addResource("webhooks");
  webhooks.addResource("payphone").addMethod("POST", integrate(functions.receive), publicMethod);
}
