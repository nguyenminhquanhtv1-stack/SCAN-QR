import type { Timestamp } from 'firebase/firestore';

export type AssetSourceType = 'TSCD' | 'CCDC';
export type ScanSourceType = AssetSourceType | 'NOT_FOUND';
export type ScanMethod = 'camera' | 'manual' | 'excel';
export type MemberRole = 'owner' | 'editor' | 'viewer';
export type InviteRole = 'editor' | 'viewer';
export type AppTab = 'scan' | 'upload' | 'results' | 'catalog';

export const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

export const LIMITS = {
  idMax: 128,
  nameMax: 120,
  descriptionMax: 300,
  fileNameMax: 200,
  codeMax: 120,
  assetNameMax: 300,
  departmentMax: 160,
  locationMax: 160,
  custodianMax: 160,
  unitMax: 60,
  serialMax: 120,
  statusMax: 100,
  conditionMax: 120,
  noteMax: 500,
  extraFieldsMax: 20,
  scanColumnsMax: 25,
} as const;

export const CONDITION_OPTIONS = [
  'Đang sử dụng',
  'Tốt',
  'Cần bảo trì',
  'Hư hỏng',
  'Chờ thanh lý',
  'Mất / Thất lạc',
  'Chưa xác định',
] as const;

export interface Workspace {
  id: string;
  name: string;
  description: string;
  ownerId: string;
  ownerName: string;
  tscdFileName: string;
  ccdcFileName: string;
  scanFileName: string;
  tscdCount: number;
  ccdcCount: number;
  scanColumns: string[];
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface WorkspaceAccessItem {
  workspace: Workspace;
  role: MemberRole;
}

export interface WorkspaceMember {
  userId: string;
  workspaceId: string;
  displayName: string;
  role: InviteRole;
  inviteCode: string;
  joinedAt?: Timestamp | null;
}

export interface UserMembership {
  workspaceId: string;
  workspaceName: string;
  role: InviteRole;
  inviteCode: string;
  joinedAt?: Timestamp | null;
}

export interface JoinCode {
  code: string;
  workspaceId: string;
  workspaceName: string;
  ownerId: string;
  role: InviteRole;
  active: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface Asset {
  id: string;
  workspaceId: string;
  sourceType: AssetSourceType;
  code: string;
  codeKey: string;
  name: string;
  department: string;
  location: string;
  custodian: string;
  quantity: number;
  unit: string;
  originalValue: number;
  serial: string;
  status: string;
  note: string;
  extraFields: Record<string, string>;
  uploadedBy: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface ScanRecord {
  id: string;
  workspaceId: string;
  assetId: string;
  code: string;
  codeKey: string;
  sourceType: ScanSourceType;
  name: string;
  department: string;
  location: string;
  custodian: string;
  quantity: number;
  unit: string;
  originalValue: number;
  serial: string;
  condition: string;
  note: string;
  scanMethod: ScanMethod;
  scannedBy: string;
  scannedByName: string;
  extraFields: Record<string, string>;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type MappedFieldKey =
  | 'code'
  | 'name'
  | 'department'
  | 'location'
  | 'custodian'
  | 'quantity'
  | 'unit'
  | 'originalValue'
  | 'serial'
  | 'status'
  | 'note';

export type ExcelColumnMapping = Record<MappedFieldKey, string>;

export interface ExcelParsedSheet {
  fileName: string;
  sheetNames: string[];
  selectedSheet: string;
  headerRowIndex: number;
  rawRows: string[][];
  headers: string[];
  mapping: ExcelColumnMapping;
}

export type ExcelUploadSlot = 'TSCD' | 'CCDC' | 'SCAN';
