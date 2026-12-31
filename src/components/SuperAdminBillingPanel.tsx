import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Edit3,
  Eye,
  Loader2,
  Mail,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { OwnerEmailsPanel } from './OwnerEmailsPanel';
import { PaymentAccountLogo } from './PaymentAccountLogo';
import type {
  BillingInstituteSummary,
  BillingOverviewStats,
  BillingPaymentRequest,
  BillingRequestStatus,
  OwnerInstituteDetails,
  PaymentAccountConfig,
  PlanId,
  PlatformBillingConfig,
} from '../types/billing';
import {
  DEFAULT_PLATFORM_BILLING_CONFIG,
  formatCycleLabel,
  formatPkr,
  getEffectiveStudentLimit,
  getPaymentAccountDisplayLabel,
  getPaymentAccountId,
  isExpiredPaidPlan,
  isPaidPlanActive,
  isPaymentAccountAutoVerifyEnabled,
  isPaymentAccountEnabled,
  isProDesignActive,
  MAX_BANK_ACCOUNTS,
  MAX_PAYMENT_LOGO_URL_LENGTH,
  normalizeDisabledFeatures,
  PLATFORM_FEATURE_CATALOG,
} from '../utils/billing';
import type { PlatformFeatureKey } from '../types/billing';
import {
  PLAN_TO_CODE,
  packBillingConfig,
  unpackBillingConfig,
  unpackBillingRequest,
  unpackBillingRequestsTable,
  unpackInstituteSummaryTable,
  unpackOverviewStats,
  unpackSubscription,
  type CompactBillingConfig,
  type CompactBillingRequest,
  type CompactSubTuple,
  type CompactSuperAdminOverviewResponse,
} from '../utils/billingCompact';

interface SuperAdminBillingPanelProps {
  token: string | null;
  onSubscriptionChanged?: () => void;
  onConfigChanged?: (config: PlatformBillingConfig) => void;
}

type AdminSubTab = 'requests' | 'institutes' | 'emails' | 'config';

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-PK', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function formatDateTimeWithClock(iso: string | null | undefined): string {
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

function formatOrderLabel(req: BillingPaymentRequest): string {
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
  return parts.join(' + ') || 'Add-On Order';
}

function toDateInputValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

export const SuperAdminBillingPanel: React.FC<SuperAdminBillingPanelProps> = ({
  token,
  onSubscriptionChanged,
  onConfigChanged,
}) => {
  const [subTab, setSubTab] = useState<AdminSubTab>('institutes');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [stats, setStats] = useState<BillingOverviewStats>({
    pendingRequests: 0,
    approvedRequests: 0,
    rejectedRequests: 0,
    activePaidInstitutes: 0,
    totalInstitutes: 0,
    totalStudents: 0,
    totalTeachers: 0,
    totalClasses: 0,
    estimatedMrrPkr: 0,
    totalApprovedRevenuePkr: 0,
    totalSmsCreditsIssued: 0,
    totalAiScanCreditsIssued: 0,
  });
  const [requests, setRequests] = useState<BillingPaymentRequest[]>([]);
  const [institutes, setInstitutes] = useState<BillingInstituteSummary[]>([]);
  const [configDraft, setConfigDraft] = useState<PlatformBillingConfig>(
    DEFAULT_PLATFORM_BILLING_CONFIG,
  );

  // Filters — default to 'all' so rejected/approved requests never disappear from view
  const [statusFilter, setStatusFilter] = useState<'all' | BillingRequestStatus>('all');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  // Proof modal
  const [proofRequest, setProofRequest] = useState<BillingPaymentRequest | null>(null);
  const [proofBlobUrl, setProofBlobUrl] = useState<string | null>(null);
  const [proofMime, setProofMime] = useState<string>('');
  const [loadingProof, setLoadingProof] = useState(false);
  const [proofError, setProofError] = useState<string | null>(null);

  // Reject modal
  const [rejectTarget, setRejectTarget] = useState<BillingPaymentRequest | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Institute override modal
  const [overrideTarget, setOverrideTarget] = useState<BillingInstituteSummary | null>(null);
  const [overridePlanId, setOverridePlanId] = useState<PlanId>('free');
  const [overrideLimit, setOverrideLimit] = useState<string>('50');
  const [overrideUnlimited, setOverrideUnlimited] = useState(false);
  const [overrideExpiry, setOverrideExpiry] = useState('');
  const [overrideProExpiry, setOverrideProExpiry] = useState('');
  const [overrideSmsDelta, setOverrideSmsDelta] = useState('0');
  const [overrideAiDelta, setOverrideAiDelta] = useState('0');
  const [savingOverride, setSavingOverride] = useState(false);

  // Config save state
  const [savingConfig, setSavingConfig] = useState(false);

  // Major data details modal
  const [detailsTarget, setDetailsTarget] = useState<BillingInstituteSummary | null>(null);
  const [detailsData, setDetailsData] = useState<OwnerInstituteDetails | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);

  const openDetailsModal = async (inst: BillingInstituteSummary) => {
    setDetailsTarget(inst);
    setDetailsData(null);
    setDetailsError(null);
    setLoadingDetails(true);
    try {
      const res = await fetch(
        `/api/super-admin/institutes/${encodeURIComponent(inst.instituteId)}/details`,
        { headers: authHeaders },
      );
      const data = (await res.json().catch(() => ({}))) as {
        details?: OwnerInstituteDetails;
        error?: string;
      };
      if (!res.ok || !data.details) {
        throw new Error(data.error || 'Could not load institute details.');
      }
      setDetailsData(data.details);
    } catch (err) {
      setDetailsError(err instanceof Error ? err.message : 'Unable to load institute details.');
    } finally {
      setLoadingDetails(false);
    }
  };

  const authHeaders = useMemo<Record<string, string>>(() => {
    const h: Record<string, string> = {};
    if (token) h.Authorization = `Bearer ${token}`;
    return h;
  }, [token]);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/super-admin/billing/overview?compact=1', {
        headers: authHeaders,
      });
      const data = (await res.json().catch(() => ({}))) as Partial<CompactSuperAdminOverviewResponse> & {
        error?: string;
      };
      if (!res.ok || !data.st || !data.c) {
        throw new Error(data.error || 'Unable to load Super Admin billing overview.');
      }
      const nextConfig = unpackBillingConfig(data.c);
      setStats(unpackOverviewStats(data.st));
      setRequests(unpackBillingRequestsTable(data.rq, nextConfig));
      setInstitutes(unpackInstituteSummaryTable(data.ins, nextConfig));
      setConfigDraft(nextConfig);
      onConfigChanged?.(nextConfig);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load billing overview.');
    } finally {
      setLoading(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    return () => {
      if (proofBlobUrl) URL.revokeObjectURL(proofBlobUrl);
    };
  }, [proofBlobUrl]);

  const openProofViewer = async (req: BillingPaymentRequest) => {
    setProofRequest(req);
    setProofError(null);
    if (proofBlobUrl) {
      URL.revokeObjectURL(proofBlobUrl);
      setProofBlobUrl(null);
    }
    if (!req.proofKey) {
      setProofError('No receipt file was attached to this request.');
      return;
    }
    setLoadingProof(true);
    try {
      const res = await fetch(`/api/super-admin/billing/proof/${encodeURIComponent(req.id)}`, {
        headers: authHeaders,
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || 'Could not load receipt file.');
      }
      const blob = await res.blob();
      setProofMime(blob.type || req.proofMimeType || 'image/png');
      setProofBlobUrl(URL.createObjectURL(blob));
    } catch (err) {
      setProofError(err instanceof Error ? err.message : 'Could not fetch receipt proof.');
    } finally {
      setLoadingProof(false);
    }
  };

  const closeProofViewer = () => {
    setProofRequest(null);
    if (proofBlobUrl) {
      URL.revokeObjectURL(proofBlobUrl);
      setProofBlobUrl(null);
    }
  };

  const handleApprove = async (req: BillingPaymentRequest) => {
    setBusyId(req.id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/super-admin/billing/requests/${encodeURIComponent(req.id)}/approve?compact=1`,
        {
          method: 'POST',
          headers: authHeaders,
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        r?: CompactBillingRequest;
        s?: CompactSubTuple;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Approval failed.');
      }
      const updatedReq = data.r
        ? unpackBillingRequest(data.r, configDraft)
        : { ...req, status: 'approved' as const, reviewedAt: new Date().toISOString() };
      const updatedSub = data.s ? unpackSubscription(data.s, configDraft) : null;
      const nowMs = Date.now();

      setRequests((prev) => prev.map((item) => (item.id === req.id ? updatedReq : item)));
      if (updatedSub) {
        setInstitutes((prev) =>
          prev.map((inst) =>
            inst.instituteId === req.instituteId
              ? {
                  ...inst,
                  subscription: updatedSub,
                  effectiveStudentLimit: getEffectiveStudentLimit(updatedSub, nowMs, configDraft),
                  proDesignActive: isProDesignActive(updatedSub, nowMs),
                  isExpiredPaidPlan: isExpiredPaidPlan(updatedSub, nowMs),
                  pendingRequestCount: Math.max(0, inst.pendingRequestCount - 1),
                  lastUpdatedAt: updatedSub.updatedAt,
                }
              : inst,
          ),
        );
      }
      setStats((prev) => ({
        ...prev,
        pendingRequests: Math.max(0, prev.pendingRequests - 1),
        approvedRequests: prev.approvedRequests + 1,
        totalApprovedRevenuePkr: prev.totalApprovedRevenuePkr + (req.quote.totalAmountPkr || 0),
        totalSmsCreditsIssued: prev.totalSmsCreditsIssued + (req.quote.smsCreditsAdded || 0),
        totalAiScanCreditsIssued:
          prev.totalAiScanCreditsIssued + (req.quote.aiScanCreditsAdded || 0),
      }));
      setNotice(`Approved ${req.instituteName} (${formatPkr(req.quote.totalAmountPkr)}).`);
      if (proofRequest?.id === req.id) closeProofViewer();
      onSubscriptionChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCheckRequestStatus = async (req: BillingPaymentRequest) => {
    setBusyId(req.id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/billing/requests/${encodeURIComponent(req.id)}/verification-status?compact=1`,
        { headers: authHeaders },
      );
      const data = (await res.json().catch(() => ({}))) as {
        r?: CompactBillingRequest;
        s?: CompactSubTuple;
        vm?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Unable to check verification status.');
      }
      const updatedReq = data.r ? unpackBillingRequest(data.r, configDraft) : null;
      const updatedSub = data.s ? unpackSubscription(data.s, configDraft) : null;
      if (updatedReq) {
        setRequests((prev) => prev.map((item) => (item.id === req.id ? updatedReq : item)));
      }
      if (updatedReq?.status === 'approved') {
        const nowMs = Date.now();
        if (updatedSub) {
          setInstitutes((prev) =>
            prev.map((inst) =>
              inst.instituteId === req.instituteId
                ? {
                    ...inst,
                    subscription: updatedSub,
                    effectiveStudentLimit: getEffectiveStudentLimit(updatedSub, nowMs, configDraft),
                    proDesignActive: isProDesignActive(updatedSub, nowMs),
                    isExpiredPaidPlan: isExpiredPaidPlan(updatedSub, nowMs),
                    pendingRequestCount: Math.max(0, inst.pendingRequestCount - 1),
                    lastUpdatedAt: updatedSub.updatedAt,
                  }
                : inst,
            ),
          );
          setStats((prev) => ({
            ...prev,
            pendingRequests: Math.max(0, prev.pendingRequests - 1),
            approvedRequests: prev.approvedRequests + 1,
            totalApprovedRevenuePkr: prev.totalApprovedRevenuePkr + (req.quote.totalAmountPkr || 0),
            totalSmsCreditsIssued: prev.totalSmsCreditsIssued + (req.quote.smsCreditsAdded || 0),
            totalAiScanCreditsIssued:
              prev.totalAiScanCreditsIssued + (req.quote.aiScanCreditsAdded || 0),
          }));
        }
        setNotice(`WaFlow confirmed and activated ${req.instituteName}.`);
        onSubscriptionChanged?.();
      } else {
        setNotice(data.vm || updatedReq?.verificationReason || 'Still pending verification.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to check verification status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    const target = rejectTarget;
    const reasonText = rejectReason.trim();
    setBusyId(target.id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/super-admin/billing/requests/${encodeURIComponent(target.id)}/reject?compact=1`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({ rr: reasonText }),
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        r?: CompactBillingRequest;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Rejection failed.');
      }
      const updatedReq = data.r
        ? unpackBillingRequest(data.r, configDraft)
        : {
            ...target,
            status: 'rejected' as const,
            rejectionReason: reasonText,
            reviewedAt: new Date().toISOString(),
          };
      // Patch local state directly (0 extra overview reads) and keep rejected row visible
      setRequests((prev) => prev.map((item) => (item.id === target.id ? updatedReq : item)));
      setInstitutes((prev) =>
        prev.map((inst) =>
          inst.instituteId === target.instituteId
            ? { ...inst, pendingRequestCount: Math.max(0, inst.pendingRequestCount - 1) }
            : inst,
        ),
      );
      setStats((prev) => ({
        ...prev,
        pendingRequests: Math.max(0, prev.pendingRequests - 1),
        rejectedRequests: prev.rejectedRequests + 1,
      }));
      if (statusFilter === 'pending') {
        setStatusFilter('all');
      }
      setNotice(`Rejected payment request for ${target.instituteName}. Kept in Rejected tab.`);
      setRejectTarget(null);
      setRejectReason('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rejection failed.');
    } finally {
      setBusyId(null);
    }
  };

  const openOverrideModal = (inst: BillingInstituteSummary) => {
    setOverrideTarget(inst);
    setOverridePlanId(inst.subscription.planId);
    setOverrideUnlimited(inst.subscription.studentLimit === null);
    setOverrideLimit(
      inst.subscription.studentLimit === null ? '' : String(inst.subscription.studentLimit),
    );
    setOverrideExpiry(toDateInputValue(inst.subscription.expiresAt));
    setOverrideProExpiry(toDateInputValue(inst.subscription.proDesignExpiresAt));
    setOverrideSmsDelta('0');
    setOverrideAiDelta('0');
  };

  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overrideTarget) return;
    const target = overrideTarget;
    setSavingOverride(true);
    setError(null);
    setNotice(null);
    try {
      const body: Record<string, unknown> = {
        p: PLAN_TO_CODE[overridePlanId],
        sl: overrideUnlimited
          ? null
          : Math.max(1, Number(overrideLimit) || configDraft.freeStudentLimit),
        ex: overrideExpiry ? new Date(`${overrideExpiry}T23:59:59.000Z`).toISOString() : null,
        pe: overrideProExpiry
          ? new Date(`${overrideProExpiry}T23:59:59.000Z`).toISOString()
          : null,
      };
      const smsDelta = Math.round(Number(overrideSmsDelta) || 0);
      const aiDelta = Math.round(Number(overrideAiDelta) || 0);
      if (smsDelta !== 0) body.sd = smsDelta;
      if (aiDelta !== 0) body.ad = aiDelta;

      const res = await fetch(
        `/api/super-admin/billing/institutes/${encodeURIComponent(target.instituteId)}?compact=1`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify(body),
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        s?: CompactSubTuple;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to update institute subscription.');
      }
      if (data.s) {
        const nextSub = unpackSubscription(data.s, configDraft);
        const nowMs = Date.now();
        const wasPaid = isPaidPlanActive(target.subscription, nowMs);
        const nowPaid = isPaidPlanActive(nextSub, nowMs);
        setInstitutes((prev) =>
          prev.map((inst) =>
            inst.instituteId === target.instituteId
              ? {
                  ...inst,
                  subscription: nextSub,
                  effectiveStudentLimit: getEffectiveStudentLimit(nextSub, nowMs, configDraft),
                  proDesignActive: isProDesignActive(nextSub, nowMs),
                  isExpiredPaidPlan: isExpiredPaidPlan(nextSub, nowMs),
                  lastUpdatedAt: nextSub.updatedAt,
                }
              : inst,
          ),
        );
        setStats((prev) => ({
          ...prev,
          activePaidInstitutes: Math.max(
            0,
            prev.activePaidInstitutes + (nowPaid ? 1 : 0) - (wasPaid ? 1 : 0),
          ),
          totalSmsCreditsIssued: prev.totalSmsCreditsIssued + Math.max(0, smsDelta),
          totalAiScanCreditsIssued: prev.totalAiScanCreditsIssued + Math.max(0, aiDelta),
        }));
      }
      setNotice(`Updated subscription for ${target.name}.`);
      setOverrideTarget(null);
      onSubscriptionChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save override.');
    } finally {
      setSavingOverride(false);
    }
  };

  const handleAddBankAccount = () => {
    setError(null);
    setConfigDraft((prev) => {
      const existingBanks = prev.paymentAccounts.filter((a) => a.method === 'bank');
      if (existingBanks.length >= MAX_BANK_ACCOUNTS) {
        setError(`You can add up to ${MAX_BANK_ACCOUNTS} bank accounts.`);
        return prev;
      }
      const existingIds = new Set(prev.paymentAccounts.map((a, i) => getPaymentAccountId(a, i)));
      let num = existingBanks.length + 1;
      let newId = `bank_${num}`;
      while (existingIds.has(newId)) {
        num += 1;
        newId = `bank_${num}`;
      }
      const newBank: PaymentAccountConfig = {
        id: newId,
        method: 'bank',
        label: `Bank ${num}`,
        bankName: '',
        accountTitle: '',
        accountNumber: '',
        iban: '',
        instructions: 'Use Raast or IBFT transfer and attach your screenshot or PDF receipt.',
        enabled: true,
      };
      return {
        ...prev,
        paymentAccounts: [...prev.paymentAccounts, newBank],
      };
    });
  };

  const handleRemoveBankAccount = (idx: number) => {
    setError(null);
    setConfigDraft((prev) => ({
      ...prev,
      paymentAccounts: prev.paymentAccounts.filter((_, i) => i !== idx),
    }));
  };

  const handleUploadAccountLogo = async (idx: number, file: File) => {
    setError(null);
    const allowedTypes = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']);
    if (!allowedTypes.has(file.type.toLowerCase())) {
      setError('Upload a PNG, JPG, WebP, or GIF logo image (SVG is not supported for security).');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setError('Logo image must be under 4 MB.');
      return;
    }
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Could not read logo file.'));
        reader.onload = () => {
          const img = new Image();
          img.onerror = () => reject(new Error('Selected file is not a valid image.'));
          img.onload = () => {
            const maxDim = 160;
            const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
            const width = Math.max(1, Math.round((img.width || maxDim) * scale));
            const height = Math.max(1, Math.round((img.height || maxDim) * scale));
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              reject(new Error('Canvas is not available in this browser.'));
              return;
            }
            ctx.clearRect(0, 0, width, height);
            ctx.drawImage(img, 0, 0, width, height);
            let encoded = canvas.toDataURL('image/webp', 0.88);
            if (!encoded.startsWith('data:image/webp;base64,')) {
              encoded = canvas.toDataURL('image/png');
            }
            if (encoded.length > MAX_PAYMENT_LOGO_URL_LENGTH) {
              encoded = canvas.toDataURL('image/jpeg', 0.82);
            }
            if (encoded.length > MAX_PAYMENT_LOGO_URL_LENGTH) {
              reject(new Error('Logo is still too large after compression. Use a simpler icon image.'));
              return;
            }
            resolve(encoded);
          };
          img.src = String(reader.result || '');
        };
        reader.readAsDataURL(file);
      });
      setConfigDraft((prev) => ({
        ...prev,
        paymentAccounts: prev.paymentAccounts.map((item, i) =>
          i === idx ? { ...item, logoUrl: dataUrl } : item,
        ),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process logo image.');
    }
  };

  const handleTogglePlatformFeature = (featureKey: PlatformFeatureKey) => {
    setConfigDraft((prev) => {
      const current = normalizeDisabledFeatures(prev.disabledFeatures);
      const isDisabled = current.includes(featureKey);
      const nextDisabled = isDisabled
        ? current.filter((k) => k !== featureKey)
        : normalizeDisabledFeatures([...current, featureKey]);
      return {
        ...prev,
        disabledFeatures: nextDisabled,
      };
    });
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!configDraft.paymentAccounts.some((a) => isPaymentAccountEnabled(a))) {
      setError('Keep at least one wallet or bank account enabled for payments.');
      return;
    }
    setSavingConfig(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/super-admin/billing/config?compact=1', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify(packBillingConfig(configDraft)),
      });
      const data = (await res.json().catch(() => ({}))) as {
        c?: CompactBillingConfig;
        error?: string;
      };
      if (!res.ok || !data.c) {
        throw new Error(data.error || 'Unable to save billing configuration.');
      }
      const nextSaved = unpackBillingConfig(data.c);
      setConfigDraft(nextSaved);
      onConfigChanged?.(nextSaved);
      setNotice('Updated feature availability, payment accounts, and PKR pricing catalog.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save configuration.');
    } finally {
      setSavingConfig(false);
    }
  };

  const filteredRequests = useMemo(() => {
    const q = search.trim().toLowerCase();
    return requests.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.instituteName.toLowerCase().includes(q) ||
        r.instituteCode.toLowerCase().includes(q) ||
        r.transactionRef.toLowerCase().includes(q) ||
        r.senderName.toLowerCase().includes(q)
      );
    });
  }, [requests, statusFilter, search]);

  const filteredInstitutes = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return institutes;
    return institutes.filter(
      (i) => i.name.toLowerCase().includes(q) || i.code.toLowerCase().includes(q),
    );
  }, [institutes, search]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#1B4332]" />
            <h2 className="font-display text-2xl font-semibold text-[#1E293B]">
              Platform Owner Console
            </h2>
          </div>
          <p className="text-sm text-[#526071] mt-0.5">
            Global overview of all institutes, students, teachers, classes, fees, and PKR payment approvals.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading}
          className="whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] min-h-[40px]"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-950 flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#1B4332] shrink-0 mt-0.5" />
          <span>{notice}</span>
        </div>
      )}

      {/* KPI Strip: Major Platform Totals */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-xl border border-[#E5DFD3] bg-white p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#526071]">
            Total Institutes
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#1E293B]">
            {stats.totalInstitutes.toLocaleString('en-PK')}
          </div>
          <div className="mt-0.5 text-xs text-[#526071]">
            {stats.activePaidInstitutes} active paid
          </div>
        </div>

        <div className="rounded-xl border border-[#E5DFD3] bg-white p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#526071]">
            Total Students
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#1E293B]">
            {stats.totalStudents.toLocaleString('en-PK')}
          </div>
          <div className="mt-0.5 text-xs text-[#526071]">Across all registered campuses</div>
        </div>

        <div className="rounded-xl border border-[#E5DFD3] bg-white p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#526071]">
            Total Teachers
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#1E293B]">
            {stats.totalTeachers.toLocaleString('en-PK')}
          </div>
          <div className="mt-0.5 text-xs text-[#526071]">Active faculty profiles</div>
        </div>

        <div className="rounded-xl border border-[#E5DFD3] bg-white p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#526071]">
            Total Classes
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#1E293B]">
            {stats.totalClasses.toLocaleString('en-PK')}
          </div>
          <div className="mt-0.5 text-xs text-[#526071]">Sections &amp; grade levels</div>
        </div>

        <div className="rounded-xl border border-[#E5DFD3] bg-white p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#526071]">
            Pending Proofs
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#1E293B]">
            {stats.pendingRequests}
          </div>
          <div className="mt-0.5 text-xs text-[#526071]">
            {stats.approvedRequests} approved · {stats.rejectedRequests} rejected
          </div>
        </div>

        <div className="rounded-xl border border-[#E5DFD3] bg-white p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#526071]">
            Estimated MRR
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#1B4332]">
            {formatPkr(stats.estimatedMrrPkr)}
          </div>
          <div className="mt-0.5 text-xs text-[#526071] font-mono tabular-nums">
            Approved: {formatPkr(stats.totalApprovedRevenuePkr)}
          </div>
        </div>

        <div className="rounded-xl border border-[#E5DFD3] bg-white p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#526071]">
            SMS Credits Issued
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#1E293B]">
            {stats.totalSmsCreditsIssued.toLocaleString('en-PK')}
          </div>
          <div className="mt-0.5 text-xs text-[#526071]">Prepaid alert packs</div>
        </div>

        <div className="rounded-xl border border-[#E5DFD3] bg-white p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#526071]">
            AI Scans Issued
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#1E293B]">
            {stats.totalAiScanCreditsIssued.toLocaleString('en-PK')}
          </div>
          <div className="mt-0.5 text-xs text-[#526071]">Mark sheet scan credits</div>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap rounded-xl bg-[#F3EFE6] p-1 gap-0.5">
          {(
            [
              { id: 'institutes', label: `Institutes (${stats.totalInstitutes})` },
              { id: 'requests', label: `Payment Queue (${stats.pendingRequests})` },
              { id: 'emails', label: 'Emails' },
              { id: 'config', label: 'Accounts & Pricing' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`whitespace-nowrap inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors min-h-[38px] ${
                subTab === tab.id
                  ? 'bg-white text-[#1E293B] border border-[#E5DFD3]'
                  : 'text-[#526071] hover:text-[#1E293B]'
              }`}
            >
              {tab.id === 'emails' && <Mail className="w-3.5 h-3.5 text-[#1B4332]" />}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        {subTab !== 'config' && subTab !== 'emails' && (
          <div className="flex flex-wrap items-center gap-2">
            {subTab === 'requests' && (
              <div className="inline-flex flex-wrap rounded-xl bg-[#F3EFE6] p-1 gap-0.5">
                {(
                  [
                    { id: 'all', label: `All (${requests.length})` },
                    { id: 'pending', label: `Pending (${stats.pendingRequests})` },
                    { id: 'approved', label: `Approved (${stats.approvedRequests})` },
                    { id: 'rejected', label: `Rejected (${stats.rejectedRequests})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`whitespace-nowrap px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors min-h-[34px] ${
                      statusFilter === tab.id
                        ? 'bg-white text-[#1E293B] border border-[#E5DFD3]'
                        : 'text-[#526071] hover:text-[#1E293B]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            )}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#526071] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search school, code, TID..."
                className="pl-8 pr-3 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs text-[#1E293B] w-56 min-h-[40px]"
              />
            </div>
          </div>
        )}
      </div>

      {/* Tab Content */}
      {subTab === 'emails' ? (
        <OwnerEmailsPanel token={token} embedded />
      ) : loading ? (
        <div className="rounded-xl border border-[#E5DFD3] bg-white p-10 flex items-center justify-center gap-2 text-sm text-[#526071]">
          <Loader2 className="w-4 h-4 animate-spin text-[#1B4332]" />
          <span>Loading console data...</span>
        </div>
      ) : subTab === 'requests' ? (
        <div className="rounded-xl border border-[#E5DFD3] bg-white overflow-hidden">
          {filteredRequests.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#526071]">
              No payment requests match the current filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#FAF8F4] border-b border-[#E5DFD3] text-[11px] font-semibold uppercase tracking-wider text-[#526071]">
                  <tr>
                    <th className="px-4 py-3 whitespace-nowrap">Date</th>
                    <th className="px-4 py-3">Institute</th>
                    <th className="px-4 py-3">Order</th>
                    <th className="px-4 py-3 whitespace-nowrap">Payment / TID</th>
                    <th className="px-4 py-3 whitespace-nowrap text-right">Amount</th>
                    <th className="px-4 py-3 whitespace-nowrap">Status</th>
                    <th className="px-4 py-3 whitespace-nowrap text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5DFD3]">
                  {filteredRequests.map((req) => (
                    <tr key={req.id} className="hover:bg-[#FAF8F4]/60">
                      <td className="px-4 py-3 whitespace-nowrap font-mono tabular-nums text-[#526071]">
                        {formatDateTime(req.createdAt)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#1E293B]">{req.instituteName}</div>
                        <div className="font-mono text-[11px] text-[#526071]">{req.instituteCode}</div>
                      </td>
                      <td className="px-4 py-3 text-[#1E293B]">
                        <div className="font-medium">{formatOrderLabel(req)}</div>
                        {(req.senderName || req.senderBank || req.senderAccountLast4) && (
                          <div className="text-[11px] text-[#526071]">
                            {req.senderName ? `Sender: ${req.senderName}` : 'Sender'}
                            {req.senderBank ? ` · ${req.senderBank}` : ''}
                            {req.senderAccountLast4 ? ` · ••••${req.senderAccountLast4}` : ''}
                          </div>
                        )}
                        {req.transactionAt && (
                          <div className="text-[10px] font-mono text-[#526071] mt-0.5">
                            Paid: {formatDateTimeWithClock(req.transactionAt)}
                          </div>
                        )}
                        {req.verificationStatus === 'pending' && req.status === 'pending' && (
                          <div className="text-[11px] text-amber-700 mt-0.5">
                            Auto-verifying (2-min window) · Saved for approval if delayed
                          </div>
                        )}
                        {req.status === 'pending' &&
                          req.verificationStatus &&
                          req.verificationStatus !== 'pending' &&
                          req.verificationStatus !== 'verified' && (
                            <div className="text-[11px] text-amber-800 mt-0.5">
                              WaFlow hold ({req.verificationStatus.replace('_', ' ')}):{' '}
                              {req.verificationReason || 'Manual review required'}
                            </div>
                          )}
                        {req.status === 'approved' && req.verificationSource === 'waflow' && (
                          <div className="text-[10px] font-semibold text-[#1B4332] mt-0.5">
                            Auto-verified via WaFlow
                          </div>
                        )}
                        {req.status === 'rejected' && req.rejectionReason && (
                          <div className="text-[11px] text-red-700 mt-0.5">
                            Rejected reason: {req.rejectionReason}
                          </div>
                        )}
                        {req.reviewedAt && (
                          <div className="text-[10px] text-[#526071] mt-0.5">
                            Reviewed {formatDateTime(req.reviewedAt)}
                            {req.reviewedByEmail ? ` · ${req.reviewedByEmail}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-medium text-[#1E293B]">
                          {req.paymentAccountLabel || req.paymentMethod}
                        </div>
                        <div className="font-mono tabular-nums text-[#526071]">
                          {req.transactionRef ? (
                            req.transactionRef
                          ) : (
                            <span className="font-sans italic text-[11px] text-[#64748B]">
                              Screenshot only
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-right font-mono font-bold tabular-nums text-[#1E293B]">
                        {formatPkr(req.quote.totalAmountPkr)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`text-[10px] font-bold uppercase tracking-wider ${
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
                        <div className="inline-flex items-center gap-1.5">
                          {req.proofKey && (
                            <button
                              type="button"
                              onClick={() => void openProofViewer(req)}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-2.5 py-1.5 text-[11px] font-semibold text-[#1E293B]"
                            >
                              <Eye className="w-3 h-3" />
                              <span>Proof</span>
                            </button>
                          )}
                          {req.status === 'pending' && (
                            <>
                              {req.proofKey && (
                                <button
                                  type="button"
                                  disabled={busyId === req.id}
                                  onClick={() => void handleCheckRequestStatus(req)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-2.5 py-1.5 text-[11px] font-semibold text-[#1E293B] disabled:opacity-50"
                                >
                                  <RefreshCw className={`w-3 h-3 ${busyId === req.id ? 'animate-spin' : ''}`} />
                                  <span>Check</span>
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={busyId === req.id}
                                onClick={() => void handleApprove(req)}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] px-2.5 py-1.5 text-[11px] font-semibold text-[#FAF8F4] disabled:opacity-50"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>Approve</span>
                              </button>
                              <button
                                type="button"
                                disabled={busyId === req.id}
                                onClick={() => {
                                  setRejectTarget(req);
                                  setRejectReason('');
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 px-2.5 py-1.5 text-[11px] font-semibold text-red-700 disabled:opacity-50"
                              >
                                <XCircle className="w-3 h-3" />
                                <span>Reject</span>
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : subTab === 'institutes' ? (
        <div className="rounded-xl border border-[#E5DFD3] bg-white overflow-hidden">
          {filteredInstitutes.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#526071]">
              No institutes found.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#FAF8F4] border-b border-[#E5DFD3] text-[11px] font-semibold uppercase tracking-wider text-[#526071]">
                  <tr>
                    <th className="px-4 py-3">Institute</th>
                    <th className="px-4 py-3 whitespace-nowrap">Plan</th>
                    <th className="px-4 py-3 whitespace-nowrap text-right">Students</th>
                    <th className="px-4 py-3 whitespace-nowrap text-right">Teachers</th>
                    <th className="px-4 py-3 whitespace-nowrap text-right">Classes</th>
                    <th className="px-4 py-3 whitespace-nowrap">Plan Expiry</th>
                    <th className="px-4 py-3 whitespace-nowrap">Pro Design</th>
                    <th className="px-4 py-3 whitespace-nowrap text-right">SMS / AI Scans</th>
                    <th className="px-4 py-3 whitespace-nowrap text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5DFD3]">
                  {filteredInstitutes.map((inst) => (
                    <tr key={inst.instituteId} className="hover:bg-[#FAF8F4]/60">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#1E293B]">{inst.name}</div>
                        <div className="font-mono text-[11px] text-[#526071]">
                          {inst.code} · {inst.instituteType || 'School'}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="capitalize font-semibold text-[#1E293B]">
                          {inst.subscription.planId}
                        </span>
                        {inst.isExpiredPaidPlan && (
                          <span className="ml-1.5 text-[10px] font-semibold text-red-700">
                            Expired
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-right font-mono tabular-nums text-[#1E293B]">
                        {inst.studentCount} /{' '}
                        {inst.effectiveStudentLimit === null ? '∞' : inst.effectiveStudentLimit}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-right font-mono tabular-nums text-[#1E293B]">
                        {inst.teacherCount}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-right font-mono tabular-nums text-[#1E293B]">
                        {inst.classCount}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap font-mono tabular-nums text-[#526071]">
                        {inst.subscription.planId === 'free'
                          ? 'Never'
                          : formatDateTime(inst.subscription.expiresAt)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap font-mono tabular-nums text-[#526071]">
                        {inst.proDesignActive
                          ? formatDateTime(inst.subscription.proDesignExpiresAt)
                          : 'Inactive'}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-right font-mono tabular-nums text-[#1E293B]">
                        {inst.subscription.smsCredits.toLocaleString('en-PK')} /{' '}
                        {inst.subscription.aiScanCredits.toLocaleString('en-PK')}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void openDetailsModal(inst)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-2.5 py-1.5 text-[11px] font-semibold text-[#1E293B]"
                          >
                            <Eye className="w-3 h-3" />
                            <span>Inspect</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openOverrideModal(inst)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-2.5 py-1.5 text-[11px] font-semibold text-[#1E293B]"
                          >
                            <Edit3 className="w-3 h-3" />
                            <span>Override</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={(e) => void handleSaveConfig(e)} className="space-y-5">
          {/* Receiving Payment Accounts */}
          <div className="rounded-xl border border-[#E5DFD3] bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#1B4332]" />
                <div>
                  <h3 className="font-display text-base font-semibold text-[#1E293B]">
                    PKR Receiving Accounts
                  </h3>
                  <p className="text-[11px] text-[#526071]">
                    Toggle wallets or banks on/off, add multiple banks, and upload logos shown to schools.{' '}
                    <span className="font-semibold text-[#1B4332]">
                      {configDraft.paymentAccounts.filter((a) => isPaymentAccountEnabled(a)).length} of{' '}
                      {configDraft.paymentAccounts.length} enabled
                    </span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleAddBankAccount}
                disabled={
                  configDraft.paymentAccounts.filter((a) => a.method === 'bank').length >=
                  MAX_BANK_ACCOUNTS
                }
                className="whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 rounded-xl border border-[#1B4332]/25 bg-[#1B4332]/5 hover:bg-[#1B4332]/10 px-3 py-2 text-xs font-semibold text-[#1B4332] disabled:opacity-50 min-h-[38px]"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Bank Account</span>
              </button>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
              {configDraft.paymentAccounts.map((acct, idx) => {
                const isEnabled = isPaymentAccountEnabled(acct);
                const cardId = getPaymentAccountId(acct, idx);
                const logoInputId = `payment-logo-input-${cardId}-${idx}`;
                return (
                  <div
                    key={`${cardId}-${idx}`}
                    className={`rounded-xl border p-4 space-y-3 transition-colors ${
                      isEnabled
                        ? 'border-[#E5DFD3] bg-[#FAF8F4]'
                        : 'border-dashed border-slate-300 bg-slate-50/80 opacity-80'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <PaymentAccountLogo
                          logoUrl={acct.logoUrl}
                          label={getPaymentAccountDisplayLabel(acct)}
                          method={acct.method}
                          size="lg"
                        />
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-[#1E293B] truncate">
                            {getPaymentAccountDisplayLabel(acct)}
                          </div>
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#526071]">
                            {acct.method === 'bank' ? 'Bank Transfer' : 'Mobile Wallet'} ·{' '}
                            <span className={isEnabled ? 'text-[#1B4332]' : 'text-slate-500'}>
                              {isEnabled ? 'Enabled' : 'Disabled'}
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isEnabled}
                          aria-label={`Toggle ${getPaymentAccountDisplayLabel(acct)}`}
                          onClick={() =>
                            setConfigDraft((prev) => ({
                              ...prev,
                              paymentAccounts: prev.paymentAccounts.map((item, i) =>
                                i === idx ? { ...item, enabled: !isPaymentAccountEnabled(item) } : item,
                              ),
                            }))
                          }
                          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1B4332]/40 ${
                            isEnabled ? 'bg-[#1B4332]' : 'bg-slate-300'
                          }`}
                        >
                          <span
                            className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                              isEnabled ? 'translate-x-5' : 'translate-x-0.5'
                            }`}
                          />
                        </button>
                        {acct.method === 'bank' && (
                          <button
                            type="button"
                            onClick={() => handleRemoveBankAccount(idx)}
                            aria-label={`Remove ${getPaymentAccountDisplayLabel(acct)}`}
                            title="Remove bank account"
                            className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {!isEnabled && (
                      <div className="text-[11px] text-slate-600 bg-white/80 border border-slate-200 rounded-lg px-2.5 py-1.5">
                        Hidden from schools until re-enabled.
                      </div>
                    )}

                    {/* Auto-Verify Toggle */}
                    {(() => {
                      const autoVerifyOn = isPaymentAccountAutoVerifyEnabled(acct);
                      return (
                        <div
                          className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 ${
                            autoVerifyOn
                              ? 'border-[#1B4332]/25 bg-[#1B4332]/[0.05]'
                              : 'border-[#E5DFD3] bg-white'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#1E293B]">
                              <Zap
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  autoVerifyOn ? 'text-[#1B4332]' : 'text-[#94A3B8]'
                                }`}
                              />
                              <span>
                                Auto-Verify:{' '}
                                <span className={autoVerifyOn ? 'text-[#1B4332]' : 'text-[#526071]'}>
                                  {autoVerifyOn ? 'On (~2 min)' : 'Off (Manual)'}
                                </span>
                              </span>
                            </div>
                            <p className="text-[10px] text-[#526071] leading-snug mt-0.5">
                              Automatically verifies screenshot payments within 2 minutes; otherwise keeps for Super Admin approval.
                            </p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={acct.autoVerify === true}
                            aria-label={`Toggle auto-verify for ${getPaymentAccountDisplayLabel(acct)}`}
                            disabled={!isEnabled}
                            onClick={() =>
                              setConfigDraft((prev) => ({
                                ...prev,
                                paymentAccounts: prev.paymentAccounts.map((item, i) =>
                                  i === idx ? { ...item, autoVerify: !(item.autoVerify === true) } : item,
                                ),
                              }))
                            }
                            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1B4332]/40 disabled:cursor-not-allowed disabled:opacity-50 ${
                              autoVerifyOn ? 'bg-[#1B4332]' : 'bg-slate-300'
                            }`}
                          >
                            <span
                              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                                autoVerifyOn ? 'translate-x-4' : 'translate-x-0.5'
                              }`}
                            />
                          </button>
                        </div>
                      );
                    })()}

                    {/* Logo Upload & URL */}
                    <div className="rounded-lg border border-[#E5DFD3] bg-white p-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-[#526071]">Logo</span>
                        <div className="flex items-center gap-1.5">
                          <input
                            id={logoInputId}
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/gif"
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              if (file) void handleUploadAccountLogo(idx, file);
                            }}
                          />
                          <label
                            htmlFor={logoInputId}
                            className="cursor-pointer inline-flex items-center gap-1 rounded-md border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-2 py-1 text-[11px] font-semibold text-[#1E293B]"
                          >
                            <Upload className="w-3 h-3" />
                            <span>{acct.logoUrl ? 'Change' : 'Upload'}</span>
                          </label>
                          {acct.logoUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setConfigDraft((prev) => ({
                                  ...prev,
                                  paymentAccounts: prev.paymentAccounts.map((item, i) =>
                                    i === idx ? { ...item, logoUrl: undefined } : item,
                                  ),
                                }))
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 hover:bg-red-100 px-2 py-1 text-[11px] font-semibold text-red-700"
                            >
                              <X className="w-3 h-3" />
                              <span>Remove</span>
                            </button>
                          )}
                        </div>
                      </div>
                      <input
                        type="url"
                        placeholder="Or paste https:// logo URL"
                        value={acct.logoUrl && !acct.logoUrl.startsWith('data:') ? acct.logoUrl : ''}
                        onChange={(e) =>
                          setConfigDraft((prev) => ({
                            ...prev,
                            paymentAccounts: prev.paymentAccounts.map((item, i) =>
                              i === idx ? { ...item, logoUrl: e.target.value.trim() || undefined } : item,
                            ),
                          }))
                        }
                        className="w-full rounded-md border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1.5 text-[11px] text-[#1E293B] placeholder:text-slate-400"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-[#526071] mb-1">
                        Display Label
                      </label>
                      <input
                        type="text"
                        value={acct.label}
                        placeholder={acct.method === 'bank' ? 'e.g. Meezan Bank' : acct.method}
                        onChange={(e) =>
                          setConfigDraft((prev) => ({
                            ...prev,
                            paymentAccounts: prev.paymentAccounts.map((item, i) =>
                              i === idx ? { ...item, label: e.target.value } : item,
                            ),
                          }))
                        }
                        className="w-full rounded-lg border border-[#E5DFD3] bg-white px-3 py-2 text-xs"
                      />
                    </div>

                    {acct.method === 'bank' && (
                      <div>
                        <label className="block text-[11px] font-semibold text-[#526071] mb-1">
                          Bank Name
                        </label>
                        <input
                          type="text"
                          value={acct.bankName || ''}
                          placeholder="e.g. Meezan Bank Limited"
                          onChange={(e) =>
                            setConfigDraft((prev) => ({
                              ...prev,
                              paymentAccounts: prev.paymentAccounts.map((item, i) =>
                                i === idx ? { ...item, bankName: e.target.value } : item,
                              ),
                            }))
                          }
                          className="w-full rounded-lg border border-[#E5DFD3] bg-white px-3 py-2 text-xs"
                        />
                      </div>
                    )}
                    <div>
                      <label className="block text-[11px] font-semibold text-[#526071] mb-1">
                        Account Title
                      </label>
                      <input
                        type="text"
                        value={acct.accountTitle}
                        onChange={(e) =>
                          setConfigDraft((prev) => ({
                            ...prev,
                            paymentAccounts: prev.paymentAccounts.map((item, i) =>
                              i === idx ? { ...item, accountTitle: e.target.value } : item,
                            ),
                          }))
                        }
                        className="w-full rounded-lg border border-[#E5DFD3] bg-white px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#526071] mb-1">
                        Account Number
                      </label>
                      <input
                        type="text"
                        value={acct.accountNumber}
                        onChange={(e) =>
                          setConfigDraft((prev) => ({
                            ...prev,
                            paymentAccounts: prev.paymentAccounts.map((item, i) =>
                              i === idx ? { ...item, accountNumber: e.target.value } : item,
                            ),
                          }))
                        }
                        className="w-full rounded-lg border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    {acct.method === 'bank' && (
                      <div>
                        <label className="block text-[11px] font-semibold text-[#526071] mb-1">
                          IBAN
                        </label>
                        <input
                          type="text"
                          value={acct.iban || ''}
                          onChange={(e) =>
                            setConfigDraft((prev) => ({
                              ...prev,
                              paymentAccounts: prev.paymentAccounts.map((item, i) =>
                                i === idx ? { ...item, iban: e.target.value } : item,
                              ),
                            }))
                          }
                          className="w-full rounded-lg border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-mono"
                        />
                      </div>
                    )}
                    <div>
                      <label className="block text-[11px] font-semibold text-[#526071] mb-1">
                        Instructions
                      </label>
                      <textarea
                        rows={2}
                        value={acct.instructions || ''}
                        onChange={(e) =>
                          setConfigDraft((prev) => ({
                            ...prev,
                            paymentAccounts: prev.paymentAccounts.map((item, i) =>
                              i === idx ? { ...item, instructions: e.target.value } : item,
                            ),
                          }))
                        }
                        className="w-full rounded-lg border border-[#E5DFD3] bg-white px-3 py-2 text-xs"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Trial & Base Plan PKR Pricing */}
          <div className="rounded-xl border border-[#E5DFD3] bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-[#1E293B]">
                  Trial &amp; Student Plan Pricing (PKR)
                </h3>
                <p className="text-xs text-[#526071] mt-0.5">
                  Adjust trial duration, student caps, and 3 / 6 / 12 month prices anytime.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <label className="flex items-center gap-2 font-semibold text-[#526071]">
                  <span>Trial Days</span>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={configDraft.trialDays ?? 7}
                    onChange={(e) => {
                      const val = Math.max(1, Math.min(365, Math.round(Number(e.target.value) || 7)));
                      setConfigDraft((prev) => ({
                        ...prev,
                        trialDays: val,
                      }));
                    }}
                    className="w-20 rounded-lg border border-[#E5DFD3] px-2.5 py-1.5 font-mono text-[#1E293B]"
                  />
                </label>
                <label className="flex items-center gap-2 font-semibold text-[#526071]">
                  <span>Trial Students</span>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    value={configDraft.freeStudentLimit}
                    onChange={(e) => {
                      const val = Math.max(1, Math.min(10000, Math.round(Number(e.target.value) || 10)));
                      setConfigDraft((prev) => ({
                        ...prev,
                        freeStudentLimit: val,
                        plans: prev.plans.map((p) =>
                          p.id === 'free' ? { ...p, studentLimit: val } : p,
                        ),
                      }));
                    }}
                    className="w-20 rounded-lg border border-[#E5DFD3] px-2.5 py-1.5 font-mono text-[#1E293B]"
                  />
                </label>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E5DFD3] text-[11px] font-semibold uppercase tracking-wider text-[#526071]">
                  <tr>
                    <th className="py-2 pr-4">Plan Name</th>
                    <th className="py-2 px-2">Student Limit</th>
                    <th className="py-2 px-2">3 Months</th>
                    <th className="py-2 px-2">6 Months</th>
                    <th className="py-2 px-2">12 Months</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5DFD3]">
                  {configDraft.plans.map((plan, idx) => (
                    <tr key={plan.id}>
                      <td className="py-2.5 pr-4">
                        <input
                          type="text"
                          value={plan.name}
                          onChange={(e) => {
                            const val = e.target.value;
                            setConfigDraft((prev) => ({
                              ...prev,
                              plans: prev.plans.map((p, i) =>
                                i === idx ? { ...p, name: val } : p,
                              ),
                            }));
                          }}
                          className="w-40 rounded-lg border border-[#E5DFD3] px-2.5 py-1.5 text-xs font-semibold text-[#1E293B]"
                        />
                      </td>
                      <td className="py-2.5 px-2">
                        <input
                          type="number"
                          min={1}
                          value={plan.id === 'free' ? configDraft.freeStudentLimit : plan.studentLimit ?? 100}
                          onChange={(e) => {
                            const val = Math.max(1, Number(e.target.value) || 10);
                            setConfigDraft((prev) => ({
                              ...prev,
                              ...(plan.id === 'free' ? { freeStudentLimit: val } : {}),
                              plans: prev.plans.map((p, i) =>
                                i === idx ? { ...p, studentLimit: val } : p,
                              ),
                            }));
                          }}
                          className="w-24 rounded-lg border border-[#E5DFD3] px-2.5 py-1.5 font-mono"
                        />
                      </td>
                      {(['3m', '6m', '12m'] as const).map((cycle) => (
                        <td key={cycle} className="py-2.5 px-2">
                          <input
                            type="number"
                            min={0}
                            disabled={plan.id === 'free'}
                            value={plan.pricing[cycle]}
                            onChange={(e) => {
                              const val = Math.max(0, Number(e.target.value) || 0);
                              setConfigDraft((prev) => ({
                                ...prev,
                                plans: prev.plans.map((p, i) =>
                                  i === idx ? { ...p, pricing: { ...p.pricing, [cycle]: val } } : p,
                                ),
                              }));
                            }}
                            className="w-28 rounded-lg border border-[#E5DFD3] px-2.5 py-1.5 font-mono disabled:bg-[#F3EFE6]"
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 pt-3 border-t border-[#E5DFD3]">
              <div className="space-y-2">
                <div className="text-xs font-semibold text-[#1E293B]">Pro Design (PKR)</div>
                {(['3m', '6m', '12m'] as const).map((cycle) => (
                  <div key={cycle} className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#526071]">{formatCycleLabel(cycle)}</span>
                    <input
                      type="number"
                      min={0}
                      value={configDraft.proDesign.pricing[cycle]}
                      onChange={(e) => {
                        const val = Math.max(0, Number(e.target.value) || 0);
                        setConfigDraft((prev) => ({
                          ...prev,
                          proDesign: {
                            ...prev.proDesign,
                            pricing: { ...prev.proDesign.pricing, [cycle]: val },
                          },
                        }));
                      }}
                      className="w-28 rounded-lg border border-[#E5DFD3] px-2.5 py-1.5 font-mono"
                    />
                  </div>
                ))}
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-[#1E293B]">SMS Alert Packs (PKR)</div>
                {configDraft.smsPacks.map((pack, idx) => (
                  <div key={pack.id} className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#526071]">{pack.credits} SMS</span>
                    <input
                      type="number"
                      min={0}
                      value={pack.pricePkr}
                      onChange={(e) => {
                        const val = Math.max(0, Number(e.target.value) || 0);
                        setConfigDraft((prev) => ({
                          ...prev,
                          smsPacks: prev.smsPacks.map((p, i) =>
                            i === idx ? { ...p, pricePkr: val } : p,
                          ),
                        }));
                      }}
                      className="w-28 rounded-lg border border-[#E5DFD3] px-2.5 py-1.5 font-mono"
                    />
                  </div>
                ))}
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-[#1E293B]">AI Scan Packs (PKR)</div>
                {configDraft.aiScanPacks.map((pack, idx) => (
                  <div key={pack.id} className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#526071]">{pack.credits} Scans</span>
                    <input
                      type="number"
                      min={0}
                      value={pack.pricePkr}
                      onChange={(e) => {
                        const val = Math.max(0, Number(e.target.value) || 0);
                        setConfigDraft((prev) => ({
                          ...prev,
                          aiScanPacks: prev.aiScanPacks.map((p, i) =>
                            i === idx ? { ...p, pricePkr: val } : p,
                          ),
                        }));
                      }}
                      className="w-28 rounded-lg border border-[#E5DFD3] px-2.5 py-1.5 font-mono"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="pt-4 border-t border-[#E5DFD3] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="font-display text-base font-semibold text-[#1E293B]">
                    Platform Feature Availability
                  </h4>
                  <p className="text-xs text-[#526071] mt-0.5">
                    Temporarily disable any add-on or workspace module globally. Disabled items show{' '}
                    <strong>&ldquo;Temporarily Unavailable&rdquo;</strong> across the app and on public &amp; billing plans.
                  </p>
                </div>
                <span
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                    normalizeDisabledFeatures(configDraft.disabledFeatures).length > 0
                      ? 'border-amber-200 bg-amber-50 text-amber-900'
                      : 'border-emerald-200 bg-emerald-50 text-[#1B4332]'
                  }`}
                >
                  {normalizeDisabledFeatures(configDraft.disabledFeatures).length > 0
                    ? `${normalizeDisabledFeatures(configDraft.disabledFeatures).length} Temporarily Unavailable`
                    : `All ${PLATFORM_FEATURE_CATALOG.length} Features Active`}
                </span>
              </div>

              {(['addon', 'module'] as const).map((groupKind) => {
                const items = PLATFORM_FEATURE_CATALOG.filter((f) => f.category === groupKind);
                const disabledList = normalizeDisabledFeatures(configDraft.disabledFeatures);
                return (
                  <div key={groupKind} className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#526071]">
                      {groupKind === 'addon' ? 'Add-Ons & Credits' : 'Workspace Modules'}
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {items.map((item) => {
                        const isDisabled = disabledList.includes(item.key);
                        return (
                          <button
                            key={item.key}
                            type="button"
                            data-testid={`toggle-feature-${item.key}`}
                            aria-pressed={isDisabled}
                            onClick={() => handleTogglePlatformFeature(item.key)}
                            className={`text-left rounded-xl border p-3 transition-colors cursor-pointer flex items-start justify-between gap-2.5 ${
                              isDisabled
                                ? 'border-amber-300 bg-amber-50/80'
                                : 'border-[#E5DFD3] bg-[#FAF8F4] hover:border-[#1B4332]/40'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-[#1E293B] truncate">
                                {item.label}
                              </div>
                              <div className="text-[11px] text-[#526071] mt-0.5 leading-snug">
                                {item.description}
                              </div>
                            </div>
                            <span
                              className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                                isDisabled
                                  ? 'border-amber-300 bg-white text-amber-900'
                                  : 'border-emerald-200 bg-white text-[#1B4332]'
                              }`}
                            >
                              {isDisabled ? 'Unavailable' : 'Active'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex justify-end pt-3">
              <button
                type="submit"
                disabled={savingConfig}
                className="whitespace-nowrap inline-flex items-center gap-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-5 py-2.5 text-sm font-semibold text-[#FAF8F4] disabled:opacity-50 min-h-[44px]"
              >
                {savingConfig ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    <span>Save Accounts &amp; Pricing</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Proof Preview Modal */}
      {proofRequest && (
        <div
          className="fixed inset-0 z-[80] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 animate-popup-backdrop-in"
          onClick={closeProofViewer}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-2xl rounded-2xl border border-[#E5DFD3] bg-white shadow-2xl overflow-hidden animate-popup-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-[#E5DFD3] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#1E293B] truncate">
                  {proofRequest.instituteName} · {formatPkr(proofRequest.quote.totalAmountPkr)}
                </div>
                <div className="text-xs font-mono text-[#526071] truncate">
                  {(proofRequest.paymentAccountLabel || proofRequest.paymentMethod).toUpperCase()} · TID{' '}
                  {proofRequest.transactionRef}
                </div>
              </div>
              <button
                type="button"
                onClick={closeProofViewer}
                className="p-2 rounded-lg text-[#526071] hover:bg-[#F3EFE6]"
                aria-label="Close proof preview"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 bg-[#FAF8F4] max-h-[65vh] overflow-auto flex items-center justify-center min-h-[240px]">
              {loadingProof ? (
                <div className="flex items-center gap-2 text-sm text-[#526071]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#1B4332]" />
                  <span>Loading receipt proof...</span>
                </div>
              ) : proofError ? (
                <div className="text-xs text-red-700">{proofError}</div>
              ) : proofBlobUrl && proofMime.includes('pdf') ? (
                <iframe
                  title="Payment Proof PDF"
                  src={proofBlobUrl}
                  sandbox=""
                  className="w-full h-[55vh] rounded-lg border border-[#E5DFD3] bg-white"
                />
              ) : proofBlobUrl ? (
                <img
                  src={proofBlobUrl}
                  alt={`Payment receipt ${proofRequest.transactionRef}`}
                  className="max-h-[58vh] w-auto rounded-lg border border-[#E5DFD3] object-contain"
                />
              ) : null}
            </div>
            {proofRequest.status === 'pending' && (
              <div className="px-5 py-3 border-t border-[#E5DFD3] flex justify-end gap-2 bg-white">
                <button
                  type="button"
                  onClick={() => {
                    const target = proofRequest;
                    closeProofViewer();
                    setRejectTarget(target);
                    setRejectReason('');
                  }}
                  className="rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs font-semibold text-red-700"
                >
                  Reject
                </button>
                <button
                  type="button"
                  disabled={busyId === proofRequest.id}
                  onClick={() => void handleApprove(proofRequest)}
                  className="rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] disabled:opacity-50"
                >
                  Approve &amp; Activate
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Reject Reason Modal */}
      {rejectTarget && (
        <div
          className="fixed inset-0 z-[80] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 animate-popup-backdrop-in"
          onClick={() => setRejectTarget(null)}
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleRejectSubmit(e)}
            className="w-full max-w-md rounded-2xl border border-[#E5DFD3] bg-white shadow-2xl p-5 space-y-4 animate-popup-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-[#1E293B]">
                Reject Payment Proof
              </h3>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="p-1.5 rounded-lg text-[#526071] hover:bg-[#F3EFE6]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#526071]">
              {rejectTarget.instituteName} · {formatPkr(rejectTarget.quote.totalAmountPkr)} · TID{' '}
              <span className="font-mono">{rejectTarget.transactionRef}</span>
            </p>
            <div>
              <label className="block text-xs font-semibold text-[#526071] mb-1">
                Reason shown to the school *
              </label>
              <textarea
                rows={3}
                required
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="e.g. Transaction ID not found in JazzCash statement"
                className="w-full rounded-xl border border-[#E5DFD3] px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="rounded-xl border border-[#E5DFD3] px-4 py-2 text-xs font-semibold text-[#1E293B]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === rejectTarget.id || rejectReason.trim().length < 3}
                className="rounded-xl bg-red-700 hover:bg-red-800 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                Confirm Rejection
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Institute Manual Override Modal */}
      {overrideTarget && (
        <div
          className="fixed inset-0 z-[80] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 animate-popup-backdrop-in"
          onClick={() => setOverrideTarget(null)}
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleSaveOverride(e)}
            className="w-full max-w-lg rounded-2xl border border-[#E5DFD3] bg-white shadow-2xl p-5 space-y-4 animate-popup-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-semibold text-[#1E293B]">
                  Override Subscription
                </h3>
                <p className="text-xs text-[#526071]">
                  {overrideTarget.name} ({overrideTarget.code})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOverrideTarget(null)}
                className="p-1.5 rounded-lg text-[#526071] hover:bg-[#F3EFE6]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
              <div>
                <label className="block font-semibold text-[#526071] mb-1">Base Plan</label>
                <select
                  value={overridePlanId}
                  onChange={(e) => {
                    const nextPlan = e.target.value as PlanId;
                    setOverridePlanId(nextPlan);
                    const cfg = configDraft.plans.find((p) => p.id === nextPlan);
                    if (cfg) {
                      setOverrideUnlimited(cfg.studentLimit === null);
                      setOverrideLimit(cfg.studentLimit === null ? '' : String(cfg.studentLimit));
                    }
                  }}
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                >
                  {configDraft.plans.map((plan) => (
                    <option key={plan.id} value={plan.id}>
                      {plan.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-[#526071] mb-1">Student Limit</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    disabled={overrideUnlimited}
                    value={overrideLimit}
                    onChange={(e) => setOverrideLimit(e.target.value)}
                    className="flex-1 rounded-xl border border-[#E5DFD3] px-3 py-2 text-sm font-mono disabled:bg-[#F3EFE6]"
                  />
                  <label className="inline-flex items-center gap-1 whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={overrideUnlimited}
                      onChange={(e) => setOverrideUnlimited(e.target.checked)}
                    />
                    <span>Unlimited</span>
                  </label>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-[#526071] mb-1">Plan Expiry Date</label>
                <input
                  type="date"
                  value={overrideExpiry}
                  onChange={(e) => setOverrideExpiry(e.target.value)}
                  className="w-full rounded-xl border border-[#E5DFD3] px-3 py-2 text-sm font-mono"
                />
              </div>

              <div>
                <label className="block font-semibold text-[#526071] mb-1">Pro Design Expiry</label>
                <input
                  type="date"
                  value={overrideProExpiry}
                  onChange={(e) => setOverrideProExpiry(e.target.value)}
                  className="w-full rounded-xl border border-[#E5DFD3] px-3 py-2 text-sm font-mono"
                />
              </div>

              <div>
                <label className="block font-semibold text-[#526071] mb-1">
                  SMS Credits Delta (current: {overrideTarget.subscription.smsCredits})
                </label>
                <input
                  type="number"
                  value={overrideSmsDelta}
                  onChange={(e) => setOverrideSmsDelta(e.target.value)}
                  placeholder="e.g. +500 or -50"
                  className="w-full rounded-xl border border-[#E5DFD3] px-3 py-2 text-sm font-mono"
                />
              </div>

              <div>
                <label className="block font-semibold text-[#526071] mb-1">
                  AI Scan Delta (current: {overrideTarget.subscription.aiScanCredits})
                </label>
                <input
                  type="number"
                  value={overrideAiDelta}
                  onChange={(e) => setOverrideAiDelta(e.target.value)}
                  placeholder="e.g. +100 or -10"
                  className="w-full rounded-xl border border-[#E5DFD3] px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setOverrideTarget(null)}
                className="rounded-xl border border-[#E5DFD3] px-4 py-2 text-xs font-semibold text-[#1E293B]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingOverride}
                className="rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] disabled:opacity-50"
              >
                {savingOverride ? 'Saving...' : 'Save Override'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Institute Major Data Inspector Modal */}
      {detailsTarget && (
        <div
          className="fixed inset-0 z-[80] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 animate-popup-backdrop-in"
          onClick={() => setDetailsTarget(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-3xl max-h-[85vh] flex flex-col rounded-2xl border border-[#E5DFD3] bg-white shadow-2xl overflow-hidden animate-popup-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-[#E5DFD3] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-display text-lg font-semibold text-[#1E293B] truncate">
                  {detailsTarget.name}
                </h3>
                <p className="text-xs font-mono text-[#526071] truncate">
                  {detailsTarget.code} · {detailsTarget.instituteType || 'School'}
                  {detailsData?.academicYear ? ` · ${detailsData.academicYear}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailsTarget(null)}
                className="p-2 rounded-lg text-[#526071] hover:bg-[#F3EFE6]"
                aria-label="Close institute details"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5">
              {loadingDetails ? (
                <div className="py-12 flex items-center justify-center gap-2 text-sm text-[#526071]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#1B4332]" />
                  <span>Loading institute major data...</span>
                </div>
              ) : detailsError ? (
                <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900">
                  {detailsError}
                </div>
              ) : detailsData ? (
                <>
                  {/* Record Counts */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {[
                      { label: 'Students', value: detailsData.counts.students },
                      { label: 'Teachers', value: detailsData.counts.teachers },
                      { label: 'Classes', value: detailsData.counts.classes },
                      { label: 'Subjects', value: detailsData.counts.subjects },
                      { label: 'Attendance Logs', value: detailsData.counts.attendanceRecords },
                      { label: 'Class Tests', value: detailsData.counts.classTests },
                      { label: 'Grades Recorded', value: detailsData.counts.grades },
                      { label: 'Announcements', value: detailsData.counts.announcements },
                    ].map((stat) => (
                      <div key={stat.label} className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-3">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-[#526071]">
                          {stat.label}
                        </div>
                        <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[#1E293B]">
                          {stat.value.toLocaleString('en-PK')}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Contact + Fees */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div className="rounded-xl border border-[#E5DFD3] p-4 space-y-1.5">
                      <div className="font-semibold text-[#1E293B] mb-2">School Profile</div>
                      <div><span className="text-[#526071]">Email:</span> <span className="font-mono">{detailsData.email || '—'}</span></div>
                      <div><span className="text-[#526071]">Phone:</span> <span className="font-mono">{detailsData.phone || '—'}</span></div>
                      <div><span className="text-[#526071]">Address:</span> {detailsData.address || '—'}</div>
                      <div><span className="text-[#526071]">Created:</span> <span className="font-mono">{formatDateTime(detailsData.createdAt)}</span></div>
                    </div>
                    <div className="rounded-xl border border-[#E5DFD3] p-4 space-y-1.5">
                      <div className="font-semibold text-[#1E293B] mb-2">Fee Ledger Summary</div>
                      <div className="flex justify-between">
                        <span className="text-[#526071]">Total Billed</span>
                        <span className="font-mono font-semibold tabular-nums">{formatPkr(detailsData.fees.totalBilledPkr)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#526071]">Collected</span>
                        <span className="font-mono font-semibold tabular-nums text-[#1B4332]">{formatPkr(detailsData.fees.totalCollectedPkr)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#526071]">Pending</span>
                        <span className="font-mono font-semibold tabular-nums text-amber-700">{formatPkr(detailsData.fees.totalPendingPkr)}</span>
                      </div>
                      <div className="flex justify-between pt-1 border-t border-[#E5DFD3]">
                        <span className="text-[#526071]">Invoices</span>
                        <span className="font-mono tabular-nums">{detailsData.fees.paidCount} paid · {detailsData.fees.unpaidOrPartialCount} open</span>
                      </div>
                    </div>
                  </div>

                  {/* Classes Breakdown */}
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-[#526071] mb-2">
                      Classes ({detailsData.classes.length})
                    </h4>
                    {detailsData.classes.length === 0 ? (
                      <p className="text-xs text-[#526071]">No classes created yet.</p>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                        {detailsData.classes.map((cls) => (
                          <div key={cls.id} className="rounded-lg border border-[#E5DFD3] px-3 py-2 flex items-center justify-between gap-2">
                            <span className="font-medium text-[#1E293B] truncate">{cls.name}</span>
                            <span className="font-mono font-semibold tabular-nums text-[#1B4332] shrink-0">
                              {cls.studentCount}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Teachers Directory */}
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-[#526071] mb-2">
                      Teachers ({detailsData.teachers.length})
                    </h4>
                    {detailsData.teachers.length === 0 ? (
                      <p className="text-xs text-[#526071]">No teachers added yet.</p>
                    ) : (
                      <div className="overflow-x-auto rounded-xl border border-[#E5DFD3]">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-[#FAF8F4] border-b border-[#E5DFD3] text-[10px] font-semibold uppercase tracking-wider text-[#526071]">
                            <tr>
                              <th className="px-3 py-2">Name</th>
                              <th className="px-3 py-2">Subjects</th>
                              <th className="px-3 py-2">Contact</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#E5DFD3]">
                            {detailsData.teachers.map((t) => (
                              <tr key={t.id}>
                                <td className="px-3 py-2 font-medium text-[#1E293B]">{t.fullName}</td>
                                <td className="px-3 py-2 text-[#526071]">{t.subjectFocus || '—'}</td>
                                <td className="px-3 py-2 font-mono text-[#526071]">{t.phone || t.email || '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
