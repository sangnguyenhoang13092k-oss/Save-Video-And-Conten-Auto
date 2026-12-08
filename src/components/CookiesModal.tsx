import React, { useEffect, useState } from 'react';
import { Cookie, Facebook, Loader2, Upload, X, Youtube } from 'lucide-react';

interface CookiesModalProps {
  isOpen: boolean;
  onClose: () => void;
  cookiesText: string;
  onSaveCookies: (text: string) => void;
  isDesktop?: boolean;
  onDesktopCookieLogin?: (platform: 'youtube' | 'facebook') => Promise<{ cookiesText: string; count: number } | null>;
}

export const CookiesModal: React.FC<CookiesModalProps> = ({
  isOpen,
  onClose,
  cookiesText,
  onSaveCookies,
  isDesktop = false,
  onDesktopCookieLogin
}) => {
  const [draft, setDraft] = useState(cookiesText);
  const [loggingInPlatform, setLoggingInPlatform] = useState<'youtube' | 'facebook' | null>(null);
  const [loginNotice, setLoginNotice] = useState('');

  useEffect(() => {
    if (isOpen) {
      setDraft(cookiesText);
      setLoginNotice('');
    }
  }, [isOpen, cookiesText]);

  if (!isOpen) return null;

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setDraft(reader.result);
      }
    };
    reader.readAsText(file);
  };

  const handleInAppLogin = async (platform: 'youtube' | 'facebook') => {
    if (!onDesktopCookieLogin) return;
    setLoggingInPlatform(platform);
    setLoginNotice('');
    try {
      const res = await onDesktopCookieLogin(platform);
      if (res?.cookiesText) {
        setDraft(res.cookiesText);
        onSaveCookies(res.cookiesText);
        setLoginNotice(
          `Đã tự động lấy ${res.count > 0 ? `${res.count} ` : ''}Cookies từ cửa sổ ${platform === 'youtube' ? 'YouTube' : 'Facebook'} và áp dụng ngay.`
        );
      } else {
        setLoginNotice('Chưa phát hiện Cookies mới. Hãy đăng nhập xong trong cửa sổ vừa mở rồi đóng lại.');
      }
    } finally {
      setLoggingInPlatform(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-lg w-full p-6 border border-slate-200 shadow-xl space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200">
          <div className="flex items-center gap-2 font-semibold text-slate-900">
            <Cookie className="w-4 h-4 text-blue-600" />
            <span>Quản lý Cookies (YouTube / Facebook)</span>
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

        {isDesktop && onDesktopCookieLogin ? (
          <div className="bg-blue-50/80 border border-blue-200 rounded-xl p-3.5 space-y-2.5">
            <p className="text-xs font-semibold text-blue-950">
              Đăng nhập trực tiếp ngay trong App Windows để tự lấy Cookies:
            </p>
            <p className="text-xs text-blue-900/80 leading-relaxed">
              Bấm nút bên dưới để mở cửa sổ đăng nhập, sau khi vào tài khoản thành công hãy bấm <b>"Hoàn tất &amp; Lấy Cookies"</b> trên thanh trên cùng hoặc đóng cửa sổ đó.
            </p>
            <div className="grid grid-cols-2 gap-2 pt-0.5">
              <button
                type="button"
                disabled={loggingInPlatform !== null}
                onClick={() => handleInAppLogin('youtube')}
                className="py-2 px-3 bg-white hover:bg-red-50 border border-red-200 text-red-700 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-50"
              >
                {loggingInPlatform === 'youtube' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Youtube className="w-3.5 h-3.5" />
                )}
                <span>Đăng nhập YouTube</span>
              </button>
              <button
                type="button"
                disabled={loggingInPlatform !== null}
                onClick={() => handleInAppLogin('facebook')}
                className="py-2 px-3 bg-white hover:bg-blue-50 border border-blue-200 text-blue-700 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-50"
              >
                {loggingInPlatform === 'facebook' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Facebook className="w-3.5 h-3.5" />
                )}
                <span>Đăng nhập Facebook</span>
              </button>
            </div>
            {loginNotice && (
              <p className="text-xs font-medium text-emerald-700 pt-1">{loginNotice}</p>
            )}
          </div>
        ) : (
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs text-slate-700 space-y-1.5 leading-relaxed">
            <p className="font-semibold text-slate-900">Cách lấy file cookies.txt trong 15 giây (chỉ làm 1 lần):</p>
            <p>1. Cài tiện ích <b>Get cookies.txt LOCALLY</b> trên Chrome hoặc Edge.</p>
            <p>2. Mở tab YouTube hoặc Facebook đã đăng nhập, bấm biểu tượng tiện ích → <b>Export</b>.</p>
            <p>3. Chọn file <code className="font-mono bg-white px-1 py-0.5 rounded border border-slate-200">cookies.txt</code> vừa tải hoặc dán nội dung vào ô bên dưới.</p>
          </div>
        )}

        <div className="flex items-center justify-between">
          <label className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer transition-colors">
            <Upload className="w-3.5 h-3.5" />
            <span>Chọn file cookies.txt</span>
            <input type="file" accept=".txt" className="hidden" onChange={handleFileUpload} />
          </label>
          {draft && (
            <button
              type="button"
              onClick={() => setDraft('')}
              className="text-xs font-medium text-red-600 hover:underline"
            >
              Xóa cookies
            </button>
          )}
        </div>

        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={5}
          placeholder="# Netscape HTTP Cookie File..."
          className="w-full p-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
        />

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
          >
            Đóng
          </button>
          <button
            type="button"
            onClick={() => {
              onSaveCookies(draft.trim());
              onClose();
            }}
            className="px-4 py-2 text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors"
          >
            Lưu & Áp dụng Cookies
          </button>
        </div>
      </div>
    </div>
  );
};
