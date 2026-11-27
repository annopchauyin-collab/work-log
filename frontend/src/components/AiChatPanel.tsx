import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Bot, CheckCircle2, Edit3, Loader2, Send, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import type { AiChatResponse, WorkItem } from '../types';
import { AiUsageBadge } from './AiUsageBadge';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  data?: AiChatResponse | null;
  error?: boolean;
  created_at?: string;
}

const WELCOME_MESSAGE: ChatMessage = {
  id: 'welcome',
  role: 'assistant',
  text: 'พิมพ์บอกงานที่ทำวันนี้เพื่อบันทึกทันที (รองรับหลายงานในข้อความเดียว) หรือพิมพ์ถามสรุปย้อนหลัง เช่น "สรุปงาน SCMS ย้อนหลัง 3 เดือน" ได้เลยครับ',
};

function formatChatTime(iso?: string) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('th-TH', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface AiChatPanelProps {
  onWorkLogged: () => void;
  onEditItem: (item: WorkItem) => void;
  onUndoDeleteItem: (itemId: number) => Promise<void>;
  onCloseMobile?: () => void;
  isActiveMobile?: boolean;
}

export const AiChatPanel: React.FC<AiChatPanelProps> = ({
  onWorkLogged,
  onEditItem,
  onUndoDeleteItem,
  onCloseMobile,
  isActiveMobile = false,
}) => {
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [deletedIds, setDeletedIds] = useState<Set<number>>(new Set());
  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME_MESSAGE]);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getChatHistory()
      .then((res) => {
        if (!active) return;
        if (res.items && res.items.length > 0) {
          setMessages(
            res.items.map((m) => ({
              id: `h-${m.id}`,
              role: m.role,
              text: m.text,
              data: m.data ?? undefined,
              error: m.error,
              created_at: m.created_at,
            }))
          );
        } else {
          setMessages([WELCOME_MESSAGE]);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingHistory(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  useEffect(() => {
    if (!isActiveMobile) return;
    requestAnimationFrame(() => {
      bottomRef.current?.scrollIntoView({ behavior: 'auto' });
    });
  }, [isActiveMobile]);

  const handleClearHistory = async () => {
    if (!window.confirm('ต้องการล้างประวัติแชตทั้งหมดใช่หรือไม่?')) return;
    await api.clearChatHistory();
    setMessages([WELCOME_MESSAGE]);
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || sending) return;

    const nowIso = new Date().toISOString();
    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: 'user', text, created_at: nowIso };
    setMessages((prev) => [...prev.filter((m) => m.id !== 'welcome'), userMsg]);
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
          created_at: new Date().toISOString(),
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
          created_at: new Date().toISOString(),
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
    <div className="fixed inset-0 z-50 bg-white flex flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] lg:static lg:inset-auto lg:z-auto lg:border lg:border-slate-200 lg:rounded-xl lg:shadow-sm lg:h-[calc(100dvh-6rem)] lg:pt-0 lg:pb-0">
      <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="กลับ"
              className="lg:hidden inline-flex items-center gap-1 -ml-1.5 mr-0.5 px-2 py-1.5 rounded-lg text-slate-700 hover:bg-slate-100 text-xs font-medium shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>กลับ</span>
            </button>
          )}
          <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
            <Bot className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 truncate">AI Worklog Assistant</h2>
            <p className="text-[11px] text-slate-500 truncate">ถามสรุปย้อนหลัง &bull; พิมพ์บันทึกงานอัตโนมัติ</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {messages.some((m) => m.id !== 'welcome') && (
            <button
              type="button"
              onClick={handleClearHistory}
              title="ล้างประวัติแชต"
              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
          <Sparkles className="w-4 h-4 text-indigo-400" />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {loadingHistory && (
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-3.5 h-3.5 animate-spin" /> กำลังโหลดประวัติแชต...
          </div>
        )}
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
            <div className="mt-0.5 px-1 flex flex-wrap items-center gap-1.5">
              {m.created_at && (
                <span className="text-[10px] text-slate-400">
                  {formatChatTime(m.created_at)}
                </span>
              )}
              {m.role === 'assistant' && m.data?.usage && (
                <AiUsageBadge usage={m.data.usage} />
              )}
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
        <div ref={bottomRef} />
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
