import React, { useState } from 'react';
import { Bot, CheckCircle2, Edit3, Loader2, Send, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import type { AiChatResponse, WorkItem } from '../types';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  data?: AiChatResponse;
  error?: boolean;
}

interface AiChatPanelProps {
  onWorkLogged: () => void;
  onEditItem: (item: WorkItem) => void;
  onUndoDeleteItem: (itemId: number) => Promise<void>;
}

export const AiChatPanel: React.FC<AiChatPanelProps> = ({
  onWorkLogged,
  onEditItem,
  onUndoDeleteItem,
}) => {
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [deletedIds, setDeletedIds] = useState<Set<number>>(new Set());
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'พิมพ์บอกงานที่ทำวันนี้เพื่อบันทึกทันที (รองรับหลายงานในข้อความเดียว) หรือพิมพ์ถามสรุปย้อนหลัง เช่น "สรุปงาน SCMS ย้อนหลัง 3 เดือน" ได้เลยครับ',
    },
  ]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || sending) return;

    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: 'user', text };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setSending(true);

    try {
      const res = await api.chat(text);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: res.answer_markdown,
          data: res,
        },
      ]);
      if (res.intent === 'LOG_WORK' && res.created_items && res.created_items.length > 0) {
        onWorkLogged();
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการเชื่อมต่อ AI',
          error: true,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleUndo = async (itemId: number) => {
    await onUndoDeleteItem(itemId);
    setDeletedIds((prev) => new Set(prev).add(itemId));
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-sm flex flex-col h-[540px] lg:h-[calc(100vh-140px)] lg:sticky lg:top-6">
      <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
            <Bot className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">AI Worklog Assistant</h2>
            <p className="text-[11px] text-slate-500">ถามสรุปย้อนหลัง &bull; พิมพ์บันทึกงานอัตโนมัติ</p>
          </div>
        </div>
        <Sparkles className="w-4 h-4 text-indigo-400" />
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
          >
            <div
              className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-wrap leading-relaxed ${
                m.role === 'user'
                  ? 'bg-indigo-600 text-white rounded-br-sm'
                  : m.error
                    ? 'bg-rose-50 text-rose-700 border border-rose-200 rounded-bl-sm'
                    : 'bg-slate-100 text-slate-800 rounded-bl-sm'
              }`}
            >
              {m.text}
            </div>

            {m.data?.intent === 'QUERY' && m.data.applied_filters && (
              <div className="mt-1.5 flex flex-wrap gap-1 max-w-[92%]">
                <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[11px] font-medium">
                  พบ {m.data.matched_count ?? 0} รายการ
                </span>
                {(m.data.applied_filters.start_date || m.data.applied_filters.end_date) && (
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[11px]">
                    {m.data.applied_filters.start_date || '...'} → {m.data.applied_filters.end_date || '...'}
                  </span>
                )}
                {m.data.applied_filters.project_slugs?.map((slug) => (
                  <span key={slug} className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 text-[11px]">
                    #{slug}
                  </span>
                ))}
                {m.data.applied_filters.categories?.map((cat) => (
                  <span key={cat} className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[11px]">
                    {cat}
                  </span>
                ))}
              </div>
            )}

            {m.data?.intent === 'LOG_WORK' && m.data.created_items && m.data.created_items.length > 0 && (
              <div className="mt-2 space-y-2 w-full max-w-[95%]">
                {m.data.created_items.map((item) => {
                  const isUndone = deletedIds.has(item.id);
                  return (
                    <div
                      key={item.id}
                      className={`rounded-xl border p-3 text-xs ${
                        isUndone
                          ? 'bg-slate-50 border-slate-200 opacity-60'
                          : 'bg-emerald-50/70 border-emerald-200'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            <span className="font-mono text-slate-600">{item.work_date}</span>
                            <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-700 font-medium">
                              {item.category_name}
                            </span>
                            {item.category_created && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">
                                หัวข้อใหม่
                              </span>
                            )}
                          </div>
                          <p className="font-semibold text-slate-900">{item.title}</p>
                          {item.summary && <p className="text-slate-600">{item.summary}</p>}
                        </div>

                        {!isUndone ? (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => onEditItem(item)}
                              title="แก้ไขรายการนี้"
                              className="p-1 rounded bg-white border border-slate-200 text-slate-600 hover:text-indigo-600"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleUndo(item.id)}
                              title="Undo / ลบรายการนี้"
                              className="p-1 rounded bg-white border border-slate-200 text-slate-600 hover:text-rose-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-500">ลบแล้ว</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ))}

        {sending && (
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" />
            กำลังประมวลผลด้วย Gemini...
          </div>
        )}
      </div>

      <form onSubmit={handleSend} className="p-3 border-t border-slate-200 flex items-center gap-2">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="พิมพ์บันทึกงาน หรือถามสรุปย้อนหลัง..."
          className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="p-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white transition"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
};
