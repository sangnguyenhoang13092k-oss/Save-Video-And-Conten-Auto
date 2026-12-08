import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, ExternalLink, Laptop, Loader2, Package, X } from 'lucide-react';

interface PcDownloadModalProps {
  isOpen: boolean;
  onClose: () => void;
  backendMode: 'checking' | 'node' | 'static';
  resolveApiUrl: (path: string) => string;
}

const GITHUB_REPO_URL = 'https://github.com/sangnguyenhoang13092k-oss/Save-Video-And-Conten-Auto';
const GITHUB_RELEASE_URL = `${GITHUB_REPO_URL}/releases/latest`;
const GITHUB_SOURCE_ZIP = `${GITHUB_REPO_URL}/archive/refs/heads/main.zip`;

export const PcDownloadModal: React.FC<PcDownloadModalProps> = ({
  isOpen,
  onClose,
  backendMode,
  resolveApiUrl
}) => {
  const [exeInfo, setExeInfo] = useState<{ hasBuiltExe: boolean; exeName?: string; exeSize?: number } | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(false);

  useEffect(() => {
    if (!isOpen || backendMode !== 'node') {
      setExeInfo(null);
      return;
    }
    let cancelled = false;
    setLoadingInfo(true);
    fetch(resolveApiUrl('/api/pc-info'))
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data) {
          setExeInfo(data);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoadingInfo(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, backendMode, resolveApiUrl]);

  if (!isOpen) return null;

  const pcBundleHref =
    backendMode === 'node' ? resolveApiUrl('/api/download-pc?mode=bundle') : GITHUB_SOURCE_ZIP;
  const exeDirectHref =
    backendMode === 'node' && exeInfo?.hasBuiltExe
      ? resolveApiUrl('/api/download-pc?mode=exe')
      : GITHUB_RELEASE_URL;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-lg w-full p-6 border border-slate-200 shadow-xl space-y-5">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200">
          <div className="flex items-center gap-2.5 font-semibold text-slate-900">
            <span className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 inline-flex items-center justify-center shrink-0">
              <Laptop className="w-4 h-4" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-900">Tải VideoStudio &amp; Conten bản PC (Windows)</h3>
              <p className="text-xs font-normal text-slate-500">
                Tích hợp sẵn yt-dlp, ffmpeg, deno, chọn thư mục &amp; đăng nhập lấy Cookies
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
            aria-label="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3">
          {/* Option 1: Direct .EXE Installer */}
          <div className="p-4 rounded-xl border border-blue-200 bg-blue-50/60 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-blue-950">
                Cách 1 · Tải file cài đặt .EXE trực tiếp (Khuyên dùng)
              </span>
              {loadingInfo && <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />}
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {exeInfo?.hasBuiltExe
                ? `Đã có sẵn bộ cài đặt ${exeInfo.exeName || 'Setup.exe'} trên máy chủ — tải về và cài đặt ngay chỉ 1 lần.`
                : 'Tải trực tiếp bộ cài đặt VideoStudio-Conten-Setup.exe được đóng gói tự động trên GitHub Releases.'}
            </p>
            <a
              href={exeDirectHref}
              target={backendMode === 'node' && exeInfo?.hasBuiltExe ? undefined : '_blank'}
              rel={backendMode === 'node' && exeInfo?.hasBuiltExe ? undefined : 'noreferrer'}
              download={backendMode === 'node' && exeInfo?.hasBuiltExe ? exeInfo.exeName || 'VideoStudio-Conten-Setup.exe' : undefined}
              className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors shadow-xs"
            >
              <Download className="w-4 h-4" />
              <span>
                {backendMode === 'node' && exeInfo?.hasBuiltExe
                  ? `Tải ngay ${exeInfo.exeName}`
                  : 'Tải file cài đặt .EXE (GitHub Releases)'}
              </span>
              {!(backendMode === 'node' && exeInfo?.hasBuiltExe) && <ExternalLink className="w-3.5 h-3.5 opacity-80" />}
            </a>
          </div>

          {/* Option 2: 1-Click Windows Packager Bundle */}
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/80 space-y-2.5">
            <div className="text-xs font-bold text-slate-900">
              Cách 2 · Tải bộ đóng gói .EXE chạy trực tiếp trên máy Windows
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Giải nén file ZIP vừa tải, sau đó bấm đúp vào tệp{' '}
              <code className="font-mono bg-white px-1.5 py-0.5 rounded border border-slate-200 text-slate-800">
                Build_Windows_EXE.bat
              </code>{' '}
              để tự động tải đủ công cụ và xuất file <code className="font-mono">.exe</code> trong thư mục{' '}
              <code className="font-mono">release\</code>.
            </p>
            <a
              href={pcBundleHref}
              download="VideoStudio_Conten_Windows_PC.zip"
              className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors"
            >
              <Package className="w-4 h-4" />
              <span>Tải bộ đóng gói Windows (.ZIP + Build_Windows_EXE.bat)</span>
            </a>
          </div>
        </div>

        <div className="flex items-start gap-2 text-xs text-slate-500 pt-1">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <span>
            Bản PC chạy trên mạng gia đình của bạn nên tải YouTube, Facebook, TikTok và Google Drive ổn định, không giới hạn RAM khi xuất nhiều video.
          </span>
        </div>
      </div>
    </div>
  );
};
