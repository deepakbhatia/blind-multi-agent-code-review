import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';

/** Shared Bedrock Runtime client, reused across warm Lambda invocations. */
export const bedrockClient = new BedrockRuntimeClient({
  region: process.env.AWS_REGION ?? 'us-east-1',
});
