// Entry point on AWS Lambda. Connects the app to S3, API Gateway and itself, for timers.
// The AWS SDK is part of Lambda's Node.js runtime.
import * as gateway from '@aws-sdk/client-apigatewaymanagementapi';
import * as lambda from '@aws-sdk/client-lambda';
import * as s3 from '@aws-sdk/client-s3';
import * as ssm from '@aws-sdk/client-ssm';
import { createAwsApp } from './app.js';
import { S3Blobs } from './blobs.js';

const { env } = process;
// Days, streaks and the daily challenge change at midnight in this time zone.
env.TZ = env.TIME_ZONE;

const s3Client = new s3.S3Client({});
const lambdaClient = new lambda.LambdaClient({});
const gatewayClient = new gateway.ApiGatewayManagementApiClient({ endpoint: env.SOCKET_ENDPOINT });

// Not in the function's settings, because everyone who may look at the settings could read it there.
const { Parameter: clientSecret } = await new ssm.SSMClient({}).send(
  new ssm.GetParameterCommand({ Name: env.GOOGLE_CLIENT_SECRET_PARAMETER, WithDecryption: true }),
);

/** @returns false if the connection no longer exists */
async function toConnection(command) {
  try {
    await gatewayClient.send(command);
    return true;
  } catch (error) {
    if (error.name === 'GoneException') return false;
    throw error;
  }
}

const app = createAwsApp({
  dataBlobs: new S3Blobs(s3, s3Client, env.DATA_BUCKET),
  liveBlobs: new S3Blobs(s3, s3Client, env.LIVE_BUCKET),
  sockets: {
    send: (id, message) => toConnection(new gateway.PostToConnectionCommand({ ConnectionId: id, Data: JSON.stringify(message) })),
    close: (id) => toConnection(new gateway.DeleteConnectionCommand({ ConnectionId: id })),
  },
  startTimer: (timer) =>
    lambdaClient.send(
      new lambda.InvokeCommand({ FunctionName: env.AWS_LAMBDA_FUNCTION_NAME, InvocationType: 'Event', Payload: JSON.stringify({ timer }) }),
    ),
  requestsPerMinute: Number(env.MAX_REQUESTS_PER_MINUTE),
  auth: {
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: clientSecret.Value,
    publicUrl: env.PUBLIC_URL,
    adminEmails: env.ADMIN_EMAILS.split(','),
  },
});

export async function handler(event) {
  if (event.timer) return app.timer(event.timer);
  return event.requestContext.connectionId ? app.socket(event) : app.http(event);
}
