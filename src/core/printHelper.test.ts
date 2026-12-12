import assert from 'node:assert/strict';
import test from 'node:test';
import { isEmbeddedIframe, sanitizePrintFileName } from './printHelper.ts';

test('sanitizePrintFileName strips unsafe path chars and enforces .html suffix', () => {
  assert.equal(sanitizePrintFileName('invoice INV/2026:01'), 'invoice-INV-2026-01.html');
  assert.equal(sanitizePrintFileName('report-trial.html'), 'report-trial.html');
  assert.equal(sanitizePrintFileName('   '), 'document.html');
});

test('isEmbeddedIframe returns false safely in non-browser Node environment', () => {
  assert.equal(isEmbeddedIframe(), false);
});
