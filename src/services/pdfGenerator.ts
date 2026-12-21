import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  ClassSection,
  FeeInvoice,
  GradeRecord,
  Institute,
  PayrollRecord,
  StudentRecord,
  TeacherAttendanceRecord,
  TeacherProfile,
} from '../types/school';
import { computeStudentGpaSummary, formatCurrency } from '../utils/grading';

function getImageFormat(dataUrl: string): 'JPEG' | 'PNG' | 'WEBP' {
  if (dataUrl.startsWith('data:image/png')) return 'PNG';
  if (dataUrl.startsWith('data:image/webp')) return 'WEBP';
  return 'JPEG';
}

export async function resolveStudentPhotoDataUrl(
  student: Pick<StudentRecord, 'photoUrl' | 'photoKey'>,
  token?: string | null
): Promise<string | undefined> {
  if (student.photoUrl && student.photoUrl.startsWith('data:image/')) {
    return student.photoUrl;
  }
  const blobToDataUrl = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Failed to read image blob'));
      reader.readAsDataURL(blob);
    });

  try {
    if (student.photoKey && token) {
      const res = await fetch(`/api/storage/file?key=${encodeURIComponent(student.photoKey)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        return await blobToDataUrl(await res.blob());
      }
    }
    if (student.photoUrl && /^https?:\/\//i.test(student.photoUrl)) {
      const res = await fetch(student.photoUrl);
      if (res.ok) {
        return await blobToDataUrl(await res.blob());
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function exportStudentReportCardPdf(params: {
  institute: Institute;
  student: StudentRecord;
  classSection?: ClassSection;
  grades: GradeRecord[];
  attendanceRate: number;
  termLabel: string;
  photoDataUrl?: string;
}): void {
  const { institute, student, classSection, grades, attendanceRate, termLabel, photoDataUrl } = params;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const summary = computeStudentGpaSummary(grades);

  // Header band
  doc.setFillColor(27, 67, 50); // Forest green #1B4332
  doc.rect(0, 0, 595, 92, 'F');

  doc.setTextColor(250, 248, 244);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.text(institute.name, 40, 42);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`${institute.tagline}  |  Academic Year ${institute.academicYear}`, 40, 62);
  doc.text(`OFFICIAL REPORT CARD — ${termLabel.toUpperCase()}`, 40, 78);

  // Student info box
  doc.setFillColor(243, 239, 230);
  doc.roundedRect(40, 112, 515, 76, 6, 6, 'F');

  let infoX = 56;
  if (photoDataUrl) {
    try {
      doc.addImage(photoDataUrl, getImageFormat(photoDataUrl), 52, 122, 54, 54);
      infoX = 118;
    } catch {
      infoX = 56;
    }
  }

  doc.setTextColor(30, 41, 59);
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text(`Student: ${student.fullName}`, infoX, 134);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`Admission No: ${student.admissionNo}`, infoX, 152);
  doc.text(`Class & Section: ${classSection?.name || student.section}`, infoX, 170);

  doc.text(`Cumulative GPA: ${summary.gpa.toFixed(2)} / 4.00`, 360, 134);
  doc.text(`Average Score: ${summary.averagePercentage}% (${summary.letterGrade})`, 360, 152);
  doc.text(`Attendance Rate: ${attendanceRate}%`, 360, 170);

  // Grades table
  autoTable(doc, {
    startY: 208,
    head: [['Subject', 'Assessment', 'Term', 'Score', 'Percentage', 'Grade', 'GPA', 'Teacher Remarks']],
    body: grades.map((g) => [
      g.subject,
      g.assessmentName,
      g.term,
      `${g.score}/${g.maxScore}`,
      `${g.percentage}%`,
      g.letterGrade,
      g.gpaPoints.toFixed(1),
      g.remarks || '—',
    ]),
    styles: {
      fontSize: 9,
      cellPadding: 7,
      textColor: [30, 41, 59],
    },
    headStyles: {
      fillColor: [27, 67, 50],
      textColor: [250, 248, 244],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [250, 248, 244],
    },
    margin: { left: 40, right: 40 },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 420;
  doc.setFontSize(10);
  doc.setTextColor(30, 41, 59);
  doc.setFont('helvetica', 'bold');
  doc.text(`Academic Standing: ${summary.standing}`, 40, finalY + 30);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(82, 96, 113);
  doc.text(`Generated on ${new Date().toLocaleDateString()}  ·  Verified by ${institute.name}`, 40, finalY + 54);
  doc.line(40, finalY + 95, 200, finalY + 95);
  doc.text('Class Teacher Signature', 40, finalY + 110);
  doc.line(370, finalY + 95, 535, finalY + 95);
  doc.text('Principal / Registrar', 370, finalY + 110);

  doc.save(`${student.fullName.replace(/\s+/g, '_')}_Report_Card.pdf`);
}

export function exportGradebookPdf(params: {
  institute: Institute;
  filterLabel: string;
  rows: Array<{
    studentName: string;
    classLabel: string;
    subject: string;
    assessmentName: string;
    term: string;
    scoreText: string;
    percentage: number;
    letterGrade: string;
    remarks: string;
  }>;
}): void {
  const { institute, filterLabel, rows } = params;
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'landscape' });

  doc.setFillColor(27, 67, 50);
  doc.rect(0, 0, 842, 74, 'F');
  doc.setTextColor(250, 248, 244);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(`${institute.name} — Gradebook Export`, 36, 36);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`${filterLabel}  ·  ${rows.length} record${rows.length === 1 ? '' : 's'}  ·  ${new Date().toLocaleDateString()}`, 36, 56);

  autoTable(doc, {
    startY: 94,
    head: [['Student', 'Class / Section', 'Subject', 'Assessment', 'Term', 'Score', '%', 'Grade', 'Remarks']],
    body: rows.map((r) => [
      r.studentName,
      r.classLabel,
      r.subject,
      r.assessmentName,
      r.term,
      r.scoreText,
      `${r.percentage}%`,
      r.letterGrade,
      r.remarks || '—',
    ]),
    styles: { fontSize: 8.5, cellPadding: 6, textColor: [30, 41, 59] },
    headStyles: { fillColor: [27, 67, 50], textColor: [250, 248, 244], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [250, 248, 244] },
    margin: { left: 36, right: 36 },
  });

  doc.save(`${institute.code.toLowerCase()}_Gradebook.pdf`);
}

export function exportSectionTestReportPdf(params: {
  institute: Institute;
  classSection: ClassSection;
  term: string;
  rows: Array<{
    admissionNo: string;
    studentName: string;
    assessmentsCount: number;
    averagePct: number;
    letterGrade: string;
    gpa: number;
    status: string;
  }>;
}): void {
  const { institute, classSection, term, rows } = params;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });

  doc.setFillColor(27, 67, 50);
  doc.rect(0, 0, 595, 84, 'F');
  doc.setTextColor(250, 248, 244);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(`${institute.name} — Testing & Section Report`, 40, 38);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`${classSection.name}  ·  ${term}  ·  Room ${classSection.room}`, 40, 60);

  const avgClass =
    rows.length > 0
      ? Math.round((rows.reduce((a, r) => a + r.averagePct, 0) / rows.length) * 10) / 10
      : 0;
  const passCount = rows.filter((r) => r.averagePct >= 60).length;

  doc.setTextColor(30, 41, 59);
  doc.setFontSize(10);
  doc.text(
    `Students Evaluated: ${rows.length}   |   Section Average: ${avgClass}%   |   Pass Rate: ${
      rows.length ? Math.round((passCount / rows.length) * 100) : 0
    }%`,
    40,
    110
  );

  autoTable(doc, {
    startY: 128,
    head: [['Admission No', 'Student Name', 'Tests Logged', 'Average %', 'Letter Grade', 'GPA', 'Standing']],
    body: rows.map((r) => [
      r.admissionNo,
      r.studentName,
      String(r.assessmentsCount),
      `${r.averagePct}%`,
      r.letterGrade,
      r.gpa.toFixed(2),
      r.status,
    ]),
    styles: { fontSize: 9, cellPadding: 7 },
    headStyles: { fillColor: [27, 67, 50], textColor: [250, 248, 244] },
    margin: { left: 40, right: 40 },
  });

  doc.save(`${classSection.name.replace(/\s+/g, '_')}_Test_Report.pdf`);
}

export function exportAttendanceReportPdf(params: {
  institute: Institute;
  date: string;
  classLabel: string;
  stats: { present: number; late: number; absent: number; excused: number; unmarked: number };
  rows: Array<{
    rollNo: string;
    admissionNo: string;
    studentName: string;
    parentName: string;
    className: string;
    status: string;
    note: string;
  }>;
}): void {
  const { institute, date, classLabel, stats, rows } = params;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });

  doc.setFillColor(27, 67, 50);
  doc.rect(0, 0, 595, 84, 'F');
  doc.setTextColor(250, 248, 244);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(`${institute.name} — Daily Attendance Sheet`, 40, 38);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`Date: ${date}   |   ${classLabel}   |   ${rows.length} Students`, 40, 60);

  doc.setTextColor(30, 41, 59);
  doc.setFontSize(9.5);
  doc.text(
    `Present: ${stats.present}   ·   Late: ${stats.late}   ·   Absent: ${stats.absent}   ·   Excused: ${stats.excused}   ·   Unmarked: ${stats.unmarked}`,
    40,
    108
  );

  autoTable(doc, {
    startY: 124,
    head: [['Roll', 'Admission No', 'Student', 'Parent', 'Class / Section', 'Status', 'Note']],
    body: rows.map((r) => [
      r.rollNo,
      r.admissionNo,
      r.studentName,
      r.parentName || '—',
      r.className,
      r.status.toUpperCase(),
      r.note || '—',
    ]),
    styles: { fontSize: 8.5, cellPadding: 6, textColor: [30, 41, 59] },
    headStyles: { fillColor: [27, 67, 50], textColor: [250, 248, 244], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [250, 248, 244] },
    margin: { left: 40, right: 40 },
  });

  doc.save(`${institute.code.toLowerCase()}_Attendance_${date}.pdf`);
}

export function exportFeeLedgerPdf(params: {
  institute: Institute;
  filterLabel: string;
  totals: { billed: number; collected: number; outstanding: number };
  rows: Array<{
    admissionNo: string;
    studentName: string;
    title: string;
    term: string;
    dueDate: string;
    amountDue: number;
    amountPaid: number;
    status: string;
  }>;
}): void {
  const { institute, filterLabel, totals, rows } = params;
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'landscape' });

  doc.setFillColor(27, 67, 50);
  doc.rect(0, 0, 842, 74, 'F');
  doc.setTextColor(250, 248, 244);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(`${institute.name} — Fee Ledger Report`, 36, 36);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(
    `${filterLabel}  ·  Billed: ${formatCurrency(totals.billed)}  ·  Collected: ${formatCurrency(
      totals.collected
    )}  ·  Outstanding: ${formatCurrency(totals.outstanding)}`,
    36,
    56
  );

  autoTable(doc, {
    startY: 94,
    head: [['Admission No', 'Student', 'Invoice Title', 'Term', 'Due Date', 'Billed', 'Paid', 'Balance', 'Status']],
    body: rows.map((r) => [
      r.admissionNo,
      r.studentName,
      r.title,
      r.term,
      r.dueDate,
      formatCurrency(r.amountDue),
      formatCurrency(r.amountPaid),
      formatCurrency(Math.max(0, r.amountDue - r.amountPaid)),
      r.status.toUpperCase(),
    ]),
    styles: { fontSize: 8.5, cellPadding: 6, textColor: [30, 41, 59] },
    headStyles: { fillColor: [27, 67, 50], textColor: [250, 248, 244], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [250, 248, 244] },
    margin: { left: 36, right: 36 },
  });

  doc.save(`${institute.code.toLowerCase()}_Fee_Ledger.pdf`);
}

export function exportPayrollReportPdf(params: {
  institute: Institute;
  month: string;
  teachers: TeacherProfile[];
  payroll: PayrollRecord[];
  teacherAttendance: TeacherAttendanceRecord[];
}): void {
  const { institute, month, teachers, payroll, teacherAttendance } = params;
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'landscape' });

  doc.setFillColor(27, 67, 50);
  doc.rect(0, 0, 842, 74, 'F');
  doc.setTextColor(250, 248, 244);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(`${institute.name} — Monthly Payroll Report`, 36, 36);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`Month: ${month}  ·  ${teachers.length} Faculty Members  ·  ${new Date().toLocaleDateString()}`, 36, 56);

  const body = teachers.map((t) => {
    const rec = payroll.find((p) => p.teacherId === t.id && p.month === month);
    const base = rec?.baseSalary ?? t.baseSalary;
    const allow = rec?.allowances ?? t.allowances;
    const ded = rec?.deductions ?? t.deductions;
    const net = rec?.netPay ?? Math.max(0, base + allow - ded);
    const daysPresent = teacherAttendance.filter(
      (a) =>
        a.teacherId === t.id &&
        a.date.startsWith(month) &&
        (a.status === 'present' || a.status === 'late')
    ).length;
    return [
      t.employeeNo,
      t.fullName,
      t.department || 'Faculty',
      String(daysPresent),
      formatCurrency(base),
      formatCurrency(allow),
      formatCurrency(ded),
      formatCurrency(net),
      (rec?.paymentStatus || 'pending').toUpperCase(),
    ];
  });

  autoTable(doc, {
    startY: 94,
    head: [['ID', 'Teacher', 'Department', 'Days Present', 'Base', 'Allowances', 'Deductions', 'Net Pay', 'Status']],
    body,
    styles: { fontSize: 8.5, cellPadding: 6, textColor: [30, 41, 59] },
    headStyles: { fillColor: [27, 67, 50], textColor: [250, 248, 244], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [250, 248, 244] },
    margin: { left: 36, right: 36 },
  });

  doc.save(`${institute.code.toLowerCase()}_Payroll_${month}.pdf`);
}

export function exportStudentsDirectoryPdf(params: {
  institute: Institute;
  filterLabel: string;
  students: StudentRecord[];
  classes: ClassSection[];
}): void {
  const { institute, filterLabel, students, classes } = params;
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'landscape' });

  doc.setFillColor(27, 67, 50);
  doc.rect(0, 0, 842, 74, 'F');
  doc.setTextColor(250, 248, 244);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(`${institute.name} — Student Directory`, 36, 36);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`${filterLabel}  ·  ${students.length} Students  ·  ${new Date().toLocaleDateString()}`, 36, 56);

  autoTable(doc, {
    startY: 94,
    head: [['Admission No', 'Roll', 'Student Name', 'Class / Section', 'Student Phone', 'Parent Name', 'Parent Phone', 'Blood Group']],
    body: students.map((s) => {
      const cls = classes.find((c) => c.id === s.classId);
      return [
        s.admissionNo,
        s.rollNo,
        s.fullName,
        cls?.name || s.section,
        s.phone || '—',
        s.guardianName || '—',
        s.guardianPhone || '—',
        s.bloodGroup || 'Not Set',
      ];
    }),
    styles: { fontSize: 8.5, cellPadding: 6, textColor: [30, 41, 59] },
    headStyles: { fillColor: [27, 67, 50], textColor: [250, 248, 244], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [250, 248, 244] },
    margin: { left: 36, right: 36 },
  });

  doc.save(`${institute.code.toLowerCase()}_Students_Directory.pdf`);
}

export function exportFeeReceiptPdf(params: {
  institute: Institute;
  student: StudentRecord;
  invoice: FeeInvoice;
}): void {
  const { institute, student, invoice } = params;
  const doc = new jsPDF({ unit: 'pt', format: 'a5' });

  doc.setFillColor(27, 67, 50);
  doc.rect(0, 0, 420, 74, 'F');
  doc.setTextColor(250, 248, 244);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(institute.name, 28, 34);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`OFFICIAL FEE RECEIPT  ·  ${invoice.receiptNo || invoice.id.toUpperCase()}`, 28, 54);

  doc.setTextColor(30, 41, 59);
  doc.setFontSize(10);
  doc.text(`Student: ${student.fullName} (${student.admissionNo})`, 28, 102);
  doc.text(`Guardian: ${student.guardianName}`, 28, 118);
  doc.text(`Fee Description: ${invoice.title}`, 28, 134);
  doc.text(`Term: ${invoice.term}   |   Payment Date: ${invoice.paidAt || 'Pending'}`, 28, 150);

  autoTable(doc, {
    startY: 170,
    head: [['Item', 'Amount']],
    body: [
      ['Total Invoice Amount', formatCurrency(invoice.amountDue)],
      ['Amount Paid', formatCurrency(invoice.amountPaid)],
      ['Balance Remaining', formatCurrency(Math.max(0, invoice.amountDue - invoice.amountPaid))],
      ['Payment Method', invoice.paymentMethod || 'Recorded at Bursar'],
      ['Status', invoice.status.toUpperCase()],
    ],
    styles: { fontSize: 9, cellPadding: 8 },
    headStyles: { fillColor: [27, 67, 50], textColor: [250, 248, 244] },
    margin: { left: 28, right: 28 },
  });

  doc.save(`${student.admissionNo}_Fee_Receipt.pdf`);
}

export function exportStudentIdCardPdf(params: {
  institute: Institute;
  student: StudentRecord;
  classSection?: ClassSection;
  template: 'classic' | 'horizontal' | 'compact';
  photoDataUrl?: string;
}): void {
  const { institute, student, classSection, template, photoDataUrl } = params;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(30, 41, 59);
  doc.text(`${institute.name} — Printable Student Identity Card (${template.toUpperCase()})`, 40, 44);

  // Card dimensions (CR80 scaled 2x for sharp print)
  const x = 40;
  const y = 70;
  const w = template === 'compact' ? 240 : 280;
  const h = template === 'compact' ? 156 : 176;

  doc.setFillColor(250, 248, 244);
  doc.setDrawColor(27, 67, 50);
  doc.setLineWidth(1.5);
  doc.roundedRect(x, y, w, h, 8, 8, 'FD');

  // Top forest green header
  doc.setFillColor(27, 67, 50);
  doc.roundedRect(x, y, w, 40, 8, 8, 'F');
  doc.rect(x, y + 20, w, 20, 'F');

  doc.setTextColor(250, 248, 244);
  doc.setFontSize(11);
  doc.text(institute.name, x + 14, y + 20);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(`STUDENT IDENTITY CARD  ·  ${institute.academicYear}`, x + 14, y + 33);

  let textX = x + 14;
  if (photoDataUrl) {
    try {
      doc.addImage(photoDataUrl, getImageFormat(photoDataUrl), x + 14, y + 52, 56, 62);
      textX = x + 80;
    } catch {
      textX = x + 14;
    }
  }

  // Details
  doc.setTextColor(30, 41, 59);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(student.fullName, textX, y + 66, { maxWidth: x + w - textX - 10 });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Admission ID: ${student.admissionNo}`, textX, y + 84);
  doc.text(`Class: ${classSection?.name || student.section}`, textX, y + 99, { maxWidth: x + w - textX - 10 });
  doc.text(`Blood: ${student.bloodGroup}  ·  Roll: ${student.rollNo}`, textX, y + 114);
  doc.text(`Emergency: ${student.guardianPhone || institute.phone}`, x + 14, y + 132);

  // Verification barcode block
  doc.setFillColor(30, 41, 59);
  for (let i = 0; i < 24; i++) {
    const barW = i % 3 === 0 ? 3 : 1.5;
    doc.rect(x + 14 + i * 5.5, y + h - 26, barW, 14, 'F');
  }
  doc.setFontSize(7);
  doc.setTextColor(82, 96, 113);
  doc.text(`VALID ${institute.academicYear}`, x + w - 78, y + h - 14);

  // Back side next to it
  const bx = x + w + 24;
  doc.setFillColor(243, 239, 230);
  doc.setDrawColor(213, 206, 192);
  doc.roundedRect(bx, y, w, h, 8, 8, 'FD');
  doc.setTextColor(30, 41, 59);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('Campus Guidelines & Guardian Contact', bx + 14, y + 28);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(`Guardian: ${student.guardianName}`, bx + 14, y + 50);
  doc.text(`Phone: ${student.guardianPhone}`, bx + 14, y + 64);
  doc.text(`Address: ${student.address || institute.address}`, bx + 14, y + 78, { maxWidth: w - 28 });
  doc.text(
    'This card remains property of the issuing institute and must be carried during examinations and library checkouts.',
    bx + 14,
    y + 118,
    { maxWidth: w - 28 }
  );

  doc.save(`${student.admissionNo}_Student_ID_Card.pdf`);
}
