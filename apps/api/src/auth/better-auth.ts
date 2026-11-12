import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { authSchema, databaseForClient, type PoolClient } from '@tender/database';
import { passwordSchema } from '@tender/contracts';
import { hashPassword } from 'better-auth/crypto';

// Only server-side signup is called. The catch-all handler is deliberately NOT mounted.
// The caller owns the PostgreSQL transaction, including account + link + outbox.
export function registrationAuth(client: PoolClient, secret: string, baseURL: string) {
  return betterAuth({
    secret,
    baseURL,
    basePath: '/api/v1/auth',
    logger: { disabled: true },
    database: drizzleAdapter(databaseForClient(client), {
      provider: 'pg',
      schema: authSchema,
      transaction: false,
    }),
    emailAndPassword: {
      enabled: true,
      autoSignIn: false,
      requireEmailVerification: true,
      minPasswordLength: 8,
      maxPasswordLength: 16,
      password: { hash: async (value) => hashPassword(passwordSchema.parse(value)) },
    },
    emailVerification: {
      sendOnSignUp: false,
      sendOnSignIn: false,
      expiresIn: 86400,
      autoSignInAfterVerification: false,
    },
    session: { expiresIn: 30 * 86400, updateAge: 86400, cookieCache: { enabled: false } },
    advanced: {
      useSecureCookies: true,
      defaultCookieAttributes: { httpOnly: true, secure: true, sameSite: 'lax' },
    },
    rateLimit: { enabled: false }, // Public admission is shared and transactional below.
  });
}
