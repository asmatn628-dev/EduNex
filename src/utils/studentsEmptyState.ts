export type StudentsNextSetupStep = 'class' | 'section' | 'student' | 'complete';

export interface StudentsSetupSummaryInput {
  classCount: number;
  sectionCount: number;
  teacherCount: number;
  studentCount: number;
  teacherMode: boolean;
  manageableClassNames?: string[];
}

export interface StudentsSetupSummary {
  hasClasses: boolean;
  hasSections: boolean;
  hasTeachers: boolean;
  hasStudents: boolean;
  nextRecommendedStep: StudentsNextSetupStep;
  headline: string;
  subtext: string;
}

export function getStudentsSetupSummary(
  input: StudentsSetupSummaryInput
): StudentsSetupSummary {
  const hasClasses = input.classCount > 0;
  const hasSections = input.sectionCount > 0;
  const hasTeachers = input.teacherCount > 0;
  const hasStudents = input.studentCount > 0;

  if (input.teacherMode) {
    const classNames = (input.manageableClassNames || []).filter(Boolean);
    const assignedLabel =
      classNames.length > 0 ? classNames.join(' · ') : 'your assigned class';
    const nextRecommendedStep: StudentsNextSetupStep = hasStudents
      ? 'complete'
      : 'student';

    return {
      hasClasses,
      hasSections,
      hasTeachers,
      hasStudents,
      nextRecommendedStep,
      headline: hasStudents
        ? 'Class roster ready'
        : 'No students in your assigned class yet',
      subtext:
        classNames.length > 0
          ? `Assigned to ${assignedLabel}. Add your first student to start attendance, tests, homework, and fee tracking.`
          : 'Add your first student to your assigned class to begin attendance, tests, homework, and fee tracking.',
    };
  }

  let nextRecommendedStep: StudentsNextSetupStep = 'complete';
  if (!hasStudents) {
    if (!hasClasses) nextRecommendedStep = 'class';
    else if (!hasSections) nextRecommendedStep = 'section';
    else nextRecommendedStep = 'student';
  }

  const headline = hasStudents
    ? 'Student directory active'
    : !hasClasses
    ? 'Add your first Class, Section & Student'
    : !hasSections
    ? 'Add a Section, then enroll your first Student'
    : 'Classes ready — enroll your first Student';

  const subtext = !hasSections
    ? 'Create a Class (e.g. PG or Class 1), add a Section (e.g. Section A), optionally add a Teacher, and enroll your first Student directly from here.'
    : 'Your classes and sections are ready. Add another Class, Section, Teacher, or enroll your first Student now.';

  return {
    hasClasses,
    hasSections,
    hasTeachers,
    hasStudents,
    nextRecommendedStep,
    headline,
    subtext,
  };
}
