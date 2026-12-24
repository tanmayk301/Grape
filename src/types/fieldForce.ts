export type GrowthStage =
  | 'Pruning'
  | 'Flowering & Berry Set'
  | 'Veraison'
  | 'Ready for Harvest'
  | 'Harvested';

export type ExportGrade =
  | 'EU Grade'
  | 'UK/Canada Grade'
  | 'Russia Grade'
  | 'Middle East Grade'
  | 'China Grade'
  | 'Local Grade'
  // No longer offered, but older plots and visits may still have it.
  | 'Africa Grade';

export const EXPORT_GRADE_OPTIONS: ExportGrade[] = [
  'EU Grade',
  'UK/Canada Grade',
  'Russia Grade',
  'Middle East Grade',
  'China Grade',
  'Local Grade',
];

export const VARIETY_OPTIONS = [
  'Thompson Seedless',
  'Sharad Seedless',
  'Sonaka',
  'Crimson Seedless',
  'Flame Seedless',
  'Jumbo Black',
  'Manik Chaman',
  'RK',
  'Chopde Seedless',
  'Sudhakar',
  'SSH',
  'Anushka',
  'ARRA 35',
  'ARRA 36',
  'Allison',
  'Other Patented Variety',
];

/** Keeps a record's saved value selectable even if it is no longer offered. */
export function optionsWithCurrent<T extends string>(options: T[], current: T): T[] {
  return !current || options.includes(current) ? options : [...options, current];
}

export type VisitType =
  | 'Deal Finalization / Negotiation'
  | 'Pruning Verification'
  | 'Agronomy Advisory'
  | 'Pre-Harvest Brix Audit'
  | 'Export Lot Procurement';

export type OfficerStatus = 'In Field' | 'At Vineyard' | 'Transit' | 'Off Duty';

export type SoilType =
  | 'Black Cotton (Regur)'
  | 'Medium Black Loam'
  | 'Red Sandy Loam'
  | 'Alluvial Clay Loam'
  | 'Calcareous Murum';

export type ExpenseCategory =
  | 'Food Allowance'
  | 'Petrol Allowance'
  | 'Other';

export interface LatLng {
  lat: number;
  lng: number;
  accuracy?: number;
}

export interface RouteBreadcrumb {
  id: string;
  userId?: string;
  officerName?: string;
  lat: number;
  lng: number;
  accuracy?: number;
  timestamp: string;
  label?: string;
}

export type UserRole = 'Admin' | 'Field Executive';

export interface UserAccount {
  id: string;
  name: string;
  mobile: string;
  email?: string;
  role: UserRole;
  /** Shown instead of the role. Has no effect on permissions. */
  jobTitle?: string;
  zone: string;
  petrolRatePerKm: number;
  active: boolean;
  hasPassword: boolean;
  source?: 'local' | 'sheet';
  createdAt: string;
}

export interface GeneratedCredential {
  userId: string;
  name: string;
  loginId: string;
  role: UserRole;
  temporaryPassword: string;
}

export interface OdometerAdjustment {
  oldStartKm?: number | null;
  oldEndKm?: number | null;
  newStartKm?: number | null;
  newEndKm?: number | null;
  reason: string;
  editedByUserId: string;
  editedByName: string;
  editedAt: string;
}

export interface DayShiftRecord {
  id: string;
  userId?: string;
  officerName?: string;
  date: string;
  startTime: string;
  endTime: string | null;
  syncedAt?: string;
  startKm: number;
  endKm: number | null;
  distanceKm: number | null;
  startGps?: LatLng | null;
  endGps?: LatLng | null;
  startPhotoId?: string;
  endPhotoId?: string;
  startPhotoDataUrl?: string;
  endPhotoDataUrl?: string;
  startPhotoDriveLink?: string;
  endPhotoDriveLink?: string;
  needsReadingCheck?: boolean;
  adjustments?: OdometerAdjustment[];
  status: 'Active' | 'Completed';
}

export interface ActiveStaffShiftSummary {
  id: string;
  userId: string;
  officerName: string;
  date: string;
  startTime: string;
  startKm: number;
}

export interface FieldOfficerProfile {
  id: string;
  name: string;
  role: string;
  jobTitle?: string;
  mobile: string;
  zone: string;
  status: OfficerStatus;
  petrolRatePerKm: number;
  currentLocation:
    | (LatLng & {
        updatedAt: string;
        speedKmh: number;
      })
    | null;
  routeTrail: RouteBreadcrumb[];
}

export interface VineyardPlot {
  id: string;
  plotCode: string;
  plotName: string;
  varietyName: string;
  acreage: number;
  numberOfPlants: number;
  plantationAgeYears: number;
  dateOfPruning: string;
  maturityDays?: number;
  dateOfHarvest: string;
  stage: GrowthStage | '';
  expectedYieldPerAcreMt?: number;
  expectedYieldMt: number;
  expectedHarvestYieldMt: number;
  procuredQtyKg: number;
  brixLevel: number;
  exportGrade: ExportGrade;
}

export interface Farmer {
  id: string;
  farmerName: string;
  mobile: string;
  village: string;
  taluka: string;
  district: string;
  soilType: SoilType;
  gpsLocation: LatLng | null;
  plots: VineyardPlot[];
  createdByUserId?: string;
  createdByName?: string;
  createdAt: string;
  syncedAt?: string;
}

export interface PlotVisitSnapshot {
  plotId: string;
  plotCode: string;
  plotName: string;
  varietyName: string;
  dateOfPruning: string;
  maturityDays?: number;
  dateOfHarvest: string;
  stage: GrowthStage | '';
  expectedHarvestYieldMt: number;
  brixLevel: number;
  exportGrade: ExportGrade;
}

export interface FarmerVisit {
  id: string;
  userId?: string;
  officerName?: string;
  farmerId: string;
  farmerName: string;
  farmerMobile: string;
  village: string;
  visitType: VisitType;
  checkInTime: string;
  checkOutTime: string | null;
  syncedAt?: string;
  status?: 'In Progress' | 'Completed';
  gpsLocation: LatLng | null;
  plotsInspected: PlotVisitSnapshot[];
  notes: string;
  photoId?: string;
  photoDataUrl?: string;
  photoFileName?: string;
  photoDriveLink?: string;
}

export interface FieldExpense {
  id: string;
  userId?: string;
  officerName?: string;
  date: string;
  category: ExpenseCategory;
  amountInr: number;
  distanceKm?: number;
  ratePerKm?: number;
  billPhotoId?: string;
  billPhotoDataUrl?: string;
  billFileName?: string;
  billDriveLink?: string;
  notes: string;
  status: 'Submitted' | 'Approved' | 'Rejected';
  decisionReason?: string;
  decidedByUserId?: string;
  decidedByName?: string;
  decidedAt?: string;
  createdAt: string;
  syncedAt?: string;
}

export interface SheetWebhookConfig {
  appsScriptUrl: string;
  lastAutoSyncAt: string | null;
  lastSyncStatus: 'Idle' | 'Synced' | 'Error';
  lastError?: string;
  pendingSheetRetry?: boolean;
  lastUsersSyncAt?: string | null;
  lastUsersSyncStatus?: 'Idle' | 'Synced' | 'Error';
  lastUsersSyncError?: string;
  usersSyncCount?: number;
}

export interface UserFieldWorkspace {
  currentUser: UserAccount;
  profile: FieldOfficerProfile;
  shifts: DayShiftRecord[];
  otherActiveShifts?: ActiveStaffShiftSummary[];
  farmers: Farmer[];
  visits: FarmerVisit[];
  expenses: FieldExpense[];
  /** Records from this time on are loaded; older ones come from /api/me/older. */
  loadedSince?: string;
  hasOlder?: boolean;
  users?: UserAccount[];
  sheetWebhookConfig?: SheetWebhookConfig;
}

export interface OlderRecords {
  shifts: DayShiftRecord[];
  visits: FarmerVisit[];
  expenses: FieldExpense[];
  loadedSince: string;
  hasOlder: boolean;
}
