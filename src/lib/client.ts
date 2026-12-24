import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../amplify/data/resource';

/** Typed Amplify Data client shared by all pages. */
export const client = generateClient<Schema>();
