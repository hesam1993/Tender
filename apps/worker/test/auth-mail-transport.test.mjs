import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuthMailDelivery } from '../dist/auth-mail-transport.js';

const message = {
  from: 'no-reply@tender.test',
  to: 'developer@example.test',
  subject: 'تأیید ایمیل تندر',
  messageId: '<dev-mail@tender>',
  text: 'برای تأیید ایمیل خود در تندر:\nhttp://127.0.0.1:3000/verify-email#existing-issued-token',
};

test('explicit development console delivery prints the existing link without an SMTP server', async () => {
  const output = [];
  const delivery = createAuthMailDelivery(
    { NODE_ENV: 'development', AUTH_MAIL_TRANSPORT: 'console' },
    (line) => output.push(line),
  );
  assert.equal(delivery.mode, 'console');
  await delivery.transport.sendMail(message);
  assert.equal(output.length, 1);
  assert.ok(output[0].includes('[Tender development auth mail]'));
  assert.ok(output[0].includes(message.to));
  assert.ok(output[0].includes(message.text));
  delivery.transport.close();
});

test('console transport is rejected before output in production, test, staging and unspecified environments', () => {
  for (const NODE_ENV of ['production', 'test', 'staging', undefined]) {
    assert.throws(
      () =>
        createAuthMailDelivery({ NODE_ENV, AUTH_MAIL_TRANSPORT: 'console' }, () =>
          assert.fail('must not reveal links'),
        ),
      /NODE_ENV=development/,
    );
  }
});

test('missing SMTP configuration never silently falls back to console', () => {
  assert.throws(
    () => createAuthMailDelivery({ NODE_ENV: 'development' }, () => assert.fail('must not log')),
    /SMTP_HOST and SMTP_FROM/,
  );
});

test('unknown transports and invalid SMTP configuration fail closed', () => {
  assert.throws(
    () => createAuthMailDelivery({ AUTH_MAIL_TRANSPORT: 'typo' }),
    /AUTH_MAIL_TRANSPORT/,
  );
  for (const SMTP_PORT of ['0', '65536', '1.5', 'invalid']) {
    assert.throws(
      () => createAuthMailDelivery({ SMTP_HOST: 'localhost', SMTP_FROM: message.from, SMTP_PORT }),
      /SMTP_PORT/,
    );
  }
  assert.throws(
    () =>
      createAuthMailDelivery({
        SMTP_HOST: 'localhost',
        SMTP_FROM: message.from,
        SMTP_SECURE: 'typo',
      }),
    /SMTP_SECURE/,
  );
});

test('SMTP remains the default and can be explicitly selected for later deployment', () => {
  for (const AUTH_MAIL_TRANSPORT of [undefined, 'smtp']) {
    const delivery = createAuthMailDelivery(
      {
        NODE_ENV: 'production',
        AUTH_MAIL_TRANSPORT,
        SMTP_HOST: 'localhost',
        SMTP_FROM: message.from,
      },
      () => assert.fail('SMTP must not reveal links'),
    );
    assert.equal(delivery.mode, 'smtp');
    assert.equal(delivery.from, message.from);
    delivery.transport.close();
  }
});
