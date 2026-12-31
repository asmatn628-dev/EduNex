import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_WHATSAPP_SUPPORT_MESSAGE,
  WHATSAPP_SUPPORT_DIGITS,
  WHATSAPP_SUPPORT_DISPLAY,
  WHATSAPP_SUPPORT_NUMBER,
  buildSupportWhatsAppUrl,
} from '../src/utils/support.ts';

test('WhatsApp support constants match +923392627628 and format display cleanly', () => {
  assert.equal(WHATSAPP_SUPPORT_NUMBER, '+923392627628');
  assert.equal(WHATSAPP_SUPPORT_DIGITS, '923392627628');
  assert.equal(WHATSAPP_SUPPORT_DISPLAY, '+92 339 2627628');
});

test('buildSupportWhatsAppUrl constructs valid wa.me links with default and custom messages', () => {
  const defaultUrl = buildSupportWhatsAppUrl();
  assert.equal(
    defaultUrl,
    `https://wa.me/923392627628?text=${encodeURIComponent(DEFAULT_WHATSAPP_SUPPORT_MESSAGE)}`,
  );

  const bareUrl = buildSupportWhatsAppUrl('');
  assert.equal(bareUrl, 'https://wa.me/923392627628');

  const customUrl = buildSupportWhatsAppUrl('Need help with Beacon School billing');
  assert.equal(
    customUrl,
    'https://wa.me/923392627628?text=Need%20help%20with%20Beacon%20School%20billing',
  );
});
