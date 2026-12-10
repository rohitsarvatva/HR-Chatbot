"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";

const CHAT_SESSIONS_KEY = "archemist_hr_chat_sessions_v1";
const ACTIVE_SESSION_KEY = "archemist_hr_active_session_id";
const USER_MEMORY_KEY = "archemist_hr_user_memory";

const SAMPLE_QUESTIONS = [
  "What are the monsoon vs. non-monsoon late mark rules?",
  "How do late sitting allowances and Comp-Off work?",
  "What is the notice period and exit process?",
  "Who are the SHCC members under the POSH policy?",
];

function makeId(prefix = "chat") {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function createWelcomeMessage() {
  return {
    id: makeId("welcome"),
    role: "assistant",
    content: "Hello again! How can I help?",
    timestamp: Date.now(),
    chunks: undefined,
    rewrittenQuery: null,
    modelUsed: null,
    isWelcome: true,
    isChitchat: true,
  };
}

function createSession(title = "New Conversation") {
  const now = Date.now();
  return {
    id: makeId("session"),
    title,
    createdAt: now,
    updatedAt: now,
    messages: [createWelcomeMessage()],
  };
}

function hasUserMessages(session) {
  return Boolean(
    session?.messages?.some((message) => message.role === "user")
  );
}

function stripSectionCitations(text) {
  if (!text) return "";
  return text.replace(
    /The current policy document does not specify this\.?/gi,
    "I don't have that specific detail in the 5 uploaded HR policy documents. Please check with HR (hr.gauri.sarvatva@gmail.com) for further clarification."
  );
}

function renderInlineFormatting(line) {
  const cleanedLine = stripSectionCitations(line);
  const parts = cleanedLine.split(
    /(\*\*.*?\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s)<>]+)/g
  );
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#0F1B3D]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 mx-0.5 rounded bg-slate-100 text-[#3D428B] font-mono text-[12px] border border-slate-200/80"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    const mdLinkMatch = part.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
    if (mdLinkMatch) {
      return (
        <a
          key={idx}
          href={mdLinkMatch[2]}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#4F46E5] underline underline-offset-2 hover:text-[#3730A3] break-all"
        >
          {mdLinkMatch[1]}
        </a>
      );
    }
    if (/^https?:\/\/[^\s)<>]+$/.test(part)) {
      const cleanUrl = part.replace(/[.,;:!?]+$/, "");
      const trailingPunct = part.slice(cleanUrl.length);
      return (
        <span key={idx}>
          <a
            href={cleanUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#4F46E5] underline underline-offset-2 hover:text-[#3730A3] break-all"
          >
            {cleanUrl}
          </a>
          {trailingPunct}
        </span>
      );
    }
    return part;
  });
}

function renderMessageText(text) {
  if (!text) return null;
  const lines = stripSectionCitations(text).split("\n");
  return (
    <div className="space-y-1.5">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="h-1" />;
        if (/^[-*•]\s+/.test(trimmed)) {
          const content = trimmed.replace(/^[-*•]\s+/, "");
          return (
            <div key={i} className="flex items-start gap-2 pl-0.5">
              <span className="text-[#636899] font-bold select-none">&bull;</span>
              <span>{renderInlineFormatting(content)}</span>
            </div>
          );
        }
        return <p key={i}>{renderInlineFormatting(line)}</p>;
      })}
    </div>
  );
}

function cleanTitle(prompt) {
  const cleaned = prompt.replace(/\s+/g, " ").trim();
  return cleaned.length <= 40 ? cleaned : `${cleaned.slice(0, 40).trimEnd()}…`;
}

function formatHistoryDate(timestamp) {
  const date = new Date(Number(timestamp) || Date.now());
  return date.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatHistoryTime(timestamp) {
  const date = new Date(Number(timestamp) || Date.now());
  return date.toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

function normalizeSavedMessage(message) {
  return {
    id: message.id || makeId("message"),
    role: message.role === "assistant" ? "assistant" : "user",
    content:
      typeof message.content === "string"
        ? message.content
        : typeof message.text === "string"
        ? message.text
        : "",
    timestamp: Number(message.timestamp) || Date.now(),
    chunks: Array.isArray(message.chunks)
      ? message.chunks
      : Array.isArray(message.matchedChunks)
      ? message.matchedChunks
      : undefined,
    rewrittenQuery: message.rewrittenQuery || null,
    userQuery: message.userQuery || null,
    detectedIntent: message.detectedIntent || null,
    topScore: typeof message.topScore === "number" ? message.topScore : null,
    modelUsed: message.modelUsed || null,
    isWelcome: Boolean(message.isWelcome),
    isChitchat: Boolean(message.isChitchat),
  };
}

function AgentAvatar({ className = "w-11 h-11" }) {
  return (
    <div
      className={`${className} relative rounded-full overflow-hidden bg-gradient-to-b from-slate-100 to-sky-100 flex items-center justify-center shrink-0 select-none`}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 48 48"
        className="w-[90%] h-[90%] mt-0.5"
        aria-hidden="true"
      >
        <path
          fill="#795548"
          d="M24,2C14.1,2,6,10.1,6,20v26h36V20C42,10.1,33.9,2,24,2z"
        />
        <path
          fill="#3E2723"
          d="M14 46V14c0-1.1.9-2 2-2h0c1.1 0 2 .9 2 2v32H14zM34 46V14c0-1.1-.9-2-2-2h0c-1.1 0-2 .9-2 2v32H34z"
        />
        <path fill="#1565C0" d="M17 37H31V46H17z" />
        <path
          fill="#4E342E"
          d="M16,11L16,11c-1.1,0-2,3.1-2,2V5c0-1.1,0.9-2,2-2h0c1.1,0,2,0.9,2,2v8C18,14.1,17.1,11,16,11z M26,9.4V3c0-1.1-0.9-2-2-2h0c-1.1,0-2,0.9-2,2v6.4c0,1.1,0.9-1.4,2-1.4h0C25.1,8,26,10.5,26,9.4z M32,11L32,11c1.1,0,2,2.1,2,1V5c0-1.1-0.9-2-2-2h0c-1.1,0-2,0.9-2,2v7C30,13.1,30.9,11,32,11z"
        />
        <path
          fill="#5D4037"
          d="M14,5.1V17v1v28h-4V18v-1V8.7C11.1,7.3,12.5,6.1,14,5.1z M34,5.1V19v4v23h4V23v-4V8.7C36.9,7.3,35.5,6.1,34,5.1z"
        />
        <path
          fill="#1565C0"
          d="M36.4,25.1c0,0-3.2,2.6-2.4-5.1s7.7-8,7.7-8L36.4,25.1z M11.6,25.1c0,0,3.2,2.6,2.4-5.1s-7.7-8-7.7-8L11.6,25.1z"
        />
        <path
          fill="#1E88E5"
          d="M11,22.9C11,30.5,16.8,43,24,43s13-12.5,13-20.1S35.8,9,24,9S11,15.2,11,22.9z"
        />
        <path
          fill="#42A5F5"
          d="M24,7c-11.8,0-13,6.2-13,13.9c1.7-2.3,9.3-3.2,10,3.1v6c0,0,0,1,3,1s3-1,3-1v-6c0.7-6.3,8.3-5.4,10-3.1C37,13.2,35.8,7,24,7z"
        />
        <path
          fill="#0D47A1"
          d="M37,20.9c0,0-1,4.1-5.7,5c-1.6,0.3-4.3,0-4.3,0s0-0.2-0.1-0.6c0-0.2,0-0.5,0-0.7c0-0.3,0-0.6,0.1-1c0-0.4,0.1-0.7,0.3-1.1c0.1-0.4,0.3-0.8,0.6-1.2c0.2-0.4,0.6-0.8,0.9-1.1c0.4-0.3,0.8-0.7,1.3-0.9c0.5-0.3,0.9-0.4,1.4-0.5c0.5-0.1,1-0.2,1.5-0.1c0.5,0,0.9,0.1,1.3,0.2c0.4,0.1,0.8,0.3,1.1,0.4c0.3,0.2,0.6,0.4,0.8,0.6c0.2,0.2,0.4,0.4,0.5,0.6c0.1,0.2,0.2,0.3,0.2,0.4C37,20.8,37,20.9,37,20.9z M24,30.1c-1.7,0-3-0.3-3,0.5c0,0.8,1.6,0.9,3,2.4c1.3-1.4,3-1.6,3-2.4C27,29.7,25.7,30.1,24,30.1z M26,34c-1,0-2.7,0-4,0s-3,2-3,2s1.9,3,5,3s5-3,5-3S27,34,26,34z M21.1,23.5c0-0.4-0.1-0.7-0.3-1.1c-0.1-0.4-0.3-0.8-0.6-1.2c-0.1-0.2-0.3-0.4-0.4-0.6c-0.2-0.2-0.3-0.4-0.5-0.6c-0.4-0.3-0.8-0.7-1.3-0.9c-0.5-0.3-1-0.4-1.4-0.5c-0.5-0.1-1-0.2-1.5-0.1c-0.5,0-0.9,0.1-1.3,0.2c-0.4,0.1-0.8,0.3-1.1,0.4c-0.3,0.1-0.6,0.4-0.8,0.6c-0.2,0.2-0.4,0.4-0.5,0.6c-0.1,0.2-0.2,0.3-0.2,0.4c0,0.1-0.1,0.2-0.1,0.2s1,4.1,5.7,5c1.6,0.3,4.3,0,4.3,0s0.1-0.2,0.1-0.6c0-0.2,0.1-0.5,0.1-0.7C21.2,24.2,21.2,23.9,21.1,23.5z"
        />
        <path
          fill="#FDD835"
          d="M17 22c-.7-.2-1.3-.4-1.9-.6-.7.4-1.1 1.2-1.1 2.1 0 1.4 1.1 2.5 2.5 2.5s2.5-1.1 2.5-2.5c0 0 0 0 0 0C18.3 22.8 17.6 22.2 17 22zM32.9 21.4c-.6.2-1.2.3-1.9.6-.6.2-1.3.8-2 1.5 0 1.4 1.1 2.5 2.5 2.5 1.4 0 2.5-1.1 2.5-2.5C34 22.6 33.6 21.9 32.9 21.4z"
        />
        <path
          fill="#5D4037"
          d="M31,22c-0.3,0.1-0.6,0.3-1,0.6c0.1,0.8,0.7,1.4,1.5,1.4c0.8,0,1.5-0.7,1.5-1.5c0-0.4-0.1-0.7-0.4-1C32.1,21.6,31.6,21.8,31,22z"
        />
        <path
          fill="#90CAF9"
          d="M42,12.4c0,1.4-3,5.5-3,9.6c0,2.8-2,3-2,3h-0.1c0.1-0.7,0.1-1.5,0.1-2.1c0-0.9,0-1.8-0.1-2.7L37,20c0,0-0.1-1.6,1-4C39.1,13.6,42,11,42,12.4z M11,22.9c0-0.9,0-1.8,0.1-2.7L11,20c0,0,0.1-1.6-1-4c-1.1-2.4-4-5-4-3.6s3,5.5,3,9.6c0,2.8,2,3,2,3h0.1C11,24.3,11,23.5,11,22.9z M24,20l2-12.9C25.4,7,24.7,7,24,7s-1.4,0-2,0.1L24,20z M33.1,9.3c-0.9-0.6-1.9-1.1-3.2-1.5c-0.7,1-1.4,2.4-1.9,3.7c-0.2,0.4-0.3,0.8-0.4,1.2c-0.1,0.4-0.2,0.8-0.3,1.2c-0.1,0.4-0.1,0.8-0.2,1.1c-0.1,0.3-0.1,0.7-0.1,1C27,16.6,27,17.1,27,17.4c0,0.4,0,0.6,0,0.6s0.1-0.2,0.2-0.5c0.1-0.3,0.3-0.8,0.5-1.4c0.1-0.3,0.2-0.6,0.4-0.9c0.2-0.3,0.3-0.6,0.5-0.9c0.2-0.3,0.4-0.6,0.6-1c0.2-0.3,0.4-0.6,0.7-0.9c0.9-1.2,2-2.3,2.9-2.9C32.9,9.4,33,9.4,33.1,9.3z M15.2,9.5c0.9,0.7,2,1.7,2.9,2.9c0.2,0.3,0.5,0.6,0.7,0.9c0.2,0.3,0.4,0.6,0.6,1c0.2,0.3,0.3,0.6,0.5,0.9c0.2,0.3,0.3,0.6,0.4,0.9c0.3,0.5,0.4,1,0.5,1.4C20.9,17.8,21,18,21,18s0-0.2,0-0.6c0-0.4,0-0.9-0.1-1.5c0-0.3-0.1-0.6-0.1-1c-0.1-0.3-0.1-0.7-0.2-1.1c-0.1-0.4-0.2-0.8-0.3-1.2c-0.1-0.4-0.2-0.8-0.4-1.2c-0.5-1.4-1.2-2.7-1.9-3.7c-1.3,0.4-2.3,0.9-3.2,1.5C15,9.4,15.1,9.4,15.2,9.5z"
        />
        <path
          fill="#FFE0B2"
          d="M5,42L5,42c0-0.5,0.4-1,1-1h4c0.5,0,1,0.5,1,1l0,0c0,0.5-0.4,1-1,1H6C5.4,43,5,42.5,5,42z M43,42L43,42c0-0.5-0.5-1-1-1h-4c-0.5,0-1,0.5-1,1l0,0c0,0.5,0.5,1,1,1h4C42.5,43,43,42.5,43,42z"
        />
        <path
          fill="#FFB74D"
          d="M5,45L5,45c0-0.5,0.4-1,1-1h4c0.5,0,1,0.5,1,1l0,0c0,0.5-0.4,1-1,1H6C5.4,46,5,45.5,5,45z M6,40h4c0.5,0,1-0.5,1-1l0,0c0-0.5-0.4-1-1-1H6c-0.5,0-1,0.5-1,1l0,0C5,39.5,5.4,40,6,40z M43,45L43,45c0-0.5-0.5-1-1-1h-4c-0.5,0-1,0.5-1,1l0,0c0,0.5,0.5,1,1,1h4C42.5,46,43,45.5,43,45z M43,39L43,39c0-0.5-0.5-1-1-1h-4c-0.5,0-1,0.5-1,1l0,0c0,0.5,0.5,1,1,1h4C42.5,40,43,39.5,43,39z"
        />
        <path
          fill="#5D4037"
          d="M17,22c-0.6-0.2-1.1-0.4-1.6-0.5c-0.2,0.3-0.4,0.6-0.4,1c0,0.8,0.7,1.5,1.5,1.5c0.8,0,1.5-0.6,1.5-1.4C17.7,22.3,17.3,22.1,17,22z"
        />
      </svg>
    </div>
  );
}

export default function HomePage() {
  const [isPopoverOpen, setIsPopoverOpen] = useState(true);
  const [activeTab, setActiveTab] = useState("chat"); // "chat" | "history"

  const [sessions, setSessions] = useState([]);
  const [activeSessionId, setActiveSessionId] = useState(null);
  const [isHydrated, setIsHydrated] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [questionInput, setQuestionInput] = useState("");
  const [longTermMemory, setLongTermMemory] = useState([]);
  const [userEmail, setUserEmail] = useState("");
  const [feedbackByMessageId, setFeedbackByMessageId] = useState({});
  const [isPrefsOpen, setIsPrefsOpen] = useState(false);
  const [prefsLoading, setPrefsLoading] = useState(false);
  const [prefsResetting, setPrefsResetting] = useState(false);
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [prefsStatus, setPrefsStatus] = useState("");
  const [prefsEmailInput, setPrefsEmailInput] = useState("");
  const [newRuleInput, setNewRuleInput] = useState("");
  const [prefsData, setPrefsData] = useState({
    authenticated: false,
    employeeName: null,
    employeeEmail: null,
    preferences: [],
    positiveCount: 0,
    negativeCount: 0,
  });

  const chatEndRef = useRef(null);
  const abortControllerRef = useRef(null);
  const activeReaderRef = useRef(null);
  const questionInputRef = useRef(null);

  const activeSession = useMemo(
    () =>
      sessions.find((session) => session.id === activeSessionId) ||
      sessions[0] ||
      null,
    [sessions, activeSessionId]
  );
  const messages = activeSession?.messages || [];

  useEffect(() => {
    const cachedEmail =
      window.localStorage.getItem("archemist_chatbot_user_email") || "";
    if (cachedEmail) {
      setUserEmail(cachedEmail);
    }

    try {
      const saved = JSON.parse(
        window.localStorage.getItem(CHAT_SESSIONS_KEY) || "[]"
      );
      const normalized = Array.isArray(saved)
        ? saved
            .filter((session) => session && typeof session.id === "string")
            .map((session) => ({
              id: session.id,
              title:
                typeof session.title === "string" && session.title.trim()
                  ? session.title
                  : "New Conversation",
              createdAt: Number(session.createdAt) || Date.now(),
              updatedAt: Number(session.updatedAt) || Date.now(),
              messages: Array.isArray(session.messages)
                ? session.messages.map(normalizeSavedMessage)
                : [createWelcomeMessage()],
            }))
            .filter(hasUserMessages)
        : [];

      const defaultSession = createSession();
      setSessions([defaultSession, ...normalized]);
      setActiveSessionId(defaultSession.id);
      window.localStorage.setItem(ACTIVE_SESSION_KEY, defaultSession.id);
    } catch {
      const defaultSession = createSession();
      setSessions([defaultSession]);
      setActiveSessionId(defaultSession.id);
    }

    try {
      const savedMemory = JSON.parse(
        window.localStorage.getItem(USER_MEMORY_KEY) || "[]"
      );
      if (Array.isArray(savedMemory)) {
        setLongTermMemory(
          savedMemory.filter((fact) => typeof fact === "string")
        );
      }
    } catch {
      setLongTermMemory([]);
    }

    setIsHydrated(true);

    // Warm up backend vector store cache silently
    fetch("/api/ingest", { method: "GET" }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!isHydrated) return;
    window.localStorage.setItem(
      USER_MEMORY_KEY,
      JSON.stringify(longTermMemory)
    );
  }, [longTermMemory, isHydrated]);

  useEffect(() => {
    if (!isHydrated || isStreaming) return;
    window.localStorage.setItem(CHAT_SESSIONS_KEY, JSON.stringify(sessions));
    if (activeSessionId) {
      window.localStorage.setItem(ACTIVE_SESSION_KEY, activeSessionId);
    }
  }, [sessions, activeSessionId, isHydrated, isStreaming]);

  useEffect(() => {
    if (activeTab === "chat" && isPopoverOpen) {
      chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages.length, isStreaming, activeTab, isPopoverOpen]);

  function updateActiveSession(updater) {
    setSessions((previous) =>
      previous.map((session) =>
        session.id === activeSessionId
          ? {
              ...session,
              ...updater(session),
              updatedAt: Date.now(),
            }
          : session
      )
    );
  }

  function handleNewChat() {
    if (activeReaderRef.current) {
      activeReaderRef.current.cancel().catch(() => {});
    }
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    activeReaderRef.current = null;
    abortControllerRef.current = null;
    setIsStreaming(false);

    const newSession = createSession();
    setSessions((previous) => [
      newSession,
      ...previous.filter(hasUserMessages).map((session) => ({
        ...session,
        messages: session.messages.map((message) =>
          message.isStreaming ? { ...message, isStreaming: false } : message
        ),
      })),
    ]);
    setActiveSessionId(newSession.id);
    window.localStorage.setItem(ACTIVE_SESSION_KEY, newSession.id);
    setQuestionInput("");
    setActiveTab("chat");
  }

  function handleOpenChatbot() {
    handleNewChat();
    setIsPopoverOpen(true);
    setTimeout(() => questionInputRef.current?.focus(), 50);
  }

  function switchSession(sessionId) {
    if (isStreaming) {
      if (activeReaderRef.current) {
        activeReaderRef.current.cancel().catch(() => {});
      }
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      activeReaderRef.current = null;
      abortControllerRef.current = null;
      setIsStreaming(false);
    }

    const session = sessions.find((item) => item.id === sessionId);
    if (!session) return;
    setActiveSessionId(sessionId);
    window.localStorage.setItem(ACTIVE_SESSION_KEY, sessionId);
    setQuestionInput("");
    setActiveTab("chat");
  }

  function deleteSession(sessionId) {
    if (sessionId === activeSessionId && isStreaming) {
      if (activeReaderRef.current) {
        activeReaderRef.current.cancel().catch(() => {});
      }
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      activeReaderRef.current = null;
      abortControllerRef.current = null;
      setIsStreaming(false);
    }

    setSessions((previous) => {
      const remaining = previous.filter((session) => session.id !== sessionId);
      if (remaining.length === 0) {
        const fresh = createSession();
        setActiveSessionId(fresh.id);
        window.localStorage.setItem(ACTIVE_SESSION_KEY, fresh.id);
        return [fresh];
      }

      if (sessionId === activeSessionId) {
        const next = [...remaining].sort((a, b) => b.updatedAt - a.updatedAt)[0];
        setActiveSessionId(next.id);
        window.localStorage.setItem(ACTIVE_SESSION_KEY, next.id);
      }

      return remaining;
    });
  }

  function clearAllHistory() {
    if (activeReaderRef.current) {
      activeReaderRef.current.cancel().catch(() => {});
    }
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    activeReaderRef.current = null;
    abortControllerRef.current = null;
    setIsStreaming(false);
    const newSession = createSession();
    setSessions([newSession]);
    setActiveSessionId(newSession.id);
  }

  async function handlePauseSearch() {
    if (activeReaderRef.current) {
      try {
        await activeReaderRef.current.cancel();
      } catch {}
      activeReaderRef.current = null;
    }
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsStreaming(false);
    updateActiveSession((session) => {
      const last = session.messages[session.messages.length - 1];
      const updatedMessages = [...session.messages];
      if (last?.role === "assistant") {
        updatedMessages[updatedMessages.length - 1] = {
          ...last,
          content: "paused",
          timestamp: Date.now(),
          isStreaming: false,
        };
      }
      return { messages: updatedMessages };
    });
    setTimeout(() => questionInputRef.current?.focus(), 50);
  }

  async function submitQuestion(rawQuestion) {
    const trimmed = rawQuestion.trim();
    if (!trimmed || !activeSessionId) return;

    if (activeReaderRef.current) {
      try {
        await activeReaderRef.current.cancel();
      } catch {}
      activeReaderRef.current = null;
    }
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    const timestamp = Date.now();
    const userMessage = {
      id: makeId("user"),
      role: "user",
      content: trimmed,
      timestamp,
    };
    const assistantMessageId = makeId("assistant");
    const placeholderAssistant = {
      id: assistantMessageId,
      role: "assistant",
      content: "",
      timestamp,
      chunks: undefined,
      userQuery: trimmed,
      rewrittenQuery: null,
      detectedIntent: null,
      topScore: null,
      modelUsed: null,
      isStreaming: true,
    };

    updateActiveSession((session) => ({
      messages: [...session.messages, userMessage, placeholderAssistant],
    }));
    setQuestionInput("");
    setIsStreaming(true);
    setActiveTab("chat");

    const processNdjsonLine = (line) => {
      const cleanLine = line.trim();
      if (!cleanLine) return;
      let event;
      try {
        event = JSON.parse(cleanLine);
      } catch {
        return;
      }

      if (event.type === "sources") {
        const chunks = Array.isArray(event.chunks) ? event.chunks : [];
        const rewritten =
          event.rewrittenQuery && event.rewrittenQuery !== trimmed
            ? event.rewrittenQuery
            : null;

        if (
          typeof event.newMemoryFact === "string" &&
          event.newMemoryFact.trim()
        ) {
          const fact = event.newMemoryFact.trim();
          setLongTermMemory((previous) =>
            previous.some((item) => item.toLowerCase() === fact.toLowerCase())
              ? previous
              : [...previous, fact]
          );
        }

        setSessions((previous) =>
          previous.map((session) => {
            if (session.id !== activeSessionId) return session;
            const shouldTitle =
              (event.intent === "POLICY" || event.intent === "COMPANY_INFO") &&
              session.title === "New Conversation";
            return {
              ...session,
              title: shouldTitle ? cleanTitle(trimmed) : session.title,
              updatedAt: Date.now(),
              messages: session.messages.map((message) =>
                message.id === assistantMessageId
                  ? {
                      ...message,
                      chunks,
                      rewrittenQuery: rewritten,
                      detectedIntent:
                        event.classifiedIntent || event.intent || null,
                      topScore:
                        typeof event.topScore === "number"
                          ? event.topScore
                          : chunks[0]?.score ?? 0,
                      modelUsed: event.modelUsed || null,
                      isChitchat: event.intent === "CHITCHAT",
                    }
                  : message
              ),
            };
          })
        );
      } else if (event.type === "text") {
        const token = event.content || "";
        if (!token) return;
        setSessions((previous) =>
          previous.map((session) =>
            session.id === activeSessionId
              ? {
                  ...session,
                  updatedAt: Date.now(),
                  messages: session.messages.map((message) =>
                    message.id === assistantMessageId
                      ? { ...message, content: message.content + token }
                      : message
                  ),
                }
              : session
          )
        );
      } else if (event.type === "error") {
        setSessions((previous) =>
          previous.map((session) =>
            session.id === activeSessionId
              ? {
                  ...session,
                  updatedAt: Date.now(),
                  messages: session.messages.map((message) =>
                    message.id === assistantMessageId
                      ? {
                          ...message,
                          content:
                            event.content ||
                            "Something went wrong while searching the policy.",
                          isStreaming: false,
                          isError: true,
                        }
                      : message
                  ),
                }
              : session
          )
        );
      }
    };

    try {
      const historySession = activeSession;
      const history = (historySession?.messages || [])
        .filter((message) => message.content && !message.isStreaming)
        .slice(-12)
        .map((message) => ({
          id: message.id,
          role: message.role,
          content: message.content,
          matchedChunks: message.chunks ?? null,
          intent: message.isChitchat ? "CHITCHAT" : "POLICY",
        }));
      const fullMessages = [...history, { role: "user", content: trimmed }];

      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: trimmed,
          messages: fullMessages,
          history,
          longTermMemory,
          userEmail,
          sessionId: activeSessionId,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        let errorMsg = "Failed to get answer from HR assistant.";
        try {
          const errorData = await res.json();
          if (errorData?.error) errorMsg = errorData.error;
        } catch {}
        throw new Error(errorMsg);
      }
      if (!res.body) {
        throw new Error("ReadableStream is not available in this response.");
      }

      const reader = res.body.getReader();
      activeReaderRef.current = reader;
      const decoder = new TextDecoder("utf-8");
      let buffer = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) processNdjsonLine(line);
      }
      buffer += decoder.decode();
      if (buffer.trim()) processNdjsonLine(buffer);

      setSessions((previous) =>
        previous.map((session) =>
          session.id === activeSessionId
            ? {
                ...session,
                updatedAt: Date.now(),
                messages: session.messages.map((message) =>
                  message.id === assistantMessageId
                    ? {
                        ...message,
                        isStreaming: false,
                        content:
                          message.content ||
                          "I don't have that specific detail in our current HR & Operations guidelines. How else can I help?",
                      }
                    : message
                ),
              }
            : session
        )
      );
    } catch (err) {
      if (err?.name === "AbortError" || controller.signal.aborted) return;
      setSessions((previous) =>
        previous.map((session) =>
          session.id === activeSessionId
            ? {
                ...session,
                updatedAt: Date.now(),
                messages: session.messages.map((message) =>
                  message.id === assistantMessageId
                    ? {
                        ...message,
                        isError: true,
                        isStreaming: false,
                        content:
                          err.message ||
                          "Something went wrong while searching the policy.",
                      }
                    : message
                ),
              }
            : session
        )
      );
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        activeReaderRef.current = null;
        setIsStreaming(false);
      }
    }
  }

  async function loadMyPreferences(overrideEmail) {
    setPrefsLoading(true);
    setPrefsStatus("");
    try {
      const emailToUse =
        typeof overrideEmail === "string" ? overrideEmail.trim() : userEmail.trim();
      const params = new URLSearchParams();
      if (emailToUse) params.set("userEmail", emailToUse);
      if (activeSessionId) params.set("sessionId", activeSessionId);

      const res = await fetch(`/api/chat/preferences?${params.toString()}`, {
        method: "GET",
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "Failed to load preferences.");
      }
      setPrefsData({
        authenticated: Boolean(data.authenticated),
        employeeName: data.employeeName || null,
        employeeEmail: data.employeeEmail || null,
        preferences: Array.isArray(data.preferences) ? data.preferences : [],
        positiveCount: Number(data.positiveCount) || 0,
        negativeCount: Number(data.negativeCount) || 0,
      });
    } catch (err) {
      setPrefsStatus(
        err instanceof Error ? err.message : "Could not load preferences."
      );
    } finally {
      setPrefsLoading(false);
    }
  }

  function handleTogglePreferences() {
    const nextOpen = !isPrefsOpen;
    setIsPrefsOpen(nextOpen);
    if (nextOpen) {
      setPrefsEmailInput(userEmail);
      void loadMyPreferences();
    }
  }

  async function handleLinkEmployeeEmail(event) {
    event.preventDefault();
    const cleaned = prefsEmailInput.trim().toLowerCase();
    setUserEmail(cleaned);
    if (cleaned) {
      window.localStorage.setItem("archemist_chatbot_user_email", cleaned);
    } else {
      window.localStorage.removeItem("archemist_chatbot_user_email");
    }
    await loadMyPreferences(cleaned);
  }

  async function handleResetMyPreferences() {
    setPrefsResetting(true);
    setPrefsStatus("");
    try {
      const params = new URLSearchParams();
      if (userEmail.trim()) params.set("userEmail", userEmail.trim());
      if (activeSessionId) params.set("sessionId", activeSessionId);

      const res = await fetch(`/api/chat/preferences?${params.toString()}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "Failed to reset preferences.");
      }
      setPrefsData((prev) => ({
        ...prev,
        preferences: [],
        positiveCount: 0,
        negativeCount: 0,
      }));
      setPrefsStatus("Your bot preferences have been reset.");
    } catch (err) {
      setPrefsStatus(
        err instanceof Error ? err.message : "Failed to reset preferences."
      );
    } finally {
      setPrefsResetting(false);
    }
  }

  async function handleSavePreferencesList(nextList, successMessage) {
    setPrefsSaving(true);
    setPrefsStatus("");
    try {
      const res = await fetch("/api/chat/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          preferences: nextList,
          userEmail: userEmail.trim(),
          sessionId: activeSessionId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "Failed to update preferences.");
      }
      setPrefsData((prev) => ({
        ...prev,
        preferences: Array.isArray(data.preferences) ? data.preferences : nextList,
      }));
      if (successMessage) {
        setPrefsStatus(successMessage);
      }
    } catch (err) {
      setPrefsStatus(
        err instanceof Error ? err.message : "Failed to update preferences."
      );
    } finally {
      setPrefsSaving(false);
    }
  }

  async function handleRemovePreferenceRule(indexToRemove) {
    const nextList = prefsData.preferences.filter((_, idx) => idx !== indexToRemove);
    await handleSavePreferencesList(nextList, "Preference removed.");
  }

  async function handleAddCustomPreferenceRule(event) {
    event.preventDefault();
    const trimmed = newRuleInput.trim();
    if (!trimmed) return;
    const nextList = [trimmed, ...prefsData.preferences].slice(0, 5);
    setNewRuleInput("");
    await handleSavePreferencesList(nextList, "Preference added.");
  }

  function handleMessageFeedback(msg, msgIndex, clickedSentiment) {
    if (!msg) return;

    const previousSentiment = feedbackByMessageId[msg.id] || null;
    // Flexible toggle: clicking the already-active thumb clears it; clicking the other switches it!
    const nextSentiment =
      previousSentiment === clickedSentiment ? "none" : clickedSentiment;

    let queryText = typeof msg.userQuery === "string" ? msg.userQuery.trim() : "";
    if (!queryText && Array.isArray(messages)) {
      for (let i = msgIndex - 1; i >= 0; i -= 1) {
        if (messages[i]?.role === "user" && messages[i]?.content?.trim()) {
          queryText = messages[i].content.trim();
          break;
        }
      }
    }

    if (!queryText) return;

    setFeedbackByMessageId((prev) => {
      const updated = { ...prev };
      if (nextSentiment === "none") {
        delete updated[msg.id];
      } else {
        updated[msg.id] = nextSentiment;
      }
      return updated;
    });

    fetch("/api/chat/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        queryText,
        assistantReply: msg.content || "",
        rewrittenQuery: msg.rewrittenQuery || null,
        detectedIntent: msg.detectedIntent || "POLICY_RAG",
        topScore: typeof msg.topScore === "number" ? msg.topScore : 0,
        sentiment: nextSentiment,
        previousSentiment,
        missReason:
          nextSentiment === "none"
            ? "NONE"
            : nextSentiment === "positive"
            ? "THUMBS_UP"
            : "THUMBS_DOWN",
        userEmail,
        sessionId: activeSessionId,
      }),
    }).catch(() => {});
  }

  const sortedSessions = useMemo(
    () => [...sessions].sort((a, b) => b.updatedAt - a.updatedAt),
    [sessions]
  );

  return (
    <div className="h-dvh w-screen overflow-hidden bg-[#F3F4F9] text-[#0B2149] flex flex-col relative select-none sm:select-auto">
      {/* Top Website Navbar */}
      <header className="shrink-0 h-16 bg-white/95 border-b border-slate-200/70 px-6 sm:px-10 flex items-center justify-between">
        <div className="text-lg font-bold tracking-tight text-[#122652]">
          Your site
        </div>
        <nav className="flex items-center gap-5 sm:gap-8 text-sm font-medium text-[#3B558E]">
          <a href="#home" onClick={(e) => e.preventDefault()} className="hover:text-[#122652] transition-colors">
            Home
          </a>
          <a href="#about" onClick={(e) => e.preventDefault()} className="hover:text-[#122652] transition-colors">
            About
          </a>
          <a href="#blog" onClick={(e) => e.preventDefault()} className="hover:text-[#122652] transition-colors">
            Blog
          </a>
          <a href="#contact" onClick={(e) => e.preventDefault()} className="hover:text-[#122652] transition-colors">
            Contact
          </a>
          <Link
            href="/admin/insights"
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#ECEDF5] hover:bg-[#E2E4F0] text-[#142149] text-xs font-semibold transition-colors"
          >
            Policy Gaps
          </Link>
        </nav>
      </header>

      {/* Main Website Hero Content */}
      <main className="flex-1 flex flex-col items-center justify-center px-6 text-center">
        <h1 className="text-2xl sm:text-[28px] font-bold text-[#0A1F44] tracking-tight">
          Chatbot
        </h1>
        <p className="mt-3 text-sm sm:text-[15px] text-[#4C6299] max-w-md">
          Add an interactive chatbot popover anchored to one side of your website
        </p>
      </main>

      {/* Floating Circular Avatar Launcher (Bottom-Right Corner when Popover is Closed) */}
      {!isPopoverOpen && (
        <button
          type="button"
          onClick={handleOpenChatbot}
          aria-label="Open chatbot"
          className="fixed bottom-5 right-5 z-50 w-16 h-16 rounded-full ring-4 ring-white shadow-[0_10px_30px_rgba(15,23,42,0.24)] hover:scale-105 active:scale-95 transition-transform cursor-pointer overflow-hidden"
        >
          <AgentAvatar className="w-full h-full" />
        </button>
      )}

      {/* Anchored Chatbot Popover Widget */}
      {isPopoverOpen && (
        <section
          aria-label="Personal Assistant Chatbot"
          className="fixed bottom-4 right-4 sm:bottom-5 sm:right-6 z-50 w-[360px] sm:w-[390px] h-[575px] max-h-[calc(100dvh-32px)] max-w-[calc(100vw-24px)] rounded-[24px] bg-white shadow-[0_16px_48px_rgba(15,23,42,0.2)] border border-slate-200/80 flex flex-col overflow-hidden"
        >
          {/* Slate-Indigo Top Header */}
          <div className="relative shrink-0 bg-[#64699A] text-white px-4 pt-3.5 pb-6 flex items-center justify-between">
            <div className="flex items-center gap-3 min-w-0">
              <AgentAvatar className="w-11 h-11 ring-2 ring-white/25" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-bold text-[15px] leading-tight truncate">
                    Rohit
                  </span>
                  <span className="inline-flex items-center justify-center rounded bg-white px-1.5 py-0.5 text-[10px] font-extrabold text-[#555A8B] leading-none">
                    AI
                  </span>
                </div>
                <p className="text-xs text-indigo-100/90 mt-0.5 truncate">
                  Personal Assistant
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {/* My Preferences Toggle */}
              <button
                type="button"
                onClick={handleTogglePreferences}
                title="My Bot Preferences"
                aria-label="My Preferences"
                className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                  isPrefsOpen
                    ? "bg-white text-[#555A8B]"
                    : "bg-white/15 hover:bg-white/25 text-white"
                }`}
              >
                <svg
                  className="w-3.5 h-3.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4"
                  />
                </svg>
              </button>
              <Link
                href="/admin/insights"
                title="View Policy Gaps Dashboard"
                className="px-2 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-[11px] font-semibold text-white/95 transition-colors"
              >
                Policy Gaps
              </Link>
              {/* Close Popover Button */}
              <button
                type="button"
                onClick={() => {
                  setIsPrefsOpen(false);
                  setIsPopoverOpen(false);
                }}
                aria-label="Close chatbot"
                className="w-7 h-7 rounded-lg bg-white text-[#1E293B] hover:bg-slate-100 flex items-center justify-center shadow-xs cursor-pointer"
              >
                <svg
                  className="w-4 h-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            </div>
          </div>

          {/* Curved White Inner Body */}
          <div className="relative -mt-3.5 flex-1 min-h-0 rounded-t-[20px] bg-white flex flex-col overflow-hidden">
            {/* Per-User "My Preferences" Popover Drawer */}
            {isPrefsOpen && (
              <div className="absolute inset-0 z-20 bg-white/98 backdrop-blur-xs flex flex-col p-4 overflow-y-auto">
                <div className="flex items-center justify-between border-b border-slate-200/80 pb-2.5">
                  <div>
                    <h2 className="text-sm font-bold text-[#0A1F44]">
                      My Bot Preferences
                    </h2>
                    <p className="text-[11px] text-[#555A8B]">
                      Private rules learned from your feedback only
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsPrefsOpen(false)}
                    aria-label="Close preferences"
                    className="text-xs font-semibold text-[#3B558E] hover:text-[#0A1F44] px-2 py-1 rounded-md hover:bg-slate-100 cursor-pointer"
                  >
                    Done
                  </button>
                </div>

                <div className="mt-3 flex-1 space-y-3">
                  {prefsLoading ? (
                    <div className="py-8 flex items-center justify-center gap-2 text-xs text-[#555A8B]">
                      <span className="h-3.5 w-3.5 border-2 border-[#64699A] border-t-transparent rounded-full animate-spin" />
                      <span>Loading your preferences...</span>
                    </div>
                  ) : prefsData.authenticated ? (
                    <>
                      <div className="rounded-xl bg-[#F3F4F9] px-3 py-2 flex items-center justify-between text-[11px] text-[#3B558E]">
                        <span className="font-semibold text-[#142149] truncate">
                          {prefsData.employeeName || prefsData.employeeEmail || "Signed-in Employee"}
                        </span>
                        <span className="shrink-0 font-medium">
                          👍 {prefsData.positiveCount} · 👎 {prefsData.negativeCount}
                        </span>
                      </div>

                      {prefsData.preferences.length > 0 ? (
                        <div className="space-y-2">
                          <p className="text-[11px] font-bold uppercase tracking-wide text-[#64699A]">
                            Active Response Rules ({prefsData.preferences.length}/5)
                          </p>
                          <ul className="space-y-1.5">
                            {prefsData.preferences.map((rule, idx) => (
                              <li
                                key={`pref-${idx}`}
                                className="rounded-xl border border-slate-200/80 bg-[#FAFBFD] px-3 py-2 text-xs text-[#142149] flex items-start justify-between gap-2"
                              >
                                <div className="flex items-start gap-2 min-w-0">
                                  <span className="text-[#64699A] font-bold select-none">
                                    &bull;
                                  </span>
                                  <span>{rule}</span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleRemovePreferenceRule(idx)
                                  }
                                  disabled={prefsSaving}
                                  title="Remove this preference"
                                  aria-label="Remove preference"
                                  className="text-slate-400 hover:text-rose-600 px-1 text-xs font-bold shrink-0 cursor-pointer disabled:opacity-50"
                                >
                                  &times;
                                </button>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : (
                        <div className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-[#555A8B]">
                          No personal style rules learned yet. Use 👍 / 👎 on answers
                          or add your own style rule below.
                        </div>
                      )}

                      <form
                        onSubmit={(e) => void handleAddCustomPreferenceRule(e)}
                        className="flex items-center gap-1.5"
                      >
                        <input
                          type="text"
                          value={newRuleInput}
                          onChange={(e) => setNewRuleInput(e.target.value)}
                          placeholder="Add style rule (e.g., Use short bullets)..."
                          maxLength={180}
                          className="flex-1 min-w-0 rounded-lg border border-slate-200 bg-[#FAFBFD] px-2.5 py-1.5 text-xs text-[#142149] focus:outline-none focus:border-[#64699A]"
                        />
                        <button
                          type="submit"
                          disabled={prefsSaving || !newRuleInput.trim()}
                          className="px-2.5 py-1.5 rounded-lg bg-[#64699A] hover:bg-[#555A8B] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer shrink-0"
                        >
                          Add
                        </button>
                      </form>

                      <button
                        type="button"
                        onClick={() => void handleResetMyPreferences()}
                        disabled={
                          prefsResetting ||
                          (prefsData.preferences.length === 0 &&
                            prefsData.positiveCount === 0 &&
                            prefsData.negativeCount === 0)
                        }
                        className="w-full py-2 px-3 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        {prefsResetting
                          ? "Resetting..."
                          : "Reset My Preferences"}
                      </button>
                    </>
                  ) : (
                    <div className="rounded-xl bg-[#F3F4F9] p-3.5 space-y-2.5 text-xs text-[#3B558E]">
                      <p className="font-semibold text-[#142149]">
                        Personal memory requires an employee profile
                      </p>
                      <p>
                        Sign in via Archemist Auth or link your registered work email
                        below so Rohit saves your private response preferences.
                      </p>
                      <form
                        onSubmit={(e) => void handleLinkEmployeeEmail(e)}
                        className="flex items-center gap-1.5"
                      >
                        <input
                          type="email"
                          value={prefsEmailInput}
                          onChange={(e) => setPrefsEmailInput(e.target.value)}
                          placeholder="you@archemist.in"
                          className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#142149] focus:outline-none focus:border-[#64699A]"
                        />
                        <button
                          type="submit"
                          className="px-2.5 py-1.5 rounded-lg bg-[#0066CC] hover:bg-[#0055B3] text-white text-xs font-semibold cursor-pointer"
                        >
                          Link
                        </button>
                      </form>
                    </div>
                  )}

                  {prefsStatus && (
                    <p className="text-[11px] font-medium text-[#3B558E] bg-[#ECEDF5] rounded-lg px-2.5 py-1.5">
                      {prefsStatus}
                    </p>
                  )}
                </div>
              </div>
            )}
            {/* TAB 1: CHAT VIEW */}
            {activeTab === "chat" ? (
              <>
                <div className="flex-1 min-h-0 overflow-y-auto px-4 pt-4 pb-2 space-y-3.5">
                  {messages.map((msg, msgIndex) => {
                    const isUser = msg.role === "user";
                    if (!isUser && msg.isStreaming && !msg.content) {
                      return null;
                    }
                    const canGiveFeedback =
                      !isUser &&
                      !msg.isWelcome &&
                      !msg.isStreaming &&
                      !msg.isError &&
                      Boolean(msg.content);
                    const messageFeedback = feedbackByMessageId[msg.id] || null;
                    const isPositiveLogged = messageFeedback === "positive";
                    const isNegativeLogged = messageFeedback === "negative";

                    return (
                      <div
                        key={msg.id}
                        className={`flex ${
                          isUser ? "justify-end" : "justify-start"
                        }`}
                      >
                        {isUser ? (
                          <div className="max-w-[82%] rounded-2xl bg-[#F3F2FA] text-[#1C233B] px-3.5 py-2 text-sm leading-relaxed">
                            <div className="whitespace-pre-wrap">
                              {msg.content}
                            </div>
                          </div>
                        ) : (
                          <div className="max-w-[92%] flex flex-col items-start">
                            <div
                              className={`text-sm leading-relaxed ${
                                msg.isError
                                  ? "rounded-xl bg-red-50 text-red-700 px-3 py-2 border border-red-200"
                                  : "text-[#142149]"
                              }`}
                            >
                              {renderMessageText(msg.content)}
                            </div>

                            {canGiveFeedback && (
                              <div className="mt-1 flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleMessageFeedback(
                                      msg,
                                      msgIndex,
                                      "positive"
                                    )
                                  }
                                  title={
                                    isPositiveLogged
                                      ? "Click again to undo or click thumbs down to switch"
                                      : "Mark answer as helpful"
                                  }
                                  aria-label="Thumbs up feedback"
                                  aria-pressed={isPositiveLogged}
                                  className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] transition-colors cursor-pointer ${
                                    isPositiveLogged
                                      ? "text-emerald-700 bg-emerald-50 hover:bg-emerald-100/80"
                                      : "text-[#8C95B3] hover:text-emerald-700 hover:bg-emerald-50/70"
                                  }`}
                                >
                                  <svg
                                    className="w-3.5 h-3.5"
                                    fill={
                                      isPositiveLogged ? "currentColor" : "none"
                                    }
                                    stroke="currentColor"
                                    strokeWidth="1.9"
                                    viewBox="0 0 24 24"
                                  >
                                    <path
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      d="M14 9V5a3 3 0 00-3-3l-4 9v11h11.28a2 2 0 002-1.7l1.38-9a2 2 0 00-2-2.3H14zM7 22H4a2 2 0 01-2-2v-7a2 2 0 012-2h3"
                                    />
                                  </svg>
                                  {isPositiveLogged && (
                                    <span className="font-medium">
                                      Preference saved
                                    </span>
                                  )}
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    handleMessageFeedback(
                                      msg,
                                      msgIndex,
                                      "negative"
                                    )
                                  }
                                  title={
                                    isNegativeLogged
                                      ? "Click again to undo or click thumbs up to switch"
                                      : "Mark answer as unhelpful"
                                  }
                                  aria-label="Thumbs down feedback"
                                  aria-pressed={isNegativeLogged}
                                  className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] transition-colors cursor-pointer ${
                                    isNegativeLogged
                                      ? "text-[#555A8B] bg-[#F3F4F9] hover:bg-[#E7E9F5]"
                                      : "text-[#8C95B3] hover:text-[#3B558E] hover:bg-slate-100"
                                  }`}
                                >
                                  <svg
                                    className="w-3.5 h-3.5"
                                    fill={
                                      isNegativeLogged ? "currentColor" : "none"
                                    }
                                    stroke="currentColor"
                                    strokeWidth="1.9"
                                    viewBox="0 0 24 24"
                                  >
                                    <path
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      d="M10 15v4a3 3 0 003 3l4-9V2H5.72a2 2 0 00-2 1.7l-1.38 9a2 2 0 002 2.3H10zm7-13h2.67A2.31 2.31 0 0122 4v7a2.31 2.31 0 01-2.33 2H17"
                                    />
                                  </svg>
                                  {isNegativeLogged && (
                                    <span className="font-medium">
                                      Feedback logged
                                    </span>
                                  )}
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {/* Quick-Ask Suggestions when conversation only has the welcome message */}
                  {messages.length <= 1 && !isStreaming && (
                    <div className="pt-2 flex flex-wrap gap-1.5">
                      {SAMPLE_QUESTIONS.map((sample) => (
                        <button
                          key={sample}
                          type="button"
                          onClick={() => submitQuestion(sample)}
                          className="text-left text-[11px] px-2.5 py-1.5 rounded-xl bg-[#F3F4F9] hover:bg-[#E7E9F5] text-[#2B3D70] transition-colors cursor-pointer"
                        >
                          {sample}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Streaming indicator with Pause option */}
                  {isStreaming && (
                    <div className="flex items-center gap-2.5 text-xs text-[#555A8B] py-1">
                      <span className="h-3.5 w-3.5 border-2 border-[#64699A] border-t-transparent rounded-full animate-spin" />
                      <span>Thinking...</span>
                      <button
                        type="button"
                        onClick={handlePauseSearch}
                        className="px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-[#1E2B58] font-medium cursor-pointer"
                      >
                        Pause
                      </button>
                    </div>
                  )}

                  <div ref={chatEndRef} />
                </div>

                {/* Pill Input Bar */}
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    submitQuestion(questionInput);
                  }}
                  className="shrink-0 mx-3 mb-3 px-3.5 py-1.5 rounded-full bg-[#E3E6F0] flex items-center gap-2"
                >
                  <input
                    ref={questionInputRef}
                    type="text"
                    value={questionInput}
                    onChange={(event) => setQuestionInput(event.target.value)}
                    placeholder="Type here"
                    className="flex-1 min-w-0 bg-transparent text-sm text-[#142149] placeholder:text-[#7883A5] focus:outline-none py-1"
                  />

                  {isStreaming ? (
                    <button
                      type="button"
                      onClick={handlePauseSearch}
                      title="Pause response"
                      className="w-8 h-8 rounded-full bg-[#D07A1E] hover:bg-[#b86917] text-white flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <svg
                        className="w-3.5 h-3.5"
                        fill="currentColor"
                        viewBox="0 0 20 20"
                      >
                        <path d="M5.5 3.5A1.5 1.5 0 017 5v10a1.5 1.5 0 01-3 0V5a1.5 1.5 0 011.5-1.5zm9 0A1.5 1.5 0 0116 5v10a1.5 1.5 0 01-3 0V5a1.5 1.5 0 011.5-1.5z" />
                      </svg>
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={!questionInput.trim()}
                      aria-label="Send message"
                      className="w-8 h-8 rounded-full bg-[#0066CC] hover:bg-[#0055B3] disabled:opacity-50 text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                    >
                      <svg
                        className="w-4 h-4"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.2"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M5 12h14M13 5l7 7-7 7"
                        />
                      </svg>
                    </button>
                  )}
                </form>
              </>
            ) : (
              /* TAB 2: HISTORY VIEW */
              <div className="flex-1 min-h-0 overflow-y-auto px-3.5 pt-3.5 pb-3 space-y-2.5">
                <div className="flex items-center justify-between px-1 mb-1">
                  <span className="text-xs font-semibold text-[#555A8B]">
                    Conversations ({sortedSessions.length})
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={handleNewChat}
                      className="text-xs font-semibold text-[#0066CC] hover:underline cursor-pointer"
                    >
                      + New Chat
                    </button>
                    <button
                      type="button"
                      onClick={clearAllHistory}
                      className="text-xs font-semibold text-red-600 hover:underline cursor-pointer"
                    >
                      Clear All
                    </button>
                  </div>
                </div>

                {sortedSessions.map((session) => {
                  const isCurrent = session.id === activeSessionId;
                  const lastMsg =
                    session.messages[session.messages.length - 1] ||
                    createWelcomeMessage();
                  const previewText = stripSectionCitations(
                    lastMsg.content || "Hello again! How can I help?"
                  );

                  return (
                    <div
                      key={session.id}
                      onClick={() => switchSession(session.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          switchSession(session.id);
                        }
                      }}
                      className="group rounded-2xl bg-[#ECEDF5] hover:bg-[#E2E4F0] p-3.5 flex items-start gap-3 transition-colors cursor-pointer"
                    >
                      <div className="w-9 h-9 rounded-full bg-[#878CB4] text-white flex items-center justify-center shrink-0 mt-0.5">
                        <svg
                          className="w-4 h-4"
                          fill="currentColor"
                          viewBox="0 0 20 20"
                        >
                          <path d="M2 5a2 2 0 012-2h12a2 2 0 012 2v7a2 2 0 01-2 2H6l-4 4V5z" />
                        </svg>
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-bold text-[#142149] truncate">
                            {formatHistoryDate(session.updatedAt)}
                          </p>
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              deleteSession(session.id);
                            }}
                            title="Delete this chat"
                            aria-label="Delete conversation"
                            className="p-1 rounded-md text-[#6D7797] hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer shrink-0"
                          >
                            <svg
                              className="w-3.5 h-3.5"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              viewBox="0 0 24 24"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                d="M3 6h18M8 6V4h8v2m-9 0l1 14h8l1-14M10 10v6m4-6v6"
                              />
                            </svg>
                          </button>
                        </div>
                        <p className="text-xs text-[#1E2B58] truncate mt-0.5">
                          {previewText}
                        </p>
                        <div className="mt-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[#47537B]">
                          {isCurrent && (
                            <>
                              <span className="h-2 w-2 rounded-full bg-[#1C2D5E]" />
                              <span>Current</span>
                              <span aria-hidden="true">&middot;</span>
                            </>
                          )}
                          <span>{formatHistoryTime(session.updatedAt)}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Bottom Navigation Bar (ONLY 2 Tabs: Chat & History — No Voice) */}
            <div className="shrink-0 grid grid-cols-2 border-t border-slate-200/80 bg-white">
              <button
                type="button"
                onClick={() => setActiveTab("chat")}
                className={`py-2.5 flex flex-col items-center justify-center gap-1 text-xs transition-colors cursor-pointer ${
                  activeTab === "chat"
                    ? "border-t-2 border-[#16234D] text-[#16234D] font-semibold"
                    : "text-[#6D7797] hover:text-[#16234D]"
                }`}
              >
                <svg
                  className="w-4 h-4"
                  fill="currentColor"
                  viewBox="0 0 20 20"
                >
                  <path d="M2 5a2 2 0 012-2h12a2 2 0 012 2v7a2 2 0 01-2 2H6l-4 4V5z" />
                </svg>
                <span>Chat</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("history")}
                className={`py-2.5 flex flex-col items-center justify-center gap-1 text-xs transition-colors cursor-pointer ${
                  activeTab === "history"
                    ? "border-t-2 border-[#16234D] text-[#16234D] font-semibold"
                    : "text-[#6D7797] hover:text-[#16234D]"
                }`}
              >
                <svg
                  className="w-4 h-4"
                  fill="currentColor"
                  viewBox="0 0 20 20"
                >
                  <path
                    fillRule="evenodd"
                    d="M10 18a8 8 0 100-16 8 8 0 000 16zm.75-12.25a.75.75 0 00-1.5 0v4.5c0 .414.336.75.75.75h3a.75.75 0 000-1.5h-2.25V5.75z"
                    clipRule="evenodd"
                  />
                </svg>
                <span>History</span>
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
