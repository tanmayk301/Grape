export type GrowthStage =
  | 'Pruning'
  | 'Flowering & Berry Set'
  | 'Veraison'
  | 'Ready for Harvest'
  | 'Harvested';

export type ExportGrade =
  | 'EU Grade'
  | 'Africa Grade'
  | 'Russia Grade'
  | 'Middle East Grade';

export const EXPORT_GRADE_OPTIONS: ExportGrade[] = [
  'EU Grade',
  'Africa Grade',
  'Russia Grade',
  'Middle East Grade',
];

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
}

export interface RouteBreadcrumb {
  lat: number;
  lng: number;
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

export interface DayShiftRecord {
  id: string;
  userId?: string;
  officerName?: string;
  date: string;
  startTime: string;
  endTime: string | null;
  startKm: number;
  endKm: number | null;
  distanceKm: number | null;
  startPhotoDataUrl?: string;
  endPhotoDataUrl?: string;
  status: 'Active' | 'Completed';
}

export interface FieldOfficerProfile {
  id: string;
  name: string;
  role: string;
  mobile: string;
  zone: string;
  status: OfficerStatus;
  petrolRatePerKm: number;
  currentLocation: LatLng & {
    updatedAt: string;
    speedKmh: number;
  };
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
  gpsLocation: LatLng;
  plots: VineyardPlot[];
  createdByUserId?: string;
  createdByName?: string;
  createdAt: string;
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
  status?: 'In Progress' | 'Completed';
  gpsLocation: LatLng;
  plotsInspected: PlotVisitSnapshot[];
  notes: string;
  photoDataUrl?: string;
  photoFileName?: string;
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
  billPhotoDataUrl?: string;
  billFileName?: string;
  notes: string;
  status: 'Submitted' | 'Approved';
  createdAt: string;
}

export interface SheetWebhookConfig {
  appsScriptUrl: string;
  lastAutoSyncAt: string | null;
  lastSyncStatus: 'Idle' | 'Synced' | 'Error';
  lastError?: string;
  lastUsersSyncAt?: string | null;
  lastUsersSyncStatus?: 'Idle' | 'Synced' | 'Error';
  lastUsersSyncError?: string;
  usersSyncCount?: number;
}

export interface UserFieldWorkspace {
  currentUser: UserAccount;
  profile: FieldOfficerProfile;
  shifts: DayShiftRecord[];
  farmers: Farmer[];
  visits: FarmerVisit[];
  expenses: FieldExpense[];
  users?: UserAccount[];
  sheetWebhookConfig?: SheetWebhookConfig;
}
