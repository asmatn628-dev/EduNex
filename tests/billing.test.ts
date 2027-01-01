import assert from 'node:assert/strict';
import test from 'node:test';
import { signEmailVerificationToken } from '../server/emailOtp.ts';
import {
  DEFAULT_PLATFORM_BILLING_CONFIG,
  addDaysIso,
  addMonthsIso,
  applyApprovedQuoteToSubscription,
  canAddNewStudents,
  computeBillingQuote,
  getEffectiveStudentLimit,
  getSubscriptionAccessState,
  isProDesignActive,
  normalizeSubscription,
} from '../src/utils/billing.ts';
import {
  unpackBillingConfig,
  unpackInstituteSummaryTable,
} from '../src/utils/billingCompact.ts';

test('default billing catalog matches 7-day/10-student trial and 100/350/500/1000/2000 student tiers', () => {
  assert.equal(DEFAULT_PLATFORM_BILLING_CONFIG.freeStudentLimit, 10);
  assert.equal(DEFAULT_PLATFORM_BILLING_CONFIG.trialDays, 7);
  assert.deepEqual(
    DEFAULT_PLATFORM_BILLING_CONFIG.plans.map((p) => p.id),
    ['free', 'tier_100', 'tier_350', 'tier_500', 'tier_1000', 'tier_2000'],
  );
  assert.deepEqual(
    DEFAULT_PLATFORM_BILLING_CONFIG.plans.map((p) => p.studentLimit),
    [10, 100, 350, 500, 1000, 2000],
  );
  const t100 = DEFAULT_PLATFORM_BILLING_CONFIG.plans.find((p) => p.id === 'tier_100');
  const t350 = DEFAULT_PLATFORM_BILLING_CONFIG.plans.find((p) => p.id === 'tier_350');
  const t500 = DEFAULT_PLATFORM_BILLING_CONFIG.plans.find((p) => p.id === 'tier_500');
  const t1000 = DEFAULT_PLATFORM_BILLING_CONFIG.plans.find((p) => p.id === 'tier_1000');
  const t2000 = DEFAULT_PLATFORM_BILLING_CONFIG.plans.find((p) => p.id === 'tier_2000');
  assert.ok(t100 && t350 && t500 && t1000 && t2000);
  assert.deepEqual(t100.pricing, { '3m': 1500, '6m': 2700, '12m': 4800 });
  assert.deepEqual(t350.pricing, { '3m': 3000, '6m': 5400, '12m': 9600 });
  assert.deepEqual(t500.pricing, { '3m': 4200, '6m': 7500, '12m': 13500 });
  assert.deepEqual(t1000.pricing, { '3m': 7000, '6m': 12600, '12m': 22500 });
  assert.deepEqual(t2000.pricing, { '3m': 11000, '6m': 19800, '12m': 36000 });
  assert.deepEqual(DEFAULT_PLATFORM_BILLING_CONFIG.proDesign.pricing, {
    '3m': 1500,
    '6m': 2700,
    '12m': 4800,
  });
});

test('computeBillingQuote calculates base plans, add-ons, and add-on-only orders', () => {
  const fullQuote = computeBillingQuote(DEFAULT_PLATFORM_BILLING_CONFIG, {
    planId: 'tier_350',
    billingCycle: '6m',
    smsPackId: 'sms_1500',
    includeProDesign: true,
    aiScanPackId: 'ai_300',
  });
  assert.equal(fullQuote.isEmpty, false);
  assert.equal(fullQuote.baseAmountPkr, 5400);
  assert.equal(fullQuote.smsAmountPkr, 4000);
  assert.equal(fullQuote.smsCreditsAdded, 1500);
  assert.equal(fullQuote.proDesignAmountPkr, 2700);
  assert.equal(fullQuote.proDesignMonths, 6);
  assert.equal(fullQuote.aiScanAmountPkr, 3600);
  assert.equal(fullQuote.aiScanCreditsAdded, 300);
  assert.equal(fullQuote.totalAmountPkr, 5400 + 4000 + 2700 + 3600);

  const addOnOnly = computeBillingQuote(DEFAULT_PLATFORM_BILLING_CONFIG, {
    planId: null,
    billingCycle: 'none',
    smsPackId: 'sms_500',
    includeProDesign: false,
    aiScanPackId: 'ai_100',
  });
  assert.equal(addOnOnly.isEmpty, false);
  assert.equal(addOnOnly.baseAmountPkr, 0);
  assert.equal(addOnOnly.totalAmountPkr, 3000);
});

test('canAddNewStudents enforces 10-student 7-day trial and expired plan lockouts', () => {
  const createdIso = '2026-06-10T12:00:00.000Z';
  const day3 = Date.parse('2026-06-13T12:00:00.000Z');
  const day8 = Date.parse('2026-06-18T12:00:00.000Z');
  const trialSub = normalizeSubscription({
    planId: 'free',
    studentLimit: 10,
    expiresAt: addDaysIso(createdIso, 7),
  });

  // Active trial allows up to 10 students
  assert.equal(canAddNewStudents(trialSub, 9, 1, day3).allowed, true);
  assert.equal(canAddNewStudents(trialSub, 10, 1, day3).allowed, false);
  assert.equal(canAddNewStudents(trialSub, 10, 1, day3).limit, 10);

  // After 7 days, trial blocks even if under 10 students
  const expiredTrialCheck = canAddNewStudents(trialSub, 2, 1, day8);
  assert.equal(expiredTrialCheck.allowed, false);
  assert.equal(expiredTrialCheck.isTrialExpired, true);
  assert.equal(
    getSubscriptionAccessState(trialSub, createdIso, day8).accessBlocked,
    true,
  );

  // Pre-existing free institute without explicit expiresAt derives trial expiry from createdAt
  const legacyFree = normalizeSubscription(null);
  assert.equal(
    getSubscriptionAccessState(legacyFree, createdIso, day3).isTrialActive,
    true,
  );
  assert.equal(
    getSubscriptionAccessState(legacyFree, createdIso, day8).isTrialExpired,
    true,
  );

  const expiredPaid = normalizeSubscription({
    planId: 'tier_1000',
    studentLimit: 1000,
    expiresAt: '2026-06-01T00:00:00.000Z',
    proDesignExpiresAt: '2026-06-01T00:00:00.000Z',
    smsCredits: 100,
    aiScanCredits: 25,
  });
  assert.equal(getEffectiveStudentLimit(expiredPaid, day3), 10);
  assert.equal(isProDesignActive(expiredPaid, day3), false);
  assert.equal(canAddNewStudents(expiredPaid, 5, 1, day3).allowed, false);
  assert.equal(canAddNewStudents(expiredPaid, 5, 1, day3).isExpiredPaidPlan, true);
  assert.equal(
    getSubscriptionAccessState(expiredPaid, createdIso, day3).accessBlocked,
    true,
  );

  // Active paid plan with owner unlimited override allows >2000 students
  const activeUnlimited = normalizeSubscription({
    planId: 'tier_2000',
    studentLimit: null,
    expiresAt: '2026-12-01T00:00:00.000Z',
  });
  assert.equal(canAddNewStudents(activeUnlimited, 5000, 1, day3).allowed, true);
  assert.equal(canAddNewStudents(activeUnlimited, 5000, 1, day3).limit, null);
});

test('early renewal stacks months onto existing future expiry for plan and Pro Design', () => {
  const now = Date.parse('2026-06-01T00:00:00.000Z');
  const existingExpiry = '2026-08-01T00:00:00.000Z';
  const stacked = addMonthsIso(existingExpiry, 3, now);
  assert.equal(stacked, '2026-11-01T00:00:00.000Z');

  const currentSub = normalizeSubscription({
    planId: 'tier_350',
    studentLimit: 350,
    expiresAt: existingExpiry,
    proDesignExpiresAt: '2026-07-15T00:00:00.000Z',
    smsCredits: 200,
    aiScanCredits: 50,
  });

  const quote = computeBillingQuote(DEFAULT_PLATFORM_BILLING_CONFIG, {
    planId: 'tier_1000',
    billingCycle: '6m',
    smsPackId: 'sms_500',
    includeProDesign: true,
    aiScanPackId: 'ai_100',
  });

  const next = applyApprovedQuoteToSubscription(
    currentSub,
    quote,
    DEFAULT_PLATFORM_BILLING_CONFIG,
    'admin@example.com',
    now,
  );
  assert.equal(next.planId, 'tier_1000');
  assert.equal(next.studentLimit, 1000);
  assert.equal(next.expiresAt, '2027-02-01T00:00:00.000Z');
  assert.equal(next.proDesignExpiresAt, '2027-01-15T00:00:00.000Z');
  assert.equal(next.smsCredits, 700);
  assert.equal(next.aiScanCredits, 150);
  assert.equal(isProDesignActive(next, now), true);
});

test('mutation layer enforces 10-student trial cap on create while allowing edits and blocking subscription tampering', async () => {
  const { applyInstituteMutation } = await import('../server/mutations.ts');
  const instituteId = 'inst-softlock-test';
  const adminUser = {
    id: 'usr-admin-1',
    instituteId,
    displayName: 'Principal',
    email: 'principal@softlock.edu',
    phone: '+923001112233',
    passwordHash: 'hash',
    role: 'admin' as const,
    linkedStudentIds: [],
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  const students = Array.from({ length: 10 }, (_, idx) => ({
    id: `stu-${idx + 1}`,
    instituteId,
    admissionNo: `ADM-${idx + 1}`,
    rollNo: String(idx + 1),
    fullName: `Student ${idx + 1}`,
    classId: 'cls-1',
    section: 'A',
    gender: 'male' as const,
    guardianName: 'Guardian',
    guardianEmail: '',
    guardianPhone: '+923000000000',
    bloodGroup: 'Not Set',
    dob: '2015-01-01',
    address: 'Main Rd',
    monthlyFee: 1000,
    feeDiscount: 0,
    admissionDate: '2026-01-01',
    status: 'active' as const,
  }));
  const bucket = {
    institute: {
      id: instituteId,
      name: 'SoftLock Academy',
      code: 'SL-100',
      tagline: 'Test',
      address: 'Main Rd',
      phone: '+923001112233',
      email: 'principal@softlock.edu',
      academicYear: '2026-2027',
      logoUrl: '',
      createdAt: new Date().toISOString(),
      subscription: normalizeSubscription({
        planId: 'free',
        studentLimit: 10,
        expiresAt: addDaysIso(null, 7),
      }),
    },
    classes: [
      {
        id: 'cls-1',
        instituteId,
        name: 'Grade 1',
        gradeLevel: '1',
        section: 'A',
        classTeacherId: '',
        room: '101',
        subjects: [],
        capacity: 100,
        academicYear: '2026-2027',
      },
    ],
    teachers: [],
    students,
    attendance: [],
    grades: [],
    homework: [],
    announcements: [],
    fees: [],
    payroll: [],
    teacherAttendance: [],
    processedMutationIds: [],
    calendarEvents: [],
    timetable: [],
    leaveRequests: [],
    subjects: [],
    classTests: [],
  };

  // Creating student #11 must fail under 10-student trial cap
  assert.throws(
    () =>
      applyInstituteMutation(bucket, adminUser, {
        mutationId: 'm1',
        type: 'UPSERT_STUDENT',
        payload: {
          id: 'stu-11',
          fullName: 'Student 11',
          classId: 'cls-1',
          rollNo: '11',
          guardianName: 'Parent 11',
          guardianPhone: '+923009999999',
        },
        queuedAt: '2026-06-01T00:00:00.000Z',
      }),
    /10|limit|upgrade/i,
  );
  assert.equal(bucket.students.length, 10);

  // Editing existing student #10 MUST succeed during active trial
  applyInstituteMutation(bucket, adminUser, {
    mutationId: 'm2',
    type: 'UPSERT_STUDENT',
    payload: {
      id: 'stu-10',
      fullName: 'Student 10 Updated',
      classId: 'cls-1',
      rollNo: '10',
      guardianName: 'Guardian',
      guardianPhone: '+923000000000',
    },
    queuedAt: '2026-06-01T00:00:00.000Z',
  });
  assert.equal(bucket.students.find((s) => s.id === 'stu-10')?.fullName, 'Student 10 Updated');

  // UPDATE_INSTITUTE cannot self-upgrade subscription
  applyInstituteMutation(bucket, adminUser, {
    mutationId: 'm3',
    type: 'UPDATE_INSTITUTE',
    payload: {
      name: 'SoftLock Academy Renamed',
      subscription: {
        planId: 'tier_2000',
        studentLimit: null,
        expiresAt: '2099-01-01T00:00:00.000Z',
        smsCredits: 99999,
        aiScanCredits: 99999,
      },
    },
    queuedAt: '2026-06-01T00:00:00.000Z',
  });
  assert.equal(bucket.institute.name, 'SoftLock Academy Renamed');
  assert.equal(bucket.institute.subscription.planId, 'free');
  assert.equal(bucket.institute.subscription.studentLimit, 10);
  assert.equal(bucket.institute.subscription.smsCredits, 0);
  assert.equal(bucket.institute.subscription.aiScanCredits, 0);
});

test('billing API enforces duplicate TID guard, server-side pricing, owner Google-only access, and AI scan credit gating', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const crypto = await import('node:crypto');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edunex-billing-test-'));
  const prevStoreDir = process.env.STORE_DIR;
  const prevDisableFs = process.env.DISABLE_FIRESTORE;
  const prevDisableR2 = process.env.DISABLE_R2;
  const prevListen = process.env.DISABLE_SERVER_LISTEN;
  const prevSessionSecret = process.env.SESSION_SECRET;

  const testSecret = 'billing-unit-test-secret-32-chars-ok';
  process.env.STORE_DIR = tmpDir;
  process.env.DISABLE_FIRESTORE = 'true';
  process.env.DISABLE_R2 = 'true';
  process.env.DISABLE_SERVER_LISTEN = 'true';
  process.env.SESSION_SECRET = testSecret;

  const { createApiApp } = await import('../server.ts');
  const { isSuperAdminEmail, rejectBillingRequest } = await import('../server/billingStore.ts');
  assert.equal(isSuperAdminEmail('asmatullah9327@gmail.com'), true);
  assert.equal(isSuperAdminEmail('AsmatDevAd@gmail.com'), true);
  assert.equal(isSuperAdminEmail('random.school@example.com'), false);
  assert.equal(isSuperAdminEmail(''), false);
  const app = createApiApp();
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const signTestToken = (payload: Record<string, unknown>) => {
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', testSecret).update(encoded).digest('base64url');
    return `${encoded}.${sig}`;
  };

  try {
    const addr = server.address() as import('node:net').AddressInfo;
    const base = `http://127.0.0.1:${addr.port}`;

    // 1. Catalog is public with approved PKR rates
    const catalogRes = await fetch(`${base}/api/billing/catalog`);
    assert.equal(catalogRes.status, 200);
    const catalogData = (await catalogRes.json()) as {
      config: { currency: string; freeStudentLimit: number; plans: Array<{ id: string; pricing: Record<string, number> }> };
    };
    assert.equal(catalogData.config.currency, 'PKR');
    assert.equal(catalogData.config.freeStudentLimit, 10);
    assert.deepEqual(catalogData.config.plans.find((p) => p.id === 'tier_350')?.pricing, {
      '3m': 3000,
      '6m': 5400,
      '12m': 9600,
    });

    // 2. Super Admin overview requires auth (401 unauthenticated)
    const unauthOverview = await fetch(`${base}/api/super-admin/billing/overview`);
    assert.equal(unauthOverview.status, 401);

    // 3. Password-only registration with reserved owner email is blocked (403)
    const reservedReg = await fetch(`${base}/api/auth/register-institute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instituteName: 'Spoof Owner School',
        adminName: 'Impostor',
        email: 'asmatullah9327@gmail.com',
        phone: '+923008887777',
        password: 'Password123',
      }),
    });
    assert.equal(reservedReg.status, 403);

    // 4. Normal school registration succeeds on Free plan
    const regRes = await fetch(`${base}/api/auth/register-institute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instituteName: 'Lahore Bright School',
        adminName: 'Sara Principal',
        email: 'sara@lahorebright.edu.pk',
        emailVerificationToken: signEmailVerificationToken({
          email: 'sara@lahorebright.edu.pk',
          secret: testSecret,
        }),
        phone: '+923001234567',
        password: 'StrongPassword123',
      }),
    });
    assert.equal(regRes.status, 200);
    const regData = (await regRes.json()) as {
      token: string;
      isSuperAdmin?: boolean;
      user: { id: string; instituteId: string };
    };
    assert.equal(regData.isSuperAdmin, false);

    // 5. Normal admin is denied Owner endpoints (403)
    const adminOverview = await fetch(`${base}/api/super-admin/billing/overview`, {
      headers: { Authorization: `Bearer ${regData.token}` },
    });
    assert.equal(adminOverview.status, 403);

    const adminDetails = await fetch(
      `${base}/api/super-admin/institutes/${regData.user.instituteId}/details`,
      { headers: { Authorization: `Bearer ${regData.token}` } },
    );
    assert.equal(adminDetails.status, 403);

    // 6. Verified Google owner token IS allowed to inspect overview & major institute details
    const ownerToken = signTestToken({
      uid: 'owner_google_uid_1',
      instituteId: '__platform_owner__',
      role: 'admin',
      tv: 0,
      ownerScope: true,
      googleVerified: true,
      email: 'asmatullah9327@gmail.com',
      displayName: 'Platform Owner',
      exp: Date.now() + 60_000,
    });
    const ownerOverview = await fetch(`${base}/api/super-admin/billing/overview`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(ownerOverview.status, 200);
    const overviewData = (await ownerOverview.json()) as {
      stats: { totalInstitutes: number };
      institutes: Array<{ instituteId: string; name: string }>;
    };
    assert.equal(overviewData.stats.totalInstitutes, 1);
    assert.equal(overviewData.institutes[0]?.instituteId, regData.user.instituteId);

    const ownerDetails = await fetch(
      `${base}/api/super-admin/institutes/${regData.user.instituteId}/details`,
      { headers: { Authorization: `Bearer ${ownerToken}` } },
    );
    assert.equal(ownerDetails.status, 200);

    // 7. Billing request recomputes PKR total server-side, rejects foreign proofKey, and blocks duplicate TID
    const badProof = await fetch(`${base}/api/billing/requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${regData.token}`,
      },
      body: JSON.stringify({
        planId: 'standard',
        billingCycle: '3m',
        paymentMethod: 'jazzcash',
        transactionRef: 'TID-BADPROOF-1',
        senderName: 'Sara',
        proofKey: 'inst-other-school/receipts/stolen.png',
      }),
    });
    assert.equal(badProof.status, 400);

    const submitRes = await fetch(`${base}/api/billing/requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${regData.token}`,
      },
      body: JSON.stringify({
        planId: 'tier_350',
        billingCycle: '3m',
        smsPackId: 'sms_500',
        includeProDesign: false,
        aiScanPackId: 'ai_100',
        paymentMethod: 'jazzcash',
        transactionRef: 'TID-PKR-9001',
        senderName: 'Sara Khan',
        totalAmountPkr: 1, // Client tampering attempt must be ignored!
      }),
    });
    assert.equal(submitRes.status, 201);
    const createdReq = (await submitRes.json()) as {
      request: { id: string; quote: { totalAmountPkr: number } };
    };
    assert.equal(createdReq.request.quote.totalAmountPkr, 3000 + 1500 + 1500);

    // Duplicate pending TID (case-insensitive) must be rejected
    const dupRes = await fetch(`${base}/api/billing/requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${regData.token}`,
      },
      body: JSON.stringify({
        planId: 'tier_350',
        billingCycle: '3m',
        paymentMethod: 'jazzcash',
        transactionRef: 'tid-pkr-9001',
        senderName: 'Sara Khan',
      }),
    });
    assert.equal(dupRes.status, 400);

    // Rejected TID may be resubmitted
    await rejectBillingRequest(createdReq.request.id, 'Blurry receipt screenshot', 'asmatullah9327@gmail.com');
    const resubRes = await fetch(`${base}/api/billing/requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${regData.token}`,
      },
      body: JSON.stringify({
        planId: 'tier_350',
        billingCycle: '3m',
        paymentMethod: 'jazzcash',
        transactionRef: 'TID-PKR-9001',
        senderName: 'Sara Khan',
      }),
    });
    assert.equal(resubRes.status, 201);

    // 8. AI Mark Sheet endpoint blocks with 402 when institute has 0 scan credits
    const scanRes = await fetch(`${base}/api/marks/detect-sheet`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${regData.token}`,
      },
      body: JSON.stringify({
        imageBase64: 'dGVzdA==',
        mimeType: 'image/png',
        classLabel: 'Grade 1',
        students: [{ id: 's1', rollNo: '1', fullName: 'Ali' }],
        subjects: [{ name: 'Math', maxScore: 100 }],
      }),
    });
    assert.equal(scanRes.status, 402);
    const scanData = (await scanRes.json()) as { code?: string };
    assert.equal(scanData.code, 'NO_AI_SCAN_CREDITS');

    // 9. Owner approval persists subscription & credits into institute snapshot
    const pendingReq = (await resubRes.json()) as { request: { id: string } };
    const approveRes = await fetch(
      `${base}/api/super-admin/billing/requests/${pendingReq.request.id}/approve`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` },
      },
    );
    assert.equal(approveRes.status, 200);

    const billingMeRes = await fetch(`${base}/api/billing/me`, {
      headers: { Authorization: `Bearer ${regData.token}` },
    });
    assert.equal(billingMeRes.status, 200);
    const billingMe = (await billingMeRes.json()) as {
      subscription: { planId: string; studentLimit: number | null; expiresAt: string | null };
      isSuperAdmin: boolean;
    };
    assert.equal(billingMe.subscription.planId, 'tier_350');
    assert.equal(billingMe.subscription.studentLimit, 350);
    assert.ok(billingMe.subscription.expiresAt);
    assert.equal(billingMe.isSuperAdmin, false);

    // 10. Authenticated admin session with owner email WITHOUT googleVerified is rejected (403)
    const nonGoogleOwnerToken = signTestToken({
      uid: regData.user.id,
      instituteId: regData.user.instituteId,
      role: 'admin',
      tv: 0,
      email: 'asmatullah9327@gmail.com',
      exp: Date.now() + 60_000,
    });
    const fakeOwnerRes = await fetch(`${base}/api/super-admin/billing/overview`, {
      headers: { Authorization: `Bearer ${nonGoogleOwnerToken}` },
    });
    assert.equal(fakeOwnerRes.status, 403);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevStoreDir !== undefined) process.env.STORE_DIR = prevStoreDir;
    else delete process.env.STORE_DIR;
    if (prevDisableFs !== undefined) process.env.DISABLE_FIRESTORE = prevDisableFs;
    else delete process.env.DISABLE_FIRESTORE;
    if (prevDisableR2 !== undefined) process.env.DISABLE_R2 = prevDisableR2;
    else delete process.env.DISABLE_R2;
    if (prevListen !== undefined) process.env.DISABLE_SERVER_LISTEN = prevListen;
    else delete process.env.DISABLE_SERVER_LISTEN;
    if (prevSessionSecret !== undefined) process.env.SESSION_SECRET = prevSessionSecret;
    else delete process.env.SESSION_SECRET;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('billing short-key codec round-trips cleanly and shrinks payload size significantly', async () => {
  const {
    packBillingConfig,
    packBillingRequestsTable,
    packSubscription,
    unpackBillingConfig,
    unpackBillingRequestsTable,
    unpackSubscription,
  } = await import('../src/utils/billingCompact.ts');

  const sampleSub = normalizeSubscription({
    planId: 'tier_1000',
    studentLimit: 1000,
    expiresAt: '2027-01-15T00:00:00.000Z',
    proDesignExpiresAt: '2026-12-01T00:00:00.000Z',
    smsCredits: 1200,
    aiScanCredits: 250,
    totalSmsCreditsIssued: 1500,
    totalAiScanCreditsIssued: 300,
    lastBillingCycle: '6m',
    updatedAt: '2026-06-01T00:00:00.000Z',
    updatedBy: 'asmatullah9327@gmail.com',
  });
  const packedSub = packSubscription(sampleSub);
  assert.ok(Array.isArray(packedSub));
  assert.ok(JSON.stringify(packedSub).length < JSON.stringify(sampleSub).length);
  assert.deepEqual(unpackSubscription(packedSub), sampleSub);

  const packedCfg = packBillingConfig(DEFAULT_PLATFORM_BILLING_CONFIG);
  assert.ok(JSON.stringify(packedCfg).length < JSON.stringify(DEFAULT_PLATFORM_BILLING_CONFIG).length);
  const unpackedCfg = unpackBillingConfig(packedCfg);
  assert.equal(unpackedCfg.freeStudentLimit, 10);
  assert.equal(unpackedCfg.trialDays, 7);
  assert.equal(unpackedCfg.plans.length, 6);
  assert.equal(unpackedCfg.smsPacks.length, 3);
  assert.equal(unpackedCfg.aiScanPacks.length, 3);
  assert.equal(unpackedCfg.paymentAccounts.length, 3);

  const sampleReq = {
    id: 'pay_test_rej_1',
    instituteId: 'inst_1',
    instituteName: 'Crescent Model School',
    instituteCode: 'CMS-101',
    submittedByUserId: 'usr_1',
    submittedByName: 'Ali Principal',
    submittedByEmail: 'ali@crescent.edu.pk',
    quote: computeBillingQuote(DEFAULT_PLATFORM_BILLING_CONFIG, {
      planId: 'tier_350',
      billingCycle: '3m',
      smsPackId: 'sms_500',
      includeProDesign: true,
      aiScanPackId: 'ai_100',
    }),
    paymentMethod: 'jazzcash' as const,
    transactionRef: 'TID-REJ-1001',
    senderName: 'Ali Raza',
    senderPhone: '03001234567',
    note: 'First transfer',
    proofKey: 'inst_1/receipts/proof.png',
    proofMimeType: 'image/png',
    proofFileName: 'proof.png',
    status: 'rejected' as const,
    createdAt: '2026-06-01T10:00:00.000Z',
    reviewedAt: '2026-06-01T11:00:00.000Z',
    reviewedByEmail: 'asmatullah9327@gmail.com',
    rejectionReason: 'Screenshot blurry, TID unclear',
  };

  const table = packBillingRequestsTable([sampleReq]);
  assert.ok(JSON.stringify(table).length < JSON.stringify([sampleReq]).length);
  const unpacked = unpackBillingRequestsTable(table, unpackedCfg);
  assert.equal(unpacked.length, 1);
  assert.equal(unpacked[0].status, 'rejected');
  assert.equal(unpacked[0].rejectionReason, 'Screenshot blurry, TID unclear');
  assert.equal(unpacked[0].reviewedByEmail, 'asmatullah9327@gmail.com');
  assert.equal(unpacked[0].reviewedAt, '2026-06-01T11:00:00.000Z');
  assert.equal(unpacked[0].quote.totalAmountPkr, sampleReq.quote.totalAmountPkr);
  assert.equal(unpacked[0].quote.planName, '350 Students');
});

test('rejected payment requests persist in compact R2 shard and stay visible to both admin and owner with cache reuse', async () => {
  const http = await import('node:http');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const crypto = await import('node:crypto');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edunex-billing-r2-'));
  const r2Objects = new Map<string, string>();
  let r2GetCount = 0;
  let r2PutCount = 0;

  const r2Server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (req.headers['x-r2-sync-token'] !== 'test-r2-token') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }
    const inst = String(req.headers['x-institute-id'] || '');
    const name = url.searchParams.get('name') || '';
    const key = `${inst}/${name}`;
    if (url.pathname === '/shard' && req.method === 'GET') {
      r2GetCount += 1;
      const val = r2Objects.get(key);
      if (!val) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not found' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(val);
      return;
    }
    if (url.pathname === '/shard' && req.method === 'PUT') {
      r2PutCount += 1;
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        r2Objects.set(key, body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ key }));
      });
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
  });

  await new Promise<void>((resolve) => r2Server.listen(0, '127.0.0.1', () => resolve()));
  const r2Addr = r2Server.address() as import('node:net').AddressInfo;

  const prev = {
    STORE_DIR: process.env.STORE_DIR,
    DISABLE_FIRESTORE: process.env.DISABLE_FIRESTORE,
    DISABLE_R2: process.env.DISABLE_R2,
    R2_URL: process.env.R2_URL,
    R2_SYNC_TOKEN: process.env.R2_SYNC_TOKEN,
    DISABLE_SERVER_LISTEN: process.env.DISABLE_SERVER_LISTEN,
    SESSION_SECRET: process.env.SESSION_SECRET,
  };

  const testSecret = 'billing-unit-test-secret-32-chars-ok';
  process.env.STORE_DIR = tmpDir;
  process.env.DISABLE_FIRESTORE = 'true';
  process.env.DISABLE_R2 = 'false';
  process.env.R2_URL = `http://127.0.0.1:${r2Addr.port}`;
  process.env.R2_SYNC_TOKEN = 'test-r2-token';
  process.env.DISABLE_SERVER_LISTEN = 'true';
  process.env.SESSION_SECRET = testSecret;

  const { createApiApp } = await import('../server.ts');
  const { invalidateBillingCache } = await import('../server/billingStore.ts');
  const { unpackBillingRequestsTable, unpackBillingConfig, unpackOverviewStats } = await import(
    '../src/utils/billingCompact.ts'
  );
  invalidateBillingCache();

  const app = createApiApp();
  const apiServer = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const signTestToken = (payload: Record<string, unknown>) => {
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', testSecret).update(encoded).digest('base64url');
    return `${encoded}.${sig}`;
  };

  try {
    const addr = apiServer.address() as import('node:net').AddressInfo;
    const base = `http://127.0.0.1:${addr.port}`;

    // Register school
    const regRes = await fetch(`${base}/api/auth/register-institute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instituteName: 'Quetta Scholars Academy',
        adminName: 'Imran Admin',
        email: 'imran@quettascholars.edu.pk',
        emailVerificationToken: signEmailVerificationToken({
          email: 'imran@quettascholars.edu.pk',
          secret: testSecret,
        }),
        phone: '+923011234567',
        password: 'StrongPassword123',
      }),
    });
    assert.equal(regRes.status, 200);
    const regData = (await regRes.json()) as {
      token: string;
      user: { id: string; instituteId: string };
    };

    const ownerToken = signTestToken({
      uid: 'owner_r2_uid',
      instituteId: '__platform_owner__',
      role: 'admin',
      tv: 0,
      ownerScope: true,
      googleVerified: true,
      email: 'asmatullah9327@gmail.com',
      displayName: 'Owner',
      exp: Date.now() + 60_000,
    });

    // Submit payment request using SHORT KEYS (?compact=1)
    const submitRes = await fetch(`${base}/api/billing/requests?compact=1`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${regData.token}`,
      },
      body: JSON.stringify({
        p: 'S',
        cy: '6',
        sm: 'sms_500',
        pd: 1,
        m: 'E',
        t: 'EP-TID-778899',
        rn: 'Imran Khan',
      }),
    });
    assert.equal(submitRes.status, 201);
    const created = (await submitRes.json()) as { r: { i: string; st: string; t: string } };
    assert.equal(created.r.st, 'p');
    assert.equal(created.r.t, 'EP-TID-778899');

    // Verify compact v2 doc stored in R2 under __edunex_registry__/finance
    const rawR2Finance = r2Objects.get('__edunex_registry__/finance');
    assert.ok(rawR2Finance, 'Expected billing state to be saved to R2 finance shard');
    const parsedR2 = JSON.parse(rawR2Finance!) as { v: number; c: { fl: number }; r: { c: string[]; r: unknown[][] } };
    assert.equal(parsedR2.v, 2);
    assert.equal(parsedR2.c.fl, 10);
    assert.equal(parsedR2.r.r.length, 1);

    // Owner rejects using SHORT KEYS (?compact=1)
    const rejRes = await fetch(
      `${base}/api/super-admin/billing/requests/${created.r.i}/reject?compact=1`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ rr: 'TID mismatch in EasyPaisa statement' }),
      },
    );
    assert.equal(rejRes.status, 200);
    const rejData = (await rejRes.json()) as { r: { i: string; st: string; rr: string } };
    assert.equal(rejData.r.st, 'r');
    assert.equal(rejData.r.rr, 'TID mismatch in EasyPaisa statement');

    // Simulate cold restart / serverless instance swap by clearing in-memory cache!
    invalidateBillingCache();
    const getsBeforeColdRead = r2GetCount;

    // Admin fetches /api/billing/me?compact=1 -> MUST still see the rejected request!
    const meRes = await fetch(`${base}/api/billing/me?compact=1`, {
      headers: { Authorization: `Bearer ${regData.token}` },
    });
    assert.equal(meRes.status, 200);
    const meData = (await meRes.json()) as {
      c: import('../src/utils/billingCompact.ts').CompactBillingConfig;
      rq: import('../src/utils/billingCompact.ts').CompactTable;
    };
    const adminReqs = unpackBillingRequestsTable(meData.rq, unpackBillingConfig(meData.c));
    assert.equal(adminReqs.length, 1);
    assert.equal(adminReqs[0].status, 'rejected');
    assert.equal(adminReqs[0].rejectionReason, 'TID mismatch in EasyPaisa statement');

    // Second warm read MUST hit TTL cache (0 extra R2 GETs for billing shard)
    const getsAfterColdRead = r2GetCount;
    const ownerRes = await fetch(`${base}/api/super-admin/billing/overview?compact=1`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(ownerRes.status, 200);
    const ovData = (await ownerRes.json()) as {
      st: import('../src/utils/billingCompact.ts').CompactOverviewStats;
      c: import('../src/utils/billingCompact.ts').CompactBillingConfig;
      rq: import('../src/utils/billingCompact.ts').CompactTable;
    };
    const stats = unpackOverviewStats(ovData.st);
    const ownerReqs = unpackBillingRequestsTable(ovData.rq, unpackBillingConfig(ovData.c));
    assert.equal(stats.rejectedRequests, 1);
    assert.equal(stats.pendingRequests, 0);
    assert.equal(ownerReqs.length, 1);
    assert.equal(ownerReqs[0].status, 'rejected');
    assert.equal(ownerReqs[0].rejectionReason, 'TID mismatch in EasyPaisa statement');

    // Verify we actually hit R2 on cold read and saved compactly with minimal writes
    assert.ok(getsAfterColdRead > getsBeforeColdRead);
    assert.ok(r2PutCount >= 2);
  } finally {
    invalidateBillingCache();
    await new Promise<void>((resolve) => apiServer.close(() => resolve()));
    await new Promise<void>((resolve) => r2Server.close(() => resolve()));
    for (const [k, v] of Object.entries(prev)) {
      if (v !== undefined) process.env[k] = v;
      else delete process.env[k];
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('owner can edit trial days, trial student limit, and tier prices; expired trial blocks /api/institute/sync with 402', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const crypto = await import('node:crypto');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edunex-billing-trial-'));
  const prev = {
    STORE_DIR: process.env.STORE_DIR,
    DISABLE_FIRESTORE: process.env.DISABLE_FIRESTORE,
    DISABLE_R2: process.env.DISABLE_R2,
    DISABLE_SERVER_LISTEN: process.env.DISABLE_SERVER_LISTEN,
    SESSION_SECRET: process.env.SESSION_SECRET,
  };
  const testSecret = 'billing-unit-test-secret-32-chars-ok';
  process.env.STORE_DIR = tmpDir;
  process.env.DISABLE_FIRESTORE = 'true';
  process.env.DISABLE_R2 = 'true';
  process.env.DISABLE_SERVER_LISTEN = 'true';
  process.env.SESSION_SECRET = testSecret;

  const { createApiApp } = await import('../server.ts');
  const { invalidateBillingCache, overrideInstituteSubscription } = await import(
    '../server/billingStore.ts'
  );
  invalidateBillingCache();

  const app = createApiApp();
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const signTestToken = (payload: Record<string, unknown>) => {
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', testSecret).update(encoded).digest('base64url');
    return `${encoded}.${sig}`;
  };

  try {
    const addr = server.address() as import('node:net').AddressInfo;
    const base = `http://127.0.0.1:${addr.port}`;
    const ownerToken = signTestToken({
      uid: 'owner_trial_uid',
      instituteId: '__platform_owner__',
      role: 'admin',
      tv: 0,
      ownerScope: true,
      googleVerified: true,
      email: 'asmatullah9327@gmail.com',
      displayName: 'Owner',
      exp: Date.now() + 60_000,
    });

    // 1. Owner updates trialDays & tier_100 price
    const cfgRes = await fetch(`${base}/api/super-admin/billing/config`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        trialDays: 14,
        freeStudentLimit: 12,
        plans: [
          {
            id: 'tier_100',
            name: '100 Students',
            studentLimit: 100,
            pricing: { '3m': 1999, '6m': 3500, '12m': 6000 },
          },
        ],
      }),
    });
    assert.equal(cfgRes.status, 200);
    const updatedCfg = (await cfgRes.json()) as {
      config: { trialDays: number; freeStudentLimit: number; plans: Array<{ id: string; pricing: Record<string, number> }> };
    };
    assert.equal(updatedCfg.config.trialDays, 14);
    assert.equal(updatedCfg.config.freeStudentLimit, 12);
    assert.equal(
      updatedCfg.config.plans.find((p) => p.id === 'tier_100')?.pricing['3m'],
      1999,
    );

    // 2. Register new school -> receives owner-configured 12-student / 14-day trial
    const regRes = await fetch(`${base}/api/auth/register-institute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instituteName: 'Trial Lock School',
        adminName: 'Amina Admin',
        email: 'amina@triallock.edu.pk',
        emailVerificationToken: signEmailVerificationToken({
          email: 'amina@triallock.edu.pk',
          secret: testSecret,
        }),
        phone: '+923021234567',
        password: 'StrongPassword123',
      }),
    });
    assert.equal(regRes.status, 200);
    const regData = (await regRes.json()) as {
      token: string;
      user: { id: string; instituteId: string };
    };

    const meBefore = (await (
      await fetch(`${base}/api/billing/me`, {
        headers: { Authorization: `Bearer ${regData.token}` },
      })
    ).json()) as {
      subscription: { planId: string; studentLimit: number; expiresAt: string };
      isTrialExpired: boolean;
    };
    assert.equal(meBefore.subscription.planId, 'free');
    assert.equal(meBefore.subscription.studentLimit, 12);
    assert.equal(meBefore.isTrialExpired, false);

    // 3. Expire trial -> /api/institute/sync returns 402 while /api/billing/me remains 200
    await overrideInstituteSubscription({
      instituteId: regData.user.instituteId,
      reviewedByEmail: 'asmatullah9327@gmail.com',
      reviewedByUserId: 'owner_trial_uid',
      planId: 'free',
      expiresAt: '2026-01-01T00:00:00.000Z',
    });

    const syncRes = await fetch(`${base}/api/institute/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${regData.token}`,
      },
      body: JSON.stringify({
        mutations: [
          {
            mutationId: 'mut-expired-1',
            type: 'UPDATE_INSTITUTE',
            payload: { tagline: 'Should be blocked' },
            queuedAt: new Date().toISOString(),
          },
        ],
      }),
    });
    assert.equal(syncRes.status, 402);

    const meAfter = (await (
      await fetch(`${base}/api/billing/me`, {
        headers: { Authorization: `Bearer ${regData.token}` },
      })
    ).json()) as { isTrialExpired: boolean };
    assert.equal(meAfter.isTrialExpired, true);

    // 4. Compact super-admin overview preserves isTrialExpired flag
    const compactOverviewRes = await fetch(
      `${base}/api/super-admin/billing/overview?compact=1`,
      { headers: { Authorization: `Bearer ${ownerToken}` } },
    );
    assert.equal(compactOverviewRes.status, 200);
    const compactOverview = (await compactOverviewRes.json()) as {
      c: Parameters<typeof unpackBillingConfig>[0];
      ins: Parameters<typeof unpackInstituteSummaryTable>[0];
    };
    const unpackedInsts = unpackInstituteSummaryTable(
      compactOverview.ins,
      unpackBillingConfig(compactOverview.c),
    );
    const expiredEntry = unpackedInsts.find(
      (i) => i.instituteId === regData.user.instituteId,
    );
    assert.ok(expiredEntry, 'Expected Trial Lock School in compact overview');
    assert.equal(expiredEntry.isTrialExpired, true);
  } finally {
    invalidateBillingCache();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const [k, v] of Object.entries(prev)) {
      if (v !== undefined) process.env[k] = v;
      else delete process.env[k];
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('legacy 4-plan configs with 50-student limit migrate to 10-student / 7-day trial and expired legacy trials block UPSERT_STUDENT', async () => {
  // 1. Legacy compact 4-plan payload with freeStudentLimit: 50 and trialDays: 30
  const unpackedCompact = unpackBillingConfig({
    fl: 50,
    td: 30,
    p: [
      ['F', 'Free', 'Old free tier', 50, [0, 0, 0], []],
      ['3', 'Standard', 'Old standard', 350, [3000, 5400, 9600], []],
    ],
    sm: [],
    ai: [],
    pd: ['Pro Design', '', [1500, 2700, 4800], []],
    pa: [],
    u: '2026-01-01T00:00:00.000Z',
  });
  assert.equal(unpackedCompact.freeStudentLimit, 10);
  assert.equal(unpackedCompact.trialDays, 7);
  assert.equal(unpackedCompact.plans.find((p) => p.id === 'free')?.studentLimit, 10);

  // 2. Compact payload with outdated freeStudentLimit: 50 and trialDays: 30 clamps to canonical 10/7
  const unpackedClamped = unpackBillingConfig({
    fl: 50,
    td: 30,
    p: [['F', 'Free', '', 50, [0, 0, 0], []]],
    sm: [],
    ai: [],
    pd: ['Pro Design', '', [1500, 2700, 4800], []],
    pa: [],
    u: '2026-01-01T00:00:00.000Z',
  });
  assert.equal(unpackedClamped.freeStudentLimit, 10);
  assert.equal(unpackedClamped.trialDays, 7);

  // 3. Mutation layer blocks creating student #2 on a legacy free institute (>7 days old) without explicit expiresAt
  const { applyInstituteMutation } = await import('../server/mutations.ts');
  const instituteId = 'inst-legacy-trial-expired';
  const adminUser = {
    id: 'usr-legacy-admin',
    instituteId,
    displayName: 'Principal',
    email: 'principal@legacytrial.edu',
    phone: '+923001112233',
    passwordHash: 'hash',
    role: 'admin' as const,
    linkedStudentIds: [],
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  const bucket = {
    institute: {
      id: instituteId,
      name: 'Legacy Trial School',
      code: 'LT-100',
      tagline: 'Test',
      address: 'Main Rd',
      phone: '+923001112233',
      email: 'principal@legacytrial.edu',
      academicYear: '2026-2027',
      logoUrl: '',
      createdAt: '2026-01-01T00:00:00.000Z', // Well past 7-day trial
      subscription: normalizeSubscription({
        planId: 'free',
        studentLimit: 10,
        expiresAt: null,
      }),
    },
    classes: [
      {
        id: 'cls-1',
        instituteId,
        name: 'Grade 1',
        gradeLevel: '1',
        section: 'A',
        classTeacherId: '',
        room: '101',
        subjects: [],
        capacity: 100,
        academicYear: '2026-2027',
      },
    ],
    teachers: [],
    students: [],
    attendance: [],
    grades: [],
    homework: [],
    announcements: [],
    fees: [],
    payroll: [],
    teacherAttendance: [],
    processedMutationIds: [],
    calendarEvents: [],
    timetable: [],
    leaveRequests: [],
    subjects: [],
    classTests: [],
  };

  assert.throws(
    () =>
      applyInstituteMutation(bucket, adminUser, {
        mutationId: 'm-legacy-expired-1',
        type: 'UPSERT_STUDENT',
        payload: {
          id: 'stu-1',
          fullName: 'First Student',
          classId: 'cls-1',
          rollNo: '1',
          guardianName: 'Guardian',
          guardianPhone: '+923009999999',
        },
        queuedAt: '2026-06-01T00:00:00.000Z',
      }),
    /trial|expired|plan/i,
  );
  assert.equal(bucket.students.length, 0);
});

test('payment logo sanitization allows safe raster/https URLs and blocks dangerous schemes', async () => {
  const { sanitizePaymentLogoUrl } = await import('../src/utils/billing.ts');

  assert.equal(
    sanitizePaymentLogoUrl('https://cdn.example.com/logos/meezan.png'),
    'https://cdn.example.com/logos/meezan.png',
  );
  assert.equal(
    sanitizePaymentLogoUrl('data:image/png;base64,iVBORw0KGgo='),
    'data:image/png;base64,iVBORw0KGgo=',
  );
  assert.equal(
    sanitizePaymentLogoUrl('data:image/webp;base64,UklGRh4AAABXRUJQ'),
    'data:image/webp;base64,UklGRh4AAABXRUJQ',
  );

  // Reject SVG data URLs, javascript:, protocol-relative, embedded credentials
  assert.equal(sanitizePaymentLogoUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), undefined);
  assert.equal(sanitizePaymentLogoUrl('javascript:alert(1)'), undefined);
  assert.equal(sanitizePaymentLogoUrl('//evil.example/logo.png'), undefined);
  assert.equal(sanitizePaymentLogoUrl('https://user:pass@example.com/logo.png'), undefined);
  assert.equal(sanitizePaymentLogoUrl(''), undefined);
});

test('compact billing config and requests roundtrip multiple banks, disabled wallets, and logos', async () => {
  const { getEnabledPaymentAccounts, getPaymentAccountDisplayLabel } = await import(
    '../src/utils/billing.ts'
  );
  const { packBillingConfig, packBillingRequestsTable, unpackBillingRequestsTable } = await import(
    '../src/utils/billingCompact.ts'
  );

  const logoPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const cfg = {
    ...DEFAULT_PLATFORM_BILLING_CONFIG,
    paymentAccounts: [
      {
        id: 'jazzcash',
        method: 'jazzcash' as const,
        label: 'JazzCash',
        accountTitle: 'EduNex Tech',
        accountNumber: '0300-1111111',
        enabled: false,
        logoUrl: logoPng,
      },
      {
        id: 'easypaisa',
        method: 'easypaisa' as const,
        label: 'EasyPaisa',
        accountTitle: 'EduNex Tech',
        accountNumber: '0345-2222222',
        enabled: true,
        logoUrl: 'https://cdn.example.com/easypaisa.png',
      },
      {
        id: 'bank_meezan',
        method: 'bank' as const,
        label: 'Meezan Bank',
        bankName: 'Meezan Bank Limited',
        accountTitle: 'EduNex Pvt Ltd',
        accountNumber: '010203040506',
        iban: 'PK00MEZN00010203040506',
        enabled: true,
        logoUrl: logoPng,
      },
      {
        id: 'bank_hbl',
        method: 'bank' as const,
        label: 'HBL',
        bankName: 'Habib Bank Limited',
        accountTitle: 'EduNex Pvt Ltd',
        accountNumber: '998877665544',
        iban: 'PK00HABB00998877665544',
        enabled: true,
      },
    ],
  };

  const packed = packBillingConfig(cfg);
  const unpacked = unpackBillingConfig(packed);
  assert.equal(unpacked.paymentAccounts.length, 4);
  assert.equal(unpacked.paymentAccounts[0].enabled, false);
  assert.equal(unpacked.paymentAccounts[0].logoUrl, logoPng);
  assert.equal(unpacked.paymentAccounts[1].logoUrl, 'https://cdn.example.com/easypaisa.png');
  assert.equal(unpacked.paymentAccounts[2].id, 'bank_meezan');
  assert.equal(unpacked.paymentAccounts[3].id, 'bank_hbl');
  assert.equal(getEnabledPaymentAccounts(unpacked).length, 3);
  assert.equal(getPaymentAccountDisplayLabel(unpacked.paymentAccounts[2]), 'Meezan Bank');

  // Legacy 4-slot compact row unpacks enabled=true with normalized id
  const legacyPacked = {
    ...packed,
    pa: [
      ['J', 'JazzCash', 'Title A', '0300-1'] as [
        'J',
        string,
        string,
        string,
      ],
      ['E', 'EasyPaisa', 'Title B', '0345-2'] as [
        'E',
        string,
        string,
        string,
      ],
      ['B', 'Bank Transfer', 'Title C', '123456'] as [
        'B',
        string,
        string,
        string,
      ],
    ],
  };
  const legacyUnpacked = unpackBillingConfig(legacyPacked);
  assert.equal(legacyUnpacked.paymentAccounts.every((a) => a.enabled === true), true);
  assert.equal(legacyUnpacked.paymentAccounts[0].id, 'jazzcash');
  assert.equal(legacyUnpacked.paymentAccounts[2].id, 'bank');

  // Request table roundtrips paymentAccountId and paymentAccountLabel
  const reqTable = packBillingRequestsTable([
    {
      id: 'pay_bank_1',
      instituteId: 'inst_1',
      instituteName: 'Alpha School',
      instituteCode: 'ALP-1',
      submittedByUserId: 'u1',
      submittedByName: 'Admin',
      quote: computeBillingQuote(cfg, {
        planId: 'tier_100',
        billingCycle: '3m',
        smsPackId: null,
        includeProDesign: false,
        aiScanPackId: null,
      }),
      paymentMethod: 'bank',
      paymentAccountId: 'bank_meezan',
      paymentAccountLabel: 'Meezan Bank',
      transactionRef: 'FT12345678',
      senderName: 'Alpha Admin',
      status: 'pending',
      createdAt: '2026-06-01T10:00:00.000Z',
    },
  ]);
  const unpackedReqs = unpackBillingRequestsTable(reqTable, unpacked);
  assert.equal(unpackedReqs[0].paymentAccountId, 'bank_meezan');
  assert.equal(unpackedReqs[0].paymentAccountLabel, 'Meezan Bank');
});

test('billingStore enforces multi-bank config, logos, at-least-one-enabled, and rejects disabled accounts', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edunex-billing-multi-'));
  const prevStoreDir = process.env.STORE_DIR;
  const prevR2Url = process.env.R2_URL;
  const prevR2Token = process.env.R2_SYNC_TOKEN;
  process.env.STORE_DIR = tmpDir;
  delete process.env.R2_URL;
  delete process.env.R2_SYNC_TOKEN;

  try {
    const billingStore = await import('../server/billingStore.ts');
    billingStore.invalidateBillingCache();
    const logoUrl = 'https://cdn.example.com/bank-logo.png';

    // Reject disabling every payment account
    await assert.rejects(
      () =>
        billingStore.updatePlatformBillingConfig(
          {
            paymentAccounts: [
              { id: 'jazzcash', method: 'jazzcash', label: 'JazzCash', accountTitle: 'T', accountNumber: '1', enabled: false },
              { id: 'easypaisa', method: 'easypaisa', label: 'EasyPaisa', accountTitle: 'T', accountNumber: '2', enabled: false },
            ],
          },
          'owner@example.com',
        ),
      /at least one/i,
    );

    // Save disabled wallet + 2 banks with logo (and strip malicious SVG logo)
    const saved = await billingStore.updatePlatformBillingConfig(
      {
        paymentAccounts: [
          {
            id: 'jazzcash',
            method: 'jazzcash',
            label: 'JazzCash',
            accountTitle: 'EduNex',
            accountNumber: '0300-0001',
            enabled: false,
            logoUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
          },
          {
            id: 'easypaisa',
            method: 'easypaisa',
            label: 'EasyPaisa',
            accountTitle: 'EduNex',
            accountNumber: '0345-0002',
            enabled: true,
          },
          {
            id: 'bank_meezan',
            method: 'bank',
            label: 'Meezan Bank',
            bankName: 'Meezan Bank Limited',
            accountTitle: 'EduNex Pvt',
            accountNumber: '010101',
            iban: 'PK00MEZN010101',
            enabled: true,
            logoUrl,
          },
          {
            id: 'bank_hbl',
            method: 'bank',
            label: 'HBL',
            bankName: 'Habib Bank Limited',
            accountTitle: 'EduNex Pvt',
            accountNumber: '020202',
            iban: 'PK00HABB020202',
            enabled: false,
          },
        ],
      },
      'owner@example.com',
    );
    assert.equal(saved.paymentAccounts.length, 4);
    assert.equal(saved.paymentAccounts[0].enabled, false);
    assert.equal(saved.paymentAccounts[0].logoUrl, undefined);
    assert.equal(saved.paymentAccounts[2].logoUrl, logoUrl);

    // Reject payment request targeting disabled wallet or disabled bank
    await assert.rejects(
      () =>
        billingStore.createBillingRequest({
          instituteId: 'inst_multi',
          instituteName: 'Test School',
          instituteCode: 'TST-1',
          submittedByUserId: 'usr_1',
          submittedByName: 'Admin',
          quoteInput: {
            planId: 'tier_100',
            billingCycle: '3m',
            smsPackId: null,
            includeProDesign: false,
            aiScanPackId: null,
          },
          paymentMethod: 'jazzcash',
          paymentAccountId: 'jazzcash',
          transactionRef: 'TID-DIS-100',
          senderName: 'Test Sender',
        }),
      /disabled/i,
    );

    await assert.rejects(
      () =>
        billingStore.createBillingRequest({
          instituteId: 'inst_multi',
          instituteName: 'Test School',
          instituteCode: 'TST-1',
          submittedByUserId: 'usr_1',
          submittedByName: 'Admin',
          quoteInput: {
            planId: 'tier_100',
            billingCycle: '3m',
            smsPackId: null,
            includeProDesign: false,
            aiScanPackId: null,
          },
          paymentMethod: 'bank',
          paymentAccountId: 'bank_hbl',
          transactionRef: 'TID-DIS-200',
          senderName: 'Test Sender',
        }),
      /disabled/i,
    );

    // Accept payment request targeting enabled bank and record account id/label
    const created = await billingStore.createBillingRequest({
      instituteId: 'inst_multi',
      instituteName: 'Test School',
      instituteCode: 'TST-1',
      submittedByUserId: 'usr_1',
      submittedByName: 'Admin',
      quoteInput: {
        planId: 'tier_100',
        billingCycle: '3m',
        smsPackId: null,
        includeProDesign: false,
        aiScanPackId: null,
      },
      paymentMethod: 'bank',
      paymentAccountId: 'bank_meezan',
      transactionRef: 'TID-OK-300',
      senderName: 'Test Sender',
    });
    assert.equal(created.paymentAccountId, 'bank_meezan');
    assert.equal(created.paymentAccountLabel, 'Meezan Bank');

    // Clearing a logo persists cleanly
    const cleared = await billingStore.updatePlatformBillingConfig(
      {
        paymentAccounts: saved.paymentAccounts.map((a) =>
          a.id === 'bank_meezan' ? { ...a, logoUrl: undefined } : a,
        ),
      },
      'owner@example.com',
    );
    assert.equal(
      cleared.paymentAccounts.find((a) => a.id === 'bank_meezan')?.logoUrl,
      undefined,
    );
  } finally {
    const billingStore = await import('../server/billingStore.ts');
    billingStore.invalidateBillingCache();
    if (prevStoreDir === undefined) delete process.env.STORE_DIR;
    else process.env.STORE_DIR = prevStoreDir;
    if (prevR2Url === undefined) delete process.env.R2_URL;
    else process.env.R2_URL = prevR2Url;
    if (prevR2Token === undefined) delete process.env.R2_SYNC_TOKEN;
    else process.env.R2_SYNC_TOKEN = prevR2Token;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});


