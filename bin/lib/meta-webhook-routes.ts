import * as apigateway from "aws-cdk-lib/aws-apigateway";
import * as lambda from "aws-cdk-lib/aws-lambda";

export interface MetaWebhookFunctions {
  verify: lambda.IFunction;
  receive: lambda.IFunction;
}

/**
 * Public Meta webhook (WhatsApp + Messenger). Auth is the verify token (GET)
 * and X-Hub-Signature-256 (POST), not Cognito.
 */
export function addMetaWebhookRoutes(
  apiResource: apigateway.Resource,
  functions: MetaWebhookFunctions,
): apigateway.Resource {
  const integrate = (fn: lambda.IFunction) => new apigateway.LambdaIntegration(fn);
  const publicMethod = {
    authorizationType: apigateway.AuthorizationType.NONE,
  };

  const webhooks = apiResource.addResource("webhooks");
  const meta = webhooks.addResource("meta");
  meta.addMethod("GET", integrate(functions.verify), publicMethod);
  meta.addMethod("POST", integrate(functions.receive), publicMethod);
  return meta;
}
