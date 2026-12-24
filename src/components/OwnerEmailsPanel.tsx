import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  Inbox,
  Loader2,
  Mail,
  Paperclip,
  PenSquare,
  RefreshCw,
  Reply,
  Search,
  Send,
  ShieldCheck,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import {
  fetchServerPushStatus,
  registerWebPushSubscription,
  sendServerTestPush,
  unregisterWebPushSubscription,
} from '../services/notifications';

type EmailBox = 'received' | 'sent';
type EmailSubView = 'received' | 'sent' | 'compose' | 'alerts';

interface OwnerFcmTokenSummary {
  id: string;
  tokenMask: string;
  ownerEmail: string;
  platform: 'android' | 'web' | 'ios';
  deviceLabel: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  lastNotifiedAt: string | null;
  lastFailureCode: string | null;
}

interface ResendEmailSummary {
  id: string;
  box: EmailBox;
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  replyTo: string[];
  subject: string;
  createdAt: string;
  lastEvent: string | null;
  scheduledAt: string | null;
  messageId: string | null;
}

interface ResendEmailAttachmentMeta {
  id: string;
  filename: string;
  contentType: string;
  contentDisposition: string | null;
  size: number | null;
}

interface ResendEmailDetail extends ResendEmailSummary {
  html: string | null;
  text: string | null;
  headers: Record<string, string> | null;
  attachments: ResendEmailAttachmentMeta[];
  authentication: {
    spf?: string;
    dkim?: string;
    dmarc?: string;
  } | null;
}

interface ResendDomainSummary {
  id: string;
  name: string;
  status: string;
  region: string | null;
  capabilities: {
    sending?: string;
    receiving?: string;
  } | null;
}

interface OwnerEmailsPanelProps {
  token: string | null;
  embedded?: boolean;
}

function formatShortDate(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString('en-PK', { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString('en-PK', {
    day: 'numeric',
    month: 'short',
    year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}

function formatFullDateTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-PK', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatFileSize(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function eventBadgeClasses(event: string | null): string {
  const v = (event || '').toLowerCase();
  if (v === 'delivered' || v === 'opened' || v === 'clicked') {
    return 'bg-emerald-50 text-[#1B4332] border-emerald-200';
  }
  if (v === 'bounced' || v === 'complained' || v === 'failed' || v === 'canceled') {
    return 'bg-red-50 text-red-800 border-red-200';
  }
  if (v === 'delivery_delayed' || v === 'queued' || v === 'scheduled') {
    return 'bg-amber-50 text-amber-800 border-amber-200';
  }
  return 'bg-[#F3EFE6] text-[#526071] border-[#E5DFD3]';
}

function buildSandboxedEmailSrcDoc(rawHtml: string): string {
  // Inject a strict Content-Security-Policy inside the sandboxed iframe so
  // external tracking scripts/forms/frames cannot execute inside the email viewer.
  const csp =
    "default-src 'none'; img-src https: data: cid:; style-src 'unsafe-inline'; font-src https: data:;";
  const baseStyle =
    '<style>html,body{margin:0;padding:16px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#1E293B;font-size:14px;line-height:1.55;word-wrap:break-word;background:#FFFFFF;}img{max-width:100%;height:auto;}a{color:#1B4332;}</style>';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"/><meta http-equiv="Content-Security-Policy" content="${csp}"/>${baseStyle}</head><body>${rawHtml}</body></html>`;
}

function extractEmailOnly(formatted: string): string {
  const m = /<\s*([^\s<>@]+@[^\s<>@]+\.[^\s<>@]{2,})\s*>/.exec(formatted || '');
  return (m ? m[1] : formatted || '').trim();
}

function htmlToPlainTextQuote(html: string): string {
  if (!html) return '';
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script,style,noscript').forEach((el) => el.remove());
    return (doc.body?.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
  }
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function mergeUniqueEmails(
  existing: ResendEmailSummary[],
  incoming: ResendEmailSummary[],
): ResendEmailSummary[] {
  const seen = new Set<string>();
  const out: ResendEmailSummary[] = [];
  for (const item of existing) {
    if (!item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  for (const item of incoming) {
    if (!item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

export const OwnerEmailsPanel: React.FC<OwnerEmailsPanelProps> = ({
  token,
  embedded = false,
}) => {
  const [subView, setSubView] = useState<EmailSubView>('received');
  const [statusLoading, setStatusLoading] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [defaultFrom, setDefaultFrom] = useState('EduNex <verify@edunex.pk>');
  const [domains, setDomains] = useState<ResendDomainSummary[]>([]);
  const [domainsError, setDomainsError] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  // Box lists
  const [receivedItems, setReceivedItems] = useState<ResendEmailSummary[]>([]);
  const [sentItems, setSentItems] = useState<ResendEmailSummary[]>([]);
  const [receivedHasMore, setReceivedHasMore] = useState(false);
  const [sentHasMore, setSentHasMore] = useState(false);
  const [loadingBox, setLoadingBox] = useState<EmailBox | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [boxErrors, setBoxErrors] = useState<Partial<Record<EmailBox, string>>>({});
  const [search, setSearch] = useState('');

  // Selected email detail
  const [selectedSummary, setSelectedSummary] = useState<ResendEmailSummary | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<ResendEmailDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [renderMode, setRenderMode] = useState<'text' | 'html'>('text');

  // Received attachment download links (keyed by `${emailId}:${attachmentId}`)
  const [attachmentLinks, setAttachmentLinks] = useState<Record<string, string>>({});
  const [loadingAttachmentKey, setLoadingAttachmentKey] = useState<string | null>(null);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);

  // Stale-response sequence guards
  const detailSeqRef = useRef(0);
  const boxSeqRef = useRef<Record<EmailBox, number>>({ received: 0, sent: 0 });

  // Compose state
  const [fromAddr, setFromAddr] = useState('');
  const [toAddr, setToAddr] = useState('');
  const [ccAddr, setCcAddr] = useState('');
  const [bccAddr, setBccAddr] = useState('');
  const [replyToAddr, setReplyToAddr] = useState('');
  const [inReplyToHeader, setInReplyToHeader] = useState<string | null>(null);
  const [showCcBcc, setShowCcBcc] = useState(false);
  const [subject, setSubject] = useState('');
  const [bodyText, setBodyText] = useState('');
  const [useBrandedTemplate, setUseBrandedTemplate] = useState(true);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sendSuccess, setSendSuccess] = useState<string | null>(null);

  // Webhook & FCM Alert state
  const [fcmLoading, setFcmLoading] = useState(false);
  const [fcmError, setFcmError] = useState<string | null>(null);
  const [fcmSuccess, setFcmSuccess] = useState<string | null>(null);
  const [webhookConfigured, setWebhookConfigured] = useState(false);
  const [messagingReady, setMessagingReady] = useState(false);
  const [storageMode, setStorageMode] = useState<'r2' | 'firestore' | 'local' | null>(null);
  const [r2Healthy, setR2Healthy] = useState<boolean | null>(null);
  const [lastCloudError, setLastCloudError] = useState<string | null>(null);
  const [webPushConfigured, setWebPushConfigured] = useState(false);
  const [webPushPublicKey, setWebPushPublicKey] = useState('');
  const [webPushCount, setWebPushCount] = useState(0);
  const [currentDeviceSubscribed, setCurrentDeviceSubscribed] = useState(false);
  const [enablingWebPush, setEnablingWebPush] = useState(false);
  const [testingWebPush, setTestingWebPush] = useState(false);
  const [disablingWebPush, setDisablingWebPush] = useState(false);
  const [fcmTokens, setFcmTokens] = useState<OwnerFcmTokenSummary[]>([]);
  const [fcmTokenInput, setFcmTokenInput] = useState('');
  const [fcmPlatform, setFcmPlatform] = useState<'android' | 'web' | 'ios'>('android');
  const [fcmDeviceLabel, setFcmDeviceLabel] = useState('');
  const [savingFcmToken, setSavingFcmToken] = useState(false);
  const [removingFcmId, setRemovingFcmId] = useState<string | null>(null);
  const [webhookCopied, setWebhookCopied] = useState(false);

  const authHeaders = useMemo<Record<string, string>>(() => {
    const h: Record<string, string> = {};
    if (token) h.Authorization = `Bearer ${token}`;
    return h;
  }, [token]);

  const loadStatus = useCallback(async (): Promise<boolean> => {
    setStatusLoading(true);
    setDomainsError(null);
    setStatusError(null);
    try {
      const res = await fetch('/api/super-admin/emails/status', { headers: authHeaders });
      const data = (await res.json().catch(() => ({}))) as {
        configured?: boolean;
        defaultFrom?: string;
        domains?: ResendDomainSummary[];
        domainsError?: string | null;
        error?: string;
      };
      if (res.ok) {
        const isConfigured = Boolean(data.configured);
        setConfigured(isConfigured);
        if (data.defaultFrom) {
          setDefaultFrom(data.defaultFrom);
          setFromAddr((prev) => prev || data.defaultFrom || '');
        }
        if (Array.isArray(data.domains)) {
          setDomains(data.domains);
        }
        if (data.domainsError) {
          setDomainsError(data.domainsError);
        }
        return isConfigured;
      }
      setStatusError(data.error || 'Could not check Resend email status. Please try again.');
      return false;
    } catch {
      setStatusError('Network error while contacting the email service. Please try again.');
      return false;
    } finally {
      setStatusLoading(false);
    }
  }, [authHeaders]);

  const loadBox = useCallback(
    async (box: EmailBox, options?: { after?: string; append?: boolean }) => {
      const seq = ++boxSeqRef.current[box];
      if (options?.append) {
        setLoadingMore(true);
      } else {
        setLoadingBox(box);
      }
      setBoxErrors((prev) => ({ ...prev, [box]: undefined }));
      try {
        const qs = new URLSearchParams({ box, limit: '25' });
        if (options?.after) qs.set('after', options.after);
        const res = await fetch(`/api/super-admin/emails?${qs.toString()}`, {
          headers: authHeaders,
        });
        const data = (await res.json().catch(() => ({}))) as {
          items?: ResendEmailSummary[];
          hasMore?: boolean;
          error?: string;
        };
        if (seq !== boxSeqRef.current[box]) return;
        if (!res.ok) {
          throw new Error(data.error || `Could not load ${box} emails.`);
        }
        const incoming = Array.isArray(data.items) ? data.items : [];
        if (box === 'received') {
          setReceivedItems((prev) =>
            options?.append ? mergeUniqueEmails(prev, incoming) : incoming,
          );
          setReceivedHasMore(Boolean(data.hasMore));
        } else {
          setSentItems((prev) =>
            options?.append ? mergeUniqueEmails(prev, incoming) : incoming,
          );
          setSentHasMore(Boolean(data.hasMore));
        }
      } catch (err) {
        if (seq !== boxSeqRef.current[box]) return;
        setBoxErrors((prev) => ({
          ...prev,
          [box]: err instanceof Error ? err.message : `Unable to load ${box} emails.`,
        }));
      } finally {
        if (seq === boxSeqRef.current[box]) {
          setLoadingBox((curr) => (curr === box ? null : curr));
          setLoadingMore(false);
        }
      }
    },
    [authHeaders],
  );

  useEffect(() => {
    let active = true;
    (async () => {
      const isConfigured = await loadStatus();
      if (!active || !isConfigured) return;
      void loadBox('received');
      void loadBox('sent');
    })();
    return () => {
      active = false;
    };
  }, [loadStatus, loadBox]);

  const loadFcmStatus = useCallback(async () => {
    setFcmLoading(true);
    setFcmError(null);
    try {
      const res = await fetch('/api/super-admin/emails/fcm-status', { headers: authHeaders });
      const data = (await res.json().catch(() => ({}))) as {
        webhookConfigured?: boolean;
        messagingReady?: boolean;
        storageMode?: 'r2' | 'firestore' | 'local';
        r2Healthy?: boolean | null;
        lastCloudError?: string | null;
        webPushConfigured?: boolean;
        webPushPublicKey?: string;
        webPushCount?: number;
        tokens?: OwnerFcmTokenSummary[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Could not load FCM push status.');
      }
      setWebhookConfigured(Boolean(data.webhookConfigured));
      setMessagingReady(Boolean(data.messagingReady));
      setStorageMode(data.storageMode || null);
      setR2Healthy(typeof data.r2Healthy === 'boolean' ? data.r2Healthy : null);
      setLastCloudError(typeof data.lastCloudError === 'string' ? data.lastCloudError : null);
      setWebPushConfigured(Boolean(data.webPushConfigured));
      setWebPushPublicKey(typeof data.webPushPublicKey === 'string' ? data.webPushPublicKey : '');
      setWebPushCount(typeof data.webPushCount === 'number' ? data.webPushCount : 0);
      setFcmTokens(Array.isArray(data.tokens) ? data.tokens : []);
      if (token) {
        const pushStatus = await fetchServerPushStatus(token, 'owner');
        if (pushStatus) {
          setCurrentDeviceSubscribed(Boolean(pushStatus.currentDeviceSubscribed));
        }
      }
    } catch (err) {
      setFcmError(err instanceof Error ? err.message : 'Unable to load FCM push status.');
    } finally {
      setFcmLoading(false);
    }
  }, [authHeaders, token]);

  const handleEnableOwnerWebPush = async () => {
    setFcmError(null);
    setFcmSuccess(null);
    if (!token) {
      setFcmError('Please sign in again to enable browser alerts.');
      return;
    }
    if (!webPushConfigured || !webPushPublicKey) {
      setFcmError('Web Push VAPID keys are not configured on the server.');
      return;
    }
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setFcmError('Browser notifications are not supported on this device.');
      return;
    }
    setEnablingWebPush(true);
    try {
      const perm =
        Notification.permission === 'granted'
          ? 'granted'
          : await Notification.requestPermission();
      if (perm !== 'granted') {
        setFcmError('Notification permission was blocked by the browser.');
        return;
      }
      const res = await registerWebPushSubscription(token, webPushPublicKey, { scope: 'owner' });
      if (!res.subscribed) {
        setFcmError(res.reason || 'Could not enable browser email alerts.');
        return;
      }
      setCurrentDeviceSubscribed(true);
      setFcmSuccess('This browser is now subscribed to receive new-email push alerts.');
      await loadFcmStatus();
    } catch (err) {
      setFcmError(err instanceof Error ? err.message : 'Could not enable browser email alerts.');
    } finally {
      setEnablingWebPush(false);
    }
  };

  const handleTestOwnerWebPush = async () => {
    if (!token) return;
    setFcmError(null);
    setFcmSuccess(null);
    setTestingWebPush(true);
    try {
      const result = await sendServerTestPush(
        token,
        {
          title: 'EduNex Owner Email Alert Test',
          body: 'Browser push alerts are working for incoming Resend emails.',
        },
        'owner'
      );
      if (!result.ok) {
        setFcmError(result.error || 'Could not send test push alert.');
        return;
      }
      setFcmSuccess(`Test alert sent to ${result.sent} subscribed browser${result.sent === 1 ? '' : 's'}.`);
    } finally {
      setTestingWebPush(false);
    }
  };

  const handleDisableOwnerWebPush = async () => {
    if (!token) return;
    setFcmError(null);
    setFcmSuccess(null);
    setDisablingWebPush(true);
    try {
      await unregisterWebPushSubscription(token, 'owner');
      setCurrentDeviceSubscribed(false);
      setFcmSuccess('Browser alerts disabled on this device.');
      await loadFcmStatus();
    } finally {
      setDisablingWebPush(false);
    }
  };

  useEffect(() => {
    void loadFcmStatus();
  }, [loadFcmStatus]);

  const handleRegisterFcmToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setFcmError(null);
    setFcmSuccess(null);
    const trimmed = fcmTokenInput.trim();
    if (trimmed.length < 20) {
      setFcmError('Enter a valid FCM device registration token.');
      return;
    }
    setSavingFcmToken(true);
    try {
      const res = await fetch('/api/super-admin/emails/fcm-token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({
          token: trimmed,
          platform: fcmPlatform,
          deviceLabel: fcmDeviceLabel.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Could not save FCM device token.');
      }
      setFcmTokenInput('');
      setFcmDeviceLabel('');
      setFcmSuccess('Active owner FCM device token saved for new-email push alerts.');
      await loadFcmStatus();
    } catch (err) {
      setFcmError(err instanceof Error ? err.message : 'Failed to save FCM device token.');
    } finally {
      setSavingFcmToken(false);
    }
  };

  const handleRemoveFcmToken = async (id: string) => {
    setFcmError(null);
    setFcmSuccess(null);
    setRemovingFcmId(id);
    try {
      const res = await fetch(`/api/super-admin/emails/fcm-token/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: authHeaders,
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Could not remove FCM device token.');
      }
      setFcmTokens((prev) => prev.filter((item) => item.id !== id));
      setFcmSuccess('FCM device token removed.');
    } catch (err) {
      setFcmError(err instanceof Error ? err.message : 'Failed to remove FCM device token.');
    } finally {
      setRemovingFcmId(null);
    }
  };

  const openEmailDetail = useCallback(
    async (item: ResendEmailSummary) => {
      const seq = ++detailSeqRef.current;
      setSelectedSummary(item);
      setSelectedDetail(null);
      setDetailError(null);
      setAttachmentError(null);
      setLoadingDetail(true);
      setRenderMode('text');
      try {
        const res = await fetch(
          `/api/super-admin/emails/${item.box}/${encodeURIComponent(item.id)}`,
          { headers: authHeaders },
        );
        const data = (await res.json().catch(() => ({}))) as {
          email?: ResendEmailDetail;
          error?: string;
        };
        if (seq !== detailSeqRef.current) return;
        if (!res.ok || !data.email) {
          throw new Error(data.error || 'Could not load message details.');
        }
        setSelectedDetail(data.email);
        // Auto-select HTML view only when plain text body is absent
        if (!data.email.text && data.email.html) {
          setRenderMode('html');
        }
      } catch (err) {
        if (seq !== detailSeqRef.current) return;
        setDetailError(err instanceof Error ? err.message : 'Unable to fetch email.');
      } finally {
        if (seq === detailSeqRef.current) {
          setLoadingDetail(false);
        }
      }
    },
    [authHeaders],
  );

  const handleFetchAttachmentLink = async (emailId: string, att: ResendEmailAttachmentMeta) => {
    const key = `${emailId}:${att.id}`;
    setAttachmentError(null);
    setLoadingAttachmentKey(key);
    try {
      const res = await fetch(
        `/api/super-admin/emails/received/${encodeURIComponent(emailId)}/attachments/${encodeURIComponent(att.id)}`,
        { headers: authHeaders },
      );
      const data = (await res.json().catch(() => ({}))) as {
        attachment?: { downloadUrl?: string };
        error?: string;
      };
      if (!res.ok || !data.attachment?.downloadUrl) {
        throw new Error(data.error || 'Could not fetch attachment download link.');
      }
      const url = data.attachment.downloadUrl;
      if (!url.startsWith('https://')) {
        throw new Error('Blocked non-HTTPS attachment download link.');
      }
      setAttachmentLinks((prev) => ({ ...prev, [key]: url }));
    } catch (err) {
      setAttachmentError(
        err instanceof Error ? err.message : 'Unable to load attachment link.',
      );
    } finally {
      setLoadingAttachmentKey((curr) => (curr === key ? null : curr));
    }
  };

  const handleReply = (detail: ResendEmailDetail) => {
    const replyTarget =
      detail.box === 'received'
        ? detail.replyTo[0] || detail.from
        : detail.to[0] || '';
    const nextSubject = detail.subject.toLowerCase().startsWith('re:')
      ? detail.subject
      : `Re: ${detail.subject}`;
    const rawText = (detail.text || '').trim() || htmlToPlainTextQuote(detail.html || '');
    const excerptSource = rawText.slice(0, 1200);
    const quoted = excerptSource
      ? `\n\n--- On ${formatFullDateTime(detail.createdAt)}, ${detail.from} wrote:\n${excerptSource
          .split('\n')
          .map((l) => `> ${l}`)
          .join('\n')}`
      : '';

    // Match sender address to the verified domain that received the original email
    if (detail.box === 'received' && detail.to.length > 0) {
      const verifiedDomainNames = new Set(
        domains
          .filter((d) => d.status.toLowerCase() === 'verified')
          .map((d) => d.name.toLowerCase()),
      );
      const defaultDomain = extractEmailOnly(defaultFrom).split('@')[1]?.toLowerCase() || '';
      if (defaultDomain) verifiedDomainNames.add(defaultDomain);
      const matchedTo = detail.to
        .map((addr) => extractEmailOnly(addr).toLowerCase())
        .find((addr) => {
          const dom = addr.split('@')[1];
          return Boolean(dom && verifiedDomainNames.has(dom));
        });
      if (matchedTo) {
        setFromAddr(`EduNex <${matchedTo}>`);
      }
    }

    setToAddr(extractEmailOnly(replyTarget));
    setCcAddr('');
    setBccAddr('');
    setShowCcBcc(false);
    setSubject(nextSubject);
    setBodyText(quoted);
    setInReplyToHeader(detail.messageId || null);
    setSendError(null);
    setSendSuccess(null);
    setSubView('compose');
  };

  const handleSendEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendError(null);
    setSendSuccess(null);
    setSending(true);
    try {
      const res = await fetch('/api/super-admin/emails/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({
          from: fromAddr.trim() || defaultFrom,
          to: toAddr,
          cc: ccAddr,
          bcc: bccAddr,
          replyTo: replyToAddr,
          subject,
          text: bodyText,
          inReplyTo: inReplyToHeader,
          useBrandedTemplate,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        email?: { id: string; to: string[]; subject: string };
        error?: string;
      };
      if (!res.ok || !data.email) {
        throw new Error(data.error || 'Could not send email.');
      }
      setSendSuccess(`Email sent to ${data.email.to.join(', ')}.`);
      setToAddr('');
      setCcAddr('');
      setBccAddr('');
      setReplyToAddr('');
      setSubject('');
      setBodyText('');
      setInReplyToHeader(null);
      setShowCcBcc(false);
      // Refresh Sent mailbox so the newly sent message appears
      void loadBox('sent');
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Unable to send email.');
    } finally {
      setSending(false);
    }
  };

  const activeBox: EmailBox = subView === 'sent' ? 'sent' : 'received';
  const activeItems = activeBox === 'received' ? receivedItems : sentItems;
  const activeHasMore = activeBox === 'received' ? receivedHasMore : sentHasMore;
  const activeError = boxErrors[activeBox];
  const isBoxLoading = loadingBox === activeBox;

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return activeItems;
    return activeItems.filter(
      (item) =>
        item.subject.toLowerCase().includes(q) ||
        item.from.toLowerCase().includes(q) ||
        item.to.some((addr) => addr.toLowerCase().includes(q)) ||
        (item.lastEvent || '').toLowerCase().includes(q),
    );
  }, [activeItems, search]);

  const senderSuggestions = useMemo(() => {
    const list: string[] = [defaultFrom];
    for (const d of domains) {
      if (d.status.toLowerCase() === 'verified') {
        const support = `EduNex <support@${d.name}>`;
        const hello = `EduNex <hello@${d.name}>`;
        if (!list.includes(support)) list.push(support);
        if (!list.includes(hello)) list.push(hello);
      }
    }
    return list;
  }, [defaultFrom, domains]);

  const handleRefreshActive = async () => {
    if (subView === 'alerts') {
      await loadFcmStatus();
      return;
    }
    const isConfigured = await loadStatus();
    if (!isConfigured) return;
    if (subView === 'compose') {
      void loadBox('received');
      void loadBox('sent');
    } else {
      void loadBox(activeBox);
    }
  };

  return (
    <div className="space-y-4">
      {!embedded && (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Mail className="w-5 h-5 text-[#1B4332]" />
              <h2 className="font-display text-2xl font-semibold text-[#1E293B]">
                Emails
              </h2>
            </div>
            <p className="text-sm text-[#526071] mt-0.5">
              Send emails and inspect sent &amp; received messages via Resend.
            </p>
          </div>
          <button
            type="button"
            onClick={handleRefreshActive}
            disabled={loadingBox !== null || statusLoading}
            className="whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] min-h-[40px]"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loadingBox !== null ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
        </div>
      )}

      {!statusLoading && statusError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 flex items-center justify-between gap-2">
          <span className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <span>{statusError}</span>
          </span>
          <button
            type="button"
            onClick={() => void handleRefreshActive()}
            className="font-semibold underline whitespace-nowrap text-[#1B4332]"
          >
            Retry
          </button>
        </div>
      )}

      {!statusLoading && !statusError && !configured && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-xs text-amber-950 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-semibold">Resend API key is not configured yet</div>
            <p className="text-amber-900">
              Set <code className="font-mono bg-amber-100 px-1 py-0.5 rounded">RESEND_API_KEY</code>{' '}
              (with Full Access to read Inbox and Sent emails) and optionally{' '}
              <code className="font-mono bg-amber-100 px-1 py-0.5 rounded">RESEND_FROM_EMAIL</code>{' '}
              in your server environment variables.
            </p>
          </div>
        </div>
      )}

      {!statusLoading && !statusError && configured && domainsError && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <p className="leading-relaxed">{domainsError}</p>
        </div>
      )}

      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center rounded-xl bg-[#F3EFE6] p-1 gap-0.5">
          <button
            type="button"
            onClick={() => {
              setSubView('received');
              setSelectedSummary(null);
              setSelectedDetail(null);
              setDetailError(null);
            }}
            className={`whitespace-nowrap inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors min-h-[38px] ${
              subView === 'received'
                ? 'bg-white text-[#1E293B] border border-[#E5DFD3]'
                : 'text-[#526071] hover:text-[#1E293B]'
            }`}
          >
            <Inbox className="w-3.5 h-3.5" />
            <span>Inbox ({receivedItems.length})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSubView('sent');
              setSelectedSummary(null);
              setSelectedDetail(null);
              setDetailError(null);
            }}
            className={`whitespace-nowrap inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors min-h-[38px] ${
              subView === 'sent'
                ? 'bg-white text-[#1E293B] border border-[#E5DFD3]'
                : 'text-[#526071] hover:text-[#1E293B]'
            }`}
          >
            <Send className="w-3.5 h-3.5" />
            <span>Sent ({sentItems.length})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSubView('compose');
              setSendError(null);
              setSendSuccess(null);
            }}
            className={`whitespace-nowrap inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors min-h-[38px] ${
              subView === 'compose'
                ? 'bg-[#1B4332] text-[#FAF8F4]'
                : 'text-[#1B4332] hover:bg-white/60'
            }`}
          >
            <PenSquare className="w-3.5 h-3.5" />
            <span>Compose</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSubView('alerts');
              setFcmError(null);
              setFcmSuccess(null);
              void loadFcmStatus();
            }}
            className={`whitespace-nowrap inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors min-h-[38px] ${
              subView === 'alerts'
                ? 'bg-white text-[#1E293B] border border-[#E5DFD3]'
                : 'text-[#526071] hover:text-[#1E293B]'
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            <span>
              Alerts ({fcmTokens.filter((t) => t.active).length})
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {subView !== 'compose' && subView !== 'alerts' && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#526071] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search subject, sender, recipient..."
                className="pl-8 pr-3 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs text-[#1E293B] w-60 max-w-full min-h-[40px]"
              />
            </div>
          )}
          {embedded && (
            <button
              type="button"
              onClick={handleRefreshActive}
              disabled={loadingBox !== null || statusLoading || fcmLoading}
              className="whitespace-nowrap inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3 py-2 text-xs font-semibold text-[#1E293B] min-h-[40px] disabled:opacity-60"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loadingBox !== null || statusLoading || fcmLoading ? 'animate-spin' : ''}`}
              />
              <span>Refresh</span>
            </button>
          )}
        </div>
      </div>

      {/* FCM Webhook Alerts View */}
      {subView === 'alerts' ? (
        <div className="space-y-4 max-w-3xl">
          <div className="rounded-xl border border-[#E5DFD3] bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[#E5DFD3]">
              <div>
                <h3 className="font-display text-base font-semibold text-[#1E293B]">
                  Email FCM Push Alerts
                </h3>
                <p className="text-xs text-[#526071]">
                  Pushes FCM alerts to every active owner device for <code className="font-mono">email.received</code>, <code className="font-mono">email.bounced</code>, <code className="font-mono">email.complained</code>, <code className="font-mono">email.failed</code>, and <code className="font-mono">email.delivery_delayed</code>. Other selected Resend events are acknowledged safely without spamming alerts.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                <span
                  className={`rounded-lg border px-2.5 py-1 ${
                    webhookConfigured
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-amber-200 bg-amber-50 text-amber-800'
                  }`}
                >
                  {webhookConfigured ? 'Webhook secret set' : 'Secret missing'}
                </span>
                <span
                  className={`rounded-lg border px-2.5 py-1 ${
                    messagingReady
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-amber-200 bg-amber-50 text-amber-800'
                  }`}
                >
                  {messagingReady ? 'FCM ready' : 'FCM unavailable'}
                </span>
                {storageMode && (
                  <span
                    className={`rounded-lg border px-2.5 py-1 ${
                      storageMode === 'local' || (storageMode === 'r2' && r2Healthy === false)
                        ? 'border-amber-200 bg-amber-50 text-amber-800'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    }`}
                  >
                    {storageMode === 'r2'
                      ? r2Healthy === false
                        ? 'R2 unreachable'
                        : 'R2 storage'
                      : storageMode === 'firestore'
                      ? 'Firestore storage'
                      : 'Local temp only'}
                  </span>
                )}
              </div>
            </div>

            {storageMode === 'local' && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                Owner alert tokens are currently falling back to local temporary storage. Configure Cloudflare R2 (<code className="font-mono">R2_URL</code> + <code className="font-mono">R2_SYNC_TOKEN</code>) so tokens persist across server restarts.
              </div>
            )}

            {lastCloudError && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                Last storage warning: {lastCloudError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-4 py-3">
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-[#1E293B]">
                  Browser Web Push Alerts ({webPushCount} subscribed{currentDeviceSubscribed ? ' · active here' : ''})
                </div>
                <div className="text-[11px] text-[#526071]">
                  {webPushConfigured
                    ? currentDeviceSubscribed
                      ? 'This browser is subscribed for Resend email alerts. Send a test notification anytime.'
                      : 'Receive Resend email alerts directly in this browser. Once browser notification permission is allowed, EduNex automatically saves and re-saves this device.'
                    : 'Set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY on the server to enable browser email alerts.'}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {webPushCount > 0 && webPushConfigured && (
                  <button
                    type="button"
                    onClick={() => void handleTestOwnerWebPush()}
                    disabled={testingWebPush}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3 py-2 text-xs font-semibold text-[#1E293B] disabled:opacity-50 min-h-[38px]"
                  >
                    {testingWebPush ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Bell className="w-3.5 h-3.5" />}
                    <span>{testingWebPush ? 'Sending...' : 'Test'}</span>
                  </button>
                )}
                {currentDeviceSubscribed ? (
                  <button
                    type="button"
                    onClick={() => void handleDisableOwnerWebPush()}
                    disabled={disablingWebPush}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-red-50 hover:text-red-700 hover:border-red-200 px-3 py-2 text-xs font-semibold text-[#526071] disabled:opacity-50 min-h-[38px]"
                  >
                    {disablingWebPush ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                    <span>{disablingWebPush ? 'Removing...' : 'Disable'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleEnableOwnerWebPush()}
                    disabled={enablingWebPush || !webPushConfigured}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-3.5 py-2 text-xs font-semibold text-[#FAF8F4] disabled:opacity-50 min-h-[38px]"
                  >
                    {enablingWebPush ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Enabling...</span>
                      </>
                    ) : (
                      <>
                        <Bell className="w-3.5 h-3.5" />
                        <span>Enable Browser Alerts</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-[#526071]">
                Resend Webhook Endpoint URL
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <code className="flex-1 min-w-[220px] rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-xs font-mono text-[#1E293B] break-all">
                  {typeof window !== 'undefined'
                    ? `${window.location.origin}/api/webhooks/resend`
                    : '/api/webhooks/resend'}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    const url =
                      typeof window !== 'undefined'
                        ? `${window.location.origin}/api/webhooks/resend`
                        : '/api/webhooks/resend';
                    void navigator.clipboard?.writeText(url).then(() => {
                      setWebhookCopied(true);
                      window.setTimeout(() => setWebhookCopied(false), 1800);
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3.5 py-2.5 text-xs font-semibold text-[#1E293B] min-h-[40px]"
                >
                  {webhookCopied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{webhookCopied ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              {!webhookConfigured && (
                <p className="text-[11px] text-amber-800 pt-1">
                  Add <code className="font-mono bg-amber-50 px-1 py-0.5 rounded">RESEND_WEBHOOK_SECRET</code> (signing secret from Resend Webhooks, starting with <code className="font-mono">whsec_</code>). You can select multiple events such as <code className="font-mono">email.received</code> and <code className="font-mono">email.bounced</code> on the same webhook.
                </p>
              )}
            </div>
          </div>

          {fcmError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{fcmError}</span>
            </div>
          )}

          {fcmSuccess && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <span>{fcmSuccess}</span>
            </div>
          )}

          <form
            onSubmit={(e) => void handleRegisterFcmToken(e)}
            className="rounded-xl border border-[#E5DFD3] bg-white p-5 space-y-3"
          >
            <h4 className="font-display text-sm font-semibold text-[#1E293B]">
              Register Active Owner FCM Token
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-[#526071] mb-1">
                  Device Label (optional)
                </label>
                <input
                  type="text"
                  value={fcmDeviceLabel}
                  onChange={(e) => setFcmDeviceLabel(e.target.value)}
                  maxLength={60}
                  placeholder="e.g. Owner Pixel Phone"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs text-[#1E293B] min-h-[40px]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-[#526071] mb-1">
                  Platform
                </label>
                <select
                  value={fcmPlatform}
                  onChange={(e) =>
                    setFcmPlatform(
                      e.target.value === 'web' || e.target.value === 'ios'
                        ? e.target.value
                        : 'android',
                    )
                  }
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs text-[#1E293B] min-h-[40px]"
                >
                  <option value="android">Android</option>
                  <option value="web">Web</option>
                  <option value="ios">iOS</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-[#526071] mb-1">
                FCM Registration Token
              </label>
              <textarea
                value={fcmTokenInput}
                onChange={(e) => setFcmTokenInput(e.target.value)}
                rows={2}
                placeholder="Paste the active Firebase Cloud Messaging token for this owner device..."
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-mono text-[#1E293B]"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingFcmToken}
                className="inline-flex items-center gap-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] disabled:opacity-50 min-h-[40px]"
              >
                {savingFcmToken ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>Save Active Token</span>
                  </>
                )}
              </button>
            </div>
          </form>

          <div className="rounded-xl border border-[#E5DFD3] bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E5DFD3] bg-[#FAF8F4] flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#526071]">
                Registered Owner Devices
              </span>
              <span className="text-[11px] font-mono text-[#526071]">
                {fcmTokens.filter((t) => t.active).length} active / {fcmTokens.length} total
              </span>
            </div>
            {fcmLoading && fcmTokens.length === 0 ? (
              <div className="p-8 flex items-center justify-center gap-2 text-xs text-[#526071]">
                <Loader2 className="w-4 h-4 animate-spin text-[#1B4332]" />
                <span>Loading devices...</span>
              </div>
            ) : fcmTokens.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#526071]">
                No owner FCM tokens registered yet. Add an active device token above to receive push alerts when new emails arrive.
              </div>
            ) : (
              <div className="divide-y divide-[#E5DFD3]">
                {fcmTokens.map((item) => (
                  <div
                    key={item.id}
                    className="px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#1E293B]">
                        <Smartphone className="w-3.5 h-3.5 text-[#1B4332] shrink-0" />
                        <span>{item.deviceLabel}</span>
                        <span className="text-[10px] font-mono uppercase text-[#526071] border border-[#E5DFD3] rounded px-1.5 py-0.5">
                          {item.platform}
                        </span>
                        <span
                          className={`text-[10px] font-semibold rounded px-1.5 py-0.5 ${
                            item.active
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-slate-100 text-slate-600 border border-slate-200'
                          }`}
                        >
                          {item.active ? 'Active' : 'Inactive'}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#526071] font-mono">
                        Token {item.tokenMask}
                        {item.lastNotifiedAt ? ` · Last alert ${formatShortDate(item.lastNotifiedAt)}` : ''}
                        {!item.active && item.lastFailureCode ? ` · ${item.lastFailureCode}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={removingFcmId === item.id}
                      onClick={() => void handleRemoveFcmToken(item.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white hover:bg-red-50 px-2.5 py-1.5 text-[11px] font-semibold text-red-700 disabled:opacity-50"
                    >
                      {removingFcmId === item.id ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Trash2 className="w-3 h-3" />
                      )}
                      <span>Remove</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : subView === 'compose' ? (
        <form
          onSubmit={(e) => void handleSendEmail(e)}
          className="rounded-xl border border-[#E5DFD3] bg-white p-5 space-y-4 max-w-3xl"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E5DFD3]">
            <div>
              <h3 className="font-display text-base font-semibold text-[#1E293B]">
                Compose Email
              </h3>
              <p className="text-xs text-[#526071]">
                Send directly through Resend from your verified sender address.
              </p>
            </div>
            {domains.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#526071]">
                <ShieldCheck className="w-3.5 h-3.5 text-[#1B4332]" />
                <span>
                  {domains.filter((d) => d.status.toLowerCase() === 'verified').length} verified
                  domain(s)
                  {domains.some(
                    (d) => d.capabilities?.receiving?.toLowerCase() === 'enabled',
                  )
                    ? ' · Receiving enabled'
                    : ''}
                </span>
              </div>
            )}
          </div>

          {inReplyToHeader && (
            <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2 text-[11px] text-[#526071] flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <Reply className="w-3.5 h-3.5 text-[#1B4332] shrink-0" />
                <span className="truncate">Replying in existing email thread</span>
              </span>
              <button
                type="button"
                onClick={() => setInReplyToHeader(null)}
                className="font-semibold text-[#1B4332] hover:underline shrink-0"
              >
                Send as new
              </button>
            </div>
          )}

          {sendError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{sendError}</span>
            </div>
          )}

          {sendSuccess && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-950 flex items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#1B4332] shrink-0" />
                <span>{sendSuccess}</span>
              </span>
              <button
                type="button"
                onClick={() => setSubView('sent')}
                className="font-semibold underline text-[#1B4332] whitespace-nowrap"
              >
                View Sent
              </button>
            </div>
          )}

          <div className="space-y-3">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-[#526071] mb-1">
                From
              </label>
              <input
                type="text"
                value={fromAddr}
                onChange={(e) => setFromAddr(e.target.value)}
                placeholder={defaultFrom}
                list="resend-sender-suggestions"
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-xs text-[#1E293B] focus:outline-none focus:border-[#1B4332]"
              />
              <datalist id="resend-sender-suggestions">
                {senderSuggestions.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-semibold uppercase tracking-wide text-[#526071]">
                  To
                </label>
                <button
                  type="button"
                  onClick={() => setShowCcBcc((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1B4332] hover:underline"
                >
                  <span>Cc / Bcc / Reply-To</span>
                  {showCcBcc ? (
                    <ChevronUp className="w-3 h-3" />
                  ) : (
                    <ChevronDown className="w-3 h-3" />
                  )}
                </button>
              </div>
              <input
                type="text"
                required
                value={toAddr}
                onChange={(e) => setToAddr(e.target.value)}
                placeholder="recipient@example.com (comma-separate multiple)"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3.5 py-2.5 text-xs text-[#1E293B] focus:outline-none focus:border-[#1B4332]"
              />
            </div>

            {showCcBcc && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wide text-[#526071] mb-1">
                    Cc
                  </label>
                  <input
                    type="text"
                    value={ccAddr}
                    onChange={(e) => setCcAddr(e.target.value)}
                    placeholder="cc@example.com"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs text-[#1E293B] focus:outline-none focus:border-[#1B4332]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wide text-[#526071] mb-1">
                    Bcc
                  </label>
                  <input
                    type="text"
                    value={bccAddr}
                    onChange={(e) => setBccAddr(e.target.value)}
                    placeholder="bcc@example.com"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs text-[#1E293B] focus:outline-none focus:border-[#1B4332]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wide text-[#526071] mb-1">
                    Reply-To
                  </label>
                  <input
                    type="text"
                    value={replyToAddr}
                    onChange={(e) => setReplyToAddr(e.target.value)}
                    placeholder="reply@edunex.pk"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs text-[#1E293B] focus:outline-none focus:border-[#1B4332]"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-[#526071] mb-1">
                Subject
              </label>
              <input
                type="text"
                required
                maxLength={250}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Write a clear subject line"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3.5 py-2.5 text-xs text-[#1E293B] focus:outline-none focus:border-[#1B4332]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-[#526071] mb-1">
                Message
              </label>
              <textarea
                required
                rows={9}
                value={bodyText}
                onChange={(e) => setBodyText(e.target.value)}
                placeholder="Write your message here..."
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3.5 py-2.5 text-xs text-[#1E293B] leading-relaxed focus:outline-none focus:border-[#1B4332]"
              />
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-[#526071] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={useBrandedTemplate}
                onChange={(e) => setUseBrandedTemplate(e.target.checked)}
                className="rounded border-[#CBD5E1] text-[#1B4332] focus:ring-[#1B4332]"
              />
              <span>Wrap message in clean EduNex branded email header</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E5DFD3]">
            <button
              type="button"
              onClick={() => {
                setToAddr('');
                setCcAddr('');
                setBccAddr('');
                setReplyToAddr('');
                setSubject('');
                setBodyText('');
                setInReplyToHeader(null);
                setSendError(null);
                setSendSuccess(null);
              }}
              className="rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-4 py-2 text-xs font-semibold text-[#526071] min-h-[40px]"
            >
              Clear Draft
            </button>
            <button
              type="submit"
              disabled={sending || !configured}
              className="inline-flex items-center gap-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-5 py-2.5 text-xs font-semibold text-[#FAF8F4] disabled:opacity-50 min-h-[42px]"
            >
              {sending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Sending...</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  <span>Send Email</span>
                </>
              )}
            </button>
          </div>
        </form>
      ) : (
        /* Mailbox Master-Detail View */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* List column */}
          <div
            className={`lg:col-span-5 rounded-xl border border-[#E5DFD3] bg-white overflow-hidden ${
              selectedSummary ? 'hidden lg:block' : 'block'
            }`}
          >
            <div className="px-4 py-3 border-b border-[#E5DFD3] bg-[#FAF8F4] flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#526071]">
                {activeBox === 'received' ? 'Received Emails' : 'Sent Emails'}
              </span>
              <span className="text-[11px] font-mono text-[#526071]">
                {filteredItems.length} shown
              </span>
            </div>

            {activeError ? (
              <div className="p-5 text-xs text-red-900 bg-red-50/70 space-y-2">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">{activeError}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadBox(activeBox)}
                  className="text-[#1B4332] font-semibold underline"
                >
                  Try again
                </button>
              </div>
            ) : (statusLoading || isBoxLoading) && activeItems.length === 0 ? (
              <div className="p-10 flex items-center justify-center gap-2 text-xs text-[#526071]">
                <Loader2 className="w-4 h-4 animate-spin text-[#1B4332]" />
                <span>Loading {activeBox} emails...</span>
              </div>
            ) : !configured && statusError ? (
              <div className="p-8 text-center space-y-2">
                <AlertCircle className="w-6 h-6 text-red-500 mx-auto" />
                <div className="text-sm font-semibold text-[#1E293B]">
                  Unable to reach email service
                </div>
                <p className="text-xs text-[#526071] max-w-xs mx-auto">{statusError}</p>
              </div>
            ) : !configured ? (
              <div className="p-10 text-center space-y-2">
                <Mail className="w-7 h-7 text-[#94A3B8] mx-auto" />
                <div className="text-sm font-semibold text-[#1E293B]">
                  Resend not configured
                </div>
                <p className="text-xs text-[#526071] max-w-xs mx-auto">
                  Add <code className="font-mono bg-[#F3EFE6] px-1 rounded">RESEND_API_KEY</code>{' '}
                  in your server environment to view and send emails.
                </p>
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <Mail className="w-7 h-7 text-[#94A3B8] mx-auto" />
                <div className="text-sm font-semibold text-[#1E293B]">
                  {search.trim()
                    ? 'No matching emails'
                    : activeBox === 'received'
                    ? 'No received emails yet'
                    : 'No sent emails yet'}
                </div>
                <p className="text-xs text-[#526071] max-w-xs mx-auto">
                  {search.trim()
                    ? activeHasMore
                      ? 'Try a different search or load older messages below.'
                      : 'No loaded emails match your search query.'
                    : activeBox === 'received'
                    ? 'Inbound emails appear here once Resend Receiving is enabled for your domain.'
                    : 'Emails sent through Resend will show up here with delivery statuses.'}
                </p>
                {search.trim() && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="text-xs font-semibold text-[#1B4332] hover:underline"
                  >
                    Clear search
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-[#E5DFD3] max-h-[620px] overflow-y-auto">
                {filteredItems.map((item) => {
                  const isSelected = selectedSummary?.id === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => void openEmailDetail(item)}
                      className={`w-full text-left px-4 py-3.5 transition-colors block ${
                        isSelected ? 'bg-[#F3EFE6]/90' : 'hover:bg-[#FAF8F4]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-xs font-semibold text-[#1E293B] truncate">
                          {activeBox === 'received'
                            ? item.from || 'Unknown sender'
                            : item.to.join(', ') || 'No recipient'}
                        </div>
                        <span className="text-[11px] font-mono text-[#526071] shrink-0">
                          {formatShortDate(item.createdAt)}
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs text-[#1E293B] truncate">
                        {item.subject}
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <span className="text-[11px] text-[#526071] truncate">
                          {activeBox === 'received'
                            ? `To: ${item.to.join(', ') || '—'}`
                            : `From: ${item.from || defaultFrom}`}
                        </span>
                        {item.lastEvent && (
                          <span
                            className={`shrink-0 px-2 py-0.5 rounded-md border text-[10px] font-semibold capitalize ${eventBadgeClasses(
                              item.lastEvent,
                            )}`}
                          >
                            {item.lastEvent.replace(/_/g, ' ')}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
                {activeHasMore && (
                  <div className="p-3 bg-[#FAF8F4] text-center">
                    <button
                      type="button"
                      disabled={loadingMore}
                      onClick={() => {
                        const last = activeItems[activeItems.length - 1];
                        if (last?.id) {
                          void loadBox(activeBox, { after: last.id, append: true });
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3.5 py-1.5 text-xs font-semibold text-[#1E293B] disabled:opacity-50"
                    >
                      {loadingMore && <Loader2 className="w-3 h-3 animate-spin" />}
                      <span>Load more</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Reading Pane */}
          <div
            className={`lg:col-span-7 rounded-xl border border-[#E5DFD3] bg-white overflow-hidden min-h-[360px] ${
              selectedSummary ? 'block' : 'hidden lg:block'
            }`}
          >
            {!selectedSummary ? (
              <div className="h-full min-h-[360px] flex flex-col items-center justify-center p-8 text-center text-[#526071]">
                <Mail className="w-8 h-8 text-[#CBD5E1] mb-2" />
                <div className="text-sm font-semibold text-[#1E293B]">
                  Select an email to read
                </div>
                <p className="text-xs mt-1 max-w-xs">
                  Choose any message from {activeBox === 'received' ? 'Inbox' : 'Sent'} to inspect
                  its content, delivery status, and attachments.
                </p>
              </div>
            ) : (
              <div className="flex flex-col h-full">
                {/* Detail Header */}
                <div className="px-4 py-3.5 border-b border-[#E5DFD3] bg-[#FAF8F4] flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSummary(null);
                        setSelectedDetail(null);
                        setDetailError(null);
                      }}
                      className="lg:hidden p-1.5 rounded-lg hover:bg-[#E5DFD3]/60 text-[#1E293B] shrink-0"
                      aria-label="Back to list"
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                    <div className="min-w-0">
                      <h3 className="font-display text-base font-semibold text-[#1E293B] break-words">
                        {selectedDetail?.subject || selectedSummary.subject}
                      </h3>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#526071]">
                        <span>
                          <strong className="text-[#1E293B]">From:</strong>{' '}
                          {selectedDetail?.from || selectedSummary.from || '—'}
                        </span>
                        <span>
                          <strong className="text-[#1E293B]">To:</strong>{' '}
                          {(selectedDetail?.to || selectedSummary.to).join(', ') || '—'}
                        </span>
                        {(selectedDetail?.cc || selectedSummary.cc).length > 0 && (
                          <span>
                            <strong className="text-[#1E293B]">Cc:</strong>{' '}
                            {(selectedDetail?.cc || selectedSummary.cc).join(', ')}
                          </span>
                        )}
                        {(selectedDetail?.bcc || selectedSummary.bcc).length > 0 && (
                          <span>
                            <strong className="text-[#1E293B]">Bcc:</strong>{' '}
                            {(selectedDetail?.bcc || selectedSummary.bcc).join(', ')}
                          </span>
                        )}
                        {(selectedDetail?.replyTo || selectedSummary.replyTo).length > 0 && (
                          <span>
                            <strong className="text-[#1E293B]">Reply-To:</strong>{' '}
                            {(selectedDetail?.replyTo || selectedSummary.replyTo).join(', ')}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#526071]">
                        <span className="font-mono">
                          {formatFullDateTime(selectedDetail?.createdAt || selectedSummary.createdAt)}
                        </span>
                        {(selectedDetail?.lastEvent || selectedSummary.lastEvent) && (
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold capitalize ${eventBadgeClasses(
                              selectedDetail?.lastEvent || selectedSummary.lastEvent,
                            )}`}
                          >
                            {(selectedDetail?.lastEvent || selectedSummary.lastEvent || '').replace(
                              /_/g,
                              ' ',
                            )}
                          </span>
                        )}
                        {selectedDetail?.authentication?.spf && (
                          <span className="text-[10px] font-mono text-[#526071]">
                            SPF: {selectedDetail.authentication.spf}
                          </span>
                        )}
                        {selectedDetail?.authentication?.dkim && (
                          <span className="text-[10px] font-mono text-[#526071]">
                            DKIM: {selectedDetail.authentication.dkim}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {selectedDetail && (
                      <button
                        type="button"
                        onClick={() => handleReply(selectedDetail)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] px-3 py-1.5 text-xs font-semibold text-[#FAF8F4]"
                      >
                        <Reply className="w-3.5 h-3.5" />
                        <span>Reply</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSummary(null);
                        setSelectedDetail(null);
                        setDetailError(null);
                      }}
                      className="hidden lg:inline-flex p-1.5 rounded-lg text-[#526071] hover:bg-[#E5DFD3]/60"
                      aria-label="Close message"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Body */}
                <div className="p-4 space-y-4 flex-1">
                  {loadingDetail ? (
                    <div className="py-12 flex items-center justify-center gap-2 text-xs text-[#526071]">
                      <Loader2 className="w-4 h-4 animate-spin text-[#1B4332]" />
                      <span>Loading full message...</span>
                    </div>
                  ) : detailError ? (
                    <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                      <span>{detailError}</span>
                    </div>
                  ) : selectedDetail ? (
                    <>
                      {selectedDetail.text && selectedDetail.html && (
                        <div className="inline-flex rounded-lg bg-[#F3EFE6] p-0.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => setRenderMode('text')}
                            className={`px-2.5 py-1 rounded-md font-semibold ${
                              renderMode === 'text'
                                ? 'bg-white text-[#1E293B] border border-[#E5DFD3]'
                                : 'text-[#526071]'
                            }`}
                          >
                            Plain Text
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenderMode('html')}
                            className={`px-2.5 py-1 rounded-md font-semibold ${
                              renderMode === 'html'
                                ? 'bg-white text-[#1E293B] border border-[#E5DFD3]'
                                : 'text-[#526071]'
                            }`}
                          >
                            HTML Preview
                          </button>
                        </div>
                      )}

                      {renderMode === 'html' && selectedDetail.html ? (
                        <div className="space-y-1.5">
                          <iframe
                            title="Email HTML preview"
                            sandbox=""
                            referrerPolicy="no-referrer"
                            srcDoc={buildSandboxedEmailSrcDoc(selectedDetail.html)}
                            className="w-full min-h-[340px] rounded-xl border border-[#E5DFD3] bg-white"
                          />
                          <p className="text-[10px] text-[#64748B]">
                            Safe preview mode: scripts, forms, and interactive links are disabled.
                          </p>
                        </div>
                      ) : selectedDetail.text ? (
                        <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-[#1E293B] bg-[#FAF8F4] border border-[#E5DFD3] rounded-xl p-4">
                          {selectedDetail.text}
                        </pre>
                      ) : selectedDetail.html ? (
                        <div className="space-y-1.5">
                          <iframe
                            title="Email HTML preview"
                            sandbox=""
                            referrerPolicy="no-referrer"
                            srcDoc={buildSandboxedEmailSrcDoc(selectedDetail.html)}
                            className="w-full min-h-[340px] rounded-xl border border-[#E5DFD3] bg-white"
                          />
                          <p className="text-[10px] text-[#64748B]">
                            Safe preview mode: scripts, forms, and interactive links are disabled.
                          </p>
                        </div>
                      ) : (
                        <div className="text-xs text-[#526071] italic py-6 text-center">
                          No message body returned for this email.
                        </div>
                      )}

                      {selectedDetail.attachments.length > 0 && (
                        <div className="border-t border-[#E5DFD3] pt-3 space-y-2">
                          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#526071]">
                            <Paperclip className="w-3.5 h-3.5" />
                            <span>Attachments ({selectedDetail.attachments.length})</span>
                          </div>
                          {attachmentError && (
                            <div className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-1.5">
                              {attachmentError}
                            </div>
                          )}
                          <div className="flex flex-wrap gap-2">
                            {selectedDetail.attachments.map((att) => {
                              const attKey = `${selectedDetail.id}:${att.id}`;
                              const downloadUrl = attachmentLinks[attKey];
                              const isLoadingAtt = loadingAttachmentKey === attKey;
                              const canDownload = selectedDetail.box === 'received' && Boolean(att.id);
                              return (
                                <div
                                  key={att.id || att.filename}
                                  className="inline-flex items-center gap-2 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-xs text-[#1E293B]"
                                >
                                  <span className="font-medium truncate max-w-[200px]">
                                    {att.filename}
                                  </span>
                                  {att.size !== null && (
                                    <span className="text-[11px] font-mono text-[#526071]">
                                      {formatFileSize(att.size)}
                                    </span>
                                  )}
                                  {canDownload &&
                                    (downloadUrl ? (
                                      <a
                                        href={downloadUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1B4332] hover:underline"
                                      >
                                        <ExternalLink className="w-3 h-3" />
                                        <span>Open</span>
                                      </a>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={isLoadingAtt}
                                        onClick={() =>
                                          void handleFetchAttachmentLink(selectedDetail.id, att)
                                        }
                                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1B4332] hover:underline disabled:opacity-50"
                                      >
                                        {isLoadingAtt ? (
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                        ) : (
                                          <Download className="w-3 h-3" />
                                        )}
                                        <span>Get link</span>
                                      </button>
                                    ))}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </>
                  ) : null}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
