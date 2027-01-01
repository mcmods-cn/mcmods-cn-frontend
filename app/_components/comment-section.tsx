"use client";

import { useDraftWarning } from "./use-draft-warning";
import { Button, Input, Select } from "./ui/controls";
import { IconButton } from "./ui/icon-button";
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
import { PickerDialog } from "./picker-dialog";
import { UnifiedReportButton } from "./unified-report-dialog";
import { CommentMarkdownEditor, type CommentEditorAttachment, type FailedAttachment } from "./comment-markdown-editor";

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
type ReplyDraft = { target: CommentItem; body: string; attachments: CommentEditorAttachment[]; uploading: boolean; failed?: FailedAttachment[] };
type ReplyDraftChanges = Partial<Pick<ReplyDraft, "body" | "attachments" | "uploading" | "failed">>;
type CommentAttempt = { content: string; parentId?: string; attachmentFileIds: string[]; replyDraft?: ReplyDraft };

export function CommentSection(props: CommentSectionProps) {
  const auth = useAuthSnapshot();
  const { token, user } = auth;
  return <CommentSectionSession auth={auth} key={`${auth.generation}:${user?.id || "guest"}:${token || "guest"}:${props.targetType}:${props.targetKey}`} {...props} />;
}

type ItemsChange = Dispatch<SetStateAction<CommentItem[]>>;

function useCommentList(auth: AuthSnapshot, targetType: CommentTargetType, targetKey: string) {
  const { t } = useI18n();
  const { ready, token } = auth;
  const [items, setItems] = useState<CommentItem[]>([]);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState("");
  const [sort, setSort] = useState("latest");
  useEffect(() => {
    function restore() {
      const value = new URLSearchParams(location.search).get("comments");
      setSort(value && ["oldest", "hot", "replies"].includes(value) ? value : "latest");
    }
    restore();
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const listRequest = useRef<AbortController | null>(null);
  const locatedCommentIdRef = useRef("");
  const [listError, setListError] = useState("");
  useLayoutEffect(() => () => { listRequest.current?.abort(); }, [sort]);
  const [loading, setLoading] = useState(true);
  const [canCreate, setCanCreate] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const load = useCallback(async (cursor = "", append = false) => {
    listRequest.current?.abort();
    const request = new AbortController();
    listRequest.current = request;
    setLoading(true);
    try {
      const result = await loadComments(targetType, targetKey, { sort, cursor, signal: request.signal }, token || undefined);
      if (request.signal.aborted) return;
      // The floor can be outside this page and may already have been edited locally.
      setItems(current => mergeComments(append ? current : current.filter(item => item.id === locatedCommentIdRef.current), result.items));
      setLoaded(true);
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

  function changeSort(next: string) {
    listRequest.current?.abort();
    const url = new URL(location.href);
    if (next === "latest") url.searchParams.delete("comments");
    else url.searchParams.set("comments", next);
    window.history.pushState(null, "", url);
    setSort(next);
    setNextCursor("");
    setListError("");
    setLoading(true);
    setItems(items => items.filter(item => item.id === locatedCommentIdRef.current));
  }
  return { items, setItems, total, setTotal, sort, changeSort, nextCursor, listError, loading, loaded, load, canCreate, locatedCommentIdRef };
}

function useFloorNavigation(auth: AuthSnapshot, targetType: CommentTargetType, targetKey: string, setItems: ItemsChange, locatedCommentIdRef: { current: string }) {
  const { t } = useI18n();
  const { ready, token } = auth;
  const [destination, setDestination] = useState<{ id: string }>();
  const floorRequest = useRef<AbortController | null>(null);
  const [floorError, setFloorError] = useState("");
  useLayoutEffect(() => () => { floorRequest.current?.abort(); }, []);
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
      locatedCommentIdRef.current = result.comment.id;
      setDestination({ id: result.comment.id });
      setItems((current) => mergeComments(current, [result.comment]));
      window.history.replaceState(window.history.state, "", `#floor-${floor}`);
      setFloorError("");
    } catch (error) {
      if (!request.signal.aborted) setFloorError(apiErrorMessage(error, t, t("commentFeedback.floorNotFound")));
    }
  }, [locatedCommentIdRef, setItems, t, targetKey, targetType, token]);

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

  return { jumpToFloor, destination, floorError };
}

function validComment(body: string) {
  return !!trimCommentBody(body) && !exceedsCommentTextLimit(body);
}

function useCommentPublisher(auth: AuthSnapshot, targetType: CommentTargetType, targetKey: string, canCreate: boolean, setItems: ItemsChange, setTotal?: Dispatch<SetStateAction<number>>) {
  const { token, user } = auth;
  const { t } = useI18n();
  const [drafts, setDrafts] = useState<Record<string, ReplyDraft>>({});
  const [active, setActive] = useState("");
  const replyDraft = drafts[active] ?? null;
  const deadline = useRef(0);
  const [body, setBody] = useState("");
  const replyTo = replyDraft?.target ?? null;
  const [submitting, setSubmitting] = useState(false);
  const writes = useEditorWrite();
  const [message, setMessage] = useState("");
  const [formTokens, setFormTokens] = useState<Partial<Record<CommentFormAction, AntiAbuseFormToken>>>({});
  const usedFormTokens = useRef<Partial<Record<CommentFormAction, string>>>({});
  const [honeypot, setHoneypot] = useState("");
  const [challenge, setChallenge] = useState<{ value: AntiAbuseChallenge; attempt: CommentAttempt; idempotencyKey: string } | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [attachments, setAttachments] = useState<CommentEditorAttachment[]>([]);
  const [failedAttachments, setFailedAttachments] = useState<FailedAttachment[]>([]);
  const [uploadingAttachments, setUploadingAttachments] = useState(false);
  useDraftWarning(!!body.trim() || attachments.length > 0 || uploadingAttachments || failedAttachments.length > 0 ||
    Object.values(drafts).some(reply => !!reply.body.trim() || reply.attachments.length > 0 || reply.uploading || !!reply.failed?.length));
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
    const timer = window.setInterval(() => setCooldown(Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000))), 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  async function submitComment(attempt: CommentAttempt, challengeProof = "", challengeKey?: string) {
    const { content, parentId, attachmentFileIds, replyDraft: submittedReply } = attempt;
    if (submitting || Date.now() < deadline.current || (parentId ? submittedReply?.uploading : uploadingAttachments) || !trimCommentBody(content)) return;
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
        setTotal?.((current) => current + 1);
      }
      if (parentId) {
        discard(parentId, submittedReply);
      } else {
        setBody((current) => current === content ? "" : current);
        setAttachments((current) => current.filter((item) => !attachmentFileIds.includes(item.id)));
      }
      setChallenge(null);
      setHoneypot("");
    } catch (error) {
      if (signal.aborted || !session.isCurrent()) return;
      if (error instanceof ApiError && ["COMMENT_REPLAY_UNAVAILABLE", "RECEIPT_ARCHIVED"].includes(error.code ?? "")) {
        setChallenge(null);
        const id = (error.details as { commentId?: string })?.commentId;
        setMessage(t("commentFeedback.unconfirmed") + (id ? " · " + id : ""));
        return;
      }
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
      if (error instanceof ApiError && error.retryAfter > 0) {
        deadline.current = Date.now() + error.retryAfter * 1000;
        setCooldown(error.retryAfter);
      }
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
    if (!validComment(attempt.content)) {
      (event.currentTarget as HTMLFormElement).querySelector("textarea")?.focus();
      return;
    }
    await submitComment(attempt);
  }


  function discard(id: string, submitted?: ReplyDraft) {
    setDrafts(current => {
      if (submitted && current[id] !== submitted) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
    // If a new draft replaced the submitted snapshot, keep it open.
    // An absent draft already resolves to no active reply.
    if (!submitted) setActive(current => current === id ? "" : current);
  }
  const replies = {
    replyDraft, submitting, cooldown, message,
    onMessage: setMessage,
    onReply(comment: CommentItem) {
      if (replyDraft?.uploading) { setMessage(t("interaction.waitUpload")); return; }
      setDrafts(current => current[comment.id] ? current : { ...current, [comment.id]: { target: comment, body: "", attachments: [], uploading: false } });
      setActive(comment.id);
    },
    onReplyDraftChange(id: string, change: ReplyDraftChanges) {
      setDrafts(current => current[id] ? { ...current, [id]: { ...current[id], ...change } } : current);
    },
    onReplyCancel() {
      if (replyDraft?.uploading) { setMessage(t("interaction.waitUpload")); return; }
      if (replyDraft && (!(replyDraft.body || replyDraft.attachments.length || replyDraft.failed?.length) || window.confirm(t("interaction.discardReply")))) discard(active);
    },
    onReplySubmit(event: FormEvent, draft: ReplyDraft) {
      void publish(event, { content: draft.body, parentId: draft.target.id, attachmentFileIds: draft.attachments.map(item => item.id), replyDraft: draft });
    },
  };
  const verification = challenge ? <AntiAbuseChallengeDialog key={challenge.value.id} challenge={challenge.value} busy={submitting} onCancel={() => { setChallenge(null); setMessage(""); }} onSubmit={(proof) => void submitComment(challenge.attempt, proof, challenge.idempotencyKey)} /> : null;
  return { body, setBody, publish, message, setMessage, verification, replies, cooldown, submitting, attachments, setAttachments, failedAttachments, setFailedAttachments, uploadingAttachments, setUploadingAttachments, honeypot, setHoneypot, formTokens };
}

function CommentSectionSession({ auth, targetType, targetKey, className = "", acceptedCommentId = "", canAcceptAnswer = false, onAcceptAnswer }: CommentSectionProps & { auth: AuthSnapshot }) {
  const { t } = useI18n();
  const { token, user } = auth;
  const { items, setItems, total, setTotal, sort, changeSort, nextCursor, listError, loading, loaded, load, canCreate, locatedCommentIdRef } = useCommentList(auth, targetType, targetKey);
  const { jumpToFloor, destination, floorError } = useFloorNavigation(auth, targetType, targetKey, setItems, locatedCommentIdRef);
  const { body, setBody, publish, message, setMessage, verification, replies, cooldown, submitting, attachments, setAttachments, failedAttachments, setFailedAttachments, uploadingAttachments, setUploadingAttachments, honeypot, setHoneypot, formTokens } = useCommentPublisher(auth, targetType, targetKey, canCreate, setItems, setTotal);
  const [floorInput, setFloorInput] = useState("");
  const commentInput = useRef<HTMLTextAreaElement>(null);
  const floorRef = useRef<HTMLInputElement>(null);
  const errorId = `floor-error-${targetType}-${targetKey}`;
  useEffect(() => {
    if (floorError) floorRef.current?.focus();
  }, [floorError]);
  return (
    <section className={`mx-auto mt-6 min-w-0 max-w-4xl border-t border-[var(--line)] pt-4 ${className}`} aria-labelledby={`comments-${targetType}-${targetKey}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h2 className="font-bold" id={`comments-${targetType}-${targetKey}`}>{t("mods.comments.title")}</h2>
          <p className="text-xs tabular-nums text-[var(--muted)]">{t(total === 1 ? "mods.comments.countOne" : "mods.comments.count", { count: total })}</p>
        </div>
        <div className="flex min-w-0 flex-wrap items-start gap-3">
          <form noValidate className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2" onSubmit={(event) => { event.preventDefault(); if (!floorRef.current?.validity.valid) floorRef.current?.focus(); void jumpToFloor(floorInput); }}>
            <label className="sr-only" htmlFor={`comment-floor-${targetType}-${targetKey}`}>{t("commentFeedback.floorInput")}</label>
            <Input ref={floorRef} id={`comment-floor-${targetType}-${targetKey}`} name="floor" required autoComplete="off" aria-describedby={floorError ? errorId : undefined} aria-invalid={!!floorError} className="w-28" inputMode="numeric" min={1} max={1_000_000_000} placeholder={t("commentFeedback.floorPlaceholder")} type="number" value={floorInput} onChange={(event) => setFloorInput(event.target.value)} />
            <Button className="whitespace-nowrap" type="submit">{t("commentFeedback.jump")}</Button>
            {floorError && <span id={errorId} role="alert" className="col-span-2 text-sm text-[var(--danger)]">{floorError}</span>}
          </form>
          <label className="flex max-w-full flex-wrap items-center gap-2 whitespace-nowrap text-sm font-semibold text-[var(--muted)]">
            <span>{t("mods.comments.sort")}</span>
            <Select name="commentSort" className="sort-select w-auto" value={sort} disabled={replies.replyDraft?.uploading} onChange={event => changeSort(event.target.value)}>
            <option value="latest">{t("mods.comments.sortLatest")}</option>
            <option value="oldest">{t("mods.comments.sortOldest")}</option>
            <option value="hot">{t("mods.comments.sortHot")}</option>
            <option value="replies">{t("mods.comments.sortReplies")}</option>
            </Select>
          </label>
        </div>
      </div>

      {user && canCreate ? (
        <form className="mt-3 min-w-0" onSubmit={(event) => void publish(event, { content: body, attachmentFileIds: attachments.map((item) => item.id) })}>
          <CommentMarkdownEditor failed={failedAttachments} onFailuresChange={setFailedAttachments} attachments={attachments} inputRef={commentInput} onAttachmentsChange={setAttachments} onChange={setBody} onError={setMessage} onUploadingChange={setUploadingAttachments} placeholder={t("browse.comment")} token={token} value={body} />
          <input aria-hidden="true" autoComplete="off" className="absolute -left-[10000px] h-px w-px opacity-0" name={formTokens["comment.create"]?.fieldName || "contact_reference"} tabIndex={-1} value={honeypot} onChange={(event) => setHoneypot(event.target.value)} />
          <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
            <Button variant="primary" busy={submitting} disabled={exceedsCommentTextLimit(body) || uploadingAttachments || cooldown > 0} type="submit">{uploadingAttachments ? t("mods.comments.editor.uploading") : cooldown > 0 ? t("commentFeedback.retryAfter", { seconds: cooldown }) : t("mods.comments.publish")}</Button>
          </div>
        </form>
      ) : !loaded ? null : !user ? (
        <Link className="button-primary focus-ring mt-5 inline-flex" href={`/login?next=${encodeURIComponent(currentPath())}`}>{t("mods.comments.loginToComment")}</Link>
      ) : <p className="mt-5 text-sm font-bold text-[var(--muted)]">{t("mods.comments.noCreatePermission")}</p>}

      {message && !replies.replyDraft && <p role="status" className="surface mt-4 p-3 text-sm">{message}</p>}
      {listError && <div role="alert">{listError} <button type="button" disabled={loading} className="button-secondary focus-ring" onClick={() => void load(nextCursor, !!nextCursor)}>{t("common.retry")}</button></div>}
      {verification}
      <CommentTree
        items={items}
        loading={loading}
        auth={auth}
        sort={sort}
        {...replies}
        onItemsChange={setItems}
        destination={destination}
        acceptedCommentId={acceptedCommentId}
        canAcceptAnswer={canAcceptAnswer}
        onAcceptAnswer={onAcceptAnswer}
      />
      {loaded && !listError && !loading && items.length === 0 ? <EmptyComments /> : null}
      {nextCursor ? <button className="button-secondary focus-ring mt-5 w-full" disabled={loading} type="button" onClick={() => void load(nextCursor, true)}>{t("mods.comments.loadMore")}</button> : null}
    </section>
  );
}

function ThreadTree({ auth, target, items, setItems }: { auth: AuthSnapshot; target: CommentTarget; items: CommentItem[]; setItems: ItemsChange }) {
  const { verification, replies, message } = useCommentPublisher(auth, target.type, target.key, false, setItems);
  return <>
    {verification}
    {message && <p role="status">{message}</p>}
    <CommentTree items={items} auth={auth} loading={false} sort="oldest" onItemsChange={setItems} {...replies} acceptedCommentId="" canAcceptAnswer={false} />
  </>;
}

type CommentTreeProps = {
  items: CommentItem[];
  loading: boolean;
  auth: AuthSnapshot;
  sort: string;
  replyDraft: ReplyDraft | null;
  cooldown: number;
  message: string;
  destination?: { id: string };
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

function useBranchPages({ auth, sort, onItemsChange, onMessage }: CommentTreeProps) {
  const { t } = useI18n();
  const pages = useMemo(() => ({ sort, cursors: new Map<string, string>(), requests: new Map<string, AbortController>() }), [sort]);
  useLayoutEffect(() => () => {
    for (const request of pages.requests.values()) request.abort();
    pages.requests.clear();
  }, [pages]);
  return async function loadChildren(comment: CommentItem) {
    if (pages.requests.has(comment.id)) return;
    const request = new AbortController();
    pages.requests.set(comment.id, request);
    try {
      const result = await loadCommentReplies(comment.id, pages.cursors.get(comment.id), auth.token || undefined, request.signal);
      if (request.signal.aborted || pages.requests.get(comment.id) !== request) return;
      pages.cursors.set(comment.id, result.nextCursor || "");
      onItemsChange(items => mergeComments(items, result.items).map(item => item.id === comment.id ? { ...item, hasMoreReplies: !!result.nextCursor } : item));
    } catch (error) {
      if (!request.signal.aborted) onMessage(apiErrorMessage(error, t, t("mods.comments.loadFailed")));
    } finally {
      if (pages.requests.get(comment.id) === request) pages.requests.delete(comment.id);
    }
  };
}

type EditDraft = { original: string; body: string; base: string; busy?: boolean; error?: string; conflict?: boolean };
function CommentTree(props: CommentTreeProps) {
  const [edits, setEdits] = useState<Record<string, EditDraft>>({});
  useDraftWarning(Object.values(edits).some(edit => edit.original !== edit.body));
  function updateDraft(id: string, change: Partial<EditDraft>) {
    setEdits(current => ({ ...current, [id]: { ...current[id], ...change } }));
  }
  function cancelEdit(id: string) {
    setEdits(current => { const next = { ...current }; delete next[id]; return next; });
  }
  const router = useRouter();
  const replyInput = useRef<HTMLTextAreaElement>(null);
  const { t } = useI18n();
  const { user, token } = props.auth;
  const canWithdrawDeletedReaction = hasPermission(user, "comment.react");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [highlighted, setHighlighted] = useState("");
  const [returnTo, setReturnTo] = useState<{ id: string; offset: number; focus: HTMLElement | null }>();
  const loadChildren = useBranchPages(props);
  const { replyDraft } = props;
  const mutationsInFlight = useRef(new Set<string>());
  const tree = useMemo(() => buildTree(props.items, props.sort), [props.items, props.sort]);
  const visible = useMemo(() => flattenTree(tree, collapsed), [collapsed, tree]);

  const [pending, setPending] = useState("");
  const highlightTimer = useRef<number>(undefined);
  const highlight = useCallback((id: string) => {
    setHighlighted(id);
    window.clearTimeout(highlightTimer.current);
    highlightTimer.current = window.setTimeout(() => setHighlighted(""), 2000);
  }, []);
  useEffect(() => {
    const locate = () => setPending(window.location.hash.match(/^#comment-(.+)$/)?.[1] || "");
    locate();
    window.addEventListener("hashchange", locate);
    return () => { window.removeEventListener("hashchange", locate); window.clearTimeout(highlightTimer.current); };
  }, []);
  useEffect(() => {
    const request = props.destination;
    if (request) queueMicrotask(() => setPending(request.id));
  }, [props.destination]);
  useLayoutEffect(() => {
    if (!pending || !props.items.some(item => item.id === pending)) return;
    const timer = window.requestAnimationFrame(() => {
      const destination = document.getElementById("comment-" + pending);
      if (!destination) {
        const ancestors = new Set<string>();
        let parent = props.items.find(item => item.id === pending)?.parentId;
        while (parent && !ancestors.has(parent)) {
          ancestors.add(parent);
          parent = props.items.find(item => item.id === parent)?.parentId;
        }
        if ([...ancestors].some(id => collapsed.has(id))) setCollapsed(current => new Set([...current].filter(id => !ancestors.has(id))));
        else setPending("");
        return;
      }
      destination.focus({ preventScroll: true });
      destination.scrollIntoView({ block: "center" });
      highlight(pending);
      setPending("");
    });
    return () => window.cancelAnimationFrame(timer);
  }, [pending, props.items, visible, highlight, collapsed]);
  useEffect(() => { if (replyDraft?.target.id) replyInput.current?.focus(); }, [replyDraft?.target.id]);

  function jumpTo(id: string, source: string) {
    if (!props.items.some(item => item.id === id)) {
      router.push(`/comments/${encodeURIComponent(id)}`);
      return;
    }
    const offset = document.getElementById("comment-" + source)?.getBoundingClientRect().top ?? 0;
    setReturnTo({ id: source, offset, focus: document.activeElement instanceof HTMLElement ? document.activeElement : null });
    setPending(id);
  }

  function restorePosition() {
    if (!returnTo) return;
    const origin = returnTo;
    setReturnTo(undefined);
    window.requestAnimationFrame(() => {
      const row = document.getElementById("comment-" + origin.id);
      if (!row) { setPending(origin.id); return; }
      (origin.focus?.isConnected ? origin.focus : row).focus({ preventScroll: true });
      window.scrollBy(0, row.getBoundingClientRect().top - origin.offset);
      highlight(origin.id);
    });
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
    const draft = edits[comment.id];
    if (!token || !draft || draft.busy || !validComment(draft.body) || !comment.canEdit || comment.deleted) return;
    const conflict = draft.conflict || draft.base !== comment.updatedAt;
    if (conflict && !window.confirm(t("interaction.confirmMerge"))) return;
    updateDraft(comment.id, { busy: true, error: "" });
    try {
      const result = await updateComment(comment.id, trimCommentBody(draft.body), comment.updatedAt, token);
      cancelEdit(comment.id);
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
        updateDraft(comment.id, { busy: false, conflict: true, error: t("mods.comments.editConflict") });
        return;
      }
      updateDraft(comment.id, { busy: false, error: apiErrorMessage(error, t, t("mods.comments.editFailed")) });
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
      props.onItemsChange((items) => items.map((item) => item.id === result.id ? { ...item, ...result } : item));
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
    <div className="mt-3 grid min-w-0 max-w-full grid-cols-1 border-b border-[var(--line)]" role="tree" aria-label={t("mods.comments.title")}>
      {returnTo ? <button className="button-secondary focus-ring sticky top-20 z-20 justify-self-start text-xs" type="button" onClick={restorePosition}>{t("mods.comments.returnPosition")}</button> : null}
      {visible.map(({ item, visualDepth, hasChildren }) => (
        <div
          className="relative min-w-0 max-w-full scroll-mt-20 border-t border-[var(--line)] [overflow-wrap:anywhere]"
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
          <div className="min-w-0 ml-[calc(var(--comment-depth)*1.5rem)] max-sm:ml-[calc(var(--comment-mobile-depth)*0.75rem)]">
            {visualDepth > 0 && <span aria-hidden="true"
              className="absolute inset-y-0 left-[calc(var(--comment-depth)*1.5rem-0.75rem)] border-l border-[var(--line)] max-sm:left-[calc(var(--comment-mobile-depth)*0.75rem-0.4rem)]" />}
            <CommentCard
              comment={item}
              replying={replyDraft?.target.id === item.id}
              collapsed={collapsed.has(item.id)}
              canWithdrawReaction={item.deleted && canWithdrawDeletedReaction}
              acceptedAnswer={props.acceptedCommentId === item.id}
              canAcceptAnswer={props.canAcceptAnswer && !item.deleted && item.author.id !== user?.id}
              highlighted={highlighted === item.id}
              onEdit={() => {
                if (!edits[item.id]) updateDraft(item.id, { base: item.updatedAt, original: item.body, body: item.body });
                window.requestAnimationFrame(() => document.getElementById("edit-" + item.id)?.focus());
              }}
              onDelete={() => void remove(item)}
              onJumpParent={(id) => jumpTo(id, item.id)}
              onReact={(reaction) => void react(item, reaction)}
              onReply={() => props.onReply(item)}
              onPin={() => void pin(item)}
              onShare={() => void copyBranch(item)}
              onToggleCollapse={hasChildren ? () => setCollapsed((current) => toggleSet(current, item.id)) : undefined}
              onWatch={() => void watch(item)}
              onAcceptAnswer={props.onAcceptAnswer ? () => void props.onAcceptAnswer?.(item.id) : undefined}
            />
            {edits[item.id] && <CommentEditForm draft={edits[item.id]} item={item} onChange={body => updateDraft(item.id, { body })} onCancel={() => cancelEdit(item.id)} onSave={() => void edit(item)} />}
            {item.hasMoreReplies ? <button className="focus-ring mt-2 min-h-9 text-sm font-bold text-[var(--accent)] hover:underline" type="button" onClick={() => void loadChildren(item)}>{t("mods.comments.loadReplies", { count: item.childCount })}</button> : null}
            {item.canReply && replyDraft?.target.id === item.id ? (
              <form className="my-2 min-w-0 border-l-2 border-[var(--accent)] pl-2" onSubmit={(event) => props.onReplySubmit(event, replyDraft)}>
                <p className="mb-2 text-sm font-bold text-[var(--muted)]">{t("mods.comments.replyingTo", { name: item.author.username })}</p>
                <CommentMarkdownEditor failed={replyDraft.failed} onFailuresChange={failed => props.onReplyDraftChange(item.id, { failed })} attachments={replyDraft.attachments} inputRef={replyInput} onAttachmentsChange={(attachments) => props.onReplyDraftChange(item.id, { attachments })} onChange={(body) => props.onReplyDraftChange(item.id, { body })} onError={props.onMessage} onUploadingChange={(uploading) => props.onReplyDraftChange(item.id, { uploading })} placeholder={t("browse.comment")} token={token} value={replyDraft.body} />
                <p className="mt-2 text-xs text-[var(--muted)]">{t("mods.comments.cyHint")}</p>
                {props.message && <p role="status">{props.message}</p>}
                <div className="mt-2 flex flex-wrap justify-end gap-2">
                  <div className="flex gap-2">
                  <button className="button-secondary focus-ring" type="button" onClick={props.onReplyCancel}>{t("common.cancel")}</button>
                  <Button variant="primary" busy={props.submitting} disabled={exceedsCommentTextLimit(replyDraft.body) || props.cooldown > 0 || replyDraft.uploading} type="submit">{props.cooldown ? t("commentFeedback.retryAfter", { seconds: props.cooldown }) : replyDraft.uploading ? t("mods.comments.editor.uploading") : t("mods.comments.reply")}</Button>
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

function CommentEditForm({ draft, item, onChange, onCancel, onSave }: {
  draft: EditDraft; item: CommentItem; onChange: (body: string) => void; onCancel: () => void; onSave: () => void;
}) {
  const { t } = useI18n();
  const conflict = draft.conflict || draft.base !== item.updatedAt;
  const [copied, setCopied] = useState("");
  return <form className="mt-2 grid min-w-0 grid-cols-1 gap-3" onSubmit={event => { event.preventDefault(); onSave(); }}>
    {draft.error && <p role="alert">{draft.error}</p>}
    <div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2">
      <label>{t("interaction.local")}<textarea id={"edit-" + item.id} name="editComment" className="field" rows={5} autoFocus disabled={draft.busy} maxLength={maxCommentDraftUnits} value={draft.body} onChange={event => onChange(event.target.value)} /></label>
      {conflict && <label>{t("interaction.remote")} · {item.updatedAt}<textarea name="savedComment" className="field" rows={5} readOnly value={item.deleted ? t("mods.comments.deleted") : item.body} /></label>}
    </div>
    {exceedsCommentTextLimit(draft.body) && <p role="alert">{t("commentFeedback.bodyLimit", { count: maxCommentCharacters })}</p>}
    <div className="flex flex-wrap gap-2">
      <IconButton icon="copy" label={t("interaction.copyLocal")} onClick={async () => {
        try { await navigator.clipboard.writeText(draft.body); setCopied(t("interaction.copied")); }
        catch { setCopied(t("common.copyFailed")); }
      }} /><span role="status">{copied}</span>
      <button type="button" className="button-secondary focus-ring" disabled={draft.busy} onClick={onCancel}>{t("common.cancel")}</button>
      <button type="submit" className="button-primary focus-ring" disabled={!validComment(draft.body) || !item.canEdit || item.deleted || draft.busy || trimCommentBody(draft.body) === item.body}>{t(conflict ? "interaction.merge" : "common.save")}</button>
    </div>
  </form>;
}

function CommentCard({
  collapsed,
  replying,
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
  collapsed: boolean;
  replying: boolean;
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
  const [expanded, setExpanded] = useState(false);
  const authorName = comment.author.username;
  const time = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(new Date(comment.createdAt));
  return (
    <article className={`@container min-w-0 px-1 pt-1 sm:px-2 sm:pb-1 ${acceptedAnswer || highlighted ? "bg-[var(--accent-soft)]" : "bg-[var(--panel)]"}`}>
      <div className="grid min-w-0 grid-cols-1 items-center gap-x-2 @2xl:grid-cols-[minmax(0,1fr)_auto]">
        <header className="flex min-w-0 items-center gap-2">
          <span className="flex shrink-0 [&>span>button]:grid [&>span>button]:size-[var(--target)] [&>span>button]:place-items-center">
            <UserCardAvatar avatarUrl={comment.author.avatarUrl} onlineStatus={comment.author.onlineStatus} size={32} userId={comment.author.id} username={authorName} />
          </span>
          <div className="min-w-0 shrink-0 max-w-[45%]">
            <Link className="focus-ring block truncate rounded text-sm font-bold leading-5 hover:text-[var(--accent)]" title={authorName} href={`/user/${comment.author.id}`}>{authorName}</Link>
            <time className="block truncate text-xs leading-4 text-[var(--muted)] tabular-nums" dateTime={comment.createdAt} title={time}>{time}</time>
          </div>
          {comment.parent && <div className="flex min-w-0 flex-1 items-center gap-1 text-xs">
            <button className="focus-ring min-h-[var(--target)] min-w-0 flex-1 truncate rounded text-left text-[var(--muted)] hover:text-[var(--accent)]"
              type="button" onClick={() => onJumpParent(comment.parent!.id)}>
              <span className="font-semibold text-[var(--accent)]">@{comment.parent.authorName}</span> · {comment.parent.deleted ? t("mods.comments.deleted") : comment.parent.bodySummary}
            </button>
            {!comment.parent.deleted && <IconButton icon={expanded ? "up" : "quote"} size={16} expanded={expanded}
              label={t(expanded ? "interaction.lessQuote" : "interaction.moreQuote")} onClick={() => setExpanded(value => !value)} />}
          </div>}
          {comment.floorNumber ? <a className="focus-ring ml-auto inline-flex min-h-[var(--target)] min-w-[var(--target)] shrink-0 items-center justify-center rounded text-xs font-semibold tabular-nums text-[var(--accent)] hover:underline" href={`#floor-${comment.floorNumber}`}>{t("commentFeedback.floorLabel", { floor: comment.floorNumber })}</a> : null}
        </header>
        <div className="col-span-full min-w-0 text-sm leading-[1.3125rem] @2xl:pl-11">
          {(comment.author.projectRole || comment.pinned || acceptedAnswer) && <div className="mb-1 flex flex-wrap gap-x-3 text-xs font-semibold text-[var(--accent)]">
            {comment.author.projectRole && <span>{t(`mods.comments.projectRoles.${comment.author.projectRole}`)}</span>}
            {comment.pinned && <span>{t("mods.comments.pinnedBadge")}</span>}
            {acceptedAnswer && <span>{t("communityPosts.bounty.acceptedAnswer")}</span>}
          </div>}
          {expanded && comment.parent && !comment.parent.deleted && <blockquote className="my-1 border-l-2 border-[var(--accent)] pl-2 text-xs whitespace-pre-wrap text-[var(--muted)]">{comment.parent.bodySummary}</blockquote>}
          {comment.deleted ? <p className="italic text-[var(--muted)]">{t("mods.comments.deleted")}</p> : <div className="markdown-preview min-w-0 [&_.markdown-preview-grid]:gap-1 [&_.markdown-preview-grid]:leading-[1.3125rem]"><MarkdownRenderer commentFloorLinks emptyText="" markdown={comment.body} /></div>}
          {comment.attachments?.length ? <div className="mt-1 flex flex-wrap gap-2">{comment.attachments.map((attachment) => {
            const label = `${attachment.kind === "log" ? t("mods.comments.editor.logAttachment") : t("mods.comments.editor.fileAttachment")} · ${attachment.fileName} · ${formatBytes(attachment.sizeBytes)}`;
            if (attachment.url && attachment.kind === "log") return <Link className="rounded-md border border-[var(--line)] bg-[var(--panel-subtle)] px-3 py-2 text-sm font-bold text-[var(--accent)] hover:border-[var(--accent)]" href={attachment.url} key={attachment.fileId}>{label}</Link>;
            if (attachment.url) return <a className="rounded-md border border-[var(--line)] bg-[var(--panel-subtle)] px-3 py-2 text-sm font-bold text-[var(--accent)] hover:border-[var(--accent)]" href={`${apiBaseURL}${attachment.url}`} key={attachment.fileId}>{t("mods.comments.editor.download")} · {label}</a>;
            return <span className="rounded-md border border-[var(--line)] px-3 py-2 text-sm text-[var(--muted)]" key={attachment.fileId}>{t(`mods.comments.editor.attachmentStatus.${attachment.status}`)} · {label}</span>;
          })}</div> : null}
        </div>
        <div data-comment-actions="" className="focus-scroll flex min-w-0 items-center gap-1 overflow-x-auto overscroll-x-contain text-xs [scrollbar-width:thin] @2xl:col-start-2 @2xl:row-start-1 @2xl:max-w-[54cqw] [&>button]:shrink-0">
            {reactionOptions.map(([reaction, emoji]) => {
              const count = comment.reactions[reaction] || 0;
              const selected = comment.userReactions.includes(reaction);
              return count || selected ? <button key={reaction} aria-pressed={selected} className={`focus-ring min-h-[var(--target)] min-w-[var(--target)] rounded-lg border px-1 text-xs tabular-nums ${selected ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-transparent hover:bg-[var(--panel-subtle)]"}`} disabled={!comment.canReact && !(canWithdrawReaction && selected)} type="button" onClick={() => onReact(reaction)}>{emoji} {count}</button> : null;
            })}
            {comment.canReact && <>
              <IconButton size={16} icon="smile" label={t("mods.comments.addReaction")} aria-haspopup="dialog" onClick={() => setPickerOpen(true)} />
              {pickerOpen && <PickerDialog layout="form" className="max-w-60" aria-label={t("mods.comments.addReaction")} onDismiss={() => setPickerOpen(false)}>
                <div className="grid grid-cols-4 gap-1 overflow-y-auto p-3">
                  {reactionOptions.map(([reaction, emoji]) => <button className="focus-ring min-h-11 rounded-md text-lg hover:bg-[var(--panel-subtle)]" aria-pressed={comment.userReactions.includes(reaction)} key={reaction} type="button" onClick={() => { setPickerOpen(false); onReact(reaction); }}>{emoji}</button>)}
                  <button className="button-secondary focus-ring col-span-4" type="button" onClick={() => setPickerOpen(false)}>{t("common.close")}</button>
                </div>
              </PickerDialog>}
            </>}
            {comment.canReply && <IconButton size={16} icon="reply" label={t("mods.comments.reply")} pressed={replying}
              tooltip={t("mods.comments.replyingTo", { name: authorName })} onClick={onReply} />}
            {comment.canWatch && <IconButton size={16} icon="bell" pressed={!!comment.currentUserWatch?.active}
              label={t(comment.currentUserWatch?.active ? "mods.comments.watchedButton" : "mods.comments.watchButton")} onClick={onWatch} />}
            {onToggleCollapse && <IconButton size={16} icon={collapsed ? "down" : "up"} expanded={!collapsed}
              label={t(collapsed ? "mods.comments.expandBranch" : "mods.comments.collapseBranch")} onClick={onToggleCollapse} />}
            <IconButton size={16} icon="share" label={t("mods.comments.shareBranch")} onClick={onShare} />
            {comment.canPin && <IconButton size={16} icon="pin" pressed={comment.pinned} label={t(comment.pinned ? "mods.comments.unpin" : "mods.comments.pin")} onClick={onPin} />}
            {comment.canEdit && <IconButton size={16} icon="edit" label={t("common.edit")} onClick={onEdit} />}
            {comment.canReport && <UnifiedReportButton className="[&>svg]:size-4" label={t("mods.comments.report")} targetAuthor={authorName}
                  targetId={comment.id} targetSummary={comment.body.slice(0, 180) || t("mods.comments.deleted")} targetType="comment" />}
            {comment.canDelete && <IconButton size={16} icon="trash" tone="danger" label={t("common.delete")} onClick={onDelete} />}
            {canAcceptAnswer && onAcceptAnswer ? <button className="min-h-[var(--target)] text-xs font-semibold text-[var(--accent)] hover:underline" type="button" onClick={onAcceptAnswer}>{t("communityPosts.bounty.acceptAnswer")}</button> : null}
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
  return <main className="min-h-screen bg-[var(--background)] px-4 py-8 text-[var(--foreground)]"><section className="mx-auto max-w-4xl">
    {visibleTarget ? <><Link className="font-bold text-[var(--accent)] hover:underline" href={visibleTarget.url}>← {visibleTarget.title}</Link><h1 id="thread-title" tabIndex={-1} className="focus-ring mt-4 text-3xl font-black">{t("mods.comments.branchTitle")}</h1></> : null}
    {threadLoaded && pathTruncated ? <p className="mt-4 text-sm text-[var(--muted)]">{t("mods.comments.pathTruncated")}</p> : null}
    {visibleError ? <p className="surface mt-5 p-5">{visibleError}</p> : null}
    {visibleItems.length && visibleTarget ? <ThreadTree key={threadKey + auth.generation} auth={auth} target={visibleTarget} items={visibleItems} setItems={setItems} /> : !visibleError ? <p className="mt-5 text-[var(--muted)]">{t("common.loading")}</p> : null}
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
  return <div className="mt-3 border-t border-[var(--line)] py-4 text-center text-sm text-[var(--muted)]">{t("mods.comments.empty")}</div>;
}
