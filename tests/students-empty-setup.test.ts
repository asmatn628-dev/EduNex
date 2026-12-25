import test from 'node:test';
import assert from 'node:assert/strict';
import { getStudentsSetupSummary } from '../src/utils/studentsEmptyState.ts';

test('getStudentsSetupSummary guides Admin step-by-step when campus has no classes, sections, or students', () => {
  const stepClass = getStudentsSetupSummary({
    classCount: 0,
    sectionCount: 0,
    teacherCount: 0,
    studentCount: 0,
    teacherMode: false,
  });
  assert.equal(stepClass.nextRecommendedStep, 'class');
  assert.equal(stepClass.hasClasses, false);
  assert.equal(stepClass.hasSections, false);

  const stepSection = getStudentsSetupSummary({
    classCount: 2,
    sectionCount: 0,
    teacherCount: 0,
    studentCount: 0,
    teacherMode: false,
  });
  assert.equal(stepSection.nextRecommendedStep, 'section');
  assert.equal(stepSection.hasClasses, true);
  assert.equal(stepSection.hasSections, false);

  const stepStudent = getStudentsSetupSummary({
    classCount: 2,
    sectionCount: 1,
    teacherCount: 1,
    studentCount: 0,
    teacherMode: false,
  });
  assert.equal(stepStudent.nextRecommendedStep, 'student');
  assert.equal(stepStudent.hasTeachers, true);
});

test('getStudentsSetupSummary prepares Teacher assigned-class onboarding when assigned section has 0 students', () => {
  const summary = getStudentsSetupSummary({
    classCount: 1,
    sectionCount: 1,
    teacherCount: 1,
    studentCount: 0,
    teacherMode: true,
    manageableClassNames: ['Grade 5 - A'],
  });
  assert.equal(summary.nextRecommendedStep, 'student');
  assert.ok(summary.headline.includes('assigned class'));
  assert.ok(summary.subtext.includes('Grade 5 - A'));
});
