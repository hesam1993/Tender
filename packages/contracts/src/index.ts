import { authMessages } from './locales/fa-IR.js';
export { authMessages } from './locales/fa-IR.js';
import { z } from 'zod';
export const API_VERSION = 'v1' as const;
export const livenessSchema = z.object({ status: z.literal('ok'), service: z.literal('api') });
export type Liveness = z.infer<typeof livenessSchema>;

export const passwordRequirements = authMessages.passwordRequirements;
export const passwordSchema = z
  .string()
  .min(8, passwordRequirements)
  .max(16, passwordRequirements)
  .regex(/^[\x21-\x7e]+$/, passwordRequirements)
  .regex(/[A-Z]/, passwordRequirements)
  .regex(/[0-9]/, passwordRequirements)
  .regex(/[^A-Za-z0-9]/, passwordRequirements);
export const signupSchema = z
  .object({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(254)
      .pipe(z.email({ error: authMessages.invalidEmail })),
    password: passwordSchema,
  })
  .strict();
export const authEmailSchema = signupSchema.pick({ email: true });
export const authAccountAccessGuidance = authMessages.accountAccessGuidance;

export const authAccepted = {
  status: 'accepted',
  message: authMessages.accepted,
} as const;

export const passwordRecoveryAccepted = {
  status: 'accepted',
  message: authMessages.passwordRecoveryAccepted,
} as const;

// Additive metadata; optional while older v1 servers/clients remain supported.
export const authEmailAcceptedSchema = z.object({
  status: z.literal('accepted'),
  message: z.string(),
  retryAfter: z.number().int().nonnegative().optional(),
});

export const emailVerificationTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
// Unknown additions are ignored for v1 forward/backward compatibility.
export const emailVerificationRequestSchema = z.object({ token: emailVerificationTokenSchema });
export const emailVerificationResultSchema = z.object({ verified: z.boolean() });

export const signInSchema = signupSchema.extend({
  password: z.string().max(1024),
  returnTo: z.string().max(2048).optional(),
});
// Only delivered, account-safe destinations are allowed. Consumers extend this list when delivered.
export function allowedReturnTarget(value: unknown, origin?: string): '/account' {
  if (typeof value !== 'string' || !origin) return '/account';
  try {
    const target = new URL(value, origin);
    if (target.origin !== origin || target.pathname !== '/account' || target.search || target.hash)
      return '/account';
  } catch {
    /* Fall back to the real account surface. */
  }
  return '/account';
}
export const currentAccountSchema = z.object({
  user: z.object({
    id: z.string(),
    email: z.string(),
    emailVerified: z.literal(true),
    status: z.literal('active'),
  }),
  session: z.object({ id: z.string(), expiresAt: z.string(), renewedAt: z.string() }),
  start: z.object({
    destination: z.literal('/account'),
    onboardingAvailable: z.literal(false),
    discoveryAvailable: z.literal(false),
  }),
});
export type CurrentAccount = z.infer<typeof currentAccountSchema>;
export const signInResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('signed-in'), destination: z.literal('/account') }),
  z.object({
    status: z.literal('verification-required'),
    destination: z.literal('/verification-request'),
  }),
]);
export const signOutContextSchema = z.object({
  installationId: z.string().uuid(),
  userId: z.string().min(1).max(128),
  sessionId: z.string().min(1).max(128),
});
export type SignOutContext = z.infer<typeof signOutContextSchema>;
export const signOutIntentSchema = signOutContextSchema
  .extend({
    version: z.literal(1),
    operationId: z.string().uuid(),
  })
  .strict();
export type SignOutIntent = z.infer<typeof signOutIntentSchema>;
export const signOutResultSchema = signOutIntentSchema.extend({ status: z.literal('signed-out') });

// Owned recovery endpoints accept no caller-selected identity, purpose or redirect.
export const passwordResetCheckSchema = z.object({ token: emailVerificationTokenSchema }).strict();
export const passwordResetSchema = passwordResetCheckSchema
  .extend({
    newPassword: passwordSchema,
    confirmPassword: passwordSchema,
  })
  .refine((value) => value.newPassword === value.confirmPassword, {
    path: ['confirmPassword'],
    message: authMessages.passwordConfirmation,
  });
export const passwordResetCheckResultSchema = z.object({ valid: z.boolean() }).strict();
export const passwordResetResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('invalid') }).strict(),
  z.object({ status: z.literal('unchanged') }).strict(),
  z
    .object({
      status: z.literal('reset'),
      destination: z.literal('/signin'),
      userId: z.string().min(1).max(128),
      incomingSessionInvalidated: z.boolean(),
    })
    .strict(),
]);
export type PasswordResetResult = z.infer<typeof passwordResetResultSchema>;

// Session IDs are rejection-only stale-form guards; signed cookies remain the authority.
export const passwordChangeSchema = z
  .object({
    currentPassword: z.string().max(1024),
    newPassword: passwordSchema,
    confirmPassword: passwordSchema,
    expectedSessionId: z.string().min(1).max(128),
  })
  .strict()
  .refine((value) => value.newPassword === value.confirmPassword, {
    path: ['confirmPassword'],
    message: authMessages.passwordConfirmation,
  });
export const passwordChangeResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('incorrect-current') }).strict(),
  z.object({ status: z.literal('unchanged') }).strict(),
  z.object({ status: z.literal('session-changed') }).strict(),
  z
    .object({
      status: z.literal('changed'),
      destination: z.literal('/account'),
      previousSessionId: z.string().min(1).max(128),
      session: currentAccountSchema.shape.session,
      context: signOutContextSchema,
    })
    .strict(),
]);
export type PasswordChangeResult = z.infer<typeof passwordChangeResultSchema>;

const sessionIdSchema = z.string().min(1).max(128);
export const sessionInventoryQuerySchema = z
  .object({
    expectedSessionId: sessionIdSchema,
    after: sessionIdSchema.optional(),
  })
  .strict();
export const sessionSummarySchema = z
  .object({
    id: sessionIdSchema,
    current: z.boolean(),
    createdAt: z.string().datetime(),
    lastActiveAt: z.string().datetime(),
    expiresAt: z.string().datetime(),
    device: z.enum(['android', 'ios', 'windows', 'macos', 'linux', 'unknown']),
    browser: z.enum(['edge', 'firefox', 'chrome', 'safari', 'unknown']),
  })
  .strict();
export type SessionSummary = z.infer<typeof sessionSummarySchema>;
const sessionActorSchema = z
  .object({ userId: sessionIdSchema, sessionId: sessionIdSchema })
  .strict();
export const sessionInventorySchema = z
  .object({
    actor: sessionActorSchema,
    current: sessionSummarySchema,
    sessions: z.array(sessionSummarySchema).max(20),
    nextCursor: sessionIdSchema.nullable(),
  })
  .strict()
  .refine(
    (value) =>
      value.current.current &&
      value.current.id === value.actor.sessionId &&
      value.sessions.every((session) => !session.current && session.id !== value.current.id) &&
      new Set(value.sessions.map((session) => session.id)).size === value.sessions.length &&
      (value.nextCursor === null || value.nextCursor === value.sessions.at(-1)?.id),
  );
export type SessionInventory = z.infer<typeof sessionInventorySchema>;
export const sessionRevocationSchema = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('one'),
      sessionId: sessionIdSchema,
      expectedSessionId: sessionIdSchema,
    })
    .strict(),
  z.object({ mode: z.literal('others'), expectedSessionId: sessionIdSchema }).strict(),
]);
export type SessionRevocation = z.infer<typeof sessionRevocationSchema>;
export const sessionRevocationResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('use-sign-out') }).strict(),
  z.object({ status: z.literal('session-changed') }).strict(),
  z
    .object({
      status: z.literal('revoked'),
      actor: sessionActorSchema,
      target: sessionRevocationSchema,
    })
    .strict(),
]);

export * from './profile.js';
export { profileMessages } from './locales/fa-IR.js';
export * from './profile-photo.js';
export * from './catalog.js';
export * from './profile-location.js';
export * from './profile-venues.js';
