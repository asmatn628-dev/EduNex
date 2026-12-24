import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import type { BatchResponse, MulticastMessage } from 'firebase-admin/messaging';
import {
  buildNewEmailFcmNotification,
  buildResendEventFcmNotification,
  computeSvixSignature,
  EmailWebhookDedupeCache,
  getResendWebhookConfig,
  isValidFcmToken,
  parseResendEmailReceivedEvent,
  parseResendWebhookAlertEvent,
  parseSvixSecret,
  sendFcmMulticastNotification,
  verifyResendWebhookSignature,
} from '../server/resendWebhook.ts';

function makeTestSecret(): { secret: string; key: Buffer } {
  const key = crypto.randomBytes(32);
  return { secret: `whsec_${key.toString('base64')}`, key };
}

describe('resendWebhook signature verification and parsing', () => {
  it('parses valid whsec_ secrets and rejects malformed ones', () => {
    const { secret, key } = makeTestSecret();
    assert.deepEqual(parseSvixSecret(secret), key);
    assert.equal(parseSvixSecret(''), null);
    assert.equal(parseSvixSecret('whsec_short'), null);
    assert.equal(parseSvixSecret('whsec_not*base64!'), null);
    assert.equal(getResendWebhookConfig({ RESEND_WEBHOOK_SECRET: secret }).configured, true);
    assert.equal(getResendWebhookConfig({}).configured, false);
  });

  it('verifies valid Svix signatures including rotated multi-signature headers', () => {
    const { secret, key } = makeTestSecret();
    const otherKey = crypto.randomBytes(32);
    const nowMs = 1_750_000_000_000;
    const ts = String(Math.floor(nowMs / 1000));
    const msgId = 'msg_abc123';
    const rawBody = Buffer.from(JSON.stringify({ type: 'email.received', data: { email_id: 'em_1' } }));

    const oldSig = computeSvixSignature(otherKey, msgId, ts, rawBody);
    const validSig = computeSvixSignature(key, msgId, ts, rawBody);

    const okSingle = verifyResendWebhookSignature({
      rawBody,
      headers: {
        svixId: msgId,
        svixTimestamp: ts,
        svixSignature: `v1,${validSig}`,
      },
      secret,
      nowMs,
    });
    assert.equal(okSingle.ok, true);

    const okRotated = verifyResendWebhookSignature({
      rawBody,
      headers: {
        webhookId: msgId,
        webhookTimestamp: ts,
        webhookSignature: `v1,${oldSig} v1,${validSig}`,
      },
      secret,
      nowMs,
    });
    assert.equal(okRotated.ok, true);
  });

  it('rejects tampered payloads, missing headers, stale timestamps, and unconfigured secrets', () => {
    const { secret, key } = makeTestSecret();
    const nowMs = 1_750_000_000_000;
    const ts = String(Math.floor(nowMs / 1000));
    const msgId = 'msg_def456';
    const rawBody = Buffer.from('{"type":"email.received","data":{"email_id":"em_1"}}');
    const validSig = computeSvixSignature(key, msgId, ts, rawBody);

    const unconfigured = verifyResendWebhookSignature({
      rawBody,
      headers: { svixId: msgId, svixTimestamp: ts, svixSignature: `v1,${validSig}` },
      secret: '',
      nowMs,
    });
    assert.equal(unconfigured.ok, false);
    if (!unconfigured.ok) assert.equal(unconfigured.status, 503);

    const tampered = verifyResendWebhookSignature({
      rawBody: Buffer.from('{"type":"email.received","data":{"email_id":"em_2"}}'),
      headers: { svixId: msgId, svixTimestamp: ts, svixSignature: `v1,${validSig}` },
      secret,
      nowMs,
    });
    assert.equal(tampered.ok, false);
    if (!tampered.ok) assert.equal(tampered.code, 'INVALID_SIGNATURE');

    const missing = verifyResendWebhookSignature({
      rawBody,
      headers: { svixId: msgId },
      secret,
      nowMs,
    });
    assert.equal(missing.ok, false);
    if (!missing.ok) assert.equal(missing.code, 'MISSING_SIGNATURE_HEADERS');

    const staleTs = String(Math.floor(nowMs / 1000) - 600);
    const staleSig = computeSvixSignature(key, msgId, staleTs, rawBody);
    const stale = verifyResendWebhookSignature({
      rawBody,
      headers: { svixId: msgId, svixTimestamp: staleTs, svixSignature: `v1,${staleSig}` },
      secret,
      nowMs,
    });
    assert.equal(stale.ok, false);
    if (!stale.ok) assert.equal(stale.code, 'TIMESTAMP_OUT_OF_RANGE');
  });

  it('parses email.received payloads safely and ignores unrelated webhook event types', () => {
    assert.equal(parseResendEmailReceivedEvent({ type: 'email.sent', data: {} }), null);
    assert.equal(parseResendEmailReceivedEvent(null), null);

    const parsed = parseResendEmailReceivedEvent({
      type: 'email.received',
      created_at: '2026-12-24T10:00:00.000Z',
      data: {
        email_id: 'rcv_987654',
        from: 'Parent\r\n <parent@example.com>',
        to: ['owner@edunex.pk'],
        subject: 'Fee\nreceipt\tquestion',
        attachments: [{ id: 'a1' }, { id: 'a2' }],
      },
    });
    assert.ok(parsed);
    assert.equal(parsed.emailId, 'rcv_987654');
    assert.equal(parsed.from, 'Parent <parent@example.com>');
    assert.equal(parsed.subject, 'Fee receipt question');
    assert.equal(parsed.attachmentCount, 2);

    const notif = buildNewEmailFcmNotification(parsed);
    assert.equal(notif.title, 'New email received');
    assert.equal(notif.data.tab, 'owner_emails');
    assert.equal(notif.data.type, 'new_email');
    assert.equal(notif.data.url, '/?tab=owner_emails');
    assert.ok(notif.body.includes('2 attachments'));
  });

  it('deduplicates webhook retries within TTL and expires entries after TTL', () => {
    const cache = new EmailWebhookDedupeCache({ ttlMs: 1000, maxEntries: 3 });
    assert.equal(cache.checkAndMark('email:1', 100), false);
    assert.equal(cache.checkAndMark('email:1', 500), true);
    assert.equal(cache.checkAndMark('email:1', 1200), false);
    cache.remove('email:1');
    assert.equal(cache.checkAndMark('email:1', 1300), false);
  });

  it('validates FCM tokens and sends chunked multicast notifications while pruning stale tokens', async () => {
    assert.equal(isValidFcmToken('short'), false);
    assert.equal(isValidFcmToken('token with spaces 123456789012345'), false);
    assert.equal(isValidFcmToken('fcm_valid_token_example_1234567890'), true);

    const validTokens = Array.from({ length: 502 }, (_, idx) => `tok_${String(idx).padStart(4, '0')}_abcdefghijklmnop`);
    const staleToken = validTokens[1];
    const transientFailToken = validTokens[501];
    const batches: MulticastMessage[] = [];

    const mockMessaging = {
      async sendEachForMulticast(message: MulticastMessage): Promise<BatchResponse> {
        batches.push(message);
        const responses = message.tokens.map((tok) => {
          if (tok === staleToken) {
            return {
              success: false,
              error: {
                name: 'FirebaseMessagingError',
                code: 'messaging/registration-token-not-registered',
                message: 'Unregistered',
                hasCode: (code: string) => code === 'messaging/registration-token-not-registered',
                toJSON: () => ({}),
              },
            };
          }
          if (tok === transientFailToken) {
            return {
              success: false,
              error: {
                name: 'FirebaseMessagingError',
                code: 'messaging/internal-error',
                message: 'Retry later',
                hasCode: (code: string) => code === 'messaging/internal-error',
                toJSON: () => ({}),
              },
            };
          }
          return { success: true, messageId: `msg_${tok}` };
        });
        return {
          responses,
          successCount: responses.filter((r) => r.success).length,
          failureCount: responses.filter((r) => !r.success).length,
        };
      },
    };

    const payload = buildNewEmailFcmNotification({
      emailId: 'rcv_batch_1',
      from: 'sender@example.com',
      to: ['owner@edunex.pk'],
      subject: 'Hello',
      createdAt: '2026-12-24T10:00:00.000Z',
      attachmentCount: 0,
    });

    const summary = await sendFcmMulticastNotification({
      tokens: [...validTokens, staleToken, 'bad'],
      payload,
      messaging: mockMessaging,
    });

    assert.equal(batches.length, 2);
    assert.equal(batches[0].tokens.length, 500);
    assert.equal(batches[1].tokens.length, 2);
    assert.equal(summary.totalTokens, 502);
    assert.equal(summary.sent, 500);
    assert.equal(summary.failed, 2);
    assert.deepEqual(summary.invalidTokens, [staleToken]);
    assert.equal(summary.sentTokens.length, 500);
    assert.equal(summary.firstErrorCode, 'messaging/registration-token-not-registered');
  });

  it('handles bounced, complained, failed, and delivery_delayed events while ignoring email.sent', () => {
    assert.equal(parseResendWebhookAlertEvent({ type: 'email.sent', data: {} }), null);

    const bounced = parseResendWebhookAlertEvent({
      type: 'email.bounced',
      data: {
        email_id: 'snt_bounce_1',
        from: 'EduNex <verify@edunex.pk>',
        to: ['missing@example.com'],
        subject: 'Verification code',
        bounce: { type: 'Permanent', message: 'Mailbox does not exist' },
      },
    });
    assert.ok(bounced);
    const bounceNotif = buildResendEventFcmNotification(bounced);
    assert.equal(bounceNotif.title, 'Email bounced');
    assert.equal(bounceNotif.data.type, 'email_bounced');
    assert.equal(bounceNotif.data.eventType, 'email.bounced');
    assert.equal(bounceNotif.data.box, 'sent');
    assert.ok(bounceNotif.body.includes('missing@example.com'));
    assert.ok(bounceNotif.body.includes('Mailbox does not exist'));

    const complained = parseResendWebhookAlertEvent({
      type: 'email.complained',
      data: { email_id: 'snt_comp_1', to: ['user@example.com'], subject: 'Newsletter' },
    });
    assert.ok(complained);
    assert.equal(buildResendEventFcmNotification(complained).title, 'Spam complaint received');

    const failed = parseResendWebhookAlertEvent({
      type: 'email.failed',
      data: {
        email_id: 'snt_fail_1',
        to: ['bad@example.com'],
        subject: 'Fee Notice',
        failed: { reason: 'Rate limit exceeded' },
      },
    });
    assert.ok(failed);
    assert.ok(buildResendEventFcmNotification(failed).body.includes('Rate limit exceeded'));

    const delayed = parseResendWebhookAlertEvent({
      type: 'email.delivery_delayed',
      data: { email_id: 'snt_delay_1', to: ['slow@example.com'], subject: 'Challan' },
    });
    assert.ok(delayed);
    assert.equal(buildResendEventFcmNotification(delayed).title, 'Email delivery delayed');
  });
});
