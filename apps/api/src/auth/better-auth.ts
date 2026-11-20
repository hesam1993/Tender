import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { authSchema, databaseForClient, type PoolClient } from '@tender/database';
import { hashPassword } from 'better-auth/crypto';
import { createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie, deleteSessionCookie } from 'better-auth/cookies';
import { randomUUID } from 'node:crypto';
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
          verifyManagedPassword: createAuthEndpoint(
            '/internal-password-proof',
            {
              method: 'POST',
              body: z.object({ password: z.string(), hash: z.string() }),
            },
            async (ctx) => ({ valid: await ctx.context.password.verify(ctx.body) }),
          ),
          // Unmounted operation: caller has locked and authorized the exact canonical credential.
          replaceRecoveryCredential: createAuthEndpoint(
            '/internal-recovery-credential',
            {
              method: 'POST',
              body: z.object({
                userId: z.string(),
                hash: z.string(),
                password: z.string(),
                currentHash: z.string(),
              }),
            },
            async (ctx) => {
              if (
                await ctx.context.password.verify({
                  password: ctx.body.password,
                  hash: ctx.body.currentHash,
                })
              )
                return { unchanged: true };
              await ctx.context.internalAdapter.updatePassword(ctx.body.userId, ctx.body.hash);
              return { unchanged: false };
            },
          ),
          logoutCookies: createAuthEndpoint(
            '/internal-logout-cookies',
            {
              method: 'POST',
              body: z.object({
                create: z.boolean().default(false),
                expire: z.boolean().default(false),
                fallbackInstallationId: z.string().uuid().optional(),
              }),
            },
            async (ctx) => {
              const name = '__Secure-tender.logout-installation';
              let installationId = await ctx.getSignedCookie(name, ctx.context.secret);
              if (ctx.body.create) {
                installationId ||= ctx.body.fallbackInstallationId ?? randomUUID();
                await ctx.setSignedCookie(name, installationId, ctx.context.secret, {
                  httpOnly: true,
                  secure: true,
                  sameSite: 'lax',
                  path: '/api/v1/auth',
                  maxAge: 60 * 86400,
                });
              }
              const sessionToken = await ctx.getSignedCookie(
                ctx.context.authCookies.sessionToken.name,
                ctx.context.secret,
              );
              if (ctx.body.expire) deleteSessionCookie(ctx);
              return { installationId: installationId || null, sessionToken: sessionToken || null };
            },
          ),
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
