// Switches the app off when it gets too expensive or has a critical security problem. AWS starts
// this through a message from the budget or from an alarm about unusual traffic, see
// terraform/stop.tf. For security problems, .github/workflows/stop.yml starts it with a reason.
// "terraform apply" switches the app on again.
import * as gateway from '@aws-sdk/client-apigatewayv2';
import * as cloudfront from '@aws-sdk/client-cloudfront';
import * as lambda from '@aws-sdk/client-lambda';
import * as sns from '@aws-sdk/client-sns';

const { env } = process;

/** Nobody can open the pages any more. */
async function closePages() {
  const client = new cloudfront.CloudFrontClient({});
  const { DistributionConfig: config, ETag } = await client.send(new cloudfront.GetDistributionConfigCommand({ Id: env.DISTRIBUTION }));
  if (!config.Enabled) return;
  await client.send(
    new cloudfront.UpdateDistributionCommand({ Id: env.DISTRIBUTION, IfMatch: ETag, DistributionConfig: { ...config, Enabled: false } }),
  );
}

/** Refuse requests before they reach the function, also those that don't come through the pages. */
const closeApi = (ApiId, StageName) =>
  new gateway.ApiGatewayV2Client({}).send(
    new gateway.UpdateStageCommand({ ApiId, StageName, DefaultRouteSettings: { ThrottlingRateLimit: 0, ThrottlingBurstLimit: 0 } }),
  );

const stopFunction = () =>
  new lambda.LambdaClient({}).send(
    new lambda.PutFunctionConcurrencyCommand({ FunctionName: env.APP_FUNCTION, ReservedConcurrentExecutions: 0 }),
  );

const STEPS = {
  'the function': stopFunction,
  'web requests': () => closeApi(env.HTTP_API, '$default'),
  'live games': () => closeApi(env.LIVE_API, 'live'),
  'the pages': closePages,
};

function reasonFrom(event) {
  const message = event.Records?.[0]?.Sns;
  if (!message) return event.reason ?? 'It was stopped by hand.';
  try {
    return `Alarm: ${JSON.parse(message.Message).AlarmDescription}`;
  } catch {
    return `This month's AWS costs passed ${env.LIMIT} dollars.`; // the budget sends plain text
  }
}

export async function handler(event) {
  const names = Object.keys(STEPS);
  // Every step on its own, so that one failing doesn't keep the others from running.
  const results = await Promise.allSettled(names.map((name) => STEPS[name]()));
  const failed = names.filter((_, i) => results[i].status === 'rejected');
  results.forEach((r, i) => r.reason && console.error(`Could not stop ${names[i]}:`, r.reason));

  const text = [
    reasonFrom(event),
    '',
    failed.length ? `WARNING: this could not be stopped: ${failed.join(', ')}. Sign in to AWS and check.` : 'The app is switched off. Players and word lists are kept.',
    '',
    'To switch it on again, see "The app was switched off" in docs/install/00_deployment.md.',
  ].join('\n');
  await new sns.SNSClient({}).send(
    new sns.PublishCommand({ TopicArn: env.ALERT_TOPIC, Subject: failed.length ? 'Wordmates: stopping FAILED' : 'Wordmates was switched off', Message: text }),
  );
  if (failed.length) throw new Error(`Not stopped: ${failed.join(', ')}`); // AWS then tries again
}
