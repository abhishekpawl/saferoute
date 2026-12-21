import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import { API_BASE_URL, ApiError, request } from "../api/client";
import type { PlannerChatResponse, PlannerMessage, PlannerMode } from "../types/api";

const introMessage =
  "Ask me to help plan any trip. Switch between Safe mode for risk-aware advice and General mode for broader itinerary help.";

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
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [mode, setMode] = useState<PlannerMode>("SAFE");
  const [tripBrief, setTripBrief] = useState("");
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<PlannerMessage[]>([
    {
      role: "assistant",
      content: introMessage,
    },
  ]);
  const [loading, setLoading] = useState(false);
  const [plannerStatus, setPlannerStatus] = useState<string | null>(null);
  const [setupExpanded, setSetupExpanded] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const hasConversation = useMemo(
    () => messages.some((message) => message.role === "user"),
    [messages]
  );

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      const node = scrollRef.current;
      if (node) {
        node.scrollTo({ top: node.scrollHeight, behavior: "smooth" });
      }
    }, 80);
    return () => window.clearTimeout(timeout);
  }, [loading, messages, plannerStatus]);

  function buildPromptFromBrief(brief: string, modeOverride?: PlannerMode) {
    const activeMode = modeOverride ?? mode;
    if (activeMode === "SAFE") {
      return `Plan a safe trip using this trip brief: ${brief}. Make the answer detailed, structured, and highly practical, not short. The answer should clearly cover the best areas to stay, safe stay recommendations or hotel categories, a day-wise itinerary that matches the requested number of days, non-negotiable safety rules, a reality check, and pro tips.`;
    }
    return `Plan a general trip using this trip brief: ${brief}. Make the answer detailed and well-structured, not short. The answer should clearly cover the best areas to stay, a day-wise itinerary that matches the requested number of days, transport tips, local experiences, budget guidance, and pro tips.`;
  }

  async function sendPrompt(promptOverride?: string) {
    if (loading) {
      return;
    }

    const activePrompt = promptOverride ?? draft;
    const trimmedPrompt = activePrompt.trim();
    const trimmedBrief = tripBrief.trim();
    const userText = trimmedPrompt || (trimmedBrief ? buildPromptFromBrief(trimmedBrief) : "");
    if (!userText) {
      setError(
        "Describe the place and trip length, for example: Varanasi for 3 days, solo female traveler."
      );
      return;
    }

    const nextMessages: PlannerMessage[] = [...messages, { role: "user", content: userText }];
    setMessages(nextMessages);
    setDraft("");
    setError(null);
    setLoading(true);
    setPlannerStatus(null);
    setSetupExpanded(false);

    try {
      const data = await request<PlannerChatResponse>("/planner/chat", {
        method: "POST",
        timeoutMs: 90000,
        body: {
          mode,
          destination_context: trimmedBrief || null,
          messages: nextMessages.filter(
            (message, index) =>
              (message.role === "user" || message.role === "assistant") &&
              !(index === 0 && message.role === "assistant" && message.content === introMessage)
          ),
        },
      });

      if (data.fallback_used) {
        setPlannerStatus(
          `Planner fallback response used. ${
            data.diagnostic ? `Reason: ${data.diagnostic}` : "The live model did not answer."
          }`
        );
      } else {
        setPlannerStatus(null);
      }

      setMessages((current) => [...current, { role: "assistant", content: data.reply }]);
    } catch (caught) {
      const message =
        caught instanceof ApiError
          ? caught.code === "timeout"
            ? `Planner request to ${API_BASE_URL} timed out before the model finished responding.`
            : caught.code === "network"
              ? `Planner request failed before reaching ${API_BASE_URL}.`
              : `Planner request reached ${API_BASE_URL} but failed before a model response was returned. Check backend status and logs.`
          : `Planner request failed before reaching ${API_BASE_URL}.`;
      setPlannerStatus(message);
      setMessages((current) => [
        ...current,
        {
          role: "assistant",
          content: localPlannerFallback(mode, trimmedBrief, userText),
        },
      ]);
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
    void sendPrompt();
  }

  return (
    <div className="screen planner-screen">
      <div className="planner-messages" ref={scrollRef}>
        {!hasConversation || setupExpanded ? (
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

        {messages.map((message, index) => (
          <div
            key={`${message.role}-${index}`}
            className={`bubble ${message.role === "user" ? "user-bubble" : "assistant-bubble"}`}
          >
            <p className={`bubble-label ${message.role === "user" ? "user-label" : "assistant-label"}`}>
              {message.role === "user" ? "You" : mode === "SAFE" ? "Safe Planner" : "General Planner"}
            </p>
            <p className="bubble-text">{message.content}</p>
          </div>
        ))}

        {loading ? (
          <div className="bubble assistant-bubble">
            <p className="bubble-label assistant-label">Planner</p>
            <p className="bubble-text">Thinking through your trip...</p>
          </div>
        ) : null}
      </div>

      {hasConversation && !setupExpanded ? (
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
