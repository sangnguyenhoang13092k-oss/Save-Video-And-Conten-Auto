import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Cookie,
  Download,
  Edit3,
  Facebook,
  FileSpreadsheet,
  FileText,
  HardDrive,
  Link as LinkIcon,
  Loader2,
  Plus,
  RefreshCw,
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
import type { BatchItemState, BatchJobStatus, SyncStatusType, VideoItem } from './types';
import { PostComposer } from './components/PostComposer';
import { CookiesModal } from './components/CookiesModal';
import { FirebaseHelpModal } from './components/FirebaseHelpModal';

export default function App() {
  const [videoData, setVideoData] = useState<VideoItem[]>([]);
  const [fileName, setFileName] = useState('');
  const [sheetUrl, setSheetUrl] = useState('');
  const [isSheetLoading, setIsSheetLoading] = useState(false);
  const [error, setError] = useState('');
  const [checkSummary, setCheckSummary] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [activeTab, setActiveTab] = useState<'file' | 'sheet'>('file');
  const [filterStatus, setFilterStatus] = useState<'all' | 'social' | 'drive' | 'error'>('all');

  const [rangeFrom, setRangeFrom] = useState(1);
  const [rangeTo, setRangeTo] = useState(1);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingName, setEditingName] = useState('');
  const [editingLinkId, setEditingLinkId] = useState<number | null>(null);
  const [editingLinkValue, setEditingLinkValue] = useState('');

  const [showAddRow, setShowAddRow] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualSbd, setManualSbd] = useState('');
  const [manualLink, setManualLink] = useState('');

  const [toast, setToast] = useState('');
  const [viewMode, setViewMode] = useState<'download' | 'post'>('download');
  const [postContents, setPostContents] = useState<Record<number, string>>({});
  const [templateKeywords, setTemplateKeywords] = useState<string[]>(DEFAULT_KEYWORDS);
  const [postTemplate, setPostTemplate] = useState<string>(DEFAULT_POST_TEMPLATE);

  // Direct download & Batch states
  const [cookiesText, setCookiesText] = useState<string>(() => {
    try {
      return localStorage.getItem('videosync_cookies_txt') || '';
    } catch {
      return '';
    }
  });
  const [showCookiesModal, setShowCookiesModal] = useState(false);
  const [needsCookiesHint, setNeedsCookiesHint] = useState(false);
  const [checkProgress, setCheckProgress] = useState<{ done: number; total: number } | null>(null);
  const [singleDownloadingId, setSingleDownloadingId] = useState<number | null>(null);
  const [batchJob, setBatchJob] = useState<BatchJobStatus | null>(null);
  const [isStartingBatch, setIsStartingBatch] = useState(false);
  const autoZipDownloadedRef = useRef<string | null>(null);

  // Firebase sync state
  const [syncStatus, setSyncStatus] = useState<SyncStatusType>('connecting');
  const [firebaseErrorDetail, setFirebaseErrorDetail] = useState('');
  const [showFirebaseHelp, setShowFirebaseHelp] = useState(false);
  const isInitialLoadDone = useRef(false);
  const isRemoteApplying = useRef(false);
  const saveSettingsTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savePostsTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveWorkspaceTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? '' : prev));
    }, 4500);
  }, []);

  // --- Firebase Sync (Preserves existing Firestore paths) ---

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
      const postsDocRef = doc(db, 'artifacts', appId, 'public', 'data', 'post_contents', 'saved_posts');
      const workspaceDocRef = doc(db, 'artifacts', appId, 'public', 'data', 'workspace_state', 'saved_data');

      const [settingsSnap, postsSnap, workspaceSnap] = await Promise.all([
        getDoc(settingsDocRef),
        getDoc(postsDocRef),
        getDoc(workspaceDocRef)
      ]);

      isRemoteApplying.current = true;

      if (settingsSnap.exists()) {
        const sData = settingsSnap.data();
        if (typeof sData.postTemplate === 'string') setPostTemplate(sData.postTemplate);
        if (Array.isArray(sData.templateKeywords)) setTemplateKeywords(sData.templateKeywords);
      }

      if (postsSnap.exists()) {
        const pData = postsSnap.data();
        if (pData.postContents && typeof pData.postContents === 'object') {
          setPostContents(pData.postContents);
        }
      }

      if (workspaceSnap.exists()) {
        const wData = workspaceSnap.data();
        if (Array.isArray(wData.videoData)) setVideoData(wData.videoData);
        if (typeof wData.fileName === 'string') setFileName(wData.fileName);
        if (typeof wData.sheetUrl === 'string') setSheetUrl(wData.sheetUrl);
        if (typeof wData.rangeFrom === 'number') setRangeFrom(wData.rangeFrom);
        if (typeof wData.rangeTo === 'number') setRangeTo(wData.rangeTo);
        if (!settingsSnap.exists() && typeof wData.postTemplate === 'string') setPostTemplate(wData.postTemplate);
        if (!settingsSnap.exists() && Array.isArray(wData.templateKeywords)) setTemplateKeywords(wData.templateKeywords);
        if (!postsSnap.exists() && wData.postContents && typeof wData.postContents === 'object') {
          setPostContents(wData.postContents);
        }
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
    const postsDocRef = doc(db, 'artifacts', appId, 'public', 'data', 'post_contents', 'saved_posts');
    const workspaceDocRef = doc(db, 'artifacts', appId, 'public', 'data', 'workspace_state', 'saved_data');

    const unsubSettings = onSnapshot(settingsDocRef, (snap) => {
      if (!snap.exists() || snap.metadata.hasPendingWrites || !isInitialLoadDone.current) return;
      const sData = snap.data();
      isRemoteApplying.current = true;
      if (typeof sData.postTemplate === 'string') setPostTemplate(sData.postTemplate);
      if (Array.isArray(sData.templateKeywords)) setTemplateKeywords(sData.templateKeywords);
      setTimeout(() => { isRemoteApplying.current = false; }, 100);
    }, () => undefined);

    const unsubPosts = onSnapshot(postsDocRef, (snap) => {
      if (!snap.exists() || snap.metadata.hasPendingWrites || !isInitialLoadDone.current) return;
      const pData = snap.data();
      isRemoteApplying.current = true;
      if (pData.postContents && typeof pData.postContents === 'object') setPostContents(pData.postContents);
      setTimeout(() => { isRemoteApplying.current = false; }, 100);
    }, () => undefined);

    const unsubWorkspace = onSnapshot(workspaceDocRef, (snap) => {
      if (!snap.exists() || snap.metadata.hasPendingWrites || !isInitialLoadDone.current) return;
      const wData = snap.data();
      isRemoteApplying.current = true;
      if (Array.isArray(wData.videoData)) setVideoData(wData.videoData);
      if (typeof wData.fileName === 'string') setFileName(wData.fileName);
      if (typeof wData.sheetUrl === 'string') setSheetUrl(wData.sheetUrl);
      if (typeof wData.rangeFrom === 'number') setRangeFrom(wData.rangeFrom);
      if (typeof wData.rangeTo === 'number') setRangeTo(wData.rangeTo);
      setTimeout(() => { isRemoteApplying.current = false; }, 100);
    }, () => undefined);

    return () => {
      unsubSettings();
      unsubPosts();
      unsubWorkspace();
    };
  }, [connectFirestore]);

  useEffect(() => {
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

  useEffect(() => {
    if (!isInitialLoadDone.current || isRemoteApplying.current) return;
    setSyncStatus('saving');
    if (savePostsTimeoutRef.current) clearTimeout(savePostsTimeoutRef.current);
    savePostsTimeoutRef.current = setTimeout(() => {
      savePostContentsNow(postContents, false);
    }, 400);
    return () => {
      if (savePostsTimeoutRef.current) clearTimeout(savePostsTimeoutRef.current);
    };
  }, [postContents, savePostContentsNow]);

  useEffect(() => {
    if (!isInitialLoadDone.current || isRemoteApplying.current) return;
    setSyncStatus('saving');
    if (saveWorkspaceTimeoutRef.current) clearTimeout(saveWorkspaceTimeoutRef.current);
    saveWorkspaceTimeoutRef.current = setTimeout(async () => {
      try {
        await ensureFirebaseAuth();
        const workspaceDocRef = doc(db, 'artifacts', appId, 'public', 'data', 'workspace_state', 'saved_data');
        const compactVideoData = videoData.map(({ rawData, ...rest }) => {
          if (!rawData) return rest;
          const cleanRaw: Record<string, string> = {};
          Object.keys(rawData).forEach((k) => {
            if (!k.startsWith('COL_')) cleanRaw[k] = rawData[k];
          });
          return { ...rest, rawData: cleanRaw };
        });
        await setDoc(
          workspaceDocRef,
          {
            videoData: compactVideoData,
            fileName,
            sheetUrl,
            rangeFrom,
            rangeTo,
            updatedAt: new Date().toISOString()
          },
          { merge: true }
        );
        setSyncStatus('saved');
        setFirebaseErrorDetail('');
      } catch (err) {
        setSyncStatus('error');
        const msg = err instanceof Error ? err.message : 'Lỗi lưu dữ liệu';
        setFirebaseErrorDetail(msg.includes('permission') ? 'Chưa bật quyền đọc/ghi Firestore Rules' : msg);
      }
    }, 600);
    return () => {
      if (saveWorkspaceTimeoutRef.current) clearTimeout(saveWorkspaceTimeoutRef.current);
    };
  }, [videoData, fileName, sheetUrl, rangeFrom, rangeTo]);

  // --- Batch Download Polling ---

  useEffect(() => {
    if (!batchJob || batchJob.status !== 'running') return;

    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/batch/${encodeURIComponent(batchJob.jobId)}/status`);
        if (!res.ok) return;
        const data: BatchJobStatus = await res.json();
        setBatchJob(data);

        if (data.items.some((it) => /cookies|xác minh|riêng tư/i.test(it.message))) {
          setNeedsCookiesHint(true);
        }

        if (data.status === 'completed' && data.zipReady && autoZipDownloadedRef.current !== data.jobId) {
          autoZipDownloadedRef.current = data.jobId;
          triggerBrowserDownload(`/api/batch/${encodeURIComponent(data.jobId)}/zip`);
          showToast(`Đã tải & đổi tên xong ${data.completed}/${data.total} video! Đang lưu file .ZIP về máy.`);
        } else if (data.status === 'completed' && data.completed === 0) {
          showToast('Chưa có video nào tải thành công. Hãy kiểm tra lại link hoặc nạp Cookies.');
        }
      } catch {
        // ignore transient poll error
      }
    }, 900);

    return () => clearInterval(timer);
  }, [batchJob, showToast]);

  const triggerBrowserDownload = (url: string) => {
    const a = document.createElement('a');
    a.href = url;
    a.download = '';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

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
      const res = await fetch('/api/sheets-proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: sheetUrl.trim() })
      });
      const payload = await res.json();
      if (!res.ok) {
        throw new Error(payload.error || 'Không thể tải Google Sheets');
      }

      const workbook = XLSX.read(payload.csvText, { type: 'string' });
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
    setRangeTo(nextList.length);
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

  const handleDeleteRow = (id: number) => {
    const remaining = videoData
      .filter((v) => v.id !== id)
      .map((v, idx) => ({ ...v, id: idx + 1 }));
    setVideoData(remaining);
    setRangeFrom(1);
    setRangeTo(Math.max(1, remaining.length));
  };

  // --- Real Server-Side Chunked Link Check (Zero Timeout) ---

  const checkLinks = async () => {
    if (videoData.length === 0) return;
    const snapshot = [...videoData];
    setIsChecking(true);
    setError('');
    setCheckSummary(null);
    setCheckProgress({ done: 0, total: snapshot.length });

    const CHUNK_SIZE = 5;
    let totalErrors = 0;
    let totalChecked = 0;
    let sawNeedsCookies = false;

    try {
      for (let i = 0; i < snapshot.length; i += CHUNK_SIZE) {
        const chunk = snapshot.slice(i, i + CHUNK_SIZE);
        const res = await fetch('/api/check-links', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: chunk.map((v) => ({ id: v.id, link: v.link, platform: v.platform })),
            cookiesText
          })
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Lỗi kiểm tra link');

        const resultMap = new Map<number, { ok: boolean; message: string; needsCookies?: boolean }>();
        for (const r of data.results || []) {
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

      if (totalErrors > 0) {
        setCheckSummary({
          type: 'error',
          text: `Đã kiểm tra ${snapshot.length} link: phát hiện ${totalErrors} link lỗi, riêng tư hoặc thiếu đường dẫn.`
        });
      } else {
        setCheckSummary({
          type: 'success',
          text: `Đã kiểm tra xong ${snapshot.length}/${snapshot.length} link: tất cả đều sẵn sàng!`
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

  const handleDirectSingleDownload = async (item: VideoItem) => {
    if (!item.link) return;
    setSingleDownloadingId(item.id);
    setError('');

    try {
      const res = await fetch('/api/download-single', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: item.link,
          filename: item.name,
          cookiesText
        })
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({ error: 'Không thể tải video' }));
        throw new Error(errData.error || 'Lỗi tải video');
      }

      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `${item.name}.mp4`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(blobUrl);

      setVideoData((prev) =>
        prev.map((v) => (v.id === item.id ? { ...v, status: 'ok', message: 'Đã tải xong' } : v))
      );
      showToast(`Đã tải & đổi tên xong: ${item.name}.mp4`);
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

  // --- Direct 1-Click Batch Download & Zip ---

  const targetData = useMemo(() => {
    return videoData.filter((_item, idx) => {
      const stt = idx + 1;
      return stt >= rangeFrom && stt <= rangeTo;
    });
  }, [videoData, rangeFrom, rangeTo]);

  const handleStartBatchDownload = async () => {
    const validItems = targetData.filter((i) => i.link.trim() !== '');
    if (validItems.length === 0) {
      setError('Không có video nào có link hợp lệ trong khoảng STT đã chọn.');
      return;
    }

    setError('');
    setIsStartingBatch(true);
    autoZipDownloadedRef.current = null;

    try {
      const res = await fetch('/api/batch/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: targetData.map((i) => ({ id: i.id, name: i.name, link: i.link })),
          rangeFrom,
          rangeTo,
          cookiesText
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể bắt đầu tải hàng loạt');

      const statusRes = await fetch(`/api/batch/${encodeURIComponent(data.jobId)}/status`);
      if (statusRes.ok) {
        const statusData: BatchJobStatus = await statusRes.json();
        setBatchJob(statusData);
      }
      showToast(`Bắt đầu tải đồng bộ ${validItems.length} video trực tiếp trên hệ thống...`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi khởi chạy tải hàng loạt.');
    } finally {
      setIsStartingBatch(false);
    }
  };

  const handleCancelBatch = async () => {
    if (!batchJob) return;
    await fetch(`/api/batch/${encodeURIComponent(batchJob.jobId)}/cancel`, { method: 'POST' });
    setBatchJob((prev) => (prev ? { ...prev, status: 'cancelled' } : null));
    showToast('Đã hủy tiến trình tải hàng loạt.');
  };

  // --- Secondary Exports ---

  const exportCleanExcel = () => {
    if (targetData.length === 0) return;
    const exportRows = targetData.map((item) => ({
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
    if (targetData.length === 0) return;
    const json = buildColabNotebookJson(targetData, rangeFrom, rangeTo);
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

  // --- Switch to Facebook Content Composer ---

  const handleSwitchToPostMode = () => {
    setPostContents((prev) => {
      const next = { ...prev };
      targetData.forEach((item) => {
        if (next[item.id] === undefined) {
          next[item.id] = generatePostTemplate(item, postTemplate);
        }
      });
      return next;
    });
    setViewMode('post');
  };

  // --- Computed Data ---

  const filteredData = useMemo(() => {
    return videoData.filter((item) => {
      const matchesSearch =
        item.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        item.link.toLowerCase().includes(searchTerm.toLowerCase());
      if (!matchesSearch) return false;

      if (filterStatus === 'social') {
        return item.platform === 'youtube' || item.platform === 'tiktok' || item.platform === 'facebook';
      }
      if (filterStatus === 'drive') return item.platform === 'drive';
      if (filterStatus === 'error') return item.status === 'error' || item.status === 'warning';
      return true;
    });
  }, [videoData, searchTerm, filterStatus]);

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

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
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
        onSaveCookies={(txt) => {
          setCookiesText(txt);
          try {
            if (txt) localStorage.setItem('videosync_cookies_txt', txt);
            else localStorage.removeItem('videosync_cookies_txt');
          } catch {
            // ignore storage errors
          }
          if (txt) setNeedsCookiesHint(false);
          showToast(txt ? 'Đã lưu & áp dụng Cookies cho phiên tải video.' : 'Đã xóa Cookies.');
        }}
      />

      <FirebaseHelpModal
        isOpen={showFirebaseHelp}
        onClose={() => setShowFirebaseHelp(false)}
        onRetry={connectFirestore}
      />

      {/* Top Bar Contract: 3 Clean Zones */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            VideoSync Studio
          </span>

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
              Quản lý & Tải Video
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
              disabled={viewMode === 'download' && (targetData.length === 0 || isStartingBatch || batchJob?.status === 'running')}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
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
                  <span>Tải Đồng Bộ ({targetData.length})</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-[1380px] mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Page Title & Clean Metadata Line */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
              Tải video trực tiếp, đồng bộ tên & tạo bài đăng hàng loạt
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>YouTube · TikTok · Facebook · Google Drive</span>
              <span aria-hidden="true">·</span>
              <span>Đổi tên tự động khi tải về</span>
              <span aria-hidden="true">·</span>
              {syncStatus === 'error' ? (
                <button
                  type="button"
                  onClick={() => setShowFirebaseHelp(true)}
                  className="text-amber-700 hover:underline font-medium"
                >
                  Cloud chưa kết nối ({firebaseErrorDetail || 'Xem hướng dẫn'})
                </button>
              ) : (
                <span className={syncStatus === 'saved' ? 'text-emerald-700 font-medium' : 'text-slate-600'}>
                  {syncStatus === 'saved' && 'Đã đồng bộ Cloud'}
                  {syncStatus === 'saving' && 'Đang lưu Cloud...'}
                  {syncStatus === 'connecting' && 'Đang tải dữ liệu Cloud...'}
                </span>
              )}
            </div>
          </div>

          {fileName && (
            <div className="text-xs text-slate-500 flex items-center gap-2">
              <FileSpreadsheet className="w-3.5 h-3.5 text-slate-400" />
              <span>Nguồn:</span>
              <span className="font-medium text-slate-700">{fileName}</span>
            </div>
          )}
        </div>

        {/* 4-Column Interactive Metric Filter Strip */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4" aria-label="Thống kê nguồn video">
          <button
            type="button"
            onClick={() => setFilterStatus('all')}
            className={`text-left bg-white p-4 rounded-xl border transition-colors ${
              filterStatus === 'all' ? 'border-blue-600 ring-1 ring-blue-600' : 'border-slate-200 hover:border-slate-300'
            }`}
          >
            <div className="text-xs font-medium text-slate-500">Tổng số video</div>
            <div className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">{videoData.length}</div>
          </button>

          <button
            type="button"
            onClick={() => setFilterStatus('social')}
            className={`text-left bg-white p-4 rounded-xl border transition-colors ${
              filterStatus === 'social' ? 'border-blue-600 ring-1 ring-blue-600' : 'border-slate-200 hover:border-slate-300'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>YouTube · TikTok · Facebook</span>
              <Youtube className="w-3.5 h-3.5 text-slate-400" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">{socialCount}</div>
          </button>

          <button
            type="button"
            onClick={() => setFilterStatus('drive')}
            className={`text-left bg-white p-4 rounded-xl border transition-colors ${
              filterStatus === 'drive' ? 'border-blue-600 ring-1 ring-blue-600' : 'border-slate-200 hover:border-slate-300'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Google Drive</span>
              <HardDrive className="w-3.5 h-3.5 text-slate-400" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">{driveCount}</div>
          </button>

          <button
            type="button"
            onClick={() => setFilterStatus('error')}
            className={`text-left bg-white p-4 rounded-xl border transition-colors ${
              filterStatus === 'error' ? 'border-blue-600 ring-1 ring-blue-600' : 'border-slate-200 hover:border-slate-300'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Cảnh báo / Thiếu link</span>
              <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-amber-600 tabular-nums">{errorCount}</div>
          </button>
        </section>

        {/* Main Workspace */}
        {viewMode === 'post' ? (
          <PostComposer
            targetData={targetData}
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
              <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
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
                    className="border border-dashed border-slate-300 bg-slate-50/70 hover:bg-slate-100/80 rounded-xl p-6 text-center cursor-pointer transition-colors"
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
                      className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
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
                  <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-start gap-2">
                    <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}
              </div>

              {/* Direct Batch Download Control Center */}
              <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-bold text-slate-900">
                    Tải & Đổi Tên Trực Tiếp
                  </h2>
                  <button
                    type="button"
                    onClick={() => setShowCookiesModal(true)}
                    className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-md border transition-colors ${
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
                  Hệ thống tải thẳng từ YouTube, TikTok, Facebook, Google Drive, tự động đổi tên theo chuẩn và đóng gói thành 1 file <span className="font-mono font-medium">.ZIP</span> duy nhất.
                </p>

                <div className="flex items-center justify-between gap-2 py-2 border-y border-slate-100 text-xs">
                  <span className="font-medium text-slate-600">Khoảng STT:</span>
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
                    {videoData.length > 0 && (rangeFrom !== 1 || rangeTo !== videoData.length) && (
                      <button
                        type="button"
                        onClick={() => {
                          setRangeFrom(1);
                          setRangeTo(videoData.length);
                        }}
                        className="text-blue-600 hover:underline font-medium pl-1 whitespace-nowrap"
                      >
                        Tất cả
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

                    <div className="flex items-center justify-between text-xs text-slate-500 tabular-nums">
                      <span>Thành công: {batchJob.completed} · Lỗi: {batchJob.failed}</span>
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
                          onClick={() => triggerBrowserDownload(`/api/batch/${encodeURIComponent(batchJob.jobId)}/zip`)}
                          className="text-blue-600 hover:underline font-semibold"
                        >
                          Tải lại file .ZIP
                        </button>
                      ) : null}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleStartBatchDownload}
                  disabled={targetData.length === 0 || isStartingBatch || batchJob?.status === 'running'}
                  className="w-full py-3 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold rounded-lg inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors"
                >
                  {batchJob?.status === 'running' || isStartingBatch ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Đang tải & đổi tên...</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" />
                      <span>Tải Tất Cả Về Máy (1 Lần · .ZIP)</span>
                    </>
                  )}
                </button>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleSwitchToPostMode}
                    disabled={targetData.length === 0}
                    className="py-2 px-3 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-800 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <FileText className="w-3.5 h-3.5 text-blue-600" />
                    <span>Bài Đăng FB</span>
                  </button>
                  <button
                    type="button"
                    onClick={exportCleanExcel}
                    disabled={targetData.length === 0}
                    className="py-2 px-3 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Xuất Excel</span>
                  </button>
                </div>

                {targetData.length > 0 && (
                  <button
                    type="button"
                    onClick={downloadColabFallback}
                    className="w-full text-center text-xs text-slate-500 hover:text-slate-700 hover:underline pt-1"
                  >
                    Tải kịch bản Colab (.ipynb) dự phòng cho danh sách rất lớn
                  </button>
                )}
              </div>
            </aside>

            {/* Right Column: High-Density Video Table */}
            <section className="lg:col-span-8 bg-white rounded-xl border border-slate-200 flex flex-col min-h-[640px] max-h-[780px] overflow-hidden">
              {/* Table Toolbar */}
              <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-white">
                <div className="flex items-center gap-2.5 flex-1 min-w-[220px]">
                  <div className="relative flex-1 max-w-xs">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="Tìm tên thí sinh, SBD hoặc link..."
                      className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50/60"
                    />
                  </div>
                  {filterStatus !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setFilterStatus('all')}
                      className="text-xs font-medium text-blue-600 hover:underline whitespace-nowrap"
                    >
                      Xóa bộ lọc
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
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
                    disabled={isChecking || videoData.length === 0}
                    className="px-3.5 py-2 text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap transition-colors tabular-nums"
                  >
                    {isChecking ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                    <span>
                      {isChecking && checkProgress
                        ? `Đang kiểm tra ${checkProgress.done}/${checkProgress.total}...`
                        : isChecking
                        ? 'Đang kiểm tra...'
                        : 'Kiểm Tra Link'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Actionable Cookies Hint Banner (appears only when YT/FB requests bot verification or login) */}
              {needsCookiesHint && !cookiesText && (
                <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
                  <span>
                    YouTube hoặc Facebook đang yêu cầu xác minh (chống bot trên máy chủ Cloud). Hãy nạp <b>cookies.txt</b> 1 lần để tải trực tiếp không qua web trung gian.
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

              {/* Data Table */}
              <div className="flex-1 overflow-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead className="bg-slate-50 sticky top-0 z-10 border-b border-slate-200">
                    <tr className="text-xs font-semibold text-slate-500">
                      <th className="py-3 px-4 w-16">STT</th>
                      <th className="py-3 px-4 w-[38%]">Tên file sau khi tải (tự đồng bộ)</th>
                      <th className="py-3 px-4">Nguồn & Link gốc</th>
                      <th className="py-3 px-4 text-right w-56">Trạng thái & Tải trực tiếp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredData.length > 0 ? (
                      filteredData.map((item) => {
                        const isSelected = item.id >= rangeFrom && item.id <= rangeTo;
                        const batchItem = batchItemMap.get(item.id);
                        const isDownloadingThis = singleDownloadingId === item.id;

                        return (
                          <tr
                            key={item.id}
                            className={`group transition-colors hover:bg-slate-50/90 ${
                              !isSelected ? 'opacity-45' : ''
                            }`}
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
                                    className="font-mono text-xs font-semibold text-slate-800 truncate block max-w-[280px]"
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
                                        triggerBrowserDownload(
                                          `/api/batch/${encodeURIComponent(batchJob!.jobId)}/file/${item.id}`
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
                                      <span className="text-xs text-slate-400">Chờ tải</span>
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
                                  onClick={() => handleDeleteRow(item.id)}
                                  className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-red-600 rounded transition-opacity"
                                  title="Xóa dòng"
                                  aria-label="Xóa dòng"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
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
                              Chưa có danh sách video nào
                            </p>
                            <p className="text-xs text-slate-500 leading-relaxed">
                              Tải file Excel/CSV hoặc dán link Google Sheets ở cột bên trái, hoặc thêm nhanh một link bất kỳ từ YouTube, TikTok, Facebook để tải trực tiếp.
                            </p>
                            <button
                              type="button"
                              onClick={() => setShowAddRow(true)}
                              className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg transition-colors"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Thêm link đầu tiên</span>
                            </button>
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
                  Đang chọn <strong className="text-slate-900">{targetData.length}</strong> / {videoData.length} video (STT {rangeFrom} – {rangeTo})
                </span>
                <span>
                  Tất cả video tải về sẽ mang sẵn tên chuẩn <span className="font-mono text-slate-800">.mp4</span> — không cần web trung gian
                </span>
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
