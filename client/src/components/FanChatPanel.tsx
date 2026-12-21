import { useEffect, useRef, useState } from "react";
import type { ChatMessageDTO, UserDTO } from "@krikbuzz/shared";
import { MessageSquare, Send, ShieldAlert } from "lucide-react";
import { api, ApiClientError } from "../api/client";

export function FanChatPanel({
  matchId,
  messages,
  user,
  onMessageSent,
  onOpenAuth,
}: {
  matchId: string;
  messages: ChatMessageDTO[];
  user: UserDTO | null;
  onMessageSent: (msg: ChatMessageDTO) => void;
  onOpenAuth: () => void;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<"moderation" | "rate" | "general">("general");
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages.length]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onOpenAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;

    setSending(true);
    setError(null);
    try {
      const res = await api.postChat(matchId, trimmed);
      onMessageSent(res.message);
      setText("");
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.status === 422) {
          setErrorKind("moderation");
        } else if (err.status === 429) {
          setErrorKind("rate");
        } else {
          setErrorKind("general");
        }
        setError(err.message);
      } else {
        setErrorKind("general");
        setError("Failed to send message.");
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex h-[460px] flex-col">
      <div className="flex items-center justify-between border-b border-line/70 px-4 py-3">
        <div className="flex items-center gap-1.5">
          <MessageSquare className="h-4 w-4 text-emerald-400" />
          <h3 className="text-sm font-bold text-white">Fan Chat</h3>
        </div>
        <span className="text-[10px] text-slate-400">5 msgs / 10s · AI moderated</span>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3" aria-live="polite">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <MessageSquare className="mb-2 h-7 w-7 text-slate-600" />
            <p className="text-xs font-medium text-slate-400">No messages yet</p>
            <p className="mt-1 text-[11px] text-slate-500">Cheer your team respectfully!</p>
          </div>
        ) : (
          <ul className="space-y-2.5">
            {messages.map((m) => {
              const isMine = user?.id === m.userId;
              return (
                <li key={m.id} className={`flex flex-col ${isMine ? "items-end" : "items-start"}`}>
                  <div
                    className={`max-w-[88%] rounded-2xl px-3 py-2 text-xs ${
                      isMine
                        ? "bg-emerald-500/20 text-emerald-50 ring-1 ring-emerald-500/35"
                        : "bg-slate-900/80 text-slate-200 ring-1 ring-line"
                    }`}
                  >
                    <div className="mb-0.5 flex items-center gap-2 text-[10px]">
                      <span className="font-bold text-emerald-300">{m.userName}</span>
                      <span className="text-slate-500">
                        {new Date(m.createdAt).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                    {/* Plain text JSX rendering guarantees XSS safety */}
                    <p className="whitespace-pre-wrap break-words leading-relaxed">{m.text}</p>
                  </div>
                </li>
              );
            })}
            <div ref={bottomRef} />
          </ul>
        )}
      </div>

      <div className="border-t border-line/70 p-3">
        {error && (
          <div
            role="alert"
            className={`mb-2 flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
              errorKind === "moderation"
                ? "border-rose-500/40 bg-rose-500/15 text-rose-200"
                : "border-amber-500/40 bg-amber-500/15 text-amber-200"
            }`}
          >
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {user ? (
          <form onSubmit={handleSubmit} className="flex items-center gap-2">
            <label htmlFor="chat-input" className="sr-only">
              Chat message
            </label>
            <input
              id="chat-input"
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={500}
              placeholder="Say something about the match…"
              className="min-w-0 flex-1 rounded-xl border border-line bg-slate-950/60 px-3 py-2 text-xs text-white placeholder:text-slate-500"
            />
            <button
              type="submit"
              disabled={sending || !text.trim()}
              aria-label="Send chat message"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            className="w-full rounded-xl border border-emerald-500/40 bg-emerald-500/10 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20"
          >
            Sign in to join fan chat
          </button>
        )}
      </div>
    </div>
  );
}
