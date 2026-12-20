import * as XLSX from 'xlsx';
import type {
  Asset,
  AssetSourceType,
  ExcelColumnMapping,
  ExcelParsedSheet,
  ExcelUploadSlot,
  MappedFieldKey,
  ScanRecord,
} from '../types';
import { LIMITS } from '../types';
import { generateSafeId, normalizeCodeKey, sanitizeNum, sanitizeStr } from './firebase';

function stripVietnamese(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

const HEADER_SYNONYMS: Record<MappedFieldKey, string[]> = {
  code: [
    'ma tai san', 'ma ts', 'ma tscd', 'ma ccdc', 'ma thiet bi', 'ma tb',
    'ma vach', 'barcode', 'qr code', 'qrcode', 'qr', 'so the', 'code',
    'asset code', 'asset id', 'ma so', 'ma hang', 'ma vat tu', 'ma',
  ],
  name: [
    'ten tai san', 'ten ts', 'ten tscd', 'ten ccdc', 'ten thiet bi', 'ten tb',
    'ten hang', 'ten vat tu', 'dien giai', 'mo ta', 'name', 'asset name',
    'ten', 'description', 'noi dung',
  ],
  department: [
    'phong ban', 'bo phan', 'don vi su dung', 'don vi', 'khoa', 'to',
    'department', 'dept', 'bo phan su dung', 'phong',
  ],
  location: [
    'vi tri', 'vi tri dat', 'noi su dung', 'dia diem', 'khu vuc', 'phong',
    'location', 'room', 'tang', 'toa nha', 'site', 'kho',
  ],
  custodian: [
    'nguoi su dung', 'nguoi quan ly', 'nguoi phu trach', 'can bo quan ly',
    'chu so huu', 'custodian', 'owner', 'user', 'assignee', 'nhan vien',
    'nguoi giu', 'nguoi nhan',
  ],
  quantity: [
    'so luong', 'sl', 'qty', 'quantity', 'so luong thuc te', 'sl kiem ke',
    'so luong so sach', 'ton kho', 'sl ton',
  ],
  unit: ['dvt', 'don vi tinh', 'unit', 'uom'],
  originalValue: [
    'nguyen gia', 'gia tri', 'thanh tien', 'gia mua', 'don gia', 'gia tri con lai',
    'original value', 'cost', 'value', 'price', 'amount', 'gia',
  ],
  serial: [
    'serial', 'so serial', 's/n', 'sn', 'so may', 'model', 'so khung', 'so hieu',
    'ma serial', 'imei', 'part number',
  ],
  status: [
    'tinh trang', 'trang thai', 'hien trang', 'status', 'condition', 'chat luong',
    'tinh trang thuc te', 'ket qua',
  ],
  note: ['ghi chu', 'note', 'notes', 'remark', 'chu thich', 'y kien'],
};

export function createEmptyMapping(): ExcelColumnMapping {
  return {
    code: '',
    name: '',
    department: '',
    location: '',
    custodian: '',
    quantity: '',
    unit: '',
    originalValue: '',
    serial: '',
    status: '',
    note: '',
  };
}

export function autoMapHeaders(headers: string[]): ExcelColumnMapping {
  const mapping = createEmptyMapping();
  const normalizedHeaders = headers.map((h) => ({ raw: h, norm: stripVietnamese(h) }));
  const used = new Set<string>();

  const keys = Object.keys(HEADER_SYNONYMS) as MappedFieldKey[];
  // Exact match pass first
  for (const key of keys) {
    for (const synonym of HEADER_SYNONYMS[key]) {
      const hit = normalizedHeaders.find((h) => h.norm === synonym && !used.has(h.raw));
      if (hit) {
        mapping[key] = hit.raw;
        used.add(hit.raw);
        break;
      }
    }
  }
  // Substring match pass
  for (const key of keys) {
    if (mapping[key]) continue;
    for (const synonym of HEADER_SYNONYMS[key]) {
      if (synonym.length < 3) continue;
      const hit = normalizedHeaders.find(
        (h) => !used.has(h.raw) && (h.norm.includes(synonym) || (h.norm.length >= 4 && synonym.includes(h.norm)))
      );
      if (hit) {
        mapping[key] = hit.raw;
        used.add(hit.raw);
        break;
      }
    }
  }
  return mapping;
}

export function detectHeaderRowIndex(rawRows: string[][]): number {
  let bestIdx = 0;
  let bestScore = -1;
  const maxInspect = Math.min(rawRows.length, 15);
  for (let i = 0; i < maxInspect; i += 1) {
    const row = rawRows[i];
    if (!row) continue;
    const nonEmpty = row.filter((c) => String(c || '').trim().length > 0);
    if (nonEmpty.length < 2) continue;
    const normCells = nonEmpty.map((c) => stripVietnamese(String(c)));
    let score = nonEmpty.length * 0.5;
    for (const key of Object.keys(HEADER_SYNONYMS) as MappedFieldKey[]) {
      if (normCells.some((cell) => HEADER_SYNONYMS[key].some((syn) => cell === syn || (syn.length >= 4 && cell.includes(syn))))) {
        score += key === 'code' || key === 'name' ? 5 : 2;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export function buildHeadersFromRow(rawRow: string[]): string[] {
  const seen = new Map<string, number>();
  return rawRow.map((cell, idx) => {
    let base = sanitizeStr(cell, 80);
    if (!base) base = `Cột ${idx + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base} (${count + 1})`;
  });
}

export function sheetToRawRows(workbook: XLSX.WorkBook, sheetName: string): string[][] {
  const ws = workbook.Sheets[sheetName];
  if (!ws) return [];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    defval: '',
    blankrows: false,
    raw: false,
  });
  return rows
    .map((r) => (Array.isArray(r) ? r.map((c) => (c === null || c === undefined ? '' : String(c).trim())) : []))
    .filter((r) => r.some((c) => c.length > 0));
}

export async function parseExcelFile(file: File): Promise<{
  workbook: XLSX.WorkBook;
  parsed: ExcelParsedSheet;
}> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
  const sheetNames = workbook.SheetNames;
  if (sheetNames.length === 0) {
    throw new Error('File Excel không có sheet dữ liệu nào.');
  }
  const selectedSheet = sheetNames[0];
  const rawRows = sheetToRawRows(workbook, selectedSheet);
  if (rawRows.length < 2) {
    throw new Error('Sheet đầu tiên chưa có dòng tiêu đề và dữ liệu.');
  }
  const headerRowIndex = detectHeaderRowIndex(rawRows);
  const headers = buildHeadersFromRow(rawRows[headerRowIndex] || []);
  const mapping = autoMapHeaders(headers);

  return {
    workbook,
    parsed: {
      fileName: file.name,
      sheetNames,
      selectedSheet,
      headerRowIndex,
      rawRows,
      headers,
      mapping,
    },
  };
}

export function getRowObject(parsed: ExcelParsedSheet, row: string[]): Record<string, string> {
  const obj: Record<string, string> = {};
  parsed.headers.forEach((h, i) => {
    obj[h] = row[i] ?? '';
  });
  return obj;
}

export function extractExtraFields(
  rowObj: Record<string, string>,
  mapping: ExcelColumnMapping
): Record<string, string> {
  const mappedHeaders = new Set(Object.values(mapping).filter(Boolean));
  const extra: Record<string, string> = {};
  let count = 0;
  for (const [k, v] of Object.entries(rowObj)) {
    if (mappedHeaders.has(k)) continue;
    const cleanKey = sanitizeStr(k, 60);
    const cleanVal = sanitizeStr(v, 200);
    if (!cleanKey || !cleanVal) continue;
    if (count >= LIMITS.extraFieldsMax) break;
    extra[cleanKey] = cleanVal;
    count += 1;
  }
  return extra;
}

export function buildAssetsFromParsedSheet(
  parsed: ExcelParsedSheet,
  workspaceId: string,
  sourceType: AssetSourceType,
  uploadedBy: string
): Omit<Asset, 'createdAt' | 'updatedAt'>[] {
  const dataRows = parsed.rawRows.slice(parsed.headerRowIndex + 1);
  const m = parsed.mapping;
  const results: Omit<Asset, 'createdAt' | 'updatedAt'>[] = [];
  const usedCodeKeys = new Set<string>();

  for (const row of dataRows) {
    const obj = getRowObject(parsed, row);
    const rawCode = sanitizeStr(m.code ? obj[m.code] : '', LIMITS.codeMax);
    if (!rawCode) continue;
    const codeKey = normalizeCodeKey(rawCode);
    if (!codeKey) continue;
    // Skip duplicate summary rows if code is literally "tổng cộng" etc.
    const normLow = stripVietnamese(rawCode);
    if (normLow === 'tong' || normLow === 'tong cong' || normLow === 'total') continue;

    // If identical code repeats inside the same Excel, keep first or allow unique doc ID
    const id = generateSafeId(sourceType === 'TSCD' ? 'tscd' : 'ccdc');
    if (usedCodeKeys.has(codeKey)) {
      // Allow duplicates if they represent separate serial items, keep doc ID distinct
    }
    usedCodeKeys.add(codeKey);

    const rawName = sanitizeStr(m.name ? obj[m.name] : '', LIMITS.assetNameMax) || rawCode;
    const quantity = m.quantity ? sanitizeNum(obj[m.quantity], 1) : 1;
    const originalValue = m.originalValue ? sanitizeNum(obj[m.originalValue], 0) : 0;

    results.push({
      id,
      workspaceId,
      sourceType,
      code: rawCode,
      codeKey,
      name: rawName,
      department: sanitizeStr(m.department ? obj[m.department] : '', LIMITS.departmentMax),
      location: sanitizeStr(m.location ? obj[m.location] : '', LIMITS.locationMax),
      custodian: sanitizeStr(m.custodian ? obj[m.custodian] : '', LIMITS.custodianMax),
      quantity: quantity >= 0 ? quantity : 1,
      unit: sanitizeStr(m.unit ? obj[m.unit] : '', LIMITS.unitMax),
      originalValue: originalValue >= 0 ? originalValue : 0,
      serial: sanitizeStr(m.serial ? obj[m.serial] : '', LIMITS.serialMax),
      status: sanitizeStr(m.status ? obj[m.status] : '', LIMITS.statusMax) || 'Đang sử dụng',
      note: sanitizeStr(m.note ? obj[m.note] : '', LIMITS.noteMax),
      extraFields: extractExtraFields(obj, m),
      uploadedBy,
    });
  }
  return results;
}

export function buildScansFromParsedSheet(
  parsed: ExcelParsedSheet,
  workspaceId: string,
  scannedBy: string,
  scannedByName: string,
  lookupAsset: (codeKey: string) => Asset | undefined
): Omit<ScanRecord, 'createdAt' | 'updatedAt'>[] {
  const dataRows = parsed.rawRows.slice(parsed.headerRowIndex + 1);
  const m = parsed.mapping;
  const results: Omit<ScanRecord, 'createdAt' | 'updatedAt'>[] = [];

  for (const row of dataRows) {
    const obj = getRowObject(parsed, row);
    const rawCode = sanitizeStr(m.code ? obj[m.code] : '', LIMITS.codeMax);
    if (!rawCode) continue;
    const codeKey = normalizeCodeKey(rawCode);
    if (!codeKey) continue;
    const normLow = stripVietnamese(rawCode);
    if (normLow === 'tong' || normLow === 'tong cong' || normLow === 'total') continue;

    const matched = lookupAsset(codeKey);
    const extraFields = extractExtraFields(obj, m);

    results.push({
      id: generateSafeId('sc'),
      workspaceId,
      assetId: matched?.id || '',
      code: rawCode,
      codeKey,
      sourceType: matched ? matched.sourceType : 'NOT_FOUND',
      name: sanitizeStr(m.name ? obj[m.name] : '', LIMITS.assetNameMax) || matched?.name || '',
      department: sanitizeStr(m.department ? obj[m.department] : '', LIMITS.departmentMax) || matched?.department || '',
      location: sanitizeStr(m.location ? obj[m.location] : '', LIMITS.locationMax) || matched?.location || '',
      custodian: sanitizeStr(m.custodian ? obj[m.custodian] : '', LIMITS.custodianMax) || matched?.custodian || '',
      quantity: m.quantity ? sanitizeNum(obj[m.quantity], matched?.quantity || 1) : matched?.quantity || 1,
      unit: sanitizeStr(m.unit ? obj[m.unit] : '', LIMITS.unitMax) || matched?.unit || '',
      originalValue: m.originalValue ? sanitizeNum(obj[m.originalValue], matched?.originalValue || 0) : matched?.originalValue || 0,
      serial: sanitizeStr(m.serial ? obj[m.serial] : '', LIMITS.serialMax) || matched?.serial || '',
      condition: sanitizeStr(m.status ? obj[m.status] : '', LIMITS.conditionMax) || matched?.status || 'Đang sử dụng',
      note: sanitizeStr(m.note ? obj[m.note] : '', LIMITS.noteMax),
      scanMethod: 'excel',
      scannedBy,
      scannedByName: sanitizeStr(scannedByName, 120),
      extraFields: { ...(matched?.extraFields || {}), ...extraFields },
    });
  }
  return results;
}

function formatTimestampVi(ts: ScanRecord['createdAt']): string {
  if (!ts) return '';
  try {
    const d = ts.toDate();
    return d.toLocaleString('vi-VN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

export function exportScansToExcel(
  scans: ScanRecord[],
  workspaceName: string,
  extraCustomColumns: string[] = []
): void {
  // Collect all extra column names seen across records
  const extraColsSet = new Set<string>(extraCustomColumns.filter(Boolean));
  scans.forEach((s) => {
    Object.keys(s.extraFields || {}).forEach((k) => extraColsSet.add(k));
  });
  const baseHeaders = new Set([
    'STT',
    'Mã tài sản',
    'Phân loại',
    'Tên tài sản / thiết bị',
    'Phòng ban / Bộ phận',
    'Vị trí',
    'Người sử dụng',
    'Số lượng',
    'ĐVT',
    'Nguyên giá',
    'Serial / Model',
    'Tình trạng thực tế',
    'Ghi chú',
    'Phương thức quét',
    'Người quét',
    'Thời gian quét',
  ]);
  const extraCols = Array.from(extraColsSet).filter((c) => !baseHeaders.has(c)).slice(0, 20);

  const rows = scans.map((s, idx) => {
    const sourceLabel =
      s.sourceType === 'TSCD' ? 'TSCĐ' : s.sourceType === 'CCDC' ? 'CCDC' : 'Không tìm thấy';
    const methodLabel =
      s.scanMethod === 'camera' ? 'Quét camera' : s.scanMethod === 'manual' ? 'Nhập tay / Súng quét' : 'Từ file Excel';
    const row: Record<string, string | number> = {
      STT: idx + 1,
      'Mã tài sản': s.code,
      'Phân loại': sourceLabel,
      'Tên tài sản / thiết bị': s.name,
      'Phòng ban / Bộ phận': s.department,
      'Vị trí': s.location,
      'Người sử dụng': s.custodian,
      'Số lượng': s.quantity,
      ĐVT: s.unit,
      'Nguyên giá': s.originalValue,
      'Serial / Model': s.serial,
      'Tình trạng thực tế': s.condition,
      'Ghi chú': s.note,
      'Phương thức quét': methodLabel,
      'Người quét': s.scannedByName,
      'Thời gian quét': formatTimestampVi(s.createdAt),
    };
    extraCols.forEach((col) => {
      row[col] = s.extraFields?.[col] || '';
    });
    return row;
  });

  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = [
    { wch: 6 },
    { wch: 18 },
    { wch: 15 },
    { wch: 34 },
    { wch: 22 },
    { wch: 18 },
    { wch: 20 },
    { wch: 10 },
    { wch: 8 },
    { wch: 16 },
    { wch: 18 },
    { wch: 18 },
    { wch: 26 },
    { wch: 18 },
    { wch: 18 },
    { wch: 20 },
    ...extraCols.map(() => ({ wch: 18 })),
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Danh_sach_Scan');

  const safeName = stripVietnamese(workspaceName || 'KiemKe').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const dateStr = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `Scan_${safeName || 'TaiSan'}_${dateStr}.xlsx`);
}

export function downloadSampleExcel(slot: ExcelUploadSlot): void {
  let rows: Record<string, string | number>[] = [];
  let sheetName = 'Danh_sach';
  let fileName = 'Mau.xlsx';

  if (slot === 'TSCD') {
    sheetName = 'TSCD';
    fileName = 'Mau_Danh_Sach_TSCD.xlsx';
    rows = [
      {
        'Mã tài sản': 'TSCD-001',
        'Tên tài sản': 'Máy tính xách tay Dell Latitude 5540',
        'Phòng ban': 'Phòng Kế toán',
        'Vị trí': 'Tầng 3 - P301',
        'Người sử dụng': 'Nguyễn Văn An',
        'Số lượng': 1,
        ĐVT: 'Cái',
        'Nguyên giá': 28500000,
        Serial: 'DL5540-9821',
        'Tình trạng': 'Đang sử dụng',
        'Ghi chú': 'Mua tháng 03/2025',
      },
      {
        'Mã tài sản': 'TSCD-002',
        'Tên tài sản': 'Máy in đa năng HP LaserJet Pro 4103',
        'Phòng ban': 'Phòng Hành chính',
        'Vị trí': 'Tầng 2 - Khu lễ tân',
        'Người sử dụng': 'Trần Thị Bình',
        'Số lượng': 1,
        ĐVT: 'Máy',
        'Nguyên giá': 14200000,
        Serial: 'HP4103-1129',
        'Tình trạng': 'Đang sử dụng',
        'Ghi chú': '',
      },
    ];
  } else if (slot === 'CCDC') {
    sheetName = 'CCDC';
    fileName = 'Mau_Danh_Sach_CCDC.xlsx';
    rows = [
      {
        'Mã CCDC': 'CCDC-101',
        'Tên CCDC': 'Màn hình LG UltraWide 29 inch',
        'Bộ phận': 'Phòng Kỹ thuật',
        'Vị trí': 'Tầng 4 - Bàn 12',
        'Người quản lý': 'Lê Minh Châu',
        'Số lượng': 1,
        ĐVT: 'Cái',
        'Giá trị': 5800000,
        Serial: 'LG29-5501',
        'Tình trạng': 'Tốt',
        'Ghi chú': '',
      },
      {
        'Mã CCDC': 'CCDC-102',
        'Tên CCDC': 'Ghế xoay văn phòng ergonomic',
        'Bộ phận': 'Phòng Kinh doanh',
        'Vị trí': 'Tầng 3 - Khu B',
        'Người quản lý': 'Phạm Quốc Dũng',
        'Số lượng': 2,
        ĐVT: 'Chiếc',
        'Giá trị': 3400000,
        Serial: '',
        'Tình trạng': 'Đang sử dụng',
        'Ghi chú': 'Bàn giao năm 2025',
      },
    ];
  } else {
    sheetName = 'Danh_sach_Scan';
    fileName = 'Mau_Danh_Sach_Scan.xlsx';
    rows = [
      {
        'Mã tài sản': 'TSCD-001',
        'Tình trạng': 'Đang sử dụng',
        'Vị trí': 'Tầng 3 - P301',
        'Ghi chú': 'Đã dán tem QR mới',
      },
    ];
  }

  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = Object.keys(rows[0]).map((k) => ({ wch: Math.max(k.length + 6, 16) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  XLSX.writeFile(wb, fileName);
}

export function formatCurrencyVND(amount: number): string {
  if (!amount || !Number.isFinite(amount)) return '0 ₫';
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(amount);
}
