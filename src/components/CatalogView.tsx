import React, { useMemo, useState } from 'react';
import { Plus, Search, Trash2, X } from 'lucide-react';
import type { Asset, AssetSourceType, MemberRole } from '../types';
import { formatCurrencyVND } from '../lib/excel';

interface CatalogViewProps {
  assets: Asset[];
  scannedCodeKeys: Set<string>;
  loading: boolean;
  role: MemberRole;
  onAddAsset: (data: {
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
  }) => Promise<void>;
  onDeleteAsset: (assetId: string) => Promise<void>;
  onGoToUpload: () => void;
}

type CatalogFilter = 'ALL' | 'TSCD' | 'CCDC' | 'UNSCANNED';

export const CatalogView: React.FC<CatalogViewProps> = ({
  assets,
  scannedCodeKeys,
  loading,
  role,
  onAddAsset,
  onDeleteAsset,
  onGoToUpload,
}) => {
  const [filter, setFilter] = useState<CatalogFilter>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [saving, setSaving] = useState(false);
  const [displayLimit, setDisplayLimit] = useState(100);

  const [sourceType, setSourceType] = useState<AssetSourceType>('TSCD');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [department, setDepartment] = useState('');
  const [location, setLocation] = useState('');
  const [custodian, setCustodian] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [unit, setUnit] = useState('Cái');
  const [originalValue, setOriginalValue] = useState(0);
  const [serial, setSerial] = useState('');
  const [note, setNote] = useState('');

  const counts = useMemo(() => {
    let tscd = 0;
    let ccdc = 0;
    let unscanned = 0;
    assets.forEach((a) => {
      if (a.sourceType === 'TSCD') tscd += 1;
      else ccdc += 1;
      if (!scannedCodeKeys.has(a.codeKey)) unscanned += 1;
    });
    return { total: assets.length, tscd, ccdc, unscanned };
  }, [assets, scannedCodeKeys]);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return assets.filter((a) => {
      if (filter === 'TSCD' && a.sourceType !== 'TSCD') return false;
      if (filter === 'CCDC' && a.sourceType !== 'CCDC') return false;
      if (filter === 'UNSCANNED' && scannedCodeKeys.has(a.codeKey)) return false;
      if (!q) return true;
      return (
        a.code.toLowerCase().includes(q) ||
        a.name.toLowerCase().includes(q) ||
        a.department.toLowerCase().includes(q) ||
        a.location.toLowerCase().includes(q) ||
        a.custodian.toLowerCase().includes(q) ||
        a.serial.toLowerCase().includes(q)
      );
    });
  }, [assets, filter, searchTerm, scannedCodeKeys]);

  const visibleRows = filtered.slice(0, displayLimit);

  const handleSubmitAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim() || !name.trim()) return;
    setSaving(true);
    try {
      await onAddAsset({
        sourceType,
        code: code.trim(),
        name: name.trim(),
        department: department.trim(),
        location: location.trim(),
        custodian: custodian.trim(),
        quantity: Number.isFinite(quantity) && quantity >= 0 ? quantity : 1,
        unit: unit.trim(),
        originalValue: Number.isFinite(originalValue) && originalValue >= 0 ? originalValue : 0,
        serial: serial.trim(),
        status: 'Đang sử dụng',
        note: note.trim(),
      });
      setCode('');
      setName('');
      setDepartment('');
      setLocation('');
      setCustodian('');
      setQuantity(1);
      setOriginalValue(0);
      setSerial('');
      setNote('');
      setShowAdd(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 tracking-tight">Danh mục TSCĐ &amp; CCDC gốc</h2>
          <p className="text-sm text-slate-600 mt-1">
            Tổng hợp dữ liệu tra cứu từ 2 file Excel bạn đã tải lên. Theo dõi tài sản đã quét hoặc chưa quét.
          </p>
        </div>
        {role !== 'viewer' && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onGoToUpload}
              className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-sm font-medium text-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Tải lại Excel
            </button>
            <button
              type="button"
              onClick={() => setShowAdd(true)}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Thêm lẻ
            </button>
          </div>
        )}
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl overflow-x-auto max-w-full">
          {(
            [
              { key: 'ALL', label: 'Tất cả', count: counts.total },
              { key: 'TSCD', label: 'TSCĐ', count: counts.tscd },
              { key: 'CCDC', label: 'CCDC', count: counts.ccdc },
              { key: 'UNSCANNED', label: 'Chưa quét', count: counts.unscanned },
            ] as const
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => {
                setFilter(t.key);
                setDisplayLimit(100);
              }}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors tabular-nums cursor-pointer ${
                filter === t.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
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
            placeholder="Tìm mã, tên, serial, người giữ..."
            className="w-full min-h-[40px] pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-[#0B5D6B]"
          />
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-10 bg-slate-100 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : visibleRows.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm font-semibold text-slate-800">
              {assets.length === 0 ? 'Chưa có dữ liệu TSCĐ hoặc CCDC' : 'Không có bản ghi phù hợp'}
            </p>
            {assets.length === 0 && (
              <button
                type="button"
                onClick={onGoToUpload}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0B5D6B] text-white text-sm font-medium cursor-pointer"
              >
                Tải 2 file Excel ngay
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <tr>
                    <th className="px-4 py-3 whitespace-nowrap">Mã tài sản</th>
                    <th className="px-4 py-3 whitespace-nowrap">Loại</th>
                    <th className="px-4 py-3">Tên tài sản / CCDC</th>
                    <th className="px-4 py-3 whitespace-nowrap">Bộ phận / Vị trí</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">SL</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">Nguyên giá</th>
                    <th className="px-4 py-3 whitespace-nowrap">Kiểm kê</th>
                    {role !== 'viewer' && <th className="px-4 py-3 text-right whitespace-nowrap">Xóa</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {visibleRows.map((a) => {
                    const isScanned = scannedCodeKeys.has(a.codeKey);
                    return (
                      <tr key={a.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="px-4 py-3 font-mono text-xs font-medium text-slate-900 whitespace-nowrap">
                          {a.code}
                        </td>
                        <td className="px-4 py-3 text-xs whitespace-nowrap">
                          <span className={a.sourceType === 'TSCD' ? 'text-emerald-700 font-medium' : 'text-indigo-700 font-medium'}>
                            {a.sourceType === 'TSCD' ? 'TSCĐ' : 'CCDC'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-900 max-w-[280px]">
                          <p className="truncate font-medium">{a.name}</p>
                          {a.custodian && <p className="text-xs text-slate-500 truncate mt-0.5">{a.custodian}</p>}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                          {[a.department, a.location].filter(Boolean).join(' · ') || '—'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                          {a.quantity} {a.unit}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                          {formatCurrencyVND(a.originalValue)}
                        </td>
                        <td className="px-4 py-3 text-xs whitespace-nowrap">
                          <span className={isScanned ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                            {isScanned ? 'Đã quét' : 'Chưa quét'}
                          </span>
                        </td>
                        {role !== 'viewer' && (
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => void onDeleteAsset(a.id)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                              aria-label="Xóa tài sản"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="lg:hidden divide-y divide-slate-100">
              {visibleRows.map((a) => {
                const isScanned = scannedCodeKeys.has(a.codeKey);
                return (
                  <div key={a.id} className="p-4 flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <p className="text-sm font-semibold text-slate-900 leading-snug">{a.name}</p>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                        <span className="font-mono text-slate-800">{a.code}</span>
                        <span aria-hidden="true">·</span>
                        <span>{a.sourceType === 'TSCD' ? 'TSCĐ' : 'CCDC'}</span>
                        <span aria-hidden="true">·</span>
                        <span className={isScanned ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                          {isScanned ? 'Đã quét' : 'Chưa quét'}
                        </span>
                      </div>
                      {(a.department || a.location) && (
                        <p className="text-xs text-slate-600">{[a.department, a.location].filter(Boolean).join(' · ')}</p>
                      )}
                    </div>
                    {role !== 'viewer' && (
                      <button
                        type="button"
                        onClick={() => void onDeleteAsset(a.id)}
                        className="min-h-[38px] min-w-[38px] rounded-xl border border-slate-200 flex items-center justify-center text-slate-500 hover:text-red-600 shrink-0 cursor-pointer"
                        aria-label="Xóa tài sản"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {filtered.length > displayLimit && (
              <div className="p-3 border-t border-slate-100 text-center">
                <button
                  type="button"
                  onClick={() => setDisplayLimit((prev) => prev + 100)}
                  className="text-xs font-medium text-[#0B5D6B] hover:underline py-2 px-4 cursor-pointer"
                >
                  Hiển thị thêm ({filtered.length - displayLimit} bản ghi còn lại)
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Add Single Asset Modal */}
      {showAdd && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleSubmitAdd}
            className="bg-white w-full sm:max-w-lg max-h-[90vh] rounded-t-3xl sm:rounded-2xl overflow-hidden flex flex-col"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Thêm tài sản / CCDC thủ công</h3>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="overflow-y-auto p-5 space-y-3">
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
                <button
                  type="button"
                  onClick={() => setSourceType('TSCD')}
                  className={`py-2 text-xs font-medium rounded-lg cursor-pointer ${
                    sourceType === 'TSCD' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  TSCĐ (Tài sản cố định)
                </button>
                <button
                  type="button"
                  onClick={() => setSourceType('CCDC')}
                  className={`py-2 text-xs font-medium rounded-lg cursor-pointer ${
                    sourceType === 'CCDC' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  CCDC (Công cụ dụng cụ)
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Mã tài sản *</label>
                  <input
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="VD: TSCD-010"
                    className="w-full min-h-[40px] px-3 text-sm font-mono bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Serial / Model</label>
                  <input
                    value={serial}
                    onChange={(e) => setSerial(e.target.value)}
                    className="w-full min-h-[40px] px-3 text-sm font-mono bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Tên tài sản / thiết bị *</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full min-h-[40px] px-3 text-sm bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Phòng ban</label>
                  <input
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="w-full min-h-[40px] px-3 text-sm bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Vị trí</label>
                  <input
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    className="w-full min-h-[40px] px-3 text-sm bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Số lượng</label>
                  <input
                    type="number"
                    min={0}
                    value={quantity}
                    onChange={(e) => setQuantity(Number(e.target.value))}
                    className="w-full min-h-[40px] px-3 text-sm font-mono bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">ĐVT</label>
                  <input
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    className="w-full min-h-[40px] px-3 text-sm bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Nguyên giá</label>
                  <input
                    type="number"
                    min={0}
                    value={originalValue}
                    onChange={(e) => setOriginalValue(Number(e.target.value))}
                    className="w-full min-h-[40px] px-3 text-sm font-mono bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Người sử dụng</label>
                <input
                  value={custodian}
                  onChange={(e) => setCustodian(e.target.value)}
                  className="w-full min-h-[40px] px-3 text-sm bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Ghi chú</label>
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  className="w-full min-h-[40px] px-3 text-sm bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="min-h-[40px] px-4 rounded-xl border border-slate-300 bg-white text-sm font-medium text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[40px] px-5 rounded-xl bg-[#0B5D6B] hover:bg-[#084752] text-white text-sm font-medium disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Đang lưu...' : 'Lưu tài sản'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
