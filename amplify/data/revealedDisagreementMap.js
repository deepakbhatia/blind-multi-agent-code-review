// Pipeline stage 2 for getRevealedDisagreementMap: query DisagreementMap by
// submissionId. Skipped (null) unless stage 1 approved the caller.
import { util, runtime } from '@aws-appsync/utils';

export function request(ctx) {
  if (!ctx.stash.revealAllowed) {
    runtime.earlyReturn(null);
  }
  return {
    operation: 'Query',
    index: 'gsi-Submission.disagreementMap',
    query: {
      expression: 'submissionId = :s',
      expressionValues: util.dynamodb.toMapValues({ ':s': ctx.args.submissionId }),
    },
    limit: 1,
  };
}

export function response(ctx) {
  if (ctx.error) {
    util.error(ctx.error.message, ctx.error.type);
  }
  return ctx.result.items.length > 0 ? ctx.result.items[0] : null;
}
