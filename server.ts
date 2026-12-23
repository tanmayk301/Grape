import express, {type NextFunction, type Request, type Response} from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import dotenv from 'dotenv';
import type {
  DayShiftRecord,
  ExportGrade,
  Farmer,
  FarmerVisit,
  FieldExpense,
  FieldOfficerProfile,
  GeneratedCredential,
  RouteBreadcrumb,
  SheetWebhookConfig,
  UserAccount,
  UserFieldWorkspace,
  UserRole,
  VineyardPlot,
} from './src/types/fieldForce.ts';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'vitiforce-user-db.json');

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_SECRET =
  process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

const DEFAULT_ADMIN_EMAIL = 'Tanmayk301@gmail.com';
const ENV_ADMIN_PASSWORD = (process.env.ADMIN_PASSWORD || '').trim();
const USERS_SYNC_COOLDOWN_MS = 20_000;
const USERS_LOGIN_RETRY_COOLDOWN_MS = 5_000;
let lastUsersFetchAttemptMs = 0;

interface StoredUser extends UserAccount {
  passwordHash?: string;
  passwordSalt?: string;
}

interface PersistedDatabase {
  schemaVersion: number;
  users: StoredUser[];
  shifts: DayShiftRecord[];
  farmers: Farmer[];
  visits: FarmerVisit[];
  expenses: FieldExpense[];
  routeTrail: RouteBreadcrumb[];
  lastLocation: {
    lat: number;
    lng: number;
    updatedAt: string;
    speedKmh: number;
  };
  sheetWebhookConfig: SheetWebhookConfig;
}

interface AuthenticatedRequest extends Request {
  authUser?: StoredUser;
}

function normalizeExportGrade(raw?: unknown): ExportGrade {
  const s = String(raw || '').trim();
  if (s === 'Africa Grade') return 'Africa Grade';
  if (s === 'Russia Grade' || s === 'Domestic / Grade B') return 'Russia Grade';
  if (s === 'Middle East Grade' || s === 'Middle East Grade A') {
    return 'Middle East Grade';
  }
  return 'EU Grade';
}

function normalizeDigits(value: string): string {
  return value.replace(/\D/g, '');
}

function normalizeLoginIdentifier(value: string): string {
  return value.trim().toLowerCase();
}

function addDaysToIsoDateUtc(isoDate: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((isoDate || '').trim());
  if (!match || !Number.isFinite(days) || days <= 0) return '';
  const startMs = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const target = new Date(startMs + Math.round(days) * 86_400_000);
  const y = target.getUTCFullYear();
  const m = String(target.getUTCMonth() + 1).padStart(2, '0');
  const d = String(target.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeMaturityDays(raw?: unknown): number | undefined {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return Math.round(n);
}

function hashPassword(password: string, existingSalt?: string): {
  hash: string;
  salt: string;
} {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return {hash, salt};
}

function verifyPasswordHash(
  password: string,
  expectedHashHex?: string,
  saltHex?: string
): boolean {
  if (!password || !expectedHashHex || !saltHex) return false;
  try {
    const derived = crypto.scryptSync(password, saltHex, 64);
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function generateTemporaryPassword(length = 10): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let result = '';
  for (let i = 0; i < length; i++) {
    result += alphabet[crypto.randomInt(0, alphabet.length)];
  }
  return result;
}

function sanitizeUser(user: StoredUser): UserAccount {
  const isEnvAdmin =
    user.role === 'Admin' && user.id === 'usr-admin' && Boolean(ENV_ADMIN_PASSWORD);
  return {
    id: user.id,
    name: user.name,
    mobile: user.mobile,
    email: user.email,
    role: user.role,
    zone: user.zone,
    petrolRatePerKm: user.petrolRatePerKm,
    active: user.active,
    hasPassword: Boolean(user.passwordHash && user.passwordSalt) || isEnvAdmin,
    source: user.source || 'local',
    createdAt: user.createdAt,
  };
}

function signSessionToken(user: StoredUser): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      role: user.role,
      exp: Date.now() + SESSION_TTL_MS,
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token: string): {sub: string; role: UserRole} | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', SESSION_SECRET)
      .update(payload)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const decoded = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf-8')
    ) as {sub?: string; role?: UserRole; exp?: number};
    if (!decoded.sub || !decoded.role || !decoded.exp) return null;
    if (Date.now() > decoded.exp) return null;
    return {sub: decoded.sub, role: decoded.role};
  } catch {
    return null;
  }
}

function isAllowedAppsScriptUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'script.google.com' || host === 'script.googleusercontent.com';
  } catch {
    return false;
  }
}

function createInitialUsers(): StoredUser[] {
  const today = new Date().toISOString().slice(0, 10);
  return [
    {
      id: 'usr-admin',
      name: 'Admin (Testing)',
      mobile: 'admin',
      email: DEFAULT_ADMIN_EMAIL,
      role: 'Admin',
      zone: 'All Zones',
      petrolRatePerKm: 4.5,
      active: true,
      hasPassword: Boolean(ENV_ADMIN_PASSWORD),
      createdAt: today,
    },
    {
      id: 'usr-shahrukh',
      name: 'Shahrukh Shaikh',
      mobile: '+91 70286 06085',
      role: 'Field Executive',
      zone: 'Nashik Field Cluster',
      petrolRatePerKm: 4.5,
      active: true,
      hasPassword: false,
      createdAt: today,
    },
    {
      id: 'usr-mahesh',
      name: 'Mahesh Jadhav',
      mobile: '+91 95799 36401',
      role: 'Field Executive',
      zone: 'Nashik Field Cluster',
      petrolRatePerKm: 4.5,
      active: true,
      hasPassword: false,
      createdAt: today,
    },
  ];
}

function createCleanDatabase(
  existingWebhook?: SheetWebhookConfig
): PersistedDatabase {
  const nowIso = new Date().toISOString();
  return {
    schemaVersion: 3,
    users: createInitialUsers(),
    shifts: [],
    farmers: [],
    visits: [],
    expenses: [],
    routeTrail: [],
    lastLocation: {
      lat: 20.145,
      lng: 73.98,
      updatedAt: nowIso,
      speedKmh: 0,
    },
    sheetWebhookConfig: existingWebhook || {
      appsScriptUrl: (process.env.GOOGLE_APPS_SCRIPT_URL || '').trim(),
      lastAutoSyncAt: null,
      lastSyncStatus: 'Idle',
    },
  };
}

let cachedDb: PersistedDatabase | null = null;

async function saveDb(db: PersistedDatabase): Promise<void> {
  cachedDb = db;
  await fs.mkdir(DATA_DIR, {recursive: true});
  const tmpFile = `${DB_FILE}.tmp`;
  await fs.writeFile(tmpFile, JSON.stringify(db, null, 2), 'utf-8');
  await fs.rename(tmpFile, DB_FILE);
}

async function ensureDb(): Promise<PersistedDatabase> {
  if (cachedDb) return cachedDb;
  await fs.mkdir(DATA_DIR, {recursive: true});
  try {
    const raw = await fs.readFile(DB_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PersistedDatabase>;

    // Upgrade older single-user demo databases cleanly to v3 (no demo data)
    if (parsed.schemaVersion !== 3 || !Array.isArray(parsed.users)) {
      const existingWebhook = parsed.sheetWebhookConfig?.appsScriptUrl
        ? parsed.sheetWebhookConfig
        : undefined;
      const clean = createCleanDatabase(existingWebhook);
      await saveDb(clean);
      return clean;
    }

    const db: PersistedDatabase = {
      schemaVersion: 3,
      users: parsed.users.map((u) => ({
        ...u,
        hasPassword: Boolean(u.passwordHash && u.passwordSalt),
      })),
      shifts: Array.isArray(parsed.shifts) ? parsed.shifts : [],
      farmers: Array.isArray(parsed.farmers) ? parsed.farmers : [],
      visits: Array.isArray(parsed.visits) ? parsed.visits : [],
      expenses: Array.isArray(parsed.expenses) ? parsed.expenses : [],
      routeTrail: Array.isArray(parsed.routeTrail) ? parsed.routeTrail : [],
      lastLocation: parsed.lastLocation || {
        lat: 20.145,
        lng: 73.98,
        updatedAt: new Date().toISOString(),
        speedKmh: 0,
      },
      sheetWebhookConfig: {
        appsScriptUrl:
          parsed.sheetWebhookConfig?.appsScriptUrl ||
          (process.env.GOOGLE_APPS_SCRIPT_URL || '').trim(),
        lastAutoSyncAt: parsed.sheetWebhookConfig?.lastAutoSyncAt || null,
        lastSyncStatus: parsed.sheetWebhookConfig?.lastSyncStatus || 'Idle',
        lastError: parsed.sheetWebhookConfig?.lastError,
      },
    };

    cachedDb = db;
    return db;
  } catch {
    const clean = createCleanDatabase();
    await saveDb(clean);
    return clean;
  }
}

function findUserByIdentifier(
  users: StoredUser[],
  rawIdentifier: string
): StoredUser | undefined {
  const norm = normalizeLoginIdentifier(rawIdentifier);
  const digits = normalizeDigits(rawIdentifier);
  const last10 = digits.length >= 10 ? digits.slice(-10) : '';

  return users.find((u) => {
    if (u.email && normalizeLoginIdentifier(u.email) === norm) return true;
    if (normalizeLoginIdentifier(u.mobile) === norm) return true;
    if (u.role === 'Admin' && norm === 'admin') return true;
    if (last10) {
      const userDigits = normalizeDigits(u.mobile);
      const userLast10 = userDigits.length >= 10 ? userDigits.slice(-10) : '';
      if (userLast10 && userLast10 === last10) return true;
    }
    return false;
  });
}

function buildProfileForUser(
  db: PersistedDatabase,
  user: StoredUser,
  scopedShifts: DayShiftRecord[]
): FieldOfficerProfile {
  const activeShift = scopedShifts.find((s) => s.status === 'Active');
  return {
    id: user.id,
    name: user.name,
    role: user.role,
    mobile: user.mobile,
    zone: user.zone,
    status: activeShift ? 'In Field' : 'Off Duty',
    petrolRatePerKm: user.petrolRatePerKm,
    currentLocation: db.lastLocation,
    routeTrail: db.routeTrail,
  };
}

function buildWorkspaceResponse(
  db: PersistedDatabase,
  user: StoredUser
): UserFieldWorkspace {
  const isAdmin = user.role === 'Admin';
  const shifts = isAdmin
    ? db.shifts
    : db.shifts.filter((s) => s.userId === user.id);
  const visits = isAdmin
    ? db.visits
    : db.visits.filter((v) => v.userId === user.id);
  const expenses = isAdmin
    ? db.expenses
    : db.expenses.filter((e) => e.userId === user.id);

  return {
    currentUser: sanitizeUser(user),
    profile: buildProfileForUser(db, user, shifts),
    shifts,
    farmers: db.farmers,
    visits,
    expenses,
    users: isAdmin ? db.users.map(sanitizeUser) : undefined,
    sheetWebhookConfig: isAdmin ? db.sheetWebhookConfig : undefined,
  };
}

function buildSanitizedSyncPayload(db: PersistedDatabase) {
  return {
    profile: {
      id: 'usr-admin',
      name: 'VitiForce Team',
      role: 'Admin',
      mobile: '',
      zone: 'All Zones',
      status: 'In Field',
      petrolRatePerKm: 4.5,
      currentLocation: db.lastLocation,
      routeTrail: db.routeTrail,
    },
    shifts: db.shifts,
    farmers: db.farmers,
    visits: db.visits,
    expenses: db.expenses,
  };
}

async function syncWorkspaceToAppsScript(
  db: PersistedDatabase,
  overrideUrl?: string
): Promise<{ok: boolean; error?: string}> {
  const targetUrl = (
    overrideUrl ??
    db.sheetWebhookConfig?.appsScriptUrl ??
    process.env.GOOGLE_APPS_SCRIPT_URL ??
    ''
  ).trim();

  if (!targetUrl) {
    return {ok: false, error: 'No Google Apps Script Web App URL configured.'};
  }

  if (!isAllowedAppsScriptUrl(targetUrl)) {
    return {
      ok: false,
      error:
        'Only HTTPS Google Apps Script Web App URLs (script.google.com) are allowed.',
    };
  }

  try {
    const response = await fetch(targetUrl, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      redirect: 'follow',
      body: JSON.stringify({
        workspace: buildSanitizedSyncPayload(db),
        timestamp: new Date().toISOString(),
      }),
    });

    if (!response.ok) {
      throw new Error(`Apps Script webhook responded with status ${response.status}`);
    }

    const nowIso = new Date().toISOString();
    db.sheetWebhookConfig = {
      ...db.sheetWebhookConfig,
      appsScriptUrl: targetUrl,
      lastAutoSyncAt: nowIso,
      lastSyncStatus: 'Synced',
      lastError: undefined,
    };
    await saveDb(db);
    return {ok: true};
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : 'Failed to reach Google Apps Script Web App URL.';
    db.sheetWebhookConfig = {
      ...db.sheetWebhookConfig,
      appsScriptUrl: targetUrl,
      lastAutoSyncAt: db.sheetWebhookConfig?.lastAutoSyncAt || null,
      lastSyncStatus: 'Error',
      lastError: msg,
    };
    await saveDb(db);
    return {ok: false, error: msg};
  }
}

interface SheetUserRow {
  name?: unknown;
  mobile?: unknown;
  phone?: unknown;
  password?: unknown;
  role?: unknown;
  email?: unknown;
  zone?: unknown;
}

async function syncUsersFromGoogleSheet(
  db: PersistedDatabase,
  options?: {force?: boolean; minCooldownMs?: number; overrideUrl?: string}
): Promise<{ok: boolean; count?: number; error?: string; skipped?: boolean}> {
  const targetUrl = (
    options?.overrideUrl ??
    db.sheetWebhookConfig?.appsScriptUrl ??
    process.env.GOOGLE_APPS_SCRIPT_URL ??
    ''
  ).trim();

  if (!targetUrl) {
    return {ok: false, error: 'No Google Apps Script Web App URL configured.'};
  }
  if (!isAllowedAppsScriptUrl(targetUrl)) {
    const invalidMsg =
      'Invalid Google Apps Script URL saved. Please paste the full Web App URL starting with https://script.google.com/macros/s/.../exec in the Admin gear settings.';
    db.sheetWebhookConfig = {
      ...db.sheetWebhookConfig,
      lastUsersSyncStatus: 'Error',
      lastUsersSyncError: invalidMsg,
    };
    await saveDb(db);
    return {
      ok: false,
      error: invalidMsg,
    };
  }

  const nowMs = Date.now();
  const cooldown = options?.minCooldownMs ?? USERS_SYNC_COOLDOWN_MS;
  if (!options?.force && nowMs - lastUsersFetchAttemptMs < cooldown) {
    return {ok: true, skipped: true, count: db.sheetWebhookConfig?.usersSyncCount};
  }
  lastUsersFetchAttemptMs = nowMs;

  const tryParseUsersJson = (text: string): SheetUserRow[] | null => {
    const trimmed = text.trim();
    if (!trimmed || trimmed.startsWith('<')) return null;
    try {
      const parsed = JSON.parse(trimmed) as
        | {ok?: boolean; users?: unknown; error?: string}
        | unknown[];
      if (Array.isArray(parsed)) {
        return parsed.slice(0, 500) as SheetUserRow[];
      }
      if (parsed.ok === false) {
        throw new Error(parsed.error || 'Apps Script rejected the Users request.');
      }
      if (!Array.isArray(parsed.users)) return null;
      return parsed.users.slice(0, 500) as SheetUserRow[];
    } catch (err) {
      if (err instanceof Error && err.message.includes('rejected')) throw err;
      return null;
    }
  };

  try {
    const urlObj = new URL(targetUrl);
    urlObj.searchParams.set('action', 'users');

    const res = await fetch(urlObj.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      throw new Error(`Apps Script responded with status ${res.status}`);
    }

    const rawText = await res.text();
    const sheetUsers = tryParseUsersJson(rawText);

    if (!sheetUsers) {
      throw new Error(
        'Updated Code.gs is needed to read the Users tab. Paste the latest Code.gs in Apps Script and deploy a New version.'
      );
    }

    const seenIds = new Set<string>();
    const today = new Date().toISOString().slice(0, 10);
    let syncedCount = 0;

    for (const row of sheetUsers) {
      const cleanName = typeof row.name === 'string' ? row.name.trim() : '';
      const rawPhone =
        typeof row.mobile === 'string'
          ? row.mobile.trim()
          : typeof row.phone === 'string'
          ? row.phone.trim()
          : typeof row.mobile === 'number' || typeof row.phone === 'number'
          ? String(row.mobile ?? row.phone).trim()
          : '';
      const cleanPassword =
        typeof row.password === 'string'
          ? row.password.trim()
          : typeof row.password === 'number'
          ? String(row.password).trim()
          : '';
      const cleanEmail =
        typeof row.email === 'string' && row.email.trim()
          ? row.email.trim()
          : undefined;
      const roleRaw = typeof row.role === 'string' ? row.role.trim().toLowerCase() : '';
      const role: UserRole = roleRaw.includes('admin') ? 'Admin' : 'Field Executive';
      const cleanZone =
        typeof row.zone === 'string' && row.zone.trim()
          ? row.zone.trim()
          : role === 'Admin'
          ? 'All Zones'
          : 'Nashik Field Cluster';

      if ((!cleanName && !rawPhone && !cleanEmail) || !cleanPassword) continue;

      const lookupId = rawPhone || cleanEmail || '';
      let existing =
        (lookupId ? findUserByIdentifier(db.users, lookupId) : undefined) ||
        (cleanEmail ? findUserByIdentifier(db.users, cleanEmail) : undefined);

      // Keep the primary Admin record matched when a single Admin row is listed in the Sheet
      if (!existing && role === 'Admin' && cleanName.toLowerCase().includes('tanmay')) {
        existing = db.users.find((u) => u.id === 'usr-admin');
      }

      if (existing) {
        existing.name = cleanName || existing.name;
        if (rawPhone) existing.mobile = rawPhone;
        if (cleanEmail) existing.email = cleanEmail;
        existing.role = role;
        existing.zone = cleanZone;
        existing.active = true;
        existing.source = 'sheet';
        // Only recompute scrypt hash when the sheet password actually changed
        if (!verifyPasswordHash(cleanPassword, existing.passwordHash, existing.passwordSalt)) {
          const hashed = hashPassword(cleanPassword);
          existing.passwordHash = hashed.hash;
          existing.passwordSalt = hashed.salt;
        }
        existing.hasPassword = true;
        seenIds.add(existing.id);
      } else {
        const digits = normalizeDigits(rawPhone);
        const safeKey = digits
          ? digits.slice(-10)
          : crypto.createHash('sha256').update(lookupId || cleanName).digest('hex').slice(0, 10);
        const hashed = hashPassword(cleanPassword);
        const newUser: StoredUser = {
          id: `usr-sheet-${safeKey}`,
          name: cleanName || rawPhone || cleanEmail || 'Field User',
          mobile: rawPhone || cleanEmail || '',
          email: cleanEmail,
          role,
          zone: cleanZone,
          petrolRatePerKm: 4.5,
          active: true,
          hasPassword: true,
          source: 'sheet',
          passwordHash: hashed.hash,
          passwordSalt: hashed.salt,
          createdAt: today,
        };
        db.users.push(newUser);
        seenIds.add(newUser.id);
      }
      syncedCount++;
    }

    // Only deactivate removed sheet-synced users when the sheet returned at least one valid user
    if (syncedCount > 0) {
      for (const user of db.users) {
        if (user.source === 'sheet' && !seenIds.has(user.id)) {
          user.active = false;
        }
      }
    }

    const nowIso = new Date().toISOString();
    db.sheetWebhookConfig = {
      ...db.sheetWebhookConfig,
      appsScriptUrl: targetUrl,
      lastUsersSyncAt: nowIso,
      lastUsersSyncStatus: 'Synced',
      lastUsersSyncError: undefined,
      usersSyncCount: syncedCount,
    };
    await saveDb(db);
    return {ok: true, count: syncedCount};
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : 'Unable to sync Users tab from Google Sheets.';
    db.sheetWebhookConfig = {
      ...db.sheetWebhookConfig,
      appsScriptUrl: targetUrl,
      lastUsersSyncAt: db.sheetWebhookConfig?.lastUsersSyncAt || null,
      lastUsersSyncStatus: 'Error',
      lastUsersSyncError: msg,
    };
    await saveDb(db);
    return {ok: false, error: msg};
  }
}

async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    return res.status(401).json({error: 'Sign in required.'});
  }
  const token = header.slice('Bearer '.length).trim();
  const decoded = verifySessionToken(token);
  if (!decoded) {
    return res.status(401).json({error: 'Session expired. Please sign in again.'});
  }
  const db = await ensureDb();
  const user = db.users.find((u) => u.id === decoded.sub);
  if (!user || !user.active) {
    return res.status(401).json({error: 'Account is inactive or unavailable.'});
  }
  req.authUser = user;
  next();
}

function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  if (!req.authUser || req.authUser.role !== 'Admin') {
    return res.status(403).json({error: 'Admin access required.'});
  }
  next();
}

async function createApp() {
  const app = express();
  app.use(express.json({limit: '10mb'}));

  app.get('/api/health', (_req, res) => {
    res.json({ok: true});
  });

  // Public auth status check (no secrets exposed)
  app.get('/api/auth/status', async (_req, res) => {
    const db = await ensureDb();
    if (db.sheetWebhookConfig?.appsScriptUrl) {
      await syncUsersFromGoogleSheet(db, {minCooldownMs: USERS_SYNC_COOLDOWN_MS});
    }
    const adminUser = db.users.find((u) => u.role === 'Admin' && u.active);
    const adminHasHash = Boolean(
      adminUser?.passwordHash && adminUser?.passwordSalt
    );
    const needsAdminSetup = !ENV_ADMIN_PASSWORD && !adminHasHash;
    res.json({
      needsAdminSetup,
      envAdminConfigured: Boolean(ENV_ADMIN_PASSWORD),
      adminEmail: adminUser?.email || DEFAULT_ADMIN_EMAIL,
      sheetUsersLinked: Boolean(
        db.sheetWebhookConfig?.lastUsersSyncStatus === 'Synced' &&
          (db.sheetWebhookConfig?.usersSyncCount || 0) > 0
      ),
      sheetUsersError:
        db.sheetWebhookConfig?.lastUsersSyncStatus === 'Error'
          ? db.sheetWebhookConfig?.lastUsersSyncError
          : undefined,
    });
  });

  // One-time first-run Admin password claim + initial random team passwords
  app.post('/api/auth/setup', async (req, res) => {
    const db = await ensureDb();
    if (ENV_ADMIN_PASSWORD) {
      return res.status(403).json({
        error: 'Admin password is already configured via environment settings.',
      });
    }
    const adminUser = db.users.find((u) => u.role === 'Admin');
    if (!adminUser) {
      return res.status(500).json({error: 'Admin account record missing.'});
    }
    if (adminUser.passwordHash && adminUser.passwordSalt) {
      return res.status(403).json({
        error: 'Admin setup is already complete. Please sign in normally.',
      });
    }

    const {password} = req.body as {password?: string};
    const trimmed = typeof password === 'string' ? password.trim() : '';
    if (trimmed.length < 6) {
      return res.status(400).json({
        error: 'Choose an Admin password of at least 6 characters.',
      });
    }

    const adminHashed = hashPassword(trimmed);
    adminUser.passwordHash = adminHashed.hash;
    adminUser.passwordSalt = adminHashed.salt;
    adminUser.hasPassword = true;

    const generatedCredentials: GeneratedCredential[] = [];
    for (const user of db.users) {
      if (user.role === 'Field Executive' && !user.passwordHash) {
        const tempPw = generateTemporaryPassword(10);
        const hashed = hashPassword(tempPw);
        user.passwordHash = hashed.hash;
        user.passwordSalt = hashed.salt;
        user.hasPassword = true;
        generatedCredentials.push({
          userId: user.id,
          name: user.name,
          loginId: user.mobile,
          role: user.role,
          temporaryPassword: tempPw,
        });
      }
    }

    await saveDb(db);
    void syncWorkspaceToAppsScript(db);
    const token = signSessionToken(adminUser);
    res.status(201).json({
      token,
      user: sanitizeUser(adminUser),
      generatedCredentials,
    });
  });

  // Sign in with Email, Mobile Number, or "admin" + Password
  app.post('/api/auth/login', async (req, res) => {
    const db = await ensureDb();
    const {identifier, password} = req.body as {
      identifier?: string;
      password?: string;
    };
    const rawId = typeof identifier === 'string' ? identifier.trim() : '';
    const rawPw = typeof password === 'string' ? password : '';

    if (!rawId || !rawPw) {
      return res
        .status(400)
        .json({error: 'Enter your mobile number or email and password.'});
    }

    if (db.sheetWebhookConfig?.appsScriptUrl) {
      await syncUsersFromGoogleSheet(db, {minCooldownMs: USERS_SYNC_COOLDOWN_MS});
    }

    let user = findUserByIdentifier(db.users, rawId);
    let valid = false;

    const checkUserPassword = (candidate?: StoredUser): boolean => {
      if (!candidate || !candidate.active) return false;
      if (candidate.role === 'Admin' && candidate.id === 'usr-admin' && ENV_ADMIN_PASSWORD) {
        return timingSafeStringEqual(rawPw, ENV_ADMIN_PASSWORD);
      }
      return verifyPasswordHash(rawPw, candidate.passwordHash, candidate.passwordSalt);
    };

    valid = checkUserPassword(user);

    // If login fails and a Sheet URL is configured, do one quick refresh in case password/user just changed in the Sheet
    if (!valid && db.sheetWebhookConfig?.appsScriptUrl) {
      const refreshed = await syncUsersFromGoogleSheet(db, {
        minCooldownMs: USERS_LOGIN_RETRY_COOLDOWN_MS,
      });
      if (refreshed.ok && !refreshed.skipped) {
        user = findUserByIdentifier(db.users, rawId);
        valid = checkUserPassword(user);
      }
    }

    if (!user || !user.active || !valid) {
      const syncErr = db.sheetWebhookConfig?.lastUsersSyncError;
      if (
        syncErr &&
        (db.sheetWebhookConfig?.lastUsersSyncStatus === 'Error' ||
          !isAllowedAppsScriptUrl(db.sheetWebhookConfig?.appsScriptUrl || ''))
      ) {
        return res.status(401).json({
          error: `Invalid login details. (${syncErr})`,
        });
      }
      return res.status(401).json({error: 'Invalid login details.'});
    }

    const token = signSessionToken(user);
    res.json({
      token,
      user: sanitizeUser(user),
    });
  });

  app.post('/api/auth/logout', (_req, res) => {
    res.json({ok: true});
  });

  // Authenticated workspace snapshot
  app.get('/api/me', requireAuth, async (req: AuthenticatedRequest, res) => {
    const db = await ensureDb();
    res.json(buildWorkspaceResponse(db, req.authUser!));
  });

  // Start Day Odometer KM + Odometer Photo
  app.post(
    '/api/me/shift/start',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const db = await ensureDb();
      const user = req.authUser!;
      const {startKm, startPhotoDataUrl, gpsLocation} = req.body as {
        startKm?: number;
        startPhotoDataUrl?: string;
        gpsLocation?: {lat: number; lng: number};
      };
      if (typeof startKm !== 'number' || Number.isNaN(startKm) || startKm < 0) {
        return res
          .status(400)
          .json({error: 'Valid starting odometer KM is required.'});
      }

      const activeExisting = db.shifts.find(
        (s) => s.status === 'Active' && s.userId === user.id
      );
      if (activeExisting) {
        return res.status(400).json({
          error:
            'An active shift is already running. Please end the current day first.',
        });
      }

      const nowIso = new Date().toISOString();
      const newShift: DayShiftRecord = {
        id: `shf-${Date.now()}`,
        userId: user.id,
        officerName: user.name,
        date: nowIso.slice(0, 10),
        startTime: nowIso,
        endTime: null,
        startKm: Math.round(startKm),
        endKm: null,
        distanceKm: null,
        startPhotoDataUrl,
        status: 'Active',
      };

      const loc = gpsLocation || db.lastLocation;
      db.shifts.unshift(newShift);
      db.lastLocation = {
        lat: loc.lat,
        lng: loc.lng,
        updatedAt: nowIso,
        speedKmh: 0,
      };
      db.routeTrail.push({
        lat: loc.lat,
        lng: loc.lng,
        timestamp: nowIso,
        label: `Start Day (${Math.round(startKm)} km) · ${user.name}`,
      });

      await saveDb(db);
      void syncWorkspaceToAppsScript(db);
      const workspace = buildWorkspaceResponse(db, user);
      res.status(201).json({shifts: workspace.shifts, profile: workspace.profile});
    }
  );

  // End Day Odometer KM + Odometer Photo
  app.post(
    '/api/me/shift/end',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const db = await ensureDb();
      const user = req.authUser!;
      const {endKm, endPhotoDataUrl, gpsLocation} = req.body as {
        endKm?: number;
        endPhotoDataUrl?: string;
        gpsLocation?: {lat: number; lng: number};
      };
      const activeShift = db.shifts.find(
        (s) => s.status === 'Active' && s.userId === user.id
      );
      if (!activeShift) {
        return res.status(400).json({error: 'No active shift found to close.'});
      }
      if (
        typeof endKm !== 'number' ||
        Number.isNaN(endKm) ||
        endKm < activeShift.startKm
      ) {
        return res.status(400).json({
          error: `End Day KM must be greater than or equal to Start Day KM (${activeShift.startKm} km).`,
        });
      }

      const nowIso = new Date().toISOString();
      const roundedEnd = Math.round(endKm);
      activeShift.endKm = roundedEnd;
      activeShift.endTime = nowIso;
      activeShift.distanceKm = roundedEnd - activeShift.startKm;
      if (endPhotoDataUrl) {
        activeShift.endPhotoDataUrl = endPhotoDataUrl;
      }
      activeShift.status = 'Completed';

      const loc = gpsLocation || db.lastLocation;
      db.lastLocation = {
        lat: loc.lat,
        lng: loc.lng,
        updatedAt: nowIso,
        speedKmh: 0,
      };
      db.routeTrail.push({
        lat: loc.lat,
        lng: loc.lng,
        timestamp: nowIso,
        label: `End Day (${roundedEnd} km · ${activeShift.distanceKm} km traveled) · ${user.name}`,
      });

      await saveDb(db);
      void syncWorkspaceToAppsScript(db);
      const workspace = buildWorkspaceResponse(db, user);
      res.json({shifts: workspace.shifts, profile: workspace.profile});
    }
  );

  // Register Farmer with Plots
  function sanitizeClientId(raw: unknown, prefix: string): string | undefined {
    if (typeof raw !== 'string') return undefined;
    const trimmed = raw.trim();
    if (!trimmed.startsWith(`${prefix}-`)) return undefined;
    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(trimmed)) return undefined;
    return trimmed;
  }

  app.post(
    '/api/me/farmers',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const db = await ensureDb();
      const user = req.authUser!;
      const body = req.body as Partial<Farmer>;
      if (!body.farmerName?.trim() || !body.mobile?.trim() || !body.plots?.length) {
        return res.status(400).json({
          error:
            'Farmer name, mobile, and at least one vineyard plot are required.',
        });
      }

      const clientFarmerId = sanitizeClientId(body.id, 'frm');
      if (clientFarmerId) {
        const existing = db.farmers.find((f) => f.id === clientFarmerId);
        if (existing) {
          return res.status(200).json(existing);
        }
      }

      const plots: VineyardPlot[] = body.plots.map((p, idx) => {
        const pruningDate = p.dateOfPruning || new Date().toISOString().slice(0, 10);
        const maturityDays = normalizeMaturityDays(p.maturityDays);
        const harvestDate =
          p.dateOfHarvest?.trim() ||
          (maturityDays ? addDaysToIsoDateUtc(pruningDate, maturityDays) : '');
        const acreage = Number(p.acreage) || 0;
        const perAcre = Number(p.expectedYieldPerAcreMt) || 0;
        const computedTotal =
          perAcre > 0 && acreage > 0
            ? Number((acreage * perAcre).toFixed(1))
            : Number(p.expectedYieldMt) || 0;
        return {
          id: sanitizeClientId(p.id, 'plt') || `plt-${Date.now()}-${idx}`,
          plotCode: p.plotCode?.trim() || `PLT-P${idx + 1}`,
          plotName: p.plotName?.trim() || `Plot ${idx + 1}`,
          varietyName: (p.varietyName || 'Thompson Seedless').trim(),
          acreage: acreage || 2.0,
          numberOfPlants: Math.max(0, Math.round(Number(p.numberOfPlants) || 0)),
          plantationAgeYears: Number(p.plantationAgeYears) || 4,
          dateOfPruning: pruningDate,
          maturityDays,
          dateOfHarvest: harvestDate,
          stage: p.stage || '',
          expectedYieldPerAcreMt: perAcre || undefined,
          expectedYieldMt: computedTotal,
          expectedHarvestYieldMt: Number(p.expectedHarvestYieldMt) || computedTotal,
          procuredQtyKg: Number(p.procuredQtyKg) || 0,
          brixLevel: Number(p.brixLevel) || 0,
          exportGrade: normalizeExportGrade(p.exportGrade),
        };
      });

      const newFarmer: Farmer = {
        id: clientFarmerId || `frm-${Date.now()}`,
        farmerName: body.farmerName.trim(),
        mobile: body.mobile.trim(),
        village: body.village?.trim() || 'Niphad',
        taluka: body.taluka?.trim() || 'Niphad',
        district: body.district?.trim() || 'Nashik',
        soilType: body.soilType || 'Medium Black Loam',
        gpsLocation: body.gpsLocation || db.lastLocation,
        plots,
        createdByUserId: user.id,
        createdByName: user.name,
        createdAt: new Date().toISOString().slice(0, 10),
      };

      db.farmers.unshift(newFarmer);
      await saveDb(db);
      void syncWorkspaceToAppsScript(db);
      res.status(201).json(newFarmer);
    }
  );

  // Update Farmer or Plot-wise details
  app.patch(
    '/api/me/farmers/:id',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const db = await ensureDb();
      const farmer = db.farmers.find((f) => f.id === req.params.id);
      if (!farmer) {
        return res.status(404).json({error: 'Farmer not found.'});
      }
      const body = req.body as Partial<Farmer> & {
        addPlot?: VineyardPlot;
        updatePlot?: VineyardPlot;
      };

      if (body.farmerName) farmer.farmerName = body.farmerName.trim();
      if (body.mobile) farmer.mobile = body.mobile.trim();
      if (body.village) farmer.village = body.village.trim();
      if (body.soilType) farmer.soilType = body.soilType;

      if (body.addPlot) {
        const nextNum = farmer.plots.length + 1;
        const pruningDate =
          body.addPlot.dateOfPruning || new Date().toISOString().slice(0, 10);
        const maturityDays = normalizeMaturityDays(body.addPlot.maturityDays);
        const harvestDate =
          body.addPlot.dateOfHarvest?.trim() ||
          (maturityDays ? addDaysToIsoDateUtc(pruningDate, maturityDays) : '');
        const acreage = Number(body.addPlot.acreage) || 0;
        const perAcre = Number(body.addPlot.expectedYieldPerAcreMt) || 0;
        const computedTotal =
          perAcre > 0 && acreage > 0
            ? Number((acreage * perAcre).toFixed(1))
            : Number(body.addPlot.expectedYieldMt) || 0;
        farmer.plots.push({
          ...body.addPlot,
          id: body.addPlot.id || `plt-${Date.now()}`,
          plotCode: body.addPlot.plotCode?.trim() || `PLT-P${nextNum}`,
          plotName: body.addPlot.plotName?.trim() || `Plot ${nextNum}`,
          acreage: acreage || 2.0,
          dateOfPruning: pruningDate,
          maturityDays,
          dateOfHarvest: harvestDate,
          plantationAgeYears: Number(body.addPlot.plantationAgeYears) || 4,
          numberOfPlants: Math.max(
            0,
            Math.round(Number(body.addPlot.numberOfPlants) || 0)
          ),
          stage: body.addPlot.stage || '',
          expectedYieldPerAcreMt: perAcre || undefined,
          expectedYieldMt: computedTotal,
          expectedHarvestYieldMt:
            Number(body.addPlot.expectedHarvestYieldMt) || computedTotal,
          procuredQtyKg: Number(body.addPlot.procuredQtyKg) || 0,
          brixLevel: Number(body.addPlot.brixLevel) || 0,
          exportGrade: normalizeExportGrade(body.addPlot.exportGrade),
        });
      }

      if (body.updatePlot) {
        const idx = farmer.plots.findIndex((p) => p.id === body.updatePlot!.id);
        if (idx !== -1) {
          const existing = farmer.plots[idx];
          const pruningDate =
            body.updatePlot.dateOfPruning || existing.dateOfPruning;
          const maturityDays = normalizeMaturityDays(body.updatePlot.maturityDays);
          const harvestDate =
            body.updatePlot.dateOfHarvest?.trim() ||
            (maturityDays ? addDaysToIsoDateUtc(pruningDate, maturityDays) : '');
          const acreage =
            body.updatePlot.acreage !== undefined
              ? Number(body.updatePlot.acreage) || 0
              : existing.acreage;
          const perAcre =
            body.updatePlot.expectedYieldPerAcreMt !== undefined
              ? Number(body.updatePlot.expectedYieldPerAcreMt) || 0
              : existing.expectedYieldPerAcreMt || 0;
          const computedTotal =
            perAcre > 0 && acreage > 0
              ? Number((acreage * perAcre).toFixed(1))
              : Number(body.updatePlot.expectedYieldMt) || 0;
          farmer.plots[idx] = {
            ...existing,
            ...body.updatePlot,
            acreage,
            dateOfPruning: pruningDate,
            maturityDays,
            dateOfHarvest: harvestDate,
            numberOfPlants: Math.max(
              0,
              Math.round(Number(body.updatePlot.numberOfPlants) || 0)
            ),
            stage: body.updatePlot.stage ?? existing.stage ?? '',
            expectedYieldPerAcreMt: perAcre || undefined,
            expectedYieldMt: computedTotal,
            expectedHarvestYieldMt:
              perAcre > 0 && acreage > 0
                ? computedTotal
                : Number(body.updatePlot.expectedHarvestYieldMt) || computedTotal,
            brixLevel:
              body.updatePlot.brixLevel !== undefined
                ? Number(body.updatePlot.brixLevel) || 0
                : existing.brixLevel,
            exportGrade: normalizeExportGrade(body.updatePlot.exportGrade),
          };
        }
      }

      await saveDb(db);
      void syncWorkspaceToAppsScript(db);
      res.json(farmer);
    }
  );

  // Log Plot-Wise Farmer Visit (Requires Active Day Shift for signed-in user)
  app.post(
    '/api/me/visits',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const db = await ensureDb();
      const user = req.authUser!;
      const activeShift = db.shifts.find(
        (s) => s.status === 'Active' && s.userId === user.id
      );
      if (!activeShift) {
        return res.status(400).json({
          error:
            'Cannot log a farmer visit until Start Day odometer is recorded.',
        });
      }

      const body = req.body as Partial<FarmerVisit>;
      const farmer = db.farmers.find((f) => f.id === body.farmerId);
      if (!farmer || !body.plotsInspected?.length) {
        return res.status(400).json({
          error:
            'Valid farmer and at least one inspected vineyard plot are required.',
        });
      }

      const clientVisitId = sanitizeClientId(body.id, 'vis');
      if (clientVisitId) {
        const existingVisit = db.visits.find((v) => v.id === clientVisitId);
        if (existingVisit) {
          if (
            body.checkOutTime &&
            existingVisit.status === 'In Progress'
          ) {
            existingVisit.checkOutTime = body.checkOutTime;
            existingVisit.status = 'Completed';
          }
          if (typeof body.notes === 'string' && body.notes.trim()) {
            existingVisit.notes = body.notes.trim();
          }
          await saveDb(db);
          const workspace = buildWorkspaceResponse(db, user);
          return res.status(200).json({
            visit: existingVisit,
            farmer,
            profile: workspace.profile,
          });
        }
      }

      const nowIso = new Date().toISOString();
      const isInProgress =
        body.status === 'In Progress' || body.checkOutTime === null;
      const visit: FarmerVisit = {
        id: clientVisitId || `vis-${Date.now()}`,
        userId: user.id,
        officerName: user.name,
        farmerId: farmer.id,
        farmerName: farmer.farmerName,
        farmerMobile: farmer.mobile,
        village: farmer.village,
        visitType: body.visitType || 'Deal Finalization / Negotiation',
        checkInTime: body.checkInTime || nowIso,
        checkOutTime: isInProgress ? null : body.checkOutTime || nowIso,
        status: isInProgress ? 'In Progress' : 'Completed',
        gpsLocation: body.gpsLocation || farmer.gpsLocation,
        plotsInspected: body.plotsInspected.map((p) => {
          const maturityDays = normalizeMaturityDays(p.maturityDays);
          const harvestDate =
            p.dateOfHarvest?.trim() ||
            (maturityDays && p.dateOfPruning
              ? addDaysToIsoDateUtc(p.dateOfPruning, maturityDays)
              : '');
          return {
            ...p,
            maturityDays,
            dateOfHarvest: harvestDate,
            expectedHarvestYieldMt: Number(p.expectedHarvestYieldMt) || 0,
            brixLevel: Number(p.brixLevel) || 0,
            exportGrade: normalizeExportGrade(p.exportGrade),
          };
        }),
        notes: body.notes?.trim() || '',
        photoDataUrl:
          typeof body.photoDataUrl === 'string' && body.photoDataUrl
            ? body.photoDataUrl
            : undefined,
        photoFileName:
          typeof body.photoFileName === 'string' && body.photoFileName
            ? body.photoFileName
            : undefined,
      };

      for (const snap of visit.plotsInspected) {
        const plot = farmer.plots.find((p) => p.id === snap.plotId);
        if (plot) {
          plot.dateOfPruning = snap.dateOfPruning || plot.dateOfPruning;
          if (snap.maturityDays) plot.maturityDays = snap.maturityDays;
          plot.dateOfHarvest = snap.dateOfHarvest || plot.dateOfHarvest;
          if (snap.stage) plot.stage = snap.stage;
          if (snap.expectedHarvestYieldMt > 0) {
            plot.expectedHarvestYieldMt = snap.expectedHarvestYieldMt;
          }
          if (snap.brixLevel > 0) plot.brixLevel = snap.brixLevel;
          plot.exportGrade = snap.exportGrade;
        }
      }

      db.lastLocation = {
        lat: visit.gpsLocation.lat,
        lng: visit.gpsLocation.lng,
        updatedAt: nowIso,
        speedKmh: 0,
      };
      db.routeTrail.push({
        lat: visit.gpsLocation.lat,
        lng: visit.gpsLocation.lng,
        timestamp: nowIso,
        label: `Farmer Visit · ${farmer.farmerName} (${visit.plotsInspected
          .map((p) => p.plotCode)
          .join(', ')}) · ${user.name}`,
      });

      db.visits.unshift(visit);
      await saveDb(db);
      void syncWorkspaceToAppsScript(db);
      const workspace = buildWorkspaceResponse(db, user);
      res.status(201).json({visit, farmer, profile: workspace.profile});
    }
  );

  // Punch Out an In-Progress Farmer Visit
  app.patch(
    '/api/me/visits/:id/punch-out',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const db = await ensureDb();
      const user = req.authUser!;
      const visit = db.visits.find((v) => v.id === req.params.id);
      if (!visit) {
        return res.status(404).json({error: 'Visit not found.'});
      }
      if (visit.userId && visit.userId !== user.id && user.role !== 'Admin') {
        return res
          .status(403)
          .json({error: 'You can only punch out your own visits.'});
      }

      const body = (req.body || {}) as {
        checkOutTime?: string;
        gpsLocation?: {lat: number; lng: number};
        notes?: string;
        photoDataUrl?: string;
        photoFileName?: string;
        plotsInspected?: FarmerVisit['plotsInspected'];
      };
      const outIso = body.checkOutTime || new Date().toISOString();
      visit.checkOutTime = outIso;
      visit.status = 'Completed';
      if (typeof body.notes === 'string') {
        visit.notes = body.notes.trim();
      }
      if (body.photoDataUrl !== undefined) {
        visit.photoDataUrl =
          typeof body.photoDataUrl === 'string' && body.photoDataUrl
            ? body.photoDataUrl
            : undefined;
      }
      if (body.photoFileName !== undefined) {
        visit.photoFileName =
          typeof body.photoFileName === 'string' && body.photoFileName
            ? body.photoFileName
            : undefined;
      }

      let updatedFarmer: Farmer | undefined;
      if (Array.isArray(body.plotsInspected) && body.plotsInspected.length > 0) {
        visit.plotsInspected = body.plotsInspected.map((p) => {
          const maturityDays = normalizeMaturityDays(p.maturityDays);
          const harvestDate =
            p.dateOfHarvest?.trim() ||
            (maturityDays && p.dateOfPruning
              ? addDaysToIsoDateUtc(p.dateOfPruning, maturityDays)
              : '');
          return {
            ...p,
            maturityDays,
            dateOfHarvest: harvestDate,
            expectedHarvestYieldMt: Number(p.expectedHarvestYieldMt) || 0,
            brixLevel: Number(p.brixLevel) || 0,
            exportGrade: normalizeExportGrade(p.exportGrade),
          };
        });
        const farmer = db.farmers.find((f) => f.id === visit.farmerId);
        if (farmer) {
          for (const snap of visit.plotsInspected) {
            const plot = farmer.plots.find((p) => p.id === snap.plotId);
            if (plot) {
              plot.dateOfPruning = snap.dateOfPruning || plot.dateOfPruning;
              if (snap.maturityDays) plot.maturityDays = snap.maturityDays;
              plot.dateOfHarvest = snap.dateOfHarvest || plot.dateOfHarvest;
              if (snap.stage) plot.stage = snap.stage;
              if (snap.expectedHarvestYieldMt > 0) {
                plot.expectedHarvestYieldMt = snap.expectedHarvestYieldMt;
              }
              if (snap.brixLevel > 0) plot.brixLevel = snap.brixLevel;
              plot.exportGrade = snap.exportGrade;
            }
          }
          updatedFarmer = farmer;
        }
      }

      const loc = body.gpsLocation || visit.gpsLocation;
      visit.gpsLocation = loc;
      db.lastLocation = {
        lat: loc.lat,
        lng: loc.lng,
        updatedAt: outIso,
        speedKmh: 0,
      };
      db.routeTrail.push({
        lat: loc.lat,
        lng: loc.lng,
        timestamp: outIso,
        label: `Punch Out · ${visit.farmerName} · ${user.name}`,
      });

      await saveDb(db);
      void syncWorkspaceToAppsScript(db);
      const workspace = buildWorkspaceResponse(db, user);
      res.json({visit, farmer: updatedFarmer, profile: workspace.profile});
    }
  );

  // Field Expenses with Bill Photo
  const ALLOWED_EXPENSE_CATEGORIES = new Set([
    'Food Allowance',
    'Petrol Allowance',
    'Other',
  ]);

  app.post(
    '/api/me/expenses',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const db = await ensureDb();
      const user = req.authUser!;
      const body = req.body as Partial<FieldExpense>;
      if (
        !body.category ||
        !ALLOWED_EXPENSE_CATEGORIES.has(body.category) ||
        !body.amountInr ||
        Number(body.amountInr) <= 0
      ) {
        return res
          .status(400)
          .json({error: 'Valid expense category and positive amount are required.'});
      }

      const expense: FieldExpense = {
        id: `exp-${Date.now()}`,
        userId: user.id,
        officerName: user.name,
        date: body.date || new Date().toISOString().slice(0, 10),
        category: body.category,
        amountInr: Math.round(Number(body.amountInr)),
        distanceKm: body.distanceKm ? Number(body.distanceKm) : undefined,
        ratePerKm: body.ratePerKm ? Number(body.ratePerKm) : undefined,
        billPhotoDataUrl: body.billPhotoDataUrl,
        billFileName: body.billFileName,
        notes: body.notes?.trim() || '',
        status: 'Submitted',
        createdAt: new Date().toISOString(),
      };

      db.expenses.unshift(expense);
      await saveDb(db);
      void syncWorkspaceToAppsScript(db);
      res.status(201).json(expense);
    }
  );

  app.delete(
    '/api/me/expenses/:id',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const db = await ensureDb();
      const user = req.authUser!;
      const existing = db.expenses.find((e) => e.id === req.params.id);
      if (!existing) {
        return res.status(404).json({error: 'Expense not found.'});
      }
      if (user.role !== 'Admin' && existing.userId !== user.id) {
        return res
          .status(403)
          .json({error: 'You can only delete your own expense entries.'});
      }
      db.expenses = db.expenses.filter((e) => e.id !== req.params.id);
      await saveDb(db);
      void syncWorkspaceToAppsScript(db);
      res.json({ok: true});
    }
  );

  // Admin-only: Google Apps Script Webhook configuration
  app.post(
    '/api/me/sheet-webhook',
    requireAuth,
    requireAdmin,
    async (req, res) => {
      const db = await ensureDb();
      const {appsScriptUrl} = req.body as {appsScriptUrl?: string};
      const trimmed = (appsScriptUrl || '').trim();

      if (trimmed && !isAllowedAppsScriptUrl(trimmed)) {
        return res.status(400).json({
          error:
            'Enter a valid HTTPS Google Apps Script Web App URL (https://script.google.com/...).',
        });
      }

      db.sheetWebhookConfig = {
        ...db.sheetWebhookConfig,
        appsScriptUrl: trimmed,
        lastAutoSyncAt: db.sheetWebhookConfig?.lastAutoSyncAt || null,
        lastSyncStatus: 'Idle',
        lastError: undefined,
      };
      await saveDb(db);

      if (trimmed) {
        void syncUsersFromGoogleSheet(db, {force: true, overrideUrl: trimmed});
        void syncWorkspaceToAppsScript(db, trimmed);
      }

      res.json({sheetWebhookConfig: db.sheetWebhookConfig});
    }
  );

  app.post(
    '/api/me/sheet-webhook/sync-all',
    requireAuth,
    requireAdmin,
    async (req, res) => {
      const db = await ensureDb();
      const {appsScriptUrl} = req.body as {appsScriptUrl?: string};
      const trimmed = (
        appsScriptUrl ||
        db.sheetWebhookConfig?.appsScriptUrl ||
        ''
      ).trim();

      if (!trimmed || !isAllowedAppsScriptUrl(trimmed)) {
        return res.status(400).json({
          error:
            'Enter a valid HTTPS Google Apps Script Web App URL (https://script.google.com/...).',
        });
      }

      db.sheetWebhookConfig = {
        ...db.sheetWebhookConfig,
        appsScriptUrl: trimmed,
        lastAutoSyncAt: db.sheetWebhookConfig?.lastAutoSyncAt || null,
        lastSyncStatus: 'Idle',
      };
      await saveDb(db);

      const [result] = await Promise.all([
        syncWorkspaceToAppsScript(db, trimmed),
        syncUsersFromGoogleSheet(db, {force: true, overrideUrl: trimmed}),
      ]);
      if (!result.ok) {
        return res.status(502).json({
          error:
            result.error || 'Failed to sync with Google Apps Script Web App.',
          sheetWebhookConfig: db.sheetWebhookConfig,
        });
      }

      res.json({
        sheetWebhookConfig: db.sheetWebhookConfig,
        users: db.users.map(sanitizeUser),
      });
    }
  );

  // Admin-only: Pull latest Users (Name, Phone Number, Password, Role) from Google Sheet
  app.post(
    '/api/admin/users/sync-sheet',
    requireAuth,
    requireAdmin,
    async (_req, res) => {
      const db = await ensureDb();
      const result = await syncUsersFromGoogleSheet(db, {force: true});
      if (!result.ok) {
        return res.status(502).json({
          error: result.error || 'Unable to sync Users tab from Google Sheets.',
          sheetWebhookConfig: db.sheetWebhookConfig,
        });
      }
      res.json({
        syncedCount: result.count || 0,
        users: db.users.map(sanitizeUser),
        sheetWebhookConfig: db.sheetWebhookConfig,
      });
    }
  );

  // Admin-only: Team User Management
  app.post(
    '/api/admin/users',
    requireAuth,
    requireAdmin,
    async (req, res) => {
      const db = await ensureDb();
      const {name, mobile, email, role, zone, petrolRatePerKm, password} =
        req.body as {
          name?: string;
          mobile?: string;
          email?: string;
          role?: UserRole;
          zone?: string;
          petrolRatePerKm?: number;
          password?: string;
        };

      const cleanName = typeof name === 'string' ? name.trim() : '';
      const cleanMobile = typeof mobile === 'string' ? mobile.trim() : '';
      if (!cleanName || !cleanMobile) {
        return res
          .status(400)
          .json({error: 'Name and mobile number are required.'});
      }

      if (findUserByIdentifier(db.users, cleanMobile)) {
        return res
          .status(400)
          .json({error: 'A user with this mobile number already exists.'});
      }

      const rawPassword =
        typeof password === 'string' && password.trim().length >= 6
          ? password.trim()
          : generateTemporaryPassword(10);
      const hashed = hashPassword(rawPassword);

      const newUser: StoredUser = {
        id: `usr-${Date.now()}`,
        name: cleanName,
        mobile: cleanMobile,
        email: typeof email === 'string' && email.trim() ? email.trim() : undefined,
        role: role === 'Admin' ? 'Admin' : 'Field Executive',
        zone: typeof zone === 'string' && zone.trim() ? zone.trim() : 'Nashik Field Cluster',
        petrolRatePerKm:
          typeof petrolRatePerKm === 'number' && petrolRatePerKm > 0
            ? petrolRatePerKm
            : 4.5,
        active: true,
        hasPassword: true,
        passwordHash: hashed.hash,
        passwordSalt: hashed.salt,
        createdAt: new Date().toISOString().slice(0, 10),
      };

      db.users.push(newUser);
      await saveDb(db);
      void syncWorkspaceToAppsScript(db);
      res.status(201).json({
        user: sanitizeUser(newUser),
        users: db.users.map(sanitizeUser),
        generatedCredential: {
          userId: newUser.id,
          name: newUser.name,
          loginId: newUser.email || newUser.mobile,
          role: newUser.role,
          temporaryPassword: rawPassword,
        } satisfies GeneratedCredential,
      });
    }
  );

  app.post(
    '/api/admin/users/:id/reset-password',
    requireAuth,
    requireAdmin,
    async (req, res) => {
      const db = await ensureDb();
      const target = db.users.find((u) => u.id === req.params.id);
      if (!target) {
        return res.status(404).json({error: 'User not found.'});
      }

      const {password} = req.body as {password?: string};
      const nextPassword =
        typeof password === 'string' && password.trim().length >= 6
          ? password.trim()
          : generateTemporaryPassword(10);

      const hashed = hashPassword(nextPassword);
      target.passwordHash = hashed.hash;
      target.passwordSalt = hashed.salt;
      target.hasPassword = true;

      await saveDb(db);
      void syncWorkspaceToAppsScript(db);
      res.json({
        user: sanitizeUser(target),
        users: db.users.map(sanitizeUser),
        generatedCredential: {
          userId: target.id,
          name: target.name,
          loginId: target.email || target.mobile,
          role: target.role,
          temporaryPassword: nextPassword,
        } satisfies GeneratedCredential,
      });
    }
  );

  app.patch(
    '/api/admin/users/:id',
    requireAuth,
    requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      const db = await ensureDb();
      const target = db.users.find((u) => u.id === req.params.id);
      if (!target) {
        return res.status(404).json({error: 'User not found.'});
      }

      const {name, mobile, zone, role, active, petrolRatePerKm} = req.body as {
        name?: string;
        mobile?: string;
        zone?: string;
        role?: UserRole;
        active?: boolean;
        petrolRatePerKm?: number;
      };

      if (typeof name === 'string' && name.trim()) target.name = name.trim();
      if (typeof mobile === 'string' && mobile.trim()) target.mobile = mobile.trim();
      if (typeof zone === 'string' && zone.trim()) target.zone = zone.trim();
      if (typeof petrolRatePerKm === 'number' && petrolRatePerKm > 0) {
        target.petrolRatePerKm = petrolRatePerKm;
      }
      if (target.id !== req.authUser!.id) {
        if (role === 'Admin' || role === 'Field Executive') target.role = role;
        if (typeof active === 'boolean') target.active = active;
      }

      await saveDb(db);
      void syncWorkspaceToAppsScript(db);
      res.json({users: db.users.map(sanitizeUser)});
    }
  );

  app.delete(
    '/api/admin/users/:id',
    requireAuth,
    requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      const db = await ensureDb();
      if (req.params.id === req.authUser!.id) {
        return res.status(400).json({error: 'You cannot delete your own account.'});
      }
      const exists = db.users.some((u) => u.id === req.params.id);
      if (!exists) {
        return res.status(404).json({error: 'User not found.'});
      }
      db.users = db.users.filter((u) => u.id !== req.params.id);
      await saveDb(db);
      void syncWorkspaceToAppsScript(db);
      res.json({users: db.users.map(sanitizeUser)});
    }
  );

  // Admin-only: Clear all operational records while keeping user accounts
  app.post(
    '/api/admin/clear-data',
    requireAuth,
    requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      const db = await ensureDb();
      db.shifts = [];
      db.farmers = [];
      db.visits = [];
      db.expenses = [];
      db.routeTrail = [];
      await saveDb(db);
      void syncWorkspaceToAppsScript(db);
      res.json(buildWorkspaceResponse(db, req.authUser!));
    }
  );

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true, hmr: false, ws: false},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`VitiForce field app listening on http://0.0.0.0:${port}`);
  });
}

createApp();
