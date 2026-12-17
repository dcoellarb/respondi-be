import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import { Construct } from "constructs";

/**
 * Payphone API credentials for one environment.
 * Secret name: {stackName}-payphone.
 * Initial JSON uses REPLACE_ME placeholders; update values in the AWS console.
 */
export class PayphoneSecret extends Construct {
  public readonly secret: secretsmanager.Secret;

  constructor(scope: Construct, id: string, stackName: string) {
    super(scope, id);

    this.secret = new secretsmanager.Secret(this, "Secret", {
      secretName: `${stackName}-payphone`,
      description:
        "Payphone API credentials. Set token and storeId in the console.",
      generateSecretString: {
        secretStringTemplate: JSON.stringify({
          token: "REPLACE_ME",
          storeId: "REPLACE_ME",
        }),
        generateStringKey: "generatedNonce",
        excludePunctuation: true,
        passwordLength: 32,
      },
    });
  }
}
