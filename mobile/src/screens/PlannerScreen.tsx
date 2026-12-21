import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import * as SecureStore from "expo-secure-store";

import { API_BASE_URL, api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { palette } from "../theme/theme";
import { PlannerChatResponse, PlannerChatState, PlannerMessage, PlannerMode } from "../types/api";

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
    return `Here is a safety-first starting point${destinationContext ? ` for ${destinationContext}` : ""}: arrive in daylight if possible, book your first transfer in advance, keep offline maps and emergency contacts ready, avoid isolated areas until you understand the local layout, and verify transport or stay details from official sources. Your question was: ${prompt}`;
  }
  return `Here is a general planning starting point${destinationContext ? ` for ${destinationContext}` : ""}: decide your trip pace, shortlist must-do activities, estimate a daily budget, group nearby places by day, and leave buffer time for transport and rest. Your question was: ${prompt}`;
}

export function PlannerScreen() {
  const { isDemoSession } = useAuth();
  const scrollRef = useRef<ScrollView | null>(null);
  const [mode, setMode] = useState<PlannerMode>("SAFE");
  const [tripBrief, setTripBrief] = useState("");
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<PlannerMessage[]>(freshMessages);
  const [chat, setChat] = useState<PlannerChatState | null>(null);
  const [loading, setLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [plannerStatus, setPlannerStatus] = useState<string | null>(null);
  const [setupExpanded, setSetupExpanded] = useState(true);
  const [chatNotice, setChatNotice] = useState<string | null>(null);

  const hasConversation = useMemo(() => messages.some((message) => message.role === "user"), [messages]);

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
        const raw = await SecureStore.getItemAsync(DEMO_CHAT_KEY);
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
        // Ignore unreadable demo storage.
      }
      setHistoryLoading(false);
      return;
    }

    try {
      const { data } = await api.get<PlannerChatState | null>("/planner/chat");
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
    const timeout = setTimeout(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    }, 80);
    return () => clearTimeout(timeout);
  }, [loading, messages, plannerStatus, chatNotice]);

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
      Alert.alert("Enter trip brief", "Describe the place and trip length, for example: Varanasi for 3 days, solo female traveler.");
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
    setLoading(true);
    setPlannerStatus(null);
    setChatNotice(null);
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
        await SecureStore.setItemAsync(DEMO_CHAT_KEY, JSON.stringify(nextChat));
      } catch {
        // Ignore storage errors; demo chat still works for this visit.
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
      const { data } = await api.post<PlannerChatResponse>(
        "/planner/chat",
        {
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
        {
          timeout: 90000,
        }
      );

      if (data.fallback_used) {
        setPlannerStatus(
          `Planner fallback response used. ${data.diagnostic ? `Reason: ${data.diagnostic}` : "The live model did not answer."}`
        );
      } else {
        setPlannerStatus(null);
      }

      if (data.chat) {
        applyChatState(data.chat);
      } else {
        setMessages([...nextMessages, { role: "assistant", content: data.reply }]);
      }
    } catch (error) {
      const isAxiosError = !!(error && typeof error === "object" && "isAxiosError" in error);
      const response =
        isAxiosError && typeof error === "object" && "response" in error
          ? (error as { response?: { status?: number; data?: { detail?: unknown } } }).response
          : undefined;
      const errorCode = isAxiosError && typeof error === "object" && "code" in error ? String(error.code) : null;

      if (response?.status && response.status < 500) {
        setMessages(previousMessages);
        setDraft(activePrompt);
        setSetupExpanded(previousSetupExpanded);
        if (response.status === 429 && !isNewChat) {
          try {
            const { data: latest } = await api.get<PlannerChatState | null>("/planner/chat");
            if (latest) {
              applyChatState(latest);
            }
          } catch {
            // Keep the server's limit message even if refresh fails.
          }
        }
        const detail = response.data?.detail;
        setChatNotice(
          typeof detail === "string"
            ? detail
            : "MVP limit reached: SafeRoute planner usage is extremely limited during MVP."
        );
      } else {
        const message = response
          ? `Planner request reached ${API_BASE_URL} but failed before a model response was returned. Check backend status and logs.`
          : errorCode === "ECONNABORTED"
            ? `Planner request to ${API_BASE_URL} timed out before the model finished responding.`
            : `Planner request failed before reaching ${API_BASE_URL}.`;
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

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      keyboardVerticalOffset={88}
    >
      <ScrollView
        ref={scrollRef}
        style={styles.messages}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
      >
        {historyLoading ? (
          <View style={[styles.messageBubble, styles.assistantBubble]}>
            <Text style={styles.messageLabel}>Planner</Text>
            <Text style={styles.messageText}>Loading your saved planner chat...</Text>
          </View>
        ) : !hasConversation || setupExpanded ? (
          <View style={styles.setupCard}>
            <View style={styles.hero}>
              <Text style={styles.eyebrow}>Trip planner</Text>
              <Text style={styles.title}>Plan a trip like a conversation.</Text>
              <Text style={styles.subtitle}>
                Tell me where you want to go and for how many days. I will build the first plan, and then you can keep chatting with follow-up questions.
              </Text>
            </View>

            <View style={styles.modeRow}>
              {(["SAFE", "GENERAL"] as PlannerMode[]).map((item) => (
                <Pressable
                  key={item}
                  style={[styles.modeChip, mode === item && styles.modeChipSelected]}
                  onPress={() => setMode(item)}
                >
                  <Text style={[styles.modeChipText, mode === item && styles.modeChipTextSelected]}>
                    {item === "SAFE" ? "Safe" : "General"}
                  </Text>
                </Pressable>
              ))}
            </View>

            <TextInput
              style={styles.tripBriefInput}
              value={tripBrief}
              onChangeText={setTripBrief}
              placeholder="Example: Varanasi for 3 days, solo female traveler. I want a calm, safe trip with ghat visits and good stay options."
              placeholderTextColor={palette.muted}
              multiline
            />
            <Text style={styles.helperText}>
              Include the destination, number of days, who is traveling, and anything important like budget, safety, food, nightlife, temples, or transport preferences.
            </Text>
            <Pressable style={styles.startPlanButton} onPress={() => sendPrompt(undefined, true)} disabled={loading}>
              <Text style={styles.startPlanButtonText}>{loading ? "Starting..." : "Start Planning"}</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.compactSetup}>
            <View style={styles.compactLeft}>
              <Text style={styles.compactTitle}>
                {mode === "SAFE" ? "Safe" : "General"} plan
              </Text>
              <Text style={styles.compactMeta}>{tripBrief}</Text>
            </View>
            <Pressable style={styles.editButton} onPress={() => setSetupExpanded(true)}>
              <Text style={styles.editButtonText}>Edit</Text>
            </Pressable>
          </View>
        )}

        {plannerStatus ? (
          <View style={[styles.messageBubble, styles.statusCard]}>
            <Text style={styles.statusText}>{plannerStatus}</Text>
          </View>
        ) : null}

        {!historyLoading
          ? messages.map((message, index) => (
              <View
                key={`${message.role}-${index}`}
                style={[styles.messageBubble, message.role === "user" ? styles.userBubble : styles.assistantBubble]}
              >
                <Text style={[styles.messageLabel, message.role === "user" ? styles.userLabel : styles.assistantLabel]}>
                  {message.role === "user" ? "You" : mode === "SAFE" ? "Safe Planner" : "General Planner"}
                </Text>
                <Text style={styles.messageText}>{message.content}</Text>
              </View>
            ))
          : null}

        {loading ? (
          <View style={[styles.messageBubble, styles.assistantBubble]}>
            <Text style={styles.messageLabel}>Planner</Text>
            <Text style={styles.messageText}>Thinking through your trip...</Text>
          </View>
        ) : null}

        {chatNotice ? (
          <View style={[styles.messageBubble, styles.statusCard]}>
            <Text style={styles.statusText}>{chatNotice}</Text>
          </View>
        ) : null}
      </ScrollView>

      {hasConversation && !setupExpanded && (!chat || chat.can_follow_up) ? (
        <View style={styles.composer}>
          <TextInput
            style={styles.composerInput}
            value={draft}
            onChangeText={setDraft}
            onFocus={() => {
              setTimeout(() => {
                scrollRef.current?.scrollToEnd({ animated: true });
              }, 120);
            }}
            placeholder={
              mode === "SAFE"
                ? "Ask a follow-up about safety, stays, transport, or itinerary"
                : "Ask a follow-up about itinerary, food, transport, or budget"
            }
            placeholderTextColor={palette.muted}
            multiline
          />
          <Pressable style={styles.sendButton} onPress={() => sendPrompt()} disabled={loading}>
            <Text style={styles.sendButtonText}>{loading ? "..." : "Send"}</Text>
          </Pressable>
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: palette.background,
  },
  messages: {
    flex: 1,
  },
  content: {
    padding: 18,
    gap: 14,
    paddingBottom: 132,
  },
  setupCard: {
    gap: 14,
  },
  hero: {
    backgroundColor: "#1E2F2A",
    borderRadius: 24,
    padding: 20,
    gap: 8,
  },
  eyebrow: {
    color: "#B8E0C5",
    fontWeight: "800",
    letterSpacing: 1.1,
    textTransform: "uppercase",
    fontSize: 12,
  },
  title: {
    color: "#FFF",
    fontWeight: "800",
    fontSize: 26,
    lineHeight: 30,
  },
  subtitle: {
    color: "#DCEBE1",
    lineHeight: 22,
  },
  modeRow: {
    flexDirection: "row",
    gap: 10,
  },
  modeChip: {
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
  },
  modeChipSelected: {
    backgroundColor: palette.ink,
    borderColor: palette.ink,
  },
  modeChipText: {
    color: palette.ink,
    fontWeight: "800",
  },
  modeChipTextSelected: {
    color: "#FFF",
  },
  tripBriefInput: {
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 14,
    color: palette.ink,
    fontSize: 16,
    minHeight: 120,
    textAlignVertical: "top",
  },
  helperText: {
    color: palette.muted,
    lineHeight: 21,
  },
  startPlanButton: {
    backgroundColor: palette.accent,
    borderRadius: 18,
    paddingVertical: 16,
    alignItems: "center",
  },
  startPlanButtonText: {
    color: "#FFF",
    fontWeight: "800",
    fontSize: 16,
  },
  messageBubble: {
    borderRadius: 22,
    padding: 16,
    gap: 8,
  },
  userBubble: {
    backgroundColor: "#D96B45",
    alignSelf: "flex-end",
    maxWidth: "90%",
  },
  assistantBubble: {
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
    alignSelf: "stretch",
  },
  messageLabel: {
    fontWeight: "800",
    fontSize: 12,
    letterSpacing: 0.5,
    textTransform: "uppercase",
  },
  userLabel: {
    color: "#FFE7DE",
  },
  assistantLabel: {
    color: palette.accentDeep,
  },
  messageText: {
    color: palette.ink,
    lineHeight: 22,
  },
  statusCard: {
    backgroundColor: "#FFF7E3",
    borderWidth: 1,
    borderColor: "#EBCB8B",
  },
  statusText: {
    color: "#7B5B18",
    lineHeight: 20,
  },
  compactSetup: {
    backgroundColor: palette.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: palette.border,
    padding: 14,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
  },
  compactLeft: {
    flex: 1,
    gap: 4,
  },
  compactTitle: {
    color: palette.ink,
    fontWeight: "800",
    fontSize: 15,
  },
  compactMeta: {
    color: palette.muted,
  },
  editButton: {
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: "#F2E8DA",
  },
  editButtonText: {
    color: palette.ink,
    fontWeight: "800",
  },
  composer: {
    position: "absolute",
    left: 14,
    right: 14,
    bottom: 14,
    flexDirection: "row",
    gap: 10,
    alignItems: "flex-end",
    backgroundColor: palette.surface,
    borderRadius: 22,
    padding: 12,
    borderWidth: 1,
    borderColor: palette.border,
  },
  composerInput: {
    flex: 1,
    maxHeight: 110,
    minHeight: 52,
    color: palette.ink,
    paddingHorizontal: 8,
    paddingVertical: 8,
    textAlignVertical: "top",
  },
  sendButton: {
    backgroundColor: palette.ink,
    borderRadius: 16,
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  sendButtonText: {
    color: "#FFF",
    fontWeight: "800",
  },
});
