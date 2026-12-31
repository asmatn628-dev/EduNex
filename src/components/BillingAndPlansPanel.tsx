import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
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
  Zap,
} from 'lucide-react';
import { PaymentAccountLogo } from './PaymentAccountLogo';
import { FeatureUnavailableBanner } from './FeatureUnavailableBanner';
import { WhatsAppSupportButton } from './WhatsAppSupportButton';
import type {
  BillingCycle,
  BillingPaymentRequest,
  BillingRequestStatus,
  InstituteSubscription,
  PlanId,
  PlatformBillingConfig,
} from '../types/billing';
import {
  AUTO_VERIFY_PENDING_MESSAGE,
  COMMON_SENDER_BANKS,
  DEFAULT_PLATFORM_BILLING_CONFIG,
  computeBillingQuote,
  formatCycleLabel,
  formatPkr,
  getDaysRemaining,
  getFeatureUnavailableMessage,
  getPaymentAccountDisplayLabel,
  getPaymentAccountId,
  getPlanConfig,
  getSubscriptionAccessState,
  isFeatureEnabled,
  isPaymentAccountAutoVerifyEnabled,
  isProDesignActive,
  normalizeSubscription,
  sanitizeLast4Digits,
  validatePaymentSubmissionInput,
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
import { suspendVersionAutoRefresh } from '../services/versionCheck';

const PAYMENT_DRAFT_MAX_AGE_MS = 2 * 60 * 60 * 1000;

interface PaymentProofDraft {
  savedAt: number;
  paymentModalOpen: boolean;
  selectedCycle: Exclude<BillingCycle, 'none'>;
  selectedPlan: Exclude<PlanId, 'free'> | null;
  selectedSmsPackId: string | null;
  includeProDesign: boolean;
  selectedAiPackId: string | null;
  selectedAccountId: string;
  transactionRef: string;
  senderName: string;
  senderPhone: string;
  senderAccountLast4: string;
  senderBankPreset: string;
  senderBankCustom: string;
  transactionAt: string;
  note: string;
  proofKey: string;
  proofFileName: string;
  proofMimeType: string;
  proofSizeBytes: number | null;
}

function getPaymentDraftKey(instituteName: string): string {
  const safe = instituteName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 48) || 'default';
  return `edunex_payment_proof_draft_v1:${safe}`;
}

function readPaymentDraft(key: string): PaymentProofDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PaymentProofDraft>;
    if (!parsed || typeof parsed.savedAt !== 'number') return null;
    if (Date.now() - parsed.savedAt > PAYMENT_DRAFT_MAX_AGE_MS) {
      window.sessionStorage.removeItem(key);
      return null;
    }
    return parsed as PaymentProofDraft;
  } catch {
    return null;
  }
}

function writePaymentDraft(key: string, draft: PaymentProofDraft): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // Ignore storage quota/privacy errors
  }
}

function clearPaymentDraft(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

function inferReceiptMimeType(file: File): string {
  const raw = (file.type || '').split(';')[0].trim().toLowerCase();
  if (raw === 'image/jpg') return 'image/jpeg';
  if (raw) return raw;
  const lowerName = (file.name || '').trim().toLowerCase();
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.webp')) return 'image/webp';
  if (lowerName.endsWith('.pdf')) return 'application/pdf';
  return '';
}

interface BillingAndPlansPanelProps {
  token: string | null;
  instituteName: string;
  instituteCreatedAt?: string;
  currentStudentCount: number;
  initialSubscription?: InstituteSubscription;
  onSubscriptionSync?: (subscription: InstituteSubscription) => void;
  onConfigSync?: (config: PlatformBillingConfig) => void;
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

function formatDateTimeShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-PK', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function toLocalDateTimeInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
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
  onConfigSync,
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

  const draftKey = useMemo(() => getPaymentDraftKey(instituteName), [instituteName]);
  const initialDraftRef = useRef<PaymentProofDraft | null | undefined>(undefined);
  if (initialDraftRef.current === undefined) {
    initialDraftRef.current = readPaymentDraft(draftKey);
  }
  const initialDraft = initialDraftRef.current;

  // Order builder state
  const [selectedCycle, setSelectedCycle] = useState<Exclude<BillingCycle, 'none'>>(
    () => initialDraft?.selectedCycle || '3m',
  );
  const [selectedPlan, setSelectedPlan] = useState<Exclude<PlanId, 'free'> | null>(() =>
    initialDraft && 'selectedPlan' in initialDraft ? initialDraft.selectedPlan : 'tier_100',
  );
  const [selectedSmsPackId, setSelectedSmsPackId] = useState<string | null>(
    () => initialDraft?.selectedSmsPackId ?? null,
  );
  const [includeProDesign, setIncludeProDesign] = useState(
    () => Boolean(initialDraft?.includeProDesign),
  );
  const [selectedAiPackId, setSelectedAiPackId] = useState<string | null>(
    () => initialDraft?.selectedAiPackId ?? null,
  );

  // Manual payment modal & form state
  const [paymentModalOpen, setPaymentModalOpen] = useState(
    () => Boolean(initialDraft?.paymentModalOpen),
  );
  const [selectedAccountId, setSelectedAccountId] = useState<string>(
    () => initialDraft?.selectedAccountId || 'jazzcash',
  );
  const [transactionRef, setTransactionRef] = useState(() => initialDraft?.transactionRef || '');
  const [senderName, setSenderName] = useState(() => initialDraft?.senderName || '');
  const [senderPhone, setSenderPhone] = useState(() => initialDraft?.senderPhone || '');
  const [senderAccountLast4, setSenderAccountLast4] = useState(
    () => initialDraft?.senderAccountLast4 || '',
  );
  const [senderBankPreset, setSenderBankPreset] = useState(
    () => initialDraft?.senderBankPreset || '',
  );
  const [senderBankCustom, setSenderBankCustom] = useState(
    () => initialDraft?.senderBankCustom || '',
  );
  const [transactionAt, setTransactionAt] = useState(() => initialDraft?.transactionAt || '');
  const [note, setNote] = useState(() => initialDraft?.note || '');
  const [proofKey, setProofKey] = useState(() => initialDraft?.proofKey || '');
  const [proofFileName, setProofFileName] = useState(() => initialDraft?.proofFileName || '');
  const [proofMimeType, setProofMimeType] = useState(() => initialDraft?.proofMimeType || '');
  const [proofSizeBytes, setProofSizeBytes] = useState<number | null>(
    () => (typeof initialDraft?.proofSizeBytes === 'number' ? initialDraft.proofSizeBytes : null),
  );
  const [proofPreviewUrl, setProofPreviewUrl] = useState<string | null>(null);
  const [isDraggingProof, setIsDraggingProof] = useState(false);
  const [uploadingProof, setUploadingProof] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [formNoticeTone, setFormNoticeTone] = useState<'success' | 'warning'>('success');
  const [autoVerifyOrderId, setAutoVerifyOrderId] = useState<string | null>(null);
  const [autoVerifyCountdownSec, setAutoVerifyCountdownSec] = useState<number>(0);
  const [autoVerifyTimedOut, setAutoVerifyTimedOut] = useState(false);
  const [checkingOrderId, setCheckingOrderId] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [historyFilter, setHistoryFilter] = useState<'all' | BillingRequestStatus>('all');
  const proofInputId = useId();
  const pickerSuspendReleaseRef = useRef<((graceMs?: number) => void) | null>(null);

  const releasePickerSuspend = useCallback((graceMs = 4000) => {
    const release = pickerSuspendReleaseRef.current;
    if (release) {
      pickerSuspendReleaseRef.current = null;
      release(graceMs);
    }
  }, []);

  const beginPickerSuspend = useCallback(() => {
    if (pickerSuspendReleaseRef.current) return;
    pickerSuspendReleaseRef.current = suspendVersionAutoRefresh('payment-proof-picker');
  }, []);

  // Keep version auto-refresh paused while payment modal or upload is active
  useEffect(() => {
    if (!paymentModalOpen && !uploadingProof) return;
    const release = suspendVersionAutoRefresh('payment-proof-modal');
    return () => release(2000);
  }, [paymentModalOpen, uploadingProof]);

  // Release any file-picker pause gracefully when the user returns to the window
  useEffect(() => {
    const onFocusBack = () => {
      releasePickerSuspend(4000);
    };
    window.addEventListener('focus', onFocusBack);
    return () => {
      window.removeEventListener('focus', onFocusBack);
      releasePickerSuspend(0);
    };
  }, [releasePickerSuspend]);

  // Clean up object URL preview when replaced or unmounted
  useEffect(() => {
    return () => {
      if (proofPreviewUrl) {
        try {
          URL.revokeObjectURL(proofPreviewUrl);
        } catch {
          // Ignore revoke errors
        }
      }
    };
  }, [proofPreviewUrl]);

  // Persist draft across mobile OS tab discard / reload while user picks a receipt image
  useEffect(() => {
    const hasContent =
      paymentModalOpen ||
      Boolean(proofKey) ||
      Boolean(transactionRef.trim()) ||
      Boolean(senderName.trim()) ||
      Boolean(senderAccountLast4.trim()) ||
      Boolean(senderPhone.trim()) ||
      Boolean(note.trim());
    if (!hasContent) return;
    writePaymentDraft(draftKey, {
      savedAt: Date.now(),
      paymentModalOpen,
      selectedCycle,
      selectedPlan,
      selectedSmsPackId,
      includeProDesign,
      selectedAiPackId,
      selectedAccountId,
      transactionRef,
      senderName,
      senderPhone,
      senderAccountLast4,
      senderBankPreset,
      senderBankCustom,
      transactionAt,
      note,
      proofKey,
      proofFileName,
      proofMimeType,
      proofSizeBytes,
    });
  }, [
    draftKey,
    paymentModalOpen,
    selectedCycle,
    selectedPlan,
    selectedSmsPackId,
    includeProDesign,
    selectedAiPackId,
    selectedAccountId,
    transactionRef,
    senderName,
    senderPhone,
    senderAccountLast4,
    senderBankPreset,
    senderBankCustom,
    transactionAt,
    note,
    proofKey,
    proofFileName,
    proofMimeType,
    proofSizeBytes,
  ]);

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
      onConfigSync?.(nextConfig);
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
  }, [authHeaders, onConfigSync]);

  useEffect(() => {
    void fetchBillingState();
  }, [fetchBillingState]);

  const smsEnabled = isFeatureEnabled(config, 'sms');
  const proDesignEnabled = isFeatureEnabled(config, 'proDesign');
  const aiScanEnabled = isFeatureEnabled(config, 'aiScan');

  useEffect(() => {
    if (!smsEnabled && selectedSmsPackId !== null) setSelectedSmsPackId(null);
  }, [smsEnabled, selectedSmsPackId]);

  useEffect(() => {
    if (!proDesignEnabled && includeProDesign) setIncludeProDesign(false);
  }, [proDesignEnabled, includeProDesign]);

  useEffect(() => {
    if (!aiScanEnabled && selectedAiPackId !== null) setSelectedAiPackId(null);
  }, [aiScanEnabled, selectedAiPackId]);

  const quote = useMemo(
    () =>
      computeBillingQuote(config, {
        planId: selectedPlan,
        billingCycle: selectedPlan || includeProDesign ? selectedCycle : 'none',
        smsPackId: smsEnabled ? selectedSmsPackId : null,
        includeProDesign: proDesignEnabled ? includeProDesign : false,
        aiScanPackId: aiScanEnabled ? selectedAiPackId : null,
      }),
    [
      config,
      selectedPlan,
      selectedCycle,
      selectedSmsPackId,
      includeProDesign,
      selectedAiPackId,
      smsEnabled,
      proDesignEnabled,
      aiScanEnabled,
    ],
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

  const openPaymentModalForPlan = (planId?: Exclude<PlanId, 'free'> | null) => {
    if (planId !== undefined) {
      setSelectedPlan(planId);
    }
    setFormError(null);
    setFormSuccess(null);
    setFormNoticeTone('success');
    setAutoVerifyOrderId(null);
    setAutoVerifyCountdownSec(0);
    setAutoVerifyTimedOut(false);
    setPaymentModalOpen(true);
  };

  useEffect(() => {
    if (!paymentModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPaymentModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [paymentModalOpen]);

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
    setTransactionRef(req.transactionRef || '');
    setSenderName(req.senderName || '');
    setSenderPhone(req.senderPhone || '');
    setSenderAccountLast4(req.senderAccountLast4 || '');
    if (req.senderBank) {
      if (COMMON_SENDER_BANKS.includes(req.senderBank)) {
        setSenderBankPreset(req.senderBank);
        setSenderBankCustom('');
      } else {
        setSenderBankPreset('__other__');
        setSenderBankCustom(req.senderBank);
      }
    } else {
      setSenderBankPreset('');
      setSenderBankCustom('');
    }
    setTransactionAt(toLocalDateTimeInput(req.transactionAt));
    setProofKey('');
    setProofFileName('');
    setProofMimeType('');
    setProofSizeBytes(null);
    setProofPreviewUrl(null);
    setFormError(null);
    setFormSuccess(null);
    setFormNoticeTone('success');
    setAutoVerifyOrderId(null);
    setAutoVerifyCountdownSec(0);
    setAutoVerifyTimedOut(false);
    setPaymentModalOpen(true);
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
    const releaseUploadPause = suspendVersionAutoRefresh('payment-proof-upload');
    const lowerType = inferReceiptMimeType(file);
    const allowed = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
    if (!allowed.has(lowerType)) {
      releaseUploadPause(1000);
      setFormError('Upload a JPG, PNG, WebP screenshot or PDF receipt.');
      return;
    }
    if (lowerType === 'application/pdf' && file.size > 5 * 1024 * 1024) {
      releaseUploadPause(1000);
      setFormError('PDF receipt must be under 5 MB.');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      releaseUploadPause(1000);
      setFormError('Image file is too large (max 15 MB before automatic optimization).');
      return;
    }
    setUploadingProof(true);
    try {
      const normalizedInputFile =
        file.type === lowerType
          ? file
          : new File([file], file.name || (lowerType === 'application/pdf' ? 'receipt.pdf' : 'receipt.jpg'), {
              type: lowerType,
              lastModified: file.lastModified || Date.now(),
            });
      const preparedFile = await optimizePaymentScreenshot(normalizedInputFile);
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
      const nextMime = data.contentType || preparedFile.type || lowerType;
      setProofKey(data.key);
      setProofMimeType(nextMime);
      setProofFileName(preparedFile.name);
      setProofSizeBytes(preparedFile.size);
      if (nextMime.startsWith('image/') && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        setProofPreviewUrl(URL.createObjectURL(preparedFile));
      } else {
        setProofPreviewUrl(null);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to upload receipt file.');
    } finally {
      setUploadingProof(false);
      releaseUploadPause(3000);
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
            setAutoVerifyCountdownSec(0);
            setAutoVerifyOrderId(null);
            setAutoVerifyTimedOut(false);
          } else if (!options?.silent && updated.verificationStatus === 'pending') {
            setFormNoticeTone('warning');
            setFormSuccess(AUTO_VERIFY_PENDING_MESSAGE);
          } else if (
            updated.verificationStatus &&
            updated.verificationStatus !== 'pending' &&
            updated.verificationStatus !== 'verified' &&
            (data.vm || updated.verificationReason)
          ) {
            setFormNoticeTone('warning');
            setFormSuccess(`Held for Super Admin approval: ${data.vm || updated.verificationReason}`);
            setAutoVerifyCountdownSec(0);
            setAutoVerifyOrderId(null);
            setAutoVerifyTimedOut(false);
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

  // Gently poll when the latest order is waiting for async bank confirmation (2-minute window, 15 x 8s)
  const pendingVerifyOrderId = useMemo(() => {
    const match = requests.find(
      (r) => r.status === 'pending' && r.verificationStatus === 'pending' && Boolean(r.proofKey),
    );
    return autoVerifyOrderId || match?.id || null;
  }, [requests, autoVerifyOrderId]);

  useEffect(() => {
    if (!pendingVerifyOrderId) return;
    let attempts = 0;
    const maxAttempts = 15;
    const timer = window.setInterval(() => {
      attempts += 1;
      void handleCheckVerificationStatus(pendingVerifyOrderId, { silent: true });
      if (attempts >= maxAttempts) {
        window.clearInterval(timer);
      }
    }, 8_000);
    return () => window.clearInterval(timer);
  }, [pendingVerifyOrderId, handleCheckVerificationStatus]);

  useEffect(() => {
    if (!autoVerifyOrderId || autoVerifyCountdownSec <= 0) return;
    const tick = window.setInterval(() => {
      setAutoVerifyCountdownSec((prev) => {
        if (prev <= 1) {
          window.clearInterval(tick);
          setAutoVerifyTimedOut(true);
          setFormNoticeTone('warning');
          setFormSuccess(
            'Auto-verification window ended — your payment proof remains saved for Super Admin approval.',
          );
          return 0;
        }
        return prev - 1;
      });
    }, 1_000);
    return () => window.clearInterval(tick);
  }, [autoVerifyOrderId, autoVerifyCountdownSec]);

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    if (quote.isEmpty || quote.totalAmountPkr <= 0) {
      setFormError('Select a paid plan or at least one optional add-on first.');
      return;
    }
    const hasProof = Boolean(proofKey.trim());
    const validation = validatePaymentSubmissionInput({
      proofKey,
      transactionRef: hasProof ? '' : transactionRef,
      senderName: hasProof ? '' : senderName,
      senderAccountLast4: hasProof ? '' : senderAccountLast4,
    });
    if (!validation.ok) {
      setFormError(validation.error);
      return;
    }

    if (!activeAccountEntry) {
      setFormError('No active payment account is available right now. Please contact support.');
      return;
    }

    const resolvedSenderBank = hasProof
      ? ''
      : senderBankPreset === '__other__'
        ? senderBankCustom.trim()
        : senderBankPreset.trim();
    const last4Clean = hasProof ? '' : sanitizeLast4Digits(senderAccountLast4);
    let transactionAtIso = '';
    if (!hasProof && transactionAt.trim()) {
      const parsedDate = new Date(transactionAt.trim());
      if (Number.isNaN(parsedDate.getTime())) {
        setFormError('Enter a valid date and time for the transaction.');
        return;
      }
      transactionAtIso = parsedDate.toISOString();
    }

    setSubmitting(true);
    try {
      const cycleToSend = selectedPlan || includeProDesign ? selectedCycle : 'none';
      const compactBody: Record<string, unknown> = {
        cy: CYCLE_TO_CODE[cycleToSend],
        m: METHOD_TO_CODE[activeAccountEntry.acct.method],
        pa: activeAccountEntry.id,
        t: hasProof ? '' : transactionRef.trim(),
        rn: hasProof ? '' : senderName.trim(),
      };
      if (selectedPlan) compactBody.p = PLAN_TO_CODE[selectedPlan];
      if (selectedSmsPackId) compactBody.sm = selectedSmsPackId;
      if (includeProDesign) compactBody.pd = 1;
      if (selectedAiPackId) compactBody.ai = selectedAiPackId;
      if (!hasProof && senderPhone.trim()) compactBody.rp = senderPhone.trim();
      if (last4Clean.length === 4) compactBody.l4 = last4Clean;
      if (resolvedSenderBank) compactBody.sbk = resolvedSenderBank;
      if (transactionAtIso) compactBody.ta = transactionAtIso;
      if (!hasProof && note.trim()) compactBody.n = note.trim();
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
        av?: 0 | 1;
        autoVerifyEnabled?: boolean;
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
      setSenderAccountLast4('');
      setSenderBankPreset('');
      setSenderBankCustom('');
      setTransactionAt('');
      setNote('');
      setProofKey('');
      setProofFileName('');
      setProofMimeType('');
      setProofSizeBytes(null);
      setProofPreviewUrl(null);
      clearPaymentDraft(draftKey);
      setProofPreviewUrl(null);
      clearPaymentDraft(draftKey);

      const autoVerifyOnResponse = data.av === 1 || data.autoVerifyEnabled === true;

      if (createdReq?.status === 'approved') {
        setAutoVerifyOrderId(null);
        setAutoVerifyCountdownSec(0);
        setAutoVerifyTimedOut(false);
        setFormNoticeTone('success');
        setFormSuccess('Payment verified automatically! Your plan and add-ons are now active.');
      } else if (
        autoVerifyOnResponse &&
        createdReq &&
        createdReq.status === 'pending' &&
        createdReq.verificationStatus === 'pending'
      ) {
        setAutoVerifyOrderId(createdReq.id);
        setAutoVerifyCountdownSec(120);
        setAutoVerifyTimedOut(false);
        setFormNoticeTone('warning');
        setFormSuccess(data.vm || AUTO_VERIFY_PENDING_MESSAGE);
      } else if (createdReq?.verificationStatus === 'pending') {
        setAutoVerifyOrderId(null);
        setAutoVerifyCountdownSec(0);
        setAutoVerifyTimedOut(false);
        setFormNoticeTone('warning');
        setFormSuccess(data.vm || AUTO_VERIFY_PENDING_MESSAGE);
      } else if (
        createdReq?.verificationStatus === 'amount_mismatch' ||
        createdReq?.verificationStatus === 'already_claimed' ||
        createdReq?.verificationStatus === 'invalid'
      ) {
        setAutoVerifyOrderId(null);
        setAutoVerifyCountdownSec(0);
        setAutoVerifyTimedOut(false);
        setFormNoticeTone('warning');
        setFormSuccess(
          `Saved for Super Admin approval: ${
            data.vm || createdReq.verificationReason || 'Please wait for Super Admin review.'
          }`,
        );
      } else if (data.vm) {
        setAutoVerifyOrderId(null);
        setAutoVerifyCountdownSec(0);
        setAutoVerifyTimedOut(false);
        setFormNoticeTone('warning');
        setFormSuccess(data.vm);
      } else {
        setAutoVerifyOrderId(null);
        setAutoVerifyCountdownSec(0);
        setAutoVerifyTimedOut(false);
        setFormNoticeTone('success');
        setFormSuccess(
          'Payment proof submitted and saved for Super Admin approval. Your plan and add-ons will activate once approved.',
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
        <div className="flex flex-wrap items-center gap-2">
          <WhatsAppSupportButton
            variant="secondary"
            size="sm"
            label="WhatsApp Support"
            showNumber
            message={`Assalam-o-Alaikum EduNex Support, I need billing assistance for ${instituteName}.`}
            testId="billing-whatsapp-support"
            className="min-h-[40px]"
          />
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
          <div className="mt-2 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-[#526071]">SMS Alerts</span>
              <span className="flex items-center gap-1.5">
                {!smsEnabled && (
                  <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                    Temp. Unavailable
                  </span>
                )}
                <span className="font-mono font-semibold tabular-nums text-[#1E293B]">
                  {subscription.smsCredits.toLocaleString('en-PK')}
                </span>
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-[#526071]">AI Mark Scans</span>
              <span className="flex items-center gap-1.5">
                {!aiScanEnabled && (
                  <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                    Temp. Unavailable
                  </span>
                )}
                <span className="font-mono font-semibold tabular-nums text-[#1E293B]">
                  {subscription.aiScanCredits.toLocaleString('en-PK')}
                </span>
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
            {!proDesignEnabled ? 'Temp. Unavailable' : proActive ? 'Unlocked' : 'Standard Only'}
          </div>
          <div className="mt-1 text-xs text-[#526071] font-mono tabular-nums">
            {!proDesignEnabled
              ? 'Temporarily paused'
              : proActive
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
              <div
                key={plan.id}
                role="button"
                tabIndex={0}
                onClick={() =>
                  setSelectedPlan(isFree ? null : (plan.id as Exclude<PlanId, 'free'>))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedPlan(isFree ? null : (plan.id as Exclude<PlanId, 'free'>));
                  }
                }}
                className={`text-left rounded-xl border p-4 transition-colors flex flex-col justify-between cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1B4332]/40 ${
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

                {isFree ? (
                  <div className="mt-4 pt-2 text-[11px] font-semibold text-[#1B4332]">
                    {expiredTrial
                      ? 'Trial Ended · Choose a Paid Plan'
                      : selectedPlan === null
                        ? 'Add-Ons Only Selected'
                        : 'Switch to Add-Ons Only'}
                  </div>
                ) : (
                  <div className="mt-4 pt-3 border-t border-[#E5DFD3] flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[#526071]">
                      {isSelected ? 'Selected' : 'Tap to select'}
                    </span>
                    <button
                      type="button"
                      data-testid={`pay-now-${plan.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        openPaymentModalForPlan(plan.id as Exclude<PlanId, 'free'>);
                      }}
                      className="whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-3.5 py-2 text-xs font-semibold text-[#FAF8F4] transition-colors min-h-[36px]"
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      <span>Pay Now</span>
                    </button>
                  </div>
                )}
              </div>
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
          <div
            className={`rounded-xl border p-4 space-y-3 ${
              smsEnabled ? 'border-[#E5DFD3] bg-[#FAF8F4]' : 'border-amber-200 bg-[#FAF8F4]/75'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-white border border-[#E5DFD3] flex items-center justify-center shrink-0">
                  <MessageSquare className="w-4 h-4 text-[#1B4332]" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#1E293B]">SMS Alert Pack</div>
                  <div className="text-[11px] text-[#526071]">Prepaid credits for parent &amp; fee alerts</div>
                </div>
              </div>
              {!smsEnabled && (
                <span className="shrink-0 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-900">
                  Unavailable
                </span>
              )}
            </div>
            {!smsEnabled && (
              <FeatureUnavailableBanner
                compact
                message={getFeatureUnavailableMessage('sms')}
              />
            )}
            <div className={`space-y-1.5 ${smsEnabled ? '' : 'opacity-50 pointer-events-none'}`}>
              <button
                type="button"
                disabled={!smsEnabled}
                onClick={() => setSelectedSmsPackId(null)}
                className={`w-full flex items-center justify-between rounded-lg border px-3 py-2 text-xs transition-colors min-h-[40px] ${
                  smsEnabled && selectedSmsPackId === null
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
                  disabled={!smsEnabled}
                  onClick={() => setSelectedSmsPackId(pack.id)}
                  className={`w-full flex items-center justify-between rounded-lg border px-3 py-2 text-xs transition-colors min-h-[40px] ${
                    smsEnabled && selectedSmsPackId === pack.id
                      ? 'border-[#1B4332] bg-white font-semibold text-[#1E293B] ring-1 ring-[#1B4332]'
                      : 'border-[#E5DFD3] bg-white/60 text-[#334155] hover:bg-white'
                  }`}
                >
                  <span>{pack.label}</span>
                  <span className="font-mono tabular-nums font-semibold">
                    {smsEnabled ? formatPkr(pack.pricePkr) : 'Unavailable'}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Pro Design Add-On */}
          <div
            className={`rounded-xl border p-4 flex flex-col justify-between space-y-3 ${
              proDesignEnabled ? 'border-[#E5DFD3] bg-[#FAF8F4]' : 'border-amber-200 bg-[#FAF8F4]/75'
            }`}
          >
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-white border border-[#E5DFD3] flex items-center justify-center shrink-0">
                    <Sparkles className="w-4 h-4 text-[#1B4332]" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#1E293B]">{config.proDesign.name}</div>
                    <div className="text-[11px] text-[#526071]">{config.proDesign.tagline}</div>
                  </div>
                </div>
                {!proDesignEnabled && (
                  <span className="shrink-0 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-900">
                    Unavailable
                  </span>
                )}
              </div>
              {!proDesignEnabled && (
                <FeatureUnavailableBanner
                  compact
                  message={getFeatureUnavailableMessage('proDesign')}
                />
              )}
              <ul className={`space-y-1.5 ${proDesignEnabled ? '' : 'opacity-60'}`}>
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
              disabled={!proDesignEnabled}
              onClick={() => setIncludeProDesign((prev) => !prev)}
              className={`w-full flex items-center justify-between rounded-lg border px-3 py-2.5 text-xs font-semibold transition-colors min-h-[44px] disabled:opacity-50 disabled:cursor-not-allowed ${
                proDesignEnabled && includeProDesign
                  ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                  : 'border-[#E5DFD3] bg-white text-[#1E293B] hover:border-[#1B4332]/50'
              }`}
            >
              <span>
                {!proDesignEnabled
                  ? 'Temporarily Unavailable'
                  : `${includeProDesign ? 'Included' : 'Add Pro Design'} (${formatCycleLabel(selectedCycle)})`}
              </span>
              <span className="font-mono tabular-nums">
                {proDesignEnabled ? formatPkr(config.proDesign.pricing[selectedCycle]) : '—'}
              </span>
            </button>
          </div>

          {/* AI Mark Sheet Scanning Packs */}
          <div
            className={`rounded-xl border p-4 space-y-3 ${
              aiScanEnabled ? 'border-[#E5DFD3] bg-[#FAF8F4]' : 'border-amber-200 bg-[#FAF8F4]/75'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-white border border-[#E5DFD3] flex items-center justify-center shrink-0">
                  <ScanLine className="w-4 h-4 text-[#1B4332]" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#1E293B]">AI Mark Sheet Scans</div>
                  <div className="text-[11px] text-[#526071]">1 credit per successful handwritten scan</div>
                </div>
              </div>
              {!aiScanEnabled && (
                <span className="shrink-0 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-900">
                  Unavailable
                </span>
              )}
            </div>
            {!aiScanEnabled && (
              <FeatureUnavailableBanner
                compact
                message={getFeatureUnavailableMessage('aiScan')}
              />
            )}
            <div className={`space-y-1.5 ${aiScanEnabled ? '' : 'opacity-50 pointer-events-none'}`}>
              <button
                type="button"
                disabled={!aiScanEnabled}
                onClick={() => setSelectedAiPackId(null)}
                className={`w-full flex items-center justify-between rounded-lg border px-3 py-2 text-xs transition-colors min-h-[40px] ${
                  aiScanEnabled && selectedAiPackId === null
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
                  disabled={!aiScanEnabled}
                  onClick={() => setSelectedAiPackId(pack.id)}
                  className={`w-full flex items-center justify-between rounded-lg border px-3 py-2 text-xs transition-colors min-h-[40px] ${
                    aiScanEnabled && selectedAiPackId === pack.id
                      ? 'border-[#1B4332] bg-white font-semibold text-[#1E293B] ring-1 ring-[#1B4332]'
                      : 'border-[#E5DFD3] bg-white/60 text-[#334155] hover:bg-white'
                  }`}
                >
                  <span>{pack.label}</span>
                  <span className="font-mono tabular-nums font-semibold">
                    {aiScanEnabled ? formatPkr(pack.pricePkr) : 'Unavailable'}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Order Summary & Pay Now Trigger */}
      <div className="rounded-xl border border-[#E5DFD3] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="font-display text-base font-semibold text-[#1E293B]">
              3. Order Summary (PKR)
            </h4>
            <p className="text-xs text-[#526071] mt-0.5">
              Review your plan and add-ons, then click Pay Now to open the payment proof popup.
            </p>
          </div>
          {enabledPaymentAccounts.some((e) => isPaymentAccountAutoVerifyEnabled(e.acct)) && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#1B4332]/20 bg-[#1B4332]/[0.06] px-2.5 py-1 text-[11px] font-semibold text-[#1B4332]">
              <Zap className="w-3.5 h-3.5" />
              <span>Auto-verify available (~2 min)</span>
            </span>
          )}
        </div>

        {formSuccess && !paymentModalOpen && (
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
            <div className="flex-1 min-w-0">
              <span>{formSuccess}</span>
              {autoVerifyOrderId && autoVerifyCountdownSec > 0 && (
                <div className="mt-1 inline-flex items-center gap-1.5 font-mono font-semibold text-amber-900">
                  <Clock className="w-3.5 h-3.5" />
                  <span>Auto-verify check: {formatCountdown(autoVerifyCountdownSec)}</span>
                </div>
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-7 divide-y divide-[#E5DFD3] text-sm">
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

          <div className="lg:col-span-5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-4 space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-semibold text-[#1E293B]">Total Payable</span>
              <span className="font-mono text-2xl font-bold tabular-nums text-[#1B4332]">
                {formatPkr(quote.totalAmountPkr)}
              </span>
            </div>
            {enabledPaymentAccounts.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {enabledPaymentAccounts.map(({ acct, id }) => {
                  const displayLabel = getPaymentAccountDisplayLabel(acct);
                  return (
                    <span
                      key={id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5DFD3] bg-white px-2 py-1 text-[11px] font-medium text-[#334155]"
                    >
                      <PaymentAccountLogo
                        logoUrl={acct.logoUrl}
                        label={displayLabel}
                        method={acct.method}
                        size="sm"
                      />
                      <span>{displayLabel}</span>
                    </span>
                  );
                })}
              </div>
            )}
            <button
              type="button"
              data-testid="order-summary-pay-now"
              disabled={quote.isEmpty || enabledPaymentAccounts.length === 0}
              onClick={() => openPaymentModalForPlan()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-5 py-3 text-sm font-semibold text-[#FAF8F4] disabled:opacity-50 min-h-[46px] transition-colors"
            >
              <CreditCard className="w-4 h-4" />
              <span>Pay Now &amp; Submit Proof</span>
            </button>
          </div>
        </div>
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
                      {(req.senderName || req.senderBank || req.senderAccountLast4) && (
                        <div className="text-[11px] text-[#526071] mt-0.5">
                          {req.senderName || 'Sender'}
                          {req.senderBank ? ` · ${req.senderBank}` : ''}
                          {req.senderAccountLast4 ? ` · ••••${req.senderAccountLast4}` : ''}
                        </div>
                      )}
                      {req.transactionAt && (
                        <div className="text-[10px] font-mono text-[#526071] mt-0.5">
                          Paid: {formatDateTimeShort(req.transactionAt)}
                        </div>
                      )}
                      {req.status === 'pending' && req.verificationStatus === 'pending' && (
                        <div className="text-[11px] text-amber-700 mt-0.5">
                          Auto-verifying (2-min window) · Saved for approval if delayed
                        </div>
                      )}
                      {req.status === 'pending' &&
                        req.verificationStatus &&
                        req.verificationStatus !== 'pending' &&
                        req.verificationStatus !== 'verified' && (
                          <div className="text-[11px] text-amber-800 mt-0.5">
                            Saved for Super Admin approval: {req.verificationReason || req.verificationStatus.replace('_', ' ')}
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
                        {req.transactionRef ? (
                          req.transactionRef
                        ) : (
                          <span className="font-sans italic text-[11px] text-[#64748B]">
                            Screenshot only
                          </span>
                        )}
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

      {/* Dedicated Submit Payment Proof Modal Popup */}
      {paymentModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Submit Payment Proof"
            data-testid="payment-proof-modal"
            className="fixed inset-0 z-[70] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 animate-popup-backdrop-in"
            onClick={() => setPaymentModalOpen(false)}
          >
            <div
              className="w-full max-w-2xl max-h-[92dvh] overflow-y-auto rounded-2xl bg-[#FAF8F4] border border-[#E5DFD3] shadow-2xl animate-popup-in"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Sticky Modal Header */}
              <div className="sticky top-0 z-10 bg-white border-b border-[#E5DFD3] px-5 py-4 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h4 className="font-display text-lg font-semibold text-[#1E293B]">
                    Submit Payment Proof
                  </h4>
                  <p className="text-xs text-[#526071] mt-0.5 truncate">
                    {quote.planName
                      ? `${quote.planName} (${formatCycleLabel(quote.billingCycle)})`
                      : 'Add-On Order'}
                    {quote.smsCreditsAdded > 0
                      ? ` + ${quote.smsCreditsAdded.toLocaleString('en-PK')} SMS`
                      : ''}
                    {quote.includeProDesign ? ` + Pro Design` : ''}
                    {quote.aiScanCreditsAdded > 0
                      ? ` + ${quote.aiScanCreditsAdded.toLocaleString('en-PK')} AI Scans`
                      : ''}{' '}
                    ·{' '}
                    <span className="font-mono font-bold text-[#1B4332]">
                      {formatPkr(quote.totalAmountPkr)}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close payment modal"
                  onClick={() => setPaymentModalOpen(false)}
                  className="p-2 rounded-lg text-[#526071] hover:bg-[#F3EFE6] hover:text-[#1E293B] shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form
                onSubmit={(e) => void handleSubmitRequest(e)}
                onPaste={(e) => {
                  const items = e.clipboardData?.items;
                  if (!items || uploadingProof) return;
                  for (let i = 0; i < items.length; i += 1) {
                    const item = items[i];
                    if (item.kind === 'file' && item.type.startsWith('image/')) {
                      const pasted = item.getAsFile();
                      if (pasted) {
                        e.preventDefault();
                        void handleUploadProof(pasted);
                        return;
                      }
                    }
                  }
                }}
                className="p-5 space-y-5"
              >
                {/* 1. Select Receiving Wallet / Bank */}
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#1E293B]">
                      1. Select Wallet / Bank &amp; Transfer {formatPkr(quote.totalAmountPkr)}
                    </span>
                    {activePaymentAccount &&
                      isPaymentAccountAutoVerifyEnabled(activePaymentAccount) && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-[#1B4332]/25 bg-[#1B4332]/[0.07] px-2 py-0.5 text-[10px] font-semibold text-[#1B4332]">
                          <Zap className="w-3 h-3" />
                          <span>Auto-verify (~2 min)</span>
                        </span>
                      )}
                  </div>

                  {enabledPaymentAccounts.length === 0 ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-900">
                      No wallets or bank accounts are currently enabled. Please contact support before sending payment.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 rounded-xl bg-[#F3EFE6] p-1">
                      {enabledPaymentAccounts.map(({ acct, id }) => {
                        const isActive = activeAccountEntry?.id === id;
                        const displayLabel = getPaymentAccountDisplayLabel(acct);
                        const acctAuto = isPaymentAccountAutoVerifyEnabled(acct);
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
                            {acctAuto && (
                              <Zap className="w-3 h-3 text-[#1B4332] shrink-0" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {activePaymentAccount && (
                    <div className="rounded-xl border border-[#E5DFD3] bg-white p-3.5 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2 font-semibold text-[#1E293B]">
                        <div className="flex items-center gap-2 min-w-0">
                          <PaymentAccountLogo
                            logoUrl={activePaymentAccount.logoUrl}
                            label={getPaymentAccountDisplayLabel(activePaymentAccount)}
                            method={activePaymentAccount.method}
                            size="md"
                          />
                          <span className="truncate">
                            {activePaymentAccount.bankName ||
                              getPaymentAccountDisplayLabel(activePaymentAccount)}
                          </span>
                        </div>
                        {isPaymentAccountAutoVerifyEnabled(activePaymentAccount) ? (
                          <span className="text-[10px] font-semibold text-[#1B4332] shrink-0">
                            Auto-verify enabled
                          </span>
                        ) : (
                          <span className="text-[10px] font-medium text-[#526071] shrink-0">
                            Manual approval
                          </span>
                        )}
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
                          onClick={() =>
                            void handleCopy('modal-number', activePaymentAccount.accountNumber)
                          }
                          className="inline-flex items-center gap-1.5 font-mono font-semibold tabular-nums text-[#1B4332] hover:underline"
                        >
                          <span>{activePaymentAccount.accountNumber}</span>
                          {copiedField === 'modal-number' ? (
                            <Check className="w-3 h-3" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                      {activePaymentAccount.iban && (
                        <div className="flex items-center justify-between gap-2 min-w-0">
                          <span className="text-[#526071] shrink-0">IBAN</span>
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopy('modal-iban', activePaymentAccount.iban!)
                            }
                            className="inline-flex items-center gap-1.5 font-mono font-semibold tabular-nums text-[#1B4332] hover:underline min-w-0 max-w-full"
                          >
                            <span className="truncate min-w-0">
                              {activePaymentAccount.iban}
                            </span>
                            {copiedField === 'modal-iban' ? (
                              <Check className="w-3 h-3 shrink-0" />
                            ) : (
                              <Copy className="w-3 h-3 shrink-0" />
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

                {/* Error & Success Feedback inside Modal */}
                {formError && (
                  <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span>{formError}</span>
                  </div>
                )}
                {formSuccess && (
                  <div
                    data-testid="payment-submit-status"
                    className={`rounded-xl border px-3.5 py-3 text-xs flex items-start gap-2.5 ${
                      formNoticeTone === 'warning'
                        ? 'border-amber-200 bg-amber-50 text-amber-950'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-950'
                    }`}
                  >
                    {formNoticeTone === 'warning' ? (
                      autoVerifyCountdownSec > 0 ? (
                        <Loader2 className="w-4 h-4 text-amber-700 shrink-0 mt-0.5 animate-spin" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      )
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-[#1B4332] shrink-0 mt-0.5" />
                    )}
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="font-medium leading-relaxed">{formSuccess}</div>
                      {autoVerifyOrderId && autoVerifyCountdownSec > 0 && (
                        <div className="inline-flex items-center gap-1.5 font-mono font-bold text-amber-900">
                          <Clock className="w-3.5 h-3.5" />
                          <span>
                            Verifying automatically... {formatCountdown(autoVerifyCountdownSec)} remaining
                          </span>
                        </div>
                      )}
                      {autoVerifyTimedOut && (
                        <div className="text-[11px] text-amber-800">
                          No need to re-upload — Super Admin can review and approve it shortly.
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* 2. Screenshot FIRST (Optional) */}
                <div
                  className={`rounded-xl border p-4 space-y-2.5 transition-colors ${
                    isDraggingProof
                      ? 'border-[#1B4332] bg-[#1B4332]/[0.05]'
                      : 'border-[#E5DFD3] bg-white'
                  }`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (!uploadingProof) setIsDraggingProof(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    setIsDraggingProof(false);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDraggingProof(false);
                    if (uploadingProof) return;
                    const file = e.dataTransfer.files?.[0];
                    if (file) void handleUploadProof(file);
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor={proofInputId} className="text-xs font-semibold text-[#1E293B] cursor-pointer">
                      2. Payment Screenshot / PDF{' '}
                      <span className="font-normal text-[#526071]">
                        (Optional — fastest verification)
                      </span>
                    </label>
                    <span className="text-[10px] font-mono text-[#526071]">
                      JPG, PNG, WebP, PDF · max 5 MB
                    </span>
                  </div>
                  <input
                    id={proofInputId}
                    type="file"
                    accept="image/*,application/pdf"
                    disabled={uploadingProof}
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      releasePickerSuspend(4000);
                      if (file) void handleUploadProof(file);
                    }}
                  />
                  <div className="space-y-2.5">
                    <label
                      htmlFor={proofInputId}
                      onPointerDown={beginPickerSuspend}
                      onClick={beginPickerSuspend}
                      className={`relative w-full max-w-full overflow-hidden flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-3.5 py-5 text-xs transition-colors ${
                        uploadingProof ? 'opacity-70 pointer-events-none' : 'cursor-pointer'
                      } ${
                        proofFileName || isDraggingProof
                          ? 'border-[#1B4332]/50 bg-[#1B4332]/[0.04] text-[#1E293B]'
                          : 'border-[#CBD5E1] bg-[#FAF8F4] hover:bg-[#F3EFE6] text-[#1E293B]'
                      }`}
                    >
                      {uploadingProof ? (
                        <div className="inline-flex items-center gap-2 font-semibold">
                          <Loader2 className="w-4 h-4 animate-spin text-[#1B4332]" />
                          <span>Optimizing &amp; uploading receipt...</span>
                        </div>
                      ) : proofFileName ? (
                        <>
                          {proofPreviewUrl && (
                            <img
                              src={proofPreviewUrl}
                              alt="Selected payment receipt preview"
                              className="h-28 w-auto max-w-full rounded-lg border border-[#E5DFD3] object-contain bg-white"
                            />
                          )}
                          <div className="w-full max-w-full min-w-0 flex items-center justify-center gap-1.5 font-semibold text-[#1B4332]">
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span className="min-w-0 truncate">{proofFileName}</span>
                            {proofSizeBytes !== null && (
                              <span className="shrink-0 font-mono text-[10px] text-[#526071] whitespace-nowrap">
                                ({Math.max(1, Math.round(proofSizeBytes / 1024))} KB)
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-[#526071] text-center">
                            Tap to replace receipt screenshot
                          </span>
                        </>
                      ) : (
                        <>
                          <FileUp className="w-5 h-5 text-[#1B4332]" />
                          <span className="font-semibold text-center">
                            Tap to attach payment screenshot or PDF
                          </span>
                          <span className="text-[11px] text-[#526071] text-center">
                            Choose file, drag &amp; drop, or paste (Ctrl+V). Auto-optimized before upload.
                          </span>
                        </>
                      )}
                    </label>
                    {proofKey && !uploadingProof && (
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <span className="text-[11px] text-[#1B4332] font-medium">
                          Screenshot ready — manual fields hidden automatically.
                        </span>
                        <button
                          type="button"
                          aria-label="Remove attached receipt"
                          onClick={() => {
                            setProofKey('');
                            setProofFileName('');
                            setProofMimeType('');
                            setProofSizeBytes(null);
                            setProofPreviewUrl(null);
                          }}
                          className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white hover:bg-red-50 hover:border-red-200 px-2.5 py-1.5 text-[11px] font-semibold text-[#526071] hover:text-red-700"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Remove</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Hide OR divider & all manual fields automatically once a screenshot is attached */}
                {!proofKey && (
                  <>
                {/* OR Divider */}
                <div className="flex items-center gap-3">
                  <div className="h-px flex-1 bg-[#E5DFD3]" />
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#526071] text-center">
                    OR Transaction Details
                  </span>
                  <div className="h-px flex-1 bg-[#E5DFD3]" />
                </div>

                {/* 3. Transaction Details Grid (shown when no screenshot attached) */}
                <div className="rounded-xl border border-[#E5DFD3] bg-white p-4 space-y-3.5">
                  <p className="text-[11px] text-[#526071]">
                    No screenshot attached yet — enter at least your Transaction ID (TID) and Sender Account Name.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-xs font-semibold text-[#526071] mb-1">
                        Transaction ID / TID {!proofKey && <span className="text-red-600">*</span>}
                      </label>
                      <input
                        type="text"
                        value={transactionRef}
                        onChange={(e) => setTransactionRef(e.target.value)}
                        placeholder="e.g. 09876543210"
                        className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2.5 text-sm font-mono focus:outline-none focus:border-[#1B4332]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#526071] mb-1">
                        Sender Account Name {!proofKey && <span className="text-red-600">*</span>}
                      </label>
                      <input
                        type="text"
                        value={senderName}
                        onChange={(e) => setSenderName(e.target.value)}
                        placeholder="Name on wallet / bank account"
                        className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#526071] mb-1">
                        Sender Account No. (Last 4 digits)
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={4}
                        value={senderAccountLast4}
                        onChange={(e) => setSenderAccountLast4(sanitizeLast4Digits(e.target.value))}
                        placeholder="e.g. 4821"
                        className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2.5 text-sm font-mono tracking-widest focus:outline-none focus:border-[#1B4332]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#526071] mb-1">
                        Sender Bank / Wallet
                      </label>
                      <select
                        value={senderBankPreset}
                        onChange={(e) => setSenderBankPreset(e.target.value)}
                        className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
                      >
                        <option value="">Select bank / wallet</option>
                        {COMMON_SENDER_BANKS.map((bank) => (
                          <option key={bank} value={bank}>
                            {bank}
                          </option>
                        ))}
                        <option value="__other__">Other bank / wallet</option>
                      </select>
                    </div>
                    {senderBankPreset === '__other__' && (
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-semibold text-[#526071] mb-1">
                          Custom Sender Bank / Wallet Name
                        </label>
                        <input
                          type="text"
                          value={senderBankCustom}
                          onChange={(e) => setSenderBankCustom(e.target.value)}
                          placeholder="Enter bank or wallet name"
                          className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
                        />
                      </div>
                    )}
                    <div>
                      <label className="block text-xs font-semibold text-[#526071] mb-1">
                        Date &amp; Time of Transaction
                      </label>
                      <input
                        type="datetime-local"
                        value={transactionAt}
                        onChange={(e) => setTransactionAt(e.target.value)}
                        className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2.5 text-sm font-mono focus:outline-none focus:border-[#1B4332]"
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
                </div>
                  </>
                )}

                {/* Modal Footer Actions */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPaymentModalOpen(false)}
                      className="rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-4 py-2.5 text-sm font-semibold text-[#1E293B] min-h-[44px]"
                    >
                      {formSuccess ? 'Done' : 'Cancel'}
                    </button>
                    <WhatsAppSupportButton
                      variant="secondary"
                      size="sm"
                      label="Payment Help"
                      message={`Assalam-o-Alaikum EduNex Support, I need help with payment verification for ${instituteName} (${formatPkr(quote.totalAmountPkr)}).`}
                      testId="payment-modal-whatsapp-support"
                      className="min-h-[44px]"
                    />
                  </div>
                  <button
                    type="submit"
                    data-testid="submit-payment-proof-btn"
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
          </div>,
          document.body,
        )}
    </div>
  );
};
