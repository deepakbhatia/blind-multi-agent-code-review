import { defineBackend } from '@aws-amplify/backend';
import { Stack } from 'aws-cdk-lib';
import { PolicyStatement, Effect } from 'aws-cdk-lib/aws-iam';
import { StartingPosition, FilterCriteria, FilterRule } from 'aws-cdk-lib/aws-lambda';
import { DynamoEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import { StreamViewType } from 'aws-cdk-lib/aws-dynamodb';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { storage } from './storage/resource';
import {
  dispatcherFunction,
  securityAgentFunction,
  performanceAgentFunction,
  readabilityAgentFunction,
  metaAgentFunction,
  AGENT_MODEL_ID,
  META_MODEL_ID,
} from './functions/resource';

/**
 * Main Amplify Gen 2 backend definition.
 *
 * Requirements: 8.2, 9.1, 9.2, 9.3, 9.4
 */
export const backend = defineBackend({
  auth,
  data,
  storage,
  dispatcherFunction,
  securityAgentFunction,
  performanceAgentFunction,
  readabilityAgentFunction,
  metaAgentFunction,
});

// ─── Bedrock IAM Policies ─────────────────────────────────────────────────────
// Account and region are resolved at deploy time from the stack.
const stack = Stack.of(backend.securityAgentFunction.resources.lambda);
const bedrockInvokePolicy = (modelId: string) => {
  const baseModel = modelId.replace(/^us\./, '');
  return new PolicyStatement({
    effect: Effect.ALLOW,
    actions: ['bedrock:InvokeModel', 'bedrock:Converse'],
    resources: [
      `arn:aws:bedrock:${stack.region}:${stack.account}:inference-profile/${modelId}`,
      `arn:aws:bedrock:*::foundation-model/${baseModel}`,
    ],
  });
};

// Amazon Nova Pro — three specialist review agents (Req 9.1, 9.2, 9.3)
const bedrockNovaPolicy = bedrockInvokePolicy(AGENT_MODEL_ID);
backend.securityAgentFunction.resources.lambda.addToRolePolicy(bedrockNovaPolicy);
backend.performanceAgentFunction.resources.lambda.addToRolePolicy(bedrockNovaPolicy);
backend.readabilityAgentFunction.resources.lambda.addToRolePolicy(bedrockNovaPolicy);

// Amazon Nova Pro — meta-analysis agent (Req 9.4)
backend.metaAgentFunction.resources.lambda.addToRolePolicy(bedrockInvokePolicy(META_MODEL_ID));

// ─── DynamoDB Stream Trigger ───────────────────────────────────────────────────
// Enable NEW_IMAGE streaming on the Submission table via the Amplify wrapper.
// amplifyDynamoDbTables is keyed by model type name (Req 8.2).
const submissionTableWrapper =
  backend.data.resources.cfnResources.amplifyDynamoDbTables['Submission'];
submissionTableWrapper.streamSpecification = {
  // Old image is required so the meta agent can detect the UNLOCKED transition.
  streamViewType: StreamViewType.NEW_AND_OLD_IMAGES,
};

// Attach the DynamoDB stream as an event source on the dispatcher Lambda,
// filtering for INSERT events only so the fan-out only fires on new Submissions.
const submissionTable = backend.data.resources.tables['Submission'];
backend.dispatcherFunction.resources.lambda.addEventSource(
  new DynamoEventSource(submissionTable, {
    startingPosition: StartingPosition.LATEST,
    filters: [
      FilterCriteria.filter({ eventName: FilterRule.isEqual('INSERT') }),
    ],
  }),
);

// Meta agent: only MODIFY events whose new status is UNLOCKED. The handler also
// checks that OldImage status was not UNLOCKED (Req 5.1, 9.4).
backend.metaAgentFunction.resources.lambda.addEventSource(
  new DynamoEventSource(submissionTable, {
    startingPosition: StartingPosition.LATEST,
    batchSize: 1,
    filters: [
      FilterCriteria.filter({
        eventName: FilterRule.isEqual('MODIFY'),
        dynamodb: { NewImage: { status: { S: FilterRule.isEqual('UNLOCKED') } } },
      }),
    ],
  }),
);

// ─── Dispatcher wiring ────────────────────────────────────────────────────────
// Deployed function names, invoke permission, and S3 read for file uploads.
const agentFns = {
  SECURITY_AGENT_FN: backend.securityAgentFunction.resources.lambda,
  PERFORMANCE_AGENT_FN: backend.performanceAgentFunction.resources.lambda,
  READABILITY_AGENT_FN: backend.readabilityAgentFunction.resources.lambda,
};
for (const [envName, fn] of Object.entries(agentFns)) {
  backend.dispatcherFunction.addEnvironment(envName, fn.functionName);
}
backend.dispatcherFunction.resources.lambda.addToRolePolicy(
  new PolicyStatement({
    effect: Effect.ALLOW,
    actions: ['lambda:InvokeFunction'],
    resources: Object.values(agentFns).map((fn) => fn.functionArn),
  }),
);
backend.dispatcherFunction.addEnvironment(
  'STORAGE_BUCKET_NAME',
  backend.storage.resources.bucket.bucketName,
);
backend.storage.resources.bucket.grantRead(backend.dispatcherFunction.resources.lambda);
