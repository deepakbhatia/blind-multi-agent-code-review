import { defineStorage } from '@aws-amplify/backend';

/**
 * S3 bucket for code file uploads.
 *
 * Access rules enforce per-owner isolation:
 * - Authenticated users may write (upload) and read their own files under
 *   `code-uploads/{entity_id}/` where `entity_id` is resolved to the
 *   caller's Cognito identity ID at runtime by Amplify Storage.
 * - No cross-owner reads: a user cannot access another user's upload path.
 * - Delete is intentionally omitted — uploaded code files are retained for
 *   the full lifetime of the review session and removed via lifecycle policy.
 *
 * Requirements: 1.3, 8.3
 *
 * @see https://docs.amplify.aws/react/build-a-backend/storage/
 */
export const storage = defineStorage({
  name: 'blind-review-uploads',
  access: (allow) => ({
    'code-uploads/{entity_id}/*': [
      allow.entity('identity').to(['read', 'write']),
    ],
  }),
});
