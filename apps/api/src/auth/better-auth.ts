import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { authSchema, databaseForClient, type PoolClient } from '@tender/database';
import { hashPassword } from 'better-auth/crypto';
import { createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { z } from 'zod';

// Only explicitly owned server-side operations are called. No catch-all handler is mounted.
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
      // RegistrationService validates the approved policy before calling the library.
      // Unknown-account sign-in also hashes arbitrary incorrect credentials for timing parity.
      password: { hash: hashPassword },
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
    plugins: [
      {
        id: 'managed-session-issuance',
        endpoints: {
          // Internal-only: the session service holds the account lock and authorizes rotation.
          createManagedSession: createAuthEndpoint(
            '/internal-managed-session',
            {
              method: 'POST',
              body: z.object({ userId: z.string() }),
            },
            async (ctx) => {
              const user = await ctx.context.internalAdapter.findUserById(ctx.body.userId);
              if (!user) throw new Error('Missing session owner');
              const session = await ctx.context.internalAdapter.createSession(user.id);
              if (!session) throw new Error('Session issuance failed');
              await setSessionCookie(ctx, { user, session });
              return { id: session.id };
            },
          ),
        },
      },
    ],
  });
}
