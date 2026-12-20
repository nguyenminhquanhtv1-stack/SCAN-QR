import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  CheckCircle2,
  ClipboardList,
  Database,
  FileSpreadsheet,
  LogOut,
  Plus,
  QrCode,
  ScanBarcode,
  Smartphone,
  UserPlus,
  X,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import type {
  AppTab,
  Asset,
  AssetSourceType,
  ScanMethod,
  ScanRecord,
  WorkspaceAccessItem,
} from './types';
import { auth, googleProvider, normalizeCodeKey, testConnection } from './lib/firebase';
import { exportScansToExcel } from './lib/excel';
import { playScanFeedback } from './lib/sound';
import {
  addSingleAsset,
  createWorkspace,
  deleteAssetRecord,
  deleteScanRecord,
  fetchWorkspaceById,
  joinWorkspaceByCode,
  loadUserWorkspaces,
  loadWorkspaceAssets,
  lookupAssetInFirestore,
  recordScan,
  rematchUnfoundScans,
  subscribeToScans,
  updateScanRecord,
} from './lib/firestoreService';
import { CameraScanner } from './components/CameraScanner';
import { ExcelUploadPanel } from './components/ExcelUploadPanel';
import { ScanListView } from './components/ScanListView';
import { CatalogView } from './components/CatalogView';
import { ShareModal } from './components/ShareModal';
import { ErrorBoundary } from './components/ErrorBoundary';

function AppInner() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  const [workspaces, setWorkspaces] = useState<WorkspaceAccessItem[]>([]);
  const [loadingWorkspaces, setLoadingWorkspaces] = useState(false);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>('');

  const [assets, setAssets] = useState<Asset[]>([]);
  const [loadingAssets, setLoadingAssets] = useState(false);
  const [scans, setScans] = useState<ScanRecord[]>([]);
  const [loadingScans, setLoadingScans] = useState(false);

  const [activeTab, setActiveTab] = useState<AppTab>('upload');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [lastScan, setLastScan] = useState<ScanRecord | null>(null);
  const [lastScanStatus, setLastScanStatus] = useState<'idle' | 'found' | 'duplicate' | 'not_found'>('idle');
  const [rematching, setRematching] = useState(false);

  const [showShareModal, setShowShareModal] = useState(false);
  const [showCreateWsModal, setShowCreateWsModal] = useState(false);
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [newWsDesc, setNewWsDesc] = useState('');
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [modalError, setModalError] = useState('');
  const [modalBusy, setModalBusy] = useState(false);

  const [toast, setToast] = useState<{ kind: 'success' | 'error' | 'info'; message: string } | null>(null);

  const showToast = useCallback((kind: 'success' | 'error' | 'info', message: string) => {
    setToast({ kind, message });
    window.setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3400);
  }, []);

  // Connection validation + auth listener
  useEffect(() => {
    void testConnection();
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Load user's workspaces after sign in
  const refreshWorkspaces = useCallback(
    async (preferredId?: string) => {
      if (!user) return;
      setLoadingWorkspaces(true);
      try {
        const list = await loadUserWorkspaces(user);
        setWorkspaces(list);

        const urlWs = new URLSearchParams(window.location.search).get('ws') || '';
        const targetId = preferredId || urlWs || activeWorkspaceId;
        const found = list.find((item) => item.workspace.id === targetId);
        if (found) {
          setActiveWorkspaceId(found.workspace.id);
        } else if (list.length > 0) {
          setActiveWorkspaceId(list[0].workspace.id);
        } else {
          setActiveWorkspaceId('');
        }
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : 'Không thể tải danh sách đợt kiểm kê.');
      } finally {
        setLoadingWorkspaces(false);
      }
    },
    [user, activeWorkspaceId, showToast]
  );

  useEffect(() => {
    if (authReady && user) {
      void refreshWorkspaces();
    } else if (authReady && !user) {
      setWorkspaces([]);
      setActiveWorkspaceId('');
      setAssets([]);
      setScans([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, user?.uid]);

  const activeAccess = useMemo(
    () => workspaces.find((w) => w.workspace.id === activeWorkspaceId) || null,
    [workspaces, activeWorkspaceId]
  );
  const activeWorkspace = activeAccess?.workspace || null;
  const activeRole = activeAccess?.role || 'viewer';

  // Load master assets & subscribe to real-time scans when active workspace changes
  const refreshAssets = useCallback(async (wsId: string) => {
    setLoadingAssets(true);
    try {
      const list = await loadWorkspaceAssets(wsId);
      setAssets(list);
      // If user already has assets loaded, default to Scan tab on fresh visit for quick mobile scanning
      if (list.length > 0) {
        setActiveTab((prev) => (prev === 'upload' ? 'scan' : prev));
      }
    } catch {
      setAssets([]);
    } finally {
      setLoadingAssets(false);
    }
  }, []);

  useEffect(() => {
    if (!authReady || !user || !activeWorkspaceId) {
      setAssets([]);
      setScans([]);
      return;
    }

    void refreshAssets(activeWorkspaceId);
    setLoadingScans(true);
    const unsub = subscribeToScans(
      activeWorkspaceId,
      (liveScans) => {
        setScans(liveScans);
        setLoadingScans(false);
      },
      () => {
        setLoadingScans(false);
      }
    );
    return () => unsub();
  }, [authReady, user, activeWorkspaceId, refreshAssets]);

  // Fast O(1) lookup map from codeKey -> Asset
  const assetByCodeKey = useMemo(() => {
    const map = new Map<string, Asset>();
    for (const a of assets) {
      if (!map.has(a.codeKey)) {
        map.set(a.codeKey, a);
      }
    }
    return map;
  }, [assets]);

  const lookupLocal = useCallback((codeKey: string) => assetByCodeKey.get(codeKey), [assetByCodeKey]);

  const scannedCodeKeys = useMemo(() => {
    const set = new Set<string>();
    scans.forEach((s) => set.add(s.codeKey));
    return set;
  }, [scans]);

  const stats = useMemo(() => {
    const totalAssets = assets.length;
    const matchedUnique = new Set<string>();
    let notFound = 0;
    scans.forEach((s) => {
      if (s.sourceType === 'TSCD' || s.sourceType === 'CCDC') matchedUnique.add(s.codeKey);
      else notFound += 1;
    });
    return {
      tscdCount: activeWorkspace?.tscdCount ?? assets.filter((a) => a.sourceType === 'TSCD').length,
      ccdcCount: activeWorkspace?.ccdcCount ?? assets.filter((a) => a.sourceType === 'CCDC').length,
      totalAssets,
      totalScans: scans.length,
      matchedUnique: matchedUnique.size,
      notFound,
    };
  }, [assets, scans, activeWorkspace]);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!msg.includes('popup-closed-by-user')) {
        showToast('error', 'Đăng nhập Google chưa thành công. Vui lòng thử lại.');
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !newWsName.trim()) return;
    setModalBusy(true);
    setModalError('');
    try {
      const ws = await createWorkspace(user, newWsName.trim(), newWsDesc.trim());
      setNewWsName('');
      setNewWsDesc('');
      setShowCreateWsModal(false);
      await refreshWorkspaces(ws.id);
      setActiveTab('upload');
      showToast('success', `Đã tạo đợt kiểm kê "${ws.name}".`);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Không thể tạo đợt kiểm kê.');
    } finally {
      setModalBusy(false);
    }
  };

  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !joinCodeInput.trim()) return;
    setModalBusy(true);
    setModalError('');
    try {
      const joined = await joinWorkspaceByCode(user, joinCodeInput.trim());
      setJoinCodeInput('');
      setShowJoinModal(false);
      await refreshWorkspaces(joined.workspace.id);
      setActiveTab('scan');
      showToast('success', `Đã tham gia đợt kiểm kê "${joined.workspace.name}".`);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Không thể tham gia bằng mã mời này.');
    } finally {
      setModalBusy(false);
    }
  };

  const handleScanCode = async (
    rawCode: string,
    method: ScanMethod,
    overrides?: { location?: string; condition?: string; note?: string }
  ) => {
    if (!user || !activeWorkspace) return;
    const codeKey = normalizeCodeKey(rawCode);
    if (!codeKey) return;

    const alreadyScanned = scannedCodeKeys.has(codeKey);
    let matched: Asset | null = lookupLocal(codeKey) || null;
    if (!matched && assets.length >= 1500) {
      matched = await lookupAssetInFirestore(activeWorkspace.id, rawCode);
    }

    const saved = await recordScan(user, activeWorkspace.id, rawCode, matched, method, overrides);
    setLastScan(saved);

    if (!matched) {
      setLastScanStatus('not_found');
      if (soundEnabled) playScanFeedback('not_found');
      showToast('error', `Mã "${rawCode}" chưa có trong danh sách TSCĐ/CCDC (vẫn đã lưu).`);
    } else if (alreadyScanned) {
      setLastScanStatus('duplicate');
      if (soundEnabled) playScanFeedback('duplicate');
      showToast('info', `Mã trùng: ${matched.name}`);
    } else {
      setLastScanStatus('found');
      if (soundEnabled) playScanFeedback('found');
      showToast('success', `Đã ghi nhận: ${matched.name}`);
    }
  };

  const handleUpdateScan = async (
    scanId: string,
    updates: Partial<
      Pick<ScanRecord, 'name' | 'department' | 'location' | 'custodian' | 'quantity' | 'condition' | 'note'>
    >
  ) => {
    if (!activeWorkspace) return;
    await updateScanRecord(activeWorkspace.id, scanId, updates);
    if (lastScan?.id === scanId) {
      setLastScan((prev) => (prev ? { ...prev, ...updates } : prev));
    }
    showToast('success', 'Đã cập nhật thông tin lượt quét.');
  };

  const handleDeleteScan = async (scanId: string) => {
    if (!activeWorkspace) return;
    await deleteScanRecord(activeWorkspace.id, scanId);
    if (lastScan?.id === scanId) {
      setLastScan(null);
      setLastScanStatus('idle');
    }
    showToast('info', 'Đã xóa lượt quét.');
  };

  const handleRematchUnfound = async () => {
    if (!activeWorkspace) return;
    setRematching(true);
    try {
      const count = await rematchUnfoundScans(activeWorkspace.id, scans, lookupLocal);
      if (count > 0) showToast('success', `Đã đối chiếu và khớp thêm ${count} mã.`);
      else showToast('info', 'Không có thêm mã nào khớp với danh sách hiện tại.');
    } finally {
      setRematching(false);
    }
  };

  const handleDataChanged = async (message: string) => {
    if (!activeWorkspace) return;
    const [freshWs] = await Promise.all([
      fetchWorkspaceById(activeWorkspace.id),
      refreshAssets(activeWorkspace.id),
    ]);
    if (freshWs) {
      setWorkspaces((prev) =>
        prev.map((w) => (w.workspace.id === freshWs.id ? { ...w, workspace: freshWs } : w))
      );
    }
    showToast('success', message);
  };

  const handleAddAsset = async (data: {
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
  }) => {
    if (!user || !activeWorkspace) return;
    await addSingleAsset(user, activeWorkspace.id, data);
    await handleDataChanged(`Đã thêm "${data.name}" vào danh mục ${data.sourceType}.`);
  };

  const handleDeleteAsset = async (assetId: string) => {
    if (!activeWorkspace) return;
    await deleteAssetRecord(activeWorkspace.id, assetId);
    await handleDataChanged('Đã xóa tài sản khỏi danh mục gốc.');
  };

  const handleExportExcel = () => {
    if (!activeWorkspace || scans.length === 0) return;
    exportScansToExcel(scans, activeWorkspace.name, activeWorkspace.scanColumns || []);
    showToast('success', `Đã xuất ${scans.length} dòng ra file Excel (.xlsx).`);
  };

  // Loading auth gate
  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F7F8FA]">
        <div className="flex items-center gap-2.5 text-sm text-slate-600">
          <Loader2 className="w-5 h-5 animate-spin text-[#0B5D6B]" />
          <span>Đang kết nối dữ liệu...</span>
        </div>
      </div>
    );
  }

  // Signed-out clean landing screen answering the user's question directly
  if (!user) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] flex flex-col">
        <header className="h-14 border-b border-slate-200 bg-white px-4 sm:px-8 flex items-center justify-between gap-8">
          <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 font-display">
            KiểmKêQR
          </span>
          <button
            type="button"
            onClick={() => void handleGoogleSignIn()}
            disabled={signingIn}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0B5D6B] hover:bg-[#084752] text-white text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            {signingIn ? 'Đang đăng nhập...' : 'Đăng nhập Google'}
          </button>
        </header>

        <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-8 py-12 sm:py-20 flex flex-col justify-center">
          <div className="max-w-2xl space-y-5">
            <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 leading-[1.15] text-balance">
              Quét QR và mã vạch tài sản online, tự động cập nhật file Excel
            </h1>
            <p className="text-base text-slate-600 leading-relaxed max-w-xl">
              Tải trực tiếp cả 3 file Excel (TSCĐ, CCDC và file Scan) ngay bên trong ứng dụng sau khi đăng nhập. Mở link bằng điện thoại để quét mã — dữ liệu tự tra cứu và đồng bộ tức thì.
            </p>
            <div className="pt-2 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => void handleGoogleSignIn()}
                disabled={signingIn}
                className="min-h-[48px] px-6 py-3 rounded-xl bg-[#0B5D6B] hover:bg-[#084752] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
              >
                <QrCode className="w-4 h-4" />
                {signingIn ? 'Đang đăng nhập...' : 'Bắt đầu với tài khoản Google'}
              </button>
            </div>
          </div>

          <div className="mt-14 pt-10 border-t border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-8">
            <div className="space-y-2">
              <p className="text-xs font-mono text-slate-500">01.</p>
              <h2 className="text-base font-semibold text-slate-900">Tải 3 file Excel lên app</h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Trong mục "File Excel", tải lên file danh sách TSCĐ, file CCDC và file Scan mẫu (tùy chọn). Hệ thống tự nhận diện tên cột tiếng Việt.
              </p>
            </div>
            <div className="space-y-2">
              <p className="text-xs font-mono text-slate-500">02.</p>
              <h2 className="text-base font-semibold text-slate-900">Quét online bằng điện thoại</h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Mở cùng link trên điện thoại (hoặc quét mã QR chia sẻ) để bật camera quét tem QR / mã vạch. Tự động tra tên, phòng ban, nguyên giá.
              </p>
            </div>
            <div className="space-y-2">
              <p className="text-xs font-mono text-slate-500">03.</p>
              <h2 className="text-base font-semibold text-slate-900">Đồng bộ và xuất file Scan</h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Mọi lượt quét từ nhiều điện thoại cập nhật trực tiếp theo thời gian thực. Bấm "Xuất file Excel" để tải file Scan hoàn chỉnh (.xlsx).
              </p>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F7F8FA] flex flex-col pb-20 md:pb-10">
      {/* Top Bar Contract: 3 zones, 1-row, clean typography */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-8">
        {/* Zone 1: Single text wordmark */}
        <button
          type="button"
          onClick={() => setActiveTab('scan')}
          className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 font-display cursor-pointer"
        >
          KiểmKêQR
        </button>

        {/* Zone 2: 4 concise single-line nav links (desktop) */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          {(
            [
              { id: 'scan', label: 'Quét mã' },
              { id: 'upload', label: 'File Excel' },
              { id: 'results', label: 'Danh sách Scan' },
              { id: 'catalog', label: 'Danh mục' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                activeTab === item.id
                  ? 'border-[#0B5D6B] text-slate-900'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={activeWorkspace && scans.length > 0 ? handleExportExcel : () => setShowShareModal(true)}
            disabled={!activeWorkspace}
            className="min-h-[38px] px-4 py-1.5 rounded-xl bg-[#0B5D6B] hover:bg-[#084752] disabled:opacity-40 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            {activeWorkspace && scans.length > 0 ? 'Xuất Excel' : 'Mở điện thoại'}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 space-y-5">
        {/* Workspace Toolbar (below header, keeps top bar clean) */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {workspaces.length > 0 && (
              <select
                value={activeWorkspaceId}
                onChange={(e) => setActiveWorkspaceId(e.target.value)}
                aria-label="Chọn đợt kiểm kê"
                className="min-h-[40px] max-w-[260px] px-3 text-sm font-semibold text-slate-900 bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-[#0B5D6B]"
              >
                {workspaces.map((item) => (
                  <option key={item.workspace.id} value={item.workspace.id}>
                    {item.workspace.name}
                    {item.role !== 'owner' ? ' (cộng tác)' : ''}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => {
                setModalError('');
                setShowCreateWsModal(true);
              }}
              className="min-h-[40px] px-3 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Đợt mới
            </button>
            <button
              type="button"
              onClick={() => {
                setModalError('');
                setShowJoinModal(true);
              }}
              className="min-h-[40px] px-3 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Nhập mã mời
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeWorkspace && (
              <button
                type="button"
                onClick={() => setShowShareModal(true)}
                className="min-h-[40px] px-3 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Smartphone className="w-3.5 h-3.5 text-[#0B5D6B]" />
                QR mở điện thoại
              </button>
            )}
            <button
              type="button"
              onClick={() => void signOut(auth)}
              className="min-h-[40px] px-3 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-600 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              title={`Đăng xuất (${user.email || ''})`}
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Đăng xuất</span>
            </button>
          </div>
        </div>

        {/* Empty Workspace State (first time user) */}
        {loadingWorkspaces ? (
          <div className="py-16 flex items-center justify-center gap-2.5 text-sm text-slate-600">
            <Loader2 className="w-5 h-5 animate-spin text-[#0B5D6B]" />
            <span>Đang tải đợt kiểm kê...</span>
          </div>
        ) : !activeWorkspace ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 sm:p-12 text-center max-w-xl mx-auto space-y-4">
            <div className="mx-auto w-12 h-12 rounded-2xl bg-[#ECF6F8] text-[#0B5D6B] flex items-center justify-center">
              <FileSpreadsheet className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-bold text-slate-900">Tạo đợt kiểm kê đầu tiên</h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Mỗi đợt kiểm kê lưu riêng 2 file Excel gốc (TSCĐ &amp; CCDC) và 1 danh sách Scan trực tuyến đồng bộ giữa điện thoại và máy tính.
            </p>
            <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setModalError('');
                  setShowCreateWsModal(true);
                }}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#0B5D6B] hover:bg-[#084752] text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Tạo đợt kiểm kê mới
              </button>
              <button
                type="button"
                onClick={() => {
                  setModalError('');
                  setShowJoinModal(true);
                }}
                className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                Tham gia bằng mã mời
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Compact Real-Time KPI Summary Row (single-line unboxed separators, tabular numerals) */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-white border border-slate-200 rounded-2xl px-4 py-3">
                <p className="text-xs text-slate-500">TSCĐ gốc</p>
                <p className="text-2xl font-bold text-slate-900 tabular-nums mt-0.5">{stats.tscdCount}</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl px-4 py-3">
                <p className="text-xs text-slate-500">CCDC gốc</p>
                <p className="text-2xl font-bold text-slate-900 tabular-nums mt-0.5">{stats.ccdcCount}</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl px-4 py-3">
                <p className="text-xs text-slate-500">Đã quét (khớp)</p>
                <p className="text-2xl font-bold text-emerald-700 tabular-nums mt-0.5">
                  {stats.matchedUnique}
                  {stats.totalAssets > 0 && (
                    <span className="text-xs font-normal text-slate-500 ml-1">/{stats.totalAssets}</span>
                  )}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl px-4 py-3">
                <p className="text-xs text-slate-500">Tổng dòng Scan</p>
                <p className="text-2xl font-bold text-slate-900 tabular-nums mt-0.5">
                  {stats.totalScans}
                  {stats.notFound > 0 && (
                    <span className="text-xs font-medium text-red-700 ml-1.5">
                      ({stats.notFound} chưa khớp)
                    </span>
                  )}
                </p>
              </div>
            </div>

            {/* Active Tab View */}
            {activeTab === 'scan' && (
              <CameraScanner
                role={activeRole}
                assetCount={assets.length}
                lastScan={lastScan}
                lastScanStatus={lastScanStatus}
                soundEnabled={soundEnabled}
                onToggleSound={() => setSoundEnabled((s) => !s)}
                onScanCode={handleScanCode}
                onUpdateLastScan={handleUpdateScan}
                onGoToUpload={() => setActiveTab('upload')}
                onOpenResults={() => setActiveTab('results')}
                lookupLocal={lookupLocal}
                scanCount={scans.length}
              />
            )}

            {activeTab === 'upload' && (
              <ExcelUploadPanel
                workspace={activeWorkspace}
                userId={user.uid}
                userName={user.displayName || user.email?.split('@')[0] || 'Nhân viên'}
                role={activeRole}
                lookupLocal={lookupLocal}
                scanCount={scans.length}
                onDataChanged={handleDataChanged}
                onGoToScan={() => setActiveTab('scan')}
              />
            )}

            {activeTab === 'results' && (
              <ScanListView
                scans={scans}
                loading={loadingScans}
                role={activeRole}
                onExportExcel={handleExportExcel}
                onUpdateScan={handleUpdateScan}
                onDeleteScan={handleDeleteScan}
                onRematchUnfound={handleRematchUnfound}
                rematching={rematching}
              />
            )}

            {activeTab === 'catalog' && (
              <CatalogView
                assets={assets}
                scannedCodeKeys={scannedCodeKeys}
                loading={loadingAssets}
                role={activeRole}
                onAddAsset={handleAddAsset}
                onDeleteAsset={handleDeleteAsset}
                onGoToUpload={() => setActiveTab('upload')}
              />
            )}
          </>
        )}
      </main>

      {/* Mobile Bottom Tab Bar (Thumb Zone, >= 56px touch height) */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe">
        <div className="grid grid-cols-4 h-16">
          {(
            [
              { id: 'scan', label: 'Quét mã', icon: ScanBarcode },
              { id: 'upload', label: 'File Excel', icon: FileSpreadsheet },
              { id: 'results', label: 'Scan', icon: ClipboardList },
              { id: 'catalog', label: 'Danh mục', icon: Database },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors cursor-pointer ${
                  active ? 'text-[#0B5D6B]' : 'text-slate-500'
                }`}
              >
                <Icon className="w-5 h-5" strokeWidth={active ? 2.4 : 1.9} />
                <span className="leading-none">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Create Workspace Modal */}
      {showCreateWsModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleCreateWorkspace}
            className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Tạo đợt kiểm kê mới</h3>
              <button
                type="button"
                onClick={() => setShowCreateWsModal(false)}
                className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3.5">
              {modalError && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">{modalError}</p>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Tên đợt kiểm kê *</label>
                <input
                  required
                  value={newWsName}
                  onChange={(e) => setNewWsName(e.target.value)}
                  placeholder="VD: Kiểm kê TSCĐ & CCDC Quý 4/2026"
                  className="w-full min-h-[42px] px-3 text-sm bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Ghi chú / Đơn vị (tùy chọn)</label>
                <input
                  value={newWsDesc}
                  onChange={(e) => setNewWsDesc(e.target.value)}
                  placeholder="VD: Văn phòng TP.HCM & Kho Bình Dương"
                  className="w-full min-h-[42px] px-3 text-sm bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateWsModal(false)}
                className="min-h-[40px] px-4 rounded-xl border border-slate-300 bg-white text-sm font-medium text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={modalBusy}
                className="min-h-[40px] px-5 rounded-xl bg-[#0B5D6B] hover:bg-[#084752] text-white text-sm font-medium disabled:opacity-50 cursor-pointer"
              >
                {modalBusy ? 'Đang tạo...' : 'Tạo đợt kiểm kê'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Join Workspace Modal */}
      {showJoinModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleJoinByCode}
            className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Tham gia đợt kiểm kê</h3>
              <button
                type="button"
                onClick={() => setShowJoinModal(false)}
                className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3.5">
              {modalError && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">{modalError}</p>
              )}
              <p className="text-xs text-slate-600 leading-relaxed">
                Nhập mã mời (6–24 ký tự) do người quản lý tạo trong mục "QR mở điện thoại".
              </p>
              <input
                required
                value={joinCodeInput}
                onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                placeholder="VD: K9M3P7QX"
                className="w-full min-h-[44px] px-3 text-base font-mono tracking-wider text-center bg-slate-50 border border-slate-200 rounded-xl"
              />
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowJoinModal(false)}
                className="min-h-[40px] px-4 rounded-xl border border-slate-300 bg-white text-sm font-medium text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={modalBusy}
                className="min-h-[40px] px-5 rounded-xl bg-[#0B5D6B] hover:bg-[#084752] text-white text-sm font-medium disabled:opacity-50 cursor-pointer"
              >
                {modalBusy ? 'Đang kết nối...' : 'Tham gia'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Share / Phone QR Modal */}
      {activeWorkspace && (
        <ShareModal
          open={showShareModal}
          onClose={() => setShowShareModal(false)}
          user={user}
          workspace={activeWorkspace}
          role={activeRole}
          onJoined={(wsId) => refreshWorkspaces(wsId)}
        />
      )}

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md pointer-events-none">
          <div
            className={`px-4 py-3 rounded-xl border shadow-lg text-sm font-medium flex items-center gap-2.5 ${
              toast.kind === 'error'
                ? 'bg-red-900 border-red-800 text-white'
                : toast.kind === 'success'
                  ? 'bg-slate-900 border-slate-800 text-white'
                  : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            {toast.kind === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0 text-red-300" />
            ) : (
              <CheckCircle2 className={`w-4 h-4 shrink-0 ${toast.kind === 'success' ? 'text-emerald-400' : 'text-[#0B5D6B]'}`} />
            )}
            <span className="truncate">{toast.message}</span>
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppInner />
    </ErrorBoundary>
  );
}
