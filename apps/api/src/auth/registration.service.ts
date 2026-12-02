import { createDatabase } from '@tender/database';
import { authAccepted, signupSchema, authEmailSchema } from '@tender/contracts';
import { registrationAuth } from './better-auth.js';
import { requestAuthEmail } from './auth-email.js';
export { AuthRateLimit } from './auth-email.js';

export class RegistrationService {
  constructor(
    private readonly database: ReturnType<typeof createDatabase>,
    private readonly secret: string,
    private readonly publicOrigin: string,
  ) {}
  async submit(input: unknown, ip: string, resend = false) {
    const data = resend ? authEmailSchema.parse(input) : signupSchema.parse(input);
    // Hashing occurs for duplicates too (Better Auth), reducing credential timing differences.
    const retryAfter = await requestAuthEmail(
      this.database,
      { email: data.email, ip, origin: this.publicOrigin, purpose: 'verification' },
      async (client) => {
        if (!resend && 'password' in data && typeof data.password === 'string') {
          const auth = registrationAuth(client, this.secret, this.publicOrigin);
          // Internal empty name satisfies the library; EP-02 owns the actual display name.
          await auth.api.signUpEmail({
            body: { email: data.email, password: data.password, name: '' },
          });
        }
        const result = await client.query<{ id: string; email_verified: boolean }>(
          'SELECT id, email_verified FROM auth_user WHERE email = $1 FOR UPDATE',
          [data.email],
        );
        const user = result.rows[0];
        return user && !user.email_verified ? user.id : undefined;
      },
    );
    return { ...authAccepted, retryAfter };
  }
}
