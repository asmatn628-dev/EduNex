import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import {
  fetchInstituteObject,
  isValidCategory,
  uploadInstituteObject,
} from './R2/r2Client.ts';
import { getR2Config } from './R2/r2Config.ts';
import {
  resetAccountToTempPassword,
  syncInstituteAccounts,
} from './server/accountSync.ts';
import {
  applyInstituteMutation,
  buildRoleScopedBundle,
  toSessionUser,
} from './server/mutations.ts';
import {
  hashPassword,
  loadStore,
  saveStore,
  verifyPassword,
  type StoredUser,
} from './server/store.ts';
import type {
  Institute,
  PendingSyncMutation,
  UserRole,
} from './src/types/school.ts';
import { phonesMatch } from './src/utils/credentials.ts';

dotenv.config();

const PORT = 3000;
const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

interface TokenPayload {
  uid: string;
  instituteId: string;
  role: UserRole;
  exp: number;
  isFirebaseBridge?: boolean;
  email?: string;
  displayName?: string;
}

interface AuthedRequest extends Request {
  authUser?: StoredUser;
}

function signToken(payload: TokenPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (!decoded || typeof decoded.uid !== 'string' || typeof decoded.exp !== 'number') return null;
    if (Date.now() > decoded.exp) return null;
    return decoded;
  } catch {
    return null;
  }
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or expired session token' });
    return;
  }
  const store = loadStore();
  const user = store.users.find((u) => u.id === payload.uid && u.instituteId === payload.instituteId);
  if (user) {
    req.authUser = user;
    next();
    return;
  }
  if (payload.isFirebaseBridge) {
    req.authUser = {
      id: payload.uid,
      instituteId: payload.instituteId,
      displayName: payload.displayName || 'Firebase User',
      email: payload.email || '',
      passwordHash: '',
      role: payload.role,
      linkedStudentIds: [],
    };
    next();
    return;
  }
  res.status(401).json({ error: 'User session no longer valid' });
}

export function createApiApp() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: getR2Config().maxFileSizeBytes },
  });

  app.get('/api/health', (_req, res) => {
    const cfg = getR2Config();
    res.json({
      ok: true,
      r2Configured: cfg.isConfigured,
      r2Mode: cfg.isConfigured ? 'r2-worker' : 'local-fallback',
    });
  });

  // Public institute directory (names & join codes only, zero PII)
  app.get('/api/auth/institutes', (_req, res) => {
    const store = loadStore();
    const list = Object.values(store.institutes).map((b) => ({
      id: b.institute.id,
      name: b.institute.name,
      instituteType: b.institute.instituteType || 'School',
      code: b.institute.code,
      tagline: b.institute.tagline,
      academicYear: b.institute.academicYear,
      logoUrl: b.institute.logoUrl,
      studentCount: b.students.length,
    }));
    res.json({ institutes: list });
  });

  async function verifyFirebaseIdToken(idToken: string): Promise<{
    uid: string;
    email: string;
    emailVerified: boolean;
    displayName: string;
    photoUrl: string;
  } | null> {
    const apiKey = process.env.FIREBASE_WEB_API_KEY || 'AIzaSyCUPmDnwXcSDDeMcYNmOC_KdSWAmp4Mpos';
    try {
      const verifyRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        }
      );
      if (!verifyRes.ok) return null;
      const verifyData = (await verifyRes.json()) as {
        users?: Array<{
          localId?: string;
          email?: string;
          emailVerified?: boolean;
          displayName?: string;
          photoUrl?: string;
        }>;
      };
      const fbUser = verifyData.users?.[0];
      if (!fbUser?.localId || !fbUser.email) return null;
      return {
        uid: fbUser.localId,
        email: fbUser.email.trim().toLowerCase(),
        emailVerified: Boolean(fbUser.emailVerified),
        displayName: (fbUser.displayName || '').trim(),
        photoUrl: (fbUser.photoUrl || '').trim(),
      };
    } catch {
      return null;
    }
  }

  // Register a brand-new school / academy / institute + founding Principal / Admin
  app.post('/api/auth/register-institute', async (req, res) => {
    const {
      instituteName,
      instituteType,
      instituteCode,
      academicYear,
      adminName,
      adminTitle,
      email,
      phone,
      password,
      firebaseIdToken,
    } = req.body || {};

    let verifiedGoogle: Awaited<ReturnType<typeof verifyFirebaseIdToken>> = null;
    if (typeof firebaseIdToken === 'string' && firebaseIdToken.trim()) {
      verifiedGoogle = await verifyFirebaseIdToken(firebaseIdToken.trim());
      if (!verifiedGoogle) {
        res.status(401).json({ error: 'Invalid or expired Google sign-in token. Please sign in with Google again.' });
        return;
      }
    }

    const resolvedEmail = verifiedGoogle ? verifiedGoogle.email : typeof email === 'string' ? email.trim().toLowerCase() : '';
    const resolvedPhone = typeof phone === 'string' ? phone.trim().slice(0, 40) : '';

    if (
      typeof instituteName !== 'string' ||
      instituteName.trim().length < 2 ||
      typeof adminName !== 'string' ||
      adminName.trim().length < 2 ||
      !resolvedEmail.includes('@') ||
      !resolvedPhone ||
      typeof password !== 'string' ||
      password.length < 6
    ) {
      res.status(400).json({
        error: 'Provide institute name, admin name, phone number, valid email, and password (min 6 chars) for phone login.',
      });
      return;
    }

    const store = loadStore();
    const normEmail = resolvedEmail;
    const code = (typeof instituteCode === 'string' && instituteCode.trim()
      ? instituteCode.trim().toUpperCase()
      : `${instituteName.trim().slice(0, 4).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`
    ).replace(/[^A-Z0-9-]/g, '');

    if (Object.values(store.institutes).some((b) => b.institute.code === code)) {
      res.status(409).json({ error: `Institute code ${code} already exists.` });
      return;
    }

    const instituteId = `inst-${Date.now()}`;
    const newInstitute: Institute = {
      id: instituteId,
      name: instituteName.trim().slice(0, 80),
      instituteType:
        typeof instituteType === 'string' && instituteType.trim()
          ? instituteType.trim().slice(0, 40)
          : 'School',
      code,
      tagline: 'Academic Excellence & Community',
      address: 'Campus Main Building',
      phone: typeof phone === 'string' ? phone.trim().slice(0, 40) : '',
      email: normEmail,
      academicYear:
        typeof academicYear === 'string' && academicYear.trim()
          ? academicYear.trim()
          : '2026–2027',
      logoUrl: '/src/assets/images/school_crest_emblem_1797767946279.jpg',
      createdAt: new Date().toISOString(),
    };

    const userId = `usr-${Date.now()}`;
    const newUser: StoredUser = {
      id: userId,
      instituteId,
      displayName: adminName.trim().slice(0, 80),
      title:
        typeof adminTitle === 'string' && adminTitle.trim()
          ? adminTitle.trim().slice(0, 40)
          : 'Principal',
      email: normEmail,
      phone: resolvedPhone,
      passwordHash: hashPassword(password),
      role: 'admin',
      linkedStudentIds: [],
      avatarUrl: verifiedGoogle?.photoUrl || undefined,
      firebaseUid: verifiedGoogle?.uid || undefined,
      mustChangePassword: false,
      createdAt: new Date().toISOString(),
    };

    store.institutes[instituteId] = {
      institute: newInstitute,
      classes: [
        {
          id: `cls-${Date.now()}`,
          instituteId,
          name: 'Grade 10 - Section A',
          gradeLevel: 'Grade 10',
          section: 'A',
          classTeacherId: '',
          room: 'Room 101',
          subjects: ['Mathematics', 'Science', 'English', 'History'],
          academicYear: newInstitute.academicYear,
        },
      ],
      students: [],
      attendance: [],
      grades: [],
      homework: [],
      fees: [],
      teachers: [],
      payroll: [],
      teacherAttendance: [],
      calendarEvents: [],
      announcements: [
        {
          id: `ann-${Date.now()}`,
          instituteId,
          title: `Welcome to ${newInstitute.name}`,
          body: `Your ${newInstitute.instituteType || 'campus'} workspace is active. Manage classes, sections, teachers, students, and staff accounts from the Manage Campus panel.`,
          priority: 'normal',
          targetRole: 'all',
          authorName: newUser.displayName,
          createdAt: new Date().toISOString(),
        },
      ],
      processedMutationIds: [],
    };
    store.users.push(newUser);
    saveStore(store);

    const token = signToken({
      uid: newUser.id,
      instituteId: newUser.instituteId,
      role: newUser.role,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
    });
    res.json({ token, user: toSessionUser(newUser), institute: newInstitute });
  });

  // Self-registration for students, teachers, and parents is disabled
  app.post('/api/auth/register-user', (_req, res) => {
    res.status(403).json({
      error:
        'Self-registration is disabled. Students, teachers, and parents must be created by an Administrator or Principal and sign in with their phone number and temporary password.',
    });
  });

  // Phone number OR email + password login (supports role scoping & temporary password enforcement)
  app.post('/api/auth/login', (req, res) => {
    const { instituteId, identifier, email, password, role } = req.body || {};
    const rawIdentifier = String(identifier ?? email ?? '').trim();
    if (!rawIdentifier || typeof password !== 'string' || !password) {
      res.status(400).json({ error: 'Phone number (or admin email) and password are required.' });
      return;
    }

    const store = loadStore();
    const normEmail = rawIdentifier.toLowerCase();
    const scopeByInstitute =
      typeof instituteId === 'string' && instituteId.trim() && instituteId !== 'all';
    const scopeByRole =
      typeof role === 'string' && ['admin', 'teacher', 'parent', 'student'].includes(role)
        ? (role as UserRole)
        : null;

    const candidates = store.users.filter((u) => {
      if (scopeByRole && u.role !== scopeByRole) return false;
      if (scopeByInstitute && u.instituteId !== instituteId) return false;
      const emailMatches = Boolean(u.email && u.email.toLowerCase() === normEmail);
      const phoneMatches = Boolean(u.phone && phonesMatch(rawIdentifier, u.phone));
      return emailMatches || phoneMatches;
    });

    const matchedUser = candidates.find((u) => verifyPassword(password, u.passwordHash));
    if (!matchedUser) {
      res.status(401).json({
        error: scopeByRole
          ? `Invalid credentials for the ${scopeByRole} portal. Verify your phone number, password, and selected role.`
          : 'Invalid phone number/email or password. Check your temporary password format if signing in for the first time.',
      });
      return;
    }

    const bucket = store.institutes[matchedUser.instituteId];
    if (!bucket) {
      res.status(404).json({ error: 'Institute workspace not found.' });
      return;
    }

    const token = signToken({
      uid: matchedUser.id,
      instituteId: matchedUser.instituteId,
      role: matchedUser.role,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
    });
    res.json({
      token,
      user: toSessionUser(matchedUser),
      institute: bucket.institute,
    });
  });

  // Mandatory password update after temporary password login (or voluntary password change)
  app.post('/api/auth/change-password', requireAuth, (req: AuthedRequest, res) => {
    const sessionUser = req.authUser!;
    if (sessionUser.passwordHash === '') {
      res.status(400).json({ error: 'Password changes are managed by Firebase for this account.' });
      return;
    }

    const { currentPassword, newPassword } = req.body || {};
    if (typeof newPassword !== 'string' || newPassword.trim().length < 6) {
      res.status(400).json({ error: 'New password must be at least 6 characters long.' });
      return;
    }

    const trimmedNew = newPassword.trim();
    const store = loadStore();
    const user = store.users.find(
      (u) => u.id === sessionUser.id && u.instituteId === sessionUser.instituteId
    );
    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    if (!user.mustChangePassword) {
      if (typeof currentPassword !== 'string' || !verifyPassword(currentPassword, user.passwordHash)) {
        res.status(401).json({ error: 'Current password is incorrect.' });
        return;
      }
    } else if (typeof currentPassword === 'string' && currentPassword.length > 0) {
      if (!verifyPassword(currentPassword, user.passwordHash)) {
        res.status(401).json({ error: 'Temporary password does not match.' });
        return;
      }
    }

    if (verifyPassword(trimmedNew, user.passwordHash)) {
      res.status(400).json({
        error: 'Please choose a new password that is different from your temporary password.',
      });
      return;
    }

    user.passwordHash = hashPassword(trimmedNew);
    user.mustChangePassword = false;
    saveStore(store);

    res.json({ user: toSessionUser(user) });
  });

  // Firebase Google Sign-In for Principals & Administrators
  app.post('/api/auth/firebase-google', async (req, res) => {
    const { idToken, instituteId } = req.body || {};
    if (typeof idToken !== 'string' || !idToken.trim()) {
      res.status(400).json({ error: 'Firebase idToken is required.' });
      return;
    }

    const fb = await verifyFirebaseIdToken(idToken.trim());
    if (!fb) {
      res.status(401).json({ error: 'Google verification failed or expired. Please try again.' });
      return;
    }
    if (!fb.emailVerified) {
      res.status(403).json({ error: 'Your Google account email must be verified.' });
      return;
    }

    const store = loadStore();
    const scopeByInstitute =
      typeof instituteId === 'string' && instituteId.trim() && instituteId !== 'all';

    const matchedAdmin = store.users.find((u) => {
      if (u.role !== 'admin') return false;
      if (scopeByInstitute && u.instituteId !== instituteId) return false;
      return u.firebaseUid === fb.uid || (u.email && u.email.toLowerCase() === fb.email);
    });

    if (matchedAdmin) {
      let dirty = false;
      if (!matchedAdmin.firebaseUid) {
        matchedAdmin.firebaseUid = fb.uid;
        dirty = true;
      }
      if (!matchedAdmin.avatarUrl && fb.photoUrl) {
        matchedAdmin.avatarUrl = fb.photoUrl;
        dirty = true;
      }
      if (dirty) saveStore(store);

      const bucket = store.institutes[matchedAdmin.instituteId];
      if (!bucket) {
        res.status(404).json({ error: 'Institute workspace not found.' });
        return;
      }

      const token = signToken({
        uid: matchedAdmin.id,
        instituteId: matchedAdmin.instituteId,
        role: matchedAdmin.role,
        exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
      });

      res.json({
        matched: true,
        token,
        user: toSessionUser(matchedAdmin),
        institute: bucket.institute,
      });
      return;
    }

    res.json({
      matched: false,
      needsInstituteSetup: true,
      googleProfile: {
        uid: fb.uid,
        email: fb.email,
        displayName: fb.displayName || fb.email.split('@')[0],
        photoUrl: fb.photoUrl,
      },
    });
  });

  // Firebase ID token -> server storage bridge token (for R2 uploads/downloads)
  app.post('/api/auth/firebase-bridge', async (req, res) => {
    const { idToken, instituteId, role } = req.body || {};
    if (
      typeof idToken !== 'string' ||
      typeof instituteId !== 'string' ||
      !['admin', 'teacher', 'parent', 'student'].includes(role)
    ) {
      res.status(400).json({ error: 'idToken, instituteId, and valid role are required.' });
      return;
    }
    const fbUser = await verifyFirebaseIdToken(idToken);
    if (!fbUser) {
      res.status(401).json({ error: 'Invalid Firebase ID token' });
      return;
    }
    const token = signToken({
      uid: fbUser.uid,
      instituteId,
      role: role as UserRole,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
      isFirebaseBridge: true,
      email: fbUser.email || '',
      displayName: fbUser.displayName || fbUser.email || 'Campus User',
    });
    res.json({ token });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const store = loadStore();
    const bucket = store.institutes[user.instituteId];
    res.json({ user: toSessionUser(user), institute: bucket?.institute });
  });

  // Role-scoped multi-institute workspace data bundle
  app.get('/api/institute/bundle', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const store = loadStore();
    const bucket = store.institutes[user.instituteId];
    if (!bucket) {
      res.status(404).json({ error: 'Institute workspace not found' });
      return;
    }
    res.json(buildRoleScopedBundle(bucket, user, getR2Config().isConfigured, store));
  });

  // Offline-first mutation sync batch endpoint
  app.post('/api/institute/sync', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { mutations } = (req.body || {}) as { mutations?: PendingSyncMutation[] };
    if (!Array.isArray(mutations)) {
      res.status(400).json({ error: 'mutations array required' });
      return;
    }
    const store = loadStore();
    const bucket = store.institutes[user.instituteId];
    if (!bucket) {
      res.status(404).json({ error: 'Institute workspace not found' });
      return;
    }

    const ackedIds: string[] = [];
    try {
      for (const m of mutations.slice(0, 100)) {
        if (!m || typeof m.mutationId !== 'string') continue;
        if (bucket.processedMutationIds.includes(m.mutationId)) {
          ackedIds.push(m.mutationId);
          continue;
        }
        applyInstituteMutation(bucket, user, m);
        bucket.processedMutationIds.push(m.mutationId);
        if (bucket.processedMutationIds.length > 500) {
          bucket.processedMutationIds = bucket.processedMutationIds.slice(-300);
        }
        ackedIds.push(m.mutationId);
      }
      // Keep Student, Parent, and Teacher login accounts synced with directory & payroll
      syncInstituteAccounts(store, bucket, hashPassword);
      saveStore(store);
      res.json({
        ackedIds,
        bundle: buildRoleScopedBundle(bucket, user, getR2Config().isConfigured, store),
      });
    } catch (err) {
      res.status(403).json({
        error: err instanceof Error ? err.message : 'Sync mutation rejected',
      });
    }
  });

  // Admin: Add or update an Administrator / Principal account
  app.post('/api/admin/admins', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'admin') {
      res.status(403).json({ error: 'Administrator privileges required.' });
      return;
    }
    const { id, displayName, title, email, phone, password } = req.body || {};
    if (typeof displayName !== 'string' || displayName.trim().length < 2) {
      res.status(400).json({ error: 'Admin name is required.' });
      return;
    }
    const normEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const normPhone = typeof phone === 'string' ? phone.trim() : '';
    if (!normEmail && !normPhone) {
      res.status(400).json({ error: 'Provide at least an email or phone number.' });
      return;
    }

    const store = loadStore();
    const bucket = store.institutes[actor.instituteId];
    if (!bucket) {
      res.status(404).json({ error: 'Institute workspace not found.' });
      return;
    }

    if (typeof id === 'string' && id.trim()) {
      const existing = store.users.find(
        (u) => u.id === id && u.instituteId === actor.instituteId && u.role === 'admin'
      );
      if (!existing) {
        res.status(404).json({ error: 'Administrator account not found.' });
        return;
      }
      existing.displayName = displayName.trim().slice(0, 80);
      existing.title =
        typeof title === 'string' && title.trim() ? title.trim().slice(0, 40) : existing.title;
      if (normEmail) existing.email = normEmail;
      if (normPhone !== undefined) existing.phone = normPhone;
      if (typeof password === 'string' && password.trim().length >= 6) {
        existing.passwordHash = hashPassword(password.trim());
        existing.mustChangePassword = existing.id !== actor.id;
      }
      saveStore(store);
      res.json({
        bundle: buildRoleScopedBundle(bucket, actor, getR2Config().isConfigured, store),
      });
      return;
    }

    if (typeof password !== 'string' || password.trim().length < 6) {
      res.status(400).json({ error: 'Initial password (min 6 characters) is required for a new admin.' });
      return;
    }

    const duplicate = store.users.find(
      (u) =>
        u.instituteId === actor.instituteId &&
        ((normEmail && u.email === normEmail) || (normPhone && phonesMatch(u.phone, normPhone)))
    );
    if (duplicate) {
      res.status(409).json({ error: 'An account with this email or phone already exists in this institute.' });
      return;
    }

    store.users.push({
      id: `usr-adm-${Date.now()}`,
      instituteId: actor.instituteId,
      displayName: displayName.trim().slice(0, 80),
      title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 40) : 'Administrator',
      email: normEmail,
      phone: normPhone,
      passwordHash: hashPassword(password.trim()),
      role: 'admin',
      linkedStudentIds: [],
      mustChangePassword: true,
      createdAt: new Date().toISOString(),
    });
    saveStore(store);
    res.json({
      bundle: buildRoleScopedBundle(bucket, actor, getR2Config().isConfigured, store),
    });
  });

  // Admin: Remove another Administrator account
  app.delete('/api/admin/admins/:adminId', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'admin') {
      res.status(403).json({ error: 'Administrator privileges required.' });
      return;
    }
    const adminId = String(req.params.adminId || '');
    if (adminId === actor.id) {
      res.status(400).json({ error: 'You cannot remove your own currently signed-in admin account.' });
      return;
    }
    const store = loadStore();
    const bucket = store.institutes[actor.instituteId];
    if (!bucket) {
      res.status(404).json({ error: 'Institute workspace not found.' });
      return;
    }
    const instituteAdmins = store.users.filter(
      (u) => u.instituteId === actor.instituteId && u.role === 'admin'
    );
    if (instituteAdmins.length <= 1) {
      res.status(400).json({ error: 'Institute must retain at least one administrator account.' });
      return;
    }
    store.users = store.users.filter(
      (u) => !(u.id === adminId && u.instituteId === actor.instituteId && u.role === 'admin')
    );
    saveStore(store);
    res.json({
      bundle: buildRoleScopedBundle(bucket, actor, getR2Config().isConfigured, store),
    });
  });

  // Admin: Reset a student, parent, or teacher password back to their temporary formula password
  app.post('/api/admin/reset-temp-password', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'admin') {
      res.status(403).json({ error: 'Administrator privileges required.' });
      return;
    }
    const { targetRole, targetId } = req.body || {};
    if (!['student', 'parent', 'teacher'].includes(targetRole) || typeof targetId !== 'string') {
      res.status(400).json({ error: 'Valid targetRole and targetId are required.' });
      return;
    }
    const store = loadStore();
    const bucket = store.institutes[actor.instituteId];
    if (!bucket) {
      res.status(404).json({ error: 'Institute workspace not found.' });
      return;
    }
    const result = resetAccountToTempPassword(
      store,
      bucket,
      targetRole as 'student' | 'parent' | 'teacher',
      targetId,
      hashPassword
    );
    if (!result) {
      res.status(404).json({ error: 'Target account not found.' });
      return;
    }
    saveStore(store);
    res.json({
      tempPassword: result.tempPassword,
      phone: result.user.phone || '',
      bundle: buildRoleScopedBundle(bucket, actor, getR2Config().isConfigured, store),
    });
  });

  // Cloudflare R2 Storage Proxy Endpoints (configured in /R2)
  app.get('/api/storage/status', requireAuth, (_req, res) => {
    const cfg = getR2Config();
    res.json({
      r2Configured: cfg.isConfigured,
      bucket: cfg.isConfigured ? 'Cloudflare Worker R2 Gateway' : null,
      endpoint: cfg.isConfigured ? cfg.r2Url : null,
      fallbackMode: cfg.isConfigured ? 'cloudflare_r2_worker' : 'local_disk_fallback',
    });
  });

  app.post('/api/storage/upload', requireAuth, upload.single('file'), async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      if (user.role !== 'admin' && user.role !== 'teacher') {
        res.status(403).json({ error: 'Only administrators and teachers may upload files.' });
        return;
      }
      const categoryRaw = String(req.body?.category || 'homework');
      if (!isValidCategory(categoryRaw)) {
        res.status(400).json({ error: 'Invalid upload category.' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'No file attached.' });
        return;
      }
      const result = await uploadInstituteObject({
        instituteId: user.instituteId,
        userRole: user.role,
        category: categoryRaw,
        originalName: req.file.originalname,
        mimeType: req.file.mimetype,
        buffer: req.file.buffer,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Upload failed',
      });
    }
  });

  app.get('/api/storage/file', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const key = String(req.query.key || '');
      if (!key) {
        res.status(400).json({ error: 'Missing key query parameter' });
        return;
      }
      const obj = await fetchInstituteObject({
        instituteId: user.instituteId,
        userRole: user.role,
        key,
      });
      if (!obj) {
        res.status(404).json({ error: 'File not found' });
        return;
      }
      res.setHeader('Content-Type', obj.mimeType);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.send(obj.buffer);
    } catch (err) {
      res.status(403).json({
        error: err instanceof Error ? err.message : 'Access denied',
      });
    }
  });

  return app;
}

async function startServer() {
  const app = createApiApp();

  // Vite dev middleware or production static assets
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    fs.mkdirSync(path.resolve(process.cwd(), 'data'), { recursive: true });
    console.log(`Campus server running on http://0.0.0.0:${PORT}`);
  });
}

if (!process.env.VERCEL) {
  void startServer();
}

