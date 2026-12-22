import type { FeeInvoice, InstituteBundle } from '../types/school';
import { buildWhatsAppLink, formatCurrency } from './grading';
import { getFeeRemaining } from './familyFees';

export type ReminderCategory = 'fees' | 'attendance';

export interface ReminderQueueItem {
  id: string;
  category: ReminderCategory;
  studentId: string;
  studentName: string;
  classLabel: string;
  guardianName: string;
  phone: string;
  whatsappUrl: string;
  badgeText: string;
  message: string;
  sortWeight: number;
}

function getStudentClassLabel(bundle: InstituteBundle, classId: string, fallbackSection?: string): string {
  const cls = bundle.classes.find((c) => c.id === classId);
  if (cls?.name) return cls.name;
  return fallbackSection || 'Class';
}

export function buildFeeReminderQueue(
  bundle: InstituteBundle,
  options?: {
    invoiceFilter?: FeeInvoice[];
    todayIso?: string;
  }
): ReminderQueueItem[] {
  const todayIso = options?.todayIso || new Date().toISOString().slice(0, 10);
  const sourceInvoices = options?.invoiceFilter || bundle.fees;
  const studentMap = new Map(bundle.students.map((s) => [s.id, s]));

  const items: ReminderQueueItem[] = [];
  for (const inv of sourceInvoices) {
    if (inv.status === 'paid') continue;
    const balance = getFeeRemaining(inv);
    if (balance <= 0) continue;

    const student = studentMap.get(inv.studentId);
    if (!student) continue;

    const phone = (student.guardianPhone || student.phone || '').trim();
    const classLabel = getStudentClassLabel(bundle, student.classId, student.section);
    const guardianName = (student.guardianName || 'Parent/Guardian').trim();
    const isOverdue = inv.status === 'overdue' || (inv.dueDate && inv.dueDate < todayIso);
    const message = [
      `Assalam-o-Alaikum ${guardianName},`,
      `this is a friendly reminder from ${bundle.institute.name}.`,
      `Fee invoice "${inv.title}" for ${student.fullName} (${classLabel}) has a pending balance of ${formatCurrency(balance)}${inv.dueDate ? ` (due ${inv.dueDate})` : ''}.`,
      `Thank you for your prompt cooperation.`,
    ].join(' ');

    items.push({
      id: `fee:${inv.id}`,
      category: 'fees',
      studentId: student.id,
      studentName: student.fullName,
      classLabel,
      guardianName,
      phone,
      whatsappUrl: phone ? buildWhatsAppLink(phone, message) : '',
      badgeText: isOverdue
        ? `Overdue · ${formatCurrency(balance)}`
        : `Balance · ${formatCurrency(balance)}`,
      message,
      sortWeight: (isOverdue ? 1_000_000_000 : 0) + balance,
    });
  }

  return items.sort((a, b) => b.sortWeight - a.sortWeight || a.studentName.localeCompare(b.studentName));
}

export function buildAbsenceReminderQueue(
  bundle: InstituteBundle,
  dateIso: string,
  options?: {
    classId?: string;
  }
): ReminderQueueItem[] {
  const studentMap = new Map(bundle.students.map((s) => [s.id, s]));
  const items: ReminderQueueItem[] = [];
  const seenStudents = new Set<string>();

  for (const rec of bundle.attendance) {
    if (rec.date !== dateIso || rec.status !== 'absent') continue;
    if (seenStudents.has(rec.studentId)) continue;
    const student = studentMap.get(rec.studentId);
    if (!student) continue;
    if (options?.classId && options.classId !== 'all' && student.classId !== options.classId) {
      continue;
    }

    seenStudents.add(rec.studentId);
    const phone = (student.guardianPhone || student.phone || '').trim();
    const classLabel = getStudentClassLabel(bundle, student.classId, student.section);
    const guardianName = (student.guardianName || 'Parent/Guardian').trim();
    const message = [
      `Assalam-o-Alaikum ${guardianName},`,
      `${student.fullName} (${classLabel}) was marked absent on ${dateIso} at ${bundle.institute.name}.`,
      `Please reply or submit a leave note if there is any emergency or excused reason.`,
    ].join(' ');

    items.push({
      id: `att:${dateIso}:${student.id}`,
      category: 'attendance',
      studentId: student.id,
      studentName: student.fullName,
      classLabel,
      guardianName,
      phone,
      whatsappUrl: phone ? buildWhatsAppLink(phone, message) : '',
      badgeText: `Absent · ${dateIso}`,
      message,
      sortWeight: 0,
    });
  }

  return items.sort(
    (a, b) => a.classLabel.localeCompare(b.classLabel) || a.studentName.localeCompare(b.studentName)
  );
}

export function buildReminderDigestText(
  instituteName: string,
  title: string,
  items: ReminderQueueItem[]
): string {
  const header = `${instituteName} — ${title} (${items.length})`;
  if (items.length === 0) return `${header}\nNo pending reminders.`;
  const lines = items.map(
    (item, idx) =>
      `${idx + 1}. ${item.studentName} (${item.classLabel}) — ${item.badgeText}${
        item.phone ? ` · ${item.phone}` : ' · No phone'
      }`
  );
  return [header, '', ...lines].join('\n');
}

export function buildReminderSentStorageKey(
  instituteId: string,
  category: ReminderCategory,
  dateIso: string
): string {
  return `edunex.reminders.sent.${instituteId}.${category}.${dateIso}`;
}

export function filterActionableReminders(
  items: ReminderQueueItem[],
  sentIds: Set<string>
): { pending: ReminderQueueItem[]; sent: ReminderQueueItem[]; missingPhoneCount: number } {
  const pending: ReminderQueueItem[] = [];
  const sent: ReminderQueueItem[] = [];
  let missingPhoneCount = 0;

  for (const item of items) {
    if (!item.phone) missingPhoneCount += 1;
    if (sentIds.has(item.id)) {
      sent.push(item);
    } else {
      pending.push(item);
    }
  }

  return { pending, sent, missingPhoneCount };
}
