import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractIncomingWhatsAppTextMessages,
  isToolAllowedForRole,
  normalizeIncomingWebhookPhone,
} from './whatsappAgentPolicy.ts';

test('normalizeIncomingWebhookPhone handles Meta digits-only wa_id and rejects local unprefixed numbers', () => {
  assert.equal(normalizeIncomingWebhookPhone('966501234567'), '+966501234567');
  assert.equal(normalizeIncomingWebhookPhone('+966 50 123 4567'), '+966501234567');
  assert.equal(normalizeIncomingWebhookPhone('00966501234567'), '+966501234567');
  assert.equal(normalizeIncomingWebhookPhone('0501234567'), null);
  assert.equal(normalizeIncomingWebhookPhone(''), null);
});

test('isToolAllowedForRole strictly enforces internal ERP role boundaries', () => {
  assert.equal(isToolAllowedForRole('record_voucher', 'ADMIN'), true);
  assert.equal(isToolAllowedForRole('record_voucher', 'ACCOUNTANT'), true);
  assert.equal(isToolAllowedForRole('record_voucher', 'AGENT'), false);
  assert.equal(isToolAllowedForRole('record_voucher', 'VIEWER'), false);

  assert.equal(isToolAllowedForRole('record_booking_payment', 'AGENT'), true);
  assert.equal(isToolAllowedForRole('record_booking_payment', 'VIEWER'), false);

  assert.equal(isToolAllowedForRole('get_financial_reports_summary', 'AGENT'), false);
  assert.equal(isToolAllowedForRole('get_financial_reports_summary', 'ACCOUNTANT'), true);

  assert.equal(isToolAllowedForRole('get_party_statement', 'VIEWER'), true);
});

test('extractIncomingWhatsAppTextMessages parses Meta webhook text entries and ignores status updates', () => {
  const messages = extractIncomingWhatsAppTextMessages({
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            value: {
              statuses: [{ id: 'wamid.status1', status: 'delivered' }],
              messages: [
                {
                  id: 'wamid.msg1',
                  from: '966501234567',
                  type: 'text',
                  text: { body: 'سجل دفعة 500 على حجز رقم BK-0001' },
                },
                {
                  id: 'wamid.img1',
                  from: '966501234567',
                  type: 'image',
                },
              ],
            },
          },
        ],
      },
    ],
  });

  assert.equal(messages.length, 1);
  assert.equal(messages[0].waMessageId, 'wamid.msg1');
  assert.equal(messages[0].fromPhoneE164, '+966501234567');
  assert.equal(messages[0].text, 'سجل دفعة 500 على حجز رقم BK-0001');
});
