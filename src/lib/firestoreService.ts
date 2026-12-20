import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import type {
  Asset,
  AssetSourceType,
  InviteRole,
  JoinCode,
  ScanMethod,
  ScanRecord,
  UserMembership,
  Workspace,
  WorkspaceAccessItem,
  WorkspaceMember,
} from '../types';
import { LIMITS } from '../types';
import {
  db,
  generateInviteCode,
  generateSafeId,
  handleFirestoreError,
  normalizeCodeKey,
  OperationType,
  sanitizeStr,
} from './firebase';

const BATCH_CHUNK_SIZE = 380;

function trimExtraFields(extra: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  let count = 0;
  for (const [k, v] of Object.entries(extra || {})) {
    const ck = sanitizeStr(k, 60);
    const cv = sanitizeStr(v, 200);
    if (!ck) continue;
    if (count >= LIMITS.extraFieldsMax) break;
    result[ck] = cv;
    count += 1;
  }
  return result;
}

export async function loadUserWorkspaces(user: User): Promise<WorkspaceAccessItem[]> {
  const uid = user.uid;
  const items: WorkspaceAccessItem[] = [];
  const seenIds = new Set<string>();

  // 1. Owned workspaces
  try {
    const q = query(collection(db, 'workspaces'), where('ownerId', '==', uid), limit(30));
    const snap = await getDocs(q);
    snap.forEach((d) => {
      const data = d.data() as Workspace;
      if (!seenIds.has(data.id)) {
        seenIds.add(data.id);
        items.push({ workspace: data, role: 'owner' });
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'workspaces');
  }

  // 2. Joined workspaces via memberships pointer subcollection
  try {
    const memSnap = await getDocs(query(collection(db, 'users', uid, 'memberships'), limit(30)));
    const memberships: UserMembership[] = [];
    memSnap.forEach((d) => memberships.push(d.data() as UserMembership));

    for (const mem of memberships) {
      if (seenIds.has(mem.workspaceId)) continue;
      try {
        const wsSnap = await getDoc(doc(db, 'workspaces', mem.workspaceId));
        if (wsSnap.exists()) {
          seenIds.add(mem.workspaceId);
          items.push({ workspace: wsSnap.data() as Workspace, role: mem.role });
        }
      } catch {
        // Membership might have been revoked; skip gracefully
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `users/${uid}/memberships`);
  }

  // Sort most recently updated first
  items.sort((a, b) => {
    const ta = a.workspace.updatedAt?.toMillis?.() || 0;
    const tb = b.workspace.updatedAt?.toMillis?.() || 0;
    return tb - ta;
  });

  return items;
}

export async function createWorkspace(
  user: User,
  name: string,
  description = ''
): Promise<Workspace> {
  const id = generateSafeId('ws');
  const path = `workspaces/${id}`;
  const payload = {
    id,
    name: sanitizeStr(name, LIMITS.nameMax) || 'Đợt kiểm kê tài sản',
    description: sanitizeStr(description, LIMITS.descriptionMax),
    ownerId: user.uid,
    ownerName: sanitizeStr(user.displayName || user.email?.split('@')[0] || 'Quản trị viên', LIMITS.nameMax),
    tscdFileName: '',
    ccdcFileName: '',
    scanFileName: '',
    tscdCount: 0,
    ccdcCount: 0,
    scanColumns: [] as string[],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'workspaces', id), payload);
    const createdSnap = await getDoc(doc(db, 'workspaces', id));
    if (!createdSnap.exists()) {
      return { ...payload, createdAt: null, updatedAt: null };
    }
    return createdSnap.data() as Workspace;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateWorkspaceMeta(
  workspaceId: string,
  updates: Partial<
    Pick<
      Workspace,
      | 'name'
      | 'description'
      | 'tscdFileName'
      | 'ccdcFileName'
      | 'scanFileName'
      | 'tscdCount'
      | 'ccdcCount'
      | 'scanColumns'
    >
  >
): Promise<void> {
  const path = `workspaces/${workspaceId}`;
  const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (updates.name !== undefined) clean.name = sanitizeStr(updates.name, LIMITS.nameMax) || 'Đợt kiểm kê';
  if (updates.description !== undefined) clean.description = sanitizeStr(updates.description, LIMITS.descriptionMax);
  if (updates.tscdFileName !== undefined) clean.tscdFileName = sanitizeStr(updates.tscdFileName, LIMITS.fileNameMax);
  if (updates.ccdcFileName !== undefined) clean.ccdcFileName = sanitizeStr(updates.ccdcFileName, LIMITS.fileNameMax);
  if (updates.scanFileName !== undefined) clean.scanFileName = sanitizeStr(updates.scanFileName, LIMITS.fileNameMax);
  if (updates.tscdCount !== undefined) clean.tscdCount = Math.max(0, Math.floor(updates.tscdCount));
  if (updates.ccdcCount !== undefined) clean.ccdcCount = Math.max(0, Math.floor(updates.ccdcCount));
  if (updates.scanColumns !== undefined) {
    clean.scanColumns = updates.scanColumns
      .map((c) => sanitizeStr(c, 120))
      .filter(Boolean)
      .slice(0, LIMITS.scanColumnsMax);
  }

  try {
    await updateDoc(doc(db, 'workspaces', workspaceId), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteWorkspace(workspaceId: string): Promise<void> {
  const path = `workspaces/${workspaceId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function fetchWorkspaceById(workspaceId: string): Promise<Workspace | null> {
  const path = `workspaces/${workspaceId}`;
  try {
    const snap = await getDoc(doc(db, 'workspaces', workspaceId));
    return snap.exists() ? (snap.data() as Workspace) : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------
// Join Codes & Collaborators
// ------------------------------------------------------------------
export async function createJoinCode(
  user: User,
  workspace: Workspace,
  role: InviteRole = 'editor'
): Promise<JoinCode> {
  const code = generateInviteCode(8);
  const path = `joinCodes/${code}`;
  const payload = {
    code,
    workspaceId: workspace.id,
    workspaceName: sanitizeStr(workspace.name, LIMITS.nameMax),
    ownerId: user.uid,
    role,
    active: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'joinCodes', code), payload);
    return { ...payload, createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function revokeJoinCode(code: string): Promise<void> {
  const path = `joinCodes/${code}`;
  try {
    await updateDoc(doc(db, 'joinCodes', code), {
      active: false,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function joinWorkspaceByCode(
  user: User,
  rawCode: string
): Promise<WorkspaceAccessItem> {
  const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (code.length < 6 || code.length > 24) {
    throw new Error('Mã mời không hợp lệ (cần 6–24 ký tự chữ và số).');
  }

  let joinData: JoinCode | null = null;
  try {
    const snap = await getDoc(doc(db, 'joinCodes', code));
    if (!snap.exists()) {
      throw new Error('Không tìm thấy mã mời này. Vui lòng kiểm tra lại.');
    }
    joinData = snap.data() as JoinCode;
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Không tìm thấy')) throw err;
    handleFirestoreError(err, OperationType.GET, `joinCodes/${code}`);
  }

  if (!joinData.active) {
    throw new Error('Mã mời này đã bị vô hiệu hóa.');
  }
  if (joinData.ownerId === user.uid) {
    const ownWs = await getDoc(doc(db, 'workspaces', joinData.workspaceId));
    if (ownWs.exists()) {
      return { workspace: ownWs.data() as Workspace, role: 'owner' };
    }
  }

  const displayName = sanitizeStr(
    user.displayName || user.email?.split('@')[0] || 'Thành viên',
    LIMITS.nameMax
  );
  const batch = writeBatch(db);
  batch.set(doc(db, 'workspaces', joinData.workspaceId, 'members', user.uid), {
    userId: user.uid,
    workspaceId: joinData.workspaceId,
    displayName,
    role: joinData.role,
    inviteCode: code,
    joinedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'users', user.uid, 'memberships', joinData.workspaceId), {
    workspaceId: joinData.workspaceId,
    workspaceName: sanitizeStr(joinData.workspaceName, LIMITS.nameMax),
    role: joinData.role,
    inviteCode: code,
    joinedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `workspaces/${joinData.workspaceId}/members/${user.uid}`);
  }

  const wsSnap = await getDoc(doc(db, 'workspaces', joinData.workspaceId));
  if (!wsSnap.exists()) {
    throw new Error('Không thể tải đợt kiểm kê sau khi tham gia.');
  }
  return { workspace: wsSnap.data() as Workspace, role: joinData.role };
}

export async function loadWorkspaceMembers(workspaceId: string): Promise<WorkspaceMember[]> {
  const path = `workspaces/${workspaceId}/members`;
  try {
    const q = query(
      collection(db, 'workspaces', workspaceId, 'members'),
      where('workspaceId', '==', workspaceId),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as WorkspaceMember);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function removeWorkspaceMember(workspaceId: string, memberUid: string): Promise<void> {
  const path = `workspaces/${workspaceId}/members/${memberUid}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'members', memberUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ------------------------------------------------------------------
// Assets (TSCD & CCDC Master Catalogs)
// ------------------------------------------------------------------
export async function loadWorkspaceAssets(workspaceId: string, maxDocs = 1500): Promise<Asset[]> {
  const path = `workspaces/${workspaceId}/assets`;
  try {
    const q = query(
      collection(db, 'workspaces', workspaceId, 'assets'),
      where('workspaceId', '==', workspaceId),
      limit(maxDocs)
    );
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => d.data() as Asset);
    items.sort((a, b) => a.code.localeCompare(b.code, 'vi'));
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function countAssetsBySource(workspaceId: string): Promise<{ tscd: number; ccdc: number }> {
  const col = collection(db, 'workspaces', workspaceId, 'assets');
  try {
    const [tscdSnap, ccdcSnap] = await Promise.all([
      getCountFromServer(query(col, where('workspaceId', '==', workspaceId), where('sourceType', '==', 'TSCD'))),
      getCountFromServer(query(col, where('workspaceId', '==', workspaceId), where('sourceType', '==', 'CCDC'))),
    ]);
    return {
      tscd: tscdSnap.data().count,
      ccdc: ccdcSnap.data().count,
    };
  } catch {
    return { tscd: 0, ccdc: 0 };
  }
}

export async function lookupAssetInFirestore(workspaceId: string, rawCode: string): Promise<Asset | null> {
  const codeKey = normalizeCodeKey(rawCode);
  if (!codeKey) return null;
  const path = `workspaces/${workspaceId}/assets`;
  try {
    const q = query(
      collection(db, 'workspaces', workspaceId, 'assets'),
      where('workspaceId', '==', workspaceId),
      where('codeKey', '==', codeKey),
      limit(3)
    );
    const snap = await getDocs(q);
    if (snap.empty) return null;
    return snap.docs[0].data() as Asset;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function uploadAssetsBatch(
  workspaceId: string,
  sourceType: AssetSourceType,
  fileName: string,
  assets: Omit<Asset, 'createdAt' | 'updatedAt'>[],
  mode: 'replace' | 'append',
  onProgress?: (label: string, current: number, total: number) => void
): Promise<{ tscdCount: number; ccdcCount: number }> {
  const colRef = collection(db, 'workspaces', workspaceId, 'assets');
  const path = `workspaces/${workspaceId}/assets`;

  // If replacing existing records of this sourceType, delete them in batches first
  if (mode === 'replace') {
    onProgress?.(`Đang xóa dữ liệu ${sourceType === 'TSCD' ? 'TSCĐ' : 'CCDC'} cũ...`, 0, 1);
    try {
      const existingSnap = await getDocs(
        query(colRef, where('workspaceId', '==', workspaceId), where('sourceType', '==', sourceType), limit(5000))
      );
      const docsToDelete = existingSnap.docs;
      for (let i = 0; i < docsToDelete.length; i += BATCH_CHUNK_SIZE) {
        const chunk = docsToDelete.slice(i, i + BATCH_CHUNK_SIZE);
        const batch = writeBatch(db);
        chunk.forEach((d) => batch.delete(d.ref));
        await batch.commit();
        onProgress?.(
          `Đang dọn dữ liệu ${sourceType === 'TSCD' ? 'TSCĐ' : 'CCDC'} cũ...`,
          Math.min(i + chunk.length, docsToDelete.length),
          docsToDelete.length
        );
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  }

  // Insert new assets in chunks
  const total = assets.length;
  for (let i = 0; i < total; i += BATCH_CHUNK_SIZE) {
    const chunk = assets.slice(i, i + BATCH_CHUNK_SIZE);
    const batch = writeBatch(db);
    chunk.forEach((a) => {
      batch.set(doc(colRef, a.id), {
        ...a,
        extraFields: trimExtraFields(a.extraFields),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
    onProgress?.(
      `Đang lưu ${sourceType === 'TSCD' ? 'TSCĐ' : 'CCDC'} lên đám mây...`,
      Math.min(i + chunk.length, total),
      total
    );
  }

  const counts = await countAssetsBySource(workspaceId);
  await updateWorkspaceMeta(
    workspaceId,
    sourceType === 'TSCD'
      ? { tscdFileName: fileName, tscdCount: counts.tscd, ccdcCount: counts.ccdc }
      : { ccdcFileName: fileName, tscdCount: counts.tscd, ccdcCount: counts.ccdc }
  );

  return { tscdCount: counts.tscd, ccdcCount: counts.ccdc };
}

export async function addSingleAsset(
  user: User,
  workspaceId: string,
  data: {
    sourceType: AssetSourceType;
    code: string;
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
  }
): Promise<Asset> {
  const id = generateSafeId(data.sourceType === 'TSCD' ? 'tscd' : 'ccdc');
  const code = sanitizeStr(data.code, LIMITS.codeMax);
  const payload = {
    id,
    workspaceId,
    sourceType: data.sourceType,
    code,
    codeKey: normalizeCodeKey(code),
    name: sanitizeStr(data.name, LIMITS.assetNameMax) || code,
    department: sanitizeStr(data.department, LIMITS.departmentMax),
    location: sanitizeStr(data.location, LIMITS.locationMax),
    custodian: sanitizeStr(data.custodian, LIMITS.custodianMax),
    quantity: Number.isFinite(data.quantity) ? data.quantity : 1,
    unit: sanitizeStr(data.unit, LIMITS.unitMax),
    originalValue: Number.isFinite(data.originalValue) ? data.originalValue : 0,
    serial: sanitizeStr(data.serial, LIMITS.serialMax),
    status: sanitizeStr(data.status, LIMITS.statusMax) || 'Đang sử dụng',
    note: sanitizeStr(data.note, LIMITS.noteMax),
    extraFields: {} as Record<string, string>,
    uploadedBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'workspaces', workspaceId, 'assets', id), payload);
    const counts = await countAssetsBySource(workspaceId);
    await updateWorkspaceMeta(workspaceId, { tscdCount: counts.tscd, ccdcCount: counts.ccdc });
    return { ...payload, createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `workspaces/${workspaceId}/assets/${id}`);
  }
}

export async function deleteAssetRecord(workspaceId: string, assetId: string): Promise<void> {
  const path = `workspaces/${workspaceId}/assets/${assetId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'assets', assetId));
    const counts = await countAssetsBySource(workspaceId);
    await updateWorkspaceMeta(workspaceId, { tscdCount: counts.tscd, ccdcCount: counts.ccdc });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ------------------------------------------------------------------
// Scans (Real-Time Synced Inventory Results)
// ------------------------------------------------------------------
export function subscribeToScans(
  workspaceId: string,
  onData: (scans: ScanRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const path = `workspaces/${workspaceId}/scans`;
  const q = query(
    collection(db, 'workspaces', workspaceId, 'scans'),
    where('workspaceId', '==', workspaceId),
    limit(500)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => d.data() as ScanRecord);
      items.sort((a, b) => {
        const ta = a.createdAt?.toMillis?.() || Date.now();
        const tb = b.createdAt?.toMillis?.() || Date.now();
        return tb - ta;
      });
      onData(items);
    },
    (error) => {
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function recordScan(
  user: User,
  workspaceId: string,
  rawCode: string,
  matchedAsset: Asset | null,
  method: ScanMethod,
  overrides?: { location?: string; condition?: string; note?: string }
): Promise<ScanRecord> {
  const id = generateSafeId('sc');
  const code = sanitizeStr(rawCode, LIMITS.codeMax);
  const path = `workspaces/${workspaceId}/scans/${id}`;
  const scannerName = sanitizeStr(
    user.displayName || user.email?.split('@')[0] || 'Nhân viên',
    LIMITS.nameMax
  );

  const payload = {
    id,
    workspaceId,
    assetId: matchedAsset?.id || '',
    code: matchedAsset?.code || code,
    codeKey: normalizeCodeKey(code),
    sourceType: matchedAsset ? matchedAsset.sourceType : ('NOT_FOUND' as const),
    name: matchedAsset ? sanitizeStr(matchedAsset.name, LIMITS.assetNameMax) : '',
    department: matchedAsset ? sanitizeStr(matchedAsset.department, LIMITS.departmentMax) : '',
    location: sanitizeStr(overrides?.location ?? matchedAsset?.location ?? '', LIMITS.locationMax),
    custodian: matchedAsset ? sanitizeStr(matchedAsset.custodian, LIMITS.custodianMax) : '',
    quantity: matchedAsset ? matchedAsset.quantity : 1,
    unit: matchedAsset ? sanitizeStr(matchedAsset.unit, LIMITS.unitMax) : '',
    originalValue: matchedAsset ? matchedAsset.originalValue : 0,
    serial: matchedAsset ? sanitizeStr(matchedAsset.serial, LIMITS.serialMax) : '',
    condition: sanitizeStr(
      overrides?.condition ?? matchedAsset?.status ?? (matchedAsset ? 'Đang sử dụng' : 'Chưa xác định'),
      LIMITS.conditionMax
    ),
    note: sanitizeStr(overrides?.note ?? '', LIMITS.noteMax),
    scanMethod: method,
    scannedBy: user.uid,
    scannedByName: scannerName,
    extraFields: trimExtraFields(matchedAsset?.extraFields || {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'workspaces', workspaceId, 'scans', id), payload);
    return { ...payload, createdAt: null, updatedAt: null };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function uploadScansBatch(
  workspaceId: string,
  fileName: string,
  customColumns: string[],
  scans: Omit<ScanRecord, 'createdAt' | 'updatedAt'>[],
  mode: 'replace' | 'append',
  onProgress?: (label: string, current: number, total: number) => void
): Promise<void> {
  const colRef = collection(db, 'workspaces', workspaceId, 'scans');
  const path = `workspaces/${workspaceId}/scans`;

  if (mode === 'replace') {
    onProgress?.('Đang xóa danh sách Scan cũ...', 0, 1);
    try {
      const existingSnap = await getDocs(
        query(colRef, where('workspaceId', '==', workspaceId), limit(2000))
      );
      for (let i = 0; i < existingSnap.docs.length; i += BATCH_CHUNK_SIZE) {
        const chunk = existingSnap.docs.slice(i, i + BATCH_CHUNK_SIZE);
        const batch = writeBatch(db);
        chunk.forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  }

  const total = scans.length;
  for (let i = 0; i < total; i += BATCH_CHUNK_SIZE) {
    const chunk = scans.slice(i, i + BATCH_CHUNK_SIZE);
    const batch = writeBatch(db);
    chunk.forEach((s) => {
      batch.set(doc(colRef, s.id), {
        ...s,
        extraFields: trimExtraFields(s.extraFields),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
    onProgress?.('Đang nhập dữ liệu file Scan...', Math.min(i + chunk.length, total), total);
  }

  await updateWorkspaceMeta(workspaceId, {
    scanFileName: fileName,
    scanColumns: customColumns.slice(0, LIMITS.scanColumnsMax),
  });
}

export async function updateScanRecord(
  workspaceId: string,
  scanId: string,
  updates: Partial<
    Pick<
      ScanRecord,
      | 'assetId'
      | 'sourceType'
      | 'name'
      | 'department'
      | 'location'
      | 'custodian'
      | 'quantity'
      | 'unit'
      | 'originalValue'
      | 'serial'
      | 'condition'
      | 'note'
      | 'extraFields'
    >
  >
): Promise<void> {
  const path = `workspaces/${workspaceId}/scans/${scanId}`;
  const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (updates.assetId !== undefined) clean.assetId = sanitizeStr(updates.assetId, LIMITS.idMax);
  if (updates.sourceType !== undefined) clean.sourceType = updates.sourceType;
  if (updates.name !== undefined) clean.name = sanitizeStr(updates.name, LIMITS.assetNameMax);
  if (updates.department !== undefined) clean.department = sanitizeStr(updates.department, LIMITS.departmentMax);
  if (updates.location !== undefined) clean.location = sanitizeStr(updates.location, LIMITS.locationMax);
  if (updates.custodian !== undefined) clean.custodian = sanitizeStr(updates.custodian, LIMITS.custodianMax);
  if (updates.quantity !== undefined) clean.quantity = Number.isFinite(updates.quantity) ? updates.quantity : 1;
  if (updates.unit !== undefined) clean.unit = sanitizeStr(updates.unit, LIMITS.unitMax);
  if (updates.originalValue !== undefined) {
    clean.originalValue = Number.isFinite(updates.originalValue) ? updates.originalValue : 0;
  }
  if (updates.serial !== undefined) clean.serial = sanitizeStr(updates.serial, LIMITS.serialMax);
  if (updates.condition !== undefined) clean.condition = sanitizeStr(updates.condition, LIMITS.conditionMax);
  if (updates.note !== undefined) clean.note = sanitizeStr(updates.note, LIMITS.noteMax);
  if (updates.extraFields !== undefined) clean.extraFields = trimExtraFields(updates.extraFields);

  try {
    await updateDoc(doc(db, 'workspaces', workspaceId, 'scans', scanId), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteScanRecord(workspaceId: string, scanId: string): Promise<void> {
  const path = `workspaces/${workspaceId}/scans/${scanId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'scans', scanId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function rematchUnfoundScans(
  workspaceId: string,
  unfoundScans: ScanRecord[],
  lookupLocal: (codeKey: string) => Asset | undefined
): Promise<number> {
  let matchedCount = 0;
  const toUpdate: { scan: ScanRecord; asset: Asset }[] = [];
  for (const s of unfoundScans) {
    if (s.sourceType !== 'NOT_FOUND') continue;
    let found = lookupLocal(s.codeKey);
    if (!found) {
      found = (await lookupAssetInFirestore(workspaceId, s.code)) || undefined;
    }
    if (found) {
      toUpdate.push({ scan: s, asset: found });
    }
  }
  for (let i = 0; i < toUpdate.length; i += BATCH_CHUNK_SIZE) {
    const chunk = toUpdate.slice(i, i + BATCH_CHUNK_SIZE);
    const batch = writeBatch(db);
    chunk.forEach(({ scan, asset }) => {
      batch.update(doc(db, 'workspaces', workspaceId, 'scans', scan.id), {
        assetId: asset.id,
        sourceType: asset.sourceType,
        name: sanitizeStr(asset.name, LIMITS.assetNameMax),
        department: sanitizeStr(asset.department, LIMITS.departmentMax),
        location: scan.location || sanitizeStr(asset.location, LIMITS.locationMax),
        custodian: sanitizeStr(asset.custodian, LIMITS.custodianMax),
        quantity: asset.quantity,
        unit: sanitizeStr(asset.unit, LIMITS.unitMax),
        originalValue: asset.originalValue,
        serial: sanitizeStr(asset.serial, LIMITS.serialMax),
        condition: scan.condition === 'Chưa xác định' ? sanitizeStr(asset.status || 'Đang sử dụng', LIMITS.conditionMax) : scan.condition,
        extraFields: trimExtraFields({ ...asset.extraFields, ...scan.extraFields }),
        updatedAt: serverTimestamp(),
      });
    });
    try {
      await batch.commit();
      matchedCount += chunk.length;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `workspaces/${workspaceId}/scans`);
    }
  }
  return matchedCount;
}
