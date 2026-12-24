// Pipeline stage 1: CheckOwnership.
// Loads the submission and rejects non-owners before any write occurs.
import { util } from '@aws-appsync/utils';

export function request(ctx) {
  return {
    operation: 'GetItem',
    key: util.dynamodb.toMapValues({ id: ctx.args.id }),
    consistentRead: true,
  };
}

export function response(ctx) {
  if (ctx.error) {
    util.error(ctx.error.message, ctx.error.type);
  }
  const item = ctx.result;
  const identity = ctx.identity || {};
  // APPSYNC_JS does not accept a bare function reference such as filter(Boolean).
  const callerIds = [];
  if (identity.sub) callerIds.push(identity.sub);
  if (identity.username) callerIds.push(identity.username);
  // Same error for "missing" and "not owner" so record existence is not leaked.
  if (!item || !callerIds.includes(item.ownerId)) {
    util.unauthorized();
  }
  return { ownerId: item.ownerId };
}
