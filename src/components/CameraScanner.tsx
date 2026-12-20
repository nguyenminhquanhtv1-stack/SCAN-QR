import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import {
  Camera,
  CameraOff,
  CheckCircle2,
  AlertCircle,
  Copy,
  Flashlight,
  FlashlightOff,
  ImagePlus,
  Keyboard,
  RefreshCw,
  Search,
  Volume2,
  VolumeX,
  ZoomIn,
} from 'lucide-react';
import type { Asset, MemberRole, ScanMethod, ScanRecord } from '../types';
import { CONDITION_OPTIONS } from '../types';
import { normalizeCodeKey } from '../lib/firebase';
import { formatCurrencyVND } from '../lib/excel';
import {
  createNativeBarcodeDetector,
  decodeQrFromImageFile,
  decodeVideoFrame,
  isNativeBarcodeDetectorAvailable,
} from '../lib/qrEngine';

interface CameraScannerProps {
  role: MemberRole;
  assetCount: number;
  lastScan: ScanRecord | null;
  lastScanStatus: 'idle' | 'found' | 'duplicate' | 'not_found';
  soundEnabled: boolean;
  onToggleSound: () => void;
  onScanCode: (
    code: string,
    method: ScanMethod,
    overrides?: { location?: string; condition?: string; note?: string }
  ) => Promise<void>;
  onUpdateLastScan: (
    scanId: string,
    updates: { location?: string; condition?: string; note?: string }
  ) => Promise<void>;
  onGoToUpload: () => void;
  onOpenResults: () => void;
  lookupLocal: (codeKey: string) => Asset | undefined;
  scanCount: number;
}

type ScanMode = 'qr' | 'barcode1d';

const BARCODE_FORMATS = [
  Html5QrcodeSupportedFormats.QR_CODE,
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.CODE_39,
  Html5QrcodeSupportedFormats.CODE_93,
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.ITF,
  Html5QrcodeSupportedFormats.DATA_MATRIX,
];

interface ExtendedTrackCapabilities extends MediaTrackCapabilities {
  torch?: boolean;
  zoom?: { min: number; max: number; step: number };
  focusMode?: string[];
}

export const CameraScanner: React.FC<CameraScannerProps> = ({
  role,
  assetCount,
  lastScan,
  lastScanStatus,
  soundEnabled,
  onToggleSound,
  onScanCode,
  onUpdateLastScan,
  onGoToUpload,
  onOpenResults,
  lookupLocal,
  scanCount,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const decodingBusyRef = useRef(false);
  const tickRef = useRef(0);
  const barcodeScannerRef = useRef<Html5Qrcode | null>(null);
  const lastDecodedRef = useRef<{ key: string; time: number }>({ key: '', time: 0 });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const manualInputRef = useRef<HTMLInputElement | null>(null);
  const isMountedRef = useRef(true);

  const [scanMode, setScanMode] = useState<ScanMode>('qr');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [activeCameraIdx, setActiveCameraIdx] = useState(0);
  const [manualCode, setManualCode] = useState('');
  const [submittingManual, setSubmittingManual] = useState(false);
  const [defaultLocation, setDefaultLocation] = useState('');
  const [isScanningFile, setIsScanningFile] = useState(false);

  // Brief on-camera hit flash banner so users don't have to scroll on mobile
  const [hitFlash, setHitFlash] = useState<{
    code: string;
    label: string;
    kind: 'found' | 'duplicate' | 'not_found';
  } | null>(null);
  const hitFlashTimerRef = useRef<number | null>(null);

  // Camera hardware controls (torch & zoom)
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [zoomRange, setZoomRange] = useState<{ min: number; max: number; step: number } | null>(null);
  const [zoomValue, setZoomValue] = useState(1);

  // Quick edit draft for last scan
  const [editLocation, setEditLocation] = useState('');
  const [editCondition, setEditCondition] = useState('Đang sử dụng');
  const [editNote, setEditNote] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [savedEditFlash, setSavedEditFlash] = useState(false);

  useEffect(() => {
    if (lastScan) {
      setEditLocation(lastScan.location || '');
      setEditCondition(lastScan.condition || 'Đang sử dụng');
      setEditNote(lastScan.note || '');
      setSavedEditFlash(false);
    }
  }, [lastScan?.id, lastScan?.location, lastScan?.condition, lastScan?.note]);

  const showHitFlash = useCallback(
    (code: string, kind: 'found' | 'duplicate' | 'not_found', name?: string) => {
      if (hitFlashTimerRef.current) window.clearTimeout(hitFlashTimerRef.current);
      const label = name ? `${code} · ${name}` : code;
      setHitFlash({ code, label, kind });
      hitFlashTimerRef.current = window.setTimeout(() => {
        if (isMountedRef.current) setHitFlash(null);
      }, 2200);
    },
    []
  );

  const handleDecodedText = useCallback(
    async (decodedText: string) => {
      const cleaned = decodedText.trim();
      if (!cleaned) return;
      const key = normalizeCodeKey(cleaned);
      const now = Date.now();
      // Smart cooldown: 2.2s for the exact same code so aiming doesn't spam,
      // but scanning a DIFFERENT code right next to it works immediately!
      if (lastDecodedRef.current.key === key && now - lastDecodedRef.current.time < 2200) {
        return;
      }
      lastDecodedRef.current = { key, time: now };

      const matched = lookupLocal(key);
      showHitFlash(cleaned, matched ? 'found' : 'not_found', matched?.name);

      await onScanCode(
        cleaned,
        'camera',
        defaultLocation.trim() ? { location: defaultLocation.trim() } : undefined
      );
    },
    [onScanCode, defaultLocation, lookupLocal, showHitFlash]
  );

  const stopAllCameras = useCallback(async () => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    decodingBusyRef.current = false;

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }

    const barInst = barcodeScannerRef.current;
    if (barInst) {
      try {
        if (barInst.isScanning) await barInst.stop();
      } catch {
        // ignore
      }
      try {
        barInst.clear();
      } catch {
        // ignore
      }
      barcodeScannerRef.current = null;
    }

    if (isMountedRef.current) {
      setCameraActive(false);
      setCameraStarting(false);
      setTorchSupported(false);
      setTorchOn(false);
      setZoomRange(null);
      setZoomValue(1);
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (hitFlashTimerRef.current) window.clearTimeout(hitFlashTimerRef.current);
      void stopAllCameras();
    };
  }, [stopAllCameras]);

  const probeVideoTrackCapabilities = useCallback((track: MediaStreamTrack | undefined) => {
    if (!track || typeof track.getCapabilities !== 'function') return;
    try {
      const caps = track.getCapabilities() as ExtendedTrackCapabilities;
      if (isMountedRef.current) {
        setTorchSupported(Boolean(caps.torch));
        setTorchOn(false);
        if (caps.zoom && typeof caps.zoom.min === 'number' && typeof caps.zoom.max === 'number') {
          const max = Math.min(caps.zoom.max, 5);
          setZoomRange({ min: caps.zoom.min, max, step: caps.zoom.step || 0.1 });
          setZoomValue(Math.max(caps.zoom.min, 1));
        } else {
          setZoomRange(null);
        }
      }
      if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
        void track.applyConstraints({
          advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
        }).catch(() => {
          // ignore unsupported continuous focus
        });
      }
    } catch {
      // ignore unsupported capability probing
    }
  }, []);

  const startQrFastCamera = useCallback(
    async (preferredDeviceId?: string) => {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        throw new Error('Trình duyệt không hỗ trợ mở camera trực tiếp. Hãy mở link bằng Safari hoặc Chrome trên điện thoại.');
      }

      const constraints: MediaStreamConstraints = {
        audio: false,
        video: preferredDeviceId
          ? {
              deviceId: { exact: preferredDeviceId },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            }
          : {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (!isMountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) return;

      video.srcObject = stream;
      video.setAttribute('playsinline', 'true');
      video.muted = true;
      await video.play();

      const track = stream.getVideoTracks()[0];
      probeVideoTrackCapabilities(track);

      // List available video devices AFTER permission is granted (works reliably on iOS Safari!)
      try {
        const all = await navigator.mediaDevices.enumerateDevices();
        const vids = all.filter((d) => d.kind === 'videoinput');
        if (isMountedRef.current && vids.length > 0) {
          setCameras(vids);
          const currentId = track?.getSettings()?.deviceId;
          const idx = vids.findIndex((v) => v.deviceId === currentId);
          if (idx >= 0) setActiveCameraIdx(idx);
        }
      } catch {
        // ignore enumerate errors
      }

      // Prepare offscreen canvas & native BarcodeDetector
      if (!canvasRef.current) {
        canvasRef.current = document.createElement('canvas');
      }
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const detector = createNativeBarcodeDetector();

      // Continuous multi-pass decode loop (throttled ~12-16 fps so phone stays cool & responsive)
      let lastFrameTime = 0;
      const loop = (now: number) => {
        if (!isMountedRef.current || !streamRef.current) return;
        rafRef.current = window.requestAnimationFrame(loop);

        if (decodingBusyRef.current || now - lastFrameTime < 65) return;
        if (!video.videoWidth || !video.videoHeight || video.readyState < 2 || !ctx) return;

        lastFrameTime = now;
        decodingBusyRef.current = true;
        const currentTick = tickRef.current;
        tickRef.current += 1;

        void decodeVideoFrame(video, canvas, ctx, detector, currentTick)
          .then((res) => {
            if (res && isMountedRef.current) {
              void handleDecodedText(res.code);
            }
          })
          .finally(() => {
            decodingBusyRef.current = false;
          });
      };
      rafRef.current = window.requestAnimationFrame(loop);
    },
    [handleDecodedText, probeVideoTrackCapabilities]
  );

  const startBarcode1dCamera = useCallback(
    async (preferredDeviceId?: string) => {
      const inst = new Html5Qrcode('barcode-reader-container', {
        formatsToSupport: BARCODE_FORMATS,
        useBarCodeDetectorIfSupported: true,
        verbose: false,
      });
      barcodeScannerRef.current = inst;

      const target: string | MediaTrackConstraints = preferredDeviceId || { facingMode: 'environment' };
      await inst.start(
        target,
        { fps: 14 },
        (decoded) => {
          void handleDecodedText(decoded);
        },
        () => {
          // ignore per-frame miss
        }
      );
      try {
        await inst.applyVideoConstraints({
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        });
      } catch {
        // ignore
      }
      try {
        const caps = inst.getRunningTrackCameraCapabilities();
        if (isMountedRef.current) {
          setTorchSupported(Boolean(caps.torchFeature()?.isSupported?.()));
          setTorchOn(false);
          const z = caps.zoomFeature();
          if (z?.isSupported?.()) {
            setZoomRange({ min: z.min(), max: Math.min(z.max(), 5), step: z.step() || 0.1 });
            setZoomValue(z.value() ?? z.min());
          }
        }
      } catch {
        // ignore
      }
    },
    [handleDecodedText]
  );

  const startCamera = useCallback(
    async (modeOverride?: ScanMode, preferredDeviceId?: string) => {
      if (role === 'viewer') {
        setCameraError('Tài khoản của bạn chỉ có quyền xem (viewer), không thể ghi thêm lượt quét.');
        return;
      }
      const mode = modeOverride ?? scanMode;
      setCameraError('');
      setCameraStarting(true);

      try {
        await stopAllCameras();
        if (mode === 'qr') {
          await startQrFastCamera(preferredDeviceId);
        } else {
          await startBarcode1dCamera(preferredDeviceId);
        }
        if (isMountedRef.current) {
          setCameraActive(true);
          setCameraStarting(false);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        let friendly = 'Không thể mở camera trên thiết bị này. Hãy thử "Quét từ ảnh" hoặc nhập mã thủ công.';
        if (/permission|denied|NotAllowed/i.test(msg)) {
          friendly = 'Trình duyệt chưa được cấp quyền Camera. Hãy bấm biểu tượng ổ khóa trên thanh địa chỉ để cho phép Camera rồi thử lại.';
        } else if (/NotFound|no camera/i.test(msg)) {
          friendly = 'Không tìm thấy camera trên thiết bị. Bạn có thể dùng súng quét mã vạch, nhập tay, hoặc quét từ ảnh.';
        } else if (msg.includes('Trình duyệt không hỗ trợ')) {
          friendly = msg;
        }
        if (isMountedRef.current) {
          setCameraError(friendly);
          setCameraActive(false);
          setCameraStarting(false);
        }
      }
    },
    [role, scanMode, startBarcode1dCamera, startQrFastCamera, stopAllCameras]
  );

  const handleModeChange = async (next: ScanMode) => {
    if (next === scanMode) return;
    setScanMode(next);
    if (cameraActive) {
      await startCamera(next);
    }
  };

  const handleSwitchCamera = async () => {
    if (cameras.length < 2) return;
    const nextIdx = (activeCameraIdx + 1) % cameras.length;
    setActiveCameraIdx(nextIdx);
    await startCamera(scanMode, cameras[nextIdx]?.deviceId);
  };

  const handleToggleTorch = async () => {
    const next = !torchOn;
    try {
      if (scanMode === 'qr' && streamRef.current) {
        const track = streamRef.current.getVideoTracks()[0];
        await track?.applyConstraints({
          advanced: [{ torch: next } as MediaTrackConstraintSet],
        });
        setTorchOn(next);
      } else if (barcodeScannerRef.current) {
        await barcodeScannerRef.current.getRunningTrackCameraCapabilities().torchFeature().apply(next);
        setTorchOn(next);
      }
    } catch {
      // ignore unsupported torch error
    }
  };

  const handleZoomChange = async (value: number) => {
    setZoomValue(value);
    try {
      if (scanMode === 'qr' && streamRef.current) {
        const track = streamRef.current.getVideoTracks()[0];
        await track?.applyConstraints({
          advanced: [{ zoom: value } as MediaTrackConstraintSet],
        });
      } else if (barcodeScannerRef.current) {
        await barcodeScannerRef.current.getRunningTrackCameraCapabilities().zoomFeature().apply(value);
      }
    } catch {
      // ignore unsupported zoom error
    }
  };

  const handleTapRefocus = () => {
    if (!streamRef.current) return;
    const track = streamRef.current.getVideoTracks()[0];
    if (!track) return;
    void track
      .applyConstraints({
        advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
      })
      .catch(() => {
        // ignore
      });
  };

  const handleScanImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setCameraError('');
    setIsScanningFile(true);
    try {
      // Pass 1: Fast multi-pass Zalo-style QR engine (reads tight-margin Google Sheets photos!)
      let decoded = await decodeQrFromImageFile(file);

      // Pass 2: Fallback to html5-qrcode (ZXing) for 1D barcodes in photos
      if (!decoded) {
        await stopAllCameras();
        const temp = new Html5Qrcode('qr-reader-file-helper', {
          formatsToSupport: BARCODE_FORMATS,
          useBarCodeDetectorIfSupported: true,
          verbose: false,
        });
        try {
          decoded = await temp.scanFile(file, false);
        } finally {
          temp.clear();
        }
      }

      if (decoded) {
        const matched = lookupLocal(normalizeCodeKey(decoded));
        showHitFlash(decoded, matched ? 'found' : 'not_found', matched?.name);
        await onScanCode(
          decoded,
          'camera',
          defaultLocation.trim() ? { location: defaultLocation.trim() } : undefined
        );
      } else {
        setCameraError('Không đọc được mã trong ảnh. Hãy chụp gần hơn, rõ nét và tránh bị lóa sáng.');
      }
    } catch {
      setCameraError('Không đọc được mã trong ảnh. Hãy chụp gần hơn, rõ nét và tránh bị lóa sáng.');
    } finally {
      if (isMountedRef.current) setIsScanningFile(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualCode.trim();
    if (!cleaned || role === 'viewer') return;
    setSubmittingManual(true);
    try {
      const matched = lookupLocal(normalizeCodeKey(cleaned));
      showHitFlash(cleaned, matched ? 'found' : 'not_found', matched?.name);
      await onScanCode(
        cleaned,
        'manual',
        defaultLocation.trim() ? { location: defaultLocation.trim() } : undefined
      );
      setManualCode('');
      manualInputRef.current?.focus();
    } finally {
      setSubmittingManual(false);
    }
  };

  const handleSaveQuickEdit = async () => {
    if (!lastScan || role === 'viewer') return;
    setSavingEdit(true);
    try {
      await onUpdateLastScan(lastScan.id, {
        location: editLocation.trim(),
        condition: editCondition,
        note: editNote.trim(),
      });
      setSavedEditFlash(true);
      window.setTimeout(() => setSavedEditFlash(false), 1800);
    } finally {
      setSavingEdit(false);
    }
  };

  const manualPreviewAsset = manualCode.trim().length >= 2 ? lookupLocal(normalizeCodeKey(manualCode)) : undefined;
  const hasNative = isNativeBarcodeDetectorAvailable();

  return (
    <div className="space-y-6">
      <div id="qr-reader-file-helper" className="hidden" />

      {assetCount === 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-sm text-amber-900">
            <p className="font-semibold">Chưa có danh sách TSCĐ / CCDC gốc</p>
            <p className="text-amber-800/90 mt-0.5">
              Bạn vẫn quét được mã ngay, nhưng hãy tải 2 file Excel TSCĐ và CCDC để hệ thống tự động tra cứu tên, phòng ban và nguyên giá.
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToUpload}
            className="px-4 py-2.5 rounded-xl bg-amber-900 text-white text-sm font-medium hover:bg-amber-950 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Tải file Excel
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Dominant Focal Anchor: Multi-engine Camera Scanner */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900 truncate">Quét QR &amp; Mã vạch</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Đọc nhanh cả mã sát viền trên màn hình &amp; tem in
                  {hasNative ? ' · Hỗ trợ phần cứng' : ''}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={onToggleSound}
                  className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer"
                  title={soundEnabled ? 'Tắt âm báo quét' : 'Bật âm báo quét'}
                  aria-label={soundEnabled ? 'Tắt âm báo quét' : 'Bật âm báo quét'}
                >
                  {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                </button>
                {cameraActive && cameras.length > 1 && (
                  <button
                    type="button"
                    onClick={() => void handleSwitchCamera()}
                    className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer"
                    title="Đổi camera"
                    aria-label="Đổi camera"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            <div className="p-4 space-y-3.5">
              {/* Mode switcher: QR (jsQR + BarcodeDetector, Zalo-grade) vs 1D Barcode (ZXing) */}
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl">
                <button
                  type="button"
                  onClick={() => void handleModeChange('qr')}
                  className={`min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                    scanMode === 'qr' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Quét QR siêu nhạy
                </button>
                <button
                  type="button"
                  onClick={() => void handleModeChange('barcode1d')}
                  className={`min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                    scanMode === 'barcode1d' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Quét mã vạch (1D)
                </button>
              </div>

              {/* Camera Viewport */}
              <div
                onClick={cameraActive && scanMode === 'qr' ? handleTapRefocus : undefined}
                className="relative bg-slate-950 rounded-xl overflow-hidden aspect-[4/3] w-full flex items-center justify-center"
              >
                {/* Live video for ultra-fast jsQR + native BarcodeDetector mode */}
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  className={`w-full h-full object-cover ${scanMode === 'qr' && cameraActive ? 'block' : 'hidden'}`}
                />

                {/* html5-qrcode container strictly for 1D Barcode mode */}
                <div
                  id="barcode-reader-container"
                  className={`w-full h-full ${scanMode === 'barcode1d' && cameraActive ? 'block' : 'hidden'}`}
                />

                {!cameraActive && !cameraStarting && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6 bg-slate-950 text-white">
                    <div className="w-14 h-14 rounded-2xl bg-white/10 flex items-center justify-center mb-4">
                      <Camera className="w-7 h-7 text-white" />
                    </div>
                    <p className="text-base font-semibold">Sẵn sàng quét trên điện thoại</p>
                    <p className="text-xs text-slate-300 max-w-xs mt-1.5 leading-relaxed">
                      Tự động tách viền và tăng độ tương phản để đọc dễ cả mã QR nhỏ trên Google Sheets lẫn tem in thực tế.
                    </p>
                    <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => void startCamera()}
                        disabled={role === 'viewer'}
                        className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#0B5D6B] hover:bg-[#0D7283] disabled:opacity-50 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Camera className="w-4 h-4" />
                        Bật camera quét
                      </button>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={role === 'viewer' || isScanningFile}
                        className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-50 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <ImagePlus className="w-4 h-4" />
                        {isScanningFile ? 'Đang đọc ảnh...' : 'Quét từ ảnh'}
                      </button>
                    </div>
                  </div>
                )}

                {cameraStarting && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950 text-white gap-3">
                    <RefreshCw className="w-7 h-7 animate-spin text-white/80" />
                    <p className="text-sm text-slate-200">Đang khởi động camera...</p>
                  </div>
                )}

                {cameraActive && (
                  <>
                    {/* Non-blocking viewfinder corner reticle */}
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                      <div
                        className={`relative transition-all duration-150 ${
                          scanMode === 'qr' ? 'w-[58%] aspect-square max-w-[240px]' : 'w-[78%] h-[38%]'
                        }`}
                      >
                        <span
                          className={`absolute top-0 left-0 w-7 h-7 border-t-[3px] border-l-[3px] rounded-tl-lg ${
                            hitFlash?.kind === 'found' ? 'border-emerald-400' : 'border-white/90'
                          }`}
                        />
                        <span
                          className={`absolute top-0 right-0 w-7 h-7 border-t-[3px] border-r-[3px] rounded-tr-lg ${
                            hitFlash?.kind === 'found' ? 'border-emerald-400' : 'border-white/90'
                          }`}
                        />
                        <span
                          className={`absolute bottom-0 left-0 w-7 h-7 border-b-[3px] border-l-[3px] rounded-bl-lg ${
                            hitFlash?.kind === 'found' ? 'border-emerald-400' : 'border-white/90'
                          }`}
                        />
                        <span
                          className={`absolute bottom-0 right-0 w-7 h-7 border-b-[3px] border-r-[3px] rounded-br-lg ${
                            hitFlash?.kind === 'found' ? 'border-emerald-400' : 'border-white/90'
                          }`}
                        />
                      </div>
                    </div>

                    {/* Instant hit confirmation banner on camera */}
                    {hitFlash && (
                      <div className="pointer-events-none absolute top-3 left-3 right-3 flex justify-center">
                        <div
                          className={`px-3.5 py-2 rounded-xl text-xs font-medium shadow-lg backdrop-blur-md max-w-full truncate ${
                            hitFlash.kind === 'found'
                              ? 'bg-emerald-600/95 text-white'
                              : hitFlash.kind === 'duplicate'
                                ? 'bg-amber-500/95 text-slate-950'
                                : 'bg-red-600/95 text-white'
                          }`}
                        >
                          {hitFlash.kind === 'found' ? '✓ ' : hitFlash.kind === 'not_found' ? '! Chưa khớp · ' : '↻ '}
                          {hitFlash.label}
                        </div>
                      </div>
                    )}

                    <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {torchSupported && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleToggleTorch();
                            }}
                            className={`min-h-[40px] px-3 py-2 rounded-xl backdrop-blur-sm text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                              torchOn ? 'bg-amber-400 text-slate-950' : 'bg-black/70 hover:bg-black/85 text-white'
                            }`}
                            aria-label={torchOn ? 'Tắt đèn flash' : 'Bật đèn flash'}
                          >
                            {torchOn ? <FlashlightOff className="w-4 h-4" /> : <Flashlight className="w-4 h-4" />}
                            {torchOn ? 'Tắt đèn' : 'Đèn'}
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void stopAllCameras();
                        }}
                        className="min-h-[40px] px-3.5 py-2 rounded-xl bg-black/70 hover:bg-black/85 backdrop-blur-sm text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <CameraOff className="w-4 h-4" />
                        Tắt camera
                      </button>
                    </div>
                  </>
                )}
              </div>

              {cameraActive && zoomRange && (
                <div className="flex items-center gap-3 px-1">
                  <ZoomIn className="w-4 h-4 text-slate-500 shrink-0" />
                  <input
                    type="range"
                    min={zoomRange.min}
                    max={zoomRange.max}
                    step={zoomRange.step}
                    value={zoomValue}
                    onChange={(e) => void handleZoomChange(Number(e.target.value))}
                    className="flex-1 accent-[#0B5D6B]"
                    aria-label="Phóng to camera"
                  />
                  <span className="text-xs font-mono tabular-nums text-slate-600 w-10 text-right">
                    {zoomValue.toFixed(1)}×
                  </span>
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={handleScanImageFile}
              />

              {cameraError && (
                <div className="flex items-start gap-2.5 p-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <span>{cameraError}</span>
                </div>
              )}

              {/* Quick default location & photo scan */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label htmlFor="default-location" className="block text-xs font-medium text-slate-600 mb-1">
                    Vị trí kiểm kê mặc định (tùy chọn)
                  </label>
                  <input
                    id="default-location"
                    type="text"
                    value={defaultLocation}
                    onChange={(e) => setDefaultLocation(e.target.value)}
                    placeholder="VD: Tầng 3 - Phòng Kế toán"
                    className="w-full min-h-[42px] px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-[#0B5D6B]"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={role === 'viewer' || isScanningFile}
                    className="w-full min-h-[42px] px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <ImagePlus className="w-4 h-4 text-slate-500" />
                    {isScanningFile ? 'Đang giải mã ảnh...' : 'Chụp / tải ảnh có mã'}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Manual Input / USB or Bluetooth Barcode Gun */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Keyboard className="w-4 h-4 text-slate-500" />
              <span>Nhập tay hoặc dùng súng quét mã vạch</span>
            </div>
            <form onSubmit={handleManualSubmit} className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  ref={manualInputRef}
                  type="text"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  disabled={role === 'viewer'}
                  placeholder="Nhập mã tài sản (VD: 3010101129001003) rồi nhấn Enter"
                  className="w-full min-h-[44px] pl-9 pr-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-[#0B5D6B] disabled:opacity-60"
                />
              </div>
              <button
                type="submit"
                disabled={!manualCode.trim() || submittingManual || role === 'viewer'}
                className="min-h-[44px] px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                {submittingManual ? 'Đang lưu...' : 'Ghi nhận'}
              </button>
            </form>
            {manualPreviewAsset && (
              <p className="text-xs text-emerald-700">
                Khớp {manualPreviewAsset.sourceType === 'TSCD' ? 'TSCĐ' : 'CCDC'}:{' '}
                <span className="font-medium">{manualPreviewAsset.name}</span>
                {manualPreviewAsset.department ? ` · ${manualPreviewAsset.department}` : ''}
              </p>
            )}
          </div>
        </div>

        {/* Right Column: Latest Scan Result & Quick Edit */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-slate-900">Kết quả quét gần nhất</h3>
              <button
                type="button"
                onClick={onOpenResults}
                className="text-xs font-medium text-[#0B5D6B] hover:underline whitespace-nowrap shrink-0 tabular-nums cursor-pointer"
              >
                Xem tất cả ({scanCount})
              </button>
            </div>

            {!lastScan ? (
              <div className="p-8 text-center space-y-2">
                <p className="text-sm font-medium text-slate-700">Chưa có mã nào được quét</p>
                <p className="text-xs text-slate-500 max-w-xs mx-auto leading-relaxed">
                  Đưa mã QR vào khung giữa camera (chạm vào màn hình nếu bị mờ). Hệ thống tự tra cứu TSCĐ / CCDC và cập nhật thẳng vào danh sách Scan.
                </p>
              </div>
            ) : (
              <div className="p-4 space-y-4">
                <div
                  className={`flex items-start gap-2.5 p-3 rounded-xl border text-sm ${
                    lastScanStatus === 'not_found' || lastScan.sourceType === 'NOT_FOUND'
                      ? 'bg-red-50 border-red-200 text-red-900'
                      : lastScanStatus === 'duplicate'
                        ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  }`}
                >
                  {lastScan.sourceType === 'NOT_FOUND' ? (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                  ) : lastScanStatus === 'duplicate' ? (
                    <Copy className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                  )}
                  <div className="min-w-0">
                    <p className="font-semibold">
                      {lastScan.sourceType === 'NOT_FOUND'
                        ? 'Chưa có trong danh sách TSCĐ / CCDC'
                        : lastScanStatus === 'duplicate'
                          ? `Mã đã quét trước đó (${lastScan.sourceType === 'TSCD' ? 'TSCĐ' : 'CCDC'})`
                          : `Đã khớp ${lastScan.sourceType === 'TSCD' ? 'TSCĐ' : 'CCDC'} và lưu vào file Scan`}
                    </p>
                    <p className="text-xs opacity-85 mt-0.5 font-mono tabular-nums">{lastScan.code}</p>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <p className="text-base font-semibold text-slate-900 leading-snug">
                    {lastScan.name || 'Thiết bị chưa rõ tên'}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                    <span>
                      {lastScan.sourceType === 'TSCD'
                        ? 'TSCĐ'
                        : lastScan.sourceType === 'CCDC'
                          ? 'CCDC'
                          : 'Chưa phân loại'}
                    </span>
                    {lastScan.department && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{lastScan.department}</span>
                      </>
                    )}
                    {lastScan.custodian && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{lastScan.custodian}</span>
                      </>
                    )}
                  </div>
                  <div className="pt-2 grid grid-cols-2 gap-3 border-t border-slate-100 mt-3 text-xs">
                    <div>
                      <span className="text-slate-500 block">Số lượng</span>
                      <span className="font-mono tabular-nums font-medium text-slate-900">
                        {lastScan.quantity} {lastScan.unit || ''}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Nguyên giá</span>
                      <span className="font-mono tabular-nums font-medium text-slate-900">
                        {formatCurrencyVND(lastScan.originalValue)}
                      </span>
                    </div>
                    {lastScan.serial && (
                      <div className="col-span-2">
                        <span className="text-slate-500 block">Serial / Model</span>
                        <span className="font-mono text-slate-900">{lastScan.serial}</span>
                      </div>
                    )}
                  </div>
                </div>

                {role !== 'viewer' && (
                  <div className="pt-3 border-t border-slate-100 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Tình trạng thực tế</label>
                        <select
                          value={editCondition}
                          onChange={(e) => setEditCondition(e.target.value)}
                          className="w-full min-h-[40px] px-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-[#0B5D6B]"
                        >
                          {CONDITION_OPTIONS.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Vị trí thực tế</label>
                        <input
                          type="text"
                          value={editLocation}
                          onChange={(e) => setEditLocation(e.target.value)}
                          placeholder="Cập nhật vị trí..."
                          className="w-full min-h-[40px] px-3 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-[#0B5D6B]"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Ghi chú kiểm kê</label>
                      <input
                        type="text"
                        value={editNote}
                        onChange={(e) => setEditNote(e.target.value)}
                        placeholder="VD: Mất tem, cần dán lại..."
                        className="w-full min-h-[40px] px-3 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-[#0B5D6B]"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleSaveQuickEdit()}
                      disabled={savingEdit}
                      className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-[#0B5D6B] hover:bg-[#084752] disabled:opacity-50 text-white text-sm font-medium transition-colors cursor-pointer"
                    >
                      {savingEdit
                        ? 'Đang cập nhật...'
                        : savedEditFlash
                          ? 'Đã cập nhật'
                          : 'Lưu cập nhật cho mã này'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
