import { z } from 'zod';
export const API_VERSION = 'v1' as const;
export const livenessSchema = z.object({ status: z.literal('ok'), service: z.literal('api') });
export type Liveness = z.infer<typeof livenessSchema>;

export const passwordRequirements =
  '۸ تا ۱۶ نویسه، دست‌کم یک حرف بزرگ انگلیسی، یک رقم انگلیسی و یک نماد؛ فقط نویسه‌های انگلیسی بدون فاصله.';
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
      .pipe(z.email({ error: 'نشانی ایمیل معتبر وارد کنید.' })),
    password: passwordSchema,
  })
  .strict();
export const authEmailSchema = signupSchema.pick({ email: true });
export const authAccountAccessGuidance =
  'ورود به حساب و بازیابی رمز عبور هنوز در دسترس نیستند. برای تکمیل تأیید ایمیل می‌توانید پیوند تازه درخواست کنید.';

export const authAccepted = {
  status: 'accepted',
  message:
    'اگر این نشانی واجد شرایط باشد، ایمیل تأیید ارسال می‌شود. صندوق ورودی و پوشهٔ هرزنامه را بررسی کنید. می‌توانید دوباره درخواست تأیید بدهید. ورود به حساب و بازیابی رمز عبور هنوز در دسترس نیستند.',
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
