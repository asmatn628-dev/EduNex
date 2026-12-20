import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  fetchInstituteObject,
  isValidCategory,
  uploadInstituteObject,
} from './R2/r2Client.ts';
import { getR2Config } from './R2/r2Config.ts';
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: getR2Config().maxFileSizeBytes },
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, r2Configured: getR2Config().isConfigured });
  });

  // Public institute directory (names & join codes only, zero PII)
  app.get('/api/auth/institutes', (_req, res) => {
    const store = loadStore();
    const list = Object.values(store.institutes).map((b) => ({
      id: b.institute.id,
      name: b.institute.name,
      code: b.institute.code,
      tagline: b.institute.tagline,
      academicYear: b.institute.academicYear,
      logoUrl: b.institute.logoUrl,
      studentCount: b.students.length,
    }));
    res.json({ institutes: list });
  });

  // Register a brand-new institute + admin user
  app.post('/api/auth/register-institute', (req, res) => {
    const { instituteName, instituteCode, academicYear, adminName, email, password } = req.body || {};
    if (
      typeof instituteName !== 'string' ||
      instituteName.trim().length < 2 ||
      typeof adminName !== 'string' ||
      adminName.trim().length < 2 ||
      typeof email !== 'string' ||
      !email.includes('@') ||
      typeof password !== 'string' ||
      password.length < 6
    ) {
      res.status(400).json({ error: 'Provide institute name, admin name, valid email, and password (min 6 chars).' });
      return;
    }

    const store = loadStore();
    const normEmail = email.trim().toLowerCase();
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
      code,
      tagline: 'Academic Excellence & Community',
      address: 'Campus Main Building',
      phone: '',
      email: normEmail,
      academicYear: typeof academicYear === 'string' && academicYear.trim() ? academicYear.trim() : '2026–2027',
      logoUrl: '/src/assets/images/school_crest_emblem_1797767946279.jpg',
      createdAt: new Date().toISOString(),
    };

    const userId = `usr-${Date.now()}`;
    const newUser: StoredUser = {
      id: userId,
      instituteId,
      displayName: adminName.trim().slice(0, 80),
      email: normEmail,
      passwordHash: hashPassword(password),
      role: 'admin',
      linkedStudentIds: [],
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
          body: `Your institute workspace is active. Share institute code ${code} with teachers, parents, and students to onboard them.`,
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

  // Join an existing institute as teacher, parent, or student
  app.post('/api/auth/register-user', (req, res) => {
    const { instituteCode, displayName, email, password, role, admissionNo } = req.body || {};
    if (
      typeof instituteCode !== 'string' ||
      typeof displayName !== 'string' ||
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      password.length < 6 ||
      !['teacher', 'parent', 'student'].includes(role)
    ) {
      res.status(400).json({ error: 'Valid institute code, name, email, role, and password (min 6 chars) are required.' });
      return;
    }

    const store = loadStore();
    const bucket = Object.values(store.institutes).find(
      (b) => b.institute.code.toUpperCase() === instituteCode.trim().toUpperCase()
    );
    if (!bucket) {
      res.status(404).json({ error: 'Institute code not found.' });
      return;
    }

    const normEmail = email.trim().toLowerCase();
    if (store.users.some((u) => u.email === normEmail && u.instituteId === bucket.institute.id)) {
      res.status(409).json({ error: 'An account with this email already exists in this institute.' });
      return;
    }

    let linkedStudentIds: string[] = [];
    let studentId: string | undefined;
    let teacherId: string | undefined;

    if (role === 'student' || role === 'parent') {
      const matched = bucket.students.find(
        (s) =>
          (typeof admissionNo === 'string' && s.admissionNo.toUpperCase() === admissionNo.trim().toUpperCase()) ||
          s.guardianEmail.toLowerCase() === normEmail
      );
      if (matched) {
        linkedStudentIds = [matched.id];
        if (role === 'student') studentId = matched.id;
      }
    } else if (role === 'teacher') {
      const matchedTeacher = bucket.teachers.find((t) => t.email.toLowerCase() === normEmail);
      if (matchedTeacher) teacherId = matchedTeacher.id;
    }

    const newUser: StoredUser = {
      id: `usr-${Date.now()}`,
      instituteId: bucket.institute.id,
      displayName: displayName.trim().slice(0, 80),
      email: normEmail,
      passwordHash: hashPassword(password),
      role: role as UserRole,
      linkedStudentIds,
      studentId,
      teacherId,
    };
    store.users.push(newUser);
    saveStore(store);

    const token = signToken({
      uid: newUser.id,
      instituteId: newUser.instituteId,
      role: newUser.role,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
    });
    res.json({ token, user: toSessionUser(newUser), institute: bucket.institute });
  });

  // Password login
  app.post('/api/auth/login', (req, res) => {
    const { instituteId, email, password } = req.body || {};
    if (typeof instituteId !== 'string' || typeof email !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Institute, email, and password are required.' });
      return;
    }
    const store = loadStore();
    const normEmail = email.trim().toLowerCase();
    const user = store.users.find(
      (u) => u.instituteId === instituteId && u.email === normEmail && !u.isDemoAccount
    );
    if (!user || !verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password for the selected institute.' });
      return;
    }
    const bucket = store.institutes[user.instituteId];
    const token = signToken({
      uid: user.id,
      instituteId: user.instituteId,
      role: user.role,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
    });
    res.json({ token, user: toSessionUser(user), institute: bucket?.institute });
  });

  // Instant portal demo login for seeded demo accounts only (no hardcoded passwords)
  app.post('/api/auth/demo-login', (req, res) => {
    const { instituteId, role } = req.body || {};
    const store = loadStore();
    const user = store.users.find(
      (u) => u.instituteId === instituteId && u.role === role && u.isDemoAccount === true
    );
    if (!user) {
      res.status(404).json({ error: 'Demo portal profile not available for this institute/role.' });
      return;
    }
    const bucket = store.institutes[user.instituteId];
    const token = signToken({
      uid: user.id,
      instituteId: user.instituteId,
      role: user.role,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
    });
    res.json({ token, user: toSessionUser(user), institute: bucket?.institute });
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
    try {
      const apiKey = process.env.FIREBASE_WEB_API_KEY || 'AIzaSyCUPmDnwXcSDDeMcYNmOC_KdSWAmp4Mpos';
      const verifyRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        }
      );
      if (!verifyRes.ok) {
        res.status(401).json({ error: 'Invalid Firebase ID token' });
        return;
      }
      const verifyData = (await verifyRes.json()) as {
        users?: Array<{ localId?: string; email?: string; displayName?: string }>;
      };
      const fbUser = verifyData.users?.[0];
      if (!fbUser?.localId) {
        res.status(401).json({ error: 'Firebase user verification failed' });
        return;
      }
      const token = signToken({
        uid: fbUser.localId,
        instituteId,
        role: role as UserRole,
        exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
        isFirebaseBridge: true,
        email: fbUser.email || '',
        displayName: fbUser.displayName || fbUser.email || 'Campus User',
      });
      res.json({ token });
    } catch {
      res.status(500).json({ error: 'Unable to verify Firebase token' });
    }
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
    res.json(buildRoleScopedBundle(bucket, user, getR2Config().isConfigured));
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
      saveStore(store);
      res.json({
        ackedIds,
        bundle: buildRoleScopedBundle(bucket, user, getR2Config().isConfigured),
      });
    } catch (err) {
      res.status(403).json({
        error: err instanceof Error ? err.message : 'Sync mutation rejected',
      });
    }
  });

  // Cloudflare R2 Storage Proxy Endpoints (configured in /R2)
  app.get('/api/storage/status', requireAuth, (_req, res) => {
    const cfg = getR2Config();
    res.json({
      r2Configured: cfg.isConfigured,
      bucket: cfg.isConfigured ? cfg.bucketName : null,
      endpoint: cfg.isConfigured ? cfg.endpoint : null,
      fallbackMode: cfg.isConfigured ? 'cloudflare_r2' : 'local_disk_fallback',
    });
  });

  app.post('/api/storage/upload', requireAuth, upload.single('file'), async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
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

  // Vite dev middleware or production static assets
  if (process.env.NODE_ENV !== 'production') {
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
    console.log(`Oakridge Campus server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
