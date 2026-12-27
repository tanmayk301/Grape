import express, {type NextFunction, type Request, type Response} from 'express';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import dotenv from 'dotenv';
import {getApp, getApps, initializeApp} from 'firebase-admin/app';
import {getFirestore, type Firestore} from 'firebase-admin/firestore';
import type {
  ActiveStaffShiftSummary,
  DayShiftRecord,
  ExportGrade,
  Farmer,
  FarmerVisit,
  FieldExpense,
  FieldOfficerProfile,
  GeneratedCredential,
  LatLng,
  OdometerAdjustment,
  OlderRecords,
  RouteBreadcrumb,
  SheetWebhookConfig,
  UserAccount,
  UserFieldWorkspace,
  UserRole,
  VineyardPlot,
} from './src/types/fieldForce.ts';
import {EXPORT_GRADE_OPTIONS} from './src/types/fieldForce.ts';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isProd = process.env.NODE_ENV === 'production';

// ---------------------------------------------------------------------------
// Secrets (never hardcoded, never logged, never exposed to browsers)
// ---------------------------------------------------------------------------
const ENV_SESSION_SECRET = (process.env.SESSION_SECRET || '').trim();
if (isProd && !ENV_SESSION_SECRET) {
  console.error(
    'FATAL: SESSION_SECRET environment variable is required in production. Refusing to start.'
  );
  process.exit(1);
}
if (!ENV_SESSION_SECRET) {
  console.warn(
    'WARNING: SESSION_SECRET is not set. Using an ephemeral in-memory secret for development; restarting the server will end active sessions.'
  );
}
const SESSION_SECRET =
  ENV_SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const ENV_ADMIN_PASSWORD = (process.env.ADMIN_PASSWORD || '').trim();
const ENV_SHEET_SYNC_SECRET = (process.env.SHEET_SYNC_SECRET || '').trim();

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes
const USERS_SYNC_COOLDOWN_MS = 20_000;
const USERS_LOGIN_RETRY_COOLDOWN_MS = 5_000;
const MAX_PHOTO_DATA_URL_LENGTH = 850_000; // Keep every Firestore photo doc < 1 MB
const HIGH_ODOMETER_DISTANCE_KM = 300;
const INDIA_TZ = 'Asia/Kolkata';

// The app opens with this many recent days; older records load on request.
const RECENT_DAYS = 40;
const OLDER_PAGE_DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

const SHEET_BATCH_RECORDS = 40;
const SHEET_BATCH_PHOTOS = 8;
const SHEET_SYNC_TIMEOUT_MS = 90_000;
const SHEET_RETRY_MIN_MS = 60_000;
const SHEET_RETRY_MAX_MS = 60 * 60_000;

const MAIN_ADMIN_ID = 'usr-admin';
const STRICT_APPS_SCRIPT_URL_RE =
  /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;

let lastUsersFetchAttemptMs = 0;
let prepareDatabasePromise: Promise<void> | null = null;

// ---------------------------------------------------------------------------
// Firebase Admin SDK (server-only Firestore access; rules deny all clients)
// ---------------------------------------------------------------------------
interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  const cfgPath = path.join(__dirname, 'firebase-applet-config.json');
  const raw = fsSync.readFileSync(cfgPath, 'utf-8');
  return JSON.parse(raw) as FirebaseAppletConfig;
}

const firebaseConfig = loadFirebaseConfig();
if (!firebaseConfig.projectId) {
  console.error('FATAL: firebase-applet-config.json is missing projectId.');
  process.exit(1);
}

const firebaseApp = getApps().length
  ? getApp()
  : initializeApp({projectId: firebaseConfig.projectId});

const db: Firestore =
  firebaseConfig.firestoreDatabaseId &&
  firebaseConfig.firestoreDatabaseId !== '(default)'
    ? getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId)
    : getFirestore(firebaseApp);

try {
  db.settings({ignoreUndefinedProperties: true});
} catch {
  // settings() may only be called once before first read/write
}

const COL = {
  users: () => db.collection('users'),
  shifts: () => db.collection('shifts'),
  farmers: () => db.collection('farmers'),
  visits: () => db.collection('visits'),
  expenses: () => db.collection('expenses'),
  routePoints: () => db.collection('routePoints'),
  photos: () => db.collection('photos'),
  settings: () => db.collection('settings'),
  sessions: () => db.collection('sessions'),
  loginLockouts: () => db.collection('loginLockouts'),
  deletedExpenses: () => db.collection('deletedExpenses'),
};

const WEBHOOK_SETTINGS_DOC_ID = 'sheetWebhookConfig';
const RECORD_FIELDS_SENTINEL_DOC_ID = 'record_fields_v1';
const FARMERS_REVISION_DOC_ID = 'farmersRevision';

// ---------------------------------------------------------------------------
// Internal Types
// ---------------------------------------------------------------------------
interface StoredUser extends UserAccount {
  passwordHash?: string;
  passwordSalt?: string;
  tokenVersion?: number;
}

interface StoredPhotoDoc {
  id: string;
  ownerUserId: string;
  recordType: 'shift_start' | 'shift_end' | 'visit' | 'expense';
  recordId: string;
  fileName?: string;
  dataUrl: string;
  driveLink?: string;
  createdAt: string;
}

interface StoredSessionDoc {
  id: string;
  userId: string;
  tokenVersion: number;
  createdAt: string;
  expiresAt: string;
  revoked: boolean;
}

interface StoredLockoutDoc {
  key: string;
  failedAttempts: number;
  lockedUntilMs: number;
  updatedAt: string;
}

interface AuthenticatedRequest extends Request {
  authUser?: StoredUser;
  authSessionId?: string;
}

// ---------------------------------------------------------------------------
// Helpers: Error classification, IST dates, GPS, crypto, validation
// ---------------------------------------------------------------------------
function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as {code?: unknown; message?: unknown};
  if (e.code === 7 || e.code === 'permission-denied') return true;
  const msg = String(e.message || '');
  return msg.includes('PERMISSION_DENIED') || msg.includes('Missing or insufficient permissions');
}

function isAlreadyExistsError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as {code?: unknown; message?: unknown};
  if (e.code === 6 || e.code === 'already-exists') return true;
  const msg = String(e.message || '');
  return msg.includes('ALREADY_EXISTS') || msg.includes('Document already exists');
}

function sendDatabaseError(res: Response, err: unknown, fallback = 'Database is unavailable.') {
  if (isPermissionDeniedError(err)) {
    return res.status(503).json({
      code: 'PERMISSION_DENIED',
      error:
        'Database access denied (PERMISSION_DENIED). Please grant the Cloud Datastore User role (roles/datastore.user) to the server service account in Google Cloud IAM.',
    });
  }
  const msg = err instanceof Error ? err.message : fallback;
  console.error('[Firestore Error]', msg);
  return res.status(503).json({
    code: 'FIRESTORE_UNAVAILABLE',
    error: `Unable to reach database. Please try again. (${msg})`,
  });
}

function getIstDateString(value?: Date | string | null): string {
  const date = value ? (value instanceof Date ? value : new Date(value)) : new Date();
  if (Number.isNaN(date.getTime())) return getIstDateString(new Date());
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: INDIA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value || '1970';
  const month = parts.find((p) => p.type === 'month')?.value || '01';
  const day = parts.find((p) => p.type === 'day')?.value || '01';
  return `${year}-${month}-${day}`;
}

function normalizeActionTimestamp(raw?: unknown): string {
  if (typeof raw === 'string' && raw.trim()) {
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) {
      // Guard against absurd future clocks (> 24h ahead)
      if (d.getTime() <= Date.now() + 24 * 60 * 60 * 1000) {
        return d.toISOString();
      }
    }
  }
  return new Date().toISOString();
}

function normalizeIsoDateOnly(raw?: unknown, fallbackIso?: string): string {
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    return raw.trim();
  }
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) return getIstDateString(parsed);
  }
  return fallbackIso ? getIstDateString(fallbackIso) : getIstDateString();
}

function normalizeGps(raw?: unknown): LatLng | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as {lat?: unknown; lng?: unknown; accuracy?: unknown};
  const lat = Number(obj.lat);
  const lng = Number(obj.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (lat === 0 && lng === 0) return null;
  const accuracyNum = Number(obj.accuracy);
  const accuracy =
    obj.accuracy !== undefined &&
    obj.accuracy !== null &&
    Number.isFinite(accuracyNum) &&
    accuracyNum > 0
      ? Math.round(accuracyNum)
      : undefined;
  return accuracy !== undefined
    ? {lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), accuracy}
    : {lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6))};
}

function normalizeExportGrade(raw?: unknown): ExportGrade {
  const s = String(raw || '').trim();
  const offered = EXPORT_GRADE_OPTIONS.find((g) => g === s);
  if (offered) return offered;
  // No longer offered, but kept on older records.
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

function lockoutKeyForIdentifier(rawIdentifier: string): string {
  const norm = normalizeLoginIdentifier(rawIdentifier);
  const digits = normalizeDigits(rawIdentifier);
  const canonical = digits.length >= 10 ? `phone:${digits.slice(-10)}` : `id:${norm}`;
  return crypto.createHash('sha256').update(canonical).digest('hex');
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

function sanitizeClientId(raw: unknown, prefix: string): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed.startsWith(`${prefix}-`)) return undefined;
  if (!/^[a-zA-Z0-9_-]{4,80}$/.test(trimmed)) return undefined;
  return trimmed;
}

function makeServerId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}`;
}

function isAllowedAppsScriptUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  return STRICT_APPS_SCRIPT_URL_RE.test(trimmed);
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

// Only the main Admin signs in with ADMIN_PASSWORD. Other Admins use their own password.
function isMainAdmin(user?: StoredUser | null): boolean {
  return user?.id === MAIN_ADMIN_ID;
}

function sanitizeUser(user: StoredUser): UserAccount {
  const isEnvAdmin =
    isMainAdmin(user) && Boolean(ENV_ADMIN_PASSWORD);
  return {
    id: user.id,
    name: user.name,
    mobile: user.mobile,
    email: user.email,
    role: user.role,
    jobTitle: user.jobTitle || undefined,
    zone: user.zone,
    petrolRatePerKm: Number(user.petrolRatePerKm) || 4.5,
    active: Boolean(user.active),
    hasPassword: Boolean(user.passwordHash && user.passwordSalt) || isEnvAdmin,
    source: user.source || 'local',
    createdAt: user.createdAt,
  };
}

function signSessionToken(
  user: StoredUser,
  sessionId: string
): string {
  const payload = Buffer.from(
    JSON.stringify({
      sid: sessionId,
      sub: user.id,
      ver: user.tokenVersion || 1,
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

function verifySessionToken(
  token: string
): {sid: string; sub: string; ver: number; role: UserRole} | null {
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
    ) as {sid?: string; sub?: string; ver?: number; role?: UserRole; exp?: number};
    if (!decoded.sid || !decoded.sub || !decoded.role || !decoded.exp) return null;
    if (Date.now() > decoded.exp) return null;
    return {
      sid: decoded.sid,
      sub: decoded.sub,
      ver: typeof decoded.ver === 'number' ? decoded.ver : 1,
      role: decoded.role,
    };
  } catch {
    return null;
  }
}

async function createSessionForUser(user: StoredUser): Promise<string> {
  const sid = `ses-${crypto.randomBytes(16).toString('hex')}`;
  const now = Date.now();
  const doc: StoredSessionDoc = {
    id: sid,
    userId: user.id,
    tokenVersion: user.tokenVersion || 1,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + SESSION_TTL_MS).toISOString(),
    revoked: false,
  };
  await COL.sessions().doc(sid).set(doc);
  return signSessionToken(user, sid);
}

async function revokeAllUserSessions(userId: string): Promise<void> {
  const snap = await COL.sessions().where('userId', '==', userId).get();
  if (snap.empty) return;
  let batch = db.batch();
  let count = 0;
  for (const doc of snap.docs) {
    batch.update(doc.ref, {revoked: true});
    count++;
    if (count >= 400) {
      await batch.commit();
      batch = db.batch();
      count = 0;
    }
  }
  if (count > 0) await batch.commit();
}

function validatePhotoDataUrl(raw?: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    throw new Error('Only JPEG, PNG, or WebP images are allowed.');
  }
  if (trimmed.length > MAX_PHOTO_DATA_URL_LENGTH) {
    throw new Error('Photograph is too large. Please capture a smaller image (under ~600 KB).');
  }
  return trimmed;
}

interface PhotoParams {
  photoId: string;
  ownerUserId: string;
  recordType: StoredPhotoDoc['recordType'];
  recordId: string;
  dataUrl: string;
  fileName?: string;
}

function makePhotoDocument(params: PhotoParams): StoredPhotoDoc {
  return {
    id: params.photoId,
    ownerUserId: params.ownerUserId,
    recordType: params.recordType,
    recordId: params.recordId,
    fileName: params.fileName ? String(params.fileName).slice(0, 180) : undefined,
    dataUrl: params.dataUrl,
    createdAt: new Date().toISOString(),
  };
}

async function savePhotoDocument(params: PhotoParams): Promise<string> {
  await COL.photos().doc(params.photoId).set(makePhotoDocument(params));
  return params.photoId;
}

/**
 * Server-only fields kept on operational records:
 * - ownerTime:    "<userId>|<ISO time>", lets one staff member's recent records be
 *                 read with a single-field range query (no composite index needed)
 * - openSince:    record time while it is still open (active shift, visit in
 *                 progress, undecided claim), otherwise null
 * - sheetPending: true until the Google Sheet has confirmed this version
 * - farmerRev:    revision number used by the farmer cache
 */
interface InternalRecordFields {
  ownerTime?: string;
  openSince?: string | null;
  sheetPending?: boolean;
  farmerRev?: number;
}

function stripInternalFields<T extends object>(record: T): T {
  const {
    ownerTime: _ownerTime,
    openSince: _openSince,
    sheetPending: _sheetPending,
    farmerRev: _farmerRev,
    ...rest
  } = record as T & InternalRecordFields;
  return rest as unknown as T;
}

function makeOwnerTime(userId: string | undefined, isoTime: string): string {
  return `${userId || 'unknown'}|${isoTime}`;
}

function stripShiftForClient(s: DayShiftRecord): DayShiftRecord {
  const {startPhotoDataUrl: _a, endPhotoDataUrl: _b, ...rest} = stripInternalFields(s);
  return rest;
}

function stripVisitForClient(v: FarmerVisit): FarmerVisit {
  const {photoDataUrl: _a, ...rest} = stripInternalFields(v);
  return rest;
}

function stripExpenseForClient(e: FieldExpense): FieldExpense {
  const {billPhotoDataUrl: _a, ...rest} = stripInternalFields(e);
  return rest;
}

function findUserByIdentifier(
  users: StoredUser[],
  rawIdentifier: string
): StoredUser | undefined {
  const norm = normalizeLoginIdentifier(rawIdentifier);
  const digits = normalizeDigits(rawIdentifier);
  const last10 = digits.length >= 10 ? digits.slice(-10) : '';

  // "admin" always means the main Admin account, never another Admin
  if (norm === 'admin') return users.find((u) => u.id === MAIN_ADMIN_ID);

  return users.find((u) => {
    if (u.email && normalizeLoginIdentifier(u.email) === norm) return true;
    if (u.mobile && normalizeLoginIdentifier(u.mobile) === norm) return true;
    if (last10 && u.mobile) {
      const userDigits = normalizeDigits(u.mobile);
      const userLast10 = userDigits.length >= 10 ? userDigits.slice(-10) : '';
      if (userLast10 && userLast10 === last10) return true;
    }
    return false;
  });
}

// ---------------------------------------------------------------------------
// One-time database preparation: adds the server-only fields to older records
// ---------------------------------------------------------------------------
async function createIfNotExists(
  ref: FirebaseFirestore.DocumentReference,
  data: Record<string, unknown>
): Promise<void> {
  try {
    await ref.create(data);
  } catch (err) {
    if (!isAlreadyExistsError(err)) throw err;
  }
}

async function updateIfExists(
  ref: FirebaseFirestore.DocumentReference,
  data: Record<string, unknown>
): Promise<void> {
  try {
    await ref.update(data);
  } catch (err) {
    if ((err as {code?: unknown})?.code !== 5) throw err; // NOT_FOUND
  }
}

/** Runs many small merges in Firestore batches. */
async function mergeInBatches(
  updates: {ref: FirebaseFirestore.DocumentReference; data: Record<string, unknown>}[]
): Promise<void> {
  for (let i = 0; i < updates.length; i += 400) {
    const batch = db.batch();
    for (const u of updates.slice(i, i + 400)) batch.set(u.ref, u.data, {merge: true});
    await batch.commit();
  }
}

function prepareDatabaseOnce(): Promise<void> {
  if (prepareDatabasePromise) return prepareDatabasePromise;
  prepareDatabasePromise = (async () => {
    const sentinelRef = COL.settings().doc(RECORD_FIELDS_SENTINEL_DOC_ID);
    if ((await sentinelRef.get()).exists) return;

    const [shifts, visits, expenses, routePoints, farmers] = await Promise.all([
      COL.shifts().get(),
      COL.visits().get(),
      COL.expenses().get(),
      COL.routePoints().get(),
      COL.farmers().get(),
    ]);
    const updates: Parameters<typeof mergeInBatches>[0] = [];
    const addFields = (
      doc: FirebaseFirestore.QueryDocumentSnapshot,
      time: string,
      isOpen: boolean
    ) => {
      if (doc.get('ownerTime')) return;
      updates.push({
        ref: doc.ref,
        data: {
          ownerTime: makeOwnerTime(doc.get('userId'), time),
          openSince: isOpen ? time : null,
          sheetPending: true,
        },
      });
    };
    shifts.docs.forEach((d) =>
      addFields(d, d.get('startTime') || '', d.get('status') === 'Active')
    );
    visits.docs.forEach((d) =>
      addFields(d, d.get('checkInTime') || '', d.get('status') === 'In Progress')
    );
    expenses.docs.forEach((d) =>
      addFields(d, d.get('createdAt') || '', d.get('status') === 'Submitted')
    );
    routePoints.docs.forEach((d) => {
      if (d.get('sheetPending') === undefined) {
        updates.push({ref: d.ref, data: {sheetPending: true}});
      }
    });
    const missingRev = farmers.docs.filter((d) => !d.get('farmerRev'));
    const firstRev = Date.now();
    missingRev.forEach((d, idx) =>
      updates.push({ref: d.ref, data: {farmerRev: firstRev + idx, sheetPending: true}})
    );
    if (missingRev.length > 0) {
      updates.push({
        ref: COL.settings().doc(FARMERS_REVISION_DOC_ID),
        data: {rev: firstRev + missingRev.length},
      });
    }
    await mergeInBatches(updates);
    await sentinelRef.set({preparedAt: new Date().toISOString(), updated: updates.length});
  })().catch((err) => {
    prepareDatabasePromise = null;
    throw err;
  });
  return prepareDatabasePromise;
}

// ---------------------------------------------------------------------------
// Firestore Settings & Query Helpers
// ---------------------------------------------------------------------------
async function getWebhookConfig(): Promise<SheetWebhookConfig> {
  const snap = await COL.settings().doc(WEBHOOK_SETTINGS_DOC_ID).get();
  const data = snap.exists ? (snap.data() as Partial<SheetWebhookConfig>) : {};
  const rawUrl = String(data.appsScriptUrl || '').trim();
  let appsScriptUrl = isAllowedAppsScriptUrl(rawUrl) ? rawUrl : '';

  // Clean up any invalid saved URL in Firestore automatically
  if (rawUrl && !appsScriptUrl) {
    await COL.settings()
      .doc(WEBHOOK_SETTINGS_DOC_ID)
      .set(
        {
          key: WEBHOOK_SETTINGS_DOC_ID,
          appsScriptUrl: '',
          lastSyncStatus: 'Error',
          lastError:
            'Cleared invalid Apps Script URL. Enter a URL starting with https://script.google.com/macros/s/ and ending with /exec.',
        },
        {merge: true}
      );
  }

  if (!appsScriptUrl) {
    const envUrl = String(process.env.GOOGLE_APPS_SCRIPT_URL || '').trim();
    if (isAllowedAppsScriptUrl(envUrl)) {
      appsScriptUrl = envUrl;
    }
  }

  return {
    appsScriptUrl,
    lastAutoSyncAt: data.lastAutoSyncAt || null,
    lastSyncStatus: data.lastSyncStatus || 'Idle',
    lastError: data.lastError,
    pendingSheetRetry: Boolean(data.pendingSheetRetry),
    lastUsersSyncAt: data.lastUsersSyncAt || null,
    lastUsersSyncStatus: data.lastUsersSyncStatus || 'Idle',
    lastUsersSyncError: data.lastUsersSyncError,
    usersSyncCount: typeof data.usersSyncCount === 'number' ? data.usersSyncCount : 0,
  };
}

async function updateWebhookConfig(patch: Partial<SheetWebhookConfig>): Promise<SheetWebhookConfig> {
  await COL.settings()
    .doc(WEBHOOK_SETTINGS_DOC_ID)
    .set({key: WEBHOOK_SETTINGS_DOC_ID, ...patch}, {merge: true});
  return getWebhookConfig();
}

async function listAllUsers(): Promise<StoredUser[]> {
  const snap = await COL.users().get();
  return snap.docs.map((d) => d.data() as StoredUser);
}

async function getUserById(userId: string): Promise<StoredUser | null> {
  const snap = await COL.users().doc(userId).get();
  return snap.exists ? (snap.data() as StoredUser) : null;
}

async function saveRoutePoint(params: {
  id: string;
  user: StoredUser;
  gps: LatLng | null;
  timestamp: string;
  label: string;
}): Promise<void> {
  if (!params.gps) return; // Never invent or log empty locations
  const point: RouteBreadcrumb = {
    id: params.id,
    userId: params.user.id,
    officerName: params.user.name,
    lat: params.gps.lat,
    lng: params.gps.lng,
    accuracy: params.gps.accuracy,
    timestamp: params.timestamp,
    label: params.label,
  };
  await createIfNotExists(COL.routePoints().doc(point.id), {
    ...point,
    sheetPending: true,
  });
}

// ---------------------------------------------------------------------------
// Farmers: every phone needs the full list, so it is kept in memory and only
// changed farmers are read. A revision counter keeps several servers in step.
// ---------------------------------------------------------------------------
type StoredFarmer = Farmer & InternalRecordFields;

const farmerCache: {rev: number; epoch: string; byId: Map<string, StoredFarmer>} = {
  rev: -1,
  epoch: '',
  byId: new Map(),
};

async function listFarmers(): Promise<Farmer[]> {
  const counter = await COL.settings().doc(FARMERS_REVISION_DOC_ID).get();
  const latestRev = Number(counter.get('rev')) || 0;
  const epoch = String(counter.get('epoch') || '');

  if (farmerCache.epoch !== epoch) {
    farmerCache.epoch = epoch;
    farmerCache.rev = -1;
    farmerCache.byId = new Map();
  }
  if (latestRev > farmerCache.rev) {
    const target = farmerCache.byId;
    const snap = await COL.farmers().where('farmerRev', '>', farmerCache.rev).get();
    let highest = latestRev;
    for (const d of snap.docs) {
      const farmer = d.data() as StoredFarmer;
      const rev = farmer.farmerRev || 0;
      if (rev >= (target.get(d.id)?.farmerRev || 0)) target.set(d.id, farmer);
      highest = Math.max(highest, rev);
    }
    // Ignore the result if the cache was reset while this query was running
    if (farmerCache.byId === target) {
      farmerCache.rev = Math.max(farmerCache.rev, highest);
    }
  }
  return [...farmerCache.byId.values()]
    .map(stripInternalFields)
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
}

/**
 * Creates or changes one farmer in a transaction and moves the revision counter.
 * `change` receives the stored farmer (or null) and returns the new version, or
 * null to leave it as it is.
 */
async function writeFarmer(
  farmerId: string,
  change: (current: Farmer | null) => Farmer | null
): Promise<Farmer | null> {
  const farmerRef = COL.farmers().doc(farmerId);
  const counterRef = COL.settings().doc(FARMERS_REVISION_DOC_ID);
  return db.runTransaction(async (tx) => {
    const [counterSnap, farmerSnap] = await tx.getAll(counterRef, farmerRef);
    const current = farmerSnap.exists
      ? stripInternalFields(farmerSnap.data() as StoredFarmer)
      : null;
    const next = change(current);
    if (!next) return current;
    const rev = (Number(counterSnap.get('rev')) || 0) + 1;
    tx.set(farmerRef, {...next, farmerRev: rev, sheetPending: true});
    tx.set(counterRef, {rev}, {merge: true});
    return next;
  });
}

/** Copies what was seen during a visit onto the farmer's plots. */
function applyInspectionToFarmer(
  farmerId: string,
  inspected: FarmerVisit['plotsInspected']
): Promise<Farmer | null> {
  return writeFarmer(farmerId, (farmer) => {
    if (!farmer) return null;
    for (const seen of inspected) {
      const plot = farmer.plots.find((p) => p.id === seen.plotId);
      if (!plot) continue;
      plot.dateOfPruning = seen.dateOfPruning || plot.dateOfPruning;
      if (seen.maturityDays) plot.maturityDays = seen.maturityDays;
      plot.dateOfHarvest = seen.dateOfHarvest || plot.dateOfHarvest;
      if (seen.stage) plot.stage = seen.stage;
      if (seen.expectedHarvestYieldMt > 0) {
        plot.expectedHarvestYieldMt = seen.expectedHarvestYieldMt;
      }
      if (seen.brixLevel > 0) plot.brixLevel = seen.brixLevel;
      plot.exportGrade = seen.exportGrade;
    }
    return farmer;
  });
}

// ---------------------------------------------------------------------------
// Workspace: recent records only, plus anything older that is still open
// ---------------------------------------------------------------------------
interface TimedCollection {
  col: FirebaseFirestore.CollectionReference;
  timeField: 'startTime' | 'checkInTime' | 'createdAt';
}

function timedCollections(): [TimedCollection, TimedCollection, TimedCollection] {
  return [
    {col: COL.shifts(), timeField: 'startTime'},
    {col: COL.visits(), timeField: 'checkInTime'},
    {col: COL.expenses(), timeField: 'createdAt'},
  ];
}

/** Records with from <= time < to. Staff queries only ever match their own records. */
function recordsBetween(
  {col, timeField}: TimedCollection,
  user: StoredUser,
  from: string,
  to?: string
): FirebaseFirestore.Query {
  if (user.role === 'Admin') {
    const q = col.where(timeField, '>=', from);
    return to ? q.where(timeField, '<', to) : q;
  }
  return col
    .where('ownerTime', '>=', makeOwnerTime(user.id, from))
    .where('ownerTime', '<', makeOwnerTime(user.id, to || '~'));
}

/** Time of the newest record before `before`, or null when there is none. */
async function findNewestRecordTime(
  user: StoredUser,
  before: string
): Promise<string | null> {
  const times = await Promise.all(
    timedCollections().map(async (c) => {
      const orderField = user.role === 'Admin' ? c.timeField : 'ownerTime';
      const snap = await recordsBetween(c, user, '', before)
        .orderBy(orderField, 'desc')
        .limit(1)
        .get();
      return snap.empty ? '' : String(snap.docs[0].get(c.timeField) || '');
    })
  );
  return times.sort().pop() || null;
}

function toShifts(docs: FirebaseFirestore.QueryDocumentSnapshot[]): DayShiftRecord[] {
  return docs
    .map((d) => stripShiftForClient(d.data() as DayShiftRecord))
    .sort((a, b) => (b.startTime || '').localeCompare(a.startTime || ''));
}

function toVisits(docs: FirebaseFirestore.QueryDocumentSnapshot[]): FarmerVisit[] {
  return docs
    .map((d) => stripVisitForClient(d.data() as FarmerVisit))
    .sort((a, b) => (b.checkInTime || '').localeCompare(a.checkInTime || ''));
}

function toExpenses(docs: FirebaseFirestore.QueryDocumentSnapshot[]): FieldExpense[] {
  return docs
    .map((d) => stripExpenseForClient(d.data() as FieldExpense))
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
}

function buildProfile(user: StoredUser, onShift: boolean): FieldOfficerProfile {
  return {
    id: user.id,
    name: user.name,
    role: user.role,
    jobTitle: user.jobTitle || undefined,
    mobile: user.mobile,
    zone: user.zone,
    status: onShift ? 'In Field' : 'Off Duty',
    petrolRatePerKm: Number(user.petrolRatePerKm) || 4.5,
    currentLocation: null,
    routeTrail: [],
  };
}

async function buildWorkspaceResponse(user: StoredUser): Promise<UserFieldWorkspace> {
  const isAdmin = user.role === 'Admin';
  const loadedSince = new Date(Date.now() - RECENT_DAYS * DAY_MS).toISOString();

  const loadRecords = async (c: TimedCollection) => {
    const [recent, olderOpen] = await Promise.all([
      recordsBetween(c, user, loadedSince).get(),
      c.col.where('openSince', '<', loadedSince).get(),
    ]);
    return [
      ...recent.docs,
      ...olderOpen.docs.filter((d) => isAdmin || d.get('userId') === user.id),
    ];
  };
  const [shiftCol, visitCol, expenseCol] = timedCollections();

  const [shiftDocs, visitDocs, expenseDocs, farmers, newestOlder, usersList, webhookCfg] =
    await Promise.all([
      loadRecords(shiftCol),
      loadRecords(visitCol),
      loadRecords(expenseCol),
      listFarmers(),
      findNewestRecordTime(user, loadedSince),
      isAdmin ? listAllUsers() : Promise.resolve([] as StoredUser[]),
      isAdmin ? getWebhookConfig() : Promise.resolve(undefined),
    ]);

  const shifts = toShifts(shiftDocs);

  // Admin Home odometer shows only Admin's own active shift; list others separately (E1)
  const onShift = shifts.some((s) => s.status === 'Active' && s.userId === user.id);
  const otherActiveShifts: ActiveStaffShiftSummary[] | undefined = isAdmin
    ? shifts
        .filter((s) => s.status === 'Active' && s.userId !== user.id)
        .map((s) => ({
          id: s.id,
          userId: s.userId || '',
          officerName: s.officerName || 'Field Executive',
          date: s.date,
          startTime: s.startTime,
          startKm: s.startKm,
        }))
    : undefined;

  return {
    currentUser: sanitizeUser(user),
    profile: buildProfile(user, onShift),
    shifts,
    otherActiveShifts,
    farmers,
    visits: toVisits(visitDocs),
    expenses: toExpenses(expenseDocs),
    loadedSince,
    hasOlder: newestOlder !== null,
    users: isAdmin ? usersList.map(sanitizeUser) : undefined,
    sheetWebhookConfig: isAdmin ? webhookCfg : undefined,
  };
}

/** One step further back in time, skipping over periods without records. */
async function loadOlderRecords(user: StoredUser, before: string): Promise<OlderRecords> {
  const newest = await findNewestRecordTime(user, before);
  if (!newest) {
    return {shifts: [], visits: [], expenses: [], loadedSince: before, hasOlder: false};
  }
  const newestMs = new Date(newest).getTime();
  const from = Number.isNaN(newestMs)
    ? ''
    : new Date(newestMs - OLDER_PAGE_DAYS * DAY_MS).toISOString();
  const [shifts, visits, expenses] = await Promise.all(
    timedCollections().map((c) => recordsBetween(c, user, from, before).get())
  );
  return {
    shifts: toShifts(shifts.docs),
    visits: toVisits(visits.docs),
    expenses: toExpenses(expenses.docs),
    loadedSince: from,
    hasOlder: from !== '' && (await findNewestRecordTime(user, from)) !== null,
  };
}

// ---------------------------------------------------------------------------
// Login Lockout (5 wrong passwords -> 15 min block in Firestore)
// ---------------------------------------------------------------------------
async function getLockoutStatus(identifier: string): Promise<{
  locked: boolean;
  retryMinutes: number;
  doc: StoredLockoutDoc;
}> {
  const key = lockoutKeyForIdentifier(identifier);
  const snap = await COL.loginLockouts().doc(key).get();
  const now = Date.now();
  if (!snap.exists) {
    return {
      locked: false,
      retryMinutes: 0,
      doc: {key, failedAttempts: 0, lockedUntilMs: 0, updatedAt: new Date(now).toISOString()},
    };
  }
  const doc = snap.data() as StoredLockoutDoc;
  if (doc.lockedUntilMs && doc.lockedUntilMs > now) {
    return {
      locked: true,
      retryMinutes: Math.max(1, Math.ceil((doc.lockedUntilMs - now) / 60_000)),
      doc,
    };
  }
  return {locked: false, retryMinutes: 0, doc};
}

async function recordFailedLogin(identifier: string): Promise<{
  lockedNow: boolean;
  attemptsLeft: number;
}> {
  const key = lockoutKeyForIdentifier(identifier);
  const ref = COL.loginLockouts().doc(key);
  const now = Date.now();

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    let currentAttempts = 0;
    if (snap.exists) {
      const data = snap.data() as StoredLockoutDoc;
      // Reset count if an old lockout has already expired
      if (data.lockedUntilMs && data.lockedUntilMs <= now) {
        currentAttempts = 0;
      } else {
        currentAttempts = Number(data.failedAttempts) || 0;
      }
    }
    const nextAttempts = currentAttempts + 1;
    const lockedNow = nextAttempts >= MAX_FAILED_LOGIN_ATTEMPTS;
    const nextDoc: StoredLockoutDoc = {
      key,
      failedAttempts: nextAttempts,
      lockedUntilMs: lockedNow ? now + LOCKOUT_DURATION_MS : 0,
      updatedAt: new Date(now).toISOString(),
    };
    tx.set(ref, nextDoc);
    return {
      lockedNow,
      attemptsLeft: Math.max(0, MAX_FAILED_LOGIN_ATTEMPTS - nextAttempts),
    };
  });
}

async function clearFailedLogins(identifier: string): Promise<void> {
  const key = lockoutKeyForIdentifier(identifier);
  await COL.loginLockouts().doc(key).delete().catch(() => undefined);
}

// ---------------------------------------------------------------------------
// Secure Google Sheet Sync (F1–F7) — POST body secret only, never URL/browser
// ---------------------------------------------------------------------------
interface SheetUserRow {
  name?: unknown;
  mobile?: unknown;
  phone?: unknown;
  password?: unknown;
  role?: unknown;
  email?: unknown;
  zone?: unknown;
  active?: unknown;
}

async function postToAppsScript(
  targetUrl: string,
  body: Record<string, unknown>,
  timeoutMs = 25_000
): Promise<Record<string, unknown>> {
  if (!isAllowedAppsScriptUrl(targetUrl)) {
    throw new Error(
      'Invalid Apps Script URL. It must start with https://script.google.com/macros/s/ and end with /exec.'
    );
  }
  if (!ENV_SHEET_SYNC_SECRET) {
    throw new Error(
      'SHEET_SYNC_SECRET is not configured in server Secrets.'
    );
  }

  const res = await fetch(targetUrl, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      ...body,
      secret: ENV_SHEET_SYNC_SECRET,
      timestamp: new Date().toISOString(),
    }),
  });

  if (!res.ok) {
    throw new Error(`Apps Script responded with HTTP ${res.status}.`);
  }

  const text = await res.text();
  if (!text || text.trim().startsWith('<')) {
    throw new Error(
      'Apps Script returned HTML instead of JSON. Deploy the updated Code.gs as a New version with access set to Anyone.'
    );
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error('Apps Script returned invalid JSON.');
  }

  if (parsed.ok !== true) {
    throw new Error(
      typeof parsed.error === 'string' && parsed.error
        ? parsed.error
        : 'Apps Script did not confirm ok: true.'
    );
  }

  return parsed;
}

async function syncUsersFromGoogleSheet(options?: {
  force?: boolean;
  minCooldownMs?: number;
  overrideUrl?: string;
}): Promise<{ok: boolean; count?: number; error?: string; skipped?: boolean}> {
  const cfg = await getWebhookConfig();
  const targetUrl = (options?.overrideUrl ?? cfg.appsScriptUrl ?? '').trim();

  if (!targetUrl) {
    return {ok: false, error: 'No Google Apps Script Web App URL configured.'};
  }
  if (!isAllowedAppsScriptUrl(targetUrl)) {
    const errMsg =
      'Apps Script URL must start with https://script.google.com/macros/s/ and end with /exec.';
    await updateWebhookConfig({
      lastUsersSyncStatus: 'Error',
      lastUsersSyncError: errMsg,
    });
    return {ok: false, error: errMsg};
  }
  if (!ENV_SHEET_SYNC_SECRET) {
    const errMsg = 'SHEET_SYNC_SECRET is not configured in server Secrets.';
    await updateWebhookConfig({
      lastUsersSyncStatus: 'Error',
      lastUsersSyncError: errMsg,
    });
    return {ok: false, error: errMsg};
  }

  const nowMs = Date.now();
  const cooldown = options?.minCooldownMs ?? USERS_SYNC_COOLDOWN_MS;
  if (!options?.force && nowMs - lastUsersFetchAttemptMs < cooldown) {
    return {ok: true, skipped: true, count: cfg.usersSyncCount || 0};
  }
  lastUsersFetchAttemptMs = nowMs;

  try {
    const reply = await postToAppsScript(
      targetUrl,
      {action: 'getUsers'},
      12_000
    );
    const sheetUsers = Array.isArray(reply.users)
      ? (reply.users.slice(0, 500) as SheetUserRow[])
      : null;

    if (!sheetUsers) {
      throw new Error('Apps Script did not return a users array.');
    }

    const existingUsers = await listAllUsers();
    const seenIds = new Set<string>();
    const today = getIstDateString();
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
      const requestedAdmin = roleRaw.includes('admin');
      const cleanZone =
        typeof row.zone === 'string' && row.zone.trim()
          ? row.zone.trim()
          : 'All Zones';

      if (!cleanName && !rawPhone && !cleanEmail) continue;
      if (!cleanPassword) continue; // Password managed in Users tab; blank rows cannot sign in

      const activeRaw = String(row.active ?? 'yes').trim().toLowerCase();
      const isRowActive = !(
        activeRaw === 'no' ||
        activeRaw === 'false' ||
        activeRaw === 'inactive' ||
        activeRaw === '0'
      );

      const lookupId = rawPhone || cleanEmail || '';
      const existing =
        (lookupId ? findUserByIdentifier(existingUsers, lookupId) : undefined) ||
        (cleanEmail ? findUserByIdentifier(existingUsers, cleanEmail) : undefined);

      if (existing) {
        // Security Rule F1: A Sheet row must NEVER turn an existing user into an Admin!
        const nextRole: UserRole = existing.role;
        const pwChanged = !verifyPasswordHash(
          cleanPassword,
          existing.passwordHash,
          existing.passwordSalt
        );
        const wasActive = existing.active;

        const updates: Partial<StoredUser> = {
          name: cleanName || existing.name,
          mobile: rawPhone || existing.mobile,
          email: cleanEmail || existing.email,
          role: nextRole,
          zone: existing.zone || cleanZone,
          active: existing.role === 'Admin' ? existing.active : isRowActive,
          source: 'sheet',
          hasPassword: true,
        };

        if (pwChanged) {
          const hashed = hashPassword(cleanPassword);
          updates.passwordHash = hashed.hash;
          updates.passwordSalt = hashed.salt;
          updates.tokenVersion = (existing.tokenVersion || 1) + 1;
        } else if (wasActive && updates.active === false) {
          updates.tokenVersion = (existing.tokenVersion || 1) + 1;
        }

        await COL.users().doc(existing.id).set(updates, {merge: true});
        if (pwChanged || (wasActive && updates.active === false)) {
          await revokeAllUserSessions(existing.id);
        }
        seenIds.add(existing.id);
      } else {
        // New user from Sheet: never auto-grant Admin role via Sheet!
        const digits = normalizeDigits(rawPhone);
        const safeKey = digits
          ? digits.slice(-10)
          : crypto
              .createHash('sha256')
              .update(lookupId || cleanName)
              .digest('hex')
              .slice(0, 10);
        const newId = `usr-sheet-${safeKey}`;
        const hashed = hashPassword(cleanPassword);
        const newUser: StoredUser = {
          id: newId,
          name: cleanName || rawPhone || cleanEmail || 'Field Executive',
          mobile: rawPhone || cleanEmail || '',
          email: cleanEmail,
          role: 'Field Executive',
          zone: requestedAdmin ? 'All Zones' : cleanZone || 'Field Cluster',
          petrolRatePerKm: 4.5,
          active: isRowActive,
          hasPassword: true,
          source: 'sheet',
          passwordHash: hashed.hash,
          passwordSalt: hashed.salt,
          tokenVersion: 1,
          createdAt: today,
        };
        await COL.users().doc(newId).set(newUser);
        existingUsers.push(newUser);
        seenIds.add(newId);
      }
      syncedCount++;
    }

    // Only deactivate removed sheet-synced non-admin users when Sheet returned valid rows
    if (syncedCount > 0) {
      for (const u of existingUsers) {
        if (u.source === 'sheet' && u.role !== 'Admin' && !seenIds.has(u.id) && u.active) {
          await COL.users()
            .doc(u.id)
            .set({active: false, tokenVersion: (u.tokenVersion || 1) + 1}, {merge: true});
          await revokeAllUserSessions(u.id);
        }
      }
    }

    await updateWebhookConfig({
      appsScriptUrl: targetUrl,
      lastUsersSyncAt: new Date().toISOString(),
      lastUsersSyncStatus: 'Synced',
      lastUsersSyncError: '',
      usersSyncCount: syncedCount,
    });
    return {ok: true, count: syncedCount};
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Unable to sync Users tab from Google Sheets.';
    await updateWebhookConfig({
      appsScriptUrl: targetUrl,
      lastUsersSyncStatus: 'Error',
      lastUsersSyncError: msg,
    });
    return {ok: false, error: msg};
  }
}

async function getPhotoPayloadForSync(
  photoId?: string,
  cachedDriveLink?: string
): Promise<{dataUrl?: string; driveLink?: string}> {
  if (cachedDriveLink) {
    return {driveLink: cachedDriveLink};
  }
  if (!photoId) return {};
  const snap = await COL.photos().doc(photoId).get();
  if (!snap.exists) return {};
  const photo = snap.data() as StoredPhotoDoc;
  if (photo.driveLink) {
    return {driveLink: photo.driveLink};
  }
  return {dataUrl: photo.dataUrl};
}

type SheetSyncResult = {ok: boolean; error?: string};

let sheetSyncPromise: Promise<SheetSyncResult> | null = null;
let sheetSyncRequestedAgain = false;
let sheetRetryDelayMs = SHEET_RETRY_MIN_MS;
let sheetNextRetryAtMs = 0;

/**
 * Sends records marked sheetPending to the Google Sheet. Only one sync runs at a
 * time; a call made while one is running makes it look for new records again
 * before it finishes, so nothing saved in between is missed.
 */
function syncWorkspaceToAppsScript(overrideUrl?: string): Promise<SheetSyncResult> {
  if (sheetSyncPromise) {
    sheetSyncRequestedAgain = true;
    return sheetSyncPromise;
  }
  sheetSyncPromise = (async () => {
    try {
      let result: SheetSyncResult;
      do {
        sheetSyncRequestedAgain = false;
        result = await sendPendingRecordsToSheet(overrideUrl);
      } while (result.ok && sheetSyncRequestedAgain);
      if (result.ok) {
        sheetRetryDelayMs = SHEET_RETRY_MIN_MS;
      } else {
        sheetNextRetryAtMs = Date.now() + sheetRetryDelayMs;
        sheetRetryDelayMs = Math.min(sheetRetryDelayMs * 2, SHEET_RETRY_MAX_MS);
      }
      return result;
    } finally {
      // Same synchronous step as the check above, so no request can slip in between
      sheetSyncPromise = null;
    }
  })();
  return sheetSyncPromise;
}

interface SheetPhoto {
  photoId?: string;
  knownLink?: string;
  linkKey: string; // key of the link in the Apps Script reply
  linkField: string; // field on the record that stores the link
  payloadField: string; // field that carries the image to Apps Script
}

interface PendingSheetRecord {
  doc: FirebaseFirestore.QueryDocumentSnapshot;
  payload: Record<string, unknown>;
  photos: SheetPhoto[];
}

function sheetPhotosFor(
  kind: 'shifts' | 'visits' | 'expenses',
  doc: FirebaseFirestore.QueryDocumentSnapshot
): SheetPhoto[] {
  const photo = (
    idField: string,
    linkKey: string,
    linkField: string,
    payloadField: string
  ): SheetPhoto => ({
    photoId: doc.get(idField),
    knownLink: doc.get(linkField),
    linkKey: `${linkKey}:${doc.id}`,
    linkField,
    payloadField,
  });
  if (kind === 'shifts') {
    return [
      photo('startPhotoId', 'shift_start', 'startPhotoDriveLink', 'startPhotoDataUrl'),
      photo('endPhotoId', 'shift_end', 'endPhotoDriveLink', 'endPhotoDataUrl'),
    ];
  }
  if (kind === 'visits') {
    return [photo('photoId', 'visit', 'photoDriveLink', 'photoDataUrl')];
  }
  return [photo('billPhotoId', 'expense', 'billDriveLink', 'billPhotoDataUrl')];
}

async function sendPendingRecordsToSheet(overrideUrl?: string): Promise<SheetSyncResult> {
  let targetUrl = '';
  try {
    targetUrl = (overrideUrl ?? (await getWebhookConfig()).appsScriptUrl ?? '').trim();
    if (!targetUrl) {
      return {ok: false, error: 'No Google Apps Script Web App URL configured.'};
    }
    if (!isAllowedAppsScriptUrl(targetUrl)) {
      throw new Error(
        'Apps Script URL must start with https://script.google.com/macros/s/ and end with /exec.'
      );
    }
    if (!ENV_SHEET_SYNC_SECRET) {
      throw new Error('SHEET_SYNC_SECRET is not configured in server Secrets.');
    }

    // Records whose photo Drive refused in this run; they stay pending for a later retry
    const photoFailedIds = new Set<string>();
    while (await sendOneSheetBatch(targetUrl, photoFailedIds)) {
      // keep going until nothing is pending
    }

    if (photoFailedIds.size > 0) {
      throw new Error(
        `Google Drive did not save the photo of ${photoFailedIds.size} record(s). The rows were sent and the photos will be retried.`
      );
    }
    await updateWebhookConfig({
      appsScriptUrl: targetUrl,
      lastAutoSyncAt: new Date().toISOString(),
      lastSyncStatus: 'Synced',
      lastError: '',
      pendingSheetRetry: false,
    });
    return {ok: true};
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Failed to sync with Google Apps Script.';
    await updateWebhookConfig({
      lastSyncStatus: 'Error',
      lastError: msg,
      pendingSheetRetry: true,
    }).catch(() => undefined);
    return {ok: false, error: msg};
  }
}

/** Sends one batch. Returns false when there was nothing left to send. */
async function sendOneSheetBatch(
  targetUrl: string,
  photoFailedIds: Set<string>
): Promise<boolean> {
  const pending = (col: FirebaseFirestore.CollectionReference, limit: number) =>
    col.where('sheetPending', '==', true).limit(limit).get();
  const withPhotosLimit = SHEET_BATCH_RECORDS + photoFailedIds.size;

  const [shifts, visits, expenses, farmers, routePoints, deletedExpenses] =
    await Promise.all([
      pending(COL.shifts(), withPhotosLimit),
      pending(COL.visits(), withPhotosLimit),
      pending(COL.expenses(), withPhotosLimit),
      pending(COL.farmers(), 100),
      pending(COL.routePoints(), 200),
      COL.deletedExpenses().limit(200).get(),
    ]);

  // Photos are large, so a batch stops growing once it carries enough of them
  let photoCount = 0;
  const prepare = async (
    kind: 'shifts' | 'visits' | 'expenses',
    docs: FirebaseFirestore.QueryDocumentSnapshot[]
  ): Promise<PendingSheetRecord[]> => {
    const records: PendingSheetRecord[] = [];
    for (const doc of docs) {
      if (photoFailedIds.has(doc.ref.path)) continue;
      if (photoCount >= SHEET_BATCH_PHOTOS) break;
      const payload = stripInternalFields(doc.data()) as Record<string, unknown>;
      const photos = sheetPhotosFor(kind, doc);
      for (const photo of photos) {
        const found = await getPhotoPayloadForSync(photo.photoId, photo.knownLink);
        payload[photo.payloadField] = found.dataUrl;
        payload[photo.linkField] = found.driveLink;
        if (found.dataUrl) photoCount++;
      }
      records.push({doc, payload, photos});
    }
    return records;
  };
  const shiftRecords = await prepare('shifts', shifts.docs);
  const visitRecords = await prepare('visits', visits.docs);
  const expenseRecords = await prepare('expenses', expenses.docs);
  const photoRecords = [...shiftRecords, ...visitRecords, ...expenseRecords];
  const plainDocs = [...farmers.docs, ...routePoints.docs];

  if (photoRecords.length + plainDocs.length + deletedExpenses.size === 0) return false;

  const reply = await postToAppsScript(
    targetUrl,
    {
      action: 'syncRecords',
      records: {
        shifts: shiftRecords.map((r) => r.payload),
        visits: visitRecords.map((r) => r.payload),
        expenses: expenseRecords.map((r) => r.payload),
        farmers: farmers.docs.map((d) => stripInternalFields(d.data())),
        routePoints: routePoints.docs.map((d) => stripInternalFields(d.data())),
        deletedExpenseIds: deletedExpenses.docs.map((d) => d.id),
      },
    },
    SHEET_SYNC_TIMEOUT_MS
  );
  const photoLinks =
    reply.photoLinks && typeof reply.photoLinks === 'object'
      ? (reply.photoLinks as Record<string, string>)
      : {};

  await Promise.all([
    ...photoRecords.map(async ({doc, payload, photos}) => {
      const update: Record<string, unknown> = {sheetPending: false};
      for (const photo of photos) {
        const link = photoLinks[photo.linkKey];
        if (link) {
          // Remember the Drive link so each photo is uploaded only once (F5)
          update[photo.linkField] = link;
          if (photo.photoId) {
            await updateIfExists(COL.photos().doc(photo.photoId), {driveLink: link});
          }
        } else if (payload[photo.payloadField]) {
          photoFailedIds.add(doc.ref.path);
          update.sheetPending = true;
        } else if (payload[photo.linkField]) {
          update[photo.linkField] = payload[photo.linkField];
        }
      }
      await confirmSent(doc, update);
    }),
    ...plainDocs.map((doc) => confirmSent(doc, {sheetPending: false})),
    ...deletedExpenses.docs.map((d) => d.ref.delete()),
  ]);
  return true;
}

/**
 * Clears the pending mark only if the record is still the version that was sent.
 * If it changed or was deleted meanwhile, it stays as it is and is sent again.
 */
async function confirmSent(
  doc: FirebaseFirestore.QueryDocumentSnapshot,
  update: Record<string, unknown>
): Promise<void> {
  try {
    await doc.ref.update(update, {lastUpdateTime: doc.updateTime});
  } catch (err) {
    const code = (err as {code?: unknown})?.code;
    if (code !== 9 && code !== 5) throw err; // FAILED_PRECONDITION, NOT_FOUND
  }
}

/** Marks every record for the Sheet. Reads everything, so it is for Admin use only. */
async function markAllRecordsForSheet(): Promise<void> {
  for (const col of [
    COL.shifts(),
    COL.visits(),
    COL.expenses(),
    COL.farmers(),
    COL.routePoints(),
  ]) {
    const refs = (await col.select().get()).docs.map((d) => d.ref);
    for (let i = 0; i < refs.length; i += 100) {
      await Promise.all(
        refs.slice(i, i + 100).map((ref) => updateIfExists(ref, {sheetPending: true}))
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Auth Middleware (enforces Firestore session + active user + tokenVersion)
// ---------------------------------------------------------------------------
async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    await prepareDatabaseOnce();
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) {
      return res.status(401).json({error: 'Sign in required.'});
    }
    const token = header.slice('Bearer '.length).trim();
    const decoded = verifySessionToken(token);
    if (!decoded) {
      return res.status(401).json({error: 'Session expired. Please sign in again.'});
    }

    const [sessionSnap, user] = await Promise.all([
      COL.sessions().doc(decoded.sid).get(),
      getUserById(decoded.sub),
    ]);

    if (!sessionSnap.exists) {
      return res.status(401).json({error: 'Session ended. Please sign in again.'});
    }
    const sessionDoc = sessionSnap.data() as StoredSessionDoc;
    if (
      sessionDoc.revoked ||
      sessionDoc.userId !== decoded.sub ||
      new Date(sessionDoc.expiresAt).getTime() <= Date.now()
    ) {
      return res.status(401).json({error: 'Session expired. Please sign in again.'});
    }
    if (!user || !user.active) {
      return res.status(401).json({error: 'Account is inactive or unavailable.'});
    }
    if ((user.tokenVersion || 1) !== decoded.ver) {
      return res.status(401).json({error: 'Session ended after security change. Please sign in again.'});
    }

    req.authUser = user;
    req.authSessionId = decoded.sid;
    next();
  } catch (err) {
    return sendDatabaseError(res, err);
  }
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

// ---------------------------------------------------------------------------
// Express App
// ---------------------------------------------------------------------------
async function createApp() {
  const app = express();
  app.use(express.json({limit: '4mb'}));

  app.get('/api/health', (_req, res) => {
    res.json({ok: true});
  });

  // Public auth status (no PII, no secrets, no public setup)
  app.get('/api/auth/status', async (_req, res) => {
    try {
      await prepareDatabaseOnce();
      const cfg = await getWebhookConfig();
      res.json({
        adminConfigured: Boolean(ENV_ADMIN_PASSWORD),
        sheetSyncSecretConfigured: Boolean(ENV_SHEET_SYNC_SECRET),
        sheetUsersLinked: Boolean(
          cfg.lastUsersSyncStatus === 'Synced' && (cfg.usersSyncCount || 0) > 0
        ),
        sheetUsersError:
          cfg.lastUsersSyncStatus === 'Error' ? cfg.lastUsersSyncError : undefined,
      });
    } catch (err) {
      return sendDatabaseError(res, err);
    }
  });

  // Sign in with Mobile Number / Email / "admin" + Password
  app.post('/api/auth/login', async (req, res) => {
    try {
      await prepareDatabaseOnce();
      const {identifier, password} = (req.body || {}) as {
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

      const lockStatus = await getLockoutStatus(rawId);
      if (lockStatus.locked) {
        return res.status(429).json({
          error: `Account temporarily locked after 5 wrong passwords. Try again in ${lockStatus.retryMinutes} minute${
            lockStatus.retryMinutes === 1 ? '' : 's'
          }.`,
        });
      }

      // Sync Users tab from Google Sheet when configured (rate-limited)
      const cfg = await getWebhookConfig();
      if (cfg.appsScriptUrl && ENV_SHEET_SYNC_SECRET) {
        await syncUsersFromGoogleSheet({minCooldownMs: USERS_SYNC_COOLDOWN_MS});
      }

      let users = await listAllUsers();
      let user = findUserByIdentifier(users, rawId);

      // The main Admin login strictly uses ADMIN_PASSWORD from Secrets (B1)
      const normId = normalizeLoginIdentifier(rawId);
      const tryingMainAdmin = normId === 'admin' || isMainAdmin(user);
      if (tryingMainAdmin && !ENV_ADMIN_PASSWORD) {
        return res.status(403).json({error: 'Admin password not configured'});
      }

      // First sign-in of the main Admin creates the account when ADMIN_PASSWORD matches
      if (!user && normId === 'admin' && ENV_ADMIN_PASSWORD && timingSafeStringEqual(rawPw, ENV_ADMIN_PASSWORD)) {
        const adminDoc: StoredUser = {
          id: MAIN_ADMIN_ID,
          name: 'Admin',
          mobile: 'admin',
          role: 'Admin',
          zone: 'All Zones',
          petrolRatePerKm: 4.5,
          active: true,
          hasPassword: true,
          tokenVersion: 1,
          source: 'local',
          createdAt: getIstDateString(),
        };
        await COL.users().doc(adminDoc.id).set(adminDoc);
        user = adminDoc;
      }

      const checkPassword = (candidate?: StoredUser): boolean => {
        if (!candidate || !candidate.active) return false;
        if (isMainAdmin(candidate)) {
          return (
            Boolean(ENV_ADMIN_PASSWORD) && timingSafeStringEqual(rawPw, ENV_ADMIN_PASSWORD)
          );
        }
        return verifyPasswordHash(rawPw, candidate.passwordHash, candidate.passwordSalt);
      };

      let valid = checkPassword(user);

      // Retry Sheet user sync once on password mismatch in case password just changed in Sheet
      if (!valid && !tryingMainAdmin && cfg.appsScriptUrl && ENV_SHEET_SYNC_SECRET) {
        const refreshed = await syncUsersFromGoogleSheet({
          minCooldownMs: USERS_LOGIN_RETRY_COOLDOWN_MS,
        });
        if (refreshed.ok && !refreshed.skipped) {
          users = await listAllUsers();
          user = findUserByIdentifier(users, rawId);
          valid = checkPassword(user);
        }
      }

      if (!user || !user.active || !valid) {
        const lockResult = await recordFailedLogin(rawId);
        if (lockResult.lockedNow) {
          return res.status(429).json({
            error:
              'Too many wrong passwords. This account is blocked for 15 minutes.',
          });
        }
        return res.status(401).json({
          error: `Invalid login details. (${lockResult.attemptsLeft} attempt${
            lockResult.attemptsLeft === 1 ? '' : 's'
          } remaining before 15-minute lock.)`,
        });
      }

      await clearFailedLogins(rawId);
      const token = await createSessionForUser(user);
      res.json({
        token,
        expiresAt: Date.now() + SESSION_TTL_MS,
        user: sanitizeUser(user),
      });
    } catch (err) {
      return sendDatabaseError(res, err);
    }
  });

  app.post('/api/auth/logout', async (req: AuthenticatedRequest, res) => {
    try {
      const header = req.headers.authorization || '';
      if (header.startsWith('Bearer ')) {
        const token = header.slice('Bearer '.length).trim();
        const decoded = verifySessionToken(token);
        if (decoded?.sid) {
          await COL.sessions().doc(decoded.sid).set({revoked: true}, {merge: true});
        }
      }
      res.json({ok: true});
    } catch {
      res.json({ok: true});
    }
  });

  // Authenticated workspace snapshot
  app.get('/api/me', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      res.json(await buildWorkspaceResponse(req.authUser!));
    } catch (err) {
      return sendDatabaseError(res, err);
    }
  });

  // Older shifts, visits and expenses, loaded only when someone asks for them
  app.get('/api/me/older', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const before = new Date(String(req.query.before || ''));
      if (Number.isNaN(before.getTime())) {
        return res.status(400).json({error: 'A valid "before" date is required.'});
      }
      res.json(await loadOlderRecords(req.authUser!, before.toISOString()));
    } catch (err) {
      return sendDatabaseError(res, err);
    }
  });

  // Lazy-load photo document on demand with strict RBAC (A2)
  app.get(
    '/api/photos/:photoId',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const photoId = String(req.params.photoId || '').trim();
        if (!/^[a-zA-Z0-9_-]{4,120}$/.test(photoId)) {
          return res.status(400).json({error: 'Invalid photo ID.'});
        }
        const snap = await COL.photos().doc(photoId).get();
        if (!snap.exists) {
          return res.status(404).json({error: 'Photo not found.'});
        }
        const photo = snap.data() as StoredPhotoDoc;
        if (
          req.authUser!.role !== 'Admin' &&
          photo.ownerUserId !== req.authUser!.id
        ) {
          return res.status(403).json({error: 'You cannot view this photograph.'});
        }
        res.json({
          id: photo.id,
          dataUrl: photo.dataUrl,
          fileName: photo.fileName,
          driveLink: photo.driveLink,
        });
      } catch (err) {
        return sendDatabaseError(res, err);
      }
    }
  );

  // Start Day Odometer KM + Photo (idempotent by client ID, real action timestamp)
  app.post(
    '/api/me/shift/start',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const user = req.authUser!;
        const body = (req.body || {}) as {
          id?: string;
          startKm?: number;
          startTime?: string;
          startPhotoDataUrl?: string;
          gpsLocation?: LatLng | null;
        };
        const startKm = Number(body.startKm);
        if (!Number.isFinite(startKm) || startKm < 0) {
          return res.status(400).json({error: 'Valid starting odometer KM is required.'});
        }

        let validatedPhoto: string | null = null;
        try {
          validatedPhoto = validatePhotoDataUrl(body.startPhotoDataUrl);
        } catch (err) {
          return res.status(400).json({
            error: err instanceof Error ? err.message : 'Invalid odometer photo.',
          });
        }

        const shiftId = sanitizeClientId(body.id, 'shf') || makeServerId('shf');
        const shiftRef = COL.shifts().doc(shiftId);
        const startTime = normalizeActionTimestamp(body.startTime);
        const syncedAt = new Date().toISOString();
        const startGps = normalizeGps(body.gpsLocation);

        const startPhotoId = validatedPhoto ? `pht-shift-start-${shiftId}` : undefined;

        const outcome = await db.runTransaction(async (tx) => {
          const existingById = await tx.get(shiftRef);
          if (existingById.exists) {
            const existing = existingById.data() as DayShiftRecord;
            if (existing.userId !== user.id) return {foreign: true as const};
            return {existed: true, shift: existing};
          }

          const activeSnap = await tx.get(
            COL.shifts().where('userId', '==', user.id).where('status', '==', 'Active')
          );
          if (!activeSnap.empty) {
            return {conflict: true as const};
          }

          const newShift: DayShiftRecord = {
            id: shiftId,
            userId: user.id,
            officerName: user.name,
            date: getIstDateString(startTime),
            startTime,
            endTime: null,
            syncedAt,
            startKm: Math.round(startKm),
            endKm: null,
            distanceKm: null,
            startGps,
            startPhotoId,
            status: 'Active',
            needsReadingCheck: false,
            adjustments: [],
          };
          tx.set(shiftRef, {
            ...newShift,
            ownerTime: makeOwnerTime(user.id, startTime),
            openSince: startTime,
            sheetPending: true,
          });
          // Saved together with the shift, so nobody can replace another shift's photo
          if (startPhotoId && validatedPhoto) {
            tx.set(
              COL.photos().doc(startPhotoId),
              makePhotoDocument({
                photoId: startPhotoId,
                ownerUserId: user.id,
                recordType: 'shift_start',
                recordId: shiftId,
                dataUrl: validatedPhoto,
              })
            );
          }
          return {existed: false, shift: newShift};
        });

        if ('foreign' in outcome) {
          return res.status(403).json({error: 'Shift ID belongs to another user.'});
        }
        if ('conflict' in outcome) {
          return res.status(400).json({
            error: 'An active shift is already running. Please end the current day first.',
          });
        }

        if (!outcome.existed && startGps) {
          await saveRoutePoint({
            id: `rpt-start-${shiftId}`,
            user,
            gps: startGps,
            timestamp: startTime,
            label: `Start Day (${Math.round(startKm)} km)`,
          });
        }

        if (!outcome.existed) {
          void syncWorkspaceToAppsScript();
        }
        res.status(outcome.existed ? 200 : 201).json({
          shift: stripShiftForClient(outcome.shift),
          profile: buildProfile(user, outcome.shift.status === 'Active'),
        });
      } catch (err) {
        return sendDatabaseError(res, err);
      }
    }
  );

  // End Day Odometer KM + Photo
  app.post(
    '/api/me/shift/end',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const user = req.authUser!;
        const body = (req.body || {}) as {
          shiftId?: string;
          endKm?: number;
          endTime?: string;
          endPhotoDataUrl?: string;
          gpsLocation?: LatLng | null;
          confirmedHighDistance?: boolean;
        };

        const endKm = Number(body.endKm);
        if (!Number.isFinite(endKm) || endKm < 0) {
          return res.status(400).json({error: 'Valid ending odometer KM is required.'});
        }

        let validatedPhoto: string | null = null;
        try {
          validatedPhoto = validatePhotoDataUrl(body.endPhotoDataUrl);
        } catch (err) {
          return res.status(400).json({
            error: err instanceof Error ? err.message : 'Invalid odometer photo.',
          });
        }

        const endTime = normalizeActionTimestamp(body.endTime);
        const syncedAt = new Date().toISOString();
        const endGps = normalizeGps(body.gpsLocation);
        const requestedShiftId = sanitizeClientId(body.shiftId, 'shf');

        const activeSnap = requestedShiftId
          ? null
          : await COL.shifts()
              .where('userId', '==', user.id)
              .where('status', '==', 'Active')
              .get();

        const targetRef = requestedShiftId
          ? COL.shifts().doc(requestedShiftId)
          : activeSnap && !activeSnap.empty
          ? activeSnap.docs[0].ref
          : null;

        if (!targetRef) {
          return res.status(400).json({error: 'No active shift found to close.'});
        }

        const snap = await targetRef.get();
        if (!snap.exists) {
          return res.status(400).json({error: 'Shift not found to close.'});
        }
        const shift = snap.data() as DayShiftRecord;
        if (shift.userId !== user.id) {
          return res.status(403).json({error: 'You can only end your own shift.'});
        }

        // Idempotent retry of an already-completed shift
        if (shift.status === 'Completed') {
          return res.status(200).json({
            shift: stripShiftForClient(shift),
            profile: buildProfile(user, false),
          });
        }

        const roundedEnd = Math.round(endKm);
        if (roundedEnd < shift.startKm) {
          return res.status(400).json({
            error: `End Day KM must be greater than or equal to Start Day KM (${shift.startKm} km).`,
          });
        }

        const distanceKm = roundedEnd - shift.startKm;
        if (distanceKm > HIGH_ODOMETER_DISTANCE_KM && !body.confirmedHighDistance) {
          return res.status(400).json({
            code: 'CONFIRM_HIGH_DISTANCE',
            error: `This shift shows ${distanceKm} km (over ${HIGH_ODOMETER_DISTANCE_KM} km). Please confirm the reading before saving.`,
          });
        }

        let endPhotoId: string | undefined = shift.endPhotoId;
        if (validatedPhoto) {
          endPhotoId = `pht-shift-end-${shift.id}`;
          await savePhotoDocument({
            photoId: endPhotoId,
            ownerUserId: user.id,
            recordType: 'shift_end',
            recordId: shift.id,
            dataUrl: validatedPhoto,
          });
        }

        const updatedFields: Partial<DayShiftRecord> = {
          endKm: roundedEnd,
          endTime,
          syncedAt,
          distanceKm,
          endGps,
          endPhotoId,
          status: 'Completed',
          needsReadingCheck: distanceKm > HIGH_ODOMETER_DISTANCE_KM,
        };
        await targetRef.set(
          {...updatedFields, openSince: null, sheetPending: true},
          {merge: true}
        );

        if (endGps) {
          await saveRoutePoint({
            id: `rpt-end-${shift.id}`,
            user,
            gps: endGps,
            timestamp: endTime,
            label: `End Day (${roundedEnd} km · ${distanceKm} km traveled)`,
          });
        }

        void syncWorkspaceToAppsScript();
        res.json({
          shift: stripShiftForClient({...shift, ...updatedFields}),
          profile: buildProfile(user, false),
        });
      } catch (err) {
        return sendDatabaseError(res, err);
      }
    }
  );

  // Admin-only: Correct a wrong odometer reading with full audit trail (E2)
  app.patch(
    '/api/admin/shifts/:id/odometer',
    requireAuth,
    requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      try {
        const shiftId = String(req.params.id || '').trim();
        const body = (req.body || {}) as {
          startKm?: number;
          endKm?: number | null;
          reason?: string;
        };
        const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
        if (!reason) {
          return res.status(400).json({error: 'Enter a reason for the odometer correction.'});
        }

        const ref = COL.shifts().doc(shiftId);
        const snap = await ref.get();
        if (!snap.exists) {
          return res.status(404).json({error: 'Shift not found.'});
        }

        const existing = snap.data() as DayShiftRecord;
        const nextStart =
          body.startKm !== undefined && Number.isFinite(Number(body.startKm))
            ? Math.round(Number(body.startKm))
            : existing.startKm;
        const nextEnd =
          body.endKm !== undefined
            ? body.endKm === null
              ? null
              : Number.isFinite(Number(body.endKm))
              ? Math.round(Number(body.endKm))
              : existing.endKm
            : existing.endKm;

        if (nextStart < 0) {
          return res.status(400).json({error: 'Start KM cannot be negative.'});
        }
        if (nextEnd !== null && nextEnd < nextStart) {
          return res.status(400).json({error: 'End KM must be >= Start KM.'});
        }

        const nextDistance = nextEnd !== null ? nextEnd - nextStart : null;
        const adjustment: OdometerAdjustment = {
          oldStartKm: existing.startKm,
          oldEndKm: existing.endKm,
          newStartKm: nextStart,
          newEndKm: nextEnd,
          reason,
          editedByUserId: req.authUser!.id,
          editedByName: req.authUser!.name,
          editedAt: new Date().toISOString(),
        };
        const adjustments = [...(existing.adjustments || []), adjustment];
        const updates: Partial<DayShiftRecord> = {
          startKm: nextStart,
          endKm: nextEnd,
          distanceKm: nextDistance,
          needsReadingCheck:
            nextDistance !== null ? nextDistance > HIGH_ODOMETER_DISTANCE_KM : false,
          adjustments,
        };
        await ref.set({...updates, sheetPending: true}, {merge: true});
        void syncWorkspaceToAppsScript();
        res.json({shift: stripShiftForClient({...existing, ...updates})});
      } catch (err) {
        return sendDatabaseError(res, err);
      }
    }
  );

  // Register Farmer with Plots (idempotent by client ID, nullable real GPS)
  app.post(
    '/api/me/farmers',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const user = req.authUser!;
        const body = (req.body || {}) as Partial<Farmer>;
        if (!body.farmerName?.trim() || !body.mobile?.trim() || !body.plots?.length) {
          return res.status(400).json({
            error: 'Farmer name, mobile, and at least one vineyard plot are required.',
          });
        }

        const farmerId = sanitizeClientId(body.id, 'frm') || makeServerId('frm');

        const nowIso = new Date().toISOString();
        const plots: VineyardPlot[] = body.plots.map((p, idx) => {
          const pruningDate = typeof p.dateOfPruning === 'string' ? p.dateOfPruning.trim() : '';
          const maturityDays = normalizeMaturityDays(p.maturityDays);
          const harvestDate =
            p.dateOfHarvest?.trim() ||
            (pruningDate && maturityDays ? addDaysToIsoDateUtc(pruningDate, maturityDays) : '');
          const acreage = Number(p.acreage) || 0;
          const perAcre = Number(p.expectedYieldPerAcreMt) || 0;
          const computedTotal =
            perAcre > 0 && acreage > 0
              ? Number((acreage * perAcre).toFixed(1))
              : Number(p.expectedYieldMt) || 0;
          return {
            id: sanitizeClientId(p.id, 'plt') || makeServerId(`plt-${idx}`),
            plotCode: p.plotCode?.trim() || `PLT-P${idx + 1}`,
            plotName: p.plotName?.trim() || '',
            varietyName: (p.varietyName || '').trim(),
            acreage,
            numberOfPlants: Math.max(0, Math.round(Number(p.numberOfPlants) || 0)),
            plantationAgeYears: Number(p.plantationAgeYears) || 0,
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
          id: farmerId,
          farmerName: body.farmerName.trim(),
          mobile: body.mobile.trim(),
          village: body.village?.trim() || '',
          taluka: body.taluka?.trim() || '',
          district: body.district?.trim() || '',
          soilType: body.soilType || 'Medium Black Loam',
          gpsLocation: normalizeGps(body.gpsLocation), // null if not captured
          plots,
          createdByUserId: user.id,
          createdByName: user.name,
          createdAt: normalizeIsoDateOnly(body.createdAt, nowIso),
          syncedAt: nowIso,
        };

        let created = false;
        const saved = await writeFarmer(farmerId, (current) => {
          created = !current;
          return current ? null : newFarmer;
        });
        if (created) void syncWorkspaceToAppsScript();
        res.status(created ? 201 : 200).json(saved);
      } catch (err) {
        return sendDatabaseError(res, err);
      }
    }
  );

  // Update Farmer or Plot-wise details (RBAC: staff edit only farmers they registered; Admin edits all)
  app.patch(
    '/api/me/farmers/:id',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const user = req.authUser!;
        const farmerRef = COL.farmers().doc(String(req.params.id || ''));
        const snap = await farmerRef.get();
        if (!snap.exists) {
          return res.status(404).json({error: 'Farmer not found.'});
        }
        const stored = snap.data() as Farmer;

        if (user.role !== 'Admin' && stored.createdByUserId !== user.id) {
          return res.status(403).json({
            error: 'You can only edit farmers that you registered.',
          });
        }

        const body = (req.body || {}) as Partial<Farmer> & {
          addPlot?: VineyardPlot;
          updatePlot?: VineyardPlot;
        };

        const saved = await writeFarmer(farmerRef.id, (farmer) => {
          if (!farmer) return null;
          if (body.farmerName?.trim()) farmer.farmerName = body.farmerName.trim();
          if (body.mobile?.trim()) farmer.mobile = body.mobile.trim();
          if (body.village?.trim()) farmer.village = body.village.trim();
          if (body.soilType) farmer.soilType = body.soilType;
          // An invalid or missing location never clears the saved one
          farmer.gpsLocation = normalizeGps(body.gpsLocation) || farmer.gpsLocation;

          const nextPlots = [...(farmer.plots || [])];

          if (body.addPlot) {
            const newPlotId = sanitizeClientId(body.addPlot.id, 'plt') || makeServerId('plt');
            if (!nextPlots.some((p) => p.id === newPlotId)) {
              const nextNum = nextPlots.length + 1;
              const pruningDate =
                typeof body.addPlot.dateOfPruning === 'string'
                  ? body.addPlot.dateOfPruning.trim()
                  : '';
              const maturityDays = normalizeMaturityDays(body.addPlot.maturityDays);
              const harvestDate =
                body.addPlot.dateOfHarvest?.trim() ||
                (pruningDate && maturityDays
                  ? addDaysToIsoDateUtc(pruningDate, maturityDays)
                  : '');
              const acreage = Number(body.addPlot.acreage) || 0;
              const perAcre = Number(body.addPlot.expectedYieldPerAcreMt) || 0;
              const computedTotal =
                perAcre > 0 && acreage > 0
                  ? Number((acreage * perAcre).toFixed(1))
                  : Number(body.addPlot.expectedYieldMt) || 0;
              nextPlots.push({
                ...body.addPlot,
                id: newPlotId,
                plotCode: body.addPlot.plotCode?.trim() || `PLT-P${nextNum}`,
                plotName: body.addPlot.plotName?.trim() || '',
                acreage,
                dateOfPruning: pruningDate,
                maturityDays,
                dateOfHarvest: harvestDate,
                plantationAgeYears: Number(body.addPlot.plantationAgeYears) || 0,
                numberOfPlants: Math.max(0, Math.round(Number(body.addPlot.numberOfPlants) || 0)),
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
          }

          if (body.updatePlot) {
            const idx = nextPlots.findIndex((p) => p.id === body.updatePlot!.id);
            if (idx !== -1) {
              const existingPlot = nextPlots[idx];
              const pruningDate =
                body.updatePlot.dateOfPruning !== undefined
                  ? String(body.updatePlot.dateOfPruning).trim()
                  : existingPlot.dateOfPruning;
              const maturityDays = normalizeMaturityDays(body.updatePlot.maturityDays);
              const harvestDate =
                body.updatePlot.dateOfHarvest?.trim() ||
                (pruningDate && maturityDays
                  ? addDaysToIsoDateUtc(pruningDate, maturityDays)
                  : '');
              const acreage =
                body.updatePlot.acreage !== undefined
                  ? Number(body.updatePlot.acreage) || 0
                  : existingPlot.acreage;
              const perAcre =
                body.updatePlot.expectedYieldPerAcreMt !== undefined
                  ? Number(body.updatePlot.expectedYieldPerAcreMt) || 0
                  : existingPlot.expectedYieldPerAcreMt || 0;
              const computedTotal =
                perAcre > 0 && acreage > 0
                  ? Number((acreage * perAcre).toFixed(1))
                  : Number(body.updatePlot.expectedYieldMt) || 0;
              nextPlots[idx] = {
                ...existingPlot,
                ...body.updatePlot,
                acreage,
                dateOfPruning: pruningDate,
                maturityDays,
                dateOfHarvest: harvestDate,
                numberOfPlants: Math.max(
                  0,
                  Math.round(Number(body.updatePlot.numberOfPlants) || 0)
                ),
                stage: body.updatePlot.stage ?? existingPlot.stage ?? '',
                expectedYieldPerAcreMt: perAcre || undefined,
                expectedYieldMt: computedTotal,
                expectedHarvestYieldMt:
                  perAcre > 0 && acreage > 0
                    ? computedTotal
                    : Number(body.updatePlot.expectedHarvestYieldMt) || computedTotal,
                brixLevel:
                  body.updatePlot.brixLevel !== undefined
                    ? Number(body.updatePlot.brixLevel) || 0
                    : existingPlot.brixLevel,
                exportGrade: normalizeExportGrade(body.updatePlot.exportGrade),
              };
            }
          }

          farmer.plots = nextPlots;
          farmer.syncedAt = new Date().toISOString();
          return farmer;
        });
        if (!saved) {
          return res.status(404).json({error: 'Farmer not found.'});
        }
        void syncWorkspaceToAppsScript();
        res.json(saved);
      } catch (err) {
        return sendDatabaseError(res, err);
      }
    }
  );

  // Log / Punch In Farmer Visit (idempotent by client ID, real device GPS or null)
  app.post(
    '/api/me/visits',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const user = req.authUser!;
        const body = (req.body || {}) as Partial<FarmerVisit>;
        const visitId = sanitizeClientId(body.id, 'vis') || makeServerId('vis');
        const visitRef = COL.visits().doc(visitId);

        const existingVisitSnap = await visitRef.get();
        if (existingVisitSnap.exists) {
          const existingVisit = existingVisitSnap.data() as FarmerVisit;
          if (existingVisit.userId !== user.id && user.role !== 'Admin') {
            return res.status(403).json({error: 'Visit ID belongs to another user.'});
          }
          // If retry includes punch-out data, apply it idempotently
          if (body.checkOutTime && existingVisit.status === 'In Progress') {
            let photoId = existingVisit.photoId;
            if (body.photoDataUrl) {
              const valid = validatePhotoDataUrl(body.photoDataUrl);
              if (valid) {
                photoId = `pht-visit-${visitId}`;
                await savePhotoDocument({
                  photoId,
                  ownerUserId: existingVisit.userId || user.id,
                  recordType: 'visit',
                  recordId: visitId,
                  fileName: body.photoFileName,
                  dataUrl: valid,
                });
              }
            }
            const outIso = normalizeActionTimestamp(body.checkOutTime);
            const updates: Partial<FarmerVisit> = {
              checkOutTime: outIso,
              status: 'Completed',
              notes: typeof body.notes === 'string' ? body.notes.trim() : existingVisit.notes,
              photoId,
              photoFileName: body.photoFileName || existingVisit.photoFileName,
              syncedAt: new Date().toISOString(),
            };
            await visitRef.set(
              {...updates, openSince: null, sheetPending: true},
              {merge: true}
            );
            Object.assign(existingVisit, updates);
            void syncWorkspaceToAppsScript();
          }
          const farmerSnap = await COL.farmers().doc(existingVisit.farmerId).get();
          return res.status(200).json({
            visit: stripVisitForClient(existingVisit),
            farmer: farmerSnap.exists
              ? stripInternalFields(farmerSnap.data() as Farmer)
              : undefined,
          });
        }

        const activeShiftSnap = await COL.shifts()
          .where('userId', '==', user.id)
          .where('status', '==', 'Active')
          .get();
        // Also allow offline-replayed completed visit if checkOutTime was provided together
        const isAlreadyCompletedReplay = Boolean(body.checkOutTime);
        if (activeShiftSnap.empty && !isAlreadyCompletedReplay) {
          return res.status(400).json({
            error: 'Cannot log a farmer visit until Start Day odometer is recorded.',
          });
        }

        if (!body.farmerId || !body.plotsInspected?.length) {
          return res.status(400).json({
            error: 'Valid farmer and at least one inspected vineyard plot are required.',
          });
        }

        const farmerRef = COL.farmers().doc(body.farmerId);
        const farmerSnap = await farmerRef.get();
        if (!farmerSnap.exists) {
          return res.status(404).json({error: 'Farmer not found.'});
        }
        let farmer = stripInternalFields(farmerSnap.data() as Farmer);

        const checkInTime = normalizeActionTimestamp(body.checkInTime);
        const syncedAt = new Date().toISOString();
        const isInProgress = body.status === 'In Progress' || !body.checkOutTime;
        const gpsLocation = normalizeGps(body.gpsLocation); // Do NOT copy farmer's saved location (C1)

        let photoId: string | undefined;
        if (body.photoDataUrl) {
          try {
            const valid = validatePhotoDataUrl(body.photoDataUrl);
            if (valid) {
              photoId = `pht-visit-${visitId}`;
              await savePhotoDocument({
                photoId,
                ownerUserId: user.id,
                recordType: 'visit',
                recordId: visitId,
                fileName: body.photoFileName,
                dataUrl: valid,
              });
            }
          } catch (err) {
            return res.status(400).json({
              error: err instanceof Error ? err.message : 'Invalid visit photograph.',
            });
          }
        }

        const visit: FarmerVisit = {
          id: visitId,
          userId: user.id,
          officerName: user.name,
          farmerId: farmer.id,
          farmerName: farmer.farmerName,
          farmerMobile: farmer.mobile,
          village: farmer.village,
          visitType: body.visitType || 'Deal Finalization / Negotiation',
          checkInTime,
          checkOutTime: isInProgress ? null : normalizeActionTimestamp(body.checkOutTime),
          syncedAt,
          status: isInProgress ? 'In Progress' : 'Completed',
          gpsLocation,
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
          photoId,
          photoFileName:
            typeof body.photoFileName === 'string' && body.photoFileName
              ? body.photoFileName.slice(0, 180)
              : undefined,
        };

        await createIfNotExists(visitRef, {
          ...visit,
          ownerTime: makeOwnerTime(user.id, checkInTime),
          openSince: isInProgress ? checkInTime : null,
          sheetPending: true,
        });

        // Update farmer plot metadata ONLY if caller owns the farmer or is Admin (B5)
        if (user.role === 'Admin' || farmer.createdByUserId === user.id) {
          farmer = (await applyInspectionToFarmer(farmer.id, visit.plotsInspected)) || farmer;
        }

        if (gpsLocation) {
          await saveRoutePoint({
            id: `rpt-vin-${visit.id}`,
            user,
            gps: gpsLocation,
            timestamp: checkInTime,
            label: `Farmer Visit · ${farmer.farmerName} (${visit.plotsInspected
              .map((p) => p.plotCode)
              .join(', ')})`,
          });
        }

        void syncWorkspaceToAppsScript();
        res.status(201).json({visit: stripVisitForClient(visit), farmer});
      } catch (err) {
        return sendDatabaseError(res, err);
      }
    }
  );

  // Punch Out an In-Progress Farmer Visit
  app.patch(
    '/api/me/visits/:id/punch-out',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const user = req.authUser!;
        const visitRef = COL.visits().doc(String(req.params.id || ''));
        const snap = await visitRef.get();
        if (!snap.exists) {
          return res.status(404).json({error: 'Visit not found.'});
        }
        const visit = snap.data() as FarmerVisit;
        if (visit.userId !== user.id && user.role !== 'Admin') {
          return res.status(403).json({error: 'You can only punch out your own visits.'});
        }

        const body = (req.body || {}) as {
          checkOutTime?: string;
          gpsLocation?: LatLng | null;
          notes?: string;
          photoDataUrl?: string;
          photoFileName?: string;
          plotsInspected?: FarmerVisit['plotsInspected'];
        };

        const outIso = normalizeActionTimestamp(body.checkOutTime);
        const syncedAt = new Date().toISOString();
        const gpsOut = normalizeGps(body.gpsLocation);

        let photoId = visit.photoId;
        if (body.photoDataUrl) {
          try {
            const valid = validatePhotoDataUrl(body.photoDataUrl);
            if (valid) {
              photoId = `pht-visit-${visit.id}`;
              await savePhotoDocument({
                photoId,
                ownerUserId: visit.userId || user.id,
                recordType: 'visit',
                recordId: visit.id,
                fileName: body.photoFileName,
                dataUrl: valid,
              });
            }
          } catch (err) {
            return res.status(400).json({
              error: err instanceof Error ? err.message : 'Invalid visit photograph.',
            });
          }
        }

        const updates: Partial<FarmerVisit> = {
          checkOutTime: outIso,
          syncedAt,
          status: 'Completed',
          notes: typeof body.notes === 'string' ? body.notes.trim() : visit.notes,
          photoId,
          photoFileName:
            body.photoFileName !== undefined
              ? String(body.photoFileName || '').slice(0, 180) || undefined
              : visit.photoFileName,
          gpsLocation: gpsOut || visit.gpsLocation, // no GPS now keeps the punch-in location
        };

        let updatedFarmer: Farmer | undefined;
        if (Array.isArray(body.plotsInspected) && body.plotsInspected.length > 0) {
          updates.plotsInspected = body.plotsInspected.map((p) => {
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
          const farmerSnap = await COL.farmers().doc(visit.farmerId).get();
          if (
            farmerSnap.exists &&
            (user.role === 'Admin' || farmerSnap.get('createdByUserId') === user.id)
          ) {
            updatedFarmer =
              (await applyInspectionToFarmer(visit.farmerId, updates.plotsInspected)) ||
              undefined;
          }
        }

        await visitRef.set(
          {...updates, openSince: null, sheetPending: true},
          {merge: true}
        );
        if (gpsOut) {
          await saveRoutePoint({
            id: `rpt-vout-${visit.id}`,
            user,
            gps: gpsOut,
            timestamp: outIso,
            label: `Punch Out · ${visit.farmerName}`,
          });
        }

        void syncWorkspaceToAppsScript();
        res.json({
          visit: stripVisitForClient({...visit, ...updates}),
          farmer: updatedFarmer,
        });
      } catch (err) {
        return sendDatabaseError(res, err);
      }
    }
  );

  // Field Expenses (idempotent by client ID, server-side petrol calculation E5)
  const ALLOWED_EXPENSE_CATEGORIES = new Set([
    'Food Allowance',
    'Petrol Allowance',
    'Other',
  ]);

  app.post(
    '/api/me/expenses',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const user = req.authUser!;
        const body = (req.body || {}) as Partial<FieldExpense>;
        if (!body.category || !ALLOWED_EXPENSE_CATEGORIES.has(body.category)) {
          return res.status(400).json({error: 'Valid expense category is required.'});
        }

        const expenseId = sanitizeClientId(body.id, 'exp') || makeServerId('exp');
        const expenseRef = COL.expenses().doc(expenseId);
        const existingSnap = await expenseRef.get();
        if (existingSnap.exists) {
          const existing = existingSnap.data() as FieldExpense;
          if (existing.userId !== user.id && user.role !== 'Admin') {
            return res.status(403).json({error: 'Expense ID belongs to another user.'});
          }
          return res.status(200).json(stripExpenseForClient(existing));
        }

        let amountInr = 0;
        let distanceKm: number | undefined;
        let ratePerKm: number | undefined;

        if (body.category === 'Petrol Allowance') {
          const km = Number(body.distanceKm);
          if (!Number.isFinite(km) || km <= 0) {
            return res.status(400).json({
              error: 'Positive distance (km) is required for Petrol Allowance.',
            });
          }
          // Strictly calculate from server-stored officer rate (staff cannot change rate) (E5)
          distanceKm = Number(km.toFixed(1));
          ratePerKm = Number(user.petrolRatePerKm) || 4.5;
          amountInr = Math.round(distanceKm * ratePerKm);
        } else {
          const rawAmt = Number(body.amountInr);
          if (!Number.isFinite(rawAmt) || rawAmt <= 0) {
            return res.status(400).json({error: 'Positive claim amount is required.'});
          }
          amountInr = Math.round(rawAmt);
        }

        let billPhotoId: string | undefined;
        if (body.billPhotoDataUrl) {
          try {
            const valid = validatePhotoDataUrl(body.billPhotoDataUrl);
            if (valid) {
              billPhotoId = `pht-expense-${expenseId}`;
              await savePhotoDocument({
                photoId: billPhotoId,
                ownerUserId: user.id,
                recordType: 'expense',
                recordId: expenseId,
                fileName: body.billFileName,
                dataUrl: valid,
              });
            }
          } catch (err) {
            return res.status(400).json({
              error: err instanceof Error ? err.message : 'Invalid bill photograph.',
            });
          }
        }

        const createdAt = normalizeActionTimestamp(body.createdAt);
        const syncedAt = new Date().toISOString();
        const expense: FieldExpense = {
          id: expenseId,
          userId: user.id,
          officerName: user.name,
          date: normalizeIsoDateOnly(body.date, createdAt),
          category: body.category,
          amountInr,
          distanceKm,
          ratePerKm,
          billPhotoId,
          billFileName:
            typeof body.billFileName === 'string' && body.billFileName
              ? body.billFileName.slice(0, 180)
              : undefined,
          notes: body.notes?.trim() || '',
          status: 'Submitted',
          createdAt,
          syncedAt,
        };

        await createIfNotExists(expenseRef, {
          ...expense,
          ownerTime: makeOwnerTime(user.id, createdAt),
          openSince: createdAt,
          sheetPending: true,
        });
        void syncWorkspaceToAppsScript();
        res.status(201).json(stripExpenseForClient(expense));
      } catch (err) {
        return sendDatabaseError(res, err);
      }
    }
  );

  // Admin-only: Approve or Reject an expense claim with reason when rejecting (E4)
  app.patch(
    '/api/admin/expenses/:id/decision',
    requireAuth,
    requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      try {
        const {status, reason} = (req.body || {}) as {
          status?: 'Approved' | 'Rejected';
          reason?: string;
        };
        if (status !== 'Approved' && status !== 'Rejected') {
          return res.status(400).json({error: 'Decision must be Approved or Rejected.'});
        }
        const cleanReason = typeof reason === 'string' ? reason.trim() : '';
        if (status === 'Rejected' && !cleanReason) {
          return res.status(400).json({error: 'Enter a reason when rejecting a claim.'});
        }

        const ref = COL.expenses().doc(String(req.params.id || ''));
        const snap = await ref.get();
        if (!snap.exists) {
          return res.status(404).json({error: 'Expense claim not found.'});
        }
        const existing = snap.data() as FieldExpense;
        const updates: Partial<FieldExpense> = {
          status,
          decisionReason: cleanReason || undefined,
          decidedByUserId: req.authUser!.id,
          decidedByName: req.authUser!.name,
          decidedAt: new Date().toISOString(),
        };
        await ref.set({...updates, openSince: null, sheetPending: true}, {merge: true});
        void syncWorkspaceToAppsScript();
        res.json(stripExpenseForClient({...existing, ...updates}));
      } catch (err) {
        return sendDatabaseError(res, err);
      }
    }
  );

  app.delete(
    '/api/me/expenses/:id',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const user = req.authUser!;
        const expenseId = String(req.params.id || '');
        const ref = COL.expenses().doc(expenseId);
        const snap = await ref.get();
        if (!snap.exists) {
          // Idempotent delete (already removed earlier)
          return res.json({ok: true});
        }
        const existing = snap.data() as FieldExpense;
        if (user.role !== 'Admin' && existing.userId !== user.id) {
          return res.status(403).json({error: 'You can only delete your own expense entries.'});
        }
        if (user.role !== 'Admin' && existing.status === 'Approved') {
          return res
            .status(403)
            .json({error: 'Approved expense claims cannot be deleted.'});
        }

        await ref.delete();
        if (existing.billPhotoId) {
          await COL.photos().doc(existing.billPhotoId).delete().catch(() => undefined);
        }
        // Record tombstone so Sheet marks row as "Deleted" (F3)
        await COL.deletedExpenses()
          .doc(expenseId)
          .set({id: expenseId, deletedAt: new Date().toISOString()});

        void syncWorkspaceToAppsScript();
        res.json({ok: true});
      } catch (err) {
        return sendDatabaseError(res, err);
      }
    }
  );

  // Admin-only: Google Apps Script Webhook configuration (strict /macros/s/.../exec URL)
  app.post(
    '/api/me/sheet-webhook',
    requireAuth,
    requireAdmin,
    async (req, res) => {
      try {
        const {appsScriptUrl} = (req.body || {}) as {appsScriptUrl?: string};
        const trimmed = (appsScriptUrl || '').trim();

        if (trimmed && !isAllowedAppsScriptUrl(trimmed)) {
          return res.status(400).json({
            error:
              'Enter a valid Google Apps Script Web App URL starting with https://script.google.com/macros/s/ and ending with /exec.',
          });
        }

        const previousUrl = (await getWebhookConfig()).appsScriptUrl;
        const cfg = await updateWebhookConfig({
          appsScriptUrl: trimmed,
          lastSyncStatus: 'Idle',
          lastError: '',
          pendingSheetRetry: false,
        });

        if (trimmed && ENV_SHEET_SYNC_SECRET) {
          void syncUsersFromGoogleSheet({force: true, overrideUrl: trimmed});
          // A different Sheet starts empty, so it needs every record
          void (previousUrl === trimmed ? Promise.resolve() : markAllRecordsForSheet())
            .then(() => syncWorkspaceToAppsScript(trimmed))
            .catch((err) => console.error('[Sheet sync]', err));
        }

        res.json({sheetWebhookConfig: cfg});
      } catch (err) {
        return sendDatabaseError(res, err);
      }
    }
  );

  app.post(
    '/api/me/sheet-webhook/sync-all',
    requireAuth,
    requireAdmin,
    async (req, res) => {
      try {
        const cfg = await getWebhookConfig();
        const {appsScriptUrl, full} = (req.body || {}) as {
          appsScriptUrl?: string;
          full?: boolean;
        };
        const trimmed = (appsScriptUrl || cfg.appsScriptUrl || '').trim();

        if (!trimmed || !isAllowedAppsScriptUrl(trimmed)) {
          return res.status(400).json({
            error:
              'Enter a valid Google Apps Script Web App URL starting with https://script.google.com/macros/s/ and ending with /exec.',
          });
        }

        await updateWebhookConfig({appsScriptUrl: trimmed, lastSyncStatus: 'Idle'});
        if (full === true || trimmed !== cfg.appsScriptUrl) {
          await markAllRecordsForSheet();
        }
        const [recordsResult, usersResult] = await Promise.all([
          syncWorkspaceToAppsScript(trimmed),
          syncUsersFromGoogleSheet({force: true, overrideUrl: trimmed}),
        ]);
        const result = recordsResult.ok ? usersResult : recordsResult;
        const updatedCfg = await getWebhookConfig();
        const users = await listAllUsers();

        if (!result.ok) {
          return res.status(502).json({
            error: result.error || 'Failed to sync with Google Apps Script Web App.',
            sheetWebhookConfig: updatedCfg,
          });
        }

        res.json({
          sheetWebhookConfig: updatedCfg,
          users: users.map(sanitizeUser),
        });
      } catch (err) {
        return sendDatabaseError(res, err);
      }
    }
  );

  app.post(
    '/api/admin/users/sync-sheet',
    requireAuth,
    requireAdmin,
    async (_req, res) => {
      try {
        const result = await syncUsersFromGoogleSheet({force: true});
        const cfg = await getWebhookConfig();
        if (!result.ok) {
          return res.status(502).json({
            error: result.error || 'Unable to sync Users tab from Google Sheets.',
            sheetWebhookConfig: cfg,
          });
        }
        const users = await listAllUsers();
        res.json({
          syncedCount: result.count || 0,
          users: users.map(sanitizeUser),
          sheetWebhookConfig: cfg,
        });
      } catch (err) {
        return sendDatabaseError(res, err);
      }
    }
  );

  // Admin-only: Team User Management
  app.post(
    '/api/admin/users',
    requireAuth,
    requireAdmin,
    async (req, res) => {
      try {
        const {name, mobile, email, role, zone, petrolRatePerKm, password} =
          (req.body || {}) as {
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
          return res.status(400).json({error: 'Name and mobile number are required.'});
        }

        const existingUsers = await listAllUsers();
        if (findUserByIdentifier(existingUsers, cleanMobile)) {
          return res
            .status(400)
            .json({error: 'A user with this mobile number already exists.'});
        }

        const trimmedPassword = typeof password === 'string' ? password.trim() : '';
        if (trimmedPassword && trimmedPassword.length < 6) {
          return res
            .status(400)
            .json({error: 'Custom password must be at least 6 characters.'});
        }
        if (trimmedPassword.length > 128) {
          return res
            .status(400)
            .json({error: 'Password must be 128 characters or fewer.'});
        }
        const rawPassword = trimmedPassword || generateTemporaryPassword(10);
        const hashed = hashPassword(rawPassword);

        const newUser: StoredUser = {
          id: makeServerId('usr'),
          name: cleanName,
          mobile: cleanMobile,
          email: typeof email === 'string' && email.trim() ? email.trim() : undefined,
          role: role === 'Admin' ? 'Admin' : 'Field Executive',
          zone:
            typeof zone === 'string' && zone.trim()
              ? zone.trim()
              : 'Field Cluster',
          petrolRatePerKm:
            typeof petrolRatePerKm === 'number' && petrolRatePerKm > 0
              ? petrolRatePerKm
              : 4.5,
          active: true,
          hasPassword: true,
          passwordHash: hashed.hash,
          passwordSalt: hashed.salt,
          tokenVersion: 1,
          source: 'local',
          createdAt: getIstDateString(),
        };

        await COL.users().doc(newUser.id).set(newUser);
        const updatedList = await listAllUsers();
        res.status(201).json({
          user: sanitizeUser(newUser),
          users: updatedList.map(sanitizeUser),
          generatedCredential: {
            userId: newUser.id,
            name: newUser.name,
            loginId: newUser.email || newUser.mobile,
            role: newUser.role,
            temporaryPassword: rawPassword,
          } satisfies GeneratedCredential,
        });
      } catch (err) {
        return sendDatabaseError(res, err);
      }
    }
  );

  app.post(
    '/api/admin/users/:id/reset-password',
    requireAuth,
    requireAdmin,
    async (req, res) => {
      try {
        const userId = String(req.params.id || '');
        const target = await getUserById(userId);
        if (!target) {
          return res.status(404).json({error: 'User not found.'});
        }
        if (isMainAdmin(target)) {
          return res.status(400).json({
            error: 'The main Admin password is ADMIN_PASSWORD in the app Secrets. Change it there.',
          });
        }

        const {password} = (req.body || {}) as {password?: string};
        const trimmedPassword = typeof password === 'string' ? password.trim() : '';
        if (trimmedPassword && trimmedPassword.length < 6) {
          return res
            .status(400)
            .json({error: 'Custom password must be at least 6 characters.'});
        }
        if (trimmedPassword.length > 128) {
          return res
            .status(400)
            .json({error: 'Password must be 128 characters or fewer.'});
        }
        const nextPassword = trimmedPassword || generateTemporaryPassword(10);

        const hashed = hashPassword(nextPassword);
        const nextVersion = (target.tokenVersion || 1) + 1;
        await COL.users().doc(userId).set(
          {
            passwordHash: hashed.hash,
            passwordSalt: hashed.salt,
            hasPassword: true,
            tokenVersion: nextVersion,
          },
          {merge: true}
        );
        await revokeAllUserSessions(userId);
        if (target.mobile) await clearFailedLogins(target.mobile);
        if (target.email) await clearFailedLogins(target.email);

        const updatedList = await listAllUsers();
        const refreshed = updatedList.find((u) => u.id === userId) || target;
        res.json({
          user: sanitizeUser(refreshed),
          users: updatedList.map(sanitizeUser),
          generatedCredential: {
            userId: target.id,
            name: target.name,
            loginId: target.email || target.mobile,
            role: target.role,
            temporaryPassword: nextPassword,
          } satisfies GeneratedCredential,
        });
      } catch (err) {
        return sendDatabaseError(res, err);
      }
    }
  );

  app.patch(
    '/api/admin/users/:id',
    requireAuth,
    requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      try {
        const userId = String(req.params.id || '');
        const target = await getUserById(userId);
        if (!target) {
          return res.status(404).json({error: 'User not found.'});
        }

        const {name, mobile, zone, role, active, petrolRatePerKm, jobTitle} = (req.body || {}) as {
          name?: string;
          mobile?: string;
          zone?: string;
          role?: UserRole;
          active?: boolean;
          petrolRatePerKm?: number;
          jobTitle?: string;
        };

        const patch: Partial<StoredUser> = {};
        if (typeof name === 'string' && name.trim()) patch.name = name.trim();
        if (typeof mobile === 'string' && mobile.trim()) patch.mobile = mobile.trim();
        if (typeof zone === 'string' && zone.trim()) patch.zone = zone.trim();
        if (typeof petrolRatePerKm === 'number' && petrolRatePerKm > 0) {
          patch.petrolRatePerKm = Number(petrolRatePerKm.toFixed(2));
        }

        // An empty job title goes back to showing the role.
        if (typeof jobTitle === 'string') patch.jobTitle = jobTitle.trim().slice(0, 60);

        let shouldRevoke = false;
        if (userId !== req.authUser!.id) {
          if (role === 'Admin' || role === 'Field Executive') {
            patch.role = role;
          }
          if (typeof active === 'boolean') {
            patch.active = active;
            if (active === false && target.active) {
              patch.tokenVersion = (target.tokenVersion || 1) + 1;
              shouldRevoke = true;
            }
          }
        }

        await COL.users().doc(userId).set(patch, {merge: true});
        if (shouldRevoke) {
          await revokeAllUserSessions(userId);
        }

        const updatedList = await listAllUsers();
        res.json({users: updatedList.map(sanitizeUser)});
      } catch (err) {
        return sendDatabaseError(res, err);
      }
    }
  );

  app.delete(
    '/api/admin/users/:id',
    requireAuth,
    requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      try {
        const userId = String(req.params.id || '');
        if (userId === req.authUser!.id) {
          return res.status(400).json({error: 'You cannot delete your own account.'});
        }
        const target = await getUserById(userId);
        if (!target) {
          return res.status(404).json({error: 'User not found.'});
        }
        await revokeAllUserSessions(userId);
        await COL.users().doc(userId).delete();
        const updatedList = await listAllUsers();
        res.json({users: updatedList.map(sanitizeUser)});
      } catch (err) {
        return sendDatabaseError(res, err);
      }
    }
  );

  // Admin-only: Clear all operational records while keeping user accounts
  app.post(
    '/api/admin/clear-data',
    requireAuth,
    requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      try {
        const colsToClear = [
          COL.shifts(),
          COL.farmers(),
          COL.visits(),
          COL.expenses(),
          COL.routePoints(),
          COL.photos(),
          COL.deletedExpenses(),
        ];
        for (const col of colsToClear) {
          const snap = await col.select().get();
          let batch = db.batch();
          let count = 0;
          for (const doc of snap.docs) {
            batch.delete(doc.ref);
            count++;
            if (count >= 400) {
              await batch.commit();
              batch = db.batch();
              count = 0;
            }
          }
          if (count > 0) await batch.commit();
        }
        // Tells every server to forget its cached farmers
        await COL.settings()
          .doc(FARMERS_REVISION_DOC_ID)
          .set({epoch: crypto.randomUUID()}, {merge: true});
        res.json(await buildWorkspaceResponse(req.authUser!));
      } catch (err) {
        return sendDatabaseError(res, err);
      }
    }
  );

  // Background retry timer for failed Google Sheet syncs (F6)
  setInterval(() => {
    void (async () => {
      try {
        if (!ENV_SHEET_SYNC_SECRET || Date.now() < sheetNextRetryAtMs) return;
        const cfg = await getWebhookConfig();
        if (cfg.appsScriptUrl && cfg.pendingSheetRetry) {
          await syncWorkspaceToAppsScript();
        }
      } catch {
        // Retry again next tick
      }
    })();
  }, 60_000).unref();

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
    // Send anything that was still waiting for the Sheet when the server stopped
    if (ENV_SHEET_SYNC_SECRET) {
      void prepareDatabaseOnce()
        .then(() => syncWorkspaceToAppsScript())
        .catch(() => undefined);
    }
  });
}

createApp();
