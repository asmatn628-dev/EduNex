import React, { useEffect, useMemo, useState } from 'react';
import { FileDown, Hash, IdCard, ListOrdered, Palette, Sparkles } from 'lucide-react';
import type { InstituteBundle } from '../types/school';
import type { PdfDesignSettings } from '../types/pdfTheme';
import { usePdfDesign } from '../context/PdfDesignContext';
import {
  exportRollNumberListPdf,
  exportRollNumberSlipsPdf,
  formatDisplayRollNumber,
  resolveStudentPhotoDataUrl,
  type RollNumberPrefixMode,
  type RollNumberSortMode,
} from '../services/pdfGenerator';
import { getOrderedClassLabels } from '../utils/classLevels';
import { parseRollNumber, sortStudentsByClassAndRoll, sortStudentsByRollNo } from '../utils/rollNo';
import { FormModal } from './FormModal';

export type RollNumberScopeMode = 'all' | 'grade' | 'section';

interface RollNumberOptionsModalProps {
  open: boolean;
  onClose: () => void;
  bundle: InstituteBundle;
  token?: string | null;
  initialScopeMode?: RollNumberScopeMode;
  initialGradeLevel?: string;
  initialClassId?: string;
  initialDocType?: 'list' | 'slips';
}

export const RollNumberOptionsModal: React.FC<RollNumberOptionsModalProps> = ({
  open,
  onClose,
  bundle,
  token,
  initialScopeMode = 'all',
  initialGradeLevel = '',
  initialClassId = '',
  initialDocType = 'list',
}) => {
  const { settings, isProEnabled, openPdfDesigner } = usePdfDesign();

  const [docType, setDocType] = useState<'list' | 'slips'>(initialDocType);
  const [scopeMode, setScopeMode] = useState<RollNumberScopeMode>(initialScopeMode);
  const [selectedGrade, setSelectedGrade] = useState<string>(initialGradeLevel);
  const [selectedClassId, setSelectedClassId] = useState<string>(initialClassId);

  const [title, setTitle] = useState(
    initialDocType === 'slips' ? 'Examination Roll Number Slip' : 'Official Roll Number List'
  );
  const [prefixMode, setPrefixMode] = useState<RollNumberPrefixMode>('none');
  const [customPrefix, setCustomPrefix] = useState('RN-');
  const [digits, setDigits] = useState<2 | 3>(2);
  const [rangeFrom, setRangeFrom] = useState('');
  const [rangeTo, setRangeTo] = useState('');
  const [sortMode, setSortMode] = useState<RollNumberSortMode>('roll-asc');

  // List options
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>('portrait');
  const [showAdmissionNo, setShowAdmissionNo] = useState(true);
  const [showClassSection, setShowClassSection] = useState(true);
  const [showGuardianName, setShowGuardianName] = useState(true);
  const [showPhone, setShowPhone] = useState(false);
  const [showBloodGroup, setShowBloodGroup] = useState(false);
  const [showSignatureColumn, setShowSignatureColumn] = useState(true);
  const [showRemarksColumn, setShowRemarksColumn] = useState(false);
  const [showSignatures, setShowSignatures] = useState(true);

  // Slips options
  const [slipsPerPage, setSlipsPerPage] = useState<2 | 3 | 4>(3);
  const [showPhoto, setShowPhoto] = useState(true);
  const [examDate, setExamDate] = useState('');
  const [roomLabel, setRoomLabel] = useState('');
  const [instructions, setInstructions] = useState(
    'Bring this slip to every paper along with your student ID card.'
  );
  const [exporting, setExporting] = useState(false);

  const gradeOptions = useMemo(
    () => getOrderedClassLabels(bundle.institute.classCatalog, bundle.classes),
    [bundle.institute.classCatalog, bundle.classes]
  );

  useEffect(() => {
    if (!open) return;
    setDocType(initialDocType);
    setScopeMode(initialScopeMode);
    setSelectedGrade(initialGradeLevel || gradeOptions[0] || '');
    setSelectedClassId(initialClassId || bundle.classes[0]?.id || '');
    setTitle(initialDocType === 'slips' ? 'Examination Roll Number Slip' : 'Official Roll Number List');
    setRangeFrom('');
    setRangeTo('');
  }, [open, initialDocType, initialScopeMode, initialGradeLevel, initialClassId, gradeOptions, bundle.classes]);

  const classMap = useMemo(
    () => new Map(bundle.classes.map((c) => [c.id, c])),
    [bundle.classes]
  );

  const scopedStudents = useMemo(() => {
    const minRoll = rangeFrom.trim() ? parseRollNumber(rangeFrom) : null;
    const maxRoll = rangeTo.trim() ? parseRollNumber(rangeTo) : null;
    const classInfoMap = new Map(
      bundle.classes.map((c) => [c.id, { gradeLevel: c.gradeLevel, section: c.section, name: c.name }])
    );

    const filtered = bundle.students.filter((stu) => {
      const cls = classMap.get(stu.classId);
      if (scopeMode === 'section' && selectedClassId) {
        if (stu.classId !== selectedClassId) return false;
      } else if (scopeMode === 'grade' && selectedGrade) {
        const g = (cls?.gradeLevel || '').trim().toLowerCase();
        if (g !== selectedGrade.trim().toLowerCase()) return false;
      }

      if (minRoll !== null || maxRoll !== null) {
        const num = parseRollNumber(stu.rollNo);
        if (num === null) return false;
        if (minRoll !== null && num < minRoll) return false;
        if (maxRoll !== null && num > maxRoll) return false;
      }
      return true;
    });

    if (sortMode === 'name-asc') {
      return [...filtered].sort((a, b) => a.fullName.localeCompare(b.fullName, undefined, { sensitivity: 'base' }));
    }
    const sorted = [...filtered].sort((a, b) =>
      scopeMode === 'section'
        ? sortStudentsByRollNo(a, b)
        : sortStudentsByClassAndRoll(a, b, classInfoMap)
    );
    return sortMode === 'roll-desc' ? sorted.reverse() : sorted;
  }, [bundle.students, bundle.classes, classMap, scopeMode, selectedClassId, selectedGrade, rangeFrom, rangeTo, sortMode]);

  const filterLabel = useMemo(() => {
    if (scopeMode === 'section' && selectedClassId) {
      return classMap.get(selectedClassId)?.name || 'Selected Section';
    }
    if (scopeMode === 'grade' && selectedGrade) {
      return selectedGrade;
    }
    return 'All Classes & Sections';
  }, [scopeMode, selectedClassId, selectedGrade, classMap]);

  const sampleClass = scopedStudents[0]
    ? classMap.get(scopedStudents[0].classId)
    : bundle.classes[0];
  const samplePreview = formatDisplayRollNumber(
    scopedStudents[0]?.rollNo || '1',
    { prefixMode, customPrefix, digits },
    sampleClass
  );

  const runExport = async (designOverride?: PdfDesignSettings) => {
    if (scopedStudents.length === 0 || exporting) return;
    setExporting(true);
    try {
      const format = { prefixMode, customPrefix, digits };
      if (docType === 'list') {
        exportRollNumberListPdf({
          institute: bundle.institute,
          filterLabel,
          students: scopedStudents,
          classes: bundle.classes,
          options: {
            title,
            orientation,
            format,
            showAdmissionNo,
            showClassSection,
            showGuardianName,
            showPhone,
            showBloodGroup,
            showSignatureColumn,
            showRemarksColumn,
            showSignatures,
          },
          designOverride,
        });
      } else {
        const photoMap: Record<string, string> = {};
        if (showPhoto) {
          await Promise.all(
            scopedStudents.map(async (stu) => {
              const url = await resolveStudentPhotoDataUrl(stu, token);
              if (url) photoMap[stu.id] = url;
            })
          );
        }
        exportRollNumberSlipsPdf({
          institute: bundle.institute,
          filterLabel,
          students: scopedStudents,
          classes: bundle.classes,
          photoMap,
          options: {
            title,
            examDate,
            roomLabel,
            instructions,
            slipsPerPage,
            format,
            showPhoto,
            showAdmissionNo,
            showGuardianName,
            showPhone,
            showSignatures,
          },
          designOverride,
        });
      }
    } finally {
      setExporting(false);
    }
  };

  const handleOpenProStudio = () => {
    openPdfDesigner({
      title: docType === 'slips' ? 'Roll Number Slips (Pro PDF)' : 'Roll Number List (Pro PDF)',
      instituteName: bundle.institute.name,
      onExport: (activeSettings) => {
        void runExport(activeSettings);
      },
    });
  };

  return (
    <FormModal
      open={open}
      onClose={onClose}
      title="Roll Number Options & Printable PDF"
      subtitle="Generate printable Roll Number Lists or Exam Roll Number Slips using Standard PDF or Pro PDF styling."
      size="xl"
    >
      <div className="space-y-5">
        {/* Document Type Switcher */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => {
              setDocType('list');
              if (title === 'Examination Roll Number Slip') setTitle('Official Roll Number List');
            }}
            className={`text-left rounded-xl border p-3.5 transition-colors flex items-start gap-3 ${
              docType === 'list'
                ? 'border-[#1B4332] bg-[#1B4332]/[0.06]'
                : 'border-[#E5DFD3] bg-[#FAF8F4] hover:border-[#1B4332]/40'
            }`}
          >
            <ListOrdered className="w-5 h-5 text-[#1B4332] shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-semibold text-[#1E293B]">Roll Number List (Register)</div>
              <div className="text-xs text-[#526071]">
                Printable roster table with optional signature & remarks columns.
              </div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => {
              setDocType('slips');
              if (title === 'Official Roll Number List') setTitle('Examination Roll Number Slip');
            }}
            className={`text-left rounded-xl border p-3.5 transition-colors flex items-start gap-3 ${
              docType === 'slips'
                ? 'border-[#1B4332] bg-[#1B4332]/[0.06]'
                : 'border-[#E5DFD3] bg-[#FAF8F4] hover:border-[#1B4332]/40'
            }`}
          >
            <IdCard className="w-5 h-5 text-[#1B4332] shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-semibold text-[#1E293B]">Roll Number Slips (Admit Cards)</div>
              <div className="text-xs text-[#526071]">
                Cut-ready A4 exam slips with bold roll badges, photos, and signatures.
              </div>
            </div>
          </button>
        </div>

        {/* Scope & Title */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-semibold text-[#526071] mb-1">Scope</label>
            <select
              value={scopeMode}
              onChange={(e) => setScopeMode(e.target.value as RollNumberScopeMode)}
              className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm text-[#1E293B]"
            >
              <option value="all">All Classes & Sections</option>
              <option value="grade">Specific Class</option>
              <option value="section">Specific Section</option>
            </select>
          </div>
          {scopeMode === 'grade' && (
            <div>
              <label className="block text-xs font-semibold text-[#526071] mb-1">Class</label>
              <select
                value={selectedGrade}
                onChange={(e) => setSelectedGrade(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm text-[#1E293B]"
              >
                {gradeOptions.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>
          )}
          {scopeMode === 'section' && (
            <div>
              <label className="block text-xs font-semibold text-[#526071] mb-1">Section</label>
              <select
                value={selectedClassId}
                onChange={(e) => setSelectedClassId(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm text-[#1E293B]"
              >
                {bundle.classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className={scopeMode === 'all' ? 'sm:col-span-2' : ''}>
            <label className="block text-xs font-semibold text-[#526071] mb-1">
              {docType === 'slips' ? 'Exam / Slip Title' : 'Document Title'}
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={docType === 'slips' ? 'Midterm Exam Roll Number Slip' : 'Official Roll Number List'}
              className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm text-[#1E293B]"
            />
          </div>
        </div>

        {/* Roll Number Format & Range */}
        <div className="rounded-2xl border border-[#E5DFD3] bg-[#FAF8F4] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#1E293B]">
              <Hash className="w-4 h-4 text-[#1B4332]" />
              <span>Roll Number Format, Range & Order</span>
            </div>
            <span className="text-xs font-mono font-semibold text-[#1B4332] bg-white border border-[#E5DFD3] rounded-lg px-2.5 py-1">
              Preview: {samplePreview}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-[#526071] mb-1">Prefix Style</label>
              <select
                value={prefixMode}
                onChange={(e) => setPrefixMode(e.target.value as RollNumberPrefixMode)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs text-[#1E293B]"
              >
                <option value="none">Plain (01)</option>
                <option value="class-code">Class Code (C5A-01)</option>
                <option value="custom">Custom Prefix</option>
              </select>
            </div>
            {prefixMode === 'custom' && (
              <div>
                <label className="block text-[11px] font-medium text-[#526071] mb-1">Custom Prefix</label>
                <input
                  type="text"
                  value={customPrefix}
                  onChange={(e) => setCustomPrefix(e.target.value)}
                  placeholder="RN-"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-mono text-[#1E293B]"
                />
              </div>
            )}
            <div>
              <label className="block text-[11px] font-medium text-[#526071] mb-1">Padding</label>
              <select
                value={digits}
                onChange={(e) => setDigits(Number(e.target.value) === 3 ? 3 : 2)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs text-[#1E293B]"
              >
                <option value={2}>2 Digits (01)</option>
                <option value={3}>3 Digits (001)</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#526071] mb-1">Roll From</label>
              <input
                type="number"
                min={1}
                value={rangeFrom}
                onChange={(e) => setRangeFrom(e.target.value)}
                placeholder="All"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-mono text-[#1E293B]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#526071] mb-1">Roll To</label>
              <input
                type="number"
                min={1}
                value={rangeTo}
                onChange={(e) => setRangeTo(e.target.value)}
                placeholder="All"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-mono text-[#1E293B]"
              />
            </div>
            <div className={prefixMode === 'custom' ? '' : 'sm:col-span-2 lg:col-span-1'}>
              <label className="block text-[11px] font-medium text-[#526071] mb-1">Sort Order</label>
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as RollNumberSortMode)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs text-[#1E293B]"
              >
                <option value="roll-asc">Roll (Low → High)</option>
                <option value="roll-desc">Roll (High → Low)</option>
                <option value="name-asc">Name (A → Z)</option>
              </select>
            </div>
          </div>
        </div>

        {/* Layout & Fields */}
        {docType === 'list' ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-semibold text-[#526071]">Page Orientation:</span>
              {(['portrait', 'landscape'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setOrientation(mode)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold capitalize transition-colors ${
                    orientation === mode
                      ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                      : 'border-[#E5DFD3] bg-white text-[#526071] hover:text-[#1E293B]'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              {[
                { label: 'Admission No', checked: showAdmissionNo, onChange: setShowAdmissionNo },
                { label: 'Class / Section', checked: showClassSection, onChange: setShowClassSection },
                { label: 'Parent / Guardian Name', checked: showGuardianName, onChange: setShowGuardianName },
                { label: 'Phone Number', checked: showPhone, onChange: setShowPhone },
                { label: 'Blood Group', checked: showBloodGroup, onChange: setShowBloodGroup },
                { label: 'Signature Col', checked: showSignatureColumn, onChange: setShowSignatureColumn },
                { label: 'Remarks Col', checked: showRemarksColumn, onChange: setShowRemarksColumn },
                { label: 'Footer Signatures', checked: showSignatures, onChange: setShowSignatures },
              ].map((item) => (
                <label
                  key={item.label}
                  className="flex items-center gap-2 rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={item.checked}
                    onChange={(e) => item.onChange(e.target.checked)}
                    className="rounded border-[#E5DFD3] text-[#1B4332] focus:ring-[#1B4332]"
                  />
                  <span className="text-[#1E293B] font-medium">{item.label}</span>
                </label>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-semibold text-[#526071]">Slips Per A4 Page:</span>
              {([2, 3, 4] as const).map((count) => (
                <button
                  key={count}
                  type="button"
                  onClick={() => setSlipsPerPage(count)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    slipsPerPage === count
                      ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                      : 'border-[#E5DFD3] bg-white text-[#526071] hover:text-[#1E293B]'
                  }`}
                >
                  {count} per page
                </button>
              ))}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-[#526071] mb-1">
                  Exam Date / Timing (Optional)
                </label>
                <input
                  type="text"
                  value={examDate}
                  onChange={(e) => setExamDate(e.target.value)}
                  placeholder="e.g. Oct 15, 2026 · 9:00 AM"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-xs text-[#1E293B]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#526071] mb-1">
                  Exam Room / Center (Optional)
                </label>
                <input
                  type="text"
                  value={roomLabel}
                  onChange={(e) => setRoomLabel(e.target.value)}
                  placeholder="e.g. Main Hall A"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-xs text-[#1E293B]"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#526071] mb-1">
                Instructions Note (Optional)
              </label>
              <input
                type="text"
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-xs text-[#1E293B]"
              />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
              {[
                { label: 'Photo', checked: showPhoto, onChange: setShowPhoto },
                { label: 'Admission No', checked: showAdmissionNo, onChange: setShowAdmissionNo },
                { label: 'Parent / Guardian Name', checked: showGuardianName, onChange: setShowGuardianName },
                { label: 'Phone', checked: showPhone, onChange: setShowPhone },
                { label: 'Signatures', checked: showSignatures, onChange: setShowSignatures },
              ].map((item) => (
                <label
                  key={item.label}
                  className="flex items-center gap-2 rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={item.checked}
                    onChange={(e) => item.onChange(e.target.checked)}
                    className="rounded border-[#E5DFD3] text-[#1B4332] focus:ring-[#1B4332]"
                  />
                  <span className="text-[#1E293B] font-medium">{item.label}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="border-t border-[#E5DFD3] pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-[#526071]">
            Ready to print{' '}
            <strong className="font-mono text-[#1E293B]">{scopedStudents.length}</strong>{' '}
            {scopedStudents.length === 1 ? 'student' : 'students'} ({filterLabel})
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={scopedStudents.length === 0 || exporting}
              onClick={() => void runExport({ ...settings, mode: 'standard' })}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-[#1E293B] min-h-[40px]"
            >
              <FileDown className="w-3.5 h-3.5 text-[#1B4332]" />
              <span>{exporting ? 'Preparing...' : 'Standard PDF'}</span>
            </button>
            <button
              type="button"
              disabled={scopedStudents.length === 0 || exporting}
              onClick={() => void runExport({ ...settings, mode: 'pro' })}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] disabled:opacity-50 px-4 py-2 text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{exporting ? 'Preparing...' : 'Pro PDF'}</span>
            </button>
            <button
              type="button"
              disabled={scopedStudents.length === 0 || exporting}
              onClick={handleOpenProStudio}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#1B4332]/30 bg-[#FAF8F4] hover:bg-[#F3EFE6] disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-[#1B4332] min-h-[40px]"
              title="Customize colors, multi-color ribbon, watermark, fonts, and layout in Pro PDF Studio"
            >
              {isProEnabled ? (
                <span className="inline-flex items-center -space-x-0.5" aria-hidden="true">
                  <span className="w-2.5 h-2.5 rounded-full border border-white" style={{ backgroundColor: settings.primaryColor }} />
                  <span className="w-2.5 h-2.5 rounded-full border border-white" style={{ backgroundColor: settings.secondaryColor }} />
                  <span className="w-2.5 h-2.5 rounded-full border border-white" style={{ backgroundColor: settings.accentColor }} />
                </span>
              ) : (
                <Palette className="w-3.5 h-3.5 text-[#1B4332]" />
              )}
              <span>Customize Pro PDF</span>
            </button>
          </div>
        </div>
      </div>
    </FormModal>
  );
};
