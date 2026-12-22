import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import { ApiError, request } from "../api/client";
import { useAuth } from "../context/AuthContext";
import type {
  PlannerChatResponse,
  PlannerChatState,
  PlannerMessage,
  PlannerMode,
} from "../types/api";

const MarkdownMessage = lazy(() =>
  import("../components/MarkdownMessage").then((module) => ({
    default: module.MarkdownMessage,
  }))
);

const introMessage =
  "Ask me to help plan any trip. Switch between Safe mode for risk-aware advice and General mode for broader itinerary help.";

const DEMO_CHAT_KEY = "saferoute-planner-demo-chat";

function freshMessages(): PlannerMessage[] {
  return [{ role: "assistant", content: introMessage }];
}

function limitNotice(chat: PlannerChatState): string {
  const followups = chat.follow_ups_limit;
  return `MVP limit reached: SafeRoute planner usage is extremely limited during MVP — each account can have 1 chat with ${followups} follow-up question${
    followups === 1 ? "" : "s"
  } right now. Your chat history is saved.`;
}

function localPlannerFallback(mode: PlannerMode, destinationContext: string, prompt: string): string {
  if (mode === "SAFE") {
    return `Here is a safety-first starting point${
      destinationContext ? ` for ${destinationContext}` : ""
    }: arrive in daylight if possible, book your first transfer in advance, keep offline maps and emergency contacts ready, avoid isolated areas until you understand the local layout, and verify transport or stay details from official sources. Your question was: ${prompt}`;
  }
  return `Here is a general planning starting point${
    destinationContext ? ` for ${destinationContext}` : ""
  }: decide your trip pace, shortlist must-do activities, estimate a daily budget, group nearby places by day, and leave buffer time for transport and rest. Your question was: ${prompt}`;
}

export function PlannerScreen() {
  const { isDemoSession } = useAuth();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [mode, setMode] = useState<PlannerMode>("SAFE");
  const [tripBrief, setTripBrief] = useState("");
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<PlannerMessage[]>(freshMessages);
  const [chat, setChat] = useState<PlannerChatState | null>(null);
  const [loading, setLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [plannerStatus, setPlannerStatus] = useState<string | null>(null);
  const [setupExpanded, setSetupExpanded] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [chatNotice, setChatNotice] = useState<string | null>(null);

  const hasConversation = useMemo(
    () => messages.some((message) => message.role === "user"),
    [messages]
  );

  const applyChatState = useCallback((state: PlannerChatState) => {
    setChat(state);
    setMode(state.mode);
    setTripBrief(state.destination_context ?? "");
    setMessages(state.messages.map((message) => ({ role: message.role, content: message.content })));
    setSetupExpanded(false);
    setChatNotice(state.can_follow_up ? null : limitNotice(state));
  }, []);

  const loadChat = useCallback(async () => {
    setHistoryLoading(true);
    if (isDemoSession) {
      try {
        const raw = window.localStorage.getItem(DEMO_CHAT_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as PlannerChatState;
          if (
            parsed &&
            Array.isArray(parsed.messages) &&
            parsed.messages.some((message) => message.role === "user")
          ) {
            applyChatState(parsed);
          }
        }
      } catch {
        window.localStorage.removeItem(DEMO_CHAT_KEY);
      }
      setHistoryLoading(false);
      return;
    }

    try {
      const data = await request<PlannerChatState | null>("/planner/chat", { auth: true });
      if (data) {
        applyChatState(data);
      } else {
        setChat(null);
        setMessages(freshMessages());
        setSetupExpanded(true);
        setChatNotice(null);
      }
    } catch {
      // Keep the planner usable with local fallback if saved history cannot be loaded.
    } finally {
      setHistoryLoading(false);
    }
  }, [applyChatState, isDemoSession]);

  useEffect(() => {
    void loadChat();
  }, [loadChat]);

  useEffect(() => {
    if (!hasConversation && !loading && !plannerStatus && !chatNotice) {
      return;
    }
    const timeout = window.setTimeout(() => {
      const node = scrollRef.current;
      if (node) {
        node.scrollTo({ top: node.scrollHeight, behavior: "smooth" });
      }
    }, 80);
    return () => window.clearTimeout(timeout);
  }, [chatNotice, hasConversation, loading, messages, plannerStatus]);

  function buildPromptFromBrief(brief: string, modeOverride?: PlannerMode) {
    const activeMode = modeOverride ?? mode;
    if (activeMode === "SAFE") {
      return `Plan a safe trip using this trip brief: ${brief}. Make the answer detailed, structured, and highly practical, not short. The answer should clearly cover the best areas to stay, safe stay recommendations or hotel categories, a day-wise itinerary that matches the requested number of days, non-negotiable safety rules, a reality check, and pro tips.`;
    }
    return `Plan a general trip using this trip brief: ${brief}. Make the answer detailed and well-structured, not short. The answer should clearly cover the best areas to stay, a day-wise itinerary that matches the requested number of days, transport tips, local experiences, budget guidance, and pro tips.`;
  }

  async function sendPrompt(promptOverride?: string, isNewChat = false) {
    if (loading || historyLoading) {
      return;
    }

    const activePrompt = promptOverride ?? draft;
    const trimmedPrompt = activePrompt.trim();
    const trimmedBrief = tripBrief.trim();
    const activeMode = chat?.mode ?? mode;
    const userText = trimmedPrompt || (trimmedBrief ? buildPromptFromBrief(trimmedBrief, activeMode) : "");
    if (!userText) {
      setError(
        "Describe the place and trip length, for example: Varanasi for 3 days, solo female traveler."
      );
      return;
    }

    if (chat && isNewChat) {
      setChatNotice(limitNotice(chat));
      return;
    }
    if (chat && !isNewChat && !chat.can_follow_up) {
      setChatNotice(limitNotice(chat));
      return;
    }

    const destinationContext = chat?.destination_context ?? (trimmedBrief || null);
    const previousMessages = messages;
    const previousSetupExpanded = setupExpanded;
    const nextMessages: PlannerMessage[] = [...messages, { role: "user", content: userText }];
    setMessages(nextMessages);
    setDraft("");
    setError(null);
    setChatNotice(null);
    setLoading(true);
    setPlannerStatus(null);
    setSetupExpanded(false);

    if (isDemoSession) {
      const reply = localPlannerFallback(activeMode, destinationContext ?? "", userText);
      const now = new Date().toISOString();
      const priorMessages = chat?.messages ?? [];
      const allMessages = [
        ...priorMessages,
        { id: `demo-user-${Date.now()}`, role: "user" as const, content: userText, created_at: now },
        {
          id: `demo-assistant-${Date.now() + 1}`,
          role: "assistant" as const,
          content: reply,
          created_at: now,
        },
      ];
      const userCount = allMessages.filter((message) => message.role === "user").length;
      const used = Math.max(0, userCount - 1);
      const nextChat: PlannerChatState = {
        chat_id: chat?.chat_id ?? "demo-chat",
        mode: activeMode,
        destination_context: destinationContext,
        messages: allMessages,
        follow_ups_used: used,
        follow_ups_limit: 1,
        can_follow_up: used < 1,
        created_at: chat?.created_at ?? now,
        updated_at: now,
      };
      try {
        window.localStorage.setItem(DEMO_CHAT_KEY, JSON.stringify(nextChat));
      } catch {
        // Ignore storage errors (private mode); the demo chat still works for this visit.
      }
      setChat(nextChat);
      setMode(nextChat.mode);
      setTripBrief(nextChat.destination_context ?? "");
      setMessages(nextChat.messages.map((message) => ({ role: message.role, content: message.content })));
      setChatNotice(nextChat.can_follow_up ? null : limitNotice(nextChat));
      setLoading(false);
      return;
    }

    try {
      const data = await request<PlannerChatResponse>("/planner/chat", {
        method: "POST",
        timeoutMs: 90000,
        body: {
          mode: activeMode,
          destination_context: destinationContext,
          new_chat: isNewChat,
          messages: nextMessages
            .filter(
              (message, index) =>
                !(index === 0 && message.role === "assistant" && message.content === introMessage)
            )
            .map((message) => ({ role: message.role, content: message.content })),
        },
      });

      if (data.fallback_used) {
        console.warn("Planner fallback response used.", data.diagnostic);
        setPlannerStatus(
          "The AI planner is temporarily unavailable. Showing a basic starting point instead."
        );
      } else {
        setPlannerStatus(null);
      }

      if (data.chat) {
        applyChatState(data.chat);
      } else {
        setMessages([...nextMessages, { role: "assistant", content: data.reply }]);
      }
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === "http") {
        setMessages(previousMessages);
        setDraft(activePrompt);
        setSetupExpanded(previousSetupExpanded);
        if (caught.status === 429 && !isNewChat) {
          try {
            const latest = await request<PlannerChatState | null>("/planner/chat", { auth: true });
            if (latest) {
              applyChatState(latest);
            }
          } catch {
            // Keep the server's limit message even if refresh fails.
          }
        }
        setChatNotice(caught.message);
      } else {
        const message =
          caught instanceof ApiError
            ? caught.code === "timeout"
              ? "The planner took too long to respond. Please try again."
              : caught.code === "network"
                ? "Could not connect. Please check your internet connection and try again."
                : "The AI planner is temporarily unavailable. Showing a basic starting point instead."
            : "Could not connect. Please try again.";
        setPlannerStatus(message);
        setMessages([
          ...nextMessages,
          {
            role: "assistant",
            content: localPlannerFallback(activeMode, destinationContext ?? "", userText),
          },
        ]);
      }
    } finally {
      setLoading(false);
    }
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void sendPrompt();
    }
  }

  function handleBriefSubmit(event: FormEvent) {
    event.preventDefault();
    void sendPrompt(undefined, true);
  }

  return (
    <div className="screen planner-screen">
      <div className="planner-messages" ref={scrollRef}>
        {historyLoading ? (
          <div className="bubble assistant-bubble">
            <p className="bubble-label assistant-label">Planner</p>
            <p className="bubble-text">Loading your saved planner chat...</p>
          </div>
        ) : !hasConversation || setupExpanded ? (
          <form className="planner-setup" onSubmit={handleBriefSubmit}>
            <section className="hero hero-green">
              <p className="hero-eyebrow">Trip planner</p>
              <h1 className="hero-title">Plan a trip like a conversation.</h1>
              <p className="hero-subtitle">
                Tell me where you want to go and for how many days. I will build the first plan, and
                then you can keep chatting with follow-up questions.
              </p>
            </section>

            <div className="chip-row" role="group" aria-label="Planner mode">
              {(["SAFE", "GENERAL"] as PlannerMode[]).map((item) => (
                <button
                  key={item}
                  type="button"
                  className={`chip ${mode === item ? "chip-selected" : ""}`}
                  aria-pressed={mode === item}
                  onClick={() => setMode(item)}
                >
                  {item === "SAFE" ? "Safe" : "General"}
                </button>
              ))}
            </div>

            <textarea
              className="textarea trip-brief-input"
              value={tripBrief}
              onChange={(event) => setTripBrief(event.target.value)}
              placeholder="Example: Varanasi for 3 days, solo female traveler. I want a calm, safe trip with ghat visits and good stay options."
              aria-label="Trip brief"
            />
            <p className="helper-text">
              Include the destination, number of days, who is traveling, and anything important like
              budget, safety, food, nightlife, temples, or transport preferences.
            </p>
            {error ? (
              <p className="error-text" role="alert">
                {error}
              </p>
            ) : null}
            <button type="submit" className="button button-primary" disabled={loading}>
              {loading ? "Starting..." : "Start Planning"}
            </button>
          </form>
        ) : (
          <div className="compact-setup">
            <div>
              <p className="compact-title">{mode === "SAFE" ? "Safe" : "General"} plan</p>
              <p className="compact-meta">{tripBrief}</p>
            </div>
            <button
              type="button"
              className="chip chip-small"
              onClick={() => setSetupExpanded(true)}
            >
              Edit
            </button>
          </div>
        )}

        {plannerStatus ? (
          <div className="bubble status-card">
            <p>{plannerStatus}</p>
          </div>
        ) : null}

        {!historyLoading
          ? messages.map((message, index) => (
              <div
                key={`${message.role}-${index}`}
                className={`bubble ${message.role === "user" ? "user-bubble" : "assistant-bubble"}`}
              >
                <p
                  className={`bubble-label ${
                    message.role === "user" ? "user-label" : "assistant-label"
                  }`}
                >
                  {message.role === "user"
                    ? "You"
                    : mode === "SAFE"
                      ? "Safe Planner"
                      : "General Planner"}
                </p>
                {message.role === "user" ? (
                  <p className="bubble-text">{message.content}</p>
                ) : (
                  <Suspense fallback={<p className="bubble-text">{message.content}</p>}>
                    <MarkdownMessage content={message.content} />
                  </Suspense>
                )}
              </div>
            ))
          : null}
        {loading ? (
          <div className="bubble assistant-bubble">
            <p className="bubble-label assistant-label">Planner</p>
            <p className="bubble-text">Thinking through your trip...</p>
          </div>
        ) : null}

        {chatNotice ? (
          <div className="bubble status-card" role="status">
            <p>{chatNotice}</p>
          </div>
        ) : null}
      </div>

      {hasConversation && !setupExpanded && (!chat || chat.can_follow_up) ? (
        <div className="composer">
          <textarea
            className="composer-input"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleComposerKeyDown}
            placeholder={
              mode === "SAFE"
                ? "Ask a follow-up about safety, stays, transport, or itinerary"
                : "Ask a follow-up about itinerary, food, transport, or budget"
            }
            aria-label="Follow-up message"
            rows={1}
          />
          <button
            type="button"
            className="button button-dark composer-send"
            onClick={() => void sendPrompt()}
            disabled={loading}
          >
            {loading ? "..." : "Send"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
