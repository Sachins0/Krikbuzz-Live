import { useCallback, useState } from "react";
import type { AskResponseDTO } from "@krikbuzz/shared";
import { Sparkles, Mic, MicOff, Volume2, VolumeX, Send } from "lucide-react";
import { api, ApiClientError } from "../api/client";
import { useVoiceAsk } from "../hooks/useVoiceAsk";

const QUICK_QUESTIONS = [
  "Who is the top scorer?",
  "What is the current run rate?",
  "Who has taken the most wickets?",
  "How many fours and sixes?",
];

interface QAPair {
  question: string;
  response: AskResponseDTO;
}

export function AskTheMatchPanel({ matchId }: { matchId: string }) {
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<QAPair[]>([]);

  const submitQuestion = useCallback(
    async (rawQ: string) => {
      const q = rawQ.trim();
      if (q.length < 2) return;
      setAsking(true);
      setError(null);
      try {
        const response = await api.askMatch(matchId, q);
        setHistory((prev) => [{ question: q, response }, ...prev.slice(0, 7)]);
        setQuestion("");
        return response.answer;
      } catch (err) {
        setError(err instanceof ApiClientError ? err.message : "Could not get an answer.");
        return undefined;
      } finally {
        setAsking(false);
      }
    },
    [matchId],
  );

  const voice = useVoiceAsk((transcript) => {
    setQuestion(transcript);
    void submitQuestion(transcript).then((answer) => {
      if (answer) voice.speak(answer);
    });
  });

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const answer = await submitQuestion(question);
    if (answer) voice.speak(answer);
  };

  return (
    <div className="space-y-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-white">
            <Sparkles className="h-4 w-4 text-sky-400" />
            Ask the Match
          </h3>
          <p className="text-[11px] text-slate-400">
            Grounded strictly in live database stats · Voice supported
          </p>
        </div>

        <button
          type="button"
          onClick={() => voice.setTtsEnabled((v) => !v)}
          aria-label={voice.ttsEnabled ? "Mute spoken answers" : "Read answers aloud"}
          title={voice.ttsEnabled ? "Spoken answers ON" : "Read answers aloud"}
          className={`rounded-lg border p-1.5 transition ${
            voice.ttsEnabled
              ? "border-sky-400/50 bg-sky-500/20 text-sky-200"
              : "border-line bg-card text-slate-400 hover:text-slate-200"
          }`}
        >
          {voice.ttsEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
        </button>
      </div>

      {/* Quick chips */}
      <div className="flex flex-wrap gap-1.5">
        {QUICK_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={asking}
            onClick={() => void submitQuestion(q)}
            className="rounded-full border border-line bg-slate-950/50 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-sky-400/50 hover:text-sky-200 disabled:opacity-50"
          >
            {q}
          </button>
        ))}
      </div>

      <form onSubmit={handleFormSubmit} className="flex items-center gap-2">
        <label htmlFor="ask-input" className="sr-only">
          Ask a question about this match
        </label>
        <input
          id="ask-input"
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={400}
          placeholder="Ask about score, top scorer, run rate…"
          className="min-w-0 flex-1 rounded-xl border border-line bg-slate-950/60 px-3 py-2 text-xs text-white placeholder:text-slate-500"
        />

        <button
          type="button"
          onClick={voice.toggleListening}
          aria-label={voice.listening ? "Stop voice input" : "Ask by voice"}
          title={
            voice.supported
              ? voice.listening
                ? "Listening… click to stop"
                : "Ask by voice (Web Speech API)"
              : "Voice input unsupported in this browser"
          }
          className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition ${
            voice.listening
              ? "animate-pulse border-rose-400 bg-rose-500 text-white"
              : voice.supported
                ? "border-line bg-card text-sky-300 hover:bg-card-elevated"
                : "border-line bg-slate-900 text-slate-600"
          }`}
        >
          {voice.listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        </button>

        <button
          type="submit"
          disabled={asking || question.trim().length < 2}
          aria-label="Submit question"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500 text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>

      {voice.listening && (
        <p className="text-[11px] font-medium text-sky-300">
          Listening… {voice.interimText ? `"${voice.interimText}"` : "speak your question now."}
        </p>
      )}
      {voice.error && <p className="text-[11px] text-amber-300">{voice.error}</p>}
      {error && (
        <p role="alert" className="text-[11px] text-rose-300">
          {error}
        </p>
      )}

      {asking && (
        <div className="h-14 animate-pulse rounded-xl bg-slate-800/60" aria-label="Thinking" />
      )}

      {history.length === 0 && !asking ? (
        <p className="rounded-xl border border-dashed border-line p-4 text-center text-[11px] text-slate-500">
          Try a question above or tap the microphone to ask by voice. Off-topic questions are politely refused.
        </p>
      ) : (
        <ul className="space-y-2.5">
          {history.map((item, idx) => (
            <li
              key={`${item.question}-${idx}`}
              className="rounded-xl border border-line/80 bg-slate-950/45 p-3 text-xs"
            >
              <p className="font-semibold text-sky-300">{item.question}</p>
              <p className="mt-1 leading-relaxed text-slate-100">{item.response.answer}</p>
              <div className="mt-1.5 flex items-center gap-2 text-[10px] text-slate-500">
                <span
                  className={`rounded px-1.5 py-0.5 font-bold uppercase ${
                    item.response.mode === "llm"
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "bg-slate-800 text-slate-400"
                  }`}
                >
                  {item.response.mode === "llm" ? "AI Grounded" : "DB Answer"}
                </span>
                <span>{item.response.sources.join(", ")}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
