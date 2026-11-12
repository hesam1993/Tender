import { createHash } from 'node:crypto';
export const digestEmailLinkToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');
