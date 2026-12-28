"use client";
import { ProgressBar } from "./ui/progress-bar";

import { useDraftWarning } from "./use-draft-warning";
import { Button, Input, Textarea } from "./ui/controls";
import { SectionNav } from "./ui/section-nav";
import { IconButton } from "./ui/icon-button";
import Link from "next/link";
import { FormEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useEditorWrite } from "./editor/use-editor-write";
import { waitForPolledJob } from "../_lib/job-polling.mts";
import { ApiError, apiRequest } from "../_lib/api";
import { loadPublicUserProfile, type AITokenBalance, type OnlineStatus } from "../_lib/user-api";
import { SectionStatus } from "./section-status";
import { useSectionData } from "./use-section-data";
import { hasPermission, useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { LoginRequiredState, PageFeedback } from "./page-feedback";
import { normalizeInternalPath } from "../_lib/navigation";
import { realtimeQueryCoordinator, realtimeQueryKeys } from "../_lib/realtime-query-cache.mts";
import { OnlineStatusDot, UserAvatar } from "./user-avatar";

type NotificationKind = "system" | "reply_mention" | "comment_watch_reply" | "review" | "new_follower";

type NotificationItem = {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  sourceLocale: string;
  read: boolean;
  data: Record<string, unknown>;
  actors: Array<{ id: string; username: string }>;
  createdAt: string;
  updatedAt: string;
  translationAllowed: boolean;
};

type NotificationPage = {
  items: NotificationItem[];
  limit: number;
  hasMore: boolean;
  nextCursor: string;
};

type Conversation = {
  id: string;
  partnerId: string;
  username: string;
  avatarUrl: string;
  onlineStatus: OnlineStatus;
  lastMessage: string;
  lastAt?: string;
  unreadCount: number;
  canMessage: boolean;
};

type ConversationPage = {
  items: Conversation[];
  limit: number;
  hasMore: boolean;
  nextCursor: string;
};

type DirectMessage = {
  id: string;
  conversationId: string;
  senderId: string;
  recipientId: string;
  body: string;
  readAt?: string;
  createdAt: string;
};

type DirectMessagePage = {
  items: DirectMessage[];
  limit: number;
  hasMore: boolean;
  nextCursor: string;
};

type MessageTimeline = { loaded: DirectMessage[]; acknowledged: DirectMessage[] };

type Translation = { title: string; body: string };
type NotificationTarget = { href: string; label: string };

const notificationKinds: NotificationKind[] = ["system", "reply_mention", "comment_watch_reply", "review", "new_follower"];
const emptyNotificationPage = (): NotificationPage => ({ items: [], limit: 50, hasMore: false, nextCursor: "" });
const emptyConversationPage = (): ConversationPage => ({ items: [], limit: 30, hasMore: false, nextCursor: "" });
const emptyDirectMessagePage = (): DirectMessagePage => ({ items: [], limit: 100, hasMore: false, nextCursor: "" });
const emptyTimeline = (): MessageTimeline => ({ loaded: [], acknowledged: [] });

function mergeMessagePage(current: MessageTimeline, items: DirectMessage[], placement: "latest" | "older" | "newer"): MessageTimeline {
  let loaded = items;
  if (placement !== "latest") {
    const existing = new Set(current.loaded.map((item) => item.id));
    const additions = items.filter((item) => !existing.has(item.id));
    loaded = placement === "older" ? [...additions, ...current.loaded] : [...current.loaded, ...additions];
  }
  const received = new Set(items.map((item) => item.id));
  return { loaded, acknowledged: current.acknowledged.filter((item) => !received.has(item.id)) };
}


type Feed<T> = { items: T[]; limit: number; hasMore: boolean; nextCursor: string };

function useInboxPages<T extends { id: string }>(scope: string, empty: () => Feed<T>, first: () => Promise<Feed<T>>, more: (page: Feed<T>, signal: AbortSignal) => Promise<Feed<T>>) {
  const [page, setPage] = useState(empty);
  const [ready, setReady] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failure, setFailure] = useState<{ error: unknown; append: boolean }>();
  const sequence = useRef(0);
  const tail = useRef<AbortController | null>(null);
  const expanded = useRef(false);

  useLayoutEffect(() => () => {
    sequence.current++;
    tail.current?.abort();
    tail.current = null;
    expanded.current = false;
  }, [scope]);

  const reset = () => {
    setPage(empty());
    setReady(false);
    setFailure(undefined);
    setLoadingMore(false);
  };

  const [loadedScope, setLoadedScope] = useState(scope);
  if (loadedScope !== scope) {
    setLoadedScope(scope);
    reset();
  }

  const reload = useCallback(async () => {
    const version = ++sequence.current;
    setFailure(current => current?.append ? current : undefined);
    try {
      const result = await first();
      if (version !== sequence.current) return;
      const keepTail = expanded.current && result.hasMore;
      if (!result.hasMore) expanded.current = false;
      setPage(current => {
        if (!result.hasMore) return result;
        const ids = new Set(result.items.map(item => item.id));
        return { ...(keepTail ? current : result), items: [...result.items, ...current.items.filter(item => !ids.has(item.id))] };
      });
      setReady(true);
    } catch (error) {
      if (version === sequence.current) setFailure({ error, append: false });
    }
  }, [first]);

  async function append() {
    if (!page.hasMore || !page.nextCursor || tail.current) return;
    const controller = new AbortController();
    tail.current = controller;
    setLoadingMore(true);
    setFailure(undefined);
    try {
      const result = await more(page, controller.signal);
      if (controller.signal.aborted) return;
      expanded.current = true;
      setPage(current => {
        const ids = new Set(current.items.map(item => item.id));
        return { ...result, items: [...current.items, ...result.items.filter(item => !ids.has(item.id))] };
      });
    } catch (error) {
      if (!controller.signal.aborted) setFailure({ error, append: true });
    } finally {
      if (tail.current === controller) {
        tail.current = null;
        setLoadingMore(false);
      }
    }
  }
  return { page, setPage, reset, reload, append, ready, loadingMore, failure, retry: failure?.append ? append : reload };
}

function useNotificationPages(kind: NotificationKind, token: string, owner: string) {
  return useInboxPages(kind, emptyNotificationPage, useCallback(() => realtimeQueryCoordinator.readQuery(
    realtimeQueryKeys.notifications(owner, kind),
    () => apiRequest<NotificationPage>(`/api/v1/notifications?kind=${kind}`, {}, token),
    { maxAgeMs: 1_000 },
  ), [kind, owner, token]), (page, signal) => apiRequest<NotificationPage>(
    `/api/v1/notifications?kind=${kind}&limit=${page.limit}&cursor=${encodeURIComponent(page.nextCursor)}`, { signal }, token));
}

function useConversationPages(token: string, owner: string) {
  return useInboxPages(owner, emptyConversationPage, useCallback(() => realtimeQueryCoordinator.readQuery(
    realtimeQueryKeys.conversations(owner),
    () => apiRequest<ConversationPage>("/api/v1/messages/conversations?limit=30", {}, token),
    { maxAgeMs: 1_000 },
  ), [owner, token]), (page, signal) => apiRequest<ConversationPage>(
    `/api/v1/messages/conversations?limit=${page.limit}&cursor=${encodeURIComponent(page.nextCursor)}`, { signal }, token));
}

function useNotificationTranslation(notifications: NotificationPage, token: string) {
  const { t, locale } = useI18n();
  const [translations, setTranslations] = useState<Record<string, Translation>>({});
  const translationWrite = useEditorWrite();
  const [translatingID, setTranslatingID] = useState<string | null>(null);
  const [aiBalanceSnapshot, setAIBalanceSnapshot] = useState<{ token: string; balance: AITokenBalance } | null>(null);
  const [status, setStatus] = useState("");
  const hasTranslatableNotifications = notifications.items.some((item) => item.translationAllowed);
  const aiBalance = aiBalanceSnapshot?.token === token ? aiBalanceSnapshot.balance : null;
  const hasCurrentAIBalance = aiBalance !== null;
  const loadBalance = useCallback(async (signal?: AbortSignal) => {
    if (!token) return;
    const balance = await apiRequest<AITokenBalance>("/api/v1/notifications/ai-balance", { signal }, token);
    if (signal?.aborted) return;
    setAIBalanceSnapshot({ token, balance });
  }, [token]);

  useEffect(() => {
    if (!hasTranslatableNotifications || hasCurrentAIBalance) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void loadBalance(controller.signal).catch((error) => {
        if (!controller.signal.aborted) setStatus(error instanceof Error ? error.message : t("messages.loadFailed"));
      });
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [hasCurrentAIBalance, hasTranslatableNotifications, loadBalance, t]);

  async function translate(item: NotificationItem) {
    if (!token || translatingID || !item.translationAllowed) return;
    const request = translationWrite.beginWrite();
    if (!request) return;
    setTranslatingID(item.id);
    setStatus("");
    let balanceRefreshNeeded = false;
    let translationFailed = false;
    try {
      const started = await apiRequest<{ cached: boolean; original?: boolean; countsTowardDailyTokenQuota?: boolean; taskId?: string; translation?: Translation }>(
        `/api/v1/notifications/${item.id}/translate`,
        { method: "POST", signal: request.signal, body: JSON.stringify({ targetLocale: locale }) },
        token,
      );
      if (request.signal.aborted) return;
      balanceRefreshNeeded = !started.cached && !started.original && started.countsTowardDailyTokenQuota !== false;
      let translation = started.translation;
      if (!started.cached && started.taskId) {
        translation = await waitForTranslation(started.taskId, token, request.signal);
      }
      if (!translation) throw new Error(t("messages.translationFailed"));
      if (!request.signal.aborted) setTranslations((current) => ({ ...current, [`${locale}:${item.id}`]: translation! }));
    } catch (error) {
      if (request.signal.aborted) return;
      translationFailed = true;
      setStatus(error instanceof Error ? error.message : t("messages.translationFailed"));
    } finally {
      if (balanceRefreshNeeded && !request.signal.aborted) {
        try {
          await loadBalance(request.signal);
        } catch (error) {
          if (!translationFailed && !request.signal.aborted) setStatus(error instanceof Error ? error.message : t("messages.loadFailed"));
        }
      }
      if (translationWrite.finishWrite(request)) setTranslatingID(null);
    }
  }
  return { translations, translate, translatingID, aiBalance, hasCurrentAIBalance, hasTranslatableNotifications, status };
}

type Mode = "notifications" | "chats";

function useMessageTimeline(initial: Mode, loadConversations: () => Promise<void>) {
  const { t } = useI18n();
  const { token, user } = useAuthSnapshot();
  const [mode, setMode] = useState<Mode>(initial);
  const activeMode = useRef(mode);
  const modeRevision = useRef(0);
  const [selectedConversationID, setSelectedConversationID] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<MessageTimeline>(emptyTimeline);
  const [messageHistory, setMessageHistory] = useState<DirectMessagePage>(emptyDirectMessagePage);
  const [status, setStatus] = useState("");
  const lastLoadedMessageID = useRef("");
  const selectedConversationIDRef = useRef<string | null>(null);
  const messagesLoadingConversationRef = useRef("");
  const messageRefreshSequenceRef = useRef(0);
  const messageRequestAbortRef = useRef<AbortController | null>(null);
  const olderMessageRequestAbortRef = useRef<AbortController | null>(null);
  const messageRequestVersionRef = useRef(0);
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);

  const reportLoadError = useCallback((error: unknown) => {
    setStatus(error instanceof Error ? error.message : t("messages.loadFailed"));
  }, [t]);

  const log = useRef<HTMLDivElement>(null);
  const stickToEnd = useRef(true);
  const anchor = useRef<{ element: Element; y: number } | null>(null);
  const title = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    selectedConversationIDRef.current = selectedConversationID;
  }, [selectedConversationID]);

  const invalidateMessageRequests = useCallback(() => {
    messageRequestVersionRef.current++;
    messageRequestAbortRef.current?.abort();
    messageRequestAbortRef.current = null;
    olderMessageRequestAbortRef.current?.abort();
    olderMessageRequestAbortRef.current = null;
    messagesLoadingConversationRef.current = "";
  }, []);

  useLayoutEffect(() => () => {
    selectedConversationIDRef.current = null;
    modeRevision.current++;
    invalidateMessageRequests();
  }, [invalidateMessageRequests]);

  const chooseMode = useCallback((next: "notifications" | "chats") => {
    modeRevision.current++;
    activeMode.current = next;
    if (next !== "chats") {
      invalidateMessageRequests();
      setLoadingOlderMessages(false);
    }
    setMode(next);
  }, [invalidateMessageRequests]);

  const canReadConversation = useCallback((id: string) =>
    activeMode.current === "chats" && selectedConversationIDRef.current === id && document.visibilityState === "visible", []);

  const selectConversation = useCallback((conversationID: string | null) => {
    modeRevision.current++;
    if (selectedConversationIDRef.current === conversationID) return;
    invalidateMessageRequests();
    selectedConversationIDRef.current = conversationID;
    lastLoadedMessageID.current = "";
    setTimeline(emptyTimeline());
    setMessageHistory(emptyDirectMessagePage());
    setStatus("");
    stickToEnd.current = true;
    anchor.current = null;
    setLoadingOlderMessages(false);
    setSelectedConversationID(conversationID);
  }, [invalidateMessageRequests]);

  const loadMessages = useCallback(async (conversationID: string) => {
    if (!token || !canReadConversation(conversationID)) return;
    const refreshSequence = ++messageRefreshSequenceRef.current;
    if (messagesLoadingConversationRef.current === conversationID) return;
    messageRequestAbortRef.current?.abort();
    const requestController = new AbortController();
    messageRequestAbortRef.current = requestController;
    const requestVersion = ++messageRequestVersionRef.current;
    messagesLoadingConversationRef.current = conversationID;
    try {
      let observedRefreshSequence = refreshSequence;
      do {
        if (!canReadConversation(conversationID)) return;
        let afterID = lastLoadedMessageID.current;
        if (!afterID) {
          const page = await apiRequest<DirectMessagePage>(`/api/v1/messages/conversations/${conversationID}?limit=100`, { signal: requestController.signal }, token);
          if (requestController.signal.aborted || selectedConversationIDRef.current !== conversationID || requestVersion !== messageRequestVersionRef.current) return;
          setTimeline((current) => mergeMessagePage(current, page.items, "latest"));
          setMessageHistory(page);
          lastLoadedMessageID.current = page.items.at(-1)?.id ?? "";
        } else {
          let page: DirectMessagePage;
          do {
            if (!canReadConversation(conversationID)) return;
            page = await apiRequest<DirectMessagePage>(`/api/v1/messages/conversations/${conversationID}?limit=100&after=${encodeURIComponent(afterID)}`, { signal: requestController.signal }, token);
            if (requestController.signal.aborted || selectedConversationIDRef.current !== conversationID || requestVersion !== messageRequestVersionRef.current) return;
            if (page.items.length > 0) {
              afterID = page.items.at(-1)!.id;
              lastLoadedMessageID.current = afterID;
              setTimeline((current) => mergeMessagePage(current, page.items, "newer"));
            }
          } while (page.hasMore && page.items.length > 0);
        }
        if (observedRefreshSequence === messageRefreshSequenceRef.current) break;
        observedRefreshSequence = messageRefreshSequenceRef.current;
      } while (selectedConversationIDRef.current === conversationID);
    } catch (error) {
      if (requestController.signal.aborted) return;
      throw error;
    } finally {
      if (messageRequestAbortRef.current === requestController) {
        messageRequestAbortRef.current = null;
        messagesLoadingConversationRef.current = "";
      }
    }
  }, [canReadConversation, token]);

  async function loadOlderMessages() {
    if (!token || !selectedConversationID || !canReadConversation(selectedConversationID) || !messageHistory.hasMore || !messageHistory.nextCursor || loadingOlderMessages) return;
    const conversationID = selectedConversationID;
    olderMessageRequestAbortRef.current?.abort();
    const requestController = new AbortController();
    olderMessageRequestAbortRef.current = requestController;
    setLoadingOlderMessages(true);
    try {
      const result = await apiRequest<DirectMessagePage>(`/api/v1/messages/conversations/${conversationID}?limit=${messageHistory.limit}&cursor=${encodeURIComponent(messageHistory.nextCursor)}`, { signal: requestController.signal }, token);
      if (requestController.signal.aborted || selectedConversationIDRef.current !== conversationID) return;
      const first = log.current?.querySelector("[data-message]");
      if (first) anchor.current = { element: first, y: first.getBoundingClientRect().top };
      setTimeline((current) => mergeMessagePage(current, result.items, "older"));
      setMessageHistory(result);
    } catch (error) {
      if (requestController.signal.aborted) return;
      setStatus(error instanceof Error ? error.message : t("messages.loadFailed"));
    } finally {
      if (olderMessageRequestAbortRef.current === requestController) {
        olderMessageRequestAbortRef.current = null;
        setLoadingOlderMessages(false);
      }
    }
  }

  useEffect(() => {
    if (mode !== "chats" || !selectedConversationID || !token || !user) return;
    const controller = new AbortController();
    const onError = (error: unknown) => { if (!controller.signal.aborted) reportLoadError(error); };
    const presence = () => {
      if (!canReadConversation(selectedConversationID)) return;
      void apiRequest(`/api/v1/messages/conversations/${selectedConversationID}/presence`, { method: "PUT", signal: controller.signal }, token).catch(onError);
    };
    const refresh = () => {
      if (!canReadConversation(selectedConversationID)) return;
      void loadMessages(selectedConversationID).catch(onError);
      void loadConversations().catch(onError);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        refresh();
        presence();
      } else {
        invalidateMessageRequests();
        setLoadingOlderMessages(false);
      }
    };
    const initialTimer = window.setTimeout(onVisibilityChange, 0);
    const timer = window.setInterval(refresh, 60_000);
    const presenceTimer = window.setInterval(presence, 20_000);
    document.addEventListener("visibilitychange", onVisibilityChange);
    const unsubscribeMessages = realtimeQueryCoordinator.subscribe(
      realtimeQueryKeys.messages(user.id, selectedConversationID),
      () => {
        if (!canReadConversation(selectedConversationID)) {
          realtimeQueryCoordinator.invalidate(realtimeQueryKeys.unreadSummary(user.id));
          return;
        }
        void loadMessages(selectedConversationID).catch(error => {
          onError(error);
          realtimeQueryCoordinator.invalidate(realtimeQueryKeys.unreadSummary(user.id));
        });
      },
    );
    return () => {
      controller.abort();
      invalidateMessageRequests();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.clearTimeout(initialTimer);
      window.clearInterval(timer);
      window.clearInterval(presenceTimer);
      unsubscribeMessages();
    };
  }, [canReadConversation, invalidateMessageRequests, loadConversations, loadMessages, mode, reportLoadError, selectedConversationID, token, user]);

  useLayoutEffect(() => {
    const node = log.current;
    if (!node) return;
    if (anchor.current?.element.isConnected) {
      node.scrollTop += anchor.current.element.getBoundingClientRect().top - anchor.current.y;
      anchor.current = null;
    } else if (stickToEnd.current) node.scrollTop = node.scrollHeight;
  }, [mode, timeline]);

  useLayoutEffect(() => {
    if (mode !== "chats" || !selectedConversationID) return;
    const heading = title.current;
    heading?.focus({ preventScroll: true });
    const viewport = window.visualViewport;
    function fit() {
      const pane = heading?.closest("section");
      if (!pane || window.innerWidth >= 1024) return;
      const height = viewport?.height ?? window.innerHeight;
      const header = document.querySelector(".site-header")?.getBoundingClientRect().height ?? 64;
      pane.style.setProperty("--chat-height", Math.max(180, height - header - 24) + "px");
      const bottom = pane.getBoundingClientRect().bottom - (viewport?.offsetTop ?? 0);
      // The footer lets a long directory scroll past the top of a newly opened
      // thread. Bring the focused pane back below the header in either direction.
      if (bottom > height || (bottom < height - 8 && pane.contains(document.activeElement))) {
        window.scrollBy({ top: bottom - height + 8, behavior: "instant" });
      }
      if (stickToEnd.current && log.current) log.current.scrollTop = log.current.scrollHeight;
    }
    fit();
    viewport?.addEventListener("resize", fit);
    window.addEventListener("resize", fit);
    return () => {
      viewport?.removeEventListener("resize", fit);
      window.removeEventListener("resize", fit);
    };
  }, [mode, selectedConversationID]);

  const receipts = useRef(new Set<string>());
  useEffect(() => {
    if (mode !== "chats" || !selectedConversationID || !user || !log.current) return;
    const owner = user.id;
    const pending = new Set<string>();
    let timer = 0;
    async function flush() {
      if (!selectedConversationID || !canReadConversation(selectedConversationID)) return;
      const messageIds = [...pending].filter(id => !receipts.current.has(id)).slice(0, 100);
      for (const id of messageIds) { receipts.current.add(id); pending.delete(id); }
      if (!messageIds.length) return;
      try {
        await apiRequest(`/api/v1/messages/conversations/${selectedConversationID}/read`,
          { method: "POST", body: JSON.stringify({ messageIds }) }, token);
        realtimeQueryCoordinator.invalidate(realtimeQueryKeys.unreadSummary(owner));
        realtimeQueryCoordinator.invalidate(realtimeQueryKeys.conversations(owner));
      } catch (error) {
        for (const id of messageIds) receipts.current.delete(id);
        if (canReadConversation(selectedConversationID)) reportLoadError(error);
      }
      if (pending.size) void flush();
    }
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const id = entry.target.getAttribute("data-unread");
        if (entry.isIntersecting && id && !receipts.current.has(id)) pending.add(id);
      }
      if (pending.size) {
        window.clearTimeout(timer);
        timer = window.setTimeout(flush, 60);
      }
    });
    log.current.querySelectorAll("[data-unread]").forEach(element => observer.observe(element));
    document.addEventListener("visibilitychange", flush);
    return () => {
      document.removeEventListener("visibilitychange", flush);
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [mode, selectedConversationID, user, token, timeline, canReadConversation, reportLoadError]);

  function acknowledge(conversationID: string, message: DirectMessage) {
    if (selectedConversationIDRef.current !== conversationID) return;
    stickToEnd.current = true;
    setTimeline(current => [...current.loaded, ...current.acknowledged].some(item => item.id === message.id)
      ? current : { ...current, acknowledged: [...current.acknowledged, message] });
    void loadMessages(conversationID).catch(reportLoadError);
  }
  const beginLaunch = useCallback(() => {
    const revision = ++modeRevision.current;
    return () => revision === modeRevision.current;
  }, []);
  function trackScroll(el: HTMLDivElement) {
    stickToEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 32;
  }
  return { selectedConversationID, selectConversation, mode, chooseMode, beginLaunch, timeline, messageHistory,
    loadingOlderMessages, loadOlderMessages, acknowledge, log, title, trackScroll, status, reportLoadError };
}
type Draft = { body: string; key: string };

function useMessageDrafts() {
  const { token, user } = useAuthSnapshot();
  const { t } = useI18n();
  const [drafts, setDrafts] = useState(new Map<string, Draft>());
  useDraftWarning([...drafts.values()].some(draft => !!draft.body.trim()), true);
  const [results, setResults] = useState<Record<string, { key?: string; sending?: boolean; status?: string; denied?: boolean }>>({});
  const sending = useRef(new Set<string>());

  function edit(id: string, body: string) {
    const key = crypto.randomUUID();
    setDrafts(current => new Map(current).set(id, { body, key }));
    setResults(current => ({ ...current, [id]: { key, sending: current[id]?.sending, denied: !!body && current[id]?.denied } }));
  }

  async function send(id: string, acknowledge: (id: string, message: DirectMessage) => void) {
    const draft = drafts.get(id);
    if (!draft?.body.trim() || !user || !token || sending.current.has(id)) return;
    sending.current.add(id);
    setResults(current => ({ ...current, [id]: { key: draft.key, sending: true } }));
    let message: DirectMessage;
    try {
      const response = await apiRequest<{ message: DirectMessage }>(
        `/api/v1/messages/conversations/${id}`,
        { method: "POST", headers: { "Idempotency-Key": draft.key }, body: JSON.stringify({ body: draft.body }) }, token);
      message = response.message;
    } catch (error) {
      const denied = error instanceof ApiError && error.status === 403;
      setResults(current => ({ ...current, [id]: current[id]?.key !== draft.key ? { key: current[id]?.key, denied } : { key: draft.key, denied, status: denied ? t("social.unavailable") : error instanceof Error ? error.message : t("messages.sendFailed") } }));
      return;
    } finally {
      sending.current.delete(id);
    }
    setResults(current => ({ ...current, [id]: current[id]?.key === draft.key ? { status: t("social.sent") } : { key: current[id]?.key } }));
    setDrafts(current => {
      if (current.get(id) !== draft) return current;
      const next = new Map(current);
      next.delete(id);
      return next;
    });
    acknowledge(id, message);
    realtimeQueryCoordinator.invalidate(realtimeQueryKeys.conversations(user.id));
  }
  function allow(id: string) {
    setResults(current => ({ ...current, [id]: { key: current[id]?.key } }));
  }
  return { drafts, edit, send, results, allow };
}

function Composer({ conversation, drafts, acknowledge }: {
  conversation: Conversation; drafts: ReturnType<typeof useMessageDrafts>; acknowledge: (id: string, message: DirectMessage) => void;
}) {
  const { t } = useI18n();
  const { token, user } = useAuthSnapshot();
  const { id, partnerId } = conversation;
  const permitted = hasPermission(user, "user.message.send");
  const allowed = conversation.canMessage && permitted;
  const eligibility = useSectionData(useCallback((signal: AbortSignal) =>
    loadPublicUserProfile(partnerId, token, signal), [partnerId, token]), allowed);
  const result = drafts.results[id];
  const body = drafts.drafts.get(id)?.body ?? "";
  const canSend = allowed && eligibility.data?.canMessage && eligibility.data.id === partnerId && !result?.denied && !eligibility.error && !eligibility.loading;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!body.trim()) {
      event.currentTarget.querySelector("textarea")?.focus();
      return;
    }
    if (canSend) void drafts.send(id, acknowledge);
  }
  return <div className="shrink-0 border-t border-[var(--line)] p-3 pb-[max(.75rem,env(safe-area-inset-bottom))]">
    {allowed && <SectionStatus {...eligibility} retry={eligibility.refresh} />}
    {result?.status && <p role="status" className="text-sm">{result.status}</p>}
    {!canSend && body && <div className="grid gap-2">
      <Textarea aria-label={t("messages.messagePlaceholder")} value={body} readOnly rows={3} />
      <div className="flex gap-2">
        {allowed && <Button disabled={eligibility.loading} onClick={async () => {
          const partner = await eligibility.refresh();
          if (partner?.id === partnerId && partner.canMessage) drafts.allow(id);
        }}>{t("common.retry")}</Button>}
        <Button onClick={() => { if (window.confirm(t("common.discardChangesConfirm"))) drafts.edit(id, ""); }}>{t("common.clear")}</Button>
      </div>
    </div>}
    {canSend ? <form className="flex items-end gap-2" onSubmit={submit}>
      <Textarea name="body" aria-label={t("messages.messagePlaceholder")} className="min-w-0 flex-1"
        rows={3} required maxLength={4000} value={body} autoComplete="off"
        placeholder={t("messages.messagePlaceholder")} onChange={event => drafts.edit(id, event.target.value)} />
      <Button variant="primary" busy={result?.sending} type="submit">{t("messages.send")}</Button>
    </form> : !result?.denied && !eligibility.loading && !eligibility.error ?
      <p role="status" className="text-sm text-[var(--muted)]">{t(permitted ? "browse.restricted" : "browse.unavailable")}</p> : null}
  </div>;
}

function consumeTarget() {
  const url = new URL(location.href);
  if (!url.searchParams.has("user")) return;
  url.searchParams.delete("user");
  url.searchParams.set("tab", "chats");
  window.history.replaceState(null, "", url.pathname + url.search + url.hash);
}

export function MessagesCenter() {
  const { generation, token, user } = useAuthSnapshot();
  return <MessagesCenterSession key={`${generation}:${user?.id || "guest"}:${token || "guest"}`} />;
}

function MessagesCenterSession() {
  const { t, locale } = useI18n();
  const { ready, token, user } = useAuthSnapshot();
  const searchParams = useSearchParams();
  const targetUserID = searchParams.get("user") ?? "";
  const requestedMode: Mode = targetUserID || searchParams.get("tab") === "chats" ? "chats" : "notifications";
  const kind = notificationKinds.find(item => item === searchParams.get("kind")) ?? "system";
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [markingAllRead, setMarkingAllRead] = useState(false);
  const [status, setStatus] = useState("");
  const inbox = useNotificationPages(kind, token, user?.id ?? "");
  const directory = useConversationPages(token, user?.id ?? "");
  const { page: notifications, reload: loadNotifications, loadingMore: loadingMoreNotifications, append: loadMoreNotifications, setPage: setNotifications } = inbox;
  const { page: conversationPage, reload: loadConversations, loadingMore: loadingMoreConversations, append: loadMoreConversations } = directory;
  const translationsState = useNotificationTranslation(notifications, token);
  const { translations, translate, translatingID, aiBalance, hasCurrentAIBalance, hasTranslatableNotifications } = translationsState;
  const { mode, chooseMode, selectConversation, selectedConversationID, beginLaunch, timeline, messageHistory,
    loadingOlderMessages, loadOlderMessages, log: logRef, title: headingRef, trackScroll, acknowledge, status: timelineStatus,
  } = useMessageTimeline(requestedMode, loadConversations);
  useEffect(() => {
    if (mode !== requestedMode) chooseMode(requestedMode);
  }, [chooseMode, mode, requestedMode]);
  const drafts = useMessageDrafts();
  const [started, setStarted] = useState<Conversation>();
  const [recipient, setRecipient] = useState("");
  const [starting, setStarting] = useState(false);
  const launch = useRef<AbortController | null>(null);
  const reads = useRef(new Set<string>());
  const conversations = started && !conversationPage.items.some(item => item.id === started.id) ? [started, ...conversationPage.items] : conversationPage.items;
  const selectedConversation = conversations.find((item) => item.id === selectedConversationID) ?? null;
  const reportLoadError = useCallback((error: unknown) => {
    setStatus(error instanceof Error ? error.message : t("messages.loadFailed"));
  }, [t]);

  const loadUnreadNotifications = useCallback(async () => {
    if (!token || !user) return;
    const result = await realtimeQueryCoordinator.readQuery(
      realtimeQueryKeys.unreadSummary(user.id),
      () => apiRequest<{ notifications: number }>("/api/v1/me/unread-summary", {}, token),
      { maxAgeMs: 1_000 },
    );
    setUnreadNotifications(result.notifications);
  }, [token, user]);

  useEffect(() => {
    if (!token) return;
    const timer = window.setTimeout(() => {
      void Promise.all([loadNotifications(), loadUnreadNotifications(), loadConversations()]).catch((error) => {
        setStatus(error instanceof Error ? error.message : t("messages.loadFailed"));
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadConversations, loadNotifications, loadUnreadNotifications, t, token]);

  useEffect(() => {
    if (!token || !user) return;
    const unsubscribeNotifications = realtimeQueryCoordinator.subscribe(
      realtimeQueryKeys.notifications(user.id, kind),
      () => { void loadNotifications().catch(reportLoadError); },
    );
    const unsubscribeConversations = realtimeQueryCoordinator.subscribe(
      realtimeQueryKeys.conversations(user.id),
      () => { void loadConversations().catch(reportLoadError); },
    );
    const unsubscribeUnread = realtimeQueryCoordinator.subscribe(
      realtimeQueryKeys.unreadSummary(user.id),
      () => { void loadUnreadNotifications().catch(reportLoadError); },
    );
    return () => {
      unsubscribeNotifications();
      unsubscribeConversations();
      unsubscribeUnread();
    };
  }, [kind, loadConversations, loadNotifications, loadUnreadNotifications, reportLoadError, token, user]);

  const start = useCallback(async (target: string) => {
    if (!token || !user || !target || target === user.id) return;
    launch.current?.abort();
    const controller = new AbortController();
    launch.current = controller;
    const currentLaunch = beginLaunch();
    const { signal } = controller;
    setStarting(true);
    setStatus("");
    try {
      const profile = await loadPublicUserProfile(target, token, signal);
      if (signal.aborted || !currentLaunch()) return;
      if (profile.id !== target || !profile.canMessage || !hasPermission(user, "user.message.send")) throw new Error(t("social.unavailable"));
      const result = await apiRequest<{ id: string }>("/api/v1/messages/conversations",
        { method: "POST", signal, body: JSON.stringify({ userId: target }) }, token);
      if (signal.aborted || !currentLaunch()) return;
      setStarted({ id: result.id, partnerId: profile.id, username: profile.username, avatarUrl: profile.avatarUrl, onlineStatus: profile.onlineStatus,
        lastMessage: "", unreadCount: 0, canMessage: profile.canMessage });
      chooseMode("chats");
      selectConversation(result.id);
      setRecipient("");
      consumeTarget();
      realtimeQueryCoordinator.invalidate(realtimeQueryKeys.conversations(user.id));
    } catch (error) {
      if (!signal.aborted && currentLaunch()) setStatus(error instanceof Error ? error.message : t("messages.startFailed"));
    } finally {
      if (launch.current === controller) setStarting(false);
    }
  }, [beginLaunch, chooseMode, selectConversation, t, token, user]);

  useEffect(() => {
    if (!targetUserID) return;
    const timer = window.setTimeout(() => void start(targetUserID), 0);
    return () => { window.clearTimeout(timer); launch.current?.abort(); };
  }, [start, targetUserID]);

  useEffect(() => () => launch.current?.abort(), []);

  function navigateMode(next: Mode) {
    cancelLaunch();
    const url = new URL(location.href);
    if (next === "chats") url.searchParams.set("tab", next);
    else url.searchParams.delete("tab");
    if (url.href !== location.href) window.history.pushState(null, "", url);
  }

  function cancelLaunch() {
    launch.current?.abort();
    setStarting(false);
    setStatus("");
    consumeTarget();
  }

  async function markRead(item: NotificationItem) {
    const receipt = item.id + ":" + item.updatedAt;
    if (!token || !user || item.read || reads.current.has(receipt)) return;
    reads.current.add(receipt);
    try {
      await apiRequest(`/api/v1/notifications/${item.id}/read`, { method: "POST", keepalive: true }, token);
      setNotifications(current => ({ ...current, items: current.items.map(entry => entry.id === item.id && entry.updatedAt === item.updatedAt ? { ...entry, read: true } : entry) }));
      realtimeQueryCoordinator.invalidate(realtimeQueryKeys.unreadSummary(user.id));
    } catch (error) {
      reads.current.delete(receipt);
      setStatus(error instanceof Error ? error.message : t("messages.markReadFailed"));
    }
  }

  function openNotificationTarget(event: React.MouseEvent<HTMLAnchorElement>, item: NotificationItem) {
    event.stopPropagation();
    void markRead(item);
  }

  async function markAllRead() {
    if (!token || !user || markingAllRead || unreadNotifications === 0) return;
    setMarkingAllRead(true);
    setStatus("");
    try {
      const result = await apiRequest<{ read: true; readBefore: string }>("/api/v1/notifications/read-all", { method: "POST" }, token);
      setNotifications(current => ({ ...current, items: current.items.map(item =>
        Date.parse(item.updatedAt) <= Date.parse(result.readBefore) ? { ...item, read: true } : item) }));
      realtimeQueryCoordinator.invalidatePrefix(realtimeQueryKeys.notificationPrefix(user.id));
      realtimeQueryCoordinator.invalidate(realtimeQueryKeys.unreadSummary(user.id));
    } catch (error) {
      setStatus(error instanceof Error ? error.message : t("messages.markReadFailed"));
    } finally {
      setMarkingAllRead(false);
    }
  }

  if (!ready) return <PageFeedback title={t("common.loading")} />;
  if (!user || !token) return <LoginRequiredState nextPath="/messages" description={t("messages.loginRequired")} />;

  return (
    <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <section className="mx-auto max-w-7xl px-4 py-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-bold text-[var(--accent)]">{t("messages.kicker")}</p>
            <h1 className="font-bold">{t("messages.title")}</h1>
          </div>
          <div className="surface flex max-w-full flex-wrap gap-1 p-1">
            <ModeButton active={mode === "notifications"} onClick={() => navigateMode("notifications")}>{t("messages.notifications")}</ModeButton>
            <ModeButton active={mode === "chats"} onClick={() => navigateMode("chats")}>{t("messages.privateChats")}</ModeButton>
          </div>
        </div>
        {status ? <div role="status" className="surface mb-4 px-4 py-3 text-sm">{status}</div> : null}

        {mode === "notifications" ? (
          <div className="grid min-w-0 grid-cols-1 gap-4">
            <aside className="surface min-w-0">
              <SectionNav label={t("messages.notifications")} previous={t("common.previous")} next={t("common.next")} active={kind}>
                {notificationKinds.map(item => (
                  <button key={item} aria-pressed={kind === item} type="button" onClick={() => {
                    if (kind === item) return;
                    const url = new URL(location.href);
                    if (item === "system") url.searchParams.delete("kind");
                    else url.searchParams.set("kind", item);
                    setStatus("");
                    history.pushState(null, "", url);
                  }}>{t(`messages.kinds.${item}`)}</button>
                ))}
              </SectionNav>
              {hasTranslatableNotifications && hasCurrentAIBalance && aiBalance ? <AIBalanceCard balance={aiBalance} /> : null}
            </aside>
            <section className="grid min-w-0 grid-cols-1 content-start gap-3 [overflow-wrap:anywhere]">
              <div className="flex justify-end">
                <IconButton icon="checkAll" busy={markingAllRead} disabled={unreadNotifications === 0}
                  label={t("messages.markAllRead")} onClick={() => void markAllRead()} />
              </div>
              <SectionStatus loading={!inbox.ready && !inbox.failure} error={inbox.failure?.error} retry={inbox.retry} />
              {translationsState.status && <p role="status">{translationsState.status}</p>}
              {notifications.items.map((item) => {
                const translated = translations[`${locale}:${item.id}`];
                const target = notificationTarget(item, t("messages.openRelatedContent"));
                const title = translated?.title || item.title;
                const body = translated?.body || item.body;
                return (
                  <article key={item.id} className="surface p-4 sm:p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="text-lg font-bold">
                          {target ? (
                            <Link className="focus-ring rounded-sm hover:text-[var(--accent)] hover:underline" href={target.href} onClick={(event) => void openNotificationTarget(event, item)}>
                              {title}
                            </Link>
                          ) : title}
                        </h2>
                        <p className="mt-2 whitespace-pre-wrap text-sm leading-7 text-[var(--muted)]">
                          <NotificationBody body={body} item={item} target={target} onOpen={openNotificationTarget} />
                        </p>
                      </div>
                      {!item.read ? <IconButton icon="check" tone="accent" label={t("browse.markRead")} tooltip={`${t("browse.markRead")} · ${title}`} onClick={() => void markRead(item)} /> : null}
                    </div>
                    {item.actors.length > 0 ? (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {item.actors.slice(0, 3).map((actor) => {
                          const actorHref = `/user/${encodeURIComponent(actor.id)}`;
                          return (
                            <Link key={actor.id} className="focus-ring rounded-sm text-xs font-semibold text-[var(--accent)] hover:underline" href={actorHref} onClick={(event) => void openNotificationTarget(event, item)}>
                              {actor.username}
                            </Link>
                          );
                        })}
                      </div>
                    ) : null}
                    <div className="mt-4 flex flex-wrap items-end justify-between gap-3 border-t border-[var(--line)] pt-3">
                      <time className="text-xs text-[var(--muted)]">{new Date(item.updatedAt).toLocaleString(locale)}</time>
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {target ? (
                          <Link className="button-secondary focus-ring px-3 py-2 text-sm" href={target.href} onClick={(event) => void openNotificationTarget(event, item)}>
                            {t("messages.openRelatedContent")}
                          </Link>
                        ) : null}
						{item.translationAllowed ? <button className="button-secondary focus-ring px-3 py-2 text-sm" disabled={translatingID !== null || item.sourceLocale === locale} type="button" onClick={(event) => { event.stopPropagation(); void translate(item); }}>
						  {translatingID === item.id ? t("messages.translating") : t("messages.aiTranslate")}
						</button> : null}
                      </div>
                    </div>
                  </article>
                );
              })}
              {inbox.ready && !inbox.failure && notifications.items.length === 0 ? <MessageState text={t("messages.emptyNotifications")} /> : null}
              {notifications.hasMore ? <button className="button-secondary focus-ring justify-self-center" disabled={loadingMoreNotifications} type="button" onClick={() => void loadMoreNotifications()}>{loadingMoreNotifications ? t("messages.loadingMoreNotifications") : t("messages.loadMoreNotifications")}</button> : null}
            </section>
          </div>
        ) : (
          <div className="surface grid min-w-0 grid-cols-1 lg:h-[min(76dvh,820px)] lg:grid-cols-[300px_minmax(0,1fr)] lg:grid-rows-1">
            <aside className={`min-h-0 min-w-0 flex-col border-[var(--line)] lg:flex lg:border-r ${selectedConversationID ? "hidden" : "flex"}`}>
              <h2 className="border-b border-[var(--line)] p-4 font-bold">{t("messages.conversations")}</h2>
              {hasPermission(user, "user.message.send") && <form className="flex gap-2 p-2" onSubmit={event => { event.preventDefault(); void start(recipient.trim()); }}>
                <Input name="recipient" autoComplete="off" spellCheck={false} required className="min-w-0 flex-1" aria-label={t("social.recipient")} placeholder={t("social.recipient")} value={recipient} onChange={event => setRecipient(event.target.value)} />
                <Button type="submit" busy={starting}>{t("social.newChat")}</Button>
              </form>}
              <SectionStatus loading={!directory.ready && !directory.failure} error={directory.failure?.error} retry={directory.retry} />
              <div className="focus-scroll max-h-[70dvh] overflow-y-auto lg:max-h-none">
                {conversations.map((item) => (
                  <button key={item.id} className={`focus-ring flex w-full items-start gap-3 border-b border-[var(--line)] p-4 text-left ${selectedConversationID === item.id ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--panel-subtle)]"}`} type="button" onClick={() => { cancelLaunch(); selectConversation(item.id); }}>
                    <UserAvatar avatarUrl={item.avatarUrl} onlineStatus={item.onlineStatus} size={40} username={item.username} />
                    <span className="min-w-0 flex-1">
<span className="flex items-center justify-between gap-2"><strong className="truncate">{item.username}</strong>{item.unreadCount > 0 ? <b className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-xs text-[var(--on-accent)]">{item.unreadCount}</b> : null}</span>
                      <span className="mt-1 block truncate text-xs text-[var(--muted)]">{item.lastMessage || t("messages.noMessages")}</span>
                    </span>
                  </button>
                ))}
                {conversationPage.hasMore ? <button className="button-secondary focus-ring m-3 w-[calc(100%-1.5rem)]" disabled={loadingMoreConversations} type="button" onClick={() => void loadMoreConversations()}>{loadingMoreConversations ? t("messages.loadingMoreConversations") : t("messages.loadMoreConversations")}</button> : null}
              </div>
            </aside>
            <section className={`min-h-0 min-w-0 flex-col lg:flex ${selectedConversation ? "flex h-[var(--chat-height,calc(100dvh-6rem))] lg:h-auto" : "hidden"}`}>
              {selectedConversation ? (<>
                <div className="flex shrink-0 items-center gap-2 border-b border-[var(--line)] p-3">
                  <IconButton icon="left" label={t("messages.conversations")} className="lg:hidden" onClick={() => { cancelLaunch(); selectConversation(null); }} />
                  <h2 className="min-w-0 text-base font-bold" tabIndex={-1} ref={headingRef}>
                    <Link className="flex items-center gap-2 hover:text-[var(--accent)]" href={`/user/${selectedConversation.partnerId}`}>
                      <OnlineStatusDot className="h-3 w-3" status={selectedConversation.onlineStatus} /><span className="truncate">{selectedConversation.username}</span>
                    </Link>
                  </h2>
                </div>
                {timelineStatus && <p role="alert" className="p-2 text-sm">{timelineStatus}</p>}
                <div role="log" ref={logRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain bg-[var(--background)] p-4 [overflow-anchor:none] [overflow-wrap:anywhere]"
                  onScroll={event => trackScroll(event.currentTarget)}>
                    {messageHistory.hasMore ? <div className="flex justify-center"><button className="button-secondary focus-ring" disabled={loadingOlderMessages} type="button" onClick={() => void loadOlderMessages()}>{loadingOlderMessages ? t("messages.loadingOlderMessages") : t("messages.loadOlderMessages")}</button></div> : null}
                    {[...timeline.loaded, ...timeline.acknowledged].map((item) => <MessageBubble key={item.id} item={item} own={item.senderId === user.id} />)}
                  </div>
                <Composer key={selectedConversation.id} conversation={selectedConversation} drafts={drafts} acknowledge={acknowledge} />
                </>
              ) : <MessageState text={t("messages.selectConversation")} />}
            </section>
          </div>
        )}
      </section>
    </main>
  );
}

function NotificationBody({
  body,
  item,
  target,
  onOpen,
}: {
  body: string;
  item: NotificationItem;
  target: NotificationTarget | null;
  onOpen: (event: React.MouseEvent<HTMLAnchorElement>, item: NotificationItem) => void;
}) {
  if (!target || target.label.length === 0) return body;
  const labelIndex = body.indexOf(target.label);
  if (labelIndex < 0) return body;
  return (
    <>
      {body.slice(0, labelIndex)}
      <Link className="focus-ring rounded-sm font-semibold text-[var(--accent)] hover:underline" href={target.href} onClick={(event) => void onOpen(event, item)}>
        {target.label}
      </Link>
      {body.slice(labelIndex + target.label.length)}
    </>
  );
}

function notificationTarget(item: NotificationItem, fallbackLabel: string): NotificationTarget | null {
  const data = item.data ?? {};
  const href = normalizeInternalPath(data.url);
  if (!href) return null;
  const label = notificationDataText(data, "targetLabel")
    || notificationDataText(data, "targetTitle")
    || fallbackLabel;
  return { href, label };
}

function notificationDataText(data: Record<string, unknown>, key: string) {
  const value = data[key];
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function ModeButton({ active, children, onClick }: { active: boolean; children: React.ReactNode; onClick: () => void }) {
  return <button aria-pressed={active} className={`focus-ring min-h-[var(--target)] rounded-md px-4 py-2 text-sm font-bold ${active ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--muted)]"}`} type="button" onClick={onClick}>{children}</button>;
}

function MessageBubble({ item, own }: { item: DirectMessage; own: boolean }) {
  return (
    <div data-message={item.id} data-unread={!own && !item.readAt ? item.id : undefined} className={`flex ${own ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[75%] rounded-lg px-4 py-3 text-sm leading-6 ${own ? "bg-[var(--accent)] text-[var(--on-accent)]" : "border border-[var(--line)] bg-[var(--panel)]"}`}>
        <p className="whitespace-pre-wrap break-words">{item.body}</p>
        <time className={`mt-1 block text-right text-[11px] ${own ? "text-[var(--on-accent)]" : "text-[var(--muted)]"}`}>{new Date(item.createdAt).toLocaleTimeString()}</time>
      </div>
    </div>
  );
}

function AIBalanceCard({ balance }: { balance: AITokenBalance }) {
  const { t } = useI18n();
  const used = balance.usedTokens + balance.reservedTokens;
  const percent = balance.unlimited || balance.limitTokens <= 0 ? 0 : Math.min(100, Math.round((used / balance.limitTokens) * 100));
  return (
    <div className="mt-4 border-t border-[var(--line)] pt-4 text-xs">
      <div className="flex justify-between gap-2 font-semibold"><span>{t("messages.aiBalance")}</span><span>{balance.unlimited ? t("user.unlimited") : `${balance.remainingTokens}`}</span></div>
      {!balance.unlimited && <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--panel-subtle)]">
        <ProgressBar label={t("messages.aiBalance")} value={percent} />
      </div>}
      <div className="mt-1 text-[var(--muted)]">{t("messages.tokensUsed", { used, limit: balance.unlimited ? "∞" : balance.limitTokens })}</div>
    </div>
  );
}

function MessageState({ text, children }: { text: string; children?: React.ReactNode }) {
  return <div className="grid min-h-56 place-items-center p-6 text-center text-sm text-[var(--muted)]"><div>{text}{children}</div></div>;
}

async function waitForTranslation(taskID: string, token: string, owner: AbortSignal): Promise<Translation> {
  const deadline = AbortSignal.timeout(120_000);
  const task = await waitForPolledJob(
    signal => apiRequest<{ status: string; error?: string; translation?: Translation }>(
      `/api/v1/notifications/translations/${encodeURIComponent(taskID)}`, { signal }, token),
    new Set(["completed", "failed"]), () => {}, AbortSignal.any([owner, deadline]), undefined, 800,
  );
  if (task.status === "failed" || !task.translation) throw new Error(task.error || "AI translation failed");
  return task.translation;
}
