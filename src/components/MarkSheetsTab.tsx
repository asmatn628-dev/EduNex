import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Crop,
  FileDown,
  FileSpreadsheet,
  Loader2,
  Palette,
  Plus,
  ScanLine,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AssessmentType,
  ClassTest,
  GradeRecord,
  InstituteBundle,
} from '../types/school';
import { exportEmptyMarkSheetPdf, resolveInstituteLogoDataUrl } from '../services/pdfGenerator';
import { usePdfDesign } from '../context/PdfDesignContext';
import { FeatureUnavailableBanner } from './FeatureUnavailableBanner';
import { getFeatureUnavailableMessage } from '../utils/billing';
import { LogoCropModal } from './LogoCropModal';
import { validateLogoFile } from '../utils/logoCrop';
import type { ResolvedClassTest } from '../utils/classTests';
import {
  buildBatchGradesFromDetectedReview,
  buildMarksheetGroupRowSlots,
  buildMarksheetScopeOptions,
  buildMarksheetSubjectGroups,
  buildSectionBreakdownLines,
  clampMarksheetFontSize,
  DEFAULT_MARKSHEET_VISIBILITY,
  formatSubjectSectionBadge,
  getSectionExtraBlankCount,
  getShortSectionLabel,
  isSubjectOfferedInSection,
  MARKSHEET_FONT_SIZE_DEFAULT,
  MARKSHEET_FONT_SIZE_MAX,
  MARKSHEET_FONT_SIZE_MIN,
  MARKSHEET_FONT_SIZE_PRESETS,
  normalizeDetectedMarksheet,
  resolveMarksheetScope,
  type DetectedMarksheetPayload,
  type MarksheetClassLayout,
  type MarksheetMaxMarksMode,
  type MarksheetScopeValue,
  type NormalizedDetectedCell,
  type NormalizedDetectedSheet,
} from '../utils/emptyMarksheet';

interface MarkSheetsTabProps {
  bundle: InstituteBundle;
  token: string | null;
  resolvedTests: ResolvedClassTest[];
  initialClassId?: string;
  onSaveBatchGrades?: (entries: Array<Partial<GradeRecord>>) => void;
  onSaveClassTestAndGrades?: (
    test: Partial<ClassTest>,
    entries: Array<Partial<GradeRecord>>,
    notice: string
  ) => void;
  onNotify?: (message: string) => void;
  onAiScanCreditsChange?: (remaining: number) => void;
  onOpenBilling?: () => void;
  aiScanEnabled?: boolean;
}

const TERM_OPTIONS = ['Term 1', 'Term 2', 'Term 3', 'Final Term'] as const;
const ASSESSMENT_TYPES: Array<{ value: AssessmentType; label: string }> = [
  { value: 'test', label: 'Class Test' },
  { value: 'quiz', label: 'Quiz' },
  { value: 'midterm', label: 'Midterm Exam' },
  { value: 'final', label: 'Final Exam' },
  { value: 'homework', label: 'Assignment' },
];

async function prepareUploadPayload(file: File): Promise<{
  base64Data: string;
  mimeType: string;
  previewUrl: string | null;
  sizeLabel: string;
}> {
  const mime = (file.type || '').toLowerCase();
  const formatKb = (bytes: number) =>
    bytes >= 1024 * 1024
      ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.max(1, Math.round(bytes / 1024))} KB`;

  const readAsDataUrl = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Could not read the selected file.'));
      reader.readAsDataURL(blob);
    });

  if (mime === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
    const dataUrl = await readAsDataUrl(file);
    const commaIdx = dataUrl.indexOf(',');
    return {
      base64Data: commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl,
      mimeType: 'application/pdf',
      previewUrl: null,
      sizeLabel: formatKb(file.size),
    };
  }

  // Compress large camera photos cleanly while keeping handwriting sharp
  const rawUrl = await readAsDataUrl(file);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not load the selected image.'));
    el.src = rawUrl;
  });

  const maxEdge = 2000;
  let width = img.naturalWidth || img.width;
  let height = img.naturalHeight || img.height;
  if (Math.max(width, height) > maxEdge) {
    const scale = maxEdge / Math.max(width, height);
    width = Math.round(width * scale);
    height = Math.round(height * scale);
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    const commaIdx = rawUrl.indexOf(',');
    return {
      base64Data: commaIdx !== -1 ? rawUrl.slice(commaIdx + 1) : rawUrl,
      mimeType: mime || 'image/jpeg',
      previewUrl: rawUrl,
      sizeLabel: formatKb(file.size),
    };
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  const compressedUrl = canvas.toDataURL('image/jpeg', 0.86);
  const commaIdx = compressedUrl.indexOf(',');
  const base64Data = commaIdx !== -1 ? compressedUrl.slice(commaIdx + 1) : compressedUrl;
  const approxBytes = Math.floor((base64Data.length * 3) / 4);

  return {
    base64Data,
    mimeType: 'image/jpeg',
    previewUrl: compressedUrl,
    sizeLabel: formatKb(approxBytes),
  };
}

export const MarkSheetsTab: React.FC<MarkSheetsTabProps> = ({
  bundle,
  token,
  resolvedTests,
  initialClassId,
  onSaveBatchGrades,
  onSaveClassTestAndGrades,
  onNotify,
  onAiScanCreditsChange,
  onOpenBilling,
  aiScanEnabled = true,
}) => {
  const { settings: pdfSettings, proDesignEnabled, openPdfDesigner } = usePdfDesign();
  const [mode, setMode] = useState<'print' | 'scan'>('print');
  const [aiCreditsOverride, setAiCreditsOverride] = useState<number | null>(null);
  const [aiServerUnavailable, setAiServerUnavailable] = useState(false);
  const isAiScanAvailable = aiScanEnabled && !aiServerUnavailable;
  const aiScanCredits =
    aiCreditsOverride ?? Math.max(0, Math.floor(bundle.institute.subscription?.aiScanCredits ?? 0));

  React.useEffect(() => {
    setAiCreditsOverride(null);
  }, [bundle.institute.subscription?.aiScanCredits]);

  React.useEffect(() => {
    if (aiScanEnabled) {
      setAiServerUnavailable(false);
    }
  }, [aiScanEnabled]);

  const { classOptions, sectionOptions } = useMemo(
    () => buildMarksheetScopeOptions(bundle.classes, bundle.institute.classCatalog),
    [bundle.classes, bundle.institute.classCatalog]
  );

  const defaultScope: MarksheetScopeValue | '' = useMemo<MarksheetScopeValue | ''>(() => {
    if (initialClassId && initialClassId !== 'all' && bundle.classes.some((c) => c.id === initialClassId)) {
      return `section:${initialClassId}`;
    }
    return classOptions[0]?.value || sectionOptions[0]?.value || '';
  }, [initialClassId, bundle.classes, classOptions, sectionOptions]);

  const [scopeValue, setScopeValue] = useState<MarksheetScopeValue | ''>(defaultScope);
  const [customSubjects, setCustomSubjects] = useState<string[]>([]);
  const [newCustomSubject, setNewCustomSubject] = useState('');

  // Ensure scope stays valid if classes change
  useEffect(() => {
    const validValues = new Set<string>([
      ...classOptions.map((o) => o.value),
      ...sectionOptions.map((o) => o.value),
    ]);
    if (!scopeValue || !validValues.has(scopeValue)) {
      if (defaultScope) setScopeValue(defaultScope);
    }
  }, [classOptions, sectionOptions, scopeValue, defaultScope]);

  const scope = useMemo(() => {
    if (!scopeValue) return null;
    return resolveMarksheetScope({
      scopeValue,
      classes: bundle.classes,
      students: bundle.students,
      subjects: bundle.subjects,
      extraSubjects: customSubjects,
    });
  }, [scopeValue, bundle.classes, bundle.students, bundle.subjects, customSubjects]);

  // Shared sheet / test metadata
  const [selectedTestId, setSelectedTestId] = useState<string>('');
  const [sheetTitle, setSheetTitle] = useState('Monthly Class Test');
  const [term, setTerm] = useState('Term 3');
  const [assessmentType, setAssessmentType] = useState<AssessmentType>('test');
  const [testDate, setTestDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [passingScore, setPassingScore] = useState(40);

  // Selected subjects & full marks upline
  const [selectedSubjectKeys, setSelectedSubjectKeys] = useState<string[]>([]);
  const [maxMarksMode, setMaxMarksMode] = useState<MarksheetMaxMarksMode>('blank');
  const [customMaxByKey, setCustomMaxByKey] = useState<Record<string, string>>({});
  const [applyAllMax, setApplyAllMax] = useState('50');

  // Layout & PDF element visibility options
  const [classLayout, setClassLayout] = useState<MarksheetClassLayout>('combined');
  const [includeLogo, setIncludeLogo] = useState(DEFAULT_MARKSHEET_VISIBILITY.includeLogo);
  const [customLogoOverride, setCustomLogoOverride] = useState<string | null>(null);
  const [includeAdmissionNo, setIncludeAdmissionNo] = useState(DEFAULT_MARKSHEET_VISIBILITY.includeAdmissionNo);
  const [includeTotalColumn, setIncludeTotalColumn] = useState(DEFAULT_MARKSHEET_VISIBILITY.includeTotalColumn);
  const [includeRemarksColumn, setIncludeRemarksColumn] = useState(DEFAULT_MARKSHEET_VISIBILITY.includeRemarksColumn);
  const [includeSubjectBreakdown, setIncludeSubjectBreakdown] = useState(DEFAULT_MARKSHEET_VISIBILITY.includeSubjectBreakdown);
  const [includeDate, setIncludeDate] = useState(DEFAULT_MARKSHEET_VISIBILITY.includeDate);
  const [includePageNumbers, setIncludePageNumbers] = useState(DEFAULT_MARKSHEET_VISIBILITY.includePageNumbers);
  const [includeSummaryCards, setIncludeSummaryCards] = useState(DEFAULT_MARKSHEET_VISIBILITY.includeSummaryCards);
  const [includeNote, setIncludeNote] = useState(DEFAULT_MARKSHEET_VISIBILITY.includeNote);
  const [includeInvigilatorSignature, setIncludeInvigilatorSignature] = useState(DEFAULT_MARKSHEET_VISIBILITY.includeInvigilatorSignature);
  const [includePrincipalSignature, setIncludePrincipalSignature] = useState(DEFAULT_MARKSHEET_VISIBILITY.includePrincipalSignature);
  const [sheetFontSize, setSheetFontSize] = useState<number>(MARKSHEET_FONT_SIZE_DEFAULT);
  const [extraBlankRows, setExtraBlankRows] = useState(2);
  const [extraBlankRowsBySection, setExtraBlankRowsBySection] = useState<Record<string, number>>({});
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const [resolvedLogoPreview, setResolvedLogoPreview] = useState<string | null>(null);
  const [cropState, setCropState] = useState<{
    sourceUrl: string;
    fileName: string;
    isObjectUrl: boolean;
  } | null>(null);

  const closeCropModal = () => {
    setCropState((prev) => {
      if (prev?.isObjectUrl) URL.revokeObjectURL(prev.sourceUrl);
      return null;
    });
  };

  useEffect(() => {
    let cancelled = false;
    void resolveInstituteLogoDataUrl(bundle.institute, token, customLogoOverride).then((url) => {
      if (!cancelled) setResolvedLogoPreview(url);
    });
    return () => {
      cancelled = true;
    };
  }, [bundle.institute, token, customLogoOverride]);

  const handlePickCustomLogo = (file: File | null) => {
    if (!file) return;
    const error = validateLogoFile(file);
    if (error) {
      onNotify?.(error);
      return;
    }
    const objUrl = URL.createObjectURL(file);
    setCropState((prev) => {
      if (prev?.isObjectUrl) URL.revokeObjectURL(prev.sourceUrl);
      return { sourceUrl: objUrl, fileName: file.name || 'marksheet-logo.png', isObjectUrl: true };
    });
    if (logoInputRef.current) logoInputRef.current.value = '';
  };

  // Reset subject selection & section blank rows cleanly whenever the scope changes
  useEffect(() => {
    if (!scope) {
      setSelectedSubjectKeys([]);
      return;
    }
    setSelectedSubjectKeys(scope.allSubjects.map((s) => s.key));
    setCustomMaxByKey((prev) => {
      const next: Record<string, string> = { ...prev };
      for (const s of scope.allSubjects) {
        if (!next[s.key]) {
          next[s.key] = String(s.defaultMaxScore || 100);
        }
      }
      return next;
    });
    setExtraBlankRowsBySection((prev) => {
      const next: Record<string, number> = { ...prev };
      for (const sec of scope.sections) {
        if (next[sec.id] === undefined) {
          next[sec.id] = extraBlankRows;
        }
      }
      return next;
    });
    setSelectedTestId('');
  }, [scopeValue, scope?.sections.map((s) => s.id).join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  const testsInScope = useMemo(() => {
    if (!scope) return [];
    const ids = new Set(scope.sections.map((s) => s.id));
    return resolvedTests.filter((t) => ids.has(t.classId));
  }, [scope, resolvedTests]);

  const handleApplyTestPrefill = (testId: string) => {
    setSelectedTestId(testId);
    if (!testId || testId === '__new__') return;
    const found = testsInScope.find((t) => t.id === testId);
    if (!found) return;
    setSheetTitle(found.title);
    setTerm(found.term || 'Term 3');
    setAssessmentType(found.assessmentType);
    setTestDate(found.testDate || new Date().toISOString().slice(0, 10));
    setPassingScore(found.passingScore || 40);

    const testSubNames = found.subjects.map((s) => s.subject.trim()).filter(Boolean);
    const scopeKeys = new Set((scope?.allSubjects || []).map((s) => s.key));
    const missingFromScope = testSubNames.filter((n) => !scopeKeys.has(n.toLowerCase()));
    if (missingFromScope.length > 0) {
      setCustomSubjects((prev) => {
        const seen = new Set(prev.map((x) => x.toLowerCase()));
        return [...prev, ...missingFromScope.filter((x) => !seen.has(x.toLowerCase()))];
      });
    }
    setSelectedSubjectKeys(testSubNames.map((n) => n.toLowerCase()));
    setMaxMarksMode('custom');
    setCustomMaxByKey((prev) => {
      const next = { ...prev };
      for (const s of found.subjects) {
        next[s.subject.trim().toLowerCase()] = String(Math.round(s.maxScore));
      }
      return next;
    });
  };

  const selectedSubjects = useMemo(() => {
    if (!scope) return [];
    const selectedSet = new Set(selectedSubjectKeys);
    return scope.allSubjects.filter((s) => selectedSet.has(s.key)).map((s) => s.subject);
  }, [scope, selectedSubjectKeys]);

  const subjectInfoByKey = useMemo(
    () => new Map((scope?.allSubjects || []).map((s) => [s.key, s])),
    [scope]
  );

  const customSubjectKeys = useMemo(
    () => customSubjects.map((s) => s.trim().toLowerCase()),
    [customSubjects]
  );
  const customKeySet = useMemo(() => new Set(customSubjectKeys), [customSubjectKeys]);

  const numericMaxByKey = useMemo(() => {
    const map: Record<string, number> = {};
    for (const sub of selectedSubjects) {
      const key = sub.toLowerCase();
      const parsed = Number(customMaxByKey[key]);
      map[key] =
        Number.isFinite(parsed) && parsed > 0
          ? Math.round(parsed)
          : subjectInfoByKey.get(key)?.defaultMaxScore || 100;
    }
    return map;
  }, [selectedSubjects, customMaxByKey, subjectInfoByKey]);

  const totalCustomMax = useMemo(
    () => selectedSubjects.reduce((sum, sub) => sum + (numericMaxByKey[sub.toLowerCase()] || 100), 0),
    [selectedSubjects, numericMaxByKey]
  );

  const breakdownLines = useMemo(() => {
    if (!scope) return [];
    return buildSectionBreakdownLines(scope.sectionBreakdowns, selectedSubjects);
  }, [scope, selectedSubjects]);

  const handleToggleSubject = (key: string) => {
    setSelectedSubjectKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleAddCustomSubject = () => {
    const clean = newCustomSubject.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    const existsInScope = scope?.allSubjects.some((s) => s.key === key);
    if (!existsInScope && !customSubjects.some((s) => s.toLowerCase() === key)) {
      setCustomSubjects((prev) => [...prev, clean]);
    }
    setSelectedSubjectKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
    setCustomMaxByKey((prev) => ({
      ...prev,
      [key]: prev[key] || applyAllMax || '100',
    }));
    setNewCustomSubject('');
  };

  const handleApplyAllMax = () => {
    const num = Number(applyAllMax);
    if (!Number.isFinite(num) || num <= 0) return;
    const cleanVal = String(Math.round(num));
    setCustomMaxByKey((prev) => {
      const next = { ...prev };
      for (const key of selectedSubjectKeys) {
        next[key] = cleanVal;
      }
      return next;
    });
  };

  const runPdfExport = async (
    designMode: 'standard' | 'pro',
    designOverride?: Partial<typeof pdfSettings> | null
  ) => {
    if (!scope || selectedSubjects.length === 0) return;
    const logoDataUrl = includeLogo
      ? resolvedLogoPreview ||
        (await resolveInstituteLogoDataUrl(bundle.institute, token, customLogoOverride))
      : null;
    exportEmptyMarkSheetPdf({
      institute: bundle.institute,
      scope,
      selectedSubjects,
      customSubjectKeys,
      options: {
        title: sheetTitle,
        term,
        assessmentType,
        testDate,
        maxMarksMode,
        customMaxMarksBySubject: numericMaxByKey,
        classLayout,
        includeLogo,
        logoDataUrl,
        includeAdmissionNo,
        includeTotalColumn,
        includeRemarksColumn,
        includeSubjectBreakdown,
        includeDate,
        includePageNumbers,
        includeSummaryCards,
        includeNote,
        includeInvigilatorSignature,
        includePrincipalSignature,
        extraBlankRows,
        extraBlankRowsBySection,
        designMode,
        fontSize: sheetFontSize,
      },
      designOverride: designOverride || pdfSettings,
    });
    onNotify?.(
      `${designMode === 'standard' ? 'Simple' : 'Pro'} mark sheet PDF downloaded for ${scope.label}.`
    );
  };

  // --- AI Sheet Scanning State ---
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadName, setUploadName] = useState<string>('');
  const [uploadSize, setUploadSize] = useState<string>('');
  const [uploadMime, setUploadMime] = useState<string>('');
  const [uploadBase64, setUploadBase64] = useState<string>('');
  const [uploadPreviewUrl, setUploadPreviewUrl] = useState<string | null>(null);
  const [isDetecting, setIsDetecting] = useState(false);
  const [detectError, setDetectError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [rawAiPayload, setRawAiPayload] = useState<DetectedMarksheetPayload | null>(null);
  const [preferDetectedMax, setPreferDetectedMax] = useState(true);
  const [reviewState, setReviewState] = useState<NormalizedDetectedSheet | null>(null);
  const [reviewMaxByKey, setReviewMaxByKey] = useState<Record<string, string>>({});

  const handleFileChosen = async (file: File | null) => {
    if (!file) return;
    setDetectError(null);
    setSaveSuccess(null);
    setRawAiPayload(null);
    setReviewState(null);
    try {
      const prepared = await prepareUploadPayload(file);
      setUploadName(file.name);
      setUploadSize(prepared.sizeLabel);
      setUploadMime(prepared.mimeType);
      setUploadBase64(prepared.base64Data);
      setUploadPreviewUrl(prepared.previewUrl);
    } catch (err) {
      setDetectError(err instanceof Error ? err.message : 'Unable to read file.');
    }
  };

  const clearUploadedFile = () => {
    setUploadName('');
    setUploadSize('');
    setUploadMime('');
    setUploadBase64('');
    setUploadPreviewUrl(null);
    setRawAiPayload(null);
    setReviewState(null);
    setDetectError(null);
    setSaveSuccess(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
  };

  const handleDetectMarks = async () => {
    if (!isAiScanAvailable) {
      setDetectError(getFeatureUnavailableMessage('aiScan'));
      return;
    }
    if (!scope) {
      setDetectError('Select a class or section first.');
      return;
    }
    if (selectedSubjects.length === 0) {
      setDetectError('Select at least one subject to read from the sheet.');
      return;
    }
    if (!uploadBase64 || !uploadMime) {
      setDetectError('Upload a photo or PDF scan of the filled mark sheet first.');
      return;
    }

    setIsDetecting(true);
    setDetectError(null);
    setSaveSuccess(null);

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const sectionLabelById = new Map(
        scope.sections.map((s) => [s.id, getShortSectionLabel(s)])
      );

      const res = await fetch('/api/marks/detect-sheet', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          imageBase64: uploadBase64,
          mimeType: uploadMime,
          classLabel: scope.label,
          sheetTitle: sheetTitle.trim() || undefined,
          students: scope.students.map((s) => ({
            id: s.id,
            rollNo: s.rollNo || '',
            fullName: s.fullName,
            section: sectionLabelById.get(s.classId) || s.section || '',
          })),
          subjects: selectedSubjects.map((sub) => ({
            name: sub,
            maxScore: maxMarksMode === 'custom' ? numericMaxByKey[sub.toLowerCase()] || null : null,
          })),
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        code?: string;
        remainingAiScanCredits?: number;
        detected?: DetectedMarksheetPayload;
      };

      if (typeof data.remainingAiScanCredits === 'number') {
        setAiCreditsOverride(data.remainingAiScanCredits);
        onAiScanCreditsChange?.(data.remainingAiScanCredits);
      }

      if (!res.ok || !data.detected) {
        if (res.status === 503 || data.code === 'FEATURE_TEMP_UNAVAILABLE') {
          setAiServerUnavailable(true);
        }
        if (res.status === 402 || data.code === 'NO_AI_SCAN_CREDITS') {
          setAiCreditsOverride(0);
          onAiScanCreditsChange?.(0);
        }
        throw new Error(data.error || `Scan failed (${res.status}). Please try again.`);
      }

      const payload = data.detected;
      setRawAiPayload(payload);

      if (payload.detectedTitle && (!sheetTitle.trim() || sheetTitle === 'Monthly Class Test')) {
        setSheetTitle(payload.detectedTitle);
      }

      const normalized = normalizeDetectedMarksheet({
        payload,
        students: scope.students,
        classes: bundle.classes,
        subjects: selectedSubjects,
        currentMaxMarksBySubject: numericMaxByKey,
        subjectSectionIdsByKey: subjectInfoByKey,
        preferDetectedMaxMarks: preferDetectedMax,
      });

      setReviewState(normalized);
      const maxStrings: Record<string, string> = {};
      for (const sub of selectedSubjects) {
        const key = sub.toLowerCase();
        maxStrings[key] = String(normalized.appliedMaxMarksBySubject[key] || 100);
      }
      setReviewMaxByKey(maxStrings);
    } catch (err) {
      setDetectError(err instanceof Error ? err.message : 'Unable to detect marks from the sheet.');
    } finally {
      setIsDetecting(false);
    }
  };

  const updateReviewCell = (studentId: string, subjectKey: string, nextValue: string) => {
    setReviewState((prev) => {
      if (!prev) return prev;
      const maxVal = Math.max(1, Number(reviewMaxByKey[subjectKey]) || prev.appliedMaxMarksBySubject[subjectKey] || 100);
      const nextRows = prev.rows.map((row) => {
        if (row.student.id !== studentId) return row;
        const currentCell = row.cells[subjectKey];
        if (!currentCell || currentCell.status === 'na') return row;
        const trimmed = nextValue.trim();
        let nextCell: NormalizedDetectedCell = { ...currentCell, scoreText: nextValue, needsReview: false, warning: undefined };
        if (!trimmed) {
          nextCell = { ...nextCell, score: null, status: 'blank' };
        } else if (/^(a|ab|abs|absent)$/i.test(trimmed)) {
          nextCell = { ...nextCell, score: null, status: 'absent' };
        } else {
          const parsed = Number(trimmed);
          if (!Number.isFinite(parsed) || parsed < 0 || parsed > maxVal) {
            nextCell = {
              ...nextCell,
              score: null,
              status: 'unclear',
              needsReview: true,
              warning: !Number.isFinite(parsed) ? 'Enter a valid number or A' : `Must be 0–${maxVal}`,
            };
          } else {
            nextCell = { ...nextCell, score: parsed, status: 'numeric' };
          }
        }
        return {
          ...row,
          cells: {
            ...row.cells,
            [subjectKey]: nextCell,
          },
        };
      });
      return { ...prev, rows: nextRows };
    });
  };

  const handleSaveDetectedMarks = () => {
    if (!scope || !reviewState) return;
    const cleanTitle = sheetTitle.trim() || 'Scanned Class Test';

    const maxMap: Record<string, number> = {};
    for (const sub of selectedSubjects) {
      const key = sub.toLowerCase();
      const parsed = Number(reviewMaxByKey[key]);
      maxMap[key] = Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 100;
    }

    const { entries, skippedInvalid } = buildBatchGradesFromDetectedReview({
      rows: reviewState.rows,
      subjects: selectedSubjects,
      maxMarksBySubject: maxMap,
      existingGrades: bundle.grades,
      title: cleanTitle,
      assessmentType,
      term,
      testDate,
      passingScore,
    });

    if (entries.length === 0) {
      setDetectError('No valid numeric marks to save yet. Enter scores or fix highlighted cells first.');
      return;
    }

    setDetectError(null);
    const targetExistingTest =
      selectedTestId && selectedTestId !== '__new__'
        ? testsInScope.find((t) => t.id === selectedTestId) || null
        : null;

    if (targetExistingTest && onSaveBatchGrades) {
      onSaveBatchGrades(entries);
      const msg = `Saved ${entries.length} score(s) into "${targetExistingTest.title}"${
        skippedInvalid > 0 ? ` (${skippedInvalid} invalid/out-of-range skipped)` : ''
      }.`;
      setSaveSuccess(msg);
      onNotify?.(msg);
      return;
    }

    // Create/save a ClassTest record per section represented in the saved marks!
    const entriesByClass = new Map<string, Array<Partial<GradeRecord>>>();
    for (const entry of entries) {
      const cid = entry.classId || scope.sections[0]?.id;
      if (!cid) continue;
      const list = entriesByClass.get(cid) || [];
      list.push(entry);
      entriesByClass.set(cid, list);
    }

    if (onSaveClassTestAndGrades) {
      let savedSections = 0;
      for (const [cid, classEntries] of entriesByClass.entries()) {
        const secSubjectsUsed = selectedSubjects
          .filter((sub) =>
            isSubjectOfferedInSection({
              subject: sub,
              classId: cid,
              subjectInfoByKey,
              isCustomSubject: customKeySet.has(sub.toLowerCase()),
            })
          )
          .map((sub) => ({
            subject: sub,
            maxScore: maxMap[sub.toLowerCase()] || 100,
          }));
        const testPayload: Partial<ClassTest> = {
          classId: cid,
          title: cleanTitle,
          assessmentType,
          term,
          testDate,
          subjects: secSubjectsUsed.length > 0 ? secSubjectsUsed : selectedSubjects.map((sub) => ({
            subject: sub,
            maxScore: maxMap[sub.toLowerCase()] || 100,
          })),
          passingScore,
          status: 'conducted',
        };
        savedSections += 1;
        onSaveClassTestAndGrades(
          testPayload,
          classEntries,
          `Saved ${classEntries.length} detected mark(s) to "${cleanTitle}".`
        );
      }
      const summaryMsg = `Saved ${entries.length} detected mark(s) to "${cleanTitle}" across ${savedSections} section(s)${
        skippedInvalid > 0 ? ` (${skippedInvalid} invalid/out-of-range skipped)` : ''
      }.`;
      setSaveSuccess(summaryMsg);
      onNotify?.(summaryMsg);
    } else if (onSaveBatchGrades) {
      onSaveBatchGrades(entries);
      const summaryMsg = `Saved ${entries.length} detected mark(s) to "${cleanTitle}".`;
      setSaveSuccess(summaryMsg);
      onNotify?.(summaryMsg);
    }
  };

  const reviewStats = useMemo(() => {
    if (!reviewState) return null;
    let validNumeric = 0;
    let absent = 0;
    let needsReview = 0;
    for (const row of reviewState.rows) {
      for (const sub of selectedSubjects) {
        const c = row.cells[sub.toLowerCase()];
        if (!c || c.status === 'na' || c.status === 'blank') continue;
        if (c.status === 'absent') absent += 1;
        else if (c.status === 'numeric' && !c.needsReview) validNumeric += 1;
        else if (c.needsReview || c.status === 'unclear') needsReview += 1;
      }
    }
    return { validNumeric, absent, needsReview };
  }, [reviewState, selectedSubjects]);

  const previewGroups = useMemo(() => {
    if (!scope || selectedSubjects.length === 0) return [];
    return buildMarksheetSubjectGroups({
      scope,
      selectedSubjects,
      customSubjectKeys,
      forceSeparatePerSection: scope.kind === 'class' && scope.sections.length > 1 && classLayout === 'separate_pages',
    }).filter((g) => g.subjects.length > 0);
  }, [scope, selectedSubjects, customSubjectKeys, classLayout]);

  return (
    <div className="space-y-5">
      {/* Mode Switcher */}
      <div className="bg-white rounded-2xl border border-[#E5DFD3] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#1E293B]">
            Empty Mark Sheets &amp; Sheet Scanner
          </h2>
          <p className="text-xs text-[#526071] mt-0.5">
            Print clean or Pro empty mark sheets with optional subjects, then scan handwritten marks back into tests.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 bg-[#F3EFE6] rounded-xl self-start shrink-0">
          <button
            type="button"
            onClick={() => setMode('print')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[38px] ${
              mode === 'print'
                ? 'bg-white text-[#1B4332] shadow-sm'
                : 'text-[#526071] hover:text-[#1E293B]'
            }`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Print Empty Sheet</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('scan')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[38px] ${
              mode === 'scan'
                ? 'bg-white text-[#1B4332] shadow-sm'
                : 'text-[#526071] hover:text-[#1E293B]'
            }`}
          >
            <ScanLine className="w-3.5 h-3.5" />
            <span>Scan &amp; Auto-Fill (AI)</span>
            {!isAiScanAvailable && (
              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                Unavailable
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Shared Configuration Card */}
      <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Scope Selector: Class OR Specific Section */}
          <div>
            <label className="block text-xs font-semibold text-[#1E293B] mb-1.5">
              Class or Section
            </label>
            <select
              value={scopeValue}
              onChange={(e) => {
                setScopeValue(e.target.value as MarksheetScopeValue);
                setReviewState(null);
                setRawAiPayload(null);
                setSaveSuccess(null);
              }}
              className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
            >
              {classOptions.length > 0 && (
                <optgroup label="Full Class (All Sections)">
                  {classOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </optgroup>
              )}
              {sectionOptions.length > 0 && (
                <optgroup label="Specific Section">
                  {sectionOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>

          {/* Link/Prefill Existing Class Test */}
          <div>
            <label className="block text-xs font-semibold text-[#1E293B] mb-1.5">
              {mode === 'scan' ? 'Save Marks To Test' : 'Prefill From Test (Optional)'}
            </label>
            <select
              value={selectedTestId}
              onChange={(e) => handleApplyTestPrefill(e.target.value)}
              className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
            >
              <option value="">
                {mode === 'scan' ? 'Create New Test From Sheet' : 'Custom Blank Sheet'}
              </option>
              {testsInScope.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title} ({t.className} · {t.testDate})
                </option>
              ))}
            </select>
          </div>

          {/* Sheet / Test Title */}
          <div>
            <label className="block text-xs font-semibold text-[#1E293B] mb-1.5">
              Sheet / Test Title
            </label>
            <input
              type="text"
              value={sheetTitle}
              onChange={(e) => setSheetTitle(e.target.value)}
              placeholder="e.g., Monthly Test"
              className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
            />
          </div>

          {/* Date */}
          <div>
            <label className="block text-xs font-semibold text-[#1E293B] mb-1.5">
              Date
            </label>
            <input
              type="date"
              value={testDate}
              onChange={(e) => setTestDate(e.target.value)}
              className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-[#1E293B] mb-1.5">
              Term
            </label>
            <select
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
            >
              {TERM_OPTIONS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1E293B] mb-1.5">
              Assessment Type
            </label>
            <select
              value={assessmentType}
              onChange={(e) => setAssessmentType(e.target.value as AssessmentType)}
              className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
            >
              {ASSESSMENT_TYPES.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          {mode === 'scan' ? (
            <div>
              <label className="block text-xs font-semibold text-[#1E293B] mb-1.5">
                Passing Threshold (%)
              </label>
              <input
                type="number"
                min={1}
                max={100}
                value={passingScore}
                onChange={(e) => setPassingScore(Math.max(1, Math.min(100, Number(e.target.value) || 40)))}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
              />
            </div>
          ) : (
            (() => {
              const sectionsInScope = scope?.sections || [];
              const isMultiSec = sectionsInScope.length > 1;
              const perSecCounts = sectionsInScope.map((sec) =>
                getSectionExtraBlankCount({
                  classId: sec.id,
                  defaultExtraBlankRows: extraBlankRows,
                  extraBlankRowsBySection,
                })
              );
              const allSameCount =
                perSecCounts.length === 0
                  ? extraBlankRows
                  : perSecCounts.every((c) => c === perSecCounts[0])
                  ? perSecCounts[0]
                  : null;
              const selectValue = allSameCount !== null ? String(allSameCount) : 'mixed';
              return (
                <div>
                  <label className="block text-xs font-semibold text-[#1E293B] mb-1.5">
                    {isMultiSec ? 'Extra Blank Rows (For All Sections)' : 'Extra Blank Rows'}
                  </label>
                  <select
                    value={selectValue}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (!Number.isFinite(val)) return;
                      setExtraBlankRows(val);
                      if (sectionsInScope.length > 0) {
                        setExtraBlankRowsBySection((prev) => {
                          const next = { ...prev };
                          for (const sec of sectionsInScope) {
                            next[sec.id] = val;
                          }
                          return next;
                        });
                      }
                    }}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
                  >
                    {selectValue === 'mixed' && (
                      <option value="mixed" disabled>
                        Custom per section
                      </option>
                    )}
                    <option value="0">None (Exact Roster)</option>
                    <option value="1">+1 Extra Row</option>
                    <option value="2">+2 Extra Rows</option>
                    <option value="3">+3 Extra Rows</option>
                    <option value="5">+5 Extra Rows</option>
                    <option value="10">+10 Extra Rows</option>
                  </select>
                </div>
              );
            })()
          )}
        </div>

        {/* Optional Subjects Selector */}
        <div className="border-t border-[#E5DFD3] pt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wide text-[#1E293B]">
                Optional Subjects ({selectedSubjects.length} selected)
              </h3>
              <p className="text-[11px] text-[#526071] mt-0.5">
                {scope?.subjectsDifferAcrossSections
                  ? 'Sections in this class have different subjects. Choose which subjects to include.'
                  : 'Select only the subjects needed for this sheet or add a custom optional subject.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => scope && setSelectedSubjectKeys(scope.allSubjects.map((s) => s.key))}
                className="px-2.5 py-1 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] text-[11px] font-semibold text-[#1E293B]"
              >
                Select All
              </button>
              {scope?.subjectsDifferAcrossSections && (
                <button
                  type="button"
                  onClick={() =>
                    setSelectedSubjectKeys(
                      scope.allSubjects.filter((s) => s.isSharedByAllSections).map((s) => s.key)
                    )
                  }
                  className="px-2.5 py-1 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] text-[11px] font-semibold text-[#1B4332]"
                >
                  Shared Only
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedSubjectKeys([])}
                className="px-2.5 py-1 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] text-[11px] font-semibold text-[#526071]"
              >
                Clear
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {(scope?.allSubjects || []).map((info) => {
              const checked = selectedSubjectKeys.includes(info.key);
              const badge = formatSubjectSectionBadge(info, scope?.sections.length || 1);
              return (
                <button
                  key={info.key}
                  type="button"
                  onClick={() => handleToggleSubject(info.key)}
                  className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition-colors ${
                    checked
                      ? 'border-[#1B4332] bg-[#1B4332]/[0.08] text-[#1B4332]'
                      : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#526071] hover:text-[#1E293B]'
                  }`}
                >
                  <span
                    className={`w-3.5 h-3.5 rounded flex items-center justify-center border text-[10px] ${
                      checked
                        ? 'bg-[#1B4332] border-[#1B4332] text-white'
                        : 'border-[#CBD5E1] bg-white'
                    }`}
                  >
                    {checked ? '✓' : ''}
                  </span>
                  <span className="font-semibold">{info.subject}</span>
                  {badge && (
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                        info.isSharedByAllSections
                          ? 'bg-white/80 text-[#526071]'
                          : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <input
              type="text"
              value={newCustomSubject}
              onChange={(e) => setNewCustomSubject(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddCustomSubject();
                }
              }}
              placeholder="Add optional subject (e.g., Drawing)..."
              className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-xs w-60 max-w-full focus:outline-none focus:border-[#1B4332]"
            />
            <button
              type="button"
              disabled={!newCustomSubject.trim()}
              onClick={handleAddCustomSubject}
              className="inline-flex items-center gap-1 rounded-xl border border-[#1B4332]/30 bg-white hover:bg-[#F3EFE6] px-3 py-1.5 text-xs font-semibold text-[#1B4332] disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Subject</span>
            </button>
          </div>

          {/* Full-Class Subject Breakdown by Section */}
          {scope && scope.kind === 'class' && scope.sections.length > 1 && (
            <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-[#1E293B]">
                  Full-Class Subject Breakdown by Section
                </div>
                {mode === 'print' && (
                  <div className="inline-flex items-center gap-1 p-0.5 bg-white border border-[#E5DFD3] rounded-lg">
                    <button
                      type="button"
                      onClick={() => setClassLayout('combined')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                        classLayout === 'combined'
                          ? 'bg-[#1B4332] text-white'
                          : 'text-[#526071] hover:text-[#1E293B]'
                      }`}
                    >
                      Combined / Auto-Fit (No N/A)
                    </button>
                    <button
                      type="button"
                      onClick={() => setClassLayout('separate_pages')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                        classLayout === 'separate_pages'
                          ? 'bg-[#1B4332] text-white'
                          : 'text-[#526071] hover:text-[#1E293B]'
                      }`}
                    >
                      Separate Page / Section
                    </button>
                  </div>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {breakdownLines.map((line) => {
                  const secExtra = getSectionExtraBlankCount({
                    classId: line.classId,
                    defaultExtraBlankRows: extraBlankRows,
                    extraBlankRowsBySection,
                  });
                  return (
                    <div
                      key={line.classId}
                      className="rounded-lg bg-white border border-[#E5DFD3] px-3 py-2 text-xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#1B4332]">
                          Section {line.sectionLabel}
                        </span>
                        <span className="text-[11px] text-[#526071]">
                          {line.studentCount} students · {line.subjects.length} subjects
                        </span>
                      </div>
                      <p className="text-[11px] text-[#334155] leading-relaxed">
                        {line.subjects.length > 0 ? line.subjects.join(', ') : 'No subjects selected'}
                      </p>
                      {mode === 'print' && (
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#F3EFE6]">
                          <span className="text-[11px] font-medium text-[#526071]">
                            Empty rows (Sec {line.sectionLabel}):
                          </span>
                          <select
                            value={secExtra}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              setExtraBlankRowsBySection((prev) => ({
                                ...prev,
                                [line.classId]: v,
                              }));
                            }}
                            aria-label={`Extra blank rows for Section ${line.sectionLabel}`}
                            className="rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2 py-1 text-[11px] font-semibold text-[#1B4332] focus:outline-none focus:border-[#1B4332]"
                          >
                            <option value={0}>0 (None)</option>
                            <option value={1}>+1 Row</option>
                            <option value={2}>+2 Rows</option>
                            <option value={3}>+3 Rows</option>
                            <option value={5}>+5 Rows</option>
                            <option value={10}>+10 Rows</option>
                          </select>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Full / Max Marks Upline Config */}
        <div className="border-t border-[#E5DFD3] pt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wide text-[#1E293B]">
                Full / Max Marks Upline
              </h3>
              <p className="text-[11px] text-[#526071] mt-0.5">
                {mode === 'print'
                  ? 'Print a blank line to write full marks by hand, or enter custom full marks per subject.'
                  : 'Used as expected max marks while scanning. Detected upline marks can also update these.'}
              </p>
            </div>
            <div className="inline-flex items-center gap-1 p-1 bg-[#F3EFE6] rounded-xl">
              <button
                type="button"
                onClick={() => setMaxMarksMode('blank')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  maxMarksMode === 'blank'
                    ? 'bg-white text-[#1B4332] shadow-sm'
                    : 'text-[#526071] hover:text-[#1E293B]'
                }`}
              >
                Blank Upline
              </button>
              <button
                type="button"
                onClick={() => setMaxMarksMode('custom')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  maxMarksMode === 'custom'
                    ? 'bg-white text-[#1B4332] shadow-sm'
                    : 'text-[#526071] hover:text-[#1E293B]'
                }`}
              >
                Custom Full Marks
              </button>
            </div>
          </div>

          {maxMarksMode === 'custom' && selectedSubjects.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-[#526071]">Set all subjects to:</span>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  value={applyAllMax}
                  onChange={(e) => setApplyAllMax(e.target.value)}
                  className="w-20 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1 text-xs focus:outline-none focus:border-[#1B4332]"
                />
                <button
                  type="button"
                  onClick={handleApplyAllMax}
                  className="rounded-lg bg-[#1B4332]/10 hover:bg-[#1B4332]/15 text-[#1B4332] px-2.5 py-1 text-xs font-semibold"
                >
                  Apply All
                </button>
                <span className="ml-auto font-semibold text-[#1E293B]">
                  Combined Total: {totalCustomMax}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                {selectedSubjects.map((sub) => {
                  const key = sub.toLowerCase();
                  return (
                    <label
                      key={key}
                      className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 flex flex-col gap-1"
                    >
                      <span className="text-[11px] font-semibold text-[#1E293B] truncate">
                        {sub}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] text-[#526071]">/</span>
                        <input
                          type="number"
                          min={1}
                          max={1000}
                          value={customMaxByKey[key] ?? ''}
                          onChange={(e) =>
                            setCustomMaxByKey((prev) => ({
                              ...prev,
                              [key]: e.target.value,
                            }))
                          }
                          placeholder="100"
                          className="w-full rounded-lg border border-[#E5DFD3] bg-white px-2 py-1 text-xs font-semibold text-[#1B4332] focus:outline-none focus:border-[#1B4332]"
                        />
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* MODE 1: PRINT EMPTY SHEET */}
      {mode === 'print' && (
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5 space-y-5">
          {/* PDF Element Visibility & Logo Selection */}
          <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wide text-[#1E293B]">
                  PDF Sheet Elements (Include or Hide)
                </h3>
                <p className="text-[11px] text-[#526071] mt-0.5">
                  Choose exactly which sections, columns, logo, date, page numbers, and signature lines print on the PDF.
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setIncludeLogo(true);
                    setIncludeAdmissionNo(false);
                    setIncludeTotalColumn(true);
                    setIncludeRemarksColumn(true);
                    setIncludeSubjectBreakdown(true);
                    setIncludeDate(true);
                    setIncludePageNumbers(true);
                    setIncludeSummaryCards(true);
                    setIncludeNote(true);
                    setIncludeInvigilatorSignature(true);
                    setIncludePrincipalSignature(true);
                  }}
                  className="px-2.5 py-1 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] text-[11px] font-semibold text-[#1B4332]"
                >
                  All On
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIncludeLogo(false);
                    setIncludeAdmissionNo(false);
                    setIncludeTotalColumn(false);
                    setIncludeRemarksColumn(false);
                    setIncludeSubjectBreakdown(false);
                    setIncludeDate(false);
                    setIncludePageNumbers(false);
                    setIncludeSummaryCards(false);
                    setIncludeNote(false);
                    setIncludeInvigilatorSignature(false);
                    setIncludePrincipalSignature(false);
                  }}
                  className="px-2.5 py-1 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] text-[11px] font-semibold text-[#526071]"
                >
                  Table Only
                </button>
              </div>
            </div>

            {/* Institute Logo Toggle + Optional Custom Logo Picker */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E5DFD3] bg-white px-3 py-2.5">
              <div className="flex items-center gap-3 min-w-0">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#1E293B] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeLogo}
                    onChange={(e) => setIncludeLogo(e.target.checked)}
                    className="rounded border-[#CBD5E1] text-[#1B4332] focus:ring-[#1B4332]"
                  />
                  <span>Institute Logo</span>
                </label>
                {includeLogo && (
                  <div className="flex items-center gap-2">
                    {resolvedLogoPreview ? (
                      <img
                        src={resolvedLogoPreview}
                        alt="Institute logo preview"
                        className="w-7 h-7 rounded-md object-contain border border-[#E5DFD3] bg-white p-0.5"
                      />
                    ) : (
                      <span className="w-7 h-7 rounded-md bg-[#1B4332] text-[#FAF8F4] text-[10px] font-bold flex items-center justify-center">
                        {(bundle.institute.name || 'EN')
                          .split(/\s+/)
                          .filter(Boolean)
                          .slice(0, 2)
                          .map((w) => w[0]?.toUpperCase() || '')
                          .join('')}
                      </span>
                    )}
                    <span className="text-[11px] text-[#526071] truncate max-w-[160px]">
                      {customLogoOverride
                        ? 'Custom PDF logo'
                        : bundle.institute.logoKey
                        ? 'Saved institute crest'
                        : bundle.institute.logoUrl
                        ? 'Saved institute logo'
                        : 'Initials badge'}
                    </span>
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => handlePickCustomLogo(e.target.files?.[0] || null)}
                />
                <button
                  type="button"
                  onClick={() => logoInputRef.current?.click()}
                  className="px-2.5 py-1 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] text-[11px] font-semibold text-[#1B4332] whitespace-nowrap cursor-pointer"
                >
                  {customLogoOverride ? 'Change Logo' : 'Select & Crop'}
                </button>
                {resolvedLogoPreview && (
                  <button
                    type="button"
                    onClick={() =>
                      setCropState({
                        sourceUrl: customLogoOverride || resolvedLogoPreview,
                        fileName: 'marksheet-logo.png',
                        isObjectUrl: false,
                      })
                    }
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] text-[11px] font-semibold text-[#1E293B] whitespace-nowrap cursor-pointer"
                  >
                    <Crop className="w-3 h-3" />
                    Crop
                  </button>
                )}
                {customLogoOverride && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomLogoOverride(null);
                      if (logoInputRef.current) logoInputRef.current.value = '';
                    }}
                    className="px-2 py-1 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] text-[11px] font-semibold text-[#526071] whitespace-nowrap cursor-pointer"
                  >
                    Use Saved
                  </button>
                )}
              </div>
            </div>

            {/* PDF Font Size Adjuster */}
            <div className="rounded-lg border border-[#E5DFD3] bg-white px-3 py-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-[#1E293B]">PDF Font Size</span>
                  <span className="rounded-md bg-[#1B4332]/10 px-2 py-0.5 text-[11px] font-bold text-[#1B4332] tabular-nums">
                    {sheetFontSize} pt
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {MARKSHEET_FONT_SIZE_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setSheetFontSize(preset.size)}
                      className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold transition-colors ${
                        sheetFontSize === preset.size
                          ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                          : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#526071] hover:text-[#1E293B]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                  {sheetFontSize !== MARKSHEET_FONT_SIZE_DEFAULT && (
                    <button
                      type="button"
                      onClick={() => setSheetFontSize(MARKSHEET_FONT_SIZE_DEFAULT)}
                      className="px-2 py-0.5 rounded-md border border-[#E5DFD3] bg-white text-[11px] font-semibold text-[#526071] hover:bg-[#F3EFE6]"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Decrease font size"
                  disabled={sheetFontSize <= MARKSHEET_FONT_SIZE_MIN}
                  onClick={() => setSheetFontSize((prev) => clampMarksheetFontSize(prev - 0.5))}
                  className="w-7 h-7 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] text-sm font-bold text-[#1E293B] disabled:opacity-40 flex items-center justify-center"
                >
                  −
                </button>
                <input
                  type="range"
                  aria-label="PDF font size slider"
                  min={MARKSHEET_FONT_SIZE_MIN}
                  max={MARKSHEET_FONT_SIZE_MAX}
                  step={0.5}
                  value={sheetFontSize}
                  onChange={(e) => setSheetFontSize(clampMarksheetFontSize(Number(e.target.value)))}
                  className="flex-1 accent-[#1B4332] cursor-pointer"
                />
                <button
                  type="button"
                  aria-label="Increase font size"
                  disabled={sheetFontSize >= MARKSHEET_FONT_SIZE_MAX}
                  onClick={() => setSheetFontSize((prev) => clampMarksheetFontSize(prev + 0.5))}
                  className="w-7 h-7 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] text-sm font-bold text-[#1E293B] disabled:opacity-40 flex items-center justify-center"
                >
                  +
                </button>
              </div>
            </div>

            {/* Granular Element Checkboxes */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-2 text-xs text-[#1E293B]">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeAdmissionNo}
                  onChange={(e) => setIncludeAdmissionNo(e.target.checked)}
                  className="rounded border-[#CBD5E1] text-[#1B4332] focus:ring-[#1B4332]"
                />
                <span>Admission No Column</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeTotalColumn}
                  onChange={(e) => setIncludeTotalColumn(e.target.checked)}
                  className="rounded border-[#CBD5E1] text-[#1B4332] focus:ring-[#1B4332]"
                />
                <span>Blank Total Column</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeRemarksColumn}
                  onChange={(e) => setIncludeRemarksColumn(e.target.checked)}
                  className="rounded border-[#CBD5E1] text-[#1B4332] focus:ring-[#1B4332]"
                />
                <span>Remarks Column</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSubjectBreakdown}
                  onChange={(e) => setIncludeSubjectBreakdown(e.target.checked)}
                  className="rounded border-[#CBD5E1] text-[#1B4332] focus:ring-[#1B4332]"
                />
                <span>SUBJECT BREAKDOWN BY SECTION</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSummaryCards}
                  onChange={(e) => setIncludeSummaryCards(e.target.checked)}
                  className="rounded border-[#CBD5E1] text-[#1B4332] focus:ring-[#1B4332]"
                />
                <span>Summary Cards (Pro)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeDate}
                  onChange={(e) => setIncludeDate(e.target.checked)}
                  className="rounded border-[#CBD5E1] text-[#1B4332] focus:ring-[#1B4332]"
                />
                <span>Date</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includePageNumbers}
                  onChange={(e) => setIncludePageNumbers(e.target.checked)}
                  className="rounded border-[#CBD5E1] text-[#1B4332] focus:ring-[#1B4332]"
                />
                <span>Page No</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeNote}
                  onChange={(e) => setIncludeNote(e.target.checked)}
                  className="rounded border-[#CBD5E1] text-[#1B4332] focus:ring-[#1B4332]"
                />
                <span>Instructions Note</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeInvigilatorSignature}
                  onChange={(e) => setIncludeInvigilatorSignature(e.target.checked)}
                  className="rounded border-[#CBD5E1] text-[#1B4332] focus:ring-[#1B4332]"
                />
                <span>Subject / Invigilating Teacher</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includePrincipalSignature}
                  onChange={(e) => setIncludePrincipalSignature(e.target.checked)}
                  className="rounded border-[#CBD5E1] text-[#1B4332] focus:ring-[#1B4332]"
                />
                <span>Principal / Exam Controller</span>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={!scope || selectedSubjects.length === 0}
              onClick={() => void runPdfExport('standard')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#1E293B]/20 bg-white hover:bg-[#F3EFE6] px-4 py-2.5 text-xs font-semibold text-[#1E293B] disabled:opacity-40 whitespace-nowrap"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>Print Simple PDF</span>
            </button>
            <button
              type="button"
              disabled={!scope || selectedSubjects.length === 0 || !proDesignEnabled}
              onClick={() => void runPdfExport('pro')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2.5 text-xs font-semibold text-[#FAF8F4] disabled:opacity-40 whitespace-nowrap"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>{proDesignEnabled ? 'Print Pro PDF' : 'Pro PDF (Unavailable)'}</span>
            </button>
            <button
              type="button"
              disabled={!scope || selectedSubjects.length === 0}
              onClick={() =>
                openPdfDesigner({
                  title: `Mark Sheet — ${scope?.label || ''}`,
                  instituteName: bundle.institute.name,
                  onExport: (active) => {
                    void runPdfExport(active.mode, active);
                  },
                })
              }
              title="Customize Pro colors, layout & font"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3 py-2.5 text-xs font-semibold text-[#1B4332] disabled:opacity-40 whitespace-nowrap"
            >
              <Palette className="w-3.5 h-3.5" />
              <span>Customize Pro</span>
            </button>
          </div>

          {/* Live Sheet Preview — One Clean Table per Distinct Subject Group (Zero N/A Columns) */}
          {scope && selectedSubjects.length > 0 && previewGroups.length > 0 ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#526071]">
                <span>
                  Preview ({scope.students.length} student{scope.students.length === 1 ? '' : 's'} ·{' '}
                  {previewGroups.length > 1
                    ? `${previewGroups.length} section groups — no N/A columns`
                    : `${selectedSubjects.length} subject${selectedSubjects.length === 1 ? '' : 's'}`}
                  {scope.kind === 'class' && scope.sections.length > 1 && classLayout === 'separate_pages'
                    ? ' · Separate page per section'
                    : ''}
                  )
                </span>
                <span>Shared subjects listed first, unique subjects last</span>
              </div>

              {previewGroups.map((group) => {
                const groupSlots = buildMarksheetGroupRowSlots({
                  sections: group.sections,
                  students: group.students,
                  defaultExtraBlankRows: extraBlankRows,
                  extraBlankRowsBySection,
                });
                const previewSlots =
                  groupSlots.length <= 12
                    ? groupSlots
                    : [
                        ...groupSlots.filter((sl) => !sl.isBlankExtra).slice(0, 5),
                        ...groupSlots.filter((sl) => sl.isBlankExtra).slice(0, 3),
                      ];
                const totalGroupExtra = groupSlots.filter((sl) => sl.isBlankExtra).length;
                const groupShowSec = group.sections.length > 1;
                const groupTotalCustom = group.subjects.reduce(
                  (sum, sub) => sum + (numericMaxByKey[sub.toLowerCase()] || 100),
                  0
                );
                return (
                  <div key={group.key} className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-[#1B4332]">
                      <span>{previewGroups.length > 1 ? group.label : scope.label}</span>
                      <span className="text-[#526071] font-medium">
                        {group.students.length} student{group.students.length === 1 ? '' : 's'}
                        {totalGroupExtra > 0 ? ` + ${totalGroupExtra} blank` : ''} · {group.subjects.length} subject{group.subjects.length === 1 ? '' : 's'}
                      </span>
                    </div>
                    <div className="overflow-x-auto rounded-xl border border-[#E5DFD3]">
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr className="bg-[#1B4332] text-[#FAF8F4]">
                            <th className="border border-[#1B4332]/40 px-2.5 py-2 text-center w-14">Roll</th>
                            {groupShowSec && (
                              <th className="border border-[#1B4332]/40 px-2 py-2 text-center w-12">Sec</th>
                            )}
                            {includeAdmissionNo && (
                              <th className="border border-[#1B4332]/40 px-2.5 py-2 text-center">Adm No</th>
                            )}
                            <th className="border border-[#1B4332]/40 px-3 py-2 text-left min-w-[140px]">Student Name</th>
                            {group.subjects.map((sub) => (
                              <th key={sub} className="border border-[#1B4332]/40 px-2.5 py-2 text-center min-w-[78px]">
                                {sub}
                              </th>
                            ))}
                            {includeTotalColumn && (
                              <th className="border border-[#1B4332]/40 px-2.5 py-2 text-center w-16">Total</th>
                            )}
                            {includeRemarksColumn && (
                              <th className="border border-[#1B4332]/40 px-2.5 py-2 text-left w-24">Remarks</th>
                            )}
                          </tr>
                          <tr className="bg-[#F3EFE6] text-[#1B4332] font-semibold">
                            <th
                              colSpan={
                                2 + (groupShowSec ? 1 : 0) + (includeAdmissionNo ? 1 : 0)
                              }
                              className="border border-[#E5DFD3] px-3 py-1.5 text-center text-[11px]"
                            >
                              Full Marks
                            </th>
                            {group.subjects.map((sub) => (
                              <th key={sub} className="border border-[#E5DFD3] px-2 py-1.5 text-center text-[11px]">
                                {maxMarksMode === 'blank'
                                  ? '_____'
                                  : `/ ${numericMaxByKey[sub.toLowerCase()] || 100}`}
                              </th>
                            ))}
                            {includeTotalColumn && (
                              <th className="border border-[#E5DFD3] px-2 py-1.5 text-center text-[11px]">
                                {maxMarksMode === 'blank' ? '_____' : `/ ${groupTotalCustom}`}
                              </th>
                            )}
                            {includeRemarksColumn && <th className="border border-[#E5DFD3] px-2 py-1.5 text-center" />}
                          </tr>
                        </thead>
                        <tbody>
                          {previewSlots.map((slot, sIdx) => (
                            <tr
                              key={slot.student ? slot.student.id : `blank-${slot.classId}-${sIdx}`}
                              className={slot.isBlankExtra ? 'bg-[#FAF8F4]/50' : 'bg-white even:bg-[#FAF8F4]/70'}
                            >
                              <td className="border border-[#E5DFD3] px-2.5 py-2.5 text-center font-semibold">
                                {slot.student ? slot.student.rollNo || '—' : ''}
                              </td>
                              {groupShowSec && (
                                <td className="border border-[#E5DFD3] px-2 py-2.5 text-center font-semibold text-[#526071]">
                                  {slot.student
                                    ? getShortSectionLabel(
                                        scope.sections.find((s) => s.id === slot.student!.classId) || {
                                          section: slot.student.section,
                                          name: '',
                                        }
                                      )
                                    : slot.sectionLabel}
                                </td>
                              )}
                              {includeAdmissionNo && (
                                <td className="border border-[#E5DFD3] px-2.5 py-2.5 text-center text-[#526071]">
                                  {slot.student ? slot.student.admissionNo || '—' : ''}
                                </td>
                              )}
                              <td className="border border-[#E5DFD3] px-3 py-2.5 font-medium text-[#1E293B]">
                                {slot.student ? (
                                  slot.student.fullName
                                ) : (
                                  <span className="text-[11px] italic text-[#94A3B8]">
                                    Empty row (Sec {slot.sectionLabel})
                                  </span>
                                )}
                              </td>
                              {group.subjects.map((sub) => (
                                <td key={sub} className="border border-[#E5DFD3] px-2 py-2.5 text-center bg-white" />
                              ))}
                              {includeTotalColumn && <td className="border border-[#E5DFD3] px-2 py-2.5" />}
                              {includeRemarksColumn && <td className="border border-[#E5DFD3] px-2 py-2.5" />}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-[#E5DFD3] bg-[#FAF8F4] py-10 text-center text-xs text-[#526071]">
              Select a class/section and at least one subject to preview and print the empty mark sheet.
            </div>
          )}
        </div>
      )}

      {/* MODE 2: SCAN & AUTO-FILL MARKS (AI) */}
      {mode === 'scan' && (
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5 space-y-5">
          {!isAiScanAvailable && (
            <FeatureUnavailableBanner
              title="AI Mark-Sheet Scanning is Temporarily Unavailable"
              message={`${getFeatureUnavailableMessage('aiScan')} Manual mark sheets and printed empty sheets remain available.`}
            />
          )}

          <div className="rounded-xl border border-[#1B4332]/20 bg-[#1B4332]/[0.05] px-4 py-3 flex items-start gap-2.5">
            <Sparkles className="w-4 h-4 text-[#1B4332] shrink-0 mt-0.5" />
            <div className="text-xs text-[#1E293B] leading-relaxed">
              <span className="font-semibold">AI handwriting detection:</span> Upload a clear photo or PDF scan of a filled mark sheet. Gemini vision reads the handwritten marks and upline full marks, maps them to your student roster, and lets you review or edit every score before saving to the test.
            </div>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            className="hidden"
            onChange={(e) => void handleFileChosen(e.target.files?.[0] || null)}
          />
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => void handleFileChosen(e.target.files?.[0] || null)}
          />

          {!uploadBase64 ? (
            <div
              className={`rounded-2xl border-2 border-dashed border-[#E5DFD3] bg-[#FAF8F4] p-8 text-center space-y-4 ${
                isAiScanAvailable ? '' : 'opacity-55 pointer-events-none'
              }`}
            >
              <div className="mx-auto w-12 h-12 rounded-2xl bg-white border border-[#E5DFD3] flex items-center justify-center">
                <Upload className="w-5 h-5 text-[#1B4332]" />
              </div>
              <div>
                <p className="text-sm font-semibold text-[#1E293B]">
                  Upload filled mark sheet photo or PDF
                </p>
                <p className="text-xs text-[#526071] mt-1">
                  Keep all four corner marks visible, shoot straight from above in good lighting. Supports JPG, PNG, WebP, or PDF.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  disabled={!isAiScanAvailable}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2.5 text-xs font-semibold text-[#FAF8F4] disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Choose Photo / PDF</span>
                </button>
                <button
                  type="button"
                  disabled={!isAiScanAvailable}
                  onClick={() => cameraInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-4 py-2.5 text-xs font-semibold text-[#1E293B] disabled:opacity-50"
                >
                  <Camera className="w-3.5 h-3.5 text-[#1B4332]" />
                  <span>Take Photo</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-[#E5DFD3] bg-[#FAF8F4] p-4 flex flex-col sm:flex-row gap-4 sm:items-center justify-between">
              <div className="flex items-center gap-3.5 min-w-0">
                {uploadPreviewUrl ? (
                  <img
                    src={uploadPreviewUrl}
                    alt="Uploaded mark sheet preview"
                    className="w-20 h-20 rounded-xl object-cover border border-[#E5DFD3] bg-white shrink-0"
                  />
                ) : (
                  <div className="w-20 h-20 rounded-xl border border-[#E5DFD3] bg-white flex items-center justify-center shrink-0 text-xs font-bold text-[#1B4332]">
                    PDF
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#1E293B] truncate">{uploadName}</div>
                  <div className="text-xs text-[#526071] mt-0.5">
                    {uploadSize} · Ready for AI mark detection
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-[#334155] mt-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={preferDetectedMax}
                      onChange={(e) => setPreferDetectedMax(e.target.checked)}
                      className="rounded border-[#CBD5E1] text-[#1B4332]"
                    />
                    <span>Use full marks read from sheet upline (if present)</span>
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <span className="font-mono text-[11px] font-semibold tabular-nums text-[#526071] px-2.5 py-2 rounded-lg border border-[#E5DFD3] bg-white">
                  {aiScanCredits} {aiScanCredits === 1 ? 'credit' : 'credits'} left
                </span>
                {aiScanCredits <= 0 && onOpenBilling && isAiScanAvailable ? (
                  <button
                    type="button"
                    onClick={onOpenBilling}
                    className="whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2.5 text-xs font-semibold text-[#FAF8F4]"
                  >
                    <span>Buy AI Scan Pack</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={
                      !isAiScanAvailable ||
                      isDetecting ||
                      !scope ||
                      selectedSubjects.length === 0 ||
                      aiScanCredits <= 0
                    }
                    onClick={() => void handleDetectMarks()}
                    className="whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2.5 text-xs font-semibold text-[#FAF8F4] disabled:opacity-50"
                  >
                    {isDetecting ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Reading Marks...</span>
                      </>
                    ) : (
                      <>
                        <ScanLine className="w-3.5 h-3.5" />
                        <span>
                          {isAiScanAvailable ? 'Detect Handwritten Marks' : 'Temporarily Unavailable'}
                        </span>
                      </>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  disabled={isDetecting}
                  onClick={clearUploadedFile}
                  className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-white hover:bg-red-50 px-3 py-2.5 text-xs font-semibold text-[#526071] hover:text-red-700"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove</span>
                </button>
              </div>
            </div>
          )}

          {isAiScanAvailable && aiScanCredits <= 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-3">
              <span>
                <strong>0 AI Scan credits remaining.</strong> Manual mark sheets and printed templates stay free. Purchase an AI Scan Pack to scan handwritten sheets.
              </span>
              {onOpenBilling && (
                <button
                  type="button"
                  onClick={onOpenBilling}
                  className="whitespace-nowrap shrink-0 rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] px-3 py-1.5 text-xs font-semibold text-[#FAF8F4]"
                >
                  Buy AI Scan Pack
                </button>
              )}
            </div>
          )}

          {detectError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{detectError}</span>
              </div>
              <button
                type="button"
                onClick={() => setDetectError(null)}
                className="text-red-700 shrink-0"
                aria-label="Dismiss error"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {saveSuccess && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="font-medium">{saveSuccess}</span>
              </div>
              <button
                type="button"
                onClick={() => setSaveSuccess(null)}
                className="text-emerald-700 font-semibold hover:underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Review & Edit Detected Marks */}
          {reviewState && scope && (
            <div className="space-y-4 pt-2 border-t border-[#E5DFD3]">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-lg bg-[#FAF8F4] border border-[#E5DFD3] px-2.5 py-1 font-semibold text-[#1E293B]">
                    Matched: {reviewState.matchedStudentsCount}/{scope.students.length}
                  </span>
                  <span className="rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1 font-semibold text-emerald-800">
                    Valid Marks: {reviewStats?.validNumeric ?? 0}
                  </span>
                  {(reviewStats?.absent ?? 0) > 0 && (
                    <span className="rounded-lg bg-slate-100 border border-slate-200 px-2.5 py-1 font-semibold text-slate-700">
                      Absent: {reviewStats?.absent}
                    </span>
                  )}
                  {(reviewStats?.needsReview ?? 0) > 0 && (
                    <span className="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1 font-semibold text-amber-800">
                      Needs Review: {reviewStats?.needsReview}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleSaveDetectedMarks}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2.5 text-xs font-semibold text-[#FAF8F4]"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Save Detected Marks to Test</span>
                </button>
              </div>

              {rawAiPayload?.notes && rawAiPayload.notes.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900 space-y-1">
                  <div className="font-semibold">Scanner Notes:</div>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {rawAiPayload.notes.map((n, i) => (
                      <li key={i}>{n}</li>
                    ))}
                  </ul>
                </div>
              )}

              {(() => {
                const reviewGroups = buildMarksheetSubjectGroups({
                  scope,
                  selectedSubjects,
                  customSubjectKeys,
                  forceSeparatePerSection: false,
                }).filter((g) => g.subjects.length > 0);
                return (
                  <div className="space-y-4">
                    {reviewGroups.map((group) => {
                      const groupStudentIds = new Set(group.students.map((s) => s.id));
                      const groupRows = reviewState.rows.filter((r) => groupStudentIds.has(r.student.id));
                      const showSec = group.sections.length > 1;
                      return (
                        <div key={group.key} className="space-y-1.5">
                          {reviewGroups.length > 1 && (
                            <div className="text-[11px] font-semibold text-[#1B4332]">
                              {group.label} ({groupRows.length} students · {group.subjects.length} subjects)
                            </div>
                          )}
                          <div className="overflow-x-auto rounded-xl border border-[#E5DFD3]">
                            <table className="w-full text-xs border-collapse">
                              <thead>
                                <tr className="bg-[#1B4332] text-[#FAF8F4]">
                                  <th className="border border-[#1B4332]/40 px-2.5 py-2 text-center w-14">Roll</th>
                                  {showSec && (
                                    <th className="border border-[#1B4332]/40 px-2 py-2 text-center w-12">Sec</th>
                                  )}
                                  <th className="border border-[#1B4332]/40 px-3 py-2 text-left min-w-[150px]">
                                    Student Name
                                  </th>
                                  {group.subjects.map((sub) => (
                                    <th
                                      key={sub}
                                      className="border border-[#1B4332]/40 px-2.5 py-2 text-center min-w-[96px]"
                                    >
                                      {sub}
                                    </th>
                                  ))}
                                </tr>
                                <tr className="bg-[#F3EFE6] text-[#1B4332]">
                                  <th
                                    colSpan={showSec ? 3 : 2}
                                    className="border border-[#E5DFD3] px-3 py-1.5 text-center text-[11px] font-semibold"
                                  >
                                    Full Marks (editable)
                                  </th>
                                  {group.subjects.map((sub) => {
                                    const key = sub.toLowerCase();
                                    return (
                                      <th key={sub} className="border border-[#E5DFD3] px-2 py-1 text-center">
                                        <input
                                          type="number"
                                          min={1}
                                          max={1000}
                                          value={reviewMaxByKey[key] ?? ''}
                                          onChange={(e) =>
                                            setReviewMaxByKey((prev) => ({
                                              ...prev,
                                              [key]: e.target.value,
                                            }))
                                          }
                                          className="w-16 mx-auto text-center rounded border border-[#E5DFD3] bg-white px-1.5 py-0.5 text-[11px] font-bold text-[#1B4332]"
                                        />
                                      </th>
                                    );
                                  })}
                                </tr>
                              </thead>
                              <tbody>
                                {groupRows.map((row) => (
                                  <tr
                                    key={row.student.id}
                                    className={row.matchedFromAi ? 'bg-white' : 'bg-[#FAF8F4]/70'}
                                  >
                                    <td className="border border-[#E5DFD3] px-2.5 py-2 text-center font-semibold">
                                      {row.student.rollNo || '—'}
                                    </td>
                                    {showSec && (
                                      <td className="border border-[#E5DFD3] px-2 py-2 text-center font-semibold text-[#526071]">
                                        {row.sectionLabel}
                                      </td>
                                    )}
                                    <td className="border border-[#E5DFD3] px-3 py-2 font-medium text-[#1E293B]">
                                      <div>{row.student.fullName}</div>
                                      {!row.matchedFromAi && (
                                        <span className="text-[10px] text-[#526071]">Not detected on sheet</span>
                                      )}
                                    </td>
                                    {group.subjects.map((sub) => {
                                      const key = sub.toLowerCase();
                                      const cell = row.cells[key];
                                      if (!cell) return <td key={sub} className="border border-[#E5DFD3] px-2 py-1.5" />;
                                      return (
                                        <td
                                          key={sub}
                                          className={`border border-[#E5DFD3] px-2 py-1.5 text-center ${
                                            cell.needsReview
                                              ? 'bg-amber-50'
                                              : cell.status === 'absent'
                                              ? 'bg-slate-50'
                                              : 'bg-white'
                                          }`}
                                        >
                                          <input
                                            type="text"
                                            value={cell.scoreText}
                                            onChange={(e) =>
                                              updateReviewCell(row.student.id, key, e.target.value)
                                            }
                                            placeholder="—"
                                            title={cell.warning || (cell.rawText ? `Read: "${cell.rawText}" (${cell.confidence})` : 'Enter score or AB')}
                                            className={`w-full max-w-[76px] mx-auto text-center rounded-lg border px-2 py-1 text-xs font-semibold focus:outline-none focus:border-[#1B4332] ${
                                              cell.needsReview
                                                ? 'border-amber-400 bg-white text-amber-900'
                                                : cell.status === 'absent'
                                                ? 'border-slate-300 bg-slate-100 text-slate-700'
                                                : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#1E293B]'
                                            }`}
                                          />
                                          {cell.warning && (
                                            <div className="text-[10px] text-amber-800 mt-0.5 leading-tight">
                                              {cell.warning}
                                            </div>
                                          )}
                                        </td>
                                      );
                                    })}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}

              {reviewState.unmatchedAiRows.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 space-y-1">
                  <div className="font-semibold">
                    Unmatched Rows Read From Sheet ({reviewState.unmatchedAiRows.length}):
                  </div>
                  <p className="text-[11px]">
                    These rows had writing on the sheet but could not be matched automatically to the selected roster. Enter them manually if needed:
                  </p>
                  <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                    {reviewState.unmatchedAiRows.map((ur, idx) => (
                      <li key={idx}>
                        Roll {ur.rollNo || '—'} {ur.section ? `(Sec ${ur.section}) ` : ''}
                        {ur.studentName || '(No name)'}:{' '}
                        {ur.marks
                          .filter((m) => m.status !== 'blank')
                          .map((m) => `${m.subject}=${m.rawText || m.score}`)
                          .join(', ') || 'No scores'}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      <LogoCropModal
        isOpen={Boolean(cropState)}
        sourceUrl={cropState?.sourceUrl ?? null}
        fileName={cropState?.fileName}
        instituteName={bundle.institute.name}
        confirmLabel="Apply to Marksheet"
        onCancel={closeCropModal}
        onApply={(result) => {
          setCustomLogoOverride(result.dataUrl);
          setIncludeLogo(true);
          closeCropModal();
          onNotify?.('Cropped logo applied to marksheet PDF.');
        }}
      />
    </div>
  );
};
