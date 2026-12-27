import test from 'node:test';
import assert from 'node:assert/strict';
import { signEmailVerificationToken } from '../server/emailOtp.ts';
import {
  buildNotificationFeed,
  countUnreadNotifications,
  DEFAULT_NOTIFICATION_PREFERENCES,
  diffNewNotifications,
  filterPushEligibleNotifications,
} from '../src/utils/notificationFeed';
import type { InstituteBundle, SessionUser } from '../src/types/school';

function createBaseBundle(): InstituteBundle {
  return {
    institute: {
      id: 'inst-1',
      name: 'Crescent Academy',
      code: 'CRES-101',
      tagline: 'Learning First',
      address: 'Main Campus',
      phone: '03001112222',
      email: 'info@crescent.edu',
      createdAt: '2026-01-01T00:00:00Z',
    },
    classes: [
      {
        id: 'cls-1',
        instituteId: 'inst-1',
        name: 'Grade 5 - Section A',
        gradeLevel: 'Grade 5',
        section: 'A',
        classTeacherId: 'tch-1',
        room: 'R-1',
        subjects: ['Math', 'English'],
        academicYear: '2026-2027',
      },
    ],
    subjects: [],
    timetable: [],
    students: [
      {
        id: 'stu-1',
        instituteId: 'inst-1',
        admissionNo: 'ADM-1',
        fullName: 'Ayesha Khan',
        classId: 'cls-1',
        section: 'A',
        rollNo: '1',
        guardianName: 'Tariq Khan',
        guardianEmail: 'tariq@example.com',
        guardianPhone: '0300-5551111',
        bloodGroup: 'O+',
        dob: '2015-03-10',
        address: 'House 1',
        status: 'active',
      },
      {
        id: 'stu-2',
        instituteId: 'inst-1',
        admissionNo: 'ADM-2',
        fullName: 'Bilal Ahmed',
        classId: 'cls-1',
        section: 'A',
        rollNo: '2',
        guardianName: 'Saeed Ahmed',
        guardianEmail: 'saeed@example.com',
        guardianPhone: '0300-9998888',
        bloodGroup: 'A+',
        dob: '2015-04-12',
        address: 'House 2',
        status: 'active',
      },
    ],
    attendance: [
      {
        id: 'att-1',
        instituteId: 'inst-1',
        studentId: 'stu-1',
        classId: 'cls-1',
        date: '2026-04-18',
        status: 'absent',
        markedBy: 'tch-1',
        updatedAt: '2026-04-18T08:15:00Z',
      },
      {
        id: 'att-2',
        instituteId: 'inst-1',
        studentId: 'stu-2',
        classId: 'cls-1',
        date: '2026-04-18',
        status: 'absent',
        markedBy: 'tch-1',
        updatedAt: '2026-04-18T08:16:00Z',
      },
    ],
    leaveRequests: [
      {
        id: 'lv-1',
        instituteId: 'inst-1',
        requesterRole: 'parent',
        studentId: 'stu-1',
        applicantName: 'Ayesha Khan',
        category: 'sick',
        startDate: '2026-04-19',
        endDate: '2026-04-19',
        reason: 'Fever',
        status: 'approved',
        reviewedBy: 'Principal',
        reviewedAt: '2026-04-18T10:00:00Z',
        createdAt: '2026-04-18T07:00:00Z',
      },
      {
        id: 'lv-2',
        instituteId: 'inst-1',
        requesterRole: 'teacher',
        teacherId: 'tch-1',
        applicantName: 'Miss Sana',
        category: 'family',
        startDate: '2026-04-20',
        endDate: '2026-04-21',
        reason: 'Wedding',
        status: 'pending',
        createdAt: '2026-04-18T07:30:00Z',
      },
    ],
    grades: [],
    homework: [
      {
        id: 'hw-1',
        instituteId: 'inst-1',
        classId: 'cls-1',
        subject: 'Math',
        title: 'Fractions Worksheet',
        description: 'Complete exercise 4.2',
        dueDate: '2026-04-20',
        teacherId: 'tch-1',
        teacherName: 'Miss Sana',
        submissions: {},
        createdAt: '2026-04-18T09:00:00Z',
      },
    ],
    fees: [
      {
        id: 'fee-1',
        instituteId: 'inst-1',
        studentId: 'stu-1',
        title: 'April Monthly Tuition',
        term: 'April 2026',
        amountDue: 5000,
        discount: 500,
        amountPaid: 1000,
        dueDate: '2026-04-10',
        status: 'overdue',
      },
      {
        id: 'fee-2',
        instituteId: 'inst-1',
        studentId: 'stu-2',
        title: 'April Monthly Tuition',
        term: 'April 2026',
        amountDue: 5000,
        amountPaid: 0,
        dueDate: '2026-04-25',
        status: 'unpaid',
      },
    ],
    teachers: [],
    payroll: [],
    teacherAttendance: [],
    calendarEvents: [
      {
        id: 'evt-1',
        instituteId: 'inst-1',
        title: 'Parent Teacher Meeting',
        date: '2026-04-21',
        category: 'meeting',
        audience: 'parents',
        location: 'Auditorium',
        description: 'Mid-term progress review',
      },
      {
        id: 'evt-2',
        instituteId: 'inst-1',
        title: 'Staff Workshop',
        date: '2026-04-21',
        category: 'meeting',
        audience: 'teachers',
        location: 'Board Room',
        description: 'Curriculum alignment',
      },
    ],
    announcements: [
      {
        id: 'ann-1',
        instituteId: 'inst-1',
        title: 'Summer Timing Update',
        body: 'School closes at 1:00 PM starting Monday.',
        priority: 'urgent',
        targetRole: 'all',
        authorName: 'Principal',
        createdAt: '2026-04-18T11:00:00Z',
      },
      {
        id: 'ann-2',
        instituteId: 'inst-1',
        title: 'Faculty Grading Deadline',
        body: 'Upload all Term 1 sheets by Friday.',
        priority: 'normal',
        targetRole: 'teacher',
        authorName: 'Principal',
        createdAt: '2026-04-18T11:05:00Z',
      },
    ],
    r2Configured: false,
    lastSyncedAt: '2026-04-18T12:00:00Z',
  };
}

const parentUser: SessionUser = {
  id: 'usr-parent-1',
  instituteId: 'inst-1',
  displayName: 'Tariq Khan',
  email: 'tariq@example.com',
  phone: '03005551111',
  role: 'parent',
  linkedStudentIds: ['stu-1'],
};

const adminUser: SessionUser = {
  id: 'usr-admin-1',
  instituteId: 'inst-1',
  displayName: 'Principal',
  email: 'principal@crescent.edu',
  role: 'admin',
  linkedStudentIds: [],
};

test('parent feed scopes notifications strictly to linked child and parent audiences', () => {
  const bundle = createBaseBundle();
  const feed = buildNotificationFeed({
    bundle,
    user: parentUser,
    effectiveRole: 'parent',
    referenceDateIso: '2026-04-18',
  });

  // Should see targetRole='all' announcement, NOT targetRole='teacher' announcement
  assert.ok(feed.some((n) => n.id === 'ann:ann-1'));
  assert.ok(!feed.some((n) => n.id === 'ann:ann-2'));

  // Should see stu-1 fee with discounted remaining balance (5000 - 500 - 1000 = 3500), not stu-2 fee
  const feeItem = feed.find((n) => n.category === 'fees');
  assert.ok(feeItem);
  assert.ok(feeItem.body.includes('3,500'));
  assert.ok(!feed.some((n) => n.itemId === 'fee-2'));

  // Should see stu-1 absence & leave approval, not stu-2 absence or teacher leave
  assert.ok(feed.some((n) => n.id === 'att:att-1:absent'));
  assert.ok(!feed.some((n) => n.id === 'att:att-2:absent'));
  assert.ok(feed.some((n) => n.id === 'leave:lv-1:approved'));
  assert.ok(!feed.some((n) => n.itemId === 'lv-2'));

  // Should see parent PTM event, not teachers-only workshop
  assert.ok(feed.some((n) => n.id === 'evt:evt-1:2026-04-21'));
  assert.ok(!feed.some((n) => n.id === 'evt:evt-2:2026-04-21'));
});

test('admin feed surfaces pending teacher leave requests and all announcements', () => {
  const bundle = createBaseBundle();
  const feed = buildNotificationFeed({
    bundle,
    user: adminUser,
    effectiveRole: 'admin',
    referenceDateIso: '2026-04-18',
  });

  assert.ok(feed.some((n) => n.id === 'ann:ann-1'));
  assert.ok(feed.some((n) => n.id === 'ann:ann-2'));
  const teacherLeave = feed.find((n) => n.itemId === 'lv-2');
  assert.ok(teacherLeave);
  assert.equal(teacherLeave.tab, 'payroll');
});

test('diffNewNotifications and unread count detect new arrivals cleanly', () => {
  const prevBundle = createBaseBundle();
  const nextBundle = createBaseBundle();
  nextBundle.announcements.unshift({
    id: 'ann-3',
    instituteId: 'inst-1',
    title: 'Holiday Tomorrow',
    body: 'Campus closed for maintenance.',
    priority: 'urgent',
    targetRole: 'all',
    authorName: 'Principal',
    createdAt: '2026-04-18T13:00:00Z',
  });

  const prevFeed = buildNotificationFeed({
    bundle: prevBundle,
    user: parentUser,
    effectiveRole: 'parent',
    referenceDateIso: '2026-04-18',
  });
  const nextFeed = buildNotificationFeed({
    bundle: nextBundle,
    user: parentUser,
    effectiveRole: 'parent',
    referenceDateIso: '2026-04-18',
  });

  const arrived = diffNewNotifications(prevFeed, nextFeed);
  assert.equal(arrived.length, 1);
  assert.equal(arrived[0].id, 'ann:ann-3');

  const readIds = new Set(prevFeed.map((i) => i.id));
  assert.equal(countUnreadNotifications(nextFeed, readIds), 1);
});

test('validatePushSubscriptionInput allows valid HTTPS endpoints and blocks private or non-HTTPS URLs', async () => {
  const { validatePushSubscriptionInput } = await import('../server/webPush');

  assert.equal(
    validatePushSubscriptionInput({
      endpoint: 'http://fcm.googleapis.com/fcm/send/abc',
      keys: { p256dh: 'B'.repeat(40), auth: 'A'.repeat(20) },
    }),
    null
  );

  assert.equal(
    validatePushSubscriptionInput({
      endpoint: 'https://127.0.0.1/push',
      keys: { p256dh: 'B'.repeat(40), auth: 'A'.repeat(20) },
    }),
    null
  );

  const valid = validatePushSubscriptionInput({
    endpoint: 'https://fcm.googleapis.com/fcm/send/example-token-123',
    keys: { p256dh: 'B'.repeat(40), auth: 'A'.repeat(20) },
  });
  assert.ok(valid);
  assert.equal(valid.endpoint, 'https://fcm.googleapis.com/fcm/send/example-token-123');
});

test('buildPushJobsFromSyncMutations targets scoped parent/admin recipients for announcements and absences', async () => {
  const { buildPushJobsFromSyncMutations } = await import('../server/webPush');
  const prevBundle = createBaseBundle();
  const nextBundle = createBaseBundle();

  const users = [
    {
      ...adminUser,
      passwordHash: 'salt:hash',
    },
    {
      ...parentUser,
      passwordHash: 'salt:hash',
    },
  ];

  nextBundle.attendance.push({
    id: 'att-new',
    instituteId: 'inst-1',
    studentId: 'stu-1',
    classId: 'cls-1',
    date: '2026-04-19',
    status: 'absent',
    markedBy: 'usr-admin-1',
    updatedAt: '2026-04-19T08:15:00Z',
  });

  const jobs = buildPushJobsFromSyncMutations({
    mutations: [
      {
        mutationId: 'm-1',
        type: 'CREATE_ANNOUNCEMENT',
        payload: {
          id: 'ann-9',
          title: 'Early Dismissal',
          body: 'Campus closes at 12:30 PM.',
          priority: 'urgent',
          targetRole: 'parent',
        },
        queuedAt: '2026-04-19T08:00:00Z',
      },
      {
        mutationId: 'm-2',
        type: 'UPSERT_ATTENDANCE',
        payload: {
          studentId: 'stu-1',
          classId: 'cls-1',
          date: '2026-04-19',
          status: 'absent',
        },
        queuedAt: '2026-04-19T08:15:00Z',
      },
    ],
    prevBucket: { ...prevBundle, processedMutationIds: [] },
    nextBucket: { ...nextBundle, processedMutationIds: [] },
    users,
    actorUser: users[0],
  });

  assert.equal(jobs.length, 2);
  assert.deepEqual(jobs[0].targetUserIds, ['usr-parent-1']);
  assert.ok(jobs[0].payload.title.includes('URGENT'));
  assert.deepEqual(jobs[1].targetUserIds, ['usr-parent-1']);
  assert.ok(jobs[1].payload.title.includes('Absence Alert'));
});

test('Express /api/notifications endpoints require auth, validate URLs, and persist push subscriptions', async () => {
  const http = await import('http');
  const fs = await import('fs');
  const os = await import('os');
  const path = await import('path');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edunex-push-test-'));
  process.env.STORE_DIR = tmpDir;
  process.env.DISABLE_SERVER_LISTEN = 'true';
  process.env.DISABLE_R2 = 'true';

  const testSecret = 'notifications-unit-test-secret-32-ok';
  process.env.SESSION_SECRET = process.env.SESSION_SECRET || testSecret;
  const activeSecret = process.env.SESSION_SECRET;
  const { createApiApp } = await import('../server');
  const app = createApiApp();
  const srv = http.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  const address = srv.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  try {
    const unauth = await fetch(`http://127.0.0.1:${port}/api/notifications/status`);
    assert.equal(unauth.status, 401);

    const suffix = Date.now().toString(36);
    const adminEmail = `push.${suffix}@example.com`;
    const regRes = await fetch(`http://127.0.0.1:${port}/api/auth/register-institute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instituteName: `Push Test Academy ${suffix}`,
        instituteType: 'School',
        adminName: 'Push Admin',
        email: adminEmail,
        emailVerificationToken: signEmailVerificationToken({
          email: adminEmail,
          secret: activeSecret,
        }),
        phone: `+1555${Math.floor(1000000 + Math.random() * 8999999)}`,
        password: 'PushPassword123!',
      }),
    });
    assert.equal(regRes.status, 200);
    const regJson = (await regRes.json()) as { token: string };
    assert.ok(regJson.token);

    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${regJson.token}`,
    };

    // Reject insecure non-HTTPS endpoint
    const badSub = await fetch(`http://127.0.0.1:${port}/api/notifications/subscribe`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        endpoint: 'http://insecure.example.com/push/1',
        keys: { p256dh: 'B'.repeat(40), auth: 'A'.repeat(20) },
      }),
    });
    assert.equal(badSub.status, 400);

    // Accept valid HTTPS Web Push subscription
    const endpoint = 'https://fcm.googleapis.com/fcm/send/unit-test-endpoint';
    const goodSub = await fetch(`http://127.0.0.1:${port}/api/notifications/subscribe`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        endpoint,
        keys: { p256dh: 'B'.repeat(40), auth: 'A'.repeat(20) },
        userAgent: 'TestAgent/1.0',
      }),
    });
    assert.equal(goodSub.status, 200);
    const goodJson = (await goodSub.json()) as { ok: boolean; subscribedCount: number };
    assert.equal(goodJson.ok, true);
    assert.equal(goodJson.subscribedCount, 1);

    const statusRes = await fetch(
      `http://127.0.0.1:${port}/api/notifications/status?endpoint=${encodeURIComponent(endpoint)}`,
      { headers: { Authorization: `Bearer ${regJson.token}` } }
    );
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as {
      subscribedCount: number;
      currentDeviceSubscribed: boolean;
    };
    assert.equal(statusJson.subscribedCount, 1);
    assert.equal(statusJson.currentDeviceSubscribed, true);

    const unsubRes = await fetch(`http://127.0.0.1:${port}/api/notifications/unsubscribe`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ endpoint }),
    });
    assert.equal(unsubRes.status, 200);
    const unsubJson = (await unsubRes.json()) as { ok: boolean; removed: number };
    assert.equal(unsubJson.ok, true);
    assert.equal(unsubJson.removed, 1);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('filterPushEligibleNotifications suppresses read, muted, non-urgent, and paused pop-ups', () => {
  const bundle = createBaseBundle();
  const feed = buildNotificationFeed({
    bundle,
    user: parentUser,
    effectiveRole: 'parent',
    referenceDateIso: '2026-04-18',
  });

  const urgentOnly = filterPushEligibleNotifications({
    items: feed,
    readIds: new Set(),
    prefs: { ...DEFAULT_NOTIFICATION_PREFERENCES, urgentOnly: true },
  });
  assert.ok(urgentOnly.length > 0);
  assert.ok(urgentOnly.every((i) => i.severity === 'urgent'));

  const noFees = filterPushEligibleNotifications({
    items: urgentOnly,
    readIds: new Set(),
    prefs: { ...DEFAULT_NOTIFICATION_PREFERENCES, urgentOnly: true, mutedCategories: ['fees'] },
  });
  assert.ok(noFees.every((i) => i.category !== 'fees'));

  const paused = filterPushEligibleNotifications({
    items: feed,
    readIds: new Set(),
    prefs: { ...DEFAULT_NOTIFICATION_PREFERENCES, osPopupsEnabled: false },
  });
  assert.equal(paused.length, 0);

  const readFiltered = filterPushEligibleNotifications({
    items: urgentOnly,
    readIds: new Set(urgentOnly.map((i) => i.id)),
    prefs: { ...DEFAULT_NOTIFICATION_PREFERENCES, urgentOnly: true },
  });
  assert.equal(readFiltered.length, 0);
});

test('buildPushJobsFromSyncMutations collapses multiple sibling fee updates into one calm push per parent', async () => {
  const { buildPushJobsFromSyncMutations } = await import('../server/webPush');
  const prevBundle = createBaseBundle();
  const nextBundle = createBaseBundle();

  const parentWithTwoKids = {
    ...parentUser,
    linkedStudentIds: ['stu-1', 'stu-2'],
    passwordHash: 'salt:hash',
  };
  const users = [
    { ...adminUser, passwordHash: 'salt:hash' },
    parentWithTwoKids,
  ];

  nextBundle.fees.push(
    {
      id: 'fee-new-1',
      instituteId: 'inst-1',
      studentId: 'stu-1',
      title: 'May Fee',
      term: 'May 2026',
      amountDue: 4000,
      amountPaid: 0,
      dueDate: '2026-05-10',
      status: 'unpaid',
    },
    {
      id: 'fee-new-2',
      instituteId: 'inst-1',
      studentId: 'stu-2',
      title: 'May Fee',
      term: 'May 2026',
      amountDue: 3500,
      amountPaid: 0,
      dueDate: '2026-05-10',
      status: 'unpaid',
    }
  );

  const jobs = buildPushJobsFromSyncMutations({
    mutations: [
      {
        mutationId: 'm-fees',
        type: 'GENERATE_MONTHLY_FEES',
        payload: { month: '2026-05', dueDate: '2026-05-10' },
        queuedAt: '2026-05-01T08:00:00Z',
      },
    ],
    prevBucket: { ...prevBundle, processedMutationIds: [] },
    nextBucket: { ...nextBundle, processedMutationIds: [] },
    users,
    actorUser: users[0],
  });

  assert.equal(jobs.length, 1);
  assert.deepEqual(jobs[0].targetUserIds, ['usr-parent-1']);
  assert.ok(jobs[0].payload.title.includes('2 invoices'));
  assert.equal(jobs[0].payload.renotify, false);
});



