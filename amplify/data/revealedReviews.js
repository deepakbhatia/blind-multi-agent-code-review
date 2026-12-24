// Pipeline stage 2 for getRevealedReviews: query AgentReview by submissionId.
// Skipped (empty list) unless stage 1 approved the caller.
import { util, runtime } from '@aws-appsync/utils';

export function request(ctx) {
  if (!ctx.stash.revealAllowed) {
    runtime.earlyReturn([]);
  }
  return {
    operation: 'Query',
    index: 'gsi-Submission.agentReviews',
    query: {
      expression: 'submissionId = :s',
      expressionValues: util.dynamodb.toMapValues({ ':s': ctx.args.submissionId }),
    },
  };
}

export function response(ctx) {
  if (ctx.error) {
    util.error(ctx.error.message, ctx.error.type);
  }
  return ctx.result.items;
}
