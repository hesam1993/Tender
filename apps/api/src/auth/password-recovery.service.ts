import { createDatabase } from '@tender/database';
import { authEmailSchema, passwordRecoveryAccepted } from '@tender/contracts';
import { requestAuthEmail } from './auth-email.js';

export class PasswordRecoveryService {
  constructor(
    private readonly database: ReturnType<typeof createDatabase>,
    private readonly publicOrigin: string,
  ) {}

  async submit(input: unknown, ip: string) {
    const { email } = authEmailSchema.parse(input);
    const retryAfter = await requestAuthEmail(
      this.database,
      { email, ip, origin: this.publicOrigin, purpose: 'password-reset' },
      async (client) => {
        // Recovery never verifies an email or clears a restriction. AUTH-08 owns consumption.
        const result = await client.query<{ id: string }>(
          `SELECT u.id FROM auth_user u WHERE u.email = $1 AND EXISTS (
          SELECT 1 FROM auth_account a WHERE a.user_id = u.id
            AND a.provider_id = 'credential' AND a.password IS NOT NULL
        ) FOR UPDATE OF u`,
          [email],
        );
        return result.rows[0]?.id;
      },
    );
    return { ...passwordRecoveryAccepted, retryAfter };
  }
}
