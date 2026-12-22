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

import { ApiError, request, streamRequest } from "../api/client";
import { useAuth } from "../context/AuthContext";
import type {
  PlannerChatResponse,
  PlannerChatState,
  PlannerChatSummary,
  PlannerLimits,
  PlannerMessage,
  PlannerMode,
  PlannerStreamEvent,
} from "../types/api";

const MarkdownMessage = lazy(() =>
  import("../components/MarkdownMessage").then((module) => ({
    default: module.MarkdownMessage,
  }))
);

const introMessage =
  "Ask me to help plan any trip. Switch between Safe mode for risk-aware advice and General mode for broader itinerary help.";

const DEMO_CHATS_KEY = "saferoute-planner-demo-chats";
const DEMO_LEGACY_CHAT_KEY = "saferoute-planner-demo-chat";
const DEMO_LIMITS: PlannerLimits = { max_chats_per_user: 1, max_followups_per_chat: 1 };

type PlannerView = "list" | "chat" | "new";

function freshMessages(): PlannerMessage[] {
  return [{ role: "assistant", content: introMessage }];
}

function limitNotice(chat: PlannerChatState): string {
  const followups = chat.follow_ups_limit;
  return `Follow-up limit reached: each chat includes ${followups} follow-up question${
    followups === 1 ? "" : "s"
  } right now. Your chat history is saved.`;
}

function isValidChat(value: unknown): value is PlannerChatState {
  if (!value || typeof value !== "object") {
    return false;
  }
  const chat = value as PlannerChatState;
  return (
    typeof chat.chat_id === "string" &&
    Array.isArray(chat.messages) &&
    chat.messages.some((message) => message.role === "user")
  );
}

function stripMarkdown(text: string) {
  return text
    .replace(/[#*_`>]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function summarizeChat(chat: PlannerChatState): PlannerChatSummary {
  const firstUser = chat.messages.find((message) => message.role === "user")?.content ?? "";
  const titleSource = (chat.destination_context || stripMarkdown(firstUser) || "New trip plan").trim();
  const lastMessage = chat.messages[chat.messages.length - 1]?.content ?? "";
  const previewSource = stripMarkdown(lastMessage);
  return {
    chat_id: chat.chat_id,
    mode: chat.mode,
    destination_context: chat.destination_context,
    title: titleSource.length > 60 ? `${titleSource.slice(0, 57).trimEnd()}...` : titleSource,
    preview:
      previewSource.length > 120 ? `${previewSource.slice(0, 117).trimEnd()}...` : previewSource,
    message_count: chat.messages.length,
    created_at: chat.created_at,
    updated_at: chat.updated_at,
  };
}

function sortSummaries(list: PlannerChatSummary[]) {
  return [...list].sort(
    (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
  );
}

function upsertDemoChat(list: PlannerChatState[], chat: PlannerChatState) {
  const exists = list.some((item) => item.chat_id === chat.chat_id);
  const next = exists
    ? list.map((item) => (item.chat_id === chat.chat_id ? chat : item))
    : [chat, ...list];
  return [...next].sort(
    (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
  );
}

function upsertSummary(list: PlannerChatSummary[], chat: PlannerChatState) {
  const summary = summarizeChat(chat);
  const exists = list.some((item) => item.chat_id === summary.chat_id);
  const next = exists
    ? list.map((item) => (item.chat_id === summary.chat_id ? summary : item))
    : [summary, ...list];
  return sortSummaries(next);
}

function loadDemoChats(): PlannerChatState[] {
  const byNewest = (chats: PlannerChatState[]) =>
    [...chats].sort(
      (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
    );

  try {
    const raw = window.localStorage.getItem(DEMO_CHATS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return byNewest(parsed.filter(isValidChat));
      }
    }
    const legacy = window.localStorage.getItem(DEMO_LEGACY_CHAT_KEY);
    if (legacy) {
      const parsed = JSON.parse(legacy) as unknown;
      if (isValidChat(parsed)) {
        const chats = [parsed];
        window.localStorage.setItem(DEMO_CHATS_KEY, JSON.stringify(chats));
        window.localStorage.removeItem(DEMO_LEGACY_CHAT_KEY);
        return chats;
      }
    }
  } catch {
    window.localStorage.removeItem(DEMO_CHATS_KEY);
    window.localStorage.removeItem(DEMO_LEGACY_CHAT_KEY);
  }
  return [];
}

function formatChatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" };
  if (date.getFullYear() !== new Date().getFullYear()) {
    options.year = "numeric";
  }
  return date.toLocaleDateString(undefined, options);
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
  const [view, setView] = useState<PlannerView>("list");
  const [summaries, setSummaries] = useState<PlannerChatSummary[]>([]);
  const [demoChats, setDemoChats] = useState<PlannerChatState[]>([]);
  const [limits, setLimits] = useState<PlannerLimits>({
    max_chats_per_user: 1,
    max_followups_per_chat: 1,
  });
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [mode, setMode] = useState<PlannerMode>("SAFE");
  const [tripBrief, setTripBrief] = useState("");
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<PlannerMessage[]>(freshMessages);
  const [chat, setChat] = useState<PlannerChatState | null>(null);
  const [loading, setLoading] = useState(false);
  const [plannerStatus, setPlannerStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chatNotice, setChatNotice] = useState<string | null>(null);

  const hasConversation = useMemo(
    () => messages.some((message) => message.role === "user"),
    [messages]
  );

  const chatLimitReached = summaries.length >= limits.max_chats_per_user;

  const applyChatState = useCallback((state: PlannerChatState) => {
    setChat(state);
    setMode(state.mode);
    setTripBrief(state.destination_context ?? "");
    setMessages(state.messages.map((message) => ({ role: message.role, content: message.content })));
    setChatNotice(state.can_follow_up ? null : limitNotice(state));
    setError(null);
    setPlannerStatus(null);
    setView("chat");
  }, []);

  const loadChatList = useCallback(
    async (showSpinner = true) => {
      if (showSpinner) {
        setListLoading(true);
      }
      setListError(null);
      if (isDemoSession) {
        const chats = loadDemoChats();
        setDemoChats(chats);
        setSummaries(chats.map(summarizeChat));
        setLimits(DEMO_LIMITS);
        setListLoading(false);
        return;
      }

      try {
        const [data, limitData] = await Promise.all([
          request<PlannerChatSummary[]>("/planner/chats", { auth: true }),
          request<PlannerLimits>("/planner/limits", { auth: true }).catch(() => null),
        ]);
        setSummaries(sortSummaries(Array.isArray(data) ? data : []));
        if (limitData) {
          setLimits(limitData);
        }
      } catch {
        setListError("Could not load your saved chats. Please check your connection and try again.");
      } finally {
        setListLoading(false);
      }
    },
    [isDemoSession]
  );

  useEffect(() => {
    void loadChatList();
  }, [loadChatList]);

  useEffect(() => {
    if (view === "list" || (!hasConversation && !loading && !plannerStatus && !chatNotice)) {
      return;
    }
    const scrollToBottom = (behavior: ScrollBehavior) => {
      const node = scrollRef.current;
      if (node) {
        node.scrollTo({ top: node.scrollHeight, behavior });
      }
    };
    if (loading) {
      scrollToBottom("auto");
      const interval = window.setInterval(() => scrollToBottom("auto"), 250);
      return () => window.clearInterval(interval);
    }
    const timeout = window.setTimeout(() => scrollToBottom("smooth"), 80);
    return () => window.clearTimeout(timeout);
  }, [chatNotice, hasConversation, loading, messages, plannerStatus, view]);

  async function openChat(summary: PlannerChatSummary) {
    if (openingId || loading) {
      return;
    }
    setOpeningId(summary.chat_id);
    setListError(null);
    setError(null);
    setChatNotice(null);
    setPlannerStatus(null);

    if (isDemoSession) {
      const found = demoChats.find((item) => item.chat_id === summary.chat_id);
      if (found) {
        applyChatState(found);
      } else {
        setListError("That chat could not be opened.");
      }
      setOpeningId(null);
      return;
    }

    try {
      const data = await request<PlannerChatState>(
        `/planner/chats/${encodeURIComponent(summary.chat_id)}`,
        { auth: true }
      );
      applyChatState(data);
    } catch {
      setListError("Could not open that chat. Please try again.");
    } finally {
      setOpeningId(null);
    }
  }

  function startNewChat() {
    if (chatLimitReached) {
      return;
    }
    setChat(null);
    setMode("SAFE");
    setTripBrief("");
    setDraft("");
    setMessages(freshMessages());
    setError(null);
    setChatNotice(null);
    setPlannerStatus(null);
    setView("new");
  }

  function showChatList() {
    setView("list");
    setOpeningId(null);
    setError(null);
    setChatNotice(null);
    setPlannerStatus(null);
    void loadChatList(false);
  }

  function buildPromptFromBrief(brief: string, modeOverride?: PlannerMode) {
    const activeMode = modeOverride ?? mode;
    if (activeMode === "SAFE") {
      return `Plan a safe trip using this trip brief: ${brief}. Make the answer detailed, structured, and highly practical, not short. The answer should clearly cover the best areas to stay, safe stay recommendations or hotel categories, a day-wise itinerary that matches the requested number of days, non-negotiable safety rules, a reality check, and pro tips.`;
    }
    return `Plan a general trip using this trip brief: ${brief}. Make the answer detailed and well-structured, not short. The answer should clearly cover the best areas to stay, a day-wise itinerary that matches the requested number of days, transport tips, local experiences, budget guidance, and pro tips.`;
  }

  async function sendPrompt(promptOverride?: string, isNewChat = false) {
    if (loading) {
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

    if (chat && !isNewChat && !chat.can_follow_up) {
      setChatNotice(limitNotice(chat));
      return;
    }

    const destinationContext = chat?.destination_context ?? (trimmedBrief || null);
    const previousMessages = messages;
    const previousView = view;
    const nextMessages: PlannerMessage[] = [...messages, { role: "user", content: userText }];
    setMessages(nextMessages);
    setDraft("");
    setError(null);
    setChatNotice(null);
    // Add an empty assistant bubble immediately; streamed deltas fill it in.
    setMessages([...nextMessages, { role: "assistant", content: "" }]);
    setLoading(true);
    setPlannerStatus(null);
    setView("chat");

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
        chat_id: chat?.chat_id ?? `demo-chat-${Date.now()}`,
        mode: activeMode,
        destination_context: destinationContext,
        messages: allMessages,
        follow_ups_used: used,
        follow_ups_limit: 1,
        can_follow_up: used < 1,
        created_at: chat?.created_at ?? now,
        updated_at: now,
      };
      const nextChats = upsertDemoChat(demoChats, nextChat);
      setDemoChats(nextChats);
      setSummaries(nextChats.map(summarizeChat));
      try {
        window.localStorage.setItem(DEMO_CHATS_KEY, JSON.stringify(nextChats));
      } catch {
        // Ignore storage errors (private mode); the demo chat still works for this visit.
      }
      applyChatState(nextChat);
      setLoading(false);
      return;
    }

    try {
      const requestBody = {
        mode: activeMode,
        destination_context: destinationContext,
        new_chat: isNewChat || !chat,
        chat_id: chat?.chat_id ?? null,
        messages: nextMessages
          .filter(
            (message, index) =>
              !(index === 0 && message.role === "assistant" && message.content === introMessage)
          )
          .map((message) => ({ role: message.role, content: message.content })),
      };
      const streamState: {
        text: string;
        reply: PlannerChatResponse | null;
        error: string | null;
      } = { text: "", reply: null, error: null };

      await streamRequest<PlannerStreamEvent>("/planner/chat/stream", {
        timeoutMs: 120000,
        body: requestBody,
        onEvent: (event) => {
          if (event.type === "delta") {
            streamState.text += event.text;
            setMessages([...nextMessages, { role: "assistant", content: streamState.text }]);
          } else if (event.type === "done") {
            streamState.reply = event.response;
          } else if (event.type === "error") {
            streamState.error = event.detail;
          }
        },
      });

      if (streamState.error) {
        if (!streamState.text) {
          setMessages(nextMessages);
        }
        setPlannerStatus(streamState.error);
        return;
      }
      if (!streamState.reply) {
        throw new ApiError("The planner stopped responding.", {
          status: null,
          code: "network",
        });
      }

      const data = streamState.reply;
      if (data.fallback_used) {
        console.warn("Planner fallback response used.", data.diagnostic);
      }

      if (data.chat) {
        applyChatState(data.chat);
        setSummaries((current) => upsertSummary(current, data.chat as PlannerChatState));
      } else {
        setMessages([...nextMessages, { role: "assistant", content: data.reply }]);
      }
      setPlannerStatus(
        data.fallback_used
          ? "The AI planner is temporarily unavailable. Showing a basic starting point instead."
          : null
      );
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === "http") {
        setMessages(previousMessages);
        setDraft(activePrompt);
        setView(previousView);
        if (caught.status === 429 && chat) {
          try {
            const latest = await request<PlannerChatState>(
              `/planner/chats/${encodeURIComponent(chat.chat_id)}`,
              { auth: true }
            );
            applyChatState(latest);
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

  if (view === "list") {
    return (
      <div className="screen planner-screen planner-list-screen">
        <section className="planner-list-header">
          <div>
            <p className="hero-eyebrow">Trip planner</p>
            <h1 className="hero-title">Your trip chats.</h1>
            <p className="hero-subtitle">
              Pick a saved chat to continue, or start a new trip plan.
            </p>
          </div>
          <button
            type="button"
            className="button button-primary"
            onClick={startNewChat}
            disabled={chatLimitReached}
            title={
              chatLimitReached
                ? "You have reached the chat limit. Open your saved chat to continue."
                : undefined
            }
          >
            New chat
          </button>
        </section>

        {chatLimitReached ? (
          <p className="helper-text">
            You've reached the chat limit for your account ({limits.max_chats_per_user} saved{" "}
            {limits.max_chats_per_user === 1 ? "chat" : "chats"} for now). Open your saved chat to
            continue.
          </p>
        ) : null}

        {listError ? (
          <p className="error-text" role="alert">
            {listError}
          </p>
        ) : null}

        {listLoading ? (
          <div className="card">
            <p className="meta-text">Loading your chats...</p>
          </div>
        ) : summaries.length === 0 ? (
          <div className="card planner-empty">
            <h2 className="card-title">No trip chats yet</h2>
            <p className="card-subtitle">
              Start a new chat and SafeRoute will build a full trip plan for you.
            </p>
            <button type="button" className="button button-primary" onClick={startNewChat}>
              Start planning
            </button>
          </div>
        ) : (
          <div className="chat-list">
            {summaries.map((summary) => (
              <button
                key={summary.chat_id}
                type="button"
                className="chat-list-item"
                onClick={() => void openChat(summary)}
                disabled={openingId !== null}
              >
                <span className="chat-list-top">
                  <span className="chat-list-title">{summary.title}</span>
                  <span
                    className={`chat-mode-pill ${
                      summary.mode === "SAFE" ? "chat-mode-safe" : "chat-mode-general"
                    }`}
                  >
                    {summary.mode === "SAFE" ? "Safe" : "General"}
                  </span>
                </span>
                {summary.preview ? <span className="chat-list-preview">{summary.preview}</span> : null}
                <span className="chat-list-meta">
                  <span>{formatChatDate(summary.updated_at)}</span>
                  <span>
                    {summary.message_count} message{summary.message_count === 1 ? "" : "s"}
                  </span>
                  <span className="chat-list-arrow">
                    {openingId === summary.chat_id ? "Opening..." : "Open"}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="screen planner-screen">
      <div className="planner-chat-top">
        <button
          type="button"
          className="button button-ghost button-small"
          onClick={showChatList}
          disabled={loading}
        >
          ← All chats
        </button>
        <span className="planner-chat-mode">
          {mode === "SAFE" ? "Safe plan" : "General plan"}
        </span>
      </div>

      <div className="planner-messages" ref={scrollRef}>
        {view === "new" ? (
          <form className="planner-setup" onSubmit={handleBriefSubmit}>
            <section className="hero hero-green">
              <p className="hero-eyebrow">New trip chat</p>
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
          <>
            {hasConversation ? (
              <div className="compact-setup">
                <div>
                  <p className="compact-title">{mode === "SAFE" ? "Safe" : "General"} plan</p>
                  <p className="compact-meta">{tripBrief}</p>
                </div>
              </div>
            ) : null}

            {plannerStatus ? (
              <div className="bubble status-card">
                <p>{plannerStatus}</p>
              </div>
            ) : null}

            {messages.map((message, index) => {
              const isStreamingMessage =
                loading && index === messages.length - 1 && message.role === "assistant";
              return (
                <div
                  key={`${message.role}-${index}`}
                  className={`bubble ${
                    message.role === "user" ? "user-bubble" : "assistant-bubble"
                  }${isStreamingMessage ? " assistant-bubble-streaming" : ""}`}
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
                  ) : message.content ? (
                    <Suspense fallback={<p className="bubble-text">{message.content}</p>}>
                      <MarkdownMessage content={message.content} />
                    </Suspense>
                  ) : isStreamingMessage ? (
                    <p className="bubble-text">Thinking through your trip...</p>
                  ) : null}
                </div>
              );
            })}

            {chatNotice ? (
              <div className="bubble status-card" role="status">
                <p>{chatNotice}</p>
              </div>
            ) : null}
          </>
        )}

        {view === "new" && chatNotice ? (
          <div className="bubble status-card" role="status">
            <p>{chatNotice}</p>
          </div>
        ) : null}
      </div>

      {view === "chat" && hasConversation && (!chat || chat.can_follow_up) ? (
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
