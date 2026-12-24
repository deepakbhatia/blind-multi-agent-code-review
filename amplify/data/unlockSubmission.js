// Pipeline stage 2: ConditionalUnlock.
// Atomic conditional UpdateItem. Fails if already unlocked or not READY_TO_UNLOCK.
import { util } from '@aws-appsync/utils';

export function request(ctx) {
  return {
    operation: 'UpdateItem',
    key: util.dynamodb.toMapValues({ id: ctx.args.id }),
    update: {
      expression: 'SET unlocked = :true, #status = :unlocked',
      expressionNames: { '#status': 'status' },
      expressionValues: util.dynamodb.toMapValues({
        ':true': true,
        ':unlocked': 'UNLOCKED',
      }),
    },
    condition: {
      expression: 'unlocked = :false AND #status = :ready AND ownerId = :owner',
      expressionNames: { '#status': 'status' },
      expressionValues: util.dynamodb.toMapValues({
        ':false': false,
        ':ready': 'READY_TO_UNLOCK',
        ':owner': ctx.prev.result.ownerId,
      }),
    },
  };
}

export function response(ctx) {
  if (ctx.error) {
    if (ctx.error.type === 'DynamoDB:ConditionalCheckFailedException') {
      util.error(
        'Submission was already unlocked or is not ready to unlock. Please refresh.',
        'ConflictError',
      );
    }
    util.error(ctx.error.message, ctx.error.type);
  }
  return ctx.result;
}
