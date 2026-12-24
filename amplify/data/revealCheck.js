// Pipeline stage 1 for getRevealedReviews / getRevealedDisagreementMap.
// Loads the parent Submission and records in ctx.stash whether the caller may
// read revealed content: submission.unlocked === true AND the caller is the
// owner or is listed in teamMemberIds / observerIds.
import { util } from '@aws-appsync/utils';

export function request(ctx) {
  return {
    operation: 'GetItem',
    key: util.dynamodb.toMapValues({ id: ctx.args.submissionId }),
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
  if (identity.sub && identity.username) {
    callerIds.push(identity.sub + '::' + identity.username);
  }
  let allowed = false;
  if (item && item.unlocked === true) {
    const members = [item.ownerId]
      .concat(item.teamMemberIds || [])
      .concat(item.observerIds || []);
    allowed = callerIds.some((id) => members.indexOf(id) >= 0);
  }
  // Locked, missing and not-a-member are indistinguishable to the caller.
  ctx.stash.revealAllowed = allowed;
  return {};
}
