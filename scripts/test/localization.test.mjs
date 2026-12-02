import assert from 'node:assert/strict';
import test from 'node:test';
import { ESLint } from 'eslint';

const eslint = new ESLint();
const filename = 'apps/web/src/localization-fixture.tsx';
const copyErrors = async (source, filePath = filename) => {
  const [result] = await eslint.lintText(source, { filePath });
  return result.messages.filter((message) => message.ruleId === 'localization/no-inline-copy');
};

test('inline copy is rejected in rendered text, expressions and accessible attributes', async () => {
  for (const expression of [
    '<p>Hello</p>',
    '<p>{"Hello"}</p>',
    '<p>{ready ? "Hello" : "Waiting"}</p>',
    '<p>{ready && "Hello"}</p>',
    '<p>{`Wait ${seconds} seconds`}</p>',
    '<input aria-label="Email" />',
    '<input placeholder={ready ? "Email" : "Wait"} />',
  ]) {
    assert.ok((await copyErrors(`export const Example = () => ${expression};`)).length > 0);
  }
});

test('Persian copy outside catalogs is rejected across web, API, worker and shared source', async () => {
  for (const file of [
    filename,
    'apps/api/src/fixture.ts',
    'apps/worker/src/fixture.ts',
    'packages/contracts/src/fixture.ts',
  ]) {
    assert.ok((await copyErrors('export const message = "سلام";', file)).length > 0);
  }
});

test('catalogs, translated keys, whitespace and technical JSX attributes remain allowed', async () => {
  assert.equal(
    (await copyErrors('export const message = "سلام";', 'apps/web/src/locales/fixture.ts')).length,
    0,
  );
  assert.equal(
    (
      await copyErrors(`export const Example = ({ready, message}) => (
      <input type={ready ? 'text' : 'password'} aria-describedby={ready ? 'email-error' : undefined}
        aria-label={message} className={ready ? 'block' : 'hidden'} />
    );`)
    ).length,
    0,
  );
  assert.equal(
    (await copyErrors('export const Example = ({message}) => <p>{message}{" "}</p>;')).length,
    0,
  );
});
