import React, { useEffect, useState } from 'react';
import { Cookie, Upload, X } from 'lucide-react';

interface CookiesModalProps {
  isOpen: boolean;
  onClose: () => void;
  cookiesText: string;
  onSaveCookies: (text: string) => void;
}

export const CookiesModal: React.FC<CookiesModalProps> = ({
  isOpen,
  onClose,
  cookiesText,
  onSaveCookies
}) => {
  const [draft, setDraft] = useState(cookiesText);

  useEffect(() => {
    if (isOpen) {
      setDraft(cookiesText);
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

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-xl max-w-lg w-full p-6 border border-slate-200 shadow-xl space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200">
          <div className="flex items-center gap-2 font-semibold text-slate-900">
            <Cookie className="w-4 h-4 text-blue-600" />
            <span>Nạp Cookies trình duyệt (để tải YouTube / FB hạn chế)</span>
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

        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs text-slate-700 space-y-1.5 leading-relaxed">
          <p className="font-semibold text-slate-900">Cách lấy file cookies.txt trong 15 giây (chỉ làm 1 lần):</p>
          <p>1. Cài tiện ích <b>Get cookies.txt LOCALLY</b> trên Chrome hoặc Edge.</p>
          <p>2. Mở tab YouTube hoặc Facebook đã đăng nhập, bấm biểu tượng tiện ích → <b>Export</b>.</p>
          <p>3. Chọn file <code className="font-mono bg-white px-1 py-0.5 rounded border border-slate-200">cookies.txt</code> vừa tải hoặc dán nội dung vào ô bên dưới.</p>
        </div>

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
          rows={6}
          placeholder="# Netscape HTTP Cookie File..."
          className="w-full p-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
        />

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
          >
            Hủy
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
