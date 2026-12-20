import React, { useMemo, useState } from 'react';
import {
  Download,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  X,
  AlertCircle,
} from 'lucide-react';
import type { MemberRole, ScanRecord } from '../types';
import { CONDITION_OPTIONS } from '../types';
import { formatCurrencyVND } from '../lib/excel';

interface ScanListViewProps {
  scans: ScanRecord[];
  loading: boolean;
  role: MemberRole;
  onExportExcel: () => void;
  onUpdateScan: (
    scanId: string,
    updates: Partial<Pick<ScanRecord, 'name' | 'department' | 'location' | 'custodian' | 'quantity' | 'condition' | 'note'>>
  ) => Promise<void>;
  onDeleteScan: (scanId: string) => Promise<void>;
  onRematchUnfound: () => Promise<void>;
  rematching: boolean;
}

type FilterType = 'ALL' | 'TSCD' | 'CCDC' | 'NOT_FOUND';

function formatShortTime(ts: ScanRecord['createdAt']): string {
  if (!ts) return 'Vừa xong';
  try {
    return ts.toDate().toLocaleString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Vừa xong';
  }
}

export const ScanListView: React.FC<ScanListViewProps> = ({
  scans,
  loading,
  role,
  onExportExcel,
  onUpdateScan,
  onDeleteScan,
  onRematchUnfound,
  rematching,
}) => {
  const [filter, setFilter] = useState<FilterType>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [editing, setEditing] = useState<ScanRecord | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftDept, setDraftDept] = useState('');
  const [draftLocation, setDraftLocation] = useState('');
  const [draftCustodian, setDraftCustodian] = useState('');
  const [draftQuantity, setDraftQuantity] = useState(1);
  const [draftCondition, setDraftCondition] = useState('Đang sử dụng');
  const [draftNote, setDraftNote] = useState('');
  const [saving, setSaving] = useState(false);

  const counts = useMemo(() => {
    let tscd = 0;
    let ccdc = 0;
    let notFound = 0;
    const codeOccurrences = new Map<string, number>();
    scans.forEach((s) => {
      if (s.sourceType === 'TSCD') tscd += 1;
      else if (s.sourceType === 'CCDC') ccdc += 1;
      else notFound += 1;
      codeOccurrences.set(s.codeKey, (codeOccurrences.get(s.codeKey) || 0) + 1);
    });
    return { total: scans.length, tscd, ccdc, notFound, codeOccurrences };
  }, [scans]);

  const filteredScans = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return scans.filter((s) => {
      if (filter !== 'ALL' && s.sourceType !== filter) return false;
      if (!q) return true;
      return (
        s.code.toLowerCase().includes(q) ||
        s.name.toLowerCase().includes(q) ||
        s.department.toLowerCase().includes(q) ||
        s.location.toLowerCase().includes(q) ||
        s.custodian.toLowerCase().includes(q) ||
        s.note.toLowerCase().includes(q)
      );
    });
  }, [scans, filter, searchTerm]);

  const openEdit = (record: ScanRecord) => {
    setEditing(record);
    setDraftName(record.name);
    setDraftDept(record.department);
    setDraftLocation(record.location);
    setDraftCustodian(record.custodian);
    setDraftQuantity(record.quantity);
    setDraftCondition(record.condition || 'Đang sử dụng');
    setDraftNote(record.note);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    try {
      await onUpdateScan(editing.id, {
        name: draftName.trim(),
        department: draftDept.trim(),
        location: draftLocation.trim(),
        custodian: draftCustodian.trim(),
        quantity: Number.isFinite(draftQuantity) && draftQuantity >= 0 ? draftQuantity : 1,
        condition: draftCondition,
        note: draftNote.trim(),
      });
      setEditing(null);
    } finally {
      setSaving(false);
    }
  };

  const tabs: { key: FilterType; label: string; count: number }[] = [
    { key: 'ALL', label: 'Tất cả', count: counts.total },
    { key: 'TSCD', label: 'TSCĐ', count: counts.tscd },
    { key: 'CCDC', label: 'CCDC', count: counts.ccdc },
    { key: 'NOT_FOUND', label: 'Chưa khớp', count: counts.notFound },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 tracking-tight">Danh sách Scan trực tuyến</h2>
          <p className="text-sm text-slate-600 mt-1">
            Mọi lượt quét từ điện thoại được đồng bộ tức thì vào bảng này. Xuất file Excel bất kỳ lúc nào.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {counts.notFound > 0 && role !== 'viewer' && (
            <button
              type="button"
              onClick={() => void onRematchUnfound()}
              disabled={rematching}
              className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-sm font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${rematching ? 'animate-spin' : ''}`} />
              Đối chiếu lại ({counts.notFound})
            </button>
          )}
          <button
            type="button"
            onClick={onExportExcel}
            disabled={scans.length === 0}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#0B5D6B] hover:bg-[#084752] disabled:opacity-40 text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Xuất file Excel (.xlsx)
          </button>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl overflow-x-auto max-w-full">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setFilter(t.key)}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors tabular-nums cursor-pointer ${
                filter === t.key
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label} ({t.count})
            </button>
          ))}
        </div>
        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Tìm mã, tên, phòng ban, ghi chú..."
            className="w-full min-h-[40px] pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-[#0B5D6B]"
          />
        </div>
      </div>

      {/* Populated / Loading / Empty states */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-10 bg-slate-100 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : filteredScans.length === 0 ? (
          <div className="p-10 text-center space-y-1.5">
            <p className="text-sm font-semibold text-slate-800">
              {scans.length === 0 ? 'Chưa có thiết bị nào được quét' : 'Không tìm thấy kết quả phù hợp'}
            </p>
            <p className="text-xs text-slate-500">
              {scans.length === 0
                ? 'Chuyển sang mục "Quét mã" để dùng camera điện thoại hoặc nhập mã tài sản.'
                : 'Thử đổi bộ lọc hoặc từ khóa tìm kiếm khác.'}
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <tr>
                    <th className="px-4 py-3 whitespace-nowrap">Mã tài sản</th>
                    <th className="px-4 py-3 whitespace-nowrap">Phân loại</th>
                    <th className="px-4 py-3">Tên tài sản / thiết bị</th>
                    <th className="px-4 py-3 whitespace-nowrap">Bộ phận / Vị trí</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">SL</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">Nguyên giá</th>
                    <th className="px-4 py-3 whitespace-nowrap">Tình trạng</th>
                    <th className="px-4 py-3 whitespace-nowrap">Thời gian</th>
                    {role !== 'viewer' && <th className="px-4 py-3 text-right whitespace-nowrap">Thao tác</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredScans.map((s) => {
                    const dupCount = counts.codeOccurrences.get(s.codeKey) || 1;
                    return (
                      <tr key={s.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="px-4 py-3 font-mono text-xs font-medium text-slate-900 whitespace-nowrap">
                          {s.code}
                          {dupCount > 1 && (
                            <span className="ml-1.5 text-[11px] font-sans font-medium text-amber-700">
                              (trùng ×{dupCount})
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs whitespace-nowrap">
                          <span
                            className={
                              s.sourceType === 'TSCD'
                                ? 'text-emerald-700 font-medium'
                                : s.sourceType === 'CCDC'
                                  ? 'text-indigo-700 font-medium'
                                  : 'text-red-700 font-medium inline-flex items-center gap-1'
                            }
                          >
                            {s.sourceType === 'NOT_FOUND' && <AlertCircle className="w-3.5 h-3.5" />}
                            {s.sourceType === 'TSCD'
                              ? 'TSCĐ'
                              : s.sourceType === 'CCDC'
                                ? 'CCDC'
                                : 'Chưa khớp'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-900 max-w-[260px]">
                          <p className="truncate font-medium">{s.name || '—'}</p>
                          {s.note && <p className="text-xs text-slate-500 truncate mt-0.5">{s.note}</p>}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                          {[s.department, s.location].filter(Boolean).join(' · ') || '—'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-slate-800 whitespace-nowrap">
                          {s.quantity} {s.unit}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-slate-800 whitespace-nowrap">
                          {formatCurrencyVND(s.originalValue)}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
                          {s.condition || '—'}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                          {formatShortTime(s.createdAt)}
                        </td>
                        {role !== 'viewer' && (
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEdit(s)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                                title="Sửa"
                                aria-label="Sửa lượt quét"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void onDeleteScan(s.id)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                                title="Xóa"
                                aria-label="Xóa lượt quét"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="lg:hidden divide-y divide-slate-100">
              {filteredScans.map((s) => {
                const dupCount = counts.codeOccurrences.get(s.codeKey) || 1;
                return (
                  <div key={s.id} className="p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 leading-snug">
                          {s.name || 'Thiết bị chưa khớp danh mục'}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 mt-1">
                          <span className="font-mono text-slate-800">{s.code}</span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              s.sourceType === 'TSCD'
                                ? 'text-emerald-700 font-medium'
                                : s.sourceType === 'CCDC'
                                  ? 'text-indigo-700 font-medium'
                                  : 'text-red-700 font-medium'
                            }
                          >
                            {s.sourceType === 'TSCD'
                              ? 'TSCĐ'
                              : s.sourceType === 'CCDC'
                                ? 'CCDC'
                                : 'Chưa khớp'}
                          </span>
                          {dupCount > 1 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-amber-700 font-medium">Trùng ×{dupCount}</span>
                            </>
                          )}
                        </div>
                      </div>
                      {role !== 'viewer' && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEdit(s)}
                            className="min-h-[38px] min-w-[38px] rounded-xl border border-slate-200 flex items-center justify-center text-slate-600 cursor-pointer"
                            aria-label="Sửa lượt quét"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDeleteScan(s.id)}
                            className="min-h-[38px] min-w-[38px] rounded-xl border border-slate-200 flex items-center justify-center text-red-600 cursor-pointer"
                            aria-label="Xóa lượt quét"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                      {s.department && <span>{s.department}</span>}
                      {s.department && s.location && <span aria-hidden="true">·</span>}
                      {s.location && <span>{s.location}</span>}
                      <span aria-hidden="true">·</span>
                      <span>{s.condition}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatShortTime(s.createdAt)}</span>
                    </div>
                    {s.note && <p className="text-xs text-slate-500">{s.note}</p>}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Edit Scan Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleSaveEdit}
            className="bg-white w-full sm:max-w-lg max-h-[90vh] rounded-t-3xl sm:rounded-2xl overflow-hidden flex flex-col"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Chỉnh sửa lượt quét</h3>
                <p className="text-xs font-mono text-slate-500 mt-0.5">{editing.code}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
                aria-label="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="overflow-y-auto p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Tên tài sản / thiết bị</label>
                <input
                  type="text"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  className="w-full min-h-[40px] px-3 text-sm bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Bộ phận / Phòng ban</label>
                  <input
                    type="text"
                    value={draftDept}
                    onChange={(e) => setDraftDept(e.target.value)}
                    className="w-full min-h-[40px] px-3 text-sm bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Vị trí thực tế</label>
                  <input
                    type="text"
                    value={draftLocation}
                    onChange={(e) => setDraftLocation(e.target.value)}
                    className="w-full min-h-[40px] px-3 text-sm bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Người sử dụng</label>
                  <input
                    type="text"
                    value={draftCustodian}
                    onChange={(e) => setDraftCustodian(e.target.value)}
                    className="w-full min-h-[40px] px-3 text-sm bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Số lượng</label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={draftQuantity}
                    onChange={(e) => setDraftQuantity(Number(e.target.value))}
                    className="w-full min-h-[40px] px-3 text-sm font-mono bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Tình trạng thực tế</label>
                <select
                  value={draftCondition}
                  onChange={(e) => setDraftCondition(e.target.value)}
                  className="w-full min-h-[40px] px-3 text-sm bg-slate-50 border border-slate-200 rounded-xl"
                >
                  {CONDITION_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Ghi chú</label>
                <textarea
                  rows={2}
                  value={draftNote}
                  onChange={(e) => setDraftNote(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl resize-none"
                />
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="min-h-[40px] px-4 rounded-xl border border-slate-300 bg-white text-sm font-medium text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[40px] px-5 rounded-xl bg-[#0B5D6B] hover:bg-[#084752] text-white text-sm font-medium disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Đang lưu...' : 'Lưu thay đổi'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
