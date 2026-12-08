import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import heroBannerImg from './assets/images/hero_cobalt_facets_1796549541370.jpg';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Cookie,
  Download,
  Edit3,
  Eye,
  Facebook,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  HardDrive,
  Laptop,
  Link as LinkIcon,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Video,
  X,
  XCircle,
  Youtube
} from 'lucide-react';
import { db, appId, doc, getDoc, setDoc, onSnapshot, ensureFirebaseAuth } from './lib/firebase';
import {
  aiFormatCandidateName,
  buildColabNotebookJson,
  DEFAULT_KEYWORDS,
  DEFAULT_POST_TEMPLATE,
  detectPlatform,
  formatBytes,
  generatePostTemplate,
  padNumber,
  parseSheetRows
} from './lib/parser';
import type { BatchItemState, BatchJobStatus, DesktopOutputMode, SyncStatusType, VideoItem } from './types';
import { PostComposer } from './components/PostComposer';
import { CookiesModal } from './components/CookiesModal';
import { FirebaseHelpModal } from './components/FirebaseHelpModal';
import { PcDownloadModal } from './components/PcDownloadModal';

type FilterKind = 'all' | 'social' | 'youtube' | 'tiktok' | 'facebook' | 'drive' | 'error';

class StaticHostError extends Error {
  constructor(message = 'Trang tĩnh (GitHub Pages) chưa kết nối máy chủ Node.js.') {
    super(message);
    this.name = 'StaticHostError';
  }
}

async function safeParseJson<T = Record<string, unknown>>(res: Response): Promise<T> {
  const text = await res.text();
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error('Máy chủ không phản hồi dữ liệu.');
  }
  if (trimmed.startsWith('<')) {
    throw new StaticHostError();
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error('Dữ liệu phản hồi từ máy chủ không hợp lệ.');
  }
}

const SESSION_STORAGE_KEY = 'videostudio_session_v1';

interface SessionSnapshot {
  videoData?: VideoItem[];
  fileName?: string;
  sheetUrl?: string;
  rangeFrom?: number;
  rangeTo?: number;
  hiddenIds?: number[];
  filterStatus?: FilterKind;
  searchTerm?: string;
  viewMode?: 'download' | 'post';
  postContents?: Record<number, string>;
  batchJob?: BatchJobStatus | null;
}

function readSessionSnapshot(): SessionSnapshot {
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as SessionSnapshot) : {};
  } catch {
    return {};
  }
}

export default function App() {
  const initialSessionRef = useRef<SessionSnapshot | null>(null);
  if (initialSessionRef.current === null) {
    initialSessionRef.current = readSessionSnapshot();
  }
  const initSnap = initialSessionRef.current;

  const [videoData, setVideoData] = useState<VideoItem[]>(() =>
    Array.isArray(initSnap.videoData) ? initSnap.videoData : []
  );
  const [fileName, setFileName] = useState(() => (typeof initSnap.fileName === 'string' ? initSnap.fileName : ''));
  const [sheetUrl, setSheetUrl] = useState(() => (typeof initSnap.sheetUrl === 'string' ? initSnap.sheetUrl : ''));
  const [isSheetLoading, setIsSheetLoading] = useState(false);
  const [error, setError] = useState('');
  const [checkSummary, setCheckSummary] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [searchTerm, setSearchTerm] = useState(() => (typeof initSnap.searchTerm === 'string' ? initSnap.searchTerm : ''));
  const [activeTab, setActiveTab] = useState<'file' | 'sheet'>('file');
  const [filterStatus, setFilterStatus] = useState<FilterKind>(() => initSnap.filterStatus || 'all');

  const [rangeFrom, setRangeFrom] = useState(() => (typeof initSnap.rangeFrom === 'number' ? initSnap.rangeFrom : 1));
  const [rangeTo, setRangeTo] = useState(() => (typeof initSnap.rangeTo === 'number' ? initSnap.rangeTo : 1));
  const [hiddenIds, setHiddenIds] = useState<number[]>(() =>
    Array.isArray(initSnap.hiddenIds) ? initSnap.hiddenIds : []
  );

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingName, setEditingName] = useState('');
  const [editingLinkId, setEditingLinkId] = useState<number | null>(null);
  const [editingLinkValue, setEditingLinkValue] = useState('');

  const [showAddRow, setShowAddRow] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualSbd, setManualSbd] = useState('');
  const [manualLink, setManualLink] = useState('');

  const [toast, setToast] = useState('');
  const [viewMode, setViewMode] = useState<'download' | 'post'>(() =>
    initSnap.viewMode === 'post' ? 'post' : 'download'
  );
  const [postContents, setPostContents] = useState<Record<number, string>>(() =>
    initSnap.postContents && typeof initSnap.postContents === 'object' ? initSnap.postContents : {}
  );
  const [templateKeywords, setTemplateKeywords] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('videostudio_template_keywords');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_KEYWORDS;
  });
  const [postTemplate, setPostTemplate] = useState<string>(() => {
    try {
      return localStorage.getItem('videostudio_post_template') || DEFAULT_POST_TEMPLATE;
    } catch {
      return DEFAULT_POST_TEMPLATE;
    }
  });

  // Direct download & Batch states
  const [backendMode, setBackendMode] = useState<'checking' | 'node' | 'static'>('checking');
  const [apiBaseUrl, setApiBaseUrl] = useState<string>(() => {
    try {
      return localStorage.getItem('videostudio_api_base') || '';
    } catch {
      return '';
    }
  });
  const [serverUrlInput, setServerUrlInput] = useState<string>(() => {
    try {
      return localStorage.getItem('videostudio_api_base') || 'http://localhost:3000';
    } catch {
      return 'http://localhost:3000';
    }
  });
  const [isConnectingServer, setIsConnectingServer] = useState(false);
  const [cookiesText, setCookiesText] = useState<string>(() => {
    try {
      return localStorage.getItem('videosync_cookies_txt') || '';
    } catch {
      return '';
    }
  });
  const [showCookiesModal, setShowCookiesModal] = useState(false);
  const [showPcModal, setShowPcModal] = useState(false);
  const [needsCookiesHint, setNeedsCookiesHint] = useState(false);
  const [checkProgress, setCheckProgress] = useState<{ done: number; total: number } | null>(null);
  const [singleDownloadingId, setSingleDownloadingId] = useState<number | null>(null);
  const [isDownloadingZip, setIsDownloadingZip] = useState(false);
  const [batchJob, setBatchJob] = useState<BatchJobStatus | null>(() => initSnap.batchJob || null);
  const [isStartingBatch, setIsStartingBatch] = useState(false);
  const autoZipDownloadedRef = useRef<string | null>(null);

  // Desktop (.exe) mode state
  const isDesktop = Boolean(typeof window !== 'undefined' && window.videoStudioDesktop?.isDesktop);
  const [desktopOutputDir, setDesktopOutputDir] = useState('');
  const [desktopOutputMode, setDesktopOutputMode] = useState<DesktopOutputMode>(() => {
    try {
      const saved = localStorage.getItem('videostudio_output_mode');
      if (saved === 'zip' || saved === 'folder' || saved === 'both') return saved;
    } catch {
      // ignore
    }
    return 'folder';
  });

  // Firebase sync state
  const [syncStatus, setSyncStatus] = useState<SyncStatusType>('connecting');
  const [firebaseErrorDetail, setFirebaseErrorDetail] = useState('');
  const [showFirebaseHelp, setShowFirebaseHelp] = useState(false);
  const isInitialLoadDone = useRef(false);
  const isRemoteApplying = useRef(false);
  const saveSettingsTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? '' : prev));
    }, 4500);
  }, []);

  // --- Firebase Sync (Keeps only user setup/templates across reloads) ---

  const saveTemplateSettingsNow = useCallback(
    async (tpl = postTemplate, kws = templateKeywords, notify = false) => {
      try {
        setSyncStatus('saving');
        await ensureFirebaseAuth();
        const settingsDocRef = doc(db, 'artifacts', appId, 'public', 'data', 'post_settings', 'template_config');
        await setDoc(
          settingsDocRef,
          {
            postTemplate: tpl,
            templateKeywords: kws,
            updatedAt: new Date().toISOString()
          },
          { merge: true }
        );
        setSyncStatus('saved');
        setFirebaseErrorDetail('');
        if (notify) showToast('Đã lưu bản cài đặt bài đăng lên Firebase.');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Lỗi kết nối Firestore';
        setSyncStatus('error');
        setFirebaseErrorDetail(msg.includes('permission') ? 'Chưa mở quyền Rules trong Firestore' : msg);
      }
    },
    [postTemplate, templateKeywords, showToast]
  );

  const savePostContentsNow = useCallback(
    async (posts = postContents, notify = false) => {
      try {
        setSyncStatus('saving');
        await ensureFirebaseAuth();
        const postsDocRef = doc(db, 'artifacts', appId, 'public', 'data', 'post_contents', 'saved_posts');
        await setDoc(
          postsDocRef,
          {
            postContents: posts,
            updatedAt: new Date().toISOString()
          },
          { merge: true }
        );
        setSyncStatus('saved');
        setFirebaseErrorDetail('');
        if (notify) showToast('Đã lưu toàn bộ nội dung bài đăng lên Firebase.');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Lỗi kết nối Firestore';
        setSyncStatus('error');
        setFirebaseErrorDetail(msg.includes('permission') ? 'Chưa mở quyền Rules trong Firestore' : msg);
      }
    },
    [postContents, showToast]
  );

  const connectFirestore = useCallback(async () => {
    try {
      setSyncStatus('connecting');
      await ensureFirebaseAuth();

      const settingsDocRef = doc(db, 'artifacts', appId, 'public', 'data', 'post_settings', 'template_config');
      const workspaceDocRef = doc(db, 'artifacts', appId, 'public', 'data', 'workspace_state', 'saved_data');

      const [settingsSnap, workspaceSnap] = await Promise.all([
        getDoc(settingsDocRef),
        getDoc(workspaceDocRef)
      ]);

      isRemoteApplying.current = true;

      if (settingsSnap.exists()) {
        const sData = settingsSnap.data();
        if (typeof sData.postTemplate === 'string') setPostTemplate(sData.postTemplate);
        if (Array.isArray(sData.templateKeywords)) setTemplateKeywords(sData.templateKeywords);
      } else if (workspaceSnap.exists()) {
        const wData = workspaceSnap.data();
        if (typeof wData.postTemplate === 'string') setPostTemplate(wData.postTemplate);
        if (Array.isArray(wData.templateKeywords)) setTemplateKeywords(wData.templateKeywords);
      }

      setTimeout(() => {
        isRemoteApplying.current = false;
        isInitialLoadDone.current = true;
      }, 150);

      setSyncStatus('saved');
      setFirebaseErrorDetail('');
    } catch (err) {
      isInitialLoadDone.current = true;
      setSyncStatus('error');
      const msg = err instanceof Error ? err.message : 'Chưa kết nối Firestore';
      setFirebaseErrorDetail(msg.includes('permission') ? 'Chưa bật quyền đọc/ghi Firestore Rules' : msg);
    }
  }, []);

  useEffect(() => {
    connectFirestore();

    const settingsDocRef = doc(db, 'artifacts', appId, 'public', 'data', 'post_settings', 'template_config');
    const unsubSettings = onSnapshot(
      settingsDocRef,
      (snap) => {
        if (!snap.exists() || snap.metadata.hasPendingWrites || !isInitialLoadDone.current) return;
        const sData = snap.data();
        isRemoteApplying.current = true;
        if (typeof sData.postTemplate === 'string') setPostTemplate(sData.postTemplate);
        if (Array.isArray(sData.templateKeywords)) setTemplateKeywords(sData.templateKeywords);
        setTimeout(() => {
          isRemoteApplying.current = false;
        }, 100);
      },
      () => undefined
    );

    return () => {
      unsubSettings();
    };
  }, [connectFirestore]);

  const resolveApiUrl = useCallback(
    (path: string, baseOverride?: string) => {
      const base = (baseOverride !== undefined ? baseOverride : apiBaseUrl).replace(/\/+$/, '');
      return `${base}${path}`;
    },
    [apiBaseUrl]
  );

  const apiFetch = useCallback(
    (path: string, init?: RequestInit, baseOverride?: string) => {
      const base = (baseOverride !== undefined ? baseOverride : apiBaseUrl).replace(/\/+$/, '');
      return fetch(`${base}${path}`, {
        ...init,
        credentials: base ? 'omit' : 'include'
      });
    },
    [apiBaseUrl]
  );

  const probeBackend = useCallback(async (manualBase?: string, notify = false): Promise<boolean> => {
    const checkCandidate = async (candidate: string): Promise<boolean> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1800);
      try {
        const base = candidate.replace(/\/+$/, '');
        const res = await fetch(`${base}/api/health`, {
          credentials: base ? 'omit' : 'include',
          signal: controller.signal
        });
        if (!res.ok) return false;
        const data = await safeParseJson<{ ok?: boolean; mode?: string }>(res);
        return Boolean(data?.ok);
      } catch {
        return false;
      } finally {
        clearTimeout(timer);
      }
    };

    if (manualBase !== undefined) {
      const clean = manualBase.trim().replace(/\/+$/, '');
      setIsConnectingServer(true);
      const ok = await checkCandidate(clean);
      setIsConnectingServer(false);
      if (ok) {
        setApiBaseUrl(clean);
        setBackendMode('node');
        try {
          if (clean) localStorage.setItem('videostudio_api_base', clean);
          else localStorage.removeItem('videostudio_api_base');
        } catch {
          // ignore storage errors
        }
        if (notify) showToast(`Đã kết nối máy chủ tải video: ${clean || window.location.origin}`);
        return true;
      }
      if (notify) {
        setError(`Không kết nối được tới "${clean || 'máy chủ hiện tại'}". Hãy chắc chắn đã chạy npm run dev trên máy chủ đó.`);
      }
      return false;
    }

    // Auto-probe: same-origin first -> saved server -> localhost:3000
    if (await checkCandidate('')) {
      setApiBaseUrl('');
      setBackendMode('node');
      return true;
    }

    let saved = '';
    try {
      saved = (localStorage.getItem('videostudio_api_base') || '').trim().replace(/\/+$/, '');
    } catch {
      saved = '';
    }
    if (saved && (await checkCandidate(saved))) {
      setApiBaseUrl(saved);
      setBackendMode('node');
      return true;
    }

    if (await checkCandidate('http://localhost:3000')) {
      setApiBaseUrl('http://localhost:3000');
      setServerUrlInput('http://localhost:3000');
      setBackendMode('node');
      return true;
    }

    setBackendMode('static');
    return false;
  }, [showToast]);

  useEffect(() => {
    probeBackend();
  }, [probeBackend]);

  // Hydrate Windows Desktop configuration (output folder, mode, saved cookies)
  useEffect(() => {
    const bridge = typeof window !== 'undefined' ? window.videoStudioDesktop : undefined;
    if (!bridge?.isDesktop) return;
    bridge
      .getConfig()
      .then((cfg) => {
        if (cfg.outputDir) setDesktopOutputDir(cfg.outputDir);
        if (cfg.outputMode) setDesktopOutputMode(cfg.outputMode);
        if (cfg.cookiesText && !cookiesText) {
          setCookiesText(cfg.cookiesText);
          try {
            localStorage.setItem('videosync_cookies_txt', cfg.cookiesText);
          } catch {
            // ignore
          }
        }
      })
      .catch(() => undefined);
  }, []);

  // Keep active workspace intact when switching browser tabs / backgrounding
  useEffect(() => {
    try {
      const snapshot: SessionSnapshot = {
        videoData,
        fileName,
        sheetUrl,
        rangeFrom,
        rangeTo,
        hiddenIds,
        filterStatus,
        searchTerm,
        viewMode,
        postContents,
        batchJob
      };
      sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // ignore storage quota errors on very large sheets
    }
  }, [videoData, fileName, sheetUrl, rangeFrom, rangeTo, hiddenIds, filterStatus, searchTerm, viewMode, postContents, batchJob]);

  useEffect(() => {
    try {
      localStorage.setItem('videostudio_post_template', postTemplate);
      localStorage.setItem('videostudio_template_keywords', JSON.stringify(templateKeywords));
    } catch {
      // ignore storage errors
    }
    if (!isInitialLoadDone.current || isRemoteApplying.current) return;
    setSyncStatus('saving');
    if (saveSettingsTimeoutRef.current) clearTimeout(saveSettingsTimeoutRef.current);
    saveSettingsTimeoutRef.current = setTimeout(() => {
      saveTemplateSettingsNow(postTemplate, templateKeywords, false);
    }, 400);
    return () => {
      if (saveSettingsTimeoutRef.current) clearTimeout(saveSettingsTimeoutRef.current);
    };
  }, [postTemplate, templateKeywords, saveTemplateSettingsNow]);

  // --- Reliable Streaming Download (direct anchor on local/desktop; authenticated fetch on remote proxy) ---

  const downloadBinaryViaFetch = useCallback(async (pathOrUrl: string, fallbackFileName: string) => {
    const isAbsolute = /^https?:\/\//i.test(pathOrUrl);
    const targetUrl = isAbsolute ? pathOrUrl : resolveApiUrl(pathOrUrl);
    const isLocalOrigin =
      isDesktop ||
      /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(targetUrl) ||
      (typeof window !== 'undefined' &&
        (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'));

    if (isLocalOrigin) {
      const a = document.createElement('a');
      a.href = targetUrl;
      a.download = fallbackFileName;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return;
    }

    try {
      setIsDownloadingZip(true);
      const res = await fetch(targetUrl, {
        credentials: !isAbsolute && !apiBaseUrl ? 'include' : 'omit'
      });
      const contentType = (res.headers.get('content-type') || '').toLowerCase();

      if (!res.ok || contentType.includes('text/html')) {
        let errMsg = 'Không thể tải file về máy.';
        if (contentType.includes('application/json')) {
          const j = await safeParseJson<{ error?: string }>(res).catch(() => null);
          if (j?.error) errMsg = j.error;
        } else if (contentType.includes('text/html')) {
          errMsg = 'Trình duyệt chặn tải tự động. Vui lòng bấm nút "Tải lại file .ZIP".';
        }
        throw new Error(errMsg);
      }

      const disposition = res.headers.get('content-disposition') || '';
      let resolvedName = fallbackFileName;
      const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
      const asciiMatch = disposition.match(/filename="([^"]+)"/i);
      if (utf8Match?.[1]) {
        resolvedName = decodeURIComponent(utf8Match[1]);
      } else if (asciiMatch?.[1]) {
        resolvedName = asciiMatch[1];
      }

      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = resolvedName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi tải file về máy.');
    } finally {
      setIsDownloadingZip(false);
    }
  }, [apiBaseUrl, isDesktop, resolveApiUrl]);

  // --- Filtered & Selected Items (Unselected/filtered-out rows are HIDDEN) ---

  const hiddenSet = useMemo(() => new Set(hiddenIds), [hiddenIds]);

  const filteredData = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return videoData.filter((item) => {
      if (item.id < rangeFrom || item.id > rangeTo) return false;
      if (hiddenSet.has(item.id)) return false;

      if (q) {
        const hitName = item.name.toLowerCase().includes(q);
        const hitLink = item.link.toLowerCase().includes(q);
        if (!hitName && !hitLink) return false;
      }

      if (filterStatus === 'social') {
        return item.platform === 'youtube' || item.platform === 'tiktok' || item.platform === 'facebook';
      }
      if (filterStatus === 'youtube') return item.platform === 'youtube';
      if (filterStatus === 'tiktok') return item.platform === 'tiktok';
      if (filterStatus === 'facebook') return item.platform === 'facebook';
      if (filterStatus === 'drive') return item.platform === 'drive';
      if (filterStatus === 'error') return item.status === 'error' || item.status === 'warning';
      return true;
    });
  }, [videoData, rangeFrom, rangeTo, hiddenSet, searchTerm, filterStatus]);

  // --- Stable Batch Download Polling (resilient across browser tab switches) ---

  const rangeBoundsRef = useRef({ from: rangeFrom, to: rangeTo });
  rangeBoundsRef.current = { from: rangeFrom, to: rangeTo };

  const activeBatchJobId = batchJob?.jobId;
  const activeBatchStatus = batchJob?.status;

  useEffect(() => {
    if (!activeBatchJobId || activeBatchStatus !== 'running' || activeBatchJobId.startsWith('browser-')) return;

    let cancelled = false;
    const pollOnce = async () => {
      if (cancelled) return;
      try {
        const res = await apiFetch(`/api/batch/${encodeURIComponent(activeBatchJobId)}/status`);
        if (res.status === 404) {
          setBatchJob((prev) => (prev ? { ...prev, status: 'cancelled' } : null));
          return;
        }
        if (!res.ok) return;
        const data = await safeParseJson<BatchJobStatus>(res);
        if (cancelled) return;
        setBatchJob(data);

        if (data.items.some((it) => /cookies|xác minh|riêng tư/i.test(it.message))) {
          setNeedsCookiesHint(true);
        }

        if (data.status === 'completed' && autoZipDownloadedRef.current !== data.jobId) {
          autoZipDownloadedRef.current = data.jobId;
          if (data.completed === 0) {
            showToast('Chưa có video nào tải thành công. Hãy kiểm tra lại link hoặc nạp Cookies.');
          } else if (data.outputMode === 'folder') {
            showToast(`Đã tải & lưu xong ${data.completed}/${data.total} video vào thư mục!`);
          } else if (data.zipReady) {
            showToast(`Đã tải & đóng gói xong ${data.completed}/${data.total} video! Đang lưu file .ZIP...`);
            downloadBinaryViaFetch(
              `/api/batch/${encodeURIComponent(data.jobId)}/zip`,
              `Video_Dong_Bo_STT_${rangeBoundsRef.current.from}_den_${rangeBoundsRef.current.to}.zip`
            );
          }
        }
      } catch {
        // ignore transient poll error
      }
    };

    const timer = setInterval(pollOnce, 900);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        pollOnce();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [activeBatchJobId, activeBatchStatus, apiFetch, downloadBinaryViaFetch, showToast]);

  // --- Import Excel / Google Sheets ---

  const processExcel = (file: File) => {
    setError('');
    setCheckSummary(null);
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: 'array' });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        const jsonRowsArr = XLSX.utils.sheet_to_json(worksheet, { header: 1, raw: false, defval: '' }) as unknown[][];
        const parsedData = parseSheetRows(jsonRowsArr);

        if (parsedData.length === 0) {
          setError('Không tìm thấy dữ liệu hợp lệ trong file Excel.');
          return;
        }

        setVideoData(parsedData);
        setRangeFrom(1);
        setRangeTo(parsedData.length);
        setHiddenIds([]);
        setFilterStatus('all');
        setSearchTerm('');
        setFileName(file.name);
        setBatchJob(null);
        showToast(`Đã phân loại và chuẩn hóa ${parsedData.length} thí sinh từ ${file.name}.`);
      } catch {
        setError('Không thể đọc file Excel. Vui lòng kiểm tra lại định dạng file.');
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const processGoogleSheets = async () => {
    if (!sheetUrl.trim()) {
      setError('Vui lòng dán liên kết Google Sheets.');
      return;
    }

    setError('');
    setCheckSummary(null);
    setIsSheetLoading(true);

    try {
      let csvText = '';
      const sheetIdMatch = sheetUrl.trim().match(/\/d\/([a-zA-Z0-9-_]+)/);
      if (!sheetIdMatch) {
        throw new Error('Link Google Sheets không hợp lệ (dạng https://docs.google.com/spreadsheets/d/...).');
      }

      let fetchedFromProxy = false;
      if (backendMode !== 'static') {
        const res = await apiFetch('/api/sheets-proxy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: sheetUrl.trim() })
        }).catch(() => null);

        if (res) {
          try {
            const payload = await safeParseJson<{ csvText?: string; error?: string }>(res);
            if (!res.ok) throw new Error(payload.error || 'Không thể tải Google Sheets');
            if (payload.csvText) {
              csvText = payload.csvText;
              fetchedFromProxy = true;
            }
          } catch (proxyErr) {
            if (!(proxyErr instanceof StaticHostError)) {
              throw proxyErr;
            }
            setBackendMode('static');
          }
        }
      }

      if (!fetchedFromProxy) {
        // Static hosting fallback (GitHub Pages)
        const sheetId = sheetIdMatch[1];
        const gidMatch = sheetUrl.match(/[#&?]gid=([0-9]+)/);
        const gid = gidMatch ? gidMatch[1] : '0';
        const endpoints = [
          `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/export?format=csv&gid=${encodeURIComponent(gid)}`,
          `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/gviz/tq?tqx=out:csv&gid=${encodeURIComponent(gid)}`
        ];

        for (const ep of endpoints) {
          try {
            const directRes = await fetch(ep);
            if (!directRes.ok) continue;
            const txt = await directRes.text();
            if (txt && !txt.trim().startsWith('<!DOCTYPE html')) {
              csvText = txt;
              break;
            }
          } catch {
            // try next endpoint
          }
        }

        if (!csvText) {
          throw new Error('Không thể truy cập Google Sheets. Hãy bật quyền "Bất kỳ ai có liên kết đều có thể xem".');
        }
      }

      const workbook = XLSX.read(csvText, { type: 'string' });
      const firstSheetName = workbook.SheetNames[0];
      const worksheet = workbook.Sheets[firstSheetName];
      const jsonRowsArr = XLSX.utils.sheet_to_json(worksheet, { header: 1, raw: false, defval: '' }) as unknown[][];
      const parsedData = parseSheetRows(jsonRowsArr);

      if (parsedData.length === 0) {
        throw new Error('Không tìm thấy dữ liệu hợp lệ trong Google Sheets này.');
      }

      setVideoData(parsedData);
      setRangeFrom(1);
      setRangeTo(parsedData.length);
      setHiddenIds([]);
      setFilterStatus('all');
      setSearchTerm('');
      setFileName('Google_Sheets_Data');
      setBatchJob(null);
      showToast(`Đã chuẩn hóa ${parsedData.length} thí sinh từ Google Sheets.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi kết nối Google Sheets.');
    } finally {
      setIsSheetLoading(false);
    }
  };

  // --- Link Actions & Editing ---

  const handleAddManualRow = (e: React.FormEvent) => {
    e.preventDefault();
    const link = manualLink.trim();
    if (!link) return;

    const index = videoData.length;
    const formattedName = aiFormatCandidateName(manualName.trim(), manualSbd.trim(), '', '', index, null);
    const platform = detectPlatform(link);

    const nextItem: VideoItem = {
      id: index + 1,
      link,
      name: formattedName,
      originalName: manualName.trim() || `Thí Sinh ${index + 1}`,
      tinh: '',
      tacPham: '',
      platform,
      status: 'pending',
      message: 'Chưa kiểm tra'
    };

    const nextList = [...videoData, nextItem];
    setVideoData(nextList);
    if (rangeTo < nextList.length) setRangeTo(nextList.length);
    setManualName('');
    setManualSbd('');
    setManualLink('');
    setShowAddRow(false);
    showToast('Đã thêm link video vào danh sách.');
  };

  const handleSaveLink = (id: number) => {
    const newLink = editingLinkValue.trim();
    const newPlatform = detectPlatform(newLink);
    setVideoData((prev) =>
      prev.map((v) =>
        v.id === id
          ? {
              ...v,
              link: newLink,
              platform: newPlatform,
              status: newLink ? 'pending' : 'warning',
              message: newLink ? 'Chưa kiểm tra' : 'Thiếu link video'
            }
          : v
      )
    );
    setEditingLinkId(null);
  };

  const handleHideRow = (id: number) => {
    setHiddenIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  };

  const handleResetFilters = () => {
    setRangeFrom(1);
    setRangeTo(Math.max(1, videoData.length));
    setHiddenIds([]);
    setFilterStatus('all');
    setSearchTerm('');
  };

  // --- Check Links: ONLY checks selected/filtered visible items (skips unselected) ---

  const checkLinks = async () => {
    if (filteredData.length === 0) return;
    const snapshot = [...filteredData];
    setIsChecking(true);
    setError('');
    setCheckSummary(null);
    setCheckProgress({ done: 0, total: snapshot.length });

    const CHUNK_SIZE = 5;
    let totalErrors = 0;
    let totalChecked = 0;
    let sawNeedsCookies = false;

    const extractYouTubeId = (url: string): string | null => {
      const m = url.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
      return m ? m[1] : null;
    };

    const checkYouTubeImage = (videoId: string): Promise<boolean> =>
      new Promise((resolve) => {
        const img = new Image();
        const timer = setTimeout(() => resolve(false), 5000);
        img.onload = () => {
          clearTimeout(timer);
          resolve(img.naturalWidth > 120);
        };
        img.onerror = () => {
          clearTimeout(timer);
          resolve(false);
        };
        img.src = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
      });

    try {
      let useStaticChecker = backendMode === 'static';
      for (let i = 0; i < snapshot.length; i += CHUNK_SIZE) {
        const chunk = snapshot.slice(i, i + CHUNK_SIZE);
        const res = !useStaticChecker
          ? await apiFetch('/api/check-links', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                items: chunk.map((v) => ({ id: v.id, link: v.link, platform: v.platform })),
                cookiesText
              })
            }).catch(() => null)
          : null;

        let results: Array<{ id: number; ok: boolean; message: string; needsCookies?: boolean }> | null = null;
        if (res) {
          try {
            const data = await safeParseJson<{
              results?: Array<{ id: number; ok: boolean; message: string; needsCookies?: boolean }>;
              error?: string;
            }>(res);
            if (!res.ok) throw new Error(data.error || 'Lỗi kiểm tra link');
            results = data.results || [];
          } catch (checkErr) {
            if (!(checkErr instanceof StaticHostError)) {
              throw checkErr;
            }
            results = null;
          }
        }

        if (!results) {
          useStaticChecker = true;
          if (backendMode !== 'static') setBackendMode('static');
          // Static hosting checker (GitHub Pages browser-side check)
          results = await Promise.all(
            chunk.map(async (item) => {
              if (!item.link) return { id: item.id, ok: false, message: 'Thiếu link video' };
              try {
                new URL(item.link);
              } catch {
                return { id: item.id, ok: false, message: 'Link sai định dạng URL' };
              }

              if (item.platform === 'youtube') {
                const ytId = extractYouTubeId(item.link);
                if (!ytId) return { id: item.id, ok: false, message: 'Không tìm thấy ID video YouTube' };
                try {
                  const r = await fetch(`https://noembed.com/embed?url=${encodeURIComponent(item.link)}`);
                  if (r.ok) {
                    const info = await r.json().catch(() => null);
                    if (info?.title) return { id: item.id, ok: true, message: 'Link hợp lệ (OK)' };
                    if (info?.error) {
                      const imgOk = await checkYouTubeImage(ytId);
                      return imgOk
                        ? { id: item.id, ok: true, message: 'Link YouTube sẵn sàng' }
                        : { id: item.id, ok: false, message: 'Video YouTube riêng tư hoặc lỗi' };
                    }
                  }
                } catch {
                  // fallback to thumbnail check
                }
                const imgOk = await checkYouTubeImage(ytId);
                return imgOk
                  ? { id: item.id, ok: true, message: 'Link hợp lệ (OK)' }
                  : { id: item.id, ok: false, message: 'Video YouTube không khả dụng' };
              }

              if (item.platform === 'tiktok') {
                try {
                  const r = await fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(item.link)}`);
                  if (r.ok) return { id: item.id, ok: true, message: 'TikTok sẵn sàng (OK)' };
                } catch {
                  // ignore CORS/shortlink fallback
                }
                if (/vt\.tiktok\.com|vm\.tiktok\.com|tiktok\.com\/@/.test(item.link)) {
                  return { id: item.id, ok: true, message: 'Link TikTok hợp lệ' };
                }
                return { id: item.id, ok: false, message: 'Video TikTok không khả dụng' };
              }

              if (item.platform === 'drive') {
                if (item.link.includes('/folders/') || item.link.includes('folderview')) {
                  return { id: item.id, ok: false, message: 'Lỗi: Link thư mục (không phải file)' };
                }
                const hasId = /(?:file\/d\/|open\?id=|uc\?id=|id=)([\w-]{15,})/.test(item.link);
                return hasId
                  ? { id: item.id, ok: true, message: 'Drive hợp lệ (OK)' }
                  : { id: item.id, ok: false, message: 'Thiếu ID tệp Google Drive' };
              }

              if (item.platform === 'facebook') {
                return { id: item.id, ok: true, message: 'Đã nhận diện link Facebook' };
              }

              return { id: item.id, ok: true, message: 'Link hợp lệ' };
            })
          );
        }

        const resultMap = new Map<number, { ok: boolean; message: string; needsCookies?: boolean }>();
        for (const r of results) {
          resultMap.set(Number(r.id), {
            ok: Boolean(r.ok),
            message: String(r.message || ''),
            needsCookies: Boolean(r.needsCookies)
          });
          if (r.needsCookies) sawNeedsCookies = true;
        }

        setVideoData((prev) =>
          prev.map((item) => {
            const matched = resultMap.get(item.id);
            if (!matched) return item;
            if (!item.link) {
              return { ...item, status: 'warning', message: 'Thiếu link video' };
            }
            return {
              ...item,
              status: matched.ok ? 'ok' : 'error',
              message: matched.message
            };
          })
        );

        chunk.forEach((item) => {
          const matched = resultMap.get(item.id);
          if (!item.link || (matched && !matched.ok)) {
            totalErrors++;
          }
        });

        totalChecked += chunk.length;
        setCheckProgress({ done: totalChecked, total: snapshot.length });
      }

      if (sawNeedsCookies) setNeedsCookiesHint(true);

      const skippedCount = videoData.length - snapshot.length;
      const skipNote = skippedCount > 0 ? ` (đã bỏ qua ${skippedCount} mục không chọn)` : '';

      if (totalErrors > 0) {
        setCheckSummary({
          type: 'error',
          text: `Đã kiểm tra ${snapshot.length} mục đã chọn${skipNote}: phát hiện ${totalErrors} link lỗi hoặc thiếu.`
        });
      } else {
        setCheckSummary({
          type: 'success',
          text: `Đã kiểm tra xong ${snapshot.length} mục đã chọn${skipNote}: tất cả đều sẵn sàng!`
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể kiểm tra danh sách link.');
    } finally {
      setIsChecking(false);
      setCheckProgress(null);
    }
  };

  // --- Direct 1-Click Single Video Download ---

  const fetchTikTokDirectBlob = async (url: string): Promise<Blob> => {
    const apiRes = await fetch(`https://www.tikwm.com/api/?url=${encodeURIComponent(url)}&hd=1`);
    const info = await safeParseJson<{ code?: number; msg?: string; data?: { hdplay?: string; play?: string } }>(apiRes);
    const mediaUrl = info?.data?.hdplay || info?.data?.play;
    if (!mediaUrl) {
      throw new Error(info?.msg || 'Không lấy được liên kết tải TikTok trực tiếp.');
    }
    const vidRes = await fetch(mediaUrl);
    if (!vidRes.ok) {
      throw new Error('Không thể tải luồng video từ TikTok CDN.');
    }
    return await vidRes.blob();
  };

  const triggerBlobDownload = (blob: Blob, filename: string) => {
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
  };

  const handleDirectSingleDownload = async (item: VideoItem) => {
    if (!item.link) return;
    setSingleDownloadingId(item.id);
    setError('');

    try {
      if (backendMode !== 'static') {
        try {
          const saveDirectToFolder =
            isDesktop && (desktopOutputMode === 'folder' || desktopOutputMode === 'both') && Boolean(desktopOutputDir);
          const res = await apiFetch('/api/download-single', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              url: item.link,
              filename: item.name,
              cookiesText,
              outputDir: saveDirectToFolder ? desktopOutputDir : undefined,
              saveToFolder: saveDirectToFolder
            })
          });

          const cType = (res.headers.get('content-type') || '').toLowerCase();
          if (res.status === 404 || res.status === 405 || cType.includes('text/html')) {
            throw new StaticHostError();
          }
          if (!res.ok) {
            const errData = await safeParseJson<{ error?: string }>(res).catch(() => ({ error: 'Không thể tải video' }));
            throw new Error(errData.error || 'Lỗi tải video');
          }

          if (saveDirectToFolder && cType.includes('application/json')) {
            const savedInfo = await safeParseJson<{ ok?: boolean; fileName?: string }>(res);
            setVideoData((prev) =>
              prev.map((v) => (v.id === item.id ? { ...v, status: 'ok', message: 'Đã lưu vào thư mục' } : v))
            );
            showToast(`Đã lưu vào thư mục: ${savedInfo.fileName || `${item.name}.mp4`}`);
            return;
          }

          const blob = await res.blob();
          triggerBlobDownload(blob, `${item.name}.mp4`);
          setVideoData((prev) =>
            prev.map((v) => (v.id === item.id ? { ...v, status: 'ok', message: 'Đã tải xong' } : v))
          );
          showToast(`Đã tải & đổi tên xong: ${item.name}.mp4`);
          return;
        } catch (innerErr) {
          if (!(innerErr instanceof StaticHostError)) {
            throw innerErr;
          }
          setBackendMode('static');
        }
      }

      // Static mode (GitHub Pages without Node.js server)
      if (item.platform === 'tiktok') {
        const blob = await fetchTikTokDirectBlob(item.link);
        triggerBlobDownload(blob, `${item.name}.mp4`);
        setVideoData((prev) =>
          prev.map((v) => (v.id === item.id ? { ...v, status: 'ok', message: 'Đã tải xong' } : v))
        );
        showToast(`Đã tải & đổi tên xong: ${item.name}.mp4`);
        return;
      }

      throw new Error(
        'Trình duyệt tĩnh trên GitHub Pages bị chặn CORS với YouTube/Facebook/Drive. Hãy kết nối máy chủ Node.js (chạy npm run dev ở cổng 3000) hoặc bấm "Tải kịch bản Colab (.ipynb)".'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể tải video';
      if (/cookies|xác minh|riêng tư/i.test(msg)) {
        setNeedsCookiesHint(true);
      }
      setVideoData((prev) =>
        prev.map((v) => (v.id === item.id ? { ...v, status: 'error', message: msg } : v))
      );
      setError(`Lỗi tải STT ${padNumber(item.id)}: ${msg}`);
    } finally {
      setSingleDownloadingId(null);
    }
  };

  // --- Direct 1-Click Batch Download & Zip (ONLY filteredData!) ---

  const runBrowserBatchDownload = async (itemsToProcess: VideoItem[]) => {
    const jobId = `browser-${Date.now()}`;
    const initialItems: BatchItemState[] = itemsToProcess.map((it) => ({
      id: it.id,
      name: it.name,
      link: it.link,
      platform: it.platform,
      status: it.link.trim() ? 'queued' : 'skipped',
      progress: 0,
      message: it.link.trim() ? 'Chờ tải' : 'Thiếu link'
    }));

    setBatchJob({
      jobId,
      status: 'running',
      overallProgress: 0,
      total: itemsToProcess.length,
      completed: 0,
      failed: 0,
      zipReady: false,
      items: initialItems
    });

    const zip = new JSZip();
    let completed = 0;
    let failed = 0;
    const states = [...initialItems];

    for (let idx = 0; idx < itemsToProcess.length; idx++) {
      const item = itemsToProcess[idx];
      if (!item.link.trim()) continue;

      if (item.platform !== 'tiktok') {
        failed++;
        states[idx] = {
          ...states[idx],
          status: 'error',
          progress: 0,
          message: 'Cần Node.js hoặc Colab'
        };
      } else {
        states[idx] = { ...states[idx], status: 'downloading', progress: 35, message: 'Đang tải TikTok...' };
        setBatchJob({
          jobId,
          status: 'running',
          overallProgress: Math.round(((completed + failed) / itemsToProcess.length) * 100),
          total: itemsToProcess.length,
          completed,
          failed,
          zipReady: false,
          items: [...states]
        });

        try {
          const blob = await fetchTikTokDirectBlob(item.link);
          zip.file(`${item.name}.mp4`, blob);
          completed++;
          states[idx] = {
            ...states[idx],
            status: 'done',
            progress: 100,
            message: 'Hoàn tất',
            fileSize: blob.size,
            fileName: `${item.name}.mp4`
          };
        } catch (err) {
          failed++;
          states[idx] = {
            ...states[idx],
            status: 'error',
            progress: 0,
            message: err instanceof Error ? err.message : 'Lỗi tải TikTok'
          };
        }
      }

      setBatchJob({
        jobId,
        status: 'running',
        overallProgress: Math.round(((completed + failed) / itemsToProcess.length) * 100),
        total: itemsToProcess.length,
        completed,
        failed,
        zipReady: false,
        items: [...states]
      });
    }

    if (completed > 0) {
      const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
      triggerBlobDownload(zipBlob, `Video_Dong_Bo_STT_${rangeFrom}_den_${rangeTo}.zip`);
      showToast(`Đã tải & đóng gói ${completed}/${itemsToProcess.length} video TikTok thành file .ZIP!`);
    } else {
      setError(
        'Các video đã lọc thuộc YouTube/Facebook/Drive nên trình duyệt tĩnh bị chặn CORS. Hãy mở kết nối máy chủ Node.js (npm run dev ở cổng 3000) hoặc bấm "Tải kịch bản Colab (.ipynb)".'
      );
    }

    setBatchJob({
      jobId,
      status: 'completed',
      overallProgress: 100,
      total: itemsToProcess.length,
      completed,
      failed,
      zipReady: false,
      items: [...states]
    });
  };

  const handleStartBatchDownload = async () => {
    const validItems = filteredData.filter((i) => i.link.trim() !== '');
    if (validItems.length === 0) {
      setError('Không có video nào có link hợp lệ trong danh sách đang lọc.');
      return;
    }

    setError('');
    setIsStartingBatch(true);
    autoZipDownloadedRef.current = null;

    try {
      if (backendMode !== 'static') {
        try {
          const res = await apiFetch('/api/batch/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              items: filteredData.map((i) => ({ id: i.id, name: i.name, link: i.link })),
              rangeFrom,
              rangeTo,
              cookiesText,
              outputMode: isDesktop ? desktopOutputMode : 'zip',
              outputDir: isDesktop && desktopOutputDir ? desktopOutputDir : undefined
            })
          });

          if (res.status === 404 || res.status === 405) {
            throw new StaticHostError();
          }

          const data = await safeParseJson<{ jobId: string; error?: string }>(res);
          if (!res.ok) throw new Error(data.error || 'Không thể bắt đầu tải hàng loạt');

          const statusRes = await apiFetch(`/api/batch/${encodeURIComponent(data.jobId)}/status`);
          if (statusRes.ok) {
            const statusData = await safeParseJson<BatchJobStatus>(statusRes);
            setBatchJob(statusData);
          }
          showToast(`Bắt đầu tải đồng bộ ${validItems.length} video đã chọn...`);
          return;
        } catch (innerErr) {
          if (!(innerErr instanceof StaticHostError)) {
            throw innerErr;
          }
          setBackendMode('static');
        }
      }

      // Static mode fallback (GitHub Pages)
      await runBrowserBatchDownload(filteredData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi khởi chạy tải hàng loạt.');
    } finally {
      setIsStartingBatch(false);
    }
  };

  const handleCancelBatch = async () => {
    if (!batchJob) return;
    if (!batchJob.jobId.startsWith('browser-')) {
      await apiFetch(`/api/batch/${encodeURIComponent(batchJob.jobId)}/cancel`, { method: 'POST' }).catch(() => null);
    }
    setBatchJob((prev) => (prev ? { ...prev, status: 'cancelled' } : null));
    showToast('Đã hủy tiến trình tải hàng loạt.');
  };

  // --- Secondary Exports (Strictly uses filteredData!) ---

  const exportCleanExcel = () => {
    if (filteredData.length === 0) return;
    const exportRows = filteredData.map((item) => ({
      'STT MỚI': item.id,
      'TÊN FILE CHUẨN': item.name,
      'LINK VIDEO GỐC': item.link,
      'NỀN TẢNG':
        item.platform === 'youtube'
          ? 'YouTube'
          : item.platform === 'tiktok'
          ? 'TikTok'
          : item.platform === 'facebook'
          ? 'Facebook'
          : item.platform === 'drive'
          ? 'Google Drive'
          : 'Khác',
      'TRẠNG THÁI': item.message
    }));
    const ws = XLSX.utils.json_to_sheet(exportRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'DanhSachChuanHoa');
    XLSX.writeFile(wb, `Danh_Sach_Video_${rangeFrom}_den_${rangeTo}.xlsx`);
  };

  const downloadColabFallback = () => {
    if (filteredData.length === 0) return;
    const json = buildColabNotebookJson(filteredData, rangeFrom, rangeTo);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Tai_Video_Auto_${rangeFrom}_den_${rangeTo}.ipynb`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // --- Switch to Facebook Content Composer (uses filteredData) ---

  const handleSwitchToPostMode = () => {
    setPostContents((prev) => {
      const next = { ...prev };
      filteredData.forEach((item) => {
        if (next[item.id] === undefined) {
          next[item.id] = generatePostTemplate(item, postTemplate);
        }
      });
      return next;
    });
    setViewMode('post');
  };

  // --- Metrics & Helpers ---

  const batchItemMap = useMemo(() => {
    const map = new Map<number, BatchItemState>();
    if (batchJob?.items) {
      batchJob.items.forEach((it) => map.set(it.id, it));
    }
    return map;
  }, [batchJob]);

  const socialCount = useMemo(
    () => videoData.filter((i) => i.platform === 'youtube' || i.platform === 'tiktok' || i.platform === 'facebook').length,
    [videoData]
  );
  const driveCount = useMemo(() => videoData.filter((i) => i.platform === 'drive').length, [videoData]);
  const errorCount = useMemo(
    () => videoData.filter((i) => i.status === 'error' || i.status === 'warning').length,
    [videoData]
  );
  const isFilteredOut =
    videoData.length > 0 &&
    (rangeFrom > 1 || rangeTo < videoData.length || hiddenIds.length > 0 || filterStatus !== 'all' || searchTerm !== '');

  return (
    <div className="min-h-screen bg-[#F3F6FA] text-slate-800">
      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 bg-slate-900 text-white px-4 py-3 rounded-xl shadow-lg border border-slate-700 flex items-center gap-2.5 text-sm font-medium max-w-md"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      <CookiesModal
        isOpen={showCookiesModal}
        onClose={() => setShowCookiesModal(false)}
        cookiesText={cookiesText}
        isDesktop={isDesktop}
        onDesktopCookieLogin={
          isDesktop && window.videoStudioDesktop
            ? (platform) => window.videoStudioDesktop!.openCookieLogin(platform)
            : undefined
        }
        onSaveCookies={(txt) => {
          setCookiesText(txt);
          try {
            if (txt) localStorage.setItem('videosync_cookies_txt', txt);
            else localStorage.removeItem('videosync_cookies_txt');
          } catch {
            // ignore storage errors
          }
          window.videoStudioDesktop?.saveCookies(txt).catch(() => undefined);
          if (txt) setNeedsCookiesHint(false);
          showToast(txt ? 'Đã lưu & áp dụng Cookies cho phiên tải video.' : 'Đã xóa Cookies.');
        }}
      />

      <FirebaseHelpModal
        isOpen={showFirebaseHelp}
        onClose={() => setShowFirebaseHelp(false)}
        onRetry={connectFirestore}
      />

      <PcDownloadModal
        isOpen={showPcModal}
        onClose={() => setShowPcModal(false)}
        backendMode={backendMode}
        resolveApiUrl={resolveApiUrl}
      />

      {/* Top Bar Contract: 3 Clean Zones */}
      <header className="bg-white border-b border-slate-200/90 sticky top-0 z-30">
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <span className="w-8 h-8 rounded-lg bg-blue-600 text-white inline-flex items-center justify-center shrink-0 shadow-xs">
              <Video className="w-4 h-4" />
            </span>
            <span className="font-display text-lg font-bold tracking-tight text-slate-900">
              VideoStudio &amp; Conten
            </span>
          </div>

          <nav className="flex items-center gap-6 text-sm font-medium">
            <button
              type="button"
              onClick={() => setViewMode('download')}
              className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'download'
                  ? 'border-blue-600 text-blue-600 font-semibold'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Quản lý &amp; Tải Video
            </button>
            <button
              type="button"
              onClick={handleSwitchToPostMode}
              className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'post'
                  ? 'border-blue-600 text-blue-600 font-semibold'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Soạn Bài Đăng FB
            </button>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (viewMode === 'post') {
                  setViewMode('download');
                } else {
                  handleStartBatchDownload();
                }
              }}
              disabled={viewMode === 'download' && (filteredData.length === 0 || isStartingBatch || batchJob?.status === 'running')}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-45 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-2 whitespace-nowrap shrink-0 shadow-xs transition-colors"
            >
              {batchJob?.status === 'running' ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span className="tabular-nums">Đang tải ({batchJob.completed}/{batchJob.total})</span>
                </>
              ) : viewMode === 'post' ? (
                <span>Quay lại Danh sách</span>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" />
                  <span className="tabular-nums">Tải Đồng Bộ ({filteredData.length})</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Full-Width Cobalt Geometric Hero Banner */}
      <section className="relative overflow-hidden bg-gradient-to-r from-[#081b4b] via-[#113ba8] to-[#1a5ce5] text-white">
        <img
          src={heroBannerImg}
          alt=""
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover object-center opacity-85 pointer-events-none select-none"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#07153b]/92 via-[#0d2d80]/75 to-[#1751d0]/45"
        />
        <div className="relative z-10 max-w-[1400px] mx-auto px-4 sm:px-6 pt-7 pb-16 flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-2 max-w-2xl">
            <h1 className="font-display text-2xl sm:text-[30px] font-bold tracking-tight text-white leading-tight text-balance">
              Chuẩn hóa tên, tải video trực tiếp &amp; soạn bài đăng hàng loạt
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-blue-100/90">
              <span>YouTube · TikTok · Facebook · Google Drive</span>
              <span aria-hidden="true">·</span>
              <span>Chỉ hiển thị &amp; kiểm tra mục đã lọc</span>
              <span aria-hidden="true">·</span>
              {syncStatus === 'error' ? (
                <button
                  type="button"
                  onClick={() => setShowFirebaseHelp(true)}
                  className="text-amber-300 hover:underline font-medium"
                >
                  Cài đặt Cloud chưa kết nối ({firebaseErrorDetail || 'Xem hướng dẫn'})
                </button>
              ) : (
                <span className={syncStatus === 'saved' ? 'text-emerald-300 font-semibold' : 'text-blue-100'}>
                  {syncStatus === 'saved' && 'Đã lưu cài đặt mẫu bài'}
                  {syncStatus === 'saving' && 'Đang lưu cài đặt...'}
                  {syncStatus === 'connecting' && 'Đang tải cài đặt...'}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {fileName && (
              <div className="text-xs text-slate-700 flex items-center gap-2 bg-white/95 backdrop-blur-xs px-3.5 py-2 rounded-xl border border-white/60 shadow-xs shrink-0">
                <FileSpreadsheet className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>Nguồn:</span>
                <span className="font-semibold text-slate-900">{fileName}</span>
              </div>
            )}
            {!isDesktop && (
              <button
                type="button"
                onClick={() => setShowPcModal(true)}
                className="px-3.5 py-2 bg-white/95 hover:bg-white text-slate-900 text-xs font-semibold rounded-xl border border-white/70 shadow-xs inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
              >
                <Laptop className="w-3.5 h-3.5 text-blue-600" />
                <span>Tải bản PC (.EXE)</span>
              </button>
            )}
          </div>
        </div>
      </section>

      <main className="max-w-[1400px] mx-auto px-4 sm:px-6 pb-8 space-y-6">
        {/* 4-Column Interactive Metric Filter Strip overlapping Hero Edge */}
        <section className="relative z-20 -mt-10 grid grid-cols-2 lg:grid-cols-4 gap-4" aria-label="Thống kê nguồn video">
          <button
            type="button"
            onClick={() => setFilterStatus('all')}
            className={`text-left bg-white p-4 sm:p-5 rounded-2xl border shadow-xs transition-all ${
              filterStatus === 'all'
                ? 'border-blue-600 ring-2 ring-blue-500/20'
                : 'border-slate-200/90 hover:border-slate-300'
            }`}
          >
            <div className="text-xs font-medium text-slate-500">Tổng dữ liệu đã nạp</div>
            <div className="mt-2 flex items-baseline justify-between gap-2">
              <span className="text-2xl sm:text-[28px] font-bold text-slate-900 tabular-nums leading-none">
                {videoData.length}
              </span>
              {isFilteredOut && (
                <span className="text-xs font-semibold text-blue-600 tabular-nums">
                  Đang lọc: {filteredData.length}
                </span>
              )}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setFilterStatus('social')}
            className={`text-left bg-white p-4 sm:p-5 rounded-2xl border shadow-xs transition-all ${
              filterStatus === 'social'
                ? 'border-blue-600 ring-2 ring-blue-500/20'
                : 'border-slate-200/90 hover:border-slate-300'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
              <span>YouTube · TikTok · Facebook</span>
              <span className="inline-flex items-center gap-1 shrink-0">
                <Youtube className="w-3.5 h-3.5 text-rose-500" />
                <Video className="w-3.5 h-3.5 text-slate-800" />
                <Facebook className="w-3.5 h-3.5 text-blue-600" />
              </span>
            </div>
            <div className="mt-2 text-2xl sm:text-[28px] font-bold text-slate-900 tabular-nums leading-none">
              {socialCount}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setFilterStatus('drive')}
            className={`text-left bg-white p-4 sm:p-5 rounded-2xl border shadow-xs transition-all ${
              filterStatus === 'drive'
                ? 'border-blue-600 ring-2 ring-blue-500/20'
                : 'border-slate-200/90 hover:border-slate-300'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
              <span>Google Drive</span>
              <HardDrive className="w-4 h-4 text-emerald-600 shrink-0" />
            </div>
            <div className="mt-2 text-2xl sm:text-[28px] font-bold text-slate-900 tabular-nums leading-none">
              {driveCount}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setFilterStatus('error')}
            className={`text-left bg-white p-4 sm:p-5 rounded-2xl border shadow-xs transition-all ${
              filterStatus === 'error'
                ? 'border-blue-600 ring-2 ring-blue-500/20'
                : 'border-slate-200/90 hover:border-slate-300'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
              <span>Cảnh báo / Thiếu link</span>
              <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
            </div>
            <div className="mt-2 text-2xl sm:text-[28px] font-bold text-amber-600 tabular-nums leading-none">
              {errorCount}
            </div>
          </button>
        </section>

        {/* Main Workspace */}
        {viewMode === 'post' ? (
          <PostComposer
            targetData={filteredData}
            postTemplate={postTemplate}
            setPostTemplate={setPostTemplate}
            templateKeywords={templateKeywords}
            setTemplateKeywords={setTemplateKeywords}
            postContents={postContents}
            setPostContents={setPostContents}
            onBackToDownload={() => setViewMode('download')}
            onSaveTemplateSettings={saveTemplateSettingsNow}
            onSavePostContents={savePostContentsNow}
            onNotify={showToast}
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Sidebar: Import + Direct Batch Downloader */}
            <aside className="lg:col-span-4 space-y-5">
              {/* Source Import */}
              <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-5 space-y-4">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setActiveTab('file')}
                    className={`flex-1 py-2 px-3 text-xs font-semibold rounded-md inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                      activeTab === 'file' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>File Excel / CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('sheet')}
                    className={`flex-1 py-2 px-3 text-xs font-semibold rounded-md inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                      activeTab === 'sheet' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <LinkIcon className="w-3.5 h-3.5" />
                    <span>Google Sheets</span>
                  </button>
                </div>

                {activeTab === 'file' ? (
                  <div
                    role="button"
                    tabIndex={0}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (e.dataTransfer.files?.[0]) processExcel(e.dataTransfer.files[0]);
                    }}
                    onClick={() => fileInputRef.current?.click()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
                    }}
                    className="border border-dashed border-slate-300 bg-[#F8FAFC] hover:bg-blue-50/40 hover:border-blue-300 rounded-xl p-6 text-center cursor-pointer transition-colors"
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      className="hidden"
                      accept=".xlsx,.xls,.csv"
                      onChange={(e) => {
                        if (e.target.files?.[0]) processExcel(e.target.files[0]);
                      }}
                    />
                    <FileSpreadsheet className="w-9 h-9 text-blue-600 mx-auto mb-2.5" />
                    <p className="text-sm font-semibold text-slate-800">Kéo thả file Excel vào đây</p>
                    <p className="text-xs text-slate-500 mt-1 mb-3">Hỗ trợ .xlsx, .xls, .csv</p>
                    <span className="inline-block px-4 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold text-slate-700">
                      Chọn file từ máy
                    </span>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div>
                      <label htmlFor="sheet-url-input" className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Đường dẫn Google Sheets công khai
                      </label>
                      <input
                        id="sheet-url-input"
                        type="url"
                        value={sheetUrl}
                        onChange={(e) => setSheetUrl(e.target.value)}
                        placeholder="https://docs.google.com/spreadsheets/d/..."
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={processGoogleSheets}
                      disabled={isSheetLoading}
                      className="w-full py-2.5 px-4 bg-gradient-to-r from-[#091224] via-[#0f1f3d] to-[#0d2d45] hover:from-[#12203b] hover:to-[#133b59] disabled:opacity-60 text-white text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-all whitespace-nowrap shadow-xs"
                    >
                      {isSheetLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <LinkIcon className="w-4 h-4" />}
                      <span>{isSheetLoading ? 'Đang nạp bảng tính...' : 'Nạp Dữ Liệu Từ Sheets'}</span>
                    </button>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      Đảm bảo bảng tính đã bật quyền "Bất kỳ ai có liên kết đều có thể xem".
                    </p>
                  </div>
                )}

                {error && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-start gap-2">
                    <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}
              </div>

              {/* Direct Batch Download Control Center */}
              <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-sm font-bold text-slate-900">
                    Lọc &amp; Tải Trực Tiếp
                  </h2>
                  <button
                    type="button"
                    onClick={() => setShowCookiesModal(true)}
                    className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-md border transition-colors whitespace-nowrap ${
                      cookiesText
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Cookie className="w-3.5 h-3.5" />
                    <span>{cookiesText ? 'Đã nạp Cookies' : 'Cookies (tùy chọn)'}</span>
                  </button>
                </div>

                <p className="text-xs text-slate-600 leading-relaxed">
                  Chỉ các mục nằm trong khoảng lọc đang hiển thị bên phải mới được kiểm tra link và đóng gói vào file <span className="font-mono font-medium">.ZIP</span>.
                </p>

                {backendMode === 'static' && (
                  <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-lg text-xs text-slate-700 space-y-2 leading-relaxed">
                    <p>
                      Đang chạy bản tĩnh: hỗ trợ nạp Sheets/Excel, chuẩn hóa tên, kiểm tra link, tải TikTok (.ZIP), viết content FB &amp; xuất Colab (.ipynb). Để tải trực tiếp YouTube/FB/Drive, hãy chạy <span className="font-mono font-semibold">npm run dev</span> rồi kết nối máy chủ:
                    </p>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="url"
                        value={serverUrlInput}
                        onChange={(e) => setServerUrlInput(e.target.value)}
                        placeholder="http://localhost:3000"
                        className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-white border border-blue-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                      <button
                        type="button"
                        disabled={isConnectingServer}
                        onClick={() => probeBackend(serverUrlInput, true)}
                        className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold rounded-md whitespace-nowrap transition-colors"
                      >
                        {isConnectingServer ? 'Đang nối...' : 'Kết nối'}
                      </button>
                    </div>
                  </div>
                )}

                {backendMode === 'node' && apiBaseUrl && (
                  <div className="px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 flex items-center justify-between gap-2">
                    <span className="truncate font-mono">Đã nối máy chủ: {apiBaseUrl}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setApiBaseUrl('');
                        setBackendMode('static');
                        try {
                          localStorage.removeItem('videostudio_api_base');
                        } catch {
                          // ignore
                        }
                      }}
                      className="text-emerald-700 hover:underline font-semibold shrink-0"
                    >
                      Ngắt
                    </button>
                  </div>
                )}

                {isDesktop && (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-700">Chế độ lưu trên Windows</span>
                      <div className="inline-flex bg-slate-200/70 p-0.5 rounded-lg">
                        {(
                          [
                            { id: 'folder', label: 'Thư mục' },
                            { id: 'zip', label: 'File .ZIP' },
                            { id: 'both', label: 'Cả hai' }
                          ] as Array<{ id: DesktopOutputMode; label: string }>
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setDesktopOutputMode(opt.id);
                              try {
                                localStorage.setItem('videostudio_output_mode', opt.id);
                              } catch {
                                // ignore
                              }
                              window.videoStudioDesktop?.setOutputMode(opt.id).catch(() => undefined);
                            }}
                            className={`px-2 py-1 rounded-md font-medium whitespace-nowrap transition-colors ${
                              desktopOutputMode === opt.id
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {(desktopOutputMode === 'folder' || desktopOutputMode === 'both') && (
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <span
                          className="font-mono text-[11px] text-slate-600 truncate flex-1 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200"
                          title={desktopOutputDir || 'Chưa chọn thư mục'}
                        >
                          {desktopOutputDir || 'Downloads\\VideoStudio_Conten'}
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            const picked = await window.videoStudioDesktop?.pickOutputFolder();
                            if (picked && !picked.canceled && picked.outputDir) {
                              setDesktopOutputDir(picked.outputDir);
                              showToast(`Đã chọn thư mục lưu: ${picked.outputDir}`);
                            }
                          }}
                          className="px-2.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 font-semibold rounded-lg inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                        >
                          <FolderOpen className="w-3.5 h-3.5 text-blue-600" />
                          <span>Chọn</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 py-2.5 border-y border-slate-100 text-xs">
                  <span className="font-medium text-slate-600">Lọc theo STT:</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      max={Math.max(1, videoData.length)}
                      value={rangeFrom}
                      onChange={(e) => setRangeFrom(Math.max(1, Number(e.target.value) || 1))}
                      className="w-14 px-2 py-1 text-center font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <span className="text-slate-400">–</span>
                    <input
                      type="number"
                      min={1}
                      max={Math.max(1, videoData.length)}
                      value={rangeTo}
                      onChange={(e) => setRangeTo(Math.max(1, Number(e.target.value) || 1))}
                      className="w-14 px-2 py-1 text-center font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    {isFilteredOut && (
                      <button
                        type="button"
                        onClick={handleResetFilters}
                        className="text-blue-600 hover:underline font-medium pl-1 whitespace-nowrap"
                      >
                        Hiện tất cả
                      </button>
                    )}
                  </div>
                </div>

                {/* Live Batch Progress */}
                {batchJob && (
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-800">
                        {batchJob.status === 'running' && 'Đang tải đồng bộ...'}
                        {batchJob.status === 'completed' && 'Hoàn tất tải đồng bộ'}
                        {batchJob.status === 'cancelled' && 'Đã hủy tiến trình'}
                      </span>
                      <span className="font-mono font-semibold text-slate-700 tabular-nums">
                        {batchJob.overallProgress}% ({batchJob.completed}/{batchJob.total})
                      </span>
                    </div>

                    <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${
                          batchJob.status === 'cancelled'
                            ? 'bg-amber-500'
                            : batchJob.status === 'completed'
                            ? 'bg-emerald-600'
                            : 'bg-blue-600'
                        }`}
                        style={{ width: `${batchJob.overallProgress}%` }}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500 tabular-nums">
                      <span>Thành công: {batchJob.completed} · Lỗi: {batchJob.failed}</span>
                      <div className="flex items-center gap-3 shrink-0">
                        {isDesktop && batchJob.status === 'completed' && batchJob.completed > 0 && desktopOutputDir && (batchJob.outputMode === 'folder' || batchJob.outputMode === 'both') && (
                          <button
                            type="button"
                            onClick={() => window.videoStudioDesktop?.openFolder(batchJob.outputDir || desktopOutputDir)}
                            className="text-emerald-700 hover:underline font-semibold inline-flex items-center gap-1"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                            <span>Mở thư mục</span>
                          </button>
                        )}
                        {batchJob.status === 'running' ? (
                          <button
                            type="button"
                            onClick={handleCancelBatch}
                            className="text-red-600 hover:underline font-semibold"
                          >
                            Hủy tải
                          </button>
                        ) : batchJob.zipReady ? (
                          <button
                            type="button"
                            disabled={isDownloadingZip}
                            onClick={() =>
                              downloadBinaryViaFetch(
                                `/api/batch/${encodeURIComponent(batchJob.jobId)}/zip`,
                                `Video_Dong_Bo_STT_${rangeFrom}_den_${rangeTo}.zip`
                              )
                            }
                            className="text-blue-600 hover:underline font-semibold disabled:opacity-50"
                          >
                            {isDownloadingZip
                              ? 'Đang tạo .ZIP...'
                              : `Tải file .ZIP${batchJob.zipSize ? ` (${formatBytes(batchJob.zipSize)})` : ''}`}
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleStartBatchDownload}
                  disabled={filteredData.length === 0 || isStartingBatch || batchJob?.status === 'running'}
                  className="w-full py-3 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 whitespace-nowrap shadow-xs transition-colors"
                >
                  {batchJob?.status === 'running' || isStartingBatch ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Đang tải &amp; đổi tên...</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" />
                      <span className="tabular-nums">
                        {isDesktop && desktopOutputMode === 'folder'
                          ? `Tải & Lưu Thư Mục (${filteredData.length})`
                          : `Tải Danh Sách Đã Lọc (${filteredData.length} · .ZIP)`}
                      </span>
                    </>
                  )}
                </button>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleSwitchToPostMode}
                    disabled={filteredData.length === 0}
                    className="py-2 px-3 bg-slate-100 hover:bg-slate-200 disabled:opacity-45 text-slate-800 text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <FileText className="w-3.5 h-3.5 text-blue-600" />
                    <span>Bài Đăng FB ({filteredData.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={exportCleanExcel}
                    disabled={filteredData.length === 0}
                    className="py-2 px-3 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-45 text-slate-700 text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Xuất Excel</span>
                  </button>
                </div>

                {filteredData.length > 0 && (
                  <button
                    type="button"
                    onClick={downloadColabFallback}
                    className="w-full text-center text-xs text-slate-500 hover:text-slate-700 hover:underline pt-1"
                  >
                    Tải kịch bản Colab (.ipynb) cho mục đang lọc
                  </button>
                )}
              </div>
            </aside>

            {/* Right Column: High-Density Filtered Download Table */}
            <section className="lg:col-span-8 bg-white rounded-2xl border border-slate-200/90 shadow-xs flex flex-col min-h-[640px] max-h-[780px] overflow-hidden">
              {/* Table Toolbar */}
              <div className="p-4 sm:px-5 border-b border-slate-200 space-y-3 bg-white">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="relative flex-1 min-w-[200px] max-w-xs">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="Tìm tên thí sinh, SBD hoặc link..."
                      className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50/70"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {hiddenIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setHiddenIds([])}
                        className="px-2.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Hiện lại {hiddenIds.length} mục đã ẩn</span>
                      </button>
                    )}

                    {videoData.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setVideoData([]);
                          setFileName('');
                          setSheetUrl('');
                          setRangeFrom(1);
                          setRangeTo(1);
                          setHiddenIds([]);
                          setPostContents({});
                          setBatchJob(null);
                          setCheckSummary(null);
                          setError('');
                          try {
                            sessionStorage.removeItem(SESSION_STORAGE_KEY);
                          } catch {
                            // ignore
                          }
                        }}
                        className="px-3 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Xóa danh sách</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setShowAddRow((v) => !v)}
                      className="px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Thêm link</span>
                    </button>

                    <button
                      type="button"
                      onClick={checkLinks}
                      disabled={isChecking || filteredData.length === 0}
                      className="px-3.5 py-2 text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-45 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap transition-colors tabular-nums"
                    >
                      {isChecking ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                      <span>
                        {isChecking && checkProgress
                          ? `Kiểm tra ${checkProgress.done}/${checkProgress.total}...`
                          : isChecking
                          ? 'Đang kiểm tra...'
                          : `Kiểm Tra (${filteredData.length})`}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Segmented Platform / Status Filter Controls */}
                {videoData.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-1">
                      {(
                        [
                          { id: 'all', label: 'Tất cả' },
                          { id: 'youtube', label: 'YouTube' },
                          { id: 'tiktok', label: 'TikTok' },
                          { id: 'facebook', label: 'Facebook' },
                          { id: 'drive', label: 'Drive' },
                          { id: 'error', label: 'Lỗi / Cảnh báo' }
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setFilterStatus(tab.id)}
                          className={`px-3 py-1.5 text-xs rounded-lg transition-colors whitespace-nowrap ${
                            filterStatus === tab.id
                              ? 'bg-slate-100 text-slate-900 font-semibold'
                              : 'text-slate-600 font-medium hover:text-slate-900 hover:bg-slate-50'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    {isFilteredOut && (
                      <button
                        type="button"
                        onClick={handleResetFilters}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-blue-600 whitespace-nowrap"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Bỏ lọc</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Actionable Cookies Hint Banner */}
              {needsCookiesHint && !cookiesText && (
                <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
                  <span>
                    YouTube hoặc Facebook đang yêu cầu xác minh trên máy chủ. Nạp <b>cookies.txt</b> 1 lần để tải trực tiếp không qua web trung gian.
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowCookiesModal(true)}
                    className="px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white font-semibold rounded-md whitespace-nowrap transition-colors"
                  >
                    Nạp Cookies ngay
                  </button>
                </div>
              )}

              {/* Quick Manual Add Row */}
              {showAddRow && (
                <form
                  onSubmit={handleAddManualRow}
                  className="px-4 py-3 bg-slate-50 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center"
                >
                  <input
                    type="text"
                    value={manualName}
                    onChange={(e) => setManualName(e.target.value)}
                    placeholder="Tên thí sinh (VD: Nguyễn Văn A)"
                    className="sm:col-span-4 px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <input
                    type="text"
                    value={manualSbd}
                    onChange={(e) => setManualSbd(e.target.value)}
                    placeholder="SBD (VD: A001)"
                    className="sm:col-span-2 px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <input
                    type="url"
                    required
                    value={manualLink}
                    onChange={(e) => setManualLink(e.target.value)}
                    placeholder="Dán link YouTube, TikTok, Facebook hoặc Google Drive..."
                    className="sm:col-span-4 px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <div className="sm:col-span-2 flex items-center gap-1.5 justify-end">
                    <button
                      type="submit"
                      className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg whitespace-nowrap"
                    >
                      Lưu
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAddRow(false)}
                      className="p-1.5 text-slate-400 hover:text-slate-700"
                      aria-label="Đóng"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </form>
              )}

              {/* Check Summary Banner */}
              {checkSummary && (
                <div
                  className={`px-4 py-2.5 text-xs flex items-center justify-between border-b ${
                    checkSummary.type === 'error'
                      ? 'bg-red-50 text-red-700 border-red-200'
                      : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  }`}
                >
                  <div className="flex items-center gap-2 font-medium">
                    {checkSummary.type === 'error' ? (
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    )}
                    <span>{checkSummary.text}</span>
                  </div>
                  {checkSummary.type === 'error' && (
                    <button
                      type="button"
                      onClick={() => setFilterStatus('error')}
                      className="font-semibold hover:underline"
                    >
                      Lọc xem lỗi
                    </button>
                  )}
                </div>
              )}

              {/* Data Table: ONLY filteredData is displayed */}
              <div className="flex-1 overflow-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead className="bg-slate-50 sticky top-0 z-10 border-b border-slate-200">
                    <tr className="text-xs font-semibold text-slate-500">
                      <th className="py-3 px-4 w-16">STT</th>
                      <th className="py-3 px-4 w-[38%]">Tên file chuẩn hóa (để lưu)</th>
                      <th className="py-3 px-4">Nguồn &amp; Link gốc</th>
                      <th className="py-3 px-4 text-right w-56">Trạng thái &amp; Tải trực tiếp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredData.length > 0 ? (
                      filteredData.map((item) => {
                        const batchItem = batchItemMap.get(item.id);
                        const isDownloadingThis = singleDownloadingId === item.id;

                        return (
                          <tr
                            key={item.id}
                            className="group transition-colors hover:bg-blue-50/35"
                          >
                            <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-500 tabular-nums align-middle">
                              {padNumber(item.id)}
                            </td>

                            {/* Editable Standardized Filename */}
                            <td className="py-3 px-4 align-middle">
                              {editingId === item.id ? (
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    value={editingName}
                                    onChange={(e) => setEditingName(e.target.value)}
                                    autoFocus
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        setVideoData((prev) =>
                                          prev.map((v) => (v.id === item.id ? { ...v, name: editingName } : v))
                                        );
                                        setEditingId(null);
                                      }
                                    }}
                                    className="w-full px-2.5 py-1 text-xs font-mono border border-blue-400 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setVideoData((prev) =>
                                        prev.map((v) => (v.id === item.id ? { ...v, name: editingName } : v))
                                      );
                                      setEditingId(null);
                                    }}
                                    className="p-1 text-emerald-600 hover:bg-emerald-50 rounded"
                                    aria-label="Lưu tên"
                                  >
                                    <Check className="w-4 h-4" />
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    className="font-mono text-xs font-semibold text-slate-800 truncate block max-w-[290px]"
                                    title={`${item.name}.mp4`}
                                  >
                                    {item.name}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingId(item.id);
                                      setEditingName(item.name);
                                    }}
                                    className="opacity-0 group-hover:opacity-100 text-slate-400 hover:text-blue-600 p-1 rounded transition-opacity shrink-0"
                                    title="Sửa tên file"
                                    aria-label="Sửa tên file"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}
                            </td>

                            {/* Editable Link */}
                            <td className="py-3 px-4 align-middle">
                              {editingLinkId === item.id ? (
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    value={editingLinkValue}
                                    onChange={(e) => setEditingLinkValue(e.target.value)}
                                    autoFocus
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') handleSaveLink(item.id);
                                    }}
                                    className="w-full px-2 py-1 text-xs border border-blue-400 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleSaveLink(item.id)}
                                    className="p-1 text-emerald-600 hover:bg-emerald-50 rounded shrink-0"
                                    aria-label="Lưu link"
                                  >
                                    <Check className="w-4 h-4" />
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center gap-2 min-w-0">
                                  {item.platform === 'youtube' && <Youtube className="w-4 h-4 text-red-600 shrink-0" />}
                                  {item.platform === 'tiktok' && <Video className="w-4 h-4 text-slate-800 shrink-0" />}
                                  {item.platform === 'facebook' && <Facebook className="w-4 h-4 text-blue-600 shrink-0" />}
                                  {item.platform === 'drive' && <HardDrive className="w-4 h-4 text-emerald-600 shrink-0" />}

                                  {item.link ? (
                                    <a
                                      href={item.link}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="text-xs text-slate-600 hover:text-blue-600 hover:underline truncate max-w-[180px]"
                                      title={item.link}
                                    >
                                      {item.link}
                                    </a>
                                  ) : (
                                    <span className="text-xs text-amber-700 font-medium">Chưa có link</span>
                                  )}

                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingLinkId(item.id);
                                      setEditingLinkValue(item.link || '');
                                    }}
                                    className="opacity-0 group-hover:opacity-100 text-slate-400 hover:text-blue-600 p-1 rounded transition-opacity shrink-0"
                                    title="Sửa link"
                                    aria-label="Sửa link"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}
                            </td>

                            {/* Status & Direct 1-Click Download */}
                            <td className="py-3 px-4 text-right align-middle">
                              <div className="flex items-center justify-end gap-2">
                                {batchItem ? (
                                  batchItem.status === 'downloading' ? (
                                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 tabular-nums">
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      <span>{batchItem.progress}%</span>
                                    </span>
                                  ) : batchItem.status === 'done' ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        downloadBinaryViaFetch(
                                          `/api/batch/${encodeURIComponent(batchJob!.jobId)}/file/${item.id}`,
                                          `${item.name}.mp4`
                                        )
                                      }
                                      className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline tabular-nums"
                                      title="Tải riêng file MP4 này"
                                    >
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      <span>Xong {formatBytes(batchItem.fileSize)}</span>
                                    </button>
                                  ) : batchItem.status === 'error' ? (
                                    <span
                                      className="inline-flex items-center gap-1 text-xs font-medium text-red-600 max-w-[130px] truncate"
                                      title={batchItem.message}
                                    >
                                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                      <span className="truncate">{batchItem.message}</span>
                                    </span>
                                  ) : (
                                    <span className="text-xs text-slate-400">{batchItem.message}</span>
                                  )
                                ) : (
                                  <>
                                    {item.status === 'ok' && (
                                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                                        <CheckCircle2 className="w-3.5 h-3.5" />
                                        <span>{item.message === 'Đã tải xong' ? 'Đã tải' : 'Sẵn sàng'}</span>
                                      </span>
                                    )}
                                    {item.status === 'error' && (
                                      <span
                                        className="inline-flex items-center gap-1 text-xs font-medium text-red-600 max-w-[120px] truncate"
                                        title={item.message}
                                      >
                                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                        <span className="truncate">{item.message}</span>
                                      </span>
                                    )}
                                    {item.status === 'warning' && (
                                      <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700">
                                        <AlertTriangle className="w-3.5 h-3.5" />
                                        <span>Thiếu link</span>
                                      </span>
                                    )}
                                    {item.status === 'pending' && (
                                      <span className="text-xs text-slate-400">Chờ kiểm tra</span>
                                    )}
                                  </>
                                )}

                                {item.link && (
                                  <button
                                    type="button"
                                    onClick={() => handleDirectSingleDownload(item)}
                                    disabled={isDownloadingThis || batchJob?.status === 'running'}
                                    className="px-2.5 py-1.5 bg-slate-900 hover:bg-blue-600 disabled:opacity-50 text-white text-xs font-semibold rounded-md inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                                    title={`Tải trực tiếp & đổi tên thành ${item.name}.mp4`}
                                  >
                                    {isDownloadingThis ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <Download className="w-3 h-3" />
                                    )}
                                    <span>{isDownloadingThis ? 'Đang tải' : 'Tải MP4'}</span>
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => handleHideRow(item.id)}
                                  className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-amber-600 rounded transition-opacity"
                                  title="Bỏ chọn (ẩn khỏi danh sách tải)"
                                  aria-label="Ẩn khỏi danh sách"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr>
                        <td colSpan={4} className="py-16 px-6 text-center">
                          <div className="max-w-sm mx-auto space-y-3">
                            <FileSpreadsheet className="w-10 h-10 text-slate-300 mx-auto" />
                            <p className="text-sm font-semibold text-slate-700">
                              {videoData.length > 0
                                ? 'Không có mục nào khớp với bộ lọc hiện tại'
                                : 'Chưa có danh sách video nào'}
                            </p>
                            <p className="text-xs text-slate-500 leading-relaxed">
                              {videoData.length > 0
                                ? 'Hãy điều chỉnh lại khoảng STT, từ khóa tìm kiếm hoặc bấm "Bỏ lọc" để xem lại danh sách.'
                                : 'Tải file Excel/CSV hoặc dán link Google Sheets ở cột bên trái, hoặc thêm nhanh một link để bắt đầu.'}
                            </p>
                            {videoData.length > 0 ? (
                              <button
                                type="button"
                                onClick={handleResetFilters}
                                className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg transition-colors"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span>Hiện lại toàn bộ ({videoData.length})</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setShowAddRow(true)}
                                className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg transition-colors"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Thêm link đầu tiên</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Footer Action Summary */}
              <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
                <span className="tabular-nums">
                  Hiển thị &amp; chọn tải: <strong className="text-slate-900">{filteredData.length}</strong> / {videoData.length} mục (STT {rangeFrom} – {rangeTo})
                </span>
                <span>
                  Các mục không được chọn đã được ẩn khỏi danh sách tải &amp; kiểm tra
                </span>
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
