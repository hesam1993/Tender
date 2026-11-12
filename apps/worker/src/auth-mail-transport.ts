import nodemailer from 'nodemailer';

export interface AuthMailMessage {
  from: string;
  to: string;
  subject: string;
  messageId: string;
  text: string;
}

export interface AuthMailTransport {
  sendMail(message: AuthMailMessage): Promise<unknown>;
  close(): void;
}

type Environment = Readonly<Record<string, string | undefined>>;

export function createAuthMailDelivery(
  env: Environment,
  write: (message: string) => void = console.info,
): { mode: 'console' | 'smtp'; from: string; transport: AuthMailTransport } {
  const mode = env.AUTH_MAIL_TRANSPORT ?? 'smtp';
  if (mode === 'console') {
    if (env.NODE_ENV !== 'development') {
      throw new Error(
        'Console auth mail requires NODE_ENV=development; use SMTP in other environments',
      );
    }
    return {
      mode,
      from: env.SMTP_FROM || 'Tender <no-reply@tender.test>',
      transport: {
        async sendMail(message) {
          // Explicit local-development exception: reveal the existing link only after
          // admission/issuance, through the same durable outbox used by SMTP.
          write(
            `[Tender development auth mail]\nTo: ${message.to}\n${message.text}\n[/Tender development auth mail]`,
          );
        },
        close() {},
      },
    };
  }
  if (mode !== 'smtp') throw new Error('AUTH_MAIL_TRANSPORT must be smtp or console');
  if (!env.SMTP_HOST || !env.SMTP_FROM)
    throw new Error('SMTP_HOST and SMTP_FROM are required for SMTP delivery');
  const port = Number(env.SMTP_PORT ?? 25);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('SMTP_PORT must be a valid port');
  if (env.SMTP_SECURE !== undefined && !['true', 'false'].includes(env.SMTP_SECURE)) {
    throw new Error('SMTP_SECURE must be true or false');
  }
  return {
    mode,
    from: env.SMTP_FROM,
    transport: nodemailer.createTransport({
      host: env.SMTP_HOST,
      port,
      secure: env.SMTP_SECURE === 'true',
      connectionTimeout: 10000,
      socketTimeout: 15000,
      greetingTimeout: 10000,
    }),
  };
}
