"use client";

import { mergeComments, advanceThreadCursor } from "../_lib/comment-pages.mts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CSSProperties, Dispatch, FormEvent, SetStateAction, useLayoutEffect, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { commentIntent, pendingWrite } from "../_lib/write-intent.mts";
import { withVerifiedSession } from "../_lib/verified-session-write";
import { captureAuthenticatedSession, hasPermission, type AuthSnapshot, useAuthSnapshot } from "../_lib/auth";
import { API_BASE_URL, ApiError } from "../_lib/api";
import { apiErrorMessage } from "../_lib/api-error.mts";
import { challengeFromDetails, loadAntiAbuseFormToken, type AntiAbuseChallenge, type AntiAbuseFormToken } from "../_lib/anti-abuse-api";
import {
  CommentItem,
  CommentTarget,
  CommentTargetType,
  createComment,
  deleteComment,
  loadCommentReplies,
  loadCommentFloor,
  loadComments,
  loadCommentThread,
  parseCommentEditConflict,
  setCommentPinned,
  setCommentReaction,
  setCommentWatch,
  updateComment,
  targetCommentsPath,
} from "../_lib/comment-api";
import { exceedsCommentTextLimit, maxCommentCharacters, maxCommentDraftUnits, trimCommentBody } from "../_lib/comment-text-limit.mts";
import { useI18n } from "../_lib/i18n-provider";
import { formatBytes } from "../_lib/oss-upload";
import { MarkdownRenderer } from "./markdown-renderer";
import { UserCardAvatar } from "./user-avatar";
import { AntiAbuseChallengeDialog } from "./anti-abuse-challenge";
import { useEditorWrite } from "./editor/use-editor-write";
import { UnifiedReportButton } from "./unified-report-dialog";
import { CommentMarkdownEditor, type CommentEditorAttachment } from "./comment-markdown-editor";

const reactionOptions = [
  ["thumbs_up", "👍"], ["thumbs_down", "👎"], ["laugh", "😄"], ["hooray", "🎉"],
  ["confused", "😕"], ["heart", "❤️"], ["rocket", "🚀"], ["eyes", "👀"],
] as const;
const apiBaseURL = API_BASE_URL.replace(/\/$/, "");

type CommentSectionProps = {
  targetType: CommentTargetType;
  targetKey: string;
  className?: string;
  acceptedCommentId?: string;
  canAcceptAnswer?: boolean;
  onAcceptAnswer?: (commentId: string) => Promise<void>;
};

type CommentFormAction = "comment.create" | "comment.reply";
type ReplyDraft = { target: CommentItem; body: string; attachments: CommentEditorAttachment[]; uploading: boolean };
type ReplyDraftChanges = Partial<Pick<ReplyDraft, "body" | "attachments" | "uploading">>;
type CommentAttempt = { content: string; parentId?: string; attachmentFileIds: string[]; replyDraft?: ReplyDraft };

export function CommentSection(props: CommentSectionProps) {
  const auth = useAuthSnapshot();
  const { token, user } = auth;
  return <CommentSectionSession auth={auth} key={`${auth.generation}:${user?.id || "guest"}:${token || "guest"}:${props.targetType}:${props.targetKey}`} {...props} />;
}

function CommentSectionSession({ auth, targetType, targetKey, className = "", acceptedCommentId = "", canAcceptAnswer = false, onAcceptAnswer }: CommentSectionProps & { auth: AuthSnapshot }) {
  const { t } = useI18n();
  const { ready, token, user } = auth;
  const [items, setItems] = useState<CommentItem[]>([]);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState("");
  const [sort, setSort] = useState("latest");
  const listRequest = useRef<AbortController | null>(null);
  const floorRequest = useRef<AbortController | null>(null);
  const locatedCommentId = useRef("");
  const [listError, setListError] = useState("");
  const [floorError, setFloorError] = useState("");
  useLayoutEffect(() => () => { listRequest.current?.abort(); }, [sort]);
  useLayoutEffect(() => () => { floorRequest.current?.abort(); }, []);
  const [body, setBody] = useState("");
  const [replyDraft, setReplyDraft] = useState<ReplyDraft | null>(null);
  const replyTo = replyDraft?.target ?? null;
  const [submitting, setSubmitting] = useState(false);
  const writes = useEditorWrite();
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [canCreate, setCanCreate] = useState(false);
  const [formTokens, setFormTokens] = useState<Partial<Record<CommentFormAction, AntiAbuseFormToken>>>({});
  const usedFormTokens = useRef<Partial<Record<CommentFormAction, string>>>({});
  const [honeypot, setHoneypot] = useState("");
  const [challenge, setChallenge] = useState<{ value: AntiAbuseChallenge; attempt: CommentAttempt; idempotencyKey: string } | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [floorInput, setFloorInput] = useState("");
  const [attachments, setAttachments] = useState<CommentEditorAttachment[]>([]);
  const [uploadingAttachments, setUploadingAttachments] = useState(false);
  const commentInput = useRef<HTMLTextAreaElement>(null);
  const commentsPath = useMemo(() => targetCommentsPath(targetType, targetKey), [targetKey, targetType]);

  const refreshFormToken = useCallback(async (action: CommentFormAction) => {
    if (!token) return;
    try {
      const session = captureAuthenticatedSession(token);
      const value = await loadAntiAbuseFormToken(action, commentsPath, token);
      if (!session.isCurrent()) return;
      setFormTokens((current) => ({ ...current, [action]: value }));
    } catch {
      // A missing form token is a risk signal, not a hard dependency. The
      // backend can still use account, rate, content and challenge signals.
    }
  }, [commentsPath, token]);

  useEffect(() => {
    if (!user || !canCreate) return;
    const timer = window.setTimeout(() => void refreshFormToken("comment.create"), 0);
    return () => window.clearTimeout(timer);
  }, [canCreate, refreshFormToken, user]);

  useEffect(() => {
    if (!replyTo) return;
    const timer = window.setTimeout(() => void refreshFormToken("comment.reply"), 0);
    return () => window.clearTimeout(timer);
  }, [refreshFormToken, replyTo]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const load = useCallback(async (cursor = "", append = false) => {
    listRequest.current?.abort();
    const request = new AbortController();
    listRequest.current = request;
    setLoading(true);
    try {
      const result = await loadComments(targetType, targetKey, { sort, cursor, signal: request.signal }, token || undefined);
      if (request.signal.aborted) return;
      // The floor can be outside this page and may already have been edited locally.
      setItems(current => mergeComments(append ? current : current.filter(item => item.id === locatedCommentId.current), result.items));
      setTotal(result.total);
      setNextCursor(result.nextCursor || "");
      setCanCreate(Boolean(result.capabilities?.canCreate));
      setListError("");
    } catch (error) {
      if (!request.signal.aborted) setListError(apiErrorMessage(error, t, t("mods.comments.loadFailed")));
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }, [sort, t, targetKey, targetType, token]);

  useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(() => void load(), 0);
    return () => { window.clearTimeout(timer); listRequest.current?.abort(); };
  }, [load, ready]);

  async function submitComment(attempt: CommentAttempt, challengeProof = "", challengeKey?: string) {
    const { content, parentId, attachmentFileIds, replyDraft: submittedReply } = attempt;
    if (submitting || !trimCommentBody(content)) return;
    if (exceedsCommentTextLimit(content)) {
      setMessage(t("commentFeedback.bodyLimit", { count: maxCommentCharacters }));
      return;
    }
    if (!token) {
      setMessage(t("mods.comments.loginRequired"));
      return;
    }
    const request = writes.beginWrite();
    if (!request) return;
    setSubmitting(true);
    setMessage("");
    const action = parentId ? "comment.reply" : "comment.create";
    const session = captureAuthenticatedSession(token, user?.id);
    const signal = AbortSignal.any([request.signal, session.signal]);
    let idempotencyKey = "";
    const metadata = formTokens[action];
    const formToken = !challengeProof && metadata && metadata.token !== usedFormTokens.current[action] && Date.parse(metadata.expiresAt) > Date.now()
      ? metadata.token : undefined;
    if (formToken) usedFormTokens.current[action] = formToken;
    try {
      const intent = await pendingWrite(sessionStorage, session.subjectId, commentsPath, commentIntent(content, parentId, attachmentFileIds));
      idempotencyKey = intent.key;
      if (challengeKey && challengeKey !== intent.key) throw new Error("Expired challenge");
      const result = await withVerifiedSession(token, session, async () => {
        if (intent.replay && !challengeProof) {
          // The list can confirm permission, but cannot identify a pending moderation receipt by text.
          const page = await loadComments(targetType, targetKey, { sort: "latest", signal }, token);
          if (!page.capabilities?.canCreate) throw new ApiError("Forbidden", 403, "HTTP_403");
        }
        signal.throwIfAborted();
        if (!intent.current() || !session.isCurrent()) throw new DOMException("Expired intent", "AbortError");
        return createComment(targetType, targetKey, content, parentId, token, {
          idempotencyKey, formToken, honeypot, challengeProof,
        }, attachmentFileIds, signal);
      }, signal);
      if (signal.aborted || !session.isCurrent()) return;
      if (!result) {
        setChallenge(null);
        setMessage(t("commentFeedback.unconfirmed"));
        return;
      }
      intent.settle();
      if ("watchOnly" in result) {
        setMessage(t("mods.comments.cyWatched"));
      } else if ("status" in result) {
        if (result.status === "pending") setMessage(t("commentFeedback.moderation"));
        else if (result.status === "published") setMessage(t("commentFeedback.publishedWithoutDetails"));
        else setMessage(t("commentFeedback.noLongerVisible"));
      } else {
        setItems((current) => appendPublishedComment(current, result));
        setTotal((current) => current + 1);
      }
      if (parentId) {
        setReplyDraft((current) => current === submittedReply ? null : current);
      } else {
        setBody((current) => current === content ? "" : current);
        setAttachments((current) => current.filter((item) => !attachmentFileIds.includes(item.id)));
      }
      setChallenge(null);
      setHoneypot("");
    } catch (error) {
      if (signal.aborted || !session.isCurrent()) return;
      if (error instanceof ApiError && error.code === "API_RESPONSE_EMPTY") {
        setChallenge(null);
        setMessage(t("commentFeedback.unconfirmed"));
        return;
      }
      if (error instanceof ApiError && error.code === "challenge_required") {
        const value = challengeFromDetails(error.details);
        if (value) {
          setChallenge({ value, attempt, idempotencyKey });
          setMessage(t("antiAbuse.challengeRequired"));
          return;
        }
      }
      setChallenge(null);
      if (error instanceof ApiError && error.retryAfter > 0) setCooldown(error.retryAfter);
      setMessage(apiErrorMessage(error, t, t("mods.comments.publishFailed")));
    } finally {
      if (writes.finishWrite(request)) {
        if (session.isCurrent() && !challengeProof) void refreshFormToken(action);
        setSubmitting(false);
      }
    }
  }

  async function publish(event: FormEvent, attempt: CommentAttempt) {
    event.preventDefault();
    if (challenge) return;
    await submitComment(attempt);
  }

  const jumpToFloor = useCallback(async (rawFloor: string) => {
    floorRequest.current?.abort();
    const request = new AbortController();
    floorRequest.current = request;
    const floor = Number(rawFloor);
    if (!Number.isInteger(floor) || floor <= 0 || floor > 1_000_000_000) {
      setFloorError(t("commentFeedback.floorInvalid"));
      return;
    }
    try {
      const result = await loadCommentFloor(targetType, targetKey, floor, token || undefined, request.signal);
      if (request.signal.aborted) return;
      locatedCommentId.current = result.comment.id;
      setItems((current) => mergeComments(current, [result.comment]));
      window.history.replaceState(window.history.state, "", `#floor-${floor}`);
      setFloorError("");
    } catch (error) {
      if (!request.signal.aborted) setFloorError(apiErrorMessage(error, t, t("commentFeedback.floorNotFound")));
    }
  }, [t, targetKey, targetType, token]);

  useEffect(() => {
    if (!ready) return;
    const locateHashFloor = () => {
      const match = window.location.hash.match(/^#floor-([1-9]\d{0,8})$/);
      if (match) void jumpToFloor(match[1]);
      else floorRequest.current?.abort();
    };
    locateHashFloor();
    window.addEventListener("hashchange", locateHashFloor);
    return () => { window.removeEventListener("hashchange", locateHashFloor); floorRequest.current?.abort(); };
  }, [jumpToFloor, ready]);

  return (
    <section className={`mt-10 border-t border-[var(--line)] pt-8 ${className}`} aria-labelledby={`comments-${targetType}-${targetKey}`}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-black" id={`comments-${targetType}-${targetKey}`}>{t("mods.comments.title")}</h2>
          <p className="mt-1 text-sm text-[var(--muted)]">{t("mods.comments.count", { count: total })}</p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <form className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); void jumpToFloor(floorInput); }}>
            <label className="sr-only" htmlFor={`comment-floor-${targetType}-${targetKey}`}>{t("commentFeedback.floorInput")}</label>
            <input id={`comment-floor-${targetType}-${targetKey}`} className="field w-24 py-2" inputMode="numeric" min={1} max={1_000_000_000} placeholder={t("commentFeedback.floorPlaceholder")} type="number" value={floorInput} onChange={(event) => setFloorInput(event.target.value)} />
            <button className="button-secondary focus-ring py-2" type="submit">{t("commentFeedback.jump")}</button>
          </form>
          <label className="flex items-center gap-2 text-sm font-bold text-[var(--muted)]">
            <span>{t("mods.comments.sort")}</span>
            <select className="field min-w-32 py-2" value={sort} onChange={(event) => setSort(event.target.value)}>
            <option value="latest">{t("mods.comments.sortLatest")}</option>
            <option value="oldest">{t("mods.comments.sortOldest")}</option>
            <option value="hot">{t("mods.comments.sortHot")}</option>
            <option value="replies">{t("mods.comments.sortReplies")}</option>
            </select>
          </label>
        </div>
      </div>

      {user && canCreate ? (
        <form className="mt-5 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4" onSubmit={(event) => void publish(event, { content: body, attachmentFileIds: attachments.map((item) => item.id) })}>
          <CommentMarkdownEditor attachments={attachments} inputRef={commentInput} onAttachmentsChange={setAttachments} onChange={setBody} onError={setMessage} onUploadingChange={setUploadingAttachments} placeholder={t("mods.comments.placeholder")} token={token} value={body} />
          <input aria-hidden="true" autoComplete="off" className="absolute -left-[10000px] h-px w-px opacity-0" name={formTokens["comment.create"]?.fieldName || "contact_reference"} tabIndex={-1} value={honeypot} onChange={(event) => setHoneypot(event.target.value)} />
          <div className="mt-3 flex items-center justify-between gap-3">
            <span className="text-xs text-[var(--muted)]">{t("mods.comments.markdownHint")}</span>
            <button className="button-primary focus-ring" disabled={!trimCommentBody(body) || exceedsCommentTextLimit(body) || submitting || uploadingAttachments || cooldown > 0} type="submit">{uploadingAttachments ? t("mods.comments.editor.uploading") : cooldown > 0 ? t("commentFeedback.retryAfter", { seconds: cooldown }) : t("mods.comments.publish")}</button>
          </div>
        </form>
      ) : !user ? (
        <Link className="button-primary focus-ring mt-5 inline-flex" href={`/login?next=${encodeURIComponent(currentPath())}`}>{t("mods.comments.loginToComment")}</Link>
      ) : <p className="mt-5 text-sm font-bold text-[var(--muted)]">{t("mods.comments.noCreatePermission")}</p>}

      {[message, listError, floorError].filter(Boolean).map((notice, index) => <p key={index} className="mt-4 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3 text-sm font-bold">{notice}</p>)}
      {challenge ? <AntiAbuseChallengeDialog key={challenge.value.id} challenge={challenge.value} busy={submitting} onCancel={() => { setChallenge(null); setMessage(""); }} onSubmit={(proof) => void submitComment(challenge.attempt, proof, challenge.idempotencyKey)} /> : null}
      <CommentTree
        items={items}
        loading={loading}
        auth={auth}
        sort={sort}
        replyDraft={replyDraft}
        submitting={submitting}
        onItemsChange={setItems}
        onMessage={setMessage}
        onReply={(comment) => setReplyDraft((current) => current?.target.id === comment.id ? current : { target: comment, body: "", attachments: [], uploading: false })}
        onReplyDraftChange={(id, change) => setReplyDraft((current) => current?.target.id === id ? { ...current, ...change } : current)}
        onReplyCancel={() => setReplyDraft(null)}
        onReplySubmit={(event, draft) => void publish(event, {
          content: draft.body, parentId: draft.target.id, attachmentFileIds: draft.attachments.map((item) => item.id), replyDraft: draft,
        })}
        acceptedCommentId={acceptedCommentId}
        canAcceptAnswer={canAcceptAnswer}
        onAcceptAnswer={onAcceptAnswer}
      />
      {!loading && items.length === 0 ? <EmptyComments /> : null}
      {nextCursor ? <button className="button-secondary focus-ring mt-5 w-full" disabled={loading} type="button" onClick={() => void load(nextCursor, true)}>{t("mods.comments.loadMore")}</button> : null}
    </section>
  );
}

type CommentTreeProps = {
  items: CommentItem[];
  loading: boolean;
  auth: AuthSnapshot;
  sort: string;
  replyDraft: ReplyDraft | null;
  submitting: boolean;
  onItemsChange: Dispatch<SetStateAction<CommentItem[]>>;
  onMessage: (message: string) => void;
  onReply: (comment: CommentItem) => void;
  onReplyDraftChange: (id: string, change: ReplyDraftChanges) => void;
  onReplyCancel: () => void;
  onReplySubmit: (event: FormEvent, draft: ReplyDraft) => void;
  acceptedCommentId: string;
  canAcceptAnswer: boolean;
  onAcceptAnswer?: (commentId: string) => Promise<void>;
};

function CommentTree(props: CommentTreeProps) {
  const editDraft = useRef<{ actor: string; generation: number; id: string; version: string; body: string } | null>(null);
  const router = useRouter();
  const replyInput = useRef<HTMLTextAreaElement>(null);
  const { t } = useI18n();
  const { user, token, generation } = props.auth;
  const canWithdrawDeletedReaction = hasPermission(user, "comment.react");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [highlighted, setHighlighted] = useState("");
  const [returnTo, setReturnTo] = useState("");
  const [replyCursors, setReplyCursors] = useState<Record<string, string>>({});
  const { replyDraft } = props;
  const mutationsInFlight = useRef(new Set<string>());
  const tree = useMemo(() => buildTree(props.items, props.sort), [props.items, props.sort]);
  const visible = useMemo(() => flattenTree(tree, collapsed), [collapsed, tree]);

  useEffect(() => {
    const floor = window.location.hash.match(/^#floor-(\d+)$/)?.[1];
    const id = floor
      ? props.items.find((item) => item.floorNumber === Number(floor))?.id || ""
      : window.location.hash.startsWith("#comment-") ? window.location.hash.slice("#comment-".length) : "";
    if (!id || !props.items.some((item) => item.id === id)) return;
    const timer = window.setTimeout(() => {
      document.querySelector<HTMLElement>(`[data-comment-id='${CSS.escape(id)}']`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlighted(id);
      window.setTimeout(() => setHighlighted((current) => current === id ? "" : current), 2000);
    }, 50);
    return () => window.clearTimeout(timer);
  }, [props.items]);

  function jumpTo(id: string, remember = true) {
    const destination = document.querySelector<HTMLElement>(`[data-comment-id='${CSS.escape(id)}']`);
    if (!destination) {
      router.push(`/comments/${encodeURIComponent(id)}`);
      return;
    }
    if (remember) {
      const visibleElement = document.querySelector<HTMLElement>("[data-comment-visible='true']");
      setReturnTo(visibleElement?.id.replace("comment-", "") || "");
    }
    destination.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlighted(id);
    window.setTimeout(() => setHighlighted((current) => current === id ? "" : current), 2000);
  }

  async function react(comment: CommentItem, reaction: string) {
    if (!token) {
      props.onMessage(t("mods.comments.loginRequired"));
      return;
    }
    if (!comment.canReact && !(comment.deleted && canWithdrawDeletedReaction && comment.userReactions.includes(reaction))) return;
    const mutationKey = `react:${comment.id}:${reaction}`;
    if (mutationsInFlight.current.has(mutationKey)) return;
    mutationsInFlight.current.add(mutationKey);
    const active = !comment.userReactions.includes(reaction);
    try {
      await setCommentReaction(comment.id, reaction, active, token);
      props.onItemsChange((items) => items.map((item) => item.id === comment.id ? {
        ...item,
        reactions: { ...item.reactions, [reaction]: Math.max(0, (item.reactions[reaction] || 0) + (active ? 1 : -1)) },
        userReactions: active ? [...new Set([...item.userReactions, reaction])] : item.userReactions.filter((value) => value !== reaction),
      } : item));
    } catch (error) {
      props.onMessage(apiErrorMessage(error, t, t("mods.comments.reactionFailed")));
    } finally {
      mutationsInFlight.current.delete(mutationKey);
    }
  }

  async function watch(comment: CommentItem) {
    if (!token) {
      props.onMessage(t("mods.comments.loginRequired"));
      return;
    }
    const mutationKey = `watch:${comment.id}`;
    if (mutationsInFlight.current.has(mutationKey)) return;
    mutationsInFlight.current.add(mutationKey);
    const active = !comment.currentUserWatch?.active;
    try {
      const state = await setCommentWatch(comment.id, active, token);
      props.onItemsChange((items) => items.map((item) => item.id === comment.id
        ? { ...item, currentUserWatch: state }
        : item));
      props.onMessage(t(active ? "mods.comments.watched" : "mods.comments.unwatched"));
    } catch (error) {
      props.onMessage(apiErrorMessage(error, t, t("mods.comments.watchFailed")));
    } finally {
      mutationsInFlight.current.delete(mutationKey);
    }
  }

  async function edit(comment: CommentItem) {
    if (!token) return;
    const previous = editDraft.current;
    const actor = user?.id || "";
    const sameDraft = previous?.actor === actor && previous.generation === generation
      && previous.id === comment.id && previous.version === comment.updatedAt;
    const initialBody = sameDraft ? previous.body : comment.body;
    const nextBody = window.prompt(t("mods.comments.editPrompt"), initialBody);
    if (nextBody == null) { if (sameDraft) editDraft.current = null; return; }
    if (nextBody.length > maxCommentDraftUnits) {
      props.onMessage(t("commentFeedback.bodyLimit", { count: maxCommentCharacters }));
      return;
    }
    const normalized = trimCommentBody(nextBody);
    if (!normalized || normalized === comment.body) {
      if (sameDraft) editDraft.current = null;
      return;
    }
    const draft = { actor, generation, id: comment.id, version: comment.updatedAt, body: nextBody };
    editDraft.current = draft;
    if (exceedsCommentTextLimit(nextBody)) {
      props.onMessage(t("commentFeedback.bodyLimit", { count: maxCommentCharacters }));
      return;
    }
    try {
      const result = await updateComment(comment.id, normalized, comment.updatedAt, token);
      if (editDraft.current === draft) editDraft.current = null;
      props.onItemsChange((items) => items.map((item) => {
        if (item.id !== result.id) return item;
        return "detailsUnavailable" in result ? { ...item, body: result.body, updatedAt: result.updatedAt } : result;
      }));
    } catch (error) {
      const current = error instanceof ApiError && error.status === 409 && error.code === "COMMENT_EDIT_CONFLICT"
        ? parseCommentEditConflict(error.details)
        : undefined;
      if (current) {
        props.onItemsChange((items) => current.deleted
          ? applyCommentDeletion(items, comment.id, current.updatedAt)
          : items.map((item) => item.id === comment.id ? { ...item, body: current.body, updatedAt: current.updatedAt } : item));
        props.onMessage(t("mods.comments.editConflict"));
        return;
      }
      props.onMessage(apiErrorMessage(error, t, t("mods.comments.editFailed")));
    }
  }

  async function remove(comment: CommentItem) {
    if (!token || !window.confirm(t("mods.comments.deleteConfirm"))) return;
    try {
      await deleteComment(comment.id, token);
      props.onItemsChange((items) => applyCommentDeletion(items, comment.id));
    } catch (error) {
      props.onMessage(apiErrorMessage(error, t, t("mods.comments.deleteFailed")));
    }
  }

  async function pin(comment: CommentItem) {
    if (!token) return;
    try {
      const result = await setCommentPinned(comment.id, !comment.pinned, token);
      props.onItemsChange((items) => items.map((item) => item.id === result.id ? result : item));
      props.onMessage(t(result.pinned ? "mods.comments.pinned" : "mods.comments.unpinned"));
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        try {
          const thread = await loadCommentThread(comment.id, undefined, token);
          const current = thread.items.find(item => item.id === comment.id);
          if (current) props.onItemsChange(items => {
            const refreshed = current.deleted ? applyCommentDeletion(items, current.id) : items;
            return refreshed.map(item => item.id === current.id ? current : item);
          });
        } catch (refreshError) {
          props.onMessage(apiErrorMessage(refreshError, t, t("mods.comments.loadFailed")));
          return;
        }
      }
      props.onMessage(apiErrorMessage(error, t, t("mods.comments.pinFailed")));
    }
  }

  async function loadChildren(comment: CommentItem) {
    try {
      const result = await loadCommentReplies(comment.id, replyCursors[comment.id], token || undefined);
      setReplyCursors((current) => ({ ...current, [comment.id]: result.nextCursor || "" }));
      props.onItemsChange((items) => mergeComments(items, result.items).map((item) => item.id === comment.id ? { ...item, hasMoreReplies: Boolean(result.nextCursor) } : item));
    } catch (error) {
      props.onMessage(apiErrorMessage(error, t, t("mods.comments.loadFailed")));
    }
  }

  async function copyBranch(comment: CommentItem) {
    const url = `${window.location.origin}/comments/${comment.id}`;
    try {
      await navigator.clipboard.writeText(url);
      props.onMessage(t("mods.comments.branchCopied"));
    } catch {
      props.onMessage(t("common.copyFailed"));
    }
  }

  if (props.loading && props.items.length === 0) {
    return <p className="mt-6 rounded-lg border border-dashed border-[var(--line)] p-8 text-center text-sm font-bold text-[var(--muted)]">{t("common.loading")}</p>;
  }
  return (
    <div className="mt-6 grid gap-3" role="tree" aria-label={t("mods.comments.title")}>
      {returnTo ? <button className="button-secondary focus-ring sticky top-20 z-20 justify-self-start text-xs" type="button" onClick={() => { jumpTo(returnTo, false); setReturnTo(""); }}>{t("mods.comments.returnPosition")}</button> : null}
      {visible.map(({ item, visualDepth, hasChildren }) => (
        <div
          className="relative transition"
          data-comment-id={item.id}
          data-comment-visible="true"
          id={`comment-${item.id}`}
          key={item.id}
          role="treeitem"
          tabIndex={-1}
          aria-level={item.depth + 1}
          aria-selected={highlighted === item.id}
          aria-expanded={hasChildren ? !collapsed.has(item.id) : undefined}
          style={{
            "--comment-depth": Math.min(3, visualDepth),
            "--comment-mobile-depth": Math.min(2, visualDepth),
          } as CSSProperties}
        >
          {item.floorNumber ? <span aria-hidden="true" className="absolute" id={`floor-${item.floorNumber}`} /> : null}
          <div className="ml-[calc(var(--comment-depth)*1.5rem)] max-sm:ml-[calc(var(--comment-mobile-depth)*0.75rem)]">
            {visualDepth > 0 ? (
              <button
                aria-label={collapsed.has(item.id) ? t("mods.comments.expandBranch") : t("mods.comments.collapseBranch")}
                className="focus-ring absolute bottom-0 left-[calc(var(--comment-depth)*1.5rem-0.75rem)] top-0 w-3 border-l-2 border-[var(--line)] hover:border-[var(--accent)] max-sm:left-[calc(var(--comment-mobile-depth)*0.75rem-0.4rem)]"
                type="button"
                onClick={() => setCollapsed((current) => toggleSet(current, item.id))}
              />
            ) : null}
            <CommentCard
              comment={item}
              canWithdrawReaction={item.deleted && canWithdrawDeletedReaction}
              acceptedAnswer={props.acceptedCommentId === item.id}
              canAcceptAnswer={props.canAcceptAnswer && !item.deleted && item.author.id !== user?.id}
              highlighted={highlighted === item.id}
              onEdit={() => void edit(item)}
              onDelete={() => void remove(item)}
              onJumpParent={(id) => jumpTo(id)}
              onReact={(reaction) => void react(item, reaction)}
              onReply={() => props.onReply(item)}
              onPin={() => void pin(item)}
              onShare={() => void copyBranch(item)}
              onToggleCollapse={hasChildren ? () => setCollapsed((current) => toggleSet(current, item.id)) : undefined}
              onWatch={() => void watch(item)}
              onAcceptAnswer={props.onAcceptAnswer ? () => void props.onAcceptAnswer?.(item.id) : undefined}
            />
            {item.hasMoreReplies ? <button className="mt-2 text-sm font-bold text-[var(--accent)] hover:underline" type="button" onClick={() => void loadChildren(item)}>{t("mods.comments.loadReplies", { count: item.childCount })}</button> : null}
            {item.canReply && replyDraft?.target.id === item.id ? (
              <form className="mt-2 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4" onSubmit={(event) => props.onReplySubmit(event, replyDraft)}>
                <p className="mb-2 text-sm font-bold text-[var(--muted)]">{t("mods.comments.replyingTo", { name: item.author.username })}</p>
                <CommentMarkdownEditor attachments={replyDraft.attachments} inputRef={replyInput} onAttachmentsChange={(attachments) => props.onReplyDraftChange(item.id, { attachments })} onChange={(body) => props.onReplyDraftChange(item.id, { body })} onError={props.onMessage} onUploadingChange={(uploading) => props.onReplyDraftChange(item.id, { uploading })} placeholder={t("mods.comments.placeholder")} token={token} value={replyDraft.body} />
                <p className="mt-2 text-xs text-[var(--muted)]">{t("mods.comments.cyHint")}</p>
                <div className="mt-2 flex justify-between gap-2">
                  <span className="text-xs text-[var(--muted)]">{t("mods.comments.markdownHint")}</span>
                  <div className="flex gap-2">
                  <button className="button-secondary focus-ring" type="button" onClick={props.onReplyCancel}>{t("common.cancel")}</button>
                  <button className="button-primary focus-ring" disabled={!trimCommentBody(replyDraft.body) || exceedsCommentTextLimit(replyDraft.body) || props.submitting || replyDraft.uploading} type="submit">{replyDraft.uploading ? t("mods.comments.editor.uploading") : t("mods.comments.reply")}</button>
                  </div>
                </div>
              </form>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}

function CommentCard({
  comment,
  canWithdrawReaction,
  acceptedAnswer,
  canAcceptAnswer,
  highlighted,
  onDelete,
  onEdit,
  onJumpParent,
  onReact,
  onReply,
  onPin,
  onShare,
  onToggleCollapse,
  onWatch,
  onAcceptAnswer,
}: {
  comment: CommentItem;
  canWithdrawReaction: boolean;
  acceptedAnswer: boolean;
  canAcceptAnswer: boolean;
  highlighted: boolean;
  onDelete: () => void;
  onEdit: () => void;
  onJumpParent: (id: string) => void;
  onReact: (reaction: string) => void;
  onReply: () => void;
  onPin: () => void;
  onShare: () => void;
  onToggleCollapse?: () => void;
  onWatch: () => void;
  onAcceptAnswer?: () => void;
}) {
  const { locale, t } = useI18n();
  const [pickerOpen, setPickerOpen] = useState(false);
  const authorName = comment.author.username;
  return (
    <article className={`rounded-lg border bg-[var(--panel)] p-4 transition ${acceptedAnswer ? "border-[var(--accent)] ring-2 ring-[var(--accent-soft)]" : highlighted ? "border-[var(--accent)] ring-2 ring-[var(--accent-soft)]" : "border-[var(--line)]"}`}>
      <div className="flex gap-3">
        <UserCardAvatar avatarUrl={comment.author.avatarUrl} onlineStatus={comment.author.onlineStatus} size={36} userId={comment.author.id} username={authorName} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <Link className="font-black hover:text-[var(--accent)]" href={`/user/${comment.author.id}`}>{authorName}</Link>
            {comment.author.projectRole ? <span className="rounded-md border border-[var(--accent)] px-2 py-0.5 text-xs font-bold text-[var(--accent)]">{t(`mods.comments.projectRoles.${comment.author.projectRole}`)}</span> : null}
            {comment.floorNumber ? <a className="text-xs font-black text-[var(--accent)] hover:underline" href={`#floor-${comment.floorNumber}`}>{t("commentFeedback.floorLabel", { floor: comment.floorNumber })}</a> : null}
            {comment.pinned ? <span className="rounded-md border border-[var(--line)] px-2 py-0.5 text-xs font-bold text-[var(--muted)]">{t("mods.comments.pinnedBadge")}</span> : null}
            {acceptedAnswer ? <span className="rounded-md border border-[var(--accent)] bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-bold text-[var(--accent)]">{t("communityPosts.bounty.acceptedAnswer")}</span> : null}
            <time className="text-xs text-[var(--muted)]">{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(comment.createdAt))}</time>
          </div>
          {comment.parent ? <button className="mt-2 block max-w-full truncate rounded border-l-2 border-[var(--accent)] bg-[var(--panel-subtle)] px-3 py-2 text-left text-xs text-[var(--muted)] hover:text-[var(--accent)]" type="button" onClick={() => onJumpParent(comment.parent!.id)}>@{comment.parent.authorName} · {comment.parent.deleted ? t("mods.comments.deleted") : comment.parent.bodySummary}</button> : null}
          {comment.deleted ? <p className="mt-3 text-sm italic text-[var(--muted)]">{t("mods.comments.deleted")}</p> : <div className="markdown-preview mt-3 text-sm leading-7"><MarkdownRenderer commentFloorLinks emptyText="" markdown={comment.body} /></div>}
          {comment.attachments?.length ? <div className="mt-3 flex flex-wrap gap-2">{comment.attachments.map((attachment) => {
            const label = `${attachment.kind === "log" ? t("mods.comments.editor.logAttachment") : t("mods.comments.editor.fileAttachment")} · ${attachment.fileName} · ${formatBytes(attachment.sizeBytes)}`;
            if (attachment.url && attachment.kind === "log") return <Link className="rounded-md border border-[var(--line)] bg-[var(--panel-subtle)] px-3 py-2 text-sm font-bold text-[var(--accent)] hover:border-[var(--accent)]" href={attachment.url} key={attachment.fileId}>{label}</Link>;
            if (attachment.url) return <a className="rounded-md border border-[var(--line)] bg-[var(--panel-subtle)] px-3 py-2 text-sm font-bold text-[var(--accent)] hover:border-[var(--accent)]" href={`${apiBaseURL}${attachment.url}`} key={attachment.fileId}>{t("mods.comments.editor.download")} · {label}</a>;
            return <span className="rounded-md border border-[var(--line)] px-3 py-2 text-sm text-[var(--muted)]" key={attachment.fileId}>{t(`mods.comments.editor.attachmentStatus.${attachment.status}`)} · {label}</span>;
          })}</div> : null}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {reactionOptions.map(([reaction, emoji]) => {
              const count = comment.reactions[reaction] || 0;
              const selected = comment.userReactions.includes(reaction);
              return count || selected ? <button key={reaction} className={`focus-ring rounded-full border px-2.5 py-1 text-xs ${selected ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)]"}`} disabled={!comment.canReact && !(canWithdrawReaction && selected)} type="button" onClick={() => onReact(reaction)}>{emoji} {count}</button> : null;
            })}
            {comment.canReact ? <div className="relative"><button className="focus-ring grid h-8 w-8 place-items-center rounded-full border border-[var(--line)]" title={t("mods.comments.addReaction")} type="button" onClick={() => setPickerOpen((current) => !current)}>☺</button>{pickerOpen ? <div className="absolute bottom-full left-0 z-30 mb-2 flex gap-1 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-2 shadow-xl">{reactionOptions.map(([reaction, emoji]) => <button className="focus-ring grid h-9 w-9 place-items-center rounded-md text-lg hover:bg-[var(--panel-subtle)]" key={reaction} type="button" onClick={() => { setPickerOpen(false); onReact(reaction); }}>{emoji}</button>)}</div> : null}</div> : null}
            {comment.canReply ? <button className="text-xs font-bold text-[var(--accent)] hover:underline" type="button" onClick={onReply}>{t("mods.comments.reply")}</button> : null}
            {comment.canWatch ? <button className={`text-xs font-bold hover:underline ${comment.currentUserWatch?.active ? "text-[var(--accent)]" : "text-[var(--muted)]"}`} type="button" onClick={onWatch}>{t(comment.currentUserWatch?.active ? "mods.comments.watchedButton" : "mods.comments.watchButton")}</button> : null}
            {onToggleCollapse ? <button className="text-xs font-bold text-[var(--muted)] hover:underline" type="button" onClick={onToggleCollapse}>{t("mods.comments.collapseBranch")}</button> : null}
            <button className="text-xs font-bold text-[var(--muted)] hover:underline" type="button" onClick={onShare}>{t("mods.comments.shareBranch")}</button>
            {comment.canPin ? <button className="text-xs font-bold text-[var(--accent)] hover:underline" type="button" onClick={onPin}>{t(comment.pinned ? "mods.comments.unpin" : "mods.comments.pin")}</button> : null}
            {comment.canEdit ? <button className="text-xs font-bold text-[var(--muted)] hover:underline" type="button" onClick={onEdit}>{t("common.edit")}</button> : null}
            {comment.canDelete ? <button className="text-xs font-bold text-[var(--red)] hover:underline" type="button" onClick={onDelete}>{t("common.delete")}</button> : null}
            {comment.canReport ? <UnifiedReportButton className="text-xs font-bold text-[var(--red)] hover:underline" label={t("mods.comments.report")} targetAuthor={comment.author.username} targetId={comment.id} targetSummary={comment.body.slice(0, 180) || t("mods.comments.deleted")} targetType="comment" /> : null}
            {canAcceptAnswer && onAcceptAnswer ? <button className="text-xs font-black text-[var(--accent)] hover:underline" type="button" onClick={onAcceptAnswer}>{t("communityPosts.bounty.acceptAnswer")}</button> : null}
          </div>
        </div>
      </div>
    </article>
  );
}

export function CommentThread({ commentId }: { commentId: string }) {
  const { t } = useI18n();
  const auth = useAuthSnapshot();
  const { ready, token, user } = auth;
  const [items, setItems] = useState<CommentItem[]>([]);
  const [target, setTarget] = useState<CommentTarget | null>(null);
  const [nextCursor, setNextCursor] = useState("");
  const [pathTruncated, setPathTruncated] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [loadedThreadKey, setLoadedThreadKey] = useState("");
  const threadVersion = useRef(0);
  const loadingMoreRequest = useRef(false);
  const threadKey = ready ? `${commentId}\u0000${user?.id || "anonymous"}` : "";
  const threadLoaded = loadedThreadKey === threadKey && threadKey !== "";
  useEffect(() => {
    if (!ready) return;
    const version = ++threadVersion.current;
    let cancelled = false;
    loadingMoreRequest.current = false;
    loadCommentThread(commentId, undefined, token || undefined).then((result) => {
      if (!cancelled && threadVersion.current === version) {
        setItems(result.items);
        setTarget(result.target);
        usedCursors.current.clear();
        setNextCursor(result.nextCursor);
        setPathTruncated(result.pathTruncated);
        setLoadingMore(false);
        setError("");
        setLoadedThreadKey(threadKey);
      }
    }).catch((reason) => {
      if (!cancelled && threadVersion.current === version) {
        setItems([]);
        setTarget(null);
        setNextCursor("");
        setPathTruncated(false);
        setLoadingMore(false);
        setError(apiErrorMessage(reason, t, t("mods.comments.loadFailed")));
        setLoadedThreadKey(threadKey);
      }
    });
    return () => { cancelled = true; };
  }, [commentId, ready, t, threadKey, token]);

  const usedCursors = useRef(new Set<string>());
  const focusAfterAppend = useRef<{ version: number; itemId?: string } | null>(null);
  useLayoutEffect(() => {
    const pending = focusAfterAppend.current;
    if (!pending || loadingMore) return;
    focusAfterAppend.current = null;
    if (!threadLoaded || pending.version !== threadVersion.current) return;
    // The new tree and enabled pagination button now belong to this commit.
    const reply = pending.itemId && document.getElementById(`comment-${pending.itemId}`);
    (reply || document.getElementById(nextCursor ? "thread-more" : "thread-title"))?.focus();
  }, [items, loadingMore, nextCursor, threadLoaded]);

  async function loadMoreThread() {
    if (!threadLoaded || !nextCursor || loadingMoreRequest.current) return;
    const version = threadVersion.current;
    const cursor = nextCursor;
    loadingMoreRequest.current = true;
    setLoadingMore(true);
    try {
      const result = await loadCommentThread(commentId, cursor, token || undefined);
      if (threadVersion.current !== version) return;
      setItems((current) => mergeComments(current, result.items));
      const next = advanceThreadCursor(usedCursors.current, cursor, result.nextCursor);
      setNextCursor(next);
      const newItem = result.items.find(item => !items.some(existing => existing.id === item.id));
      focusAfterAppend.current = { version, itemId: newItem?.id };
    } catch (reason) {
      if (threadVersion.current === version) {
        setError(apiErrorMessage(reason, t, t("mods.comments.loadFailed")));
      }
    } finally {
      if (threadVersion.current === version) {
        loadingMoreRequest.current = false;
        setLoadingMore(false);
      }
    }
  }

  const visibleItems = threadLoaded ? items : [];
  const visibleTarget = threadLoaded ? target : null;
  const visibleError = threadLoaded ? error : "";
  const visibleNextCursor = threadLoaded ? nextCursor : "";
  return <main className="min-h-screen bg-[var(--background)] px-4 py-8 text-[var(--foreground)]"><section className="mx-auto max-w-5xl">
    {visibleTarget ? <><Link className="font-bold text-[var(--accent)] hover:underline" href={visibleTarget.url}>← {visibleTarget.title}</Link><h1 id="thread-title" tabIndex={-1} className="focus-ring mt-4 text-3xl font-black">{t("mods.comments.branchTitle")}</h1></> : null}
    {threadLoaded && pathTruncated ? <p className="mt-4 text-sm text-[var(--muted)]">{t("mods.comments.pathTruncated")}</p> : null}
    {visibleError ? <p className="surface mt-5 p-5">{visibleError}</p> : null}
    {visibleItems.length ? <CommentTree items={visibleItems} loading={false} auth={auth} sort="oldest" replyDraft={null} submitting={false} acceptedCommentId="" canAcceptAnswer={false} onItemsChange={setItems} onMessage={setError} onReply={() => setError(t("mods.comments.replyOnOriginal"))} onReplyDraftChange={() => undefined} onReplyCancel={() => undefined} onReplySubmit={() => undefined} /> : !visibleError ? <p className="mt-5 text-[var(--muted)]">{t("common.loading")}</p> : null}
    {visibleNextCursor ? <button id="thread-more" className="button-secondary focus-ring mt-5" disabled={loadingMore} type="button" onClick={() => void loadMoreThread()}>{loadingMore ? t("common.loading") : t("mods.comments.loadMore")}</button> : null}
  </section></main>;
}

type TreeNode = { item: CommentItem; children: TreeNode[] };

function buildTree(items: CommentItem[], sort: string): TreeNode[] {
  const nodes = new Map(items.map((item) => [item.id, { item, children: [] as TreeNode[] }]));
  const roots: TreeNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.item.parentId ? nodes.get(node.item.parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  const chronological = (left: TreeNode, right: TreeNode) => new Date(left.item.createdAt).getTime() - new Date(right.item.createdAt).getTime();
  for (const node of nodes.values()) node.children.sort(chronological);
  const selectedOrder = sort === "oldest"
    ? chronological
    : sort === "hot"
      ? (left: TreeNode, right: TreeNode) => right.item.heatScore - left.item.heatScore
      : sort === "replies"
        ? (left: TreeNode, right: TreeNode) => right.item.descendantCount - left.item.descendantCount
        : (left: TreeNode, right: TreeNode) => chronological(right, left);
  roots.sort((left, right) => {
    if (left.item.pinned !== right.item.pinned) return left.item.pinned ? -1 : 1;
    if (left.item.pinned && right.item.pinned) {
      const difference = new Date(right.item.pinnedAt || 0).getTime() - new Date(left.item.pinnedAt || 0).getTime();
      if (difference) return difference;
    }
    return selectedOrder(left, right);
  });
  return roots;
}

function flattenTree(nodes: TreeNode[], collapsed: Set<string>, depth = 0): Array<{ item: CommentItem; visualDepth: number; hasChildren: boolean }> {
  const result: Array<{ item: CommentItem; visualDepth: number; hasChildren: boolean }> = [];
  for (const node of nodes) {
    result.push({ item: node.item, visualDepth: depth, hasChildren: node.children.length > 0 || node.item.childCount > 0 });
    if (!collapsed.has(node.item.id)) result.push(...flattenTree(node.children, collapsed, depth + 1));
  }
  return result;
}

function applyCommentDeletion(items: CommentItem[], id: string, updatedAt?: string): CommentItem[] {
  return items.map((item) => {
    if (item.id === id) {
      return {
        ...item, body: "", deleted: true, pinned: false, pinnedAt: undefined, attachments: [],
        canEdit: false, canDelete: false, canPin: false, canReply: false, canReact: false, canReport: false,
        updatedAt: updatedAt ?? item.updatedAt,
      };
    }
    if (item.parent?.id === id) {
      return { ...item, parent: { ...item.parent, bodySummary: "", deleted: true } };
    }
    return item;
  });
}

function appendPublishedComment(current: CommentItem[], incoming: CommentItem) {
  const byID = new Map(current.map((item) => [item.id, item]));
  const ancestors = new Set<string>();
  let ancestorID = incoming.parentId;
  while (ancestorID && !ancestors.has(ancestorID)) {
    ancestors.add(ancestorID);
    ancestorID = byID.get(ancestorID)?.parentId;
  }
  const updated = current.map((item) => {
    if (!ancestors.has(item.id)) return item;
    return {
      ...item,
      childCount: item.childCount + (item.id === incoming.parentId ? 1 : 0),
      descendantCount: item.descendantCount + 1,
    };
  });
  return mergeComments(updated, [incoming]);
}

function toggleSet(current: Set<string>, value: string) {
  const next = new Set(current);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

function currentPath() {
  return typeof window === "undefined" ? "/" : `${window.location.pathname}${window.location.search}`;
}

function EmptyComments() {
  const { t } = useI18n();
  return <div className="mt-6 grid min-h-40 place-items-center rounded-lg border border-dashed border-[var(--line)] bg-[var(--panel)] p-6 text-center font-bold text-[var(--muted)]">{t("mods.comments.empty")}</div>;
}
