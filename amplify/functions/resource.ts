import { defineFunction } from '@aws-amplify/backend';

// Cross-region inference profile IDs (bare model IDs are not invokable on demand).
export const AGENT_MODEL_ID = 'us.amazon.nova-pro-v1:0';
export const META_MODEL_ID = 'us.amazon.nova-pro-v1:0';

/**
 * Five Lambda function resources for the blind review pipeline.
 *
 * Full handler implementations are added in Tasks 8–13.
 * IAM policies and DynamoDB stream trigger are wired in Task 6.
 *
 * @see https://docs.amplify.aws/react/build-a-backend/functions/
 */

export const dispatcherFunction = defineFunction({
  name: 'dispatcher',
  timeoutSeconds: 30,
  entry: './dispatcher/handler.ts',
  resourceGroupName: 'data',
  // SECURITY/PERFORMANCE/READABILITY_AGENT_FN and STORAGE_BUCKET_NAME are set
  // in backend.ts from the deployed resources.
});

export const securityAgentFunction = defineFunction({
  name: 'security-agent',
  timeoutSeconds: 120,
  entry: './security-agent/handler.ts',
  resourceGroupName: 'data',
  environment: { AGENT_MODEL_ID },
});

export const performanceAgentFunction = defineFunction({
  name: 'performance-agent',
  timeoutSeconds: 120,
  entry: './performance-agent/handler.ts',
  resourceGroupName: 'data',
  environment: { AGENT_MODEL_ID },
});

export const readabilityAgentFunction = defineFunction({
  name: 'readability-agent',
  timeoutSeconds: 120,
  entry: './readability-agent/handler.ts',
  resourceGroupName: 'data',
  environment: { AGENT_MODEL_ID },
});

export const metaAgentFunction = defineFunction({
  name: 'meta-agent',
  // 60s processing budget in the handler plus headroom to write the FAILED record.
  timeoutSeconds: 90,
  entry: './meta-agent/handler.ts',
  resourceGroupName: 'data',
  environment: { META_MODEL_ID },
});
