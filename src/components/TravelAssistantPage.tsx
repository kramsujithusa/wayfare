import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Send } from 'lucide-react';
import { retrieveRelevantKnowledgeChunks } from '../services/knowledgeBaseService';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  sources?: string[];
}

export default function TravelAssistantPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: "Hi! I'm your Dubai & Singapore travel assistant. Ask me anything about flights, hostels, transit, neighborhoods, or itineraries in Dubai or Singapore—for any other city or country, I'll let you know I don't know.",
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || loading) return;

    const userMessage: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
    };

    const historySnapshot = messages
      .filter((m) => m.id !== 'welcome')
      .slice(-6)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userMessage]);
    setInput('');
    setLoading(true);

    try {
      const retrievedChunks = await retrieveRelevantKnowledgeChunks(trimmed);
      const response = await fetch('/api/rag/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed,
          history: historySnapshot,
          retrievedChunks: retrievedChunks.map((c) => ({
            docTitle: c.docTitle,
            sectionTitle: c.sectionTitle,
            destinationTag: c.destinationTag,
            text: c.text,
          })),
        }),
      });

      const payload = (await response.json()) as {
        answer?: string;
        error?: string;
      };

      if (!response.ok || !payload.answer) {
        throw new Error(
          payload.error || 'Unable to reach the travel assistant right now.'
        );
      }

      const isRefusal = payload.answer
        .toLowerCase()
        .startsWith("i don't know");

      const uniqueSources = isRefusal
        ? []
        : Array.from(
            new Set(
              retrievedChunks
                .filter((c) => c.score > 0.32)
                .map((c) => c.docTitle)
                .filter(Boolean)
            )
          );

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: payload.answer!,
          sources: uniqueSources.length > 0 ? uniqueSources : undefined,
        },
      ]);
    } catch (error) {
      const errText =
        error instanceof Error
          ? error.message
          : 'Unable to reach the travel assistant right now.';
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: `Error: ${errText}`,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <section
      aria-label="Travel assistant chatbot"
      className="min-h-[calc(100vh-4rem)] bg-slate-50 flex items-center justify-center px-4 py-8"
    >
      <div className="w-full max-w-3xl h-[36rem] bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden">
        <div className="flex-1 p-5 sm:p-6 space-y-4 overflow-y-auto">
          {messages.map((message) => (
            <div
              key={message.id}
              className={`flex ${
                message.role === 'user' ? 'justify-end' : 'justify-start'
              }`}
            >
              <div
                className={`max-w-[82%] px-4 py-2.5 rounded-xl text-sm leading-relaxed whitespace-pre-wrap ${
                  message.role === 'user'
                    ? 'bg-sky-700 text-white'
                    : 'bg-slate-100 text-slate-900'
                }`}
              >
                <p>{message.text}</p>
                {message.sources && message.sources.length > 0 && (
                  <p className="mt-2 pt-2 border-t border-slate-200/80 text-xs text-slate-500">
                    Sources: {message.sources.join(' · ')}
                  </p>
                )}
              </div>
            </div>
          ))}

          {loading && (
            <div className="flex justify-start">
              <div className="px-4 py-2.5 rounded-xl text-sm bg-slate-100 text-slate-500">
                Searching Dubai &amp; Singapore knowledge base...
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        <form
          onSubmit={handleSubmit}
          className="p-4 border-t border-slate-200 bg-white flex items-center gap-3"
        >
          <label htmlFor="chatbot-input" className="sr-only">
            Message the travel assistant
          </label>
          <input
            id="chatbot-input"
            type="text"
            value={input}
            disabled={loading}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about Dubai or Singapore travel..."
            className="flex-1 px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/20 disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={!input.trim() || loading}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors duration-150 shrink-0 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-700"
          >
            <Send className="w-4 h-4" />
            <span>Send</span>
          </button>
        </form>
      </div>
    </section>
  );
}
