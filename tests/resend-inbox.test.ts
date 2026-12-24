import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampResendLimit,
  extractEmailAddress,
  getResendEmailDetail,
  getResendReceivedAttachment,
  isValidHttpsUrl,
  isValidResendEmailId,
  isValidSenderAddress,
  listResendEmails,
  parseEmailAddressList,
  parseResendBox,
  sendOwnerEmailViaResend,
} from '../server/resendInbox.ts';

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('resendInbox helpers and API wrappers', () => {
  it('validates email IDs, boxes, limits, senders, and recipient lists safely', () => {
    assert.equal(isValidResendEmailId('a39999a6-88e3-48b1-888b-beaabcde1b33'), true);
    assert.equal(isValidResendEmailId('../domains'), false);
    assert.equal(isValidResendEmailId('abc?x=1'), false);
    assert.equal(isValidResendEmailId(''), false);

    assert.equal(parseResendBox('received'), 'received');
    assert.equal(parseResendBox('inbox'), 'received');
    assert.equal(parseResendBox('sent'), 'sent');
    assert.equal(parseResendBox('other'), 'sent');

    assert.equal(clampResendLimit(0), 1);
    assert.equal(clampResendLimit(500), 100);
    assert.equal(clampResendLimit('not-a-number'), 25);

    assert.equal(isValidSenderAddress('EduNex <support@edunex.pk>'), true);
    assert.equal(isValidSenderAddress('owner@edunex.pk'), true);
    assert.equal(isValidSenderAddress('Bad\r\nHeader <a@b.com>'), false);
    assert.equal(isValidSenderAddress('not-an-email'), false);

    assert.equal(extractEmailAddress('Support <Support@EduNex.pk>'), 'support@edunex.pk');

    const parsed = parseEmailAddressList('Alice@Example.com, Bob <bob@example.com>; alice@example.com, bad');
    assert.deepEqual(parsed.emails, ['alice@example.com', 'bob@example.com']);
    assert.deepEqual(parsed.invalid, ['bad']);
  });

  it('lists sent and received emails using the correct Resend endpoints', async () => {
    const calledUrls: string[] = [];
    const fetchMock: typeof fetch = async (input) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.includes('/emails/receiving')) {
        return mockJsonResponse({
          object: 'list',
          has_more: true,
          data: [
            {
              id: 'rcv_123456',
              from: 'parent@example.com',
              to: ['support@edunex.pk'],
              subject: 'Fee question',
              created_at: '2026-12-24T08:00:00.000Z',
            },
          ],
        });
      }
      return mockJsonResponse({
        object: 'list',
        has_more: false,
        data: [
          {
            id: 'snt_654321',
            from: 'EduNex <verify@edunex.pk>',
            to: ['admin@school.pk'],
            subject: 'Welcome to EduNex',
            created_at: '2026-12-24T07:00:00.000Z',
            last_event: 'delivered',
          },
        ],
      });
    };

    const env = { RESEND_API_KEY: 're_test_key_123' } as NodeJS.ProcessEnv;
    const received = await listResendEmails({
      box: 'received',
      limit: 20,
      env,
      fetchImpl: fetchMock,
    });
    assert.equal(received.ok, true);
    if (received.ok) {
      assert.equal(received.data.hasMore, true);
      assert.equal(received.data.items[0].from, 'parent@example.com');
    }

    const sent = await listResendEmails({
      box: 'sent',
      limit: 20,
      after: 'snt_000001',
      env,
      fetchImpl: fetchMock,
    });
    assert.equal(sent.ok, true);
    if (sent.ok) {
      assert.equal(sent.data.items[0].lastEvent, 'delivered');
    }

    assert.equal(calledUrls[0], 'https://api.resend.com/emails/receiving?limit=20');
    assert.equal(calledUrls[1], 'https://api.resend.com/emails?limit=20&after=snt_000001');
  });

  it('fetches email detail and surfaces restricted send-only key errors clearly', async () => {
    const env = { RESEND_API_KEY: 're_test_secret_abc' } as NodeJS.ProcessEnv;
    const detail = await getResendEmailDetail({
      box: 'received',
      id: 'rcv_123456',
      env,
      fetchImpl: async () =>
        mockJsonResponse({
          id: 'rcv_123456',
          from: 'parent@example.com',
          to: ['support@edunex.pk'],
          subject: 'Hello',
          text: 'Plain body',
          html: '<p>HTML body</p>',
          created_at: '2026-12-24T08:00:00.000Z',
          attachments: [
            { id: 'att_1', filename: 'receipt.pdf', content_type: 'application/pdf', size: 2048 },
          ],
          authentication: { spf: 'pass', dkim: 'pass' },
        }),
    });
    assert.equal(detail.ok, true);
    if (detail.ok) {
      assert.equal(detail.data.attachments.length, 1);
      assert.equal(detail.data.authentication?.spf, 'pass');
    }

    const restricted = await listResendEmails({
      box: 'sent',
      env,
      fetchImpl: async () =>
        mockJsonResponse(
          { message: 'This API key is restricted to only send emails (re_test_secret_abc)' },
          401,
        ),
    });
    assert.equal(restricted.ok, false);
    if (!restricted.ok) {
      assert.equal(restricted.code, 'RESEND_RESTRICTED_KEY');
      assert.ok(!restricted.error.includes('re_test_secret_abc'));
    }

    const badId = await getResendEmailDetail({ box: 'sent', id: '../../etc', env });
    assert.equal(badId.ok, false);
    if (!badId.ok) {
      assert.equal(badId.status, 400);
    }
  });

  it('sends escaped owner emails via Resend and blocks CRLF injection', async () => {
    let sentBody: Record<string, unknown> | null = null;
    const env = {
      RESEND_API_KEY: 're_test_send_key',
      RESEND_FROM_EMAIL: 'EduNex <verify@edunex.pk>',
    } as NodeJS.ProcessEnv;

    const badSubject = await sendOwnerEmailViaResend({
      to: 'school@example.com',
      subject: 'Hello\r\nBcc: evil@example.com',
      text: 'Body',
      env,
    });
    assert.equal(badSubject.ok, false);

    const res = await sendOwnerEmailViaResend({
      to: 'Principal <principal@school.pk>',
      cc: 'admin@school.pk',
      subject: 'Account Ready',
      text: 'Hello <script>alert(1)</script>\n\nWelcome!',
      inReplyTo: '<msg-1@example.com>',
      env,
      fetchImpl: async (_url, init) => {
        sentBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        return mockJsonResponse({ id: 'email_sent_999' });
      },
    });
    assert.equal(res.ok, true);
    assert.ok(sentBody);
    const body = sentBody as Record<string, unknown>;
    assert.deepEqual(body.to, ['principal@school.pk']);
    assert.deepEqual(body.cc, ['admin@school.pk']);
    assert.equal(body.from, 'EduNex <verify@edunex.pk>');
    assert.ok(String(body.html).includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(!String(body.html).includes('<script>'));
    assert.deepEqual(body.headers, {
      'In-Reply-To': '<msg-1@example.com>',
      References: '<msg-1@example.com>',
    });
  });

  it('resolves received email attachment download URLs securely and rejects non-HTTPS URLs', async () => {
    const env = { RESEND_API_KEY: 're_test_key_att' } as NodeJS.ProcessEnv;
    assert.equal(isValidHttpsUrl('https://cdn.resend.app/file.pdf'), true);
    assert.equal(isValidHttpsUrl('javascript:alert(1)'), false);
    assert.equal(isValidHttpsUrl('http://insecure.example.com/a'), false);

    const okAtt = await getResendReceivedAttachment({
      emailId: 'rcv_123456',
      attachmentId: 'att_789012',
      env,
      fetchImpl: async () =>
        mockJsonResponse({
          id: 'att_789012',
          filename: 'challan.pdf',
          content_type: 'application/pdf',
          size: 4096,
          download_url: 'https://cdn.resend.app/rcv_123456/challan.pdf?sig=abc',
          expires_at: '2026-12-24T12:00:00Z',
        }),
    });
    assert.equal(okAtt.ok, true);
    if (okAtt.ok) {
      assert.equal(okAtt.data.filename, 'challan.pdf');
      assert.ok(okAtt.data.downloadUrl.startsWith('https://'));
    }

    const badUrlAtt = await getResendReceivedAttachment({
      emailId: 'rcv_123456',
      attachmentId: 'att_789012',
      env,
      fetchImpl: async () =>
        mockJsonResponse({
          id: 'att_789012',
          download_url: 'javascript:alert(1)',
        }),
    });
    assert.equal(badUrlAtt.ok, false);
    if (!badUrlAtt.ok) {
      assert.equal(badUrlAtt.code, 'INVALID_DOWNLOAD_URL');
    }

    const restrictedByName = await listResendEmails({
      box: 'received',
      env,
      fetchImpl: async () =>
        mockJsonResponse({ name: 'restricted_api_key', message: 'Forbidden' }, 401),
    });
    assert.equal(restrictedByName.ok, false);
    if (!restrictedByName.ok) {
      assert.equal(restrictedByName.code, 'RESEND_RESTRICTED_KEY');
    }

    const validationErr = await sendOwnerEmailViaResend({
      to: 'someone@example.com',
      subject: 'Hello',
      text: 'Body',
      env,
      fetchImpl: async () =>
        mockJsonResponse(
          { name: 'validation_error', message: 'Domain is not verified.' },
          422,
        ),
    });
    assert.equal(validationErr.ok, false);
    if (!validationErr.ok) {
      assert.equal(validationErr.status, 400);
      assert.equal(validationErr.code, 'RESEND_VALIDATION_ERROR');
    }
  });
});
