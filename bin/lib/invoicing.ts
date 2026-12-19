import * as cdk from "aws-cdk-lib";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as events from "aws-cdk-lib/aws-events";
import * as targets from "aws-cdk-lib/aws-events-targets";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as lambdaEventSources from "aws-cdk-lib/aws-lambda-event-sources";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import * as sqs from "aws-cdk-lib/aws-sqs";
import { Construct } from "constructs";
import { createFn } from "./lambda-props";

export interface InvoicingProps {
  stackName: string;
  envName: string;
  table: dynamodb.ITable;
}

// Asapp emission point per environment. Production was assigned 001-010 by Asapp
// (numbering starts at 1, Asapp assigns the secuencial); test hosts use 001-001.
const ASAPP_ESTABLECIMIENTO = "001";
const asappPuntoEmision = (envName: string): string =>
  envName === "production" ? "010" : "001";

/**
 * Electronic invoicing: every approved PAYMENT gets an SRI invoice through Asapp.
 *
 * - Stream Lambda (filtered to PAYMENT → approved) creates INV# and sends it.
 * - Poller Lambda (every 5 min) sends queued invoices and tracks SRI authorization.
 * - Records that still fail after retries land in a DLQ instead of being dropped.
 */
export class Invoicing extends Construct {
  public readonly secret: secretsmanager.Secret;
  public readonly deadLetterQueue: sqs.Queue;

  constructor(scope: Construct, id: string, props: InvoicingProps) {
    super(scope, id);

    // WARNING: do not change generateSecretString below. Any change to it makes
    // CloudFormation regenerate the secret, wiping the apiKey set in the console.
    this.secret = new secretsmanager.Secret(this, "AsappSecret", {
      secretName: `${props.stackName}-asapp`,
      // Test vs. production mode lives here, not in code: baseUrl + ambiente.
      description:
        "Asapp invoicing: apiKey, baseUrl and ambiente (pruebas | produccion). Edit in the console.",
      generateSecretString: {
        secretStringTemplate: JSON.stringify({
          apiKey: "REPLACE_ME",
          // Initial value only. Production's secret is edited in the console to the
          // production host, apiKey and ambiente "produccion".
          baseUrl: "https://electronic-api-dev.asapp.com.ec",
          ambiente: "pruebas",
        }),
        generateStringKey: "generatedNonce",
        excludePunctuation: true,
        passwordLength: 32,
      },
    });

    const baseProps = {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "index.handler",
      timeout: cdk.Duration.seconds(60),
      memorySize: 256,
      environment: {
        TABLE_NAME: props.table.tableName,
        ASAPP_SECRET_NAME: this.secret.secretName,
        ASAPP_ESTABLECIMIENTO,
        ASAPP_PUNTO_EMISION: asappPuntoEmision(props.envName),
      },
    };

    // ── Stream: approved payment → invoice ────────────────────────────
    const streamFn = createFn(this, "InvoiceStreamFunction", baseProps, "invoices/stream");
    props.table.grantReadWriteData(streamFn);
    this.secret.grantRead(streamFn);

    this.deadLetterQueue = new sqs.Queue(this, "InvoiceStreamDlq", {
      retentionPeriod: cdk.Duration.days(14),
    });

    const approvedPayment = {
      entityType: { S: lambda.FilterRule.isEqual("PAYMENT") },
      status: { S: lambda.FilterRule.isEqual("approved") },
    };
    streamFn.addEventSource(
      new lambdaEventSources.DynamoEventSource(props.table, {
        startingPosition: lambda.StartingPosition.LATEST,
        batchSize: 5,
        retryAttempts: 5,
        bisectBatchOnError: true,
        reportBatchItemFailures: true,
        onFailure: new lambdaEventSources.SqsDlq(this.deadLetterQueue),
        filters: [
          // pending → approved (confirm endpoint)
          lambda.FilterCriteria.filter({
            eventName: lambda.FilterRule.isEqual("MODIFY"),
            dynamodb: {
              NewImage: approvedPayment,
              OldImage: { status: { S: lambda.FilterRule.notEquals("approved") } },
            },
          }),
          // inserted already approved (e.g. future recurring-payment webhook)
          lambda.FilterCriteria.filter({
            eventName: lambda.FilterRule.isEqual("INSERT"),
            dynamodb: { NewImage: approvedPayment },
          }),
        ],
      }),
    );

    // ── Poller: send queued, track submitted ──────────────────────────
    const pollFn = createFn(this, "InvoicePollFunction", baseProps, "invoices/poll", {
      timeout: cdk.Duration.minutes(4),
    });
    props.table.grantReadWriteData(pollFn);
    this.secret.grantRead(pollFn);

    new events.Rule(this, "InvoicePollSchedule", {
      description: "Advance pending electronic invoices with Asapp",
      schedule: events.Schedule.rate(cdk.Duration.minutes(5)),
      targets: [new targets.LambdaFunction(pollFn, { retryAttempts: 0 })],
    });
  }
}
