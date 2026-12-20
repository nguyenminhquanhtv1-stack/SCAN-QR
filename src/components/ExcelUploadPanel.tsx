import React, { useMemo, useRef, useState } from 'react';
import type * as XLSX from 'xlsx';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
  X,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import type {
  Asset,
  ExcelColumnMapping,
  ExcelParsedSheet,
  ExcelUploadSlot,
  MappedFieldKey,
  MemberRole,
  Workspace,
} from '../types';
import {
  autoMapHeaders,
  buildAssetsFromParsedSheet,
  buildHeadersFromRow,
  buildScansFromParsedSheet,
  downloadSampleExcel,
  parseExcelFile,
  sheetToRawRows,
} from '../lib/excel';
import { uploadAssetsBatch, uploadScansBatch } from '../lib/firestoreService';

interface ExcelUploadPanelProps {
  workspace: Workspace;
  userId: string;
  userName: string;
  role: MemberRole;
  lookupLocal: (codeKey: string) => Asset | undefined;
  scanCount: number;
  onDataChanged: (message: string) => Promise<void>;
  onGoToScan: () => void;
}

const FIELD_LABELS: { key: MappedFieldKey; label: string; required?: boolean }[] = [
  { key: 'code', label: 'Mã tài sản / Mã vạch / QR', required: true },
  { key: 'name', label: 'Tên tài sản / thiết bị' },
  { key: 'department', label: 'Phòng ban / Bộ phận' },
  { key: 'location', label: 'Vị trí đặt' },
  { key: 'custodian', label: 'Người sử dụng / quản lý' },
  { key: 'quantity', label: 'Số lượng' },
  { key: 'unit', label: 'Đơn vị tính (ĐVT)' },
  { key: 'originalValue', label: 'Nguyên giá / Giá trị' },
  { key: 'serial', label: 'Số Serial / Model' },
  { key: 'status', label: 'Tình trạng' },
  { key: 'note', label: 'Ghi chú' },
];

export const ExcelUploadPanel: React.FC<ExcelUploadPanelProps> = ({
  workspace,
  userId,
  userName,
  role,
  lookupLocal,
  scanCount,
  onDataChanged,
  onGoToScan,
}) => {
  const tscdInputRef = useRef<HTMLInputElement | null>(null);
  const ccdcInputRef = useRef<HTMLInputElement | null>(null);
  const scanInputRef = useRef<HTMLInputElement | null>(null);

  const [parseError, setParseError] = useState('');
  const [activeSlot, setActiveSlot] = useState<ExcelUploadSlot | null>(null);
  const [activeWorkbook, setActiveWorkbook] = useState<XLSX.WorkBook | null>(null);
  const [parsed, setParsed] = useState<ExcelParsedSheet | null>(null);
  const [importMode, setImportMode] = useState<'replace' | 'append'>('replace');
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<{ label: string; current: number; total: number } | null>(null);

  const openFile = async (slot: ExcelUploadSlot, file: File) => {
    setParseError('');
    try {
      const result = await parseExcelFile(file);
      setActiveSlot(slot);
      setActiveWorkbook(result.workbook);
      setParsed(result.parsed);
      setImportMode(slot === 'SCAN' ? 'append' : 'replace');
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Không đọc được file Excel này.');
    }
  };

  const handleFileChange = (slot: ExcelUploadSlot) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) void openFile(slot, file);
  };

  const handleDrop = (slot: ExcelUploadSlot) => (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (role === 'viewer') return;
    const file = e.dataTransfer.files?.[0];
    if (file) void openFile(slot, file);
  };

  const handleSheetChange = (sheetName: string) => {
    if (!activeWorkbook || !parsed) return;
    const rawRows = sheetToRawRows(activeWorkbook, sheetName);
    const headerRowIndex = 0;
    const headers = buildHeadersFromRow(rawRows[headerRowIndex] || []);
    const mapping = autoMapHeaders(headers);
    setParsed({
      ...parsed,
      selectedSheet: sheetName,
      headerRowIndex,
      rawRows,
      headers,
      mapping,
    });
  };

  const handleHeaderRowChange = (idx: number) => {
    if (!parsed) return;
    const headers = buildHeadersFromRow(parsed.rawRows[idx] || []);
    const mapping = autoMapHeaders(headers);
    setParsed({
      ...parsed,
      headerRowIndex: idx,
      headers,
      mapping,
    });
  };

  const handleMappingChange = (field: MappedFieldKey, headerValue: string) => {
    if (!parsed) return;
    const next: ExcelColumnMapping = { ...parsed.mapping, [field]: headerValue };
    setParsed({ ...parsed, mapping: next });
  };

  const previewRows = useMemo(() => {
    if (!parsed) return [];
    return parsed.rawRows.slice(parsed.headerRowIndex + 1, parsed.headerRowIndex + 6);
  }, [parsed]);

  const totalDataRowCount = parsed ? Math.max(0, parsed.rawRows.length - parsed.headerRowIndex - 1) : 0;

  const handleConfirmImport = async () => {
    if (!parsed || !activeSlot) return;
    if (!parsed.mapping.code) {
      setParseError('Vui lòng chọn cột tương ứng với "Mã tài sản / Mã vạch / QR".');
      return;
    }

    setImporting(true);
    setParseError('');
    try {
      if (activeSlot === 'TSCD' || activeSlot === 'CCDC') {
        const items = buildAssetsFromParsedSheet(parsed, workspace.id, activeSlot, userId);
        if (items.length === 0) {
          throw new Error('Không tìm thấy dòng nào có mã hợp lệ sau dòng tiêu đề đã chọn.');
        }
        await uploadAssetsBatch(
          workspace.id,
          activeSlot,
          parsed.fileName,
          items,
          importMode,
          (label, current, total) => setProgress({ label, current, total })
        );
        const label = activeSlot === 'TSCD' ? 'TSCĐ' : 'CCDC';
        setParsed(null);
        setActiveSlot(null);
        setActiveWorkbook(null);
        setProgress(null);
        await onDataChanged(`Đã tải lên ${items.length} bản ghi ${label} từ "${parsed.fileName}".`);
      } else {
        const items = buildScansFromParsedSheet(parsed, workspace.id, userId, userName, lookupLocal);
        if (items.length === 0) {
          throw new Error('File Scan không có dòng dữ liệu hợp lệ.');
        }
        const customCols = parsed.headers.filter((h) => !Object.values(parsed.mapping).includes(h)).slice(0, 20);
        await uploadScansBatch(
          workspace.id,
          parsed.fileName,
          customCols,
          items,
          importMode,
          (label, current, total) => setProgress({ label, current, total })
        );
        setParsed(null);
        setActiveSlot(null);
        setActiveWorkbook(null);
        setProgress(null);
        await onDataChanged(`Đã nhập ${items.length} dòng vào danh sách Scan từ "${parsed.fileName}".`);
      }
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Lỗi khi nhập dữ liệu lên hệ thống.');
    } finally {
      setImporting(false);
      setProgress(null);
    }
  };

  const slots: {
    slot: ExcelUploadSlot;
    number: string;
    title: string;
    subtitle: string;
    fileName: string;
    countLabel: string;
    countValue: number;
    inputRef: React.RefObject<HTMLInputElement | null>;
    buttonText: string;
  }[] = [
    {
      slot: 'TSCD',
      number: '01',
      title: 'Danh sách TSCĐ',
      subtitle: 'Tài sản cố định (máy tính, thiết bị, xe, máy in...). Dùng để tra cứu khi quét mã.',
      fileName: workspace.tscdFileName,
      countLabel: 'bản ghi đã lưu',
      countValue: workspace.tscdCount || 0,
      inputRef: tscdInputRef,
      buttonText: workspace.tscdCount > 0 ? 'Cập nhật file TSCĐ' : 'Chọn file Excel TSCĐ',
    },
    {
      slot: 'CCDC',
      number: '02',
      title: 'Danh sách CCDC',
      subtitle: 'Công cụ dụng cụ (màn hình, ghế, khoan, dụng cụ...). Dùng để tra cứu khi quét mã.',
      fileName: workspace.ccdcFileName,
      countLabel: 'bản ghi đã lưu',
      countValue: workspace.ccdcCount || 0,
      inputRef: ccdcInputRef,
      buttonText: workspace.ccdcCount > 0 ? 'Cập nhật file CCDC' : 'Chọn file Excel CCDC',
    },
    {
      slot: 'SCAN',
      number: '03',
      title: 'File danh sách Scan (tùy chọn)',
      subtitle: 'Nếu đã có sẵn file Scan, tải lên để nhập lịch sử cũ và giữ lại các cột riêng khi xuất Excel.',
      fileName: workspace.scanFileName,
      countLabel: 'lượt quét hiện có',
      countValue: scanCount,
      inputRef: scanInputRef,
      buttonText: 'Tải file Scan có sẵn',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="max-w-2xl">
          <h2 className="text-2xl font-bold text-slate-900 tracking-tight">Tải 3 file Excel của bạn lên đây</h2>
          <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
            Hỗ trợ định dạng <span className="font-mono text-xs text-slate-800">.xlsx</span>,{' '}
            <span className="font-mono text-xs text-slate-800">.xls</span> và{' '}
            <span className="font-mono text-xs text-slate-800">.csv</span>. Sau khi tải lên, mọi điện thoại truy cập cùng link sẽ tự động tra cứu từ 2 danh sách TSCĐ &amp; CCDC và cập nhật trực tiếp vào danh sách Scan.
          </p>
        </div>
        {(workspace.tscdCount > 0 || workspace.ccdcCount > 0) && (
          <button
            type="button"
            onClick={onGoToScan}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            Bắt đầu quét mã
          </button>
        )}
      </div>

      {parseError && !parsed && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
          <span>{parseError}</span>
        </div>
      )}

      {/* Three Clear Upload Zones */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {slots.map((item) => (
          <div
            key={item.slot}
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleDrop(item.slot)}
            className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between gap-5"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono text-slate-500">{item.number}.</span>
                {item.countValue > 0 ? (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span className="tabular-nums">{item.countValue}</span> {item.countLabel}
                  </span>
                ) : (
                  <span className="text-xs text-slate-400">Chưa có dữ liệu</span>
                )}
              </div>
              <div>
                <h3 className="text-lg font-semibold text-slate-900">{item.title}</h3>
                <p className="text-sm text-slate-600 mt-1 leading-relaxed">{item.subtitle}</p>
              </div>
              {item.fileName && (
                <div className="flex items-center gap-2 text-xs text-slate-600 pt-2 border-t border-slate-100">
                  <FileSpreadsheet className="w-4 h-4 text-[#0B5D6B] shrink-0" />
                  <span className="truncate" title={item.fileName}>
                    {item.fileName}
                  </span>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <input
                ref={item.inputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={handleFileChange(item.slot)}
              />
              <button
                type="button"
                disabled={role === 'viewer'}
                onClick={() => item.inputRef.current?.click()}
                className={`w-full min-h-[44px] px-4 py-2.5 rounded-xl text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer ${
                  item.slot === 'SCAN'
                    ? 'bg-white border border-slate-300 text-slate-800 hover:bg-slate-50'
                    : 'bg-[#0B5D6B] text-white hover:bg-[#084752]'
                }`}
              >
                <Upload className="w-4 h-4" />
                {item.buttonText}
              </button>
              <button
                type="button"
                onClick={() => downloadSampleExcel(item.slot)}
                className="w-full min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-50 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Tải file Excel mẫu ({item.slot === 'SCAN' ? 'Scan' : item.slot})
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Column Mapping Modal */}
      {parsed && activeSlot && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-4xl max-h-[92vh] rounded-t-3xl sm:rounded-2xl overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-slate-900 truncate">
                  Kiểm tra cột dữ liệu — {activeSlot === 'TSCD' ? 'File TSCĐ' : activeSlot === 'CCDC' ? 'File CCDC' : 'File Scan'}
                </h3>
                <p className="text-xs text-slate-500 truncate mt-0.5">
                  {parsed.fileName} · {totalDataRowCount} dòng dữ liệu
                </p>
              </div>
              <button
                type="button"
                disabled={importing}
                onClick={() => {
                  setParsed(null);
                  setActiveSlot(null);
                  setActiveWorkbook(null);
                  setParseError('');
                }}
                className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
                aria-label="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="overflow-y-auto p-5 space-y-5 flex-1">
              {parseError && (
                <div className="flex items-start gap-2.5 p-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <span>{parseError}</span>
                </div>
              )}

              {/* Sheet & Header row + Import Mode */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Sheet dữ liệu</label>
                  <select
                    value={parsed.selectedSheet}
                    onChange={(e) => handleSheetChange(e.target.value)}
                    disabled={importing}
                    className="w-full min-h-[40px] px-3 text-sm bg-slate-50 border border-slate-200 rounded-xl"
                  >
                    {parsed.sheetNames.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Dòng tiêu đề cột</label>
                  <select
                    value={parsed.headerRowIndex}
                    onChange={(e) => handleHeaderRowChange(Number(e.target.value))}
                    disabled={importing}
                    className="w-full min-h-[40px] px-3 text-sm bg-slate-50 border border-slate-200 rounded-xl"
                  >
                    {parsed.rawRows.slice(0, 12).map((row, idx) => (
                      <option key={idx} value={idx}>
                        Dòng {idx + 1}: {row.filter(Boolean).slice(0, 3).join(' | ').slice(0, 42)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Chế độ cập nhật</label>
                  <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl">
                    <button
                      type="button"
                      onClick={() => setImportMode('replace')}
                      className={`py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                        importMode === 'replace' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                      }`}
                    >
                      Thay thế cũ
                    </button>
                    <button
                      type="button"
                      onClick={() => setImportMode('append')}
                      className={`py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                        importMode === 'append' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                      }`}
                    >
                      Thêm nối tiếp
                    </button>
                  </div>
                </div>
              </div>

              {/* Column Mapping Grid */}
              <div className="space-y-2.5">
                <p className="text-sm font-semibold text-slate-900">Ghép cột trong file Excel với hệ thống</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {FIELD_LABELS.map((f) => (
                    <div key={f.key}>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        {f.label}
                        {f.required && <span className="text-red-600"> *</span>}
                      </label>
                      <select
                        value={parsed.mapping[f.key]}
                        onChange={(e) => handleMappingChange(f.key, e.target.value)}
                        disabled={importing}
                        className={`w-full min-h-[38px] px-2.5 text-xs rounded-xl border bg-white ${
                          f.required && !parsed.mapping[f.key] ? 'border-red-400' : 'border-slate-200'
                        }`}
                      >
                        <option value="">-- Không dùng --</option>
                        {parsed.headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
                <p className="text-xs text-slate-500">
                  Các cột khác trong file Excel không ghép ở trên vẫn sẽ được tự động giữ lại và xuất đầy đủ khi tải file Scan.
                </p>
              </div>

              {/* Preview Table */}
              <div className="space-y-2">
                <p className="text-sm font-semibold text-slate-900">Xem trước 5 dòng đầu</p>
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        {parsed.headers.slice(0, 8).map((h) => (
                          <th key={h} className="px-3 py-2 font-medium whitespace-nowrap">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {previewRows.map((row, rIdx) => (
                        <tr key={rIdx} className="hover:bg-slate-50/70">
                          {parsed.headers.slice(0, 8).map((h, cIdx) => (
                            <td key={h} className="px-3 py-2 text-slate-800 whitespace-nowrap max-w-[200px] truncate">
                              {row[cIdx] || '—'}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {importing && progress && (
                <div className="space-y-1.5 pt-2">
                  <div className="flex items-center justify-between text-xs text-slate-700">
                    <span className="inline-flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0B5D6B]" />
                      {progress.label}
                    </span>
                    <span className="font-mono tabular-nums">
                      {progress.current}/{progress.total}
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#0B5D6B] transition-all duration-200"
                      style={{
                        width: `${progress.total > 0 ? Math.min(100, Math.round((progress.current / progress.total) * 100)) : 20}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={importing}
                onClick={() => {
                  setParsed(null);
                  setActiveSlot(null);
                  setActiveWorkbook(null);
                  setParseError('');
                }}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={importing || !parsed.mapping.code}
                onClick={() => void handleConfirmImport()}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-[#0B5D6B] hover:bg-[#084752] disabled:opacity-50 text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                {importing && <Loader2 className="w-4 h-4 animate-spin" />}
                Lưu {totalDataRowCount} dòng lên hệ thống
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
