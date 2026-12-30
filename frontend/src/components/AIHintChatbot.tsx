import {
  PanelRightClose,
  PanelRightOpen,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { SupportedLanguage } from '../types/weeklyLab';

export interface HintMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
}

export interface HintRequestPayload {
  questionId: number;
  questionTitle: string;
  language: SupportedLanguage;
  message: string;
  history: HintMessage[];
}

export interface AIHintChatbotProps {
  questionId: number;
  questionTitle: string;
  language: SupportedLanguage;
  /**
   * Future integration hook: pass an async function calling the backend
   * hint-generation service to replace the local placeholder responses.
   */
  onRequestHint?: (payload: HintRequestPayload) => Promise<string>;
  /** The chat stays mounted while minimized, so its messages are kept. */
  isMinimized: boolean;
  onMinimizedChange: (isMinimized: boolean) => void;
}

const WELCOME_MESSAGE =
  'Hi! Need help with this problem? I can guide you with hints without giving away the complete solution.';

const STARTER_PROMPTS = [
  'Where should I start?',
  'What edge cases should I check?',
  'How should I structure my logic?',
];

const createMessageId = (): string =>
  `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const formatTime = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
};

const createWelcomeMessage = (): HintMessage => ({
  id: 'welcome',
  role: 'assistant',
  content: WELCOME_MESSAGE,
  timestamp: new Date().toISOString(),
});

const LANGUAGE_LABELS: Record<SupportedLanguage, string> = {
  python: 'Python',
  java: 'Java',
  cpp: 'C++',
};

/**
 * Local placeholder hint generator for frontend-only phase.
 * Never calls any external AI API.
 */
const buildMockHint = (
  userMessage: string,
  questionTitle: string,
  language: SupportedLanguage,
  turnCount: number
): string => {
  const normalized = userMessage.toLowerCase();
  const langLabel = LANGUAGE_LABELS[language];

  if (
    normalized.includes('edge') ||
    normalized.includes('corner') ||
    normalized.includes('fail') ||
    normalized.includes('wrong')
  ) {
    return (
      `Good instinct checking edge cases for "${questionTitle}".\n\n` +
      `Try testing:\n` +
      `- Smallest valid input (empty, 0, or 1 element)\n` +
      `- Boundary values mentioned in the constraints\n` +
      `- Duplicate or unexpected ordering in the input\n\n` +
      `Run one of those cases in Program Input and trace your variables step by step.`
    );
  }

  if (
    normalized.includes('start') ||
    normalized.includes('begin') ||
    normalized.includes('approach') ||
    normalized.includes('hint')
  ) {
    return (
      `Start by breaking "${questionTitle}" into three small steps:\n\n` +
      `1. Read the input matching the Input Format exactly.\n` +
      `2. Write down the transformation rule using the sample input by hand.\n` +
      `3. Print the result matching the Output Format (watch spacing and newlines).\n\n` +
      `What is the first step you're working on in ${langLabel}?`
    );
  }

  if (
    normalized.includes('complexity') ||
    normalized.includes('time') ||
    normalized.includes('slow') ||
    normalized.includes('optimize')
  ) {
    return (
      `To reason about efficiency, check the largest values in the Constraints section:\n\n` +
      `- Count how many times your loops or recursive calls run.\n` +
      `- Look for repeated work that can be stored in a variable, map, or prefix.\n\n` +
      `Think about what data structure in ${langLabel} lets you do the lookup faster.`
    );
  }

  if (
    normalized.includes('error') ||
    normalized.includes('bug') ||
    normalized.includes('syntax') ||
    normalized.includes('output')
  ) {
    return (
      `When debugging in ${langLabel}:\n\n` +
      `- Read the first error line in the Output panel carefully (line numbers point close to the cause).\n` +
      `- Compare your output character-by-character with the Sample Output.\n` +
      `- Check types, loop bounds, and input parsing.\n\n` +
      `Share which part behaves differently from what you expect and I can give a focused hint.`
    );
  }

  if (normalized.includes('structure') || normalized.includes('logic')) {
    return (
      `A clean way to organize your ${langLabel} solution:\n\n` +
      `1. Parse input into clearly named variables.\n` +
      `2. Isolate the core logic (a helper function can make it easier to trace).\n` +
      `3. Format and print the final output.\n\n` +
      `Try sketching the pseudocode for step 2 before writing the full code.`
    );
  }

  const followUps = [
    `Try tracing the sample input line by line on paper for "${questionTitle}". Compare what each variable holds after every step against the expected Sample Output.\n\n(Preview mode: mock hint — live AI assistance will be connected in a later phase.)`,
    `Before changing your whole approach, isolate one small sub-problem in ${langLabel} and verify it with Program Input.\n\nWhat part of your current logic feels uncertain?`,
  ];

  return followUps[turnCount % followUps.length];
};

export const AIHintChatbot: React.FC<AIHintChatbotProps> = ({
  questionId,
  questionTitle,
  language,
  onRequestHint,
  isMinimized,
  onMinimizedChange,
}) => {
  const [messagesByQuestion, setMessagesByQuestion] = useState<
    Record<number, HintMessage[]>
  >({});
  const [draft, setDraft] = useState('');
  const [isResponding, setIsResponding] = useState(false);

  const messagesRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const timerRef = useRef<number | null>(null);

  const messages = messagesByQuestion[questionId] ?? [createWelcomeMessage()];
  const hasUserMessages = messages.some((m) => m.role === 'user');
  const canSend = draft.trim().length > 0 && !isResponding;

  useEffect(() => {
    // Only the chat scrolls. scrollIntoView would also move the page on a phone.
    const box = messagesRef.current;
    box?.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
  }, [messages.length, isResponding, questionId, isMinimized]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const appendMessage = (targetQuestionId: number, msg: HintMessage) => {
    setMessagesByQuestion((prev) => {
      const existing = prev[targetQuestionId] ?? [createWelcomeMessage()];
      return {
        ...prev,
        [targetQuestionId]: [...existing, msg],
      };
    });
  };

  const sendMessage = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || isResponding) return;

    const targetQuestionId = questionId;
    const currentHistory = messagesByQuestion[targetQuestionId] ?? [
      createWelcomeMessage(),
    ];
    const userMessage: HintMessage = {
      id: createMessageId(),
      role: 'user',
      content: text,
      timestamp: new Date().toISOString(),
    };

    appendMessage(targetQuestionId, userMessage);
    setDraft('');
    setIsResponding(true);

    if (onRequestHint) {
      try {
        const reply = await onRequestHint({
          questionId: targetQuestionId,
          questionTitle,
          language,
          message: text,
          history: [...currentHistory, userMessage],
        });
        appendMessage(targetQuestionId, {
          id: createMessageId(),
          role: 'assistant',
          content: reply,
          timestamp: new Date().toISOString(),
        });
      } catch {
        appendMessage(targetQuestionId, {
          id: createMessageId(),
          role: 'assistant',
          content:
            'Sorry, I could not generate a hint right now. Please try again.',
          timestamp: new Date().toISOString(),
        });
      } finally {
        setIsResponding(false);
      }
      return;
    }

    // Local mock response delay for realistic UI feedback (no network calls).
    const userTurnCount = currentHistory.filter((m) => m.role === 'user').length;
    timerRef.current = window.setTimeout(() => {
      const mockReply = buildMockHint(
        text,
        questionTitle,
        language,
        userTurnCount
      );
      appendMessage(targetQuestionId, {
        id: createMessageId(),
        role: 'assistant',
        content: mockReply,
        timestamp: new Date().toISOString(),
      });
      setIsResponding(false);
      timerRef.current = null;
    }, 350);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage(draft);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (canSend) {
        void sendMessage(draft);
      }
    }
  };

  const handleClearChat = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setIsResponding(false);
    setMessagesByQuestion((prev) => ({
      ...prev,
      [questionId]: [createWelcomeMessage()],
    }));
    textareaRef.current?.focus();
  };

  if (isMinimized) {
    return (
      <aside
        className="ws-panel ws-panel-right ws-panel-strip"
        aria-label="AI Hint Assistant (minimized)"
      >
        <button
          type="button"
          className="ws-strip-btn"
          onClick={() => onMinimizedChange(false)}
          title="Expand AI Assistant"
          aria-label="Expand AI Assistant"
        >
          <PanelRightOpen size={16} />
        </button>
        <button
          type="button"
          className="ws-strip-btn"
          onClick={() => onMinimizedChange(false)}
        >
          <Sparkles size={14} aria-hidden="true" />
          <span>AI Assistant</span>
        </button>
      </aside>
    );
  }

  return (
    <aside className="ws-panel ws-panel-right" aria-label="AI Hint Assistant">
      {/* Header */}
      <div className="ws-panel-header ws-chat-header">
        <div className="ws-chat-title-group">
          <span className="ws-ai-icon" aria-hidden="true">
            <Sparkles size={14} />
          </span>
          <div className="ws-chat-title-meta">
            <span className="ws-panel-title">AI Assistant</span>
            <span className="ws-chat-status">
              <span className="ws-status-dot" aria-hidden="true" />
              <span>{onRequestHint ? 'Ready' : 'Hint preview'}</span>
            </span>
          </div>
        </div>

        <div className="ws-header-actions">
          <button
            type="button"
            className="ws-icon-action ws-clear-btn"
            onClick={handleClearChat}
            title="Clear chat"
            aria-label="Clear chat"
            disabled={!hasUserMessages && !isResponding}
          >
            <Trash2 size={13} />
            <span>Clear</span>
          </button>
          <button
            type="button"
            className="ws-icon-action"
            onClick={() => onMinimizedChange(true)}
            title="Minimize AI Assistant"
            aria-label="Minimize AI Assistant"
          >
            <PanelRightClose size={15} />
          </button>
        </div>
      </div>

      {/* Scrollable chat body */}
      <div
        ref={messagesRef}
        className="ws-panel-scroll ws-chat-messages"
        role="log"
        aria-live="polite"
        aria-label="Chat messages"
      >
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`ws-msg-row ${msg.role === 'user' ? 'is-user' : 'is-assistant'}`}
          >
            {msg.role === 'assistant' && (
              <span className="ws-msg-avatar" aria-hidden="true">
                <Sparkles size={11} />
              </span>
            )}
            <div className="ws-msg-group">
              <div
                className={`ws-msg-bubble ${msg.role === 'user' ? 'ws-msg-user' : 'ws-msg-assistant'}`}
              >
                {msg.content}
              </div>
              {msg.id !== 'welcome' && (
                <span className="ws-msg-time">{formatTime(msg.timestamp)}</span>
              )}
            </div>
          </div>
        ))}

        {!hasUserMessages && (
          <div className="ws-quick-prompts">
            <span className="ws-quick-prompts-label">Try asking</span>
            {STARTER_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                className="ws-prompt-chip"
                onClick={() => void sendMessage(prompt)}
                disabled={isResponding}
              >
                {prompt}
              </button>
            ))}
          </div>
        )}

        {isResponding && (
          <div className="ws-msg-row is-assistant">
            <span className="ws-msg-avatar" aria-hidden="true">
              <Sparkles size={11} />
            </span>
            <div className="ws-msg-bubble ws-msg-assistant ws-msg-typing">
              Thinking of a hint...
            </div>
          </div>
        )}

      </div>

      {/* Input area */}
      <form className="ws-chat-input-area" onSubmit={handleSubmit}>
        <div className="ws-chat-composer">
          <textarea
            ref={textareaRef}
            className="ws-chat-textarea"
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask for a hint about this problem..."
            aria-label="Ask AI Assistant for a hint"
          />
          <button
            type="submit"
            className="btn btn-primary btn-sm ws-send-btn"
            disabled={!canSend}
            aria-label="Send message"
          >
            <Send size={13} />
            <span>Send</span>
          </button>
        </div>
        <div className="ws-chat-hint-bar">
          <span>Enter to send &middot; Shift + Enter for new line</span>
        </div>
      </form>
    </aside>
  );
};
