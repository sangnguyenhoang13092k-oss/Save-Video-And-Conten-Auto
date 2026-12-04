import React from 'react';
import { AlertTriangle, RefreshCw, X } from 'lucide-react';

interface FirebaseHelpModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRetry: () => void;
}

export const FirebaseHelpModal: React.FC<FirebaseHelpModalProps> = ({
  isOpen,
  onClose,
  onRetry
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-xl max-w-lg w-full p-6 border border-slate-200 shadow-xl space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200">
          <div className="flex items-center gap-2 font-semibold text-slate-900">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            <span>Kích hoạt đồng bộ Firebase Firestore</span>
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

        <p className="text-sm text-slate-600 leading-relaxed">
          Dự án Firebase{' '}
          <a
            href="https://console.firebase.google.com/project/ungdungtaivavietconten"
            target="_blank"
            rel="noreferrer"
            className="text-blue-600 font-semibold hover:underline"
          >
            ungdungtaivavietconten
          </a>{' '}
          đã được kết nối sẵn. Nếu trình duyệt chưa lưu được lên Cloud, hãy kiểm tra 2 mục sau trong Firebase Console:
        </p>

        <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3 text-sm text-slate-700">
          <div>
            <p className="font-semibold text-slate-900">1. Bật Firestore Database (Rules)</p>
            <p className="text-xs text-slate-600 mt-0.5">
              Vào Build → Firestore Database → Rules và đảm bảo cho phép đọc/ghi hợp lệ, sau đó nhấn Publish.
            </p>
          </div>
          <div className="pt-2 border-t border-slate-200">
            <p className="font-semibold text-slate-900">2. Bật đăng nhập Anonymous</p>
            <p className="text-xs text-slate-600 mt-0.5">
              Vào Build → Authentication → Sign-in method → Anonymous → Enable & Save.
            </p>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
          >
            Đóng
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onRetry();
            }}
            className="px-4 py-2 text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Thử kết nối lại</span>
          </button>
        </div>
      </div>
    </div>
  );
};
