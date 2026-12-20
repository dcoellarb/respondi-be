import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import { Construct } from "constructs";

/**
 * PostHog project settings for server-side analytics in one environment.
 * Secret name: {stackName}-posthog. JSON: { projectKey, host }.
 * Initial JSON uses a REPLACE_ME placeholder; set projectKey in the console.
 * Events are only sent from the production stack (ANALYTICS_ENABLED).
 */
export class PostHogSecret extends Construct {
  public readonly secret: secretsmanager.Secret;

  constructor(scope: Construct, id: string, stackName: string) {
    super(scope, id);

    this.secret = new secretsmanager.Secret(this, "Secret", {
      secretName: `${stackName}-posthog`,
      description:
        "PostHog project key and host for backend analytics. Set projectKey in the console.",
      generateSecretString: {
        secretStringTemplate: JSON.stringify({
          projectKey: "REPLACE_ME",
          host: "https://us.i.posthog.com",
        }),
        generateStringKey: "generatedNonce",
        excludePunctuation: true,
        passwordLength: 32,
      },
    });
  }
}
