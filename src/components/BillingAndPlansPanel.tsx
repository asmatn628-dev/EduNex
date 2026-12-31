import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  FileUp,
  Loader2,
  MessageSquare,
  Palette,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { PaymentAccountLogo } from './PaymentAccountLogo';
import type {
  BillingCycle,
  BillingPaymentRequest,
  BillingRequestStatus,
  InstituteSubscription,
  PlanId,
  PlatformBillingConfig,
} from '../types/billing';
import {
  DEFAULT_PLATFORM_BILLING_CONFIG,
  computeBillingQuote,
  formatCycleLabel,
  formatPkr,
  getDaysRemaining,
  getPaymentAccountDisplayLabel,
  getPaymentAccountId,
  getPlanConfig,
  getSubscriptionAccessState,
  isProDesignActive,
  normalizeSubscription,
} from '../utils/billing';
import {
  CYCLE_TO_CODE,
  METHOD_TO_CODE,
  PLAN_TO_CODE,
  unpackBillingConfig,
  unpackBillingRequest,
  unpackBillingRequestsTable,
  unpackSubscription,
  type CompactBillingMeResponse,
  type CompactBillingRequest,
  type CompactSubTuple,
} from '../utils/billingCompact';
import { optimizePaymentScreenshot } from '../utils/paymentScreenshot';

interface BillingAndPlansPanelProps {
  token: string | null;
  instituteName: string;
  instituteCreatedAt?: string;
  currentStudentCount: number;
  initialSubscription?: InstituteSubscription;
  onSubscriptionSync?: (subscription: InstituteSubscription) => void;
  onOpenSuperAdmin?: () => void;
}

function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-PK', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function formatOrderSummary(req: BillingPaymentRequest): string {
  const parts: string[] = [];
  if (req.quote.planName) {
    parts.push(`${req.quote.planName} (${formatCycleLabel(req.quote.billingCycle)})`);
  }
  if (req.quote.includeProDesign) {
    parts.push(`Pro Design (${req.quote.proDesignMonths} mo)`);
  }
  if (req.quote.smsCreditsAdded > 0) {
    parts.push(`${req.quote.smsCreditsAdded.toLocaleString('en-PK')} SMS`);
  }
  if (req.quote.aiScanCreditsAdded > 0) {
    parts.push(`${req.quote.aiScanCreditsAdded.toLocaleString('en-PK')} AI Scans`);
  }
  return parts.length > 0 ? parts.join(' + ') : 'Add-On Order';
}

export const BillingAndPlansPanel: React.FC<BillingAndPlansPanelProps> = ({
  token,
  instituteName,
  instituteCreatedAt,
  currentStudentCount,
  initialSubscription,
  onSubscriptionSync,
  onOpenSuperAdmin,
}) => {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [config, setConfig] = useState<PlatformBillingConfig>(DEFAULT_PLATFORM_BILLING_CONFIG);
  const [subscription, setSubscription] = useState<InstituteSubscription>(() =>
    normalizeSubscription(initialSubscription, DEFAULT_PLATFORM_BILLING_CONFIG),
  );
  const [resolvedCreatedAt, setResolvedCreatedAt] = useState<string | undefined>(instituteCreatedAt);
  const [studentCount, setStudentCount] = useState<number>(currentStudentCount);
  const [requests, setRequests] = useState<BillingPaymentRequest[]>([]);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);

  // Order builder state
  const [selectedCycle, setSelectedCycle] = useState<Exclude<BillingCycle, 'none'>>('3m');
  const [selectedPlan, setSelectedPlan] = useState<Exclude<PlanId, 'free'> | null>('tier_100');
  const [selectedSmsPackId, setSelectedSmsPackId] = useState<string | null>(null);
  const [includeProDesign, setIncludeProDesign] = useState(false);
  const [selectedAiPackId, setSelectedAiPackId] = useState<string | null>(null);

  // Manual payment form state
  const [selectedAccountId, setSelectedAccountId] = useState<string>('jazzcash');
  const [transactionRef, setTransactionRef] = useState('');
  const [senderName, setSenderName] = useState('');
  const [senderPhone, setSenderPhone] = useState('');
  const [note, setNote] = useState('');
  const [proofKey, setProofKey] = useState('');
  const [proofFileName, setProofFileName] = useState('');
  const [proofMimeType, setProofMimeType] = useState('');
  const [proofSizeBytes, setProofSizeBytes] = useState<number | null>(null);
  const [uploadingProof, setUploadingProof] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [formNoticeTone, setFormNoticeTone] = useState<'success' | 'warning'>('success');
  const [checkingOrderId, setCheckingOrderId] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [historyFilter, setHistoryFilter] = useState<'all' | BillingRequestStatus>('all');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const proofFormRef = useRef<HTMLFormElement | null>(null);

  const onSubscriptionSyncRef = useRef(onSubscriptionSync);
  useEffect(() => {
    onSubscriptionSyncRef.current = onSubscriptionSync;
  }, [onSubscriptionSync]);

  const authHeaders = useMemo<Record<string, string>>(() => {
    const h: Record<string, string> = {};
    if (token) h.Authorization = `Bearer ${token}`;
    return h;
  }, [token]);

  const fetchBillingState = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/billing/me?compact=1', { headers: authHeaders });
      const data = (await res.json().catch(() => ({}))) as Partial<CompactBillingMeResponse> & {
        error?: string;
      };
      if (!res.ok || !data.c || !data.s) {
        throw new Error(data.error || 'Unable to load plan and billing details.');
      }
      const nextConfig = unpackBillingConfig(data.c);
      const nextSub = unpackSubscription(data.s, nextConfig);
      const nextReqs = unpackBillingRequestsTable(data.rq, nextConfig);
      setConfig(nextConfig);
      setSubscription(nextSub);
      setStudentCount((prev) => (typeof data.n === 'number' ? data.n : prev));
      if (typeof data.ca === 'string' && data.ca) setResolvedCreatedAt(data.ca);
      setRequests(nextReqs);
      setIsSuperAdmin(data.sa === 1);
      onSubscriptionSyncRef.current?.(nextSub);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load billing information.');
    } finally {
      setLoading(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    void fetchBillingState();
  }, [fetchBillingState]);

  const quote = useMemo(
    () =>
      computeBillingQuote(config, {
        planId: selectedPlan,
        billingCycle: selectedPlan || includeProDesign ? selectedCycle : 'none',
        smsPackId: selectedSmsPackId,
        includeProDesign,
        aiScanPackId: selectedAiPackId,
      }),
    [config, selectedPlan, selectedCycle, selectedSmsPackId, includeProDesign, selectedAiPackId],
  );

  const activePlanCfg = useMemo(
    () => getPlanConfig(subscription.planId, config),
    [subscription.planId, config],
  );
  const accessState = useMemo(
    () => getSubscriptionAccessState(subscription, resolvedCreatedAt, Date.now(), config),
    [subscription, resolvedCreatedAt, config],
  );
  const expiredPaid = accessState.isPaidExpired;
  const expiredTrial = accessState.isTrialExpired;
  const proActive = isProDesignActive(subscription);
  const effectiveLimit = accessState.effectiveStudentLimit;
  const planDaysLeft = accessState.daysRemaining;
  const proDaysLeft = getDaysRemaining(subscription.proDesignExpiresAt);
  const enabledPaymentAccounts = useMemo(() => {
    let bankIdx = 0;
    const withIds = config.paymentAccounts.map((acct) => {
      const id = getPaymentAccountId(acct, acct.method === 'bank' ? bankIdx++ : 0);
      return { acct, id };
    });
    return withIds.filter((entry) => entry.acct.enabled !== false);
  }, [config]);

  useEffect(() => {
    if (enabledPaymentAccounts.length === 0) return;
    if (!enabledPaymentAccounts.some((entry) => entry.id === selectedAccountId)) {
      setSelectedAccountId(enabledPaymentAccounts[0].id);
    }
  }, [enabledPaymentAccounts, selectedAccountId]);

  const activeAccountEntry =
    enabledPaymentAccounts.find((entry) => entry.id === selectedAccountId) ||
    enabledPaymentAccounts[0] ||
    null;
  const activePaymentAccount = activeAccountEntry?.acct || null;

  const studentUsagePct =
    effectiveLimit && effectiveLimit > 0
      ? Math.min(100, Math.round((studentCount / effectiveLimit) * 100))
      : 0;

  const requestCounts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    for (const r of requests) {
      if (r.status === 'pending') pending += 1;
      else if (r.status === 'approved') approved += 1;
      else if (r.status === 'rejected') rejected += 1;
    }
    return { all: requests.length, pending, approved, rejected };
  }, [requests]);

  const latestRejected = useMemo(
    () => requests.find((r) => r.status === 'rejected') || null,
    [requests],
  );

  const visibleRequests = useMemo(
    () =>
      historyFilter === 'all'
        ? requests
        : requests.filter((r) => r.status === historyFilter),
    [requests, historyFilter],
  );

  const handlePrefillResubmit = (req: BillingPaymentRequest) => {
    setSelectedPlan(req.quote.planId);
    if (req.quote.billingCycle !== 'none') {
      setSelectedCycle(req.quote.billingCycle);
    }
    setSelectedSmsPackId(req.quote.smsPackId);
    setIncludeProDesign(req.quote.includeProDesign);
    setSelectedAiPackId(req.quote.aiScanPackId);
    const matched =
      (req.paymentAccountId &&
        enabledPaymentAccounts.find((entry) => entry.id === req.paymentAccountId)) ||
      enabledPaymentAccounts.find((entry) => entry.acct.method === req.paymentMethod) ||
      enabledPaymentAccounts[0];
    if (matched) setSelectedAccountId(matched.id);
    setTransactionRef(req.transactionRef);
    setSenderName(req.senderName);
    setSenderPhone(req.senderPhone || '');
    setProofKey('');
    setProofFileName('');
    setProofMimeType('');
    setProofSizeBytes(null);
    setFormError(null);
    setFormSuccess(null);
    setFormNoticeTone('success');
    proofFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleCopy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(label);
      setTimeout(() => setCopiedField((prev) => (prev === label ? null : prev)), 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  const handleUploadProof = async (file: File) => {
    setFormError(null);
    const lowerType = (file.type || '').split(';')[0].trim().toLowerCase();
    const allowed = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/pdf']);
    if (!allowed.has(lowerType)) {
      setFormError('Upload a JPG, PNG, WebP screenshot or PDF receipt.');
      return;
    }
    if (lowerType === 'application/pdf' && file.size > 5 * 1024 * 1024) {
      setFormError('PDF receipt must be under 5 MB.');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setFormError('Image file is too large (max 15 MB before automatic optimization).');
      return;
    }
    setUploadingProof(true);
    try {
      const preparedFile = await optimizePaymentScreenshot(file);
      if (preparedFile.size > 5 * 1024 * 1024) {
        throw new Error('Optimized receipt is still over 5 MB. Please upload a clearer cropped receipt.');
      }
      const formData = new FormData();
      formData.append('category', 'receipts');
      formData.append('file', preparedFile);
      const res = await fetch('/api/storage/upload', {
        method: 'POST',
        headers: authHeaders,
        body: formData,
      });
      const data = (await res.json().catch(() => ({}))) as {
        key?: string;
        contentType?: string;
        error?: string;
      };
      if (!res.ok || !data.key) {
        throw new Error(data.error || 'Failed to upload receipt proof.');
      }
      setProofKey(data.key);
      setProofMimeType(data.contentType || preparedFile.type || 'application/octet-stream');
      setProofFileName(preparedFile.name);
      setProofSizeBytes(preparedFile.size);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to upload receipt file.');
    } finally {
      setUploadingProof(false);
    }
  };

  const handleCheckVerificationStatus = useCallback(
    async (orderId: string, options?: { silent?: boolean }) => {
      if (!options?.silent) {
        setCheckingOrderId(orderId);
        setFormError(null);
        setFormSuccess(null);
      }
      try {
        const res = await fetch(
          `/api/billing/requests/${encodeURIComponent(orderId)}/verification-status?compact=1`,
          { headers: authHeaders },
        );
        const data = (await res.json().catch(() => ({}))) as {
          r?: CompactBillingRequest;
          s?: CompactSubTuple;
          vm?: string;
          error?: string;
        };
        if (!res.ok) {
          if (!options?.silent) {
            throw new Error(data.error || 'Unable to check payment verification status.');
          }
          return;
        }
        if (data.r) {
          const updated = unpackBillingRequest(data.r, config);
          setRequests((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
          if (updated.status === 'approved') {
            setFormNoticeTone('success');
            setFormSuccess('Payment verified automatically! Your plan and add-ons are now active.');
          } else if (!options?.silent && updated.verificationStatus === 'pending') {
            setFormNoticeTone('warning');
            setFormSuccess('Waiting for bank confirmation');
          } else if (
            updated.verificationStatus &&
            updated.verificationStatus !== 'pending' &&
            updated.verificationStatus !== 'verified' &&
            (data.vm || updated.verificationReason)
          ) {
            setFormNoticeTone('warning');
            setFormSuccess(`Held for manual review: ${data.vm || updated.verificationReason}`);
          }
        }
        if (data.s) {
          const nextSub = unpackSubscription(data.s, config);
          setSubscription(nextSub);
          onSubscriptionSyncRef.current?.(nextSub);
        }
      } catch (err) {
        if (!options?.silent) {
          setFormError(err instanceof Error ? err.message : 'Unable to check payment verification status.');
        }
      } finally {
        if (!options?.silent) {
          setCheckingOrderId(null);
        }
      }
    },
    [authHeaders, config],
  );

  // Gently poll when the latest order is waiting for async bank confirmation (fallback for delayed callbacks)
  const pendingVerifyOrderId = useMemo(() => {
    const match = requests.find(
      (r) => r.status === 'pending' && r.verificationStatus === 'pending' && Boolean(r.proofKey),
    );
    return match?.id || null;
  }, [requests]);

  useEffect(() => {
    if (!pendingVerifyOrderId) return;
    let attempts = 0;
    const maxAttempts = 6;
    const timer = window.setInterval(() => {
      attempts += 1;
      void handleCheckVerificationStatus(pendingVerifyOrderId, { silent: true });
      if (attempts >= maxAttempts) {
        window.clearInterval(timer);
      }
    }, 8_000);
    return () => window.clearInterval(timer);
  }, [pendingVerifyOrderId, handleCheckVerificationStatus]);

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    if (quote.isEmpty || quote.totalAmountPkr <= 0) {
      setFormError('Select a paid plan or at least one optional add-on first.');
      return;
    }
    if (transactionRef.trim().length < 4) {
      setFormError('Enter your JazzCash, EasyPaisa, or Bank transaction ID (TID).');
      return;
    }
    if (senderName.trim().length < 2) {
      setFormError('Enter the sender account title / name.');
      return;
    }

    if (!activeAccountEntry) {
      setFormError('No active payment account is available right now. Please contact support.');
      return;
    }

    setSubmitting(true);
    try {
      const cycleToSend = selectedPlan || includeProDesign ? selectedCycle : 'none';
      const compactBody: Record<string, unknown> = {
        cy: CYCLE_TO_CODE[cycleToSend],
        m: METHOD_TO_CODE[activeAccountEntry.acct.method],
        pa: activeAccountEntry.id,
        t: transactionRef.trim(),
        rn: senderName.trim(),
      };
      if (selectedPlan) compactBody.p = PLAN_TO_CODE[selectedPlan];
      if (selectedSmsPackId) compactBody.sm = selectedSmsPackId;
      if (includeProDesign) compactBody.pd = 1;
      if (selectedAiPackId) compactBody.ai = selectedAiPackId;
      if (senderPhone.trim()) compactBody.rp = senderPhone.trim();
      if (note.trim()) compactBody.n = note.trim();
      if (proofKey) compactBody.pk = proofKey;
      if (proofMimeType) compactBody.pm = proofMimeType;
      if (proofFileName) compactBody.pf = proofFileName;

      const res = await fetch('/api/billing/requests?compact=1', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify(compactBody),
      });
      const data = (await res.json().catch(() => ({}))) as {
        r?: CompactBillingRequest;
        s?: CompactSubTuple;
        vm?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Could not submit payment request.');
      }
      let createdReq: BillingPaymentRequest | null = null;
      if (data.r) {
        createdReq = unpackBillingRequest(data.r, config);
        setRequests((prev) => [createdReq!, ...prev.filter((item) => item.id !== createdReq!.id)]);
      } else {
        await fetchBillingState();
      }
      if (data.s) {
        const nextSub = unpackSubscription(data.s, config);
        setSubscription(nextSub);
        onSubscriptionSyncRef.current?.(nextSub);
      }
      setTransactionRef('');
      setSenderName('');
      setSenderPhone('');
      setNote('');
      setProofKey('');
      setProofFileName('');
      setProofMimeType('');
      setProofSizeBytes(null);

      if (createdReq?.status === 'approved') {
        setFormNoticeTone('success');
        setFormSuccess('Payment verified automatically! Your plan and add-ons are now active.');
      } else if (createdReq?.verificationStatus === 'pending') {
        setFormNoticeTone('warning');
        setFormSuccess('Waiting for bank confirmation');
      } else if (
        createdReq?.verificationStatus === 'amount_mismatch' ||
        createdReq?.verificationStatus === 'already_claimed' ||
        createdReq?.verificationStatus === 'invalid'
      ) {
        setFormNoticeTone('warning');
        setFormSuccess(
          `Held for manual review: ${
            data.vm || createdReq.verificationReason || 'Please wait for Super Admin review.'
          }`,
        );
      } else if (data.vm) {
        setFormNoticeTone('warning');
        setFormSuccess(data.vm);
      } else {
        setFormNoticeTone('success');
        setFormSuccess(
          'Payment proof submitted for review. Your plan and add-ons will activate as soon as Super Admin approves the transfer.',
        );
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to submit payment request.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-xl border border-[#E5DFD3] bg-white p-8 flex items-center justify-center gap-2.5 text-sm text-[#526071]">
        <Loader2 className="w-4 h-4 animate-spin text-[#1B4332]" />
        <span>Loading plans &amp; billing status...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-xl font-semibold text-[#1E293B]">
            Plan &amp; Billing
          </h3>
          <p className="text-sm text-[#526071] mt-0.5">
            Manage {instituteName}&apos;s subscription cycle, optional add-ons, and PKR transfer proofs.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isSuperAdmin && onOpenSuperAdmin && (
            <button
              type="button"
              onClick={onOpenSuperAdmin}
              className="whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-3.5 py-2 text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Super Admin Console</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void fetchBillingState()}
            className="whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3 py-2 text-xs font-semibold text-[#1E293B] min-h-[40px]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {loadError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Current Usage & Add-On Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-xl border border-[#E5DFD3] bg-white p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#526071]">
            <span>Active Plan</span>
            <CreditCard className="w-3.5 h-3.5 text-[#1B4332]" />
          </div>
          <div className="mt-2 font-display text-lg font-semibold text-[#1E293B]">
            {activePlanCfg.name}
          </div>
          <div className="mt-1 text-xs text-[#526071] font-mono tabular-nums">
            {expiredTrial
              ? `Trial ended ${formatDateShort(accessState.expiresAt)}`
              : expiredPaid
                ? 'Expired — renew to unlock'
                : subscription.planId === 'free'
                  ? accessState.expiresAt
                    ? `Trial ends ${formatDateShort(accessState.expiresAt)}${planDaysLeft !== null ? ` (${planDaysLeft}d left)` : ''}`
                    : `${config.trialDays}-day trial`
                  : accessState.expiresAt
                    ? `Expires ${formatDateShort(accessState.expiresAt)}${planDaysLeft !== null ? ` (${planDaysLeft}d)` : ''}`
                    : 'No expiry set'}
          </div>
        </div>

        <div className="rounded-xl border border-[#E5DFD3] bg-white p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#526071]">
            <span>Students</span>
            <Users className="w-3.5 h-3.5 text-[#1B4332]" />
          </div>
          <div className="mt-2 font-mono text-lg font-semibold tabular-nums text-[#1E293B]">
            {studentCount}{' '}
            <span className="text-xs font-normal text-[#526071]">
              / {effectiveLimit === null ? 'Unlimited' : effectiveLimit}
            </span>
          </div>
          {effectiveLimit !== null && (
            <div className="mt-2 h-1.5 w-full rounded-full bg-[#F3EFE6] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  studentUsagePct >= 100
                    ? 'bg-red-600'
                    : studentUsagePct >= 80
                      ? 'bg-amber-600'
                      : 'bg-[#1B4332]'
                }`}
                style={{ width: `${studentUsagePct}%` }}
              />
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[#E5DFD3] bg-white p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#526071]">
            <span>Add-On Credits</span>
            <MessageSquare className="w-3.5 h-3.5 text-[#1B4332]" />
          </div>
          <div className="mt-2 space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#526071]">SMS Alerts</span>
              <span className="font-mono font-semibold tabular-nums text-[#1E293B]">
                {subscription.smsCredits.toLocaleString('en-PK')}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#526071]">AI Mark Scans</span>
              <span className="font-mono font-semibold tabular-nums text-[#1E293B]">
                {subscription.aiScanCredits.toLocaleString('en-PK')}
              </span>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-[#E5DFD3] bg-white p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#526071]">
            <span>Pro Design</span>
            <Palette className="w-3.5 h-3.5 text-[#1B4332]" />
          </div>
          <div className="mt-2 font-display text-lg font-semibold text-[#1E293B]">
            {proActive ? 'Unlocked' : 'Standard Only'}
          </div>
          <div className="mt-1 text-xs text-[#526071] font-mono tabular-nums">
            {proActive
              ? `Until ${formatDateShort(subscription.proDesignExpiresAt)}${proDaysLeft !== null ? ` (${proDaysLeft}d)` : ''}`
              : 'Optional PDF branding add-on'}
          </div>
        </div>
      </div>

      {/* Trial / Plan Expiry Banner */}
      {(expiredTrial || expiredPaid) && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-950 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <div>
            <strong>
              {expiredTrial
                ? `Your ${config.trialDays}-day free trial has ended.`
                : 'Your paid plan has expired.'}
            </strong>{' '}
            Your campus records are safe. Select a student plan below and submit payment proof to restore full access immediately upon verification.
          </div>
        </div>
      )}

      {/* Soft-lock notice if limit reached */}
      {!expiredTrial && !expiredPaid && effectiveLimit !== null && studentCount >= effectiveLimit && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <strong>Student capacity reached ({studentCount}/{effectiveLimit}).</strong> All existing
            student, attendance, grade, and fee records remain readable and editable. Select a higher
            plan below to keep admitting new students.
          </div>
        </div>
      )}

      {/* Prominent rejected request banner */}
      {latestRejected && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-950 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-semibold">
                Payment request rejected ({formatPkr(latestRejected.quote.totalAmountPkr)} · TID{' '}
                <span className="font-mono">{latestRejected.transactionRef}</span>)
              </div>
              {latestRejected.rejectionReason && (
                <div className="text-red-800">Reason: {latestRejected.rejectionReason}</div>
              )}
              <div className="text-[11px] text-red-700">
                {requestCounts.rejected} rejected request{requestCounts.rejected === 1 ? '' : 's'} kept in Payment History below.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => handlePrefillResubmit(latestRejected)}
            className="whitespace-nowrap shrink-0 rounded-lg border border-red-300 bg-white hover:bg-red-100 px-3 py-1.5 text-xs font-semibold text-red-800"
          >
            Fix &amp; Resubmit
          </button>
        </div>
      )}

      {/* Cycle Toggle + Base Plans */}
      <div className="rounded-xl border border-[#E5DFD3] bg-white p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="font-display text-base font-semibold text-[#1E293B]">
              1. Choose a Base Plan
            </h4>
            <p className="text-xs text-[#526071] mt-0.5">
              Renewing early stacks 3, 6, or 12 months onto your existing expiry date.
            </p>
          </div>
          <div className="inline-flex rounded-xl bg-[#F3EFE6] p-1">
            {(
              [
                { id: '3m', label: '3 Months' },
                { id: '6m', label: '6 Months · -10%' },
                { id: '12m', label: '12 Months · -20%' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSelectedCycle(opt.id)}
                className={`whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors min-h-[36px] ${
                  selectedCycle === opt.id
                    ? 'bg-[#1B4332] text-[#FAF8F4]'
                    : 'text-[#526071] hover:text-[#1E293B]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {config.plans.map((plan) => {
            const isFree = plan.id === 'free';
            const isCurrent = subscription.planId === plan.id && !expiredPaid && !expiredTrial;
            const isSelected = !isFree && selectedPlan === plan.id;
            const price = isFree ? 0 : plan.pricing[selectedCycle];
            const monthlyEquivalent =
              isFree ? 0 : Math.round(price / (selectedCycle === '3m' ? 3 : selectedCycle === '6m' ? 6 : 12));

            return (
              <button
                key={plan.id}
                type="button"
                onClick={() =>
                  setSelectedPlan(isFree ? null : (plan.id as Exclude<PlanId, 'free'>))
                }
                className={`text-left rounded-xl border p-4 transition-colors flex flex-col justify-between ${
                  isSelected
                    ? 'border-[#1B4332] bg-[#FAF8F4] ring-1 ring-[#1B4332]'
                    : 'border-[#E5DFD3] bg-white hover:border-[#1B4332]/50'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-base font-semibold text-[#1E293B]">
                      {plan.name}
                    </span>
                    {isCurrent && (
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-[#1B4332]">
                        Current
                      </span>
                    )}
                    {isSelected && !isCurrent && (
                      <CheckCircle2 className="w-4 h-4 text-[#1B4332] shrink-0" />
                    )}
                  </div>
                  <p className="text-xs text-[#526071] mt-1 leading-relaxed">{plan.tagline}</p>

                  <div className="mt-3 pt-3 border-t border-[#E5DFD3]">
                    <div className="font-mono text-xl font-bold tabular-nums text-[#1E293B]">
                      {isFree ? 'Rs 0' : formatPkr(price)}
                    </div>
                    <div className="text-[11px] text-[#526071] font-mono tabular-nums mt-0.5">
                      {isFree
                        ? `Up to ${config.freeStudentLimit} students · ${config.trialDays} days`
                        : `${formatPkr(monthlyEquivalent)}/mo · ${
                            plan.studentLimit === null
                              ? 'Unlimited students'
                              : `Up to ${plan.studentLimit.toLocaleString('en-PK')} students`
                          }`}
                    </div>
                  </div>

                  <ul className="mt-3 space-y-1.5">
                    {plan.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-1.5 text-xs text-[#334155]">
                        <Check className="w-3.5 h-3.5 text-[#1B4332] shrink-0 mt-0.5" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-4 pt-2 text-[11px] font-semibold text-[#1B4332]">
                  {isFree
                    ? expiredTrial
                      ? 'Trial Ended · Choose a Paid Plan'
                      : selectedPlan === null
                        ? 'Add-Ons Only'
                        : 'Switch to Add-Ons Only'
                    : isSelected
                      ? 'Selected'
                      : `Select ${plan.name}`}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Optional Add-Ons */}
      <div className="rounded-xl border border-[#E5DFD3] bg-white p-5 space-y-4">
        <div>
          <h4 className="font-display text-base font-semibold text-[#1E293B]">
            2. Optional Add-Ons
          </h4>
          <p className="text-xs text-[#526071] mt-0.5">
            Available with any student plan. Prepaid SMS and AI scan credit packs never expire.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* SMS Alert Packs */}
          <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-4 space-y-3">
            <div className="flex items-start gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-white border border-[#E5DFD3] flex items-center justify-center shrink-0">
                <MessageSquare className="w-4 h-4 text-[#1B4332]" />
              </div>
              <div>
                <div className="text-sm font-semibold text-[#1E293B]">SMS Alert Pack</div>
                <div className="text-[11px] text-[#526071]">Prepaid credits for parent &amp; fee alerts</div>
              </div>
            </div>
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => setSelectedSmsPackId(null)}
                className={`w-full flex items-center justify-between rounded-lg border px-3 py-2 text-xs transition-colors min-h-[40px] ${
                  selectedSmsPackId === null
                    ? 'border-[#1B4332] bg-white font-semibold text-[#1E293B]'
                    : 'border-[#E5DFD3] bg-white/60 text-[#526071] hover:bg-white'
                }`}
              >
                <span>No SMS pack</span>
                <span className="font-mono tabular-nums">Rs 0</span>
              </button>
              {config.smsPacks.map((pack) => (
                <button
                  key={pack.id}
                  type="button"
                  onClick={() => setSelectedSmsPackId(pack.id)}
                  className={`w-full flex items-center justify-between rounded-lg border px-3 py-2 text-xs transition-colors min-h-[40px] ${
                    selectedSmsPackId === pack.id
                      ? 'border-[#1B4332] bg-white font-semibold text-[#1E293B] ring-1 ring-[#1B4332]'
                      : 'border-[#E5DFD3] bg-white/60 text-[#334155] hover:bg-white'
                  }`}
                >
                  <span>{pack.label}</span>
                  <span className="font-mono tabular-nums font-semibold">{formatPkr(pack.pricePkr)}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Pro Design Add-On */}
          <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-4 flex flex-col justify-between space-y-3">
            <div className="space-y-3">
              <div className="flex items-start gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-white border border-[#E5DFD3] flex items-center justify-center shrink-0">
                  <Sparkles className="w-4 h-4 text-[#1B4332]" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-[#1E293B]">{config.proDesign.name}</div>
                  <div className="text-[11px] text-[#526071]">{config.proDesign.tagline}</div>
                </div>
              </div>
              <ul className="space-y-1.5">
                {config.proDesign.features.map((feat) => (
                  <li key={feat} className="flex items-start gap-1.5 text-xs text-[#334155]">
                    <Check className="w-3.5 h-3.5 text-[#1B4332] shrink-0 mt-0.5" />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>
            </div>

            <button
              type="button"
              onClick={() => setIncludeProDesign((prev) => !prev)}
              className={`w-full flex items-center justify-between rounded-lg border px-3 py-2.5 text-xs font-semibold transition-colors min-h-[44px] ${
                includeProDesign
                  ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                  : 'border-[#E5DFD3] bg-white text-[#1E293B] hover:border-[#1B4332]/50'
              }`}
            >
              <span>
                {includeProDesign ? 'Included' : 'Add Pro Design'} ({formatCycleLabel(selectedCycle)})
              </span>
              <span className="font-mono tabular-nums">
                {formatPkr(config.proDesign.pricing[selectedCycle])}
              </span>
            </button>
          </div>

          {/* AI Mark Sheet Scanning Packs */}
          <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-4 space-y-3">
            <div className="flex items-start gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-white border border-[#E5DFD3] flex items-center justify-center shrink-0">
                <ScanLine className="w-4 h-4 text-[#1B4332]" />
              </div>
              <div>
                <div className="text-sm font-semibold text-[#1E293B]">AI Mark Sheet Scans</div>
                <div className="text-[11px] text-[#526071]">1 credit per successful handwritten scan</div>
              </div>
            </div>
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => setSelectedAiPackId(null)}
                className={`w-full flex items-center justify-between rounded-lg border px-3 py-2 text-xs transition-colors min-h-[40px] ${
                  selectedAiPackId === null
                    ? 'border-[#1B4332] bg-white font-semibold text-[#1E293B]'
                    : 'border-[#E5DFD3] bg-white/60 text-[#526071] hover:bg-white'
                }`}
              >
                <span>No AI scan pack</span>
                <span className="font-mono tabular-nums">Rs 0</span>
              </button>
              {config.aiScanPacks.map((pack) => (
                <button
                  key={pack.id}
                  type="button"
                  onClick={() => setSelectedAiPackId(pack.id)}
                  className={`w-full flex items-center justify-between rounded-lg border px-3 py-2 text-xs transition-colors min-h-[40px] ${
                    selectedAiPackId === pack.id
                      ? 'border-[#1B4332] bg-white font-semibold text-[#1E293B] ring-1 ring-[#1B4332]'
                      : 'border-[#E5DFD3] bg-white/60 text-[#334155] hover:bg-white'
                  }`}
                >
                  <span>{pack.label}</span>
                  <span className="font-mono tabular-nums font-semibold">{formatPkr(pack.pricePkr)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Checkout / Manual Transfer Proof */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Itemized Summary */}
        <div className="xl:col-span-5 rounded-xl border border-[#E5DFD3] bg-white p-5 space-y-4">
          <h4 className="font-display text-base font-semibold text-[#1E293B]">
            3. Order Summary (PKR)
          </h4>

          <div className="divide-y divide-[#E5DFD3] text-sm">
            {quote.planName && (
              <div className="py-2.5 flex items-center justify-between gap-2">
                <span className="text-[#334155]">
                  {quote.planName} · {formatCycleLabel(quote.billingCycle)}
                </span>
                <span className="font-mono tabular-nums font-semibold text-[#1E293B]">
                  {formatPkr(quote.baseAmountPkr)}
                </span>
              </div>
            )}
            {quote.smsCreditsAdded > 0 && (
              <div className="py-2.5 flex items-center justify-between gap-2">
                <span className="text-[#334155]">
                  SMS Pack ({quote.smsCreditsAdded.toLocaleString('en-PK')} credits)
                </span>
                <span className="font-mono tabular-nums font-semibold text-[#1E293B]">
                  {formatPkr(quote.smsAmountPkr)}
                </span>
              </div>
            )}
            {quote.includeProDesign && (
              <div className="py-2.5 flex items-center justify-between gap-2">
                <span className="text-[#334155]">
                  Pro Design ({quote.proDesignMonths} mo)
                </span>
                <span className="font-mono tabular-nums font-semibold text-[#1E293B]">
                  {formatPkr(quote.proDesignAmountPkr)}
                </span>
              </div>
            )}
            {quote.aiScanCreditsAdded > 0 && (
              <div className="py-2.5 flex items-center justify-between gap-2">
                <span className="text-[#334155]">
                  AI Mark Scans ({quote.aiScanCreditsAdded.toLocaleString('en-PK')} scans)
                </span>
                <span className="font-mono tabular-nums font-semibold text-[#1E293B]">
                  {formatPkr(quote.aiScanAmountPkr)}
                </span>
              </div>
            )}
            {quote.isEmpty && (
              <div className="py-4 text-xs text-[#526071]">
                Select a paid plan or add-on above to calculate your total.
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-[#1E293B]/15 flex items-baseline justify-between">
            <span className="text-sm font-semibold text-[#1E293B]">Total Payable</span>
            <span className="font-mono text-2xl font-bold tabular-nums text-[#1B4332]">
              {formatPkr(quote.totalAmountPkr)}
            </span>
          </div>

          {/* Payment Account Details */}
          <div className="pt-3 border-t border-[#E5DFD3] space-y-3">
            <div className="text-xs font-semibold text-[#1E293B]">Transfer Instructions</div>
            {enabledPaymentAccounts.length === 0 ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-900">
                No wallets or bank accounts are currently enabled. Please contact support before sending payment.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 rounded-xl bg-[#F3EFE6] p-1">
                {enabledPaymentAccounts.map(({ acct, id }) => {
                  const isActive = activeAccountEntry?.id === id;
                  const displayLabel = getPaymentAccountDisplayLabel(acct);
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSelectedAccountId(id)}
                      className={`rounded-lg py-2 px-2 text-xs font-semibold transition-colors min-h-[42px] flex items-center justify-center gap-1.5 ${
                        isActive
                          ? 'bg-white text-[#1E293B] border border-[#E5DFD3] shadow-sm'
                          : 'text-[#526071] hover:text-[#1E293B]'
                      }`}
                    >
                      <PaymentAccountLogo
                        logoUrl={acct.logoUrl}
                        label={displayLabel}
                        method={acct.method}
                        size="sm"
                      />
                      <span className="truncate">{displayLabel}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {activePaymentAccount && (
              <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-3.5 space-y-2 text-xs">
                <div className="flex items-center gap-2.5 font-semibold text-[#1E293B]">
                  <PaymentAccountLogo
                    logoUrl={activePaymentAccount.logoUrl}
                    label={getPaymentAccountDisplayLabel(activePaymentAccount)}
                    method={activePaymentAccount.method}
                    size="md"
                  />
                  <span className="truncate">
                    {activePaymentAccount.bankName || getPaymentAccountDisplayLabel(activePaymentAccount)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#526071]">Account Title</span>
                  <span className="font-semibold text-[#1E293B] text-right">
                    {activePaymentAccount.accountTitle}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#526071]">Number</span>
                  <button
                    type="button"
                    onClick={() => void handleCopy('number', activePaymentAccount.accountNumber)}
                    className="inline-flex items-center gap-1.5 font-mono font-semibold tabular-nums text-[#1B4332] hover:underline"
                  >
                    <span>{activePaymentAccount.accountNumber}</span>
                    {copiedField === 'number' ? (
                      <Check className="w-3 h-3" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                  </button>
                </div>
                {activePaymentAccount.iban && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#526071]">IBAN</span>
                    <button
                      type="button"
                      onClick={() => void handleCopy('iban', activePaymentAccount.iban!)}
                      className="inline-flex items-center gap-1.5 font-mono font-semibold tabular-nums text-[#1B4332] hover:underline"
                    >
                      <span className="truncate max-w-[180px]">{activePaymentAccount.iban}</span>
                      {copiedField === 'iban' ? (
                        <Check className="w-3 h-3" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </button>
                  </div>
                )}
                {activePaymentAccount.instructions && (
                  <p className="text-[11px] text-[#526071] pt-1 border-t border-[#E5DFD3]">
                    {activePaymentAccount.instructions}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Manual Proof Submission Form */}
        <form
          ref={proofFormRef}
          onSubmit={(e) => void handleSubmitRequest(e)}
          className="xl:col-span-7 rounded-xl border border-[#E5DFD3] bg-white p-5 space-y-4"
        >
          <div>
            <h4 className="font-display text-base font-semibold text-[#1E293B]">
              4. Submit Payment Proof
            </h4>
            <p className="text-xs text-[#526071] mt-0.5">
              Enter your transfer details and attach a clear screenshot for automatic verification, with Super Admin review as fallback.
            </p>
          </div>

          {formError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}
          {formSuccess && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-start gap-2 ${
                formNoticeTone === 'warning'
                  ? 'border-amber-200 bg-amber-50 text-amber-950'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-950'
              }`}
            >
              {formNoticeTone === 'warning' ? (
                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-[#1B4332] shrink-0 mt-0.5" />
              )}
              <span>{formSuccess}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-[#526071] mb-1">
                Transaction ID / TID *
              </label>
              <input
                type="text"
                required
                value={transactionRef}
                onChange={(e) => setTransactionRef(e.target.value)}
                placeholder="e.g. 09876543210"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2.5 text-sm font-mono focus:outline-none focus:border-[#1B4332]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#526071] mb-1">
                Sender Account Name *
              </label>
              <input
                type="text"
                required
                value={senderName}
                onChange={(e) => setSenderName(e.target.value)}
                placeholder="Name on JazzCash / EasyPaisa / Bank"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#526071] mb-1">
                Sender Mobile (optional)
              </label>
              <input
                type="text"
                value={senderPhone}
                onChange={(e) => setSenderPhone(e.target.value)}
                placeholder="03xx-xxxxxxx"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2.5 text-sm font-mono focus:outline-none focus:border-[#1B4332]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#526071] mb-1">
                Receipt Screenshot / PDF (max 5 MB)
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void handleUploadProof(file);
                }}
              />
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={uploadingProof}
                  onClick={() => fileInputRef.current?.click()}
                  className="flex-1 min-w-0 inline-flex items-center justify-center gap-2 rounded-xl border border-dashed border-[#CBD5E1] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3 py-2.5 text-xs font-semibold text-[#1E293B] min-h-[42px]"
                >
                  {uploadingProof ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Optimizing &amp; uploading...</span>
                    </>
                  ) : proofFileName ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[#1B4332]" />
                      <span className="truncate">{proofFileName}</span>
                      {proofSizeBytes !== null && (
                        <span className="shrink-0 font-mono text-[10px] text-[#526071]">
                          {Math.max(1, Math.round(proofSizeBytes / 1024))} KB
                        </span>
                      )}
                    </>
                  ) : (
                    <>
                      <FileUp className="w-3.5 h-3.5 text-[#526071]" />
                      <span>Attach Receipt</span>
                    </>
                  )}
                </button>
                {proofKey && !uploadingProof && (
                  <button
                    type="button"
                    aria-label="Remove attached receipt"
                    onClick={() => {
                      setProofKey('');
                      setProofFileName('');
                      setProofMimeType('');
                      setProofSizeBytes(null);
                    }}
                    className="shrink-0 h-[42px] w-[42px] inline-flex items-center justify-center rounded-xl border border-[#E5DFD3] bg-white hover:bg-red-50 text-[#526071] hover:text-red-700"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#526071] mb-1">
              Note for Approver (optional)
            </label>
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional note about renewal, branch name, or split payment..."
              className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <span className="text-xs text-[#526071] font-mono tabular-nums">
              Submitting {formatPkr(quote.totalAmountPkr)} via{' '}
              {activePaymentAccount ? getPaymentAccountDisplayLabel(activePaymentAccount) : '—'}
            </span>
            <button
              type="submit"
              disabled={submitting || uploadingProof || quote.isEmpty || !activePaymentAccount}
              className="whitespace-nowrap shrink-0 inline-flex items-center gap-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-5 py-2.5 text-sm font-semibold text-[#FAF8F4] disabled:opacity-50 min-h-[44px]"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Submitting...</span>
                </>
              ) : (
                <span>Submit Payment Proof</span>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* Billing History */}
      <div className="rounded-xl border border-[#E5DFD3] bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5DFD3] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="font-display text-base font-semibold text-[#1E293B]">
              Payment History ({requestCounts.all})
            </h4>
            <p className="text-xs text-[#526071]">
              All pending, approved, and rejected JazzCash, EasyPaisa, and Bank proofs stay recorded here.
            </p>
          </div>
          {requests.length > 0 && (
            <div className="inline-flex flex-wrap rounded-xl bg-[#F3EFE6] p-1 gap-0.5">
              {(
                [
                  { id: 'all', label: `All (${requestCounts.all})` },
                  { id: 'pending', label: `Pending (${requestCounts.pending})` },
                  { id: 'approved', label: `Approved (${requestCounts.approved})` },
                  { id: 'rejected', label: `Rejected (${requestCounts.rejected})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setHistoryFilter(tab.id)}
                  className={`whitespace-nowrap px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors ${
                    historyFilter === tab.id
                      ? 'bg-white text-[#1E293B] border border-[#E5DFD3]'
                      : 'text-[#526071] hover:text-[#1E293B]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {visibleRequests.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#526071]">
            {requests.length === 0
              ? `No payment requests submitted yet. Your ${config.trialDays}-day trial allows up to ${config.freeStudentLimit} students.`
              : `No ${historyFilter} payment requests found.`}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FAF8F4] border-b border-[#E5DFD3] text-[11px] font-semibold uppercase tracking-wider text-[#526071]">
                <tr>
                  <th className="px-4 py-3 whitespace-nowrap">Date</th>
                  <th className="px-4 py-3">Order</th>
                  <th className="px-4 py-3 whitespace-nowrap">Method / TID</th>
                  <th className="px-4 py-3 whitespace-nowrap text-right">Amount</th>
                  <th className="px-4 py-3 whitespace-nowrap">Status</th>
                  <th className="px-4 py-3 whitespace-nowrap text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5DFD3]">
                {visibleRequests.map((req) => (
                  <tr key={req.id} className="hover:bg-[#FAF8F4]/70">
                    <td className="px-4 py-3 whitespace-nowrap font-mono tabular-nums text-[#526071]">
                      {formatDateShort(req.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-[#1E293B]">
                      <div className="font-medium">{formatOrderSummary(req)}</div>
                      {req.status === 'pending' && req.verificationStatus === 'pending' && (
                        <div className="text-[11px] text-amber-700 mt-0.5">
                          Waiting for bank confirmation
                        </div>
                      )}
                      {req.status === 'pending' &&
                        req.verificationStatus &&
                        req.verificationStatus !== 'pending' &&
                        req.verificationStatus !== 'verified' && (
                          <div className="text-[11px] text-amber-800 mt-0.5">
                            Manual review: {req.verificationReason || req.verificationStatus.replace('_', ' ')}
                          </div>
                        )}
                      {req.status === 'approved' && req.verificationSource === 'waflow' && (
                        <div className="text-[10px] text-[#1B4332] font-medium mt-0.5">
                          Auto-verified via WaFlow
                        </div>
                      )}
                      {req.status === 'rejected' && req.rejectionReason && (
                        <div className="text-[11px] text-red-700 mt-0.5">
                          Reason: {req.rejectionReason}
                        </div>
                      )}
                      {req.reviewedAt && (
                        <div className="text-[10px] text-[#526071] mt-0.5">
                          Reviewed {formatDateShort(req.reviewedAt)}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className="font-medium text-[#1E293B]">
                        {req.paymentAccountLabel || req.paymentMethod}
                      </span>{' '}
                      <span className="font-mono tabular-nums text-[#526071]">
                        {req.transactionRef}
                      </span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-right font-mono font-semibold tabular-nums text-[#1E293B]">
                      {formatPkr(req.quote.totalAmountPkr)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`font-semibold uppercase tracking-wide text-[10px] ${
                          req.status === 'approved'
                            ? 'text-[#1B4332]'
                            : req.status === 'rejected'
                              ? 'text-red-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {req.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-right">
                      {req.status === 'rejected' ? (
                        <button
                          type="button"
                          onClick={() => handlePrefillResubmit(req)}
                          className="rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 px-2.5 py-1 text-[11px] font-semibold text-red-700"
                        >
                          Resubmit
                        </button>
                      ) : req.status === 'pending' && req.proofKey ? (
                        <button
                          type="button"
                          disabled={checkingOrderId === req.id}
                          onClick={() => void handleCheckVerificationStatus(req.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-2.5 py-1 text-[11px] font-semibold text-[#1E293B] disabled:opacity-50"
                        >
                          {checkingOrderId === req.id && (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          )}
                          <span>Check Status</span>
                        </button>
                      ) : (
                        <span className="text-[#94A3B8]">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
