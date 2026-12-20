import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  BookMarked,
  Building2,
  GraduationCap,
  Search,
  Users,
  X,
} from 'lucide-react';
import type { InstituteBundle, UserRole } from '../types/school';

export interface SearchableModule {
  id: string;
  label: string;
}

interface CommandPaletteModalProps {
  open: boolean;
  bundle: InstituteBundle;
  effectiveRole: UserRole;
  modules: SearchableModule[];
  onClose: () => void;
  onSelectModule: (tabId: string) => void;
}

interface SearchResult {
  id: string;
  title: string;
  subtitle: string;
  category: 'Module' | 'Student' | 'Teacher' | 'Subject' | 'Class';
  targetTab: string;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  open,
  bundle,
  effectiveRole,
  modules,
  onClose,
  onSelectModule,
}) => {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      const timer = setTimeout(() => inputRef.current?.focus(), 20);
      return () => clearTimeout(timer);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const results = useMemo<SearchResult[]>(() => {
    const q = query.trim().toLowerCase();
    const list: SearchResult[] = [];

    for (const m of modules) {
      if (!q || m.label.toLowerCase().includes(q)) {
        list.push({
          id: `mod-${m.id}`,
          title: m.label,
          subtitle: 'Jump to workspace module',
          category: 'Module',
          targetTab: m.id,
        });
      }
    }

    for (const stu of bundle.students) {
      if (
        !q ||
        stu.fullName.toLowerCase().includes(q) ||
        stu.admissionNo.toLowerCase().includes(q)
      ) {
        list.push({
          id: `stu-${stu.id}`,
          title: stu.fullName,
          subtitle: `${stu.admissionNo} · ${stu.section}`,
          category: 'Student',
          targetTab: effectiveRole === 'admin' ? 'manage' : 'attendance',
        });
      }
    }

    for (const sub of bundle.subjects || []) {
      if (
        !q ||
        sub.name.toLowerCase().includes(q) ||
        sub.code.toLowerCase().includes(q)
      ) {
        list.push({
          id: `sub-${sub.id}`,
          title: `${sub.name} (${sub.code})`,
          subtitle: `${sub.department} · Pass ${sub.passingScore}%`,
          category: 'Subject',
          targetTab: 'subjects',
        });
      }
    }

    if (effectiveRole === 'admin' || effectiveRole === 'teacher') {
      for (const tch of bundle.teachers) {
        if (
          !q ||
          tch.fullName.toLowerCase().includes(q) ||
          tch.department.toLowerCase().includes(q)
        ) {
          list.push({
            id: `tch-${tch.id}`,
            title: tch.fullName,
            subtitle: `${tch.employeeNo} · ${tch.department}`,
            category: 'Teacher',
            targetTab: 'payroll',
          });
        }
      }
    }

    for (const cls of bundle.classes) {
      if (!q || cls.name.toLowerCase().includes(q) || cls.room.toLowerCase().includes(q)) {
        const classTeacher = bundle.teachers.find((t) => t.id === cls.classTeacherId);
        list.push({
          id: `cls-${cls.id}`,
          title: cls.name,
          subtitle: classTeacher ? `${cls.room} · ${classTeacher.fullName}` : `${cls.room} · ${cls.gradeLevel}`,
          category: 'Class',
          targetTab: effectiveRole === 'admin' ? 'manage' : 'calendar',
        });
      }
    }

    return list.slice(0, 12);
  }, [query, modules, bundle, effectiveRole]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-sm flex items-start justify-center p-4 pt-12 sm:pt-24 overflow-y-auto no-print"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl max-h-[85dvh] flex flex-col rounded-2xl border border-[#E5DFD3] bg-white shadow-xl overflow-hidden animate-scale-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-[#E5DFD3]">
          <Search className="w-4 h-4 text-[#526071] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Quick search modules, students, subjects, faculty, or classes..."
            className="flex-1 bg-transparent text-sm text-[#1E293B] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#526071] hover:bg-[#FAF8F4]"
            aria-label="Close search"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto divide-y divide-[#E5DFD3]">
          {results.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#526071]">
              No matching records found for &ldquo;{query}&rdquo;.
            </div>
          ) : (
            results.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectModule(item.targetTab);
                  onClose();
                }}
                className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#FAF8F4] transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {item.category === 'Student' ? (
                    <GraduationCap className="w-4 h-4 text-[#1B4332] shrink-0" />
                  ) : item.category === 'Teacher' ? (
                    <Users className="w-4 h-4 text-[#1B4332] shrink-0" />
                  ) : item.category === 'Subject' ? (
                    <BookMarked className="w-4 h-4 text-[#1B4332] shrink-0" />
                  ) : (
                    <Building2 className="w-4 h-4 text-[#1B4332] shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#1E293B] truncate">
                      {item.title}
                    </div>
                    <div className="text-xs text-[#526071] truncate">{item.subtitle}</div>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#526071] shrink-0">
                  <span>{item.category}</span>
                  <ArrowRight className="w-3.5 h-3.5 text-[#1B4332]" />
                </span>
              </button>
            ))
          )}
        </div>

        <div className="px-4 py-2.5 bg-[#FAF8F4] border-t border-[#E5DFD3] flex items-center justify-between text-[11px] text-[#526071] shrink-0">
          <span>EduNex · One Platform. Every Institution.</span>
          <span className="font-mono">ESC to close</span>
        </div>
      </div>
    </div>,
    document.body
  );
};
