import assert from 'node:assert/strict';
import test from 'node:test';
import { applyOptimisticMutation } from '../src/services/offlineSync';
import { coalesceMutationQueue } from '../src/utils/compact';
import {
  reconcileBundleWithPendingQueue,
  reconcileQueueAfterSync,
  reconcileServerSyncResponse,
} from '../src/utils/syncReconcile';
import type { InstituteBundle, PendingSyncMutation } from '../src/types/school';

function makeBaseBundle(overrides?: Partial<InstituteBundle>): InstituteBundle {
  return {
    institute: {
      id: 'inst-1',
      name: 'Test Academy',
      code: 'TEST01',
      tagline: '',
      address: '',
      phone: '03001112223',
      email: 'admin@test.edu',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    classes: [
      {
        id: 'cls-1',
        instituteId: 'inst-1',
        name: 'Class 1 - A',
        gradeLevel: 'Class 1',
        section: 'A',
        classTeacherId: '',
        room: '101',
        subjects: ['English', 'Math'],
        academicYear: '2026-2027',
      },
    ],
    subjects: [],
    timetable: [],
    students: [
      {
        id: 'stu-existing',
        instituteId: 'inst-1',
        admissionNo: 'ADM-001',
        fullName: 'Existing Student',
        classId: 'cls-1',
        section: 'A',
        rollNo: '01',
        guardianName: 'Father One',
        guardianEmail: '',
        guardianPhone: '03001110001',
        bloodGroup: 'Not Set',
        dob: '2014-01-01',
        address: '',
        status: 'active',
      },
    ],
    attendance: [],
    leaveRequests: [],
    grades: [],
    classTests: [],
    homework: [],
    fees: [
      {
        id: 'fee-1',
        instituteId: 'inst-1',
        studentId: 'stu-existing',
        classId: 'cls-1',
        title: 'Tuition',
        term: '2026-04',
        amountDue: 5000,
        amountPaid: 0,
        dueDate: '2026-04-10',
        status: 'unpaid',
        month: '2026-04',
      },
    ],
    teachers: [],
    payroll: [],
    teacherAttendance: [],
    calendarEvents: [],
    announcements: [],
    r2Configured: false,
    lastSyncedAt: '2026-04-01T00:00:00.000Z',
    ...overrides,
  };
}

test('reconcileBundleWithPendingQueue preserves newly added student when in-flight GET bundle returns stale list', () => {
  const staleServerBundle = makeBaseBundle();
  const pendingAdd: PendingSyncMutation = {
    mutationId: 'mut-add-stu-2',
    type: 'UPSERT_STUDENT',
    queuedAt: '2026-04-01T00:01:00.000Z',
    payload: {
      id: 'stu-new-2',
      fullName: 'Sara Khan',
      classId: 'cls-1',
      section: 'A',
      rollNo: '02',
      guardianName: 'Imran Khan',
      guardianPhone: '03009998887',
      monthlyFee: 3500,
      status: 'active',
    },
  };

  const result = reconcileBundleWithPendingQueue({
    baseBundle: staleServerBundle,
    pendingQueue: [pendingAdd],
    actorName: 'Admin',
    applyMutation: applyOptimisticMutation,
    isLocalCache: false,
  });

  assert.equal(result.appliedCount, 1);
  assert.equal(result.remainingQueue.length, 1);
  assert.equal(result.bundle.students.length, 2);
  const added = result.bundle.students.find((s) => s.id === 'stu-new-2');
  assert.ok(added, 'Newly queued student must stay visible after stale GET bundle arrives');
  assert.equal(added.fullName, 'Sara Khan');
  assert.ok(result.bundle.localAppliedMutationIds?.includes('mut-add-stu-2'));
});

test('reconcileBundleWithPendingQueue prevents deleted student from reappearing when stale GET arrives', () => {
  const staleServerBundle = makeBaseBundle();
  const pendingDelete: PendingSyncMutation = {
    mutationId: 'mut-del-stu-1',
    type: 'DELETE_STUDENT',
    queuedAt: '2026-04-01T00:01:00.000Z',
    payload: { id: 'stu-existing' },
  };

  const result = reconcileBundleWithPendingQueue({
    baseBundle: staleServerBundle,
    pendingQueue: [pendingDelete],
    actorName: 'Admin',
    applyMutation: applyOptimisticMutation,
    isLocalCache: false,
  });

  assert.equal(result.bundle.students.length, 0);
  assert.equal(result.remainingQueue.length, 1);
});

test('reconcileServerSyncResponse keeps concurrent mutations queued mid-flight and applies them onto returned bundle', () => {
  const mut1: PendingSyncMutation = {
    mutationId: 'mut-1',
    type: 'UPSERT_STUDENT',
    queuedAt: '2026-04-01T00:01:00.000Z',
    payload: {
      id: 'stu-2',
      fullName: 'Synced Student',
      classId: 'cls-1',
      rollNo: '02',
    },
  };
  const mut2Concurrent: PendingSyncMutation = {
    mutationId: 'mut-2',
    type: 'UPSERT_STUDENT',
    queuedAt: '2026-04-01T00:01:02.000Z',
    payload: {
      id: 'stu-3',
      fullName: 'Midflight Student',
      classId: 'cls-1',
      rollNo: '03',
    },
  };

  // Server processed mut-1 before mut-2 arrived, so serverBundle only has stu-existing + stu-2
  const serverBundleAfterMut1 = applyOptimisticMutation(makeBaseBundle(), mut1, 'Admin');
  serverBundleAfterMut1.processedMutationIds = ['mut-1'];

  const { remainingQueue, bundle } = reconcileServerSyncResponse({
    serverBundle: serverBundleAfterMut1,
    latestQueue: [mut1, mut2Concurrent],
    ackedIds: ['mut-1'],
    actorName: 'Admin',
    applyMutation: applyOptimisticMutation,
  });

  assert.equal(remainingQueue.length, 1);
  assert.equal(remainingQueue[0].mutationId, 'mut-2');
  assert.ok(bundle);
  assert.equal(bundle.students.length, 3);
  assert.ok(bundle.students.some((s) => s.id === 'stu-3' && s.fullName === 'Midflight Student'));
});

test('reconcileBundleWithPendingQueue on local cache reopen skips already-applied mutations and replays missing ones', () => {
  const feePayMut: PendingSyncMutation = {
    mutationId: 'mut-pay-1',
    type: 'RECORD_FEE_PAYMENT',
    queuedAt: '2026-04-01T00:01:00.000Z',
    payload: { invoiceId: 'fee-1', paymentAmount: 2000 },
  };
  const addStudentMut: PendingSyncMutation = {
    mutationId: 'mut-stu-2',
    type: 'UPSERT_STUDENT',
    queuedAt: '2026-04-01T00:01:05.000Z',
    payload: {
      id: 'stu-2',
      fullName: 'Replayed On Reopen',
      classId: 'cls-1',
      rollNo: '02',
    },
  };

  // Simulate cached bundle already containing mut-pay-1, but missing mut-stu-2
  const cachedWithPayment = applyOptimisticMutation(makeBaseBundle(), feePayMut, 'Admin');
  cachedWithPayment.localAppliedMutationIds = ['mut-pay-1'];

  const { bundle } = reconcileBundleWithPendingQueue({
    baseBundle: cachedWithPayment,
    pendingQueue: [feePayMut, addStudentMut],
    actorName: 'Admin',
    applyMutation: applyOptimisticMutation,
    isLocalCache: true,
  });

  // Payment must NOT double-apply (2000 + 2000 = 4000 would be a bug)
  assert.equal(bundle.fees[0].amountPaid, 2000);
  // Missing queued student MUST appear immediately on reopen
  assert.ok(bundle.students.some((s) => s.id === 'stu-2' && s.fullName === 'Replayed On Reopen'));
});

test('reconcileBundleWithPendingQueue strips mutations already confirmed by server processedMutationIds', () => {
  const mutAckedByServerEarlier: PendingSyncMutation = {
    mutationId: 'mut-dropped-ack',
    type: 'RECORD_FEE_PAYMENT',
    queuedAt: '2026-04-01T00:01:00.000Z',
    payload: { invoiceId: 'fee-1', paymentAmount: 2000 },
  };
  const serverBundle = applyOptimisticMutation(makeBaseBundle(), mutAckedByServerEarlier, 'Admin');
  serverBundle.processedMutationIds = ['mut-dropped-ack'];

  const result = reconcileBundleWithPendingQueue({
    baseBundle: serverBundle,
    pendingQueue: [mutAckedByServerEarlier],
    actorName: 'Admin',
    applyMutation: applyOptimisticMutation,
    isLocalCache: false,
  });

  assert.equal(result.remainingQueue.length, 0);
  assert.equal(result.bundle.fees[0].amountPaid, 2000);
});

test('coalesceMutationQueue merges partial student login toggle with creation payload instead of wiping fields', () => {
  const createStu: PendingSyncMutation = {
    mutationId: 'mut-create',
    type: 'UPSERT_STUDENT',
    queuedAt: '2026-04-01T00:00:00.000Z',
    payload: {
      id: 'stu-10',
      fullName: 'Bilal Ahmed',
      admissionNo: 'ADM-010',
      classId: 'cls-1',
      rollNo: '02',
      phone: '03005551234',
      guardianName: 'Tariq Ahmed',
      guardianPhone: '03005559999',
      monthlyFee: 4500,
    },
  };
  const toggleLogin: PendingSyncMutation = {
    mutationId: 'mut-toggle',
    type: 'UPSERT_STUDENT',
    queuedAt: '2026-04-01T00:00:01.000Z',
    payload: {
      id: 'stu-10',
      fullName: 'Bilal Ahmed',
      classId: 'cls-1',
      rollNo: '02',
      loginEnabled: true,
    },
  };

  const compacted = coalesceMutationQueue([createStu, toggleLogin]);
  assert.equal(compacted.length, 1);
  const p = compacted[0].payload as Record<string, unknown>;
  assert.equal(p.admissionNo, 'ADM-010');
  assert.equal(p.guardianName, 'Tariq Ahmed');
  assert.equal(p.guardianPhone, '03005559999');
  assert.equal(p.monthlyFee, 4500);
  assert.equal(p.loginEnabled, true);
});

test('reconcileQueueAfterSync preserves items added concurrently while sync batch was in flight', () => {
  const remaining = reconcileQueueAfterSync(
    [
      { mutationId: 'm1', type: 'UPSERT_STUDENT', payload: {}, queuedAt: '1' },
      { mutationId: 'm2', type: 'UPSERT_STUDENT', payload: {}, queuedAt: '2' },
    ],
    ['m1']
  );
  assert.deepEqual(
    remaining.map((m) => m.mutationId),
    ['m2']
  );
});
