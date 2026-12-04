import React, { useEffect, useState } from 'react';
import { ArrowLeft, Check, Copy, Plus, RefreshCw, Settings, X } from 'lucide-react';
import type { VideoItem } from '../types';
import { generatePostTemplate, padNumber } from '../lib/parser';

interface PostComposerProps {
  targetData: VideoItem[];
  postTemplate: string;
  setPostTemplate: (val: string) => void;
  templateKeywords: string[];
  setTemplateKeywords: (val: string[]) => void;
  postContents: Record<number, string>;
  setPostContents: React.Dispatch<React.SetStateAction<Record<number, string>>>;
  onBackToDownload: () => void;
  onSaveTemplateSettings: (tpl: string, kws: string[], notify: boolean) => void;
  onSavePostContents: (posts: Record<number, string>, notify: boolean) => void;
  onNotify: (msg: string) => void;
}

export const PostComposer: React.FC<PostComposerProps> = ({
  targetData,
  postTemplate,
  setPostTemplate,
  templateKeywords,
  setTemplateKeywords,
  postContents,
  setPostContents,
  onBackToDownload,
  onSaveTemplateSettings,
  onSavePostContents,
  onNotify
}) => {
  const [newKeyword, setNewKeyword] = useState('');

  useEffect(() => {
    const textareas = document.querySelectorAll<HTMLTextAreaElement>('.auto-resize-textarea');
    textareas.forEach((t) => {
      t.style.height = 'auto';
      t.style.height = `${t.scrollHeight}px`;
    });
  }, [postContents, targetData]);

  const hasOrphanedKeywords = () => {
    const matches = postTemplate.match(/\{[A-Z0-9_]+\}/g);
    if (!matches) return false;
    return matches.some((kw) => !templateKeywords.includes(kw));
  };

  const insertKeywordAtCursor = (kw: string) => {
    const textarea = document.getElementById('templateTextarea') as HTMLTextAreaElement | null;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const text = textarea.value;
    const newText = text.substring(0, start) + kw + text.substring(end);
    setPostTemplate(newText);

    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(start + kw.length, start + kw.length);
    }, 0);
  };

  const handleAddKeyword = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKeyword.trim()) return;
    let kw = newKeyword.trim().toUpperCase();
    if (!kw.startsWith('{')) kw = `{${kw}`;
    if (!kw.endsWith('}')) kw = `${kw}}`;
    if (!templateKeywords.includes(kw)) {
      setTemplateKeywords([...templateKeywords, kw]);
    }
    setNewKeyword('');
  };

  const handleRemoveKeyword = (kwToRemove: string) => {
    setTemplateKeywords(templateKeywords.filter((kw) => kw !== kwToRemove));
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify('Đã sao chép nội dung bài đăng.');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      onNotify('Đã sao chép nội dung bài đăng.');
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left: Template Studio */}
      <aside className="lg:col-span-4 bg-white rounded-xl border border-slate-200 p-5 flex flex-col lg:sticky lg:top-6 lg:max-h-[calc(100vh-3rem)]">
        <div className="flex items-center justify-between pb-4 border-b border-slate-200">
          <div className="flex items-center gap-2 text-slate-900 font-semibold">
            <Settings className="w-4 h-4 text-blue-600 shrink-0" />
            <span>Biểu mẫu bài đăng</span>
          </div>
          <span className="text-xs text-slate-500 tabular-nums">
            {templateKeywords.length} từ khóa
          </span>
        </div>

        <div className="py-4 border-b border-slate-100 space-y-3">
          <p className="text-xs font-medium text-slate-600">
            Từ khóa tự động (bấm để chèn vào vị trí con trỏ):
          </p>
          <div className="flex flex-wrap gap-1.5">
            {templateKeywords.map((kw) => (
              <div
                key={kw}
                className="inline-flex items-center bg-slate-50 border border-slate-200 rounded-md overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => insertKeywordAtCursor(kw)}
                  className="px-2 py-1 text-xs font-mono font-semibold text-blue-700 hover:bg-blue-50 transition-colors whitespace-nowrap"
                  title={`Chèn ${kw}`}
                >
                  {kw}
                </button>
                <button
                  type="button"
                  onClick={() => handleRemoveKeyword(kw)}
                  className="px-1.5 py-1 text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors border-l border-slate-200"
                  title="Xóa từ khóa"
                  aria-label={`Xóa ${kw}`}
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
          <form onSubmit={handleAddKeyword} className="flex items-center gap-2">
            <input
              type="text"
              value={newKeyword}
              onChange={(e) => setNewKeyword(e.target.value)}
              placeholder="Thêm từ khóa mới (VD: TEN_BO_ME)"
              className="flex-1 px-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
            />
            <button
              type="submit"
              className="px-3 py-1.5 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Thêm</span>
            </button>
          </form>
        </div>

        <div className="flex-1 flex flex-col pt-4 min-h-[280px]">
          <textarea
            id="templateTextarea"
            value={postTemplate}
            onChange={(e) => setPostTemplate(e.target.value)}
            placeholder="Nhập mẫu bài viết của bạn tại đây..."
            className={`flex-1 w-full p-3.5 text-sm leading-relaxed text-slate-800 bg-slate-50 border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none ${
              hasOrphanedKeywords() ? 'border-red-400 bg-red-50/20' : 'border-slate-200'
            }`}
          />
          {hasOrphanedKeywords() && (
            <p className="text-xs text-red-600 font-medium mt-2">
              Mẫu đang chứa từ khóa chưa có trong danh sách phía trên.
            </p>
          )}
        </div>

        <div className="pt-4 mt-4 border-t border-slate-200 flex flex-col gap-2">
          <button
            type="button"
            onClick={() => onSaveTemplateSettings(postTemplate, templateKeywords, true)}
            className="w-full py-2.5 px-4 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-sm font-semibold rounded-lg inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors"
          >
            <Check className="w-4 h-4 text-emerald-600" />
            <span>Lưu bản cài đặt bài đăng</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const newPosts = { ...postContents };
              targetData.forEach((item) => {
                newPosts[item.id] = generatePostTemplate(item, postTemplate);
              });
              setPostContents(newPosts);
              onSaveTemplateSettings(postTemplate, templateKeywords, false);
              onSavePostContents(newPosts, false);
              onNotify('Đã áp dụng & lưu mẫu mới cho toàn bộ thí sinh.');
            }}
            className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-lg inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Áp dụng mẫu này cho tất cả</span>
          </button>
        </div>
      </aside>

      {/* Right: Generated Post Cards */}
      <section className="lg:col-span-8 bg-white rounded-xl border border-slate-200 overflow-hidden flex flex-col">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-white">
          <button
            type="button"
            onClick={onBackToDownload}
            className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600 hover:text-slate-900 px-3 py-1.5 rounded-lg hover:bg-slate-100 whitespace-nowrap transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Quay lại Quản lý & Tải Video</span>
          </button>

          <div className="flex items-center gap-4">
            <span className="text-sm text-slate-500 tabular-nums">
              Đang soạn <strong className="text-slate-900">{targetData.length}</strong> bài đăng
            </span>
            <button
              type="button"
              onClick={() => onSavePostContents(postContents, true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg whitespace-nowrap transition-colors"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Lưu bài đăng</span>
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-200">
          {targetData.length === 0 ? (
            <div className="p-12 text-center text-sm text-slate-500">
              Không có thí sinh nào trong khoảng STT đang chọn.
            </div>
          ) : (
            targetData.map((item) => (
              <article key={item.id} className="p-5 space-y-3 bg-white">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="font-mono font-semibold text-slate-500 tabular-nums">
                      #{padNumber(item.id)}
                    </span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <h3 className="font-semibold text-slate-900">{item.originalName}</h3>
                    {item.tinh && (
                      <>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="text-xs text-slate-500">{item.tinh}</span>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(postContents[item.id] || '')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg whitespace-nowrap transition-colors"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy nội dung</span>
                  </button>
                </div>

                <textarea
                  value={postContents[item.id] || ''}
                  onChange={(e) =>
                    setPostContents((prev) => ({
                      ...prev,
                      [item.id]: e.target.value
                    }))
                  }
                  className="auto-resize-textarea w-full min-h-[260px] p-3.5 text-sm leading-relaxed text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none overflow-hidden"
                />
              </article>
            ))
          )}
        </div>
      </section>
    </div>
  );
};
