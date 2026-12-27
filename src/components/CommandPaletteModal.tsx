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
import { useAnimatedPresence, useBodyScrollLock } from '../hooks/useAnimatedPresence';
import { useSystemBack } from '../hooks/useSystemBack';
import { getEffectiveSectionSubjects } from '../utils/sectionSubjects';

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
  onOpenStudent?: (studentId: string) => void;
  onOpenTeacher?: (teacherId: string) => void;
}

interface SearchResult {
  id: string;
  entityId?: string;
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
  onOpenStudent,
  onOpenTeacher,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const { mounted, backdropClass, panelClass } = useAnimatedPresence(open, undefined, 'command');
  useBodyScrollLock(mounted);
  useSystemBack(open, onClose, 55);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      const timer = setTimeout(() => inputRef.current?.focus(), 20);
      return () => clearTimeout(timer);
    }
  }, [open]);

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
          entityId: stu.id,
          title: stu.fullName,
          subtitle: `${stu.admissionNo} · ${stu.section}`,
          category: 'Student',
          targetTab: 'students',
        });
      }
    }

    const subjectSectionsMap = new Map<string, { name: string; sections: string[] }>();
    for (const cls of bundle.classes) {
      for (const subName of getEffectiveSectionSubjects(cls)) {
        const key = subName.toLowerCase();
        const entry = subjectSectionsMap.get(key) || { name: subName, sections: [] };
        entry.sections.push(cls.name);
        subjectSectionsMap.set(key, entry);
      }
    }
    for (const [key, entry] of subjectSectionsMap.entries()) {
      if (
        !q ||
        entry.name.toLowerCase().includes(q) ||
        entry.sections.some((sec) => sec.toLowerCase().includes(q))
      ) {
        list.push({
          id: `sub-${key}`,
          title: entry.name,
          subtitle: `Sections: ${entry.sections.join(', ')}`,
          category: 'Subject',
          targetTab: 'grades',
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
            entityId: tch.id,
            title: tch.fullName,
            subtitle: `${tch.employeeNo} · ${tch.department}`,
            category: 'Teacher',
            targetTab: effectiveRole === 'admin' ? 'teachers' : 'payroll',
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
          targetTab: effectiveRole === 'admin' ? 'classes' : 'calendar',
        });
      }
    }

    return list.slice(0, 12);
  }, [query, modules, bundle, effectiveRole]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (results.length > 0 ? (prev + 1) % results.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          results.length > 0 ? (prev - 1 + results.length) % results.length : 0
        );
      } else if (e.key === 'Enter' && results.length > 0) {
        const selected = results[activeIndex] || results[0];
        if (selected) {
          e.preventDefault();
          if (selected.category === 'Student' && selected.entityId && onOpenStudent) {
            onOpenStudent(selected.entityId);
          } else if (selected.category === 'Teacher' && selected.entityId && onOpenTeacher) {
            onOpenTeacher(selected.entityId);
          } else {
            onSelectModule(selected.targetTab);
          }
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, results, activeIndex, onSelectModule, onOpenStudent, onOpenTeacher]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(`[data-idx="${activeIndex}"]`);
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  if (!mounted || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={`fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-sm flex items-start justify-center p-3 pt-4 sm:p-4 sm:pt-20 overflow-y-auto no-print ${backdropClass}`}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick search"
        className={`w-full max-w-xl max-h-[85dvh] flex flex-col rounded-2xl border border-[#E5DFD3] bg-white shadow-xl overflow-hidden ${panelClass}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 sm:gap-3 px-3.5 sm:px-4 py-3 border-b border-[#E5DFD3] shrink-0">
          <Search className="w-4 h-4 text-[#526071] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Quick search modules, students, subjects, faculty, or classes..."
            className="flex-1 min-w-0 bg-transparent text-sm text-[#1E293B] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-[11px] font-semibold text-[#526071] hover:text-[#1E293B] px-1.5 py-0.5 rounded shrink-0"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#526071] hover:bg-[#FAF8F4] shrink-0"
            aria-label="Close search"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div ref={listRef} role="listbox" className="flex-1 min-h-0 overflow-y-auto overscroll-contain divide-y divide-[#E5DFD3]">
          {results.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#526071]">
              No matching records found for &ldquo;{query}&rdquo;.
            </div>
          ) : (
            results.map((item, idx) => {
              const isSelected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  data-idx={idx}
                  role="option"
                  aria-selected={isSelected}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    if (item.category === 'Student' && item.entityId && onOpenStudent) {
                      onOpenStudent(item.entityId);
                    } else if (item.category === 'Teacher' && item.entityId && onOpenTeacher) {
                      onOpenTeacher(item.entityId);
                    } else {
                      onSelectModule(item.targetTab);
                    }
                    onClose();
                  }}
                  className={`w-full px-4 py-3 flex items-center justify-between gap-3 text-left transition-colors ${
                    isSelected ? 'bg-[#F3EFE6]' : 'hover:bg-[#FAF8F4]'
                  }`}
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
                    <ArrowRight
                      className={`w-3.5 h-3.5 transition-transform ${
                        isSelected ? 'text-[#1B4332] translate-x-0.5' : 'text-[#526071]'
                      }`}
                    />
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2.5 bg-[#FAF8F4] border-t border-[#E5DFD3] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#526071] shrink-0">
          <span>EduNex · {results.length} quick result{results.length === 1 ? '' : 's'}</span>
          <span className="font-mono">↑↓ Navigate · ↵ Open · ESC Close</span>
        </div>
      </div>
    </div>,
    document.body
  );
};
