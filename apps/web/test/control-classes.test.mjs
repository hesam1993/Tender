import assert from 'node:assert/strict';
import test from 'node:test';
import { cn } from '../src/lib/utils.ts';

test('button label typography keeps variant and custom colors during class merging', () => {
  assert.equal(cn('text-background', 'text-button-label'), 'text-background text-button-label');
  assert.equal(cn('text-button-label', 'text-destructive', 'text-lg'), 'text-destructive text-lg');
});

test('native select height can still be overridden by a sizing class', () => {
  assert.equal(cn('h-control', 'h-10'), 'h-10');
});

test('standard button minimum height can still be overridden by a sizing class', () => {
  assert.equal(cn('min-h-control', 'min-h-10'), 'min-h-10');
});
