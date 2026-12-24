import { defineAuth } from '@aws-amplify/backend';

/**
 * Cognito User Pool with three user groups: Owner, TeamMember, Observer.
 * Full group definitions are wired in Task 2.
 *
 * @see https://docs.amplify.aws/react/build-a-backend/auth/
 */
export const auth = defineAuth({
  loginWith: {
    email: true,
  },
  groups: ['Owner', 'TeamMember', 'Observer'],
});
