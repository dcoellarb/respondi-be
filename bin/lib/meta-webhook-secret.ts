import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import { Construct } from "constructs";

/**
 * Meta webhook credentials (WhatsApp + Messenger) for one environment.
 * Name follows stack resources: RespondiBeStack-{env}-whatsapp-webhook.
 * NOTE: The actual Secrets Manager secret name is kept as `{stackName}-whatsapp-webhook`
 * to avoid a CloudFormation replacement and secret recreation.
 * Initial JSON uses REPLACE_ME placeholders; update values in the AWS console.
 */
export class MetaWebhookSecret extends Construct {
  public readonly secret: secretsmanager.Secret;

  constructor(scope: Construct, id: string, stackName: string) {
    super(scope, id);

    this.secret = new secretsmanager.Secret(this, "Secret", {
      secretName: `${stackName}-whatsapp-webhook`,
      description:
        "Meta webhook (WhatsApp + Messenger). Set verifyToken, appSecret, appId (Embedded Signup), and optional env accessToken in the console.",
      generateSecretString: {
        secretStringTemplate: JSON.stringify({
          verifyToken: "REPLACE_ME",
          appSecret: "REPLACE_ME",
          appId: "REPLACE_ME",
          accessToken: "REPLACE_ME",
        }),
        generateStringKey: "generatedNonce",
        excludePunctuation: true,
        passwordLength: 32,
      },
    });
  }
}
