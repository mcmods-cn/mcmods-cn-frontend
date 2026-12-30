"use client";

import Link from "next/link";
import { ProgressBar } from "./ui/progress-bar";
import { readCollection } from "../_lib/collection-api";
import { collectWindows, type CollectionWindow } from "../_lib/collection-pages.mts";
import { FormEvent, ReactNode, useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { captureAuthenticatedSession, hasPermission, type AuthUser } from "../_lib/auth";
import { discardDamagedPayment, inspectEconomyIntent, beginEconomyIntent, economyIntentRequest, pendingEconomyIntent, settleEconomyIntent, type EconomyIntent } from "../_lib/economy-intent.mts";
import { ApiError, apiRequest } from "../_lib/api";
import { withVerifiedSession } from "../_lib/verified-session-write";
import {
  Currency,
  EconomyOverview,
  ShopItem,
  TaskDefinition,
  translatedRecord,
} from "../_lib/community-api";
import { useI18n } from "../_lib/i18n-provider";
import { CatalogResourceIconValue } from "./catalog-resource-icon";
import { uploadUserFileToOSS } from "../_lib/oss-upload";
import { notifySite } from "../_lib/site-notice";
import { mergeTransactionHead, taskProgress, transferEstimate } from "../_lib/economy-display.mts";
import { ModResourcePickerDialog, type ProjectResourceType } from "./editor/mod-resource-picker";

type ProfileSettingsResult = {
  profileBackgroundUrl: string;
};

type CurrencyTransaction = {
  currency: Pick<Currency, "publicId" | "code" | "name" | "icon">;
  amountDelta: number;
  balanceAfter: number;
  transactionType: string;
  counterparty: { publicId: string; username: string };
  referenceType: string;
  referenceKey: string;
  createdAt: string;
};

type ExperienceTransaction = {
  amountDelta: number;
  experienceAfter: number;
  reason: string;
  referenceType: string;
  referenceKey: string;
  createdAt: string;
};

type TransactionPage<T> = { items: T[]; nextCursor: string };

const economySections = ["overview", "currencies", "shop", "tasks"] as const;
type EconomySection = (typeof economySections)[number];

export function UserEconomyPanel({
  token,
  user,
  onBackgroundChange,
}: {
  token: string;
  user: AuthUser;
  onBackgroundChange: (url: string) => void;
}) {
  const { locale, t } = useI18n();
  const query = useSearchParams();
  const targetType = query.get("objectType") || "";
  const targetId = query.get("publicId") || "";
  const targetDOMId = targetId && ["currency", "task", "shop_item"].includes(targetType) ? `economy-${targetType}-${targetId}` : "";
  const { record, pendingPayment, refreshRecord, submit, paymentBlocked } = usePaymentIntent(user, token);
  const canTransfer = hasPermission(user, "economy.transfer");
  const canPurchase = hasPermission(user, "shop.purchase");
  const [overview, setOverview] = useState<EconomyOverview | null>(null);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [shopItems, setShopItems] = useState<ShopItem[]>([]);
  const [tasks, setTasks] = useState<TaskDefinition[]>([]);
  const money = useTransactionHistory<CurrencyTransaction>(token, "/api/v1/users/me/economy/transactions");
  const experience = useTransactionHistory<ExperienceTransaction>(token, "/api/v1/users/me/experience/transactions");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [recipient, setRecipient] = useState("");
  const [recipientType, setRecipientType] = useState<"identifier" | "public_id">("identifier");
  const recipientHintId = useId();
  const [transferCurrency, setTransferCurrency] = useState("");
  const [transferAmount, setTransferAmount] = useState("");
  const amountHintId = useId();
  const [heatBoostItem, setHeatBoostItem] = useState<ShopItem | null>(null);
  const [usingBackground, setUsingBackground] = useState(false);
  const [refreshingBackground, setRefreshingBackground] = useState(false);
  const [backgroundRefreshFailed, setBackgroundRefreshFailed] = useState(false);
  const [failedSections, setFailedSections] = useState<EconomySection[]>([]);
  const mounted = useRef(false);
  const currentLoad = useRef<AbortController | null>(null);
  const currentTransfer = useRef<AbortController | null>(null);
  const activeOperation = useRef("");
  const actionsBusy = Boolean(busy) || usingBackground || loading;
  const backgroundUseInFlight = useRef(false);
  const backgroundPreviewRequest = useRef<AbortController | null>(null);

  const reconcileOnResume = useRef(false);
  const resume = useEffectEvent(() => {
    setBusy(activeOperation.current);
    setUsingBackground(backgroundUseInFlight.current);
    setRefreshingBackground(false);
    refreshRecord();
    if (reconcileOnResume.current) {
      reconcileOnResume.current = false;
      void refreshProfileBackground();
    }
  });
  useEffect(() => {
    mounted.current = true;
    const timer = window.setTimeout(resume, 0);
    return () => {
      clearTimeout(timer);
      mounted.current = false;
      reconcileOnResume.current = !!backgroundPreviewRequest.current || backgroundUseInFlight.current || activeOperation.current === "use";
      currentLoad.current?.abort();
      currentTransfer.current?.abort();
      backgroundPreviewRequest.current?.abort();
      backgroundPreviewRequest.current = null;
    };
  }, []);

  const load = useCallback(async (sections: readonly EconomySection[] = economySections) => {
    currentLoad.current?.abort();
    const controller = new AbortController();
    currentLoad.current = controller;
    const { signal } = controller;
    const failed: EconomySection[] = [];
    setLoading(true);
    async function read<T>(section: EconomySection, path: string, apply: (value: T) => void) {
      if (!sections.includes(section)) return;
      try {
        const limits = section === "overview" ? ["balanceLimit", "inventoryLimit", "pendingLimit"] : ["limit"];
        const value = await readCollection<T>(path, limits, { signal }, token);
        if (section === "overview") {
          const overview = value as EconomyOverview;
          const more = (field: string) => (offset: number, limit: number) => readCollection<EconomyOverview>(
            path + "?" + field + "Offset=" + offset + "&" + field + "Limit=" + limit, limits, { signal }, token);
          const [balances, inventory, pending] = await Promise.all([
            collectWindows(overview, p => p.balances ?? [], p => p.balancePage, more("balance"), signal),
            collectWindows(overview, p => p.inventory ?? [], p => p.inventoryPage, more("inventory"), signal),
            collectWindows(overview, p => Object.entries(p.pendingCurrency ?? {}), p => p.pendingPage, more("pending"), signal),
          ]);
          Object.assign(overview, { balances, inventory, pendingCurrency: Object.fromEntries(pending) });
        } else if (section === "currencies" || section === "shop") {
          type Items = CollectionWindow & { items: unknown[] };
          const page = value as Items;
          page.items = await collectWindows(page, p => p.items, p => p, (offset, limit) => readCollection<Items>(
            path + "?offset=" + offset + "&limit=" + limit, limits, { signal }, token), signal);
        }
        if (!signal.aborted) apply(value);
      } catch { if (!signal.aborted) failed.push(section); }
    }
    await Promise.all([
      read<EconomyOverview>("overview", "/api/v1/users/me/economy", value => {
        setOverview(value);
        setTransferCurrency(current => value.balances.some(balance => balance.code === current) ? current : value.balances[0]?.code || "");
      }),
      read<{ items: Currency[] }>("currencies", "/api/v1/economy/currencies", value => setCurrencies(value.items)),
      read<{ items: ShopItem[] }>("shop", "/api/v1/shop/items", value => {
        setShopItems(value.items);
      }),
      read<{ items: TaskDefinition[] }>("tasks", "/api/v1/users/me/tasks", value => setTasks(value.items)),
    ]);
    if (!signal.aborted) {
      setFailedSections(previous => [...previous.filter(section => !sections.includes(section)), ...failed]);
      setLoading(false);
      currentLoad.current = null;
    }
  }, [token]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const currencyByCode = useMemo(
    () => new Map(currencies.map((currency) => [currency.code, currency])),
    [currencies],
  );

  function beginOperation(action: string) {
    if (activeOperation.current || currentLoad.current || backgroundUseInFlight.current) return false;
    activeOperation.current = action;
    setBusy(action);
    return true;
  }

  function endOperation() {
    activeOperation.current = "";
    setBusy("");
  }

  async function checkIn() {
    if (!beginOperation("checkin")) return;
    try {
      const result = await apiRequest<{ amount: number; currency: string }>(
        "/api/v1/users/me/economy/checkin",
        { method: "POST" },
        token,
      );
      if (!mounted.current) return;
      notifySite(
        t("user.checkinSuccess", {
          amount: result.amount,
          currency: currencyName(currencyByCode.get(result.currency), locale),
        }),
        t("user.dailyCheckin"),
        "success",
      );
      void money.refresh();
      await load(["overview"]);
    } catch (error) {
      if (mounted.current) notifySite(errorMessage(error, t("user.checkinFailed")), t("user.dailyCheckin"), "danger");
    } finally {
      endOperation();
    }
  }

  const recipientValue = recipient.trim();
  const validRecipient = recipientType === "public_id" ? /^[a-z0-9]{9}$/i.test(recipientValue) : Boolean(recipientValue);

  const estimate = transferEstimate(transferAmount, currencyByCode.get(transferCurrency)?.transferTaxBps ?? 0);

  function transfer(event: FormEvent) {
    event.preventDefault();
    if (pendingPayment || !canTransfer || !validRecipient || !currencyByCode.has(transferCurrency) || !estimate || estimate.received <= 0) return;
    void pay({ kind: "transfer", payload: {
      ...(recipientType === "public_id" ? { recipientPublicId: recipientValue.toLowerCase() } : { recipient: recipientValue }),
      currency: transferCurrency, amount: estimate.amount,
    } });
  }

  function purchase(item: ShopItem) {
    if (!pendingPayment && canPurchase && item.canPurchase) void pay({ kind: "purchase", payload: { itemCode: item.code, quantity: 1 } });
  }

  function permitted(intent: EconomyIntent) {
    if (intent.kind === "transfer") return canTransfer;
    if (intent.kind === "purchase") return canPurchase;
    // An unconfirmed receipt must remain retrievable when the last item was consumed.
    return pendingPayment?.key !== undefined || shopItems.some(item => item.code === intent.payload.itemCode && item.canUse);
  }

  async function pay(intent: EconomyIntent, retryKey?: string) {
    if (!permitted(intent) || !beginOperation(intent.kind)) return;
    const title = t(intent.kind === "transfer" ? "user.transfer" : "user.shop");
    try {
      const result = await submit(intent, retryKey);
      if (!mounted.current || !result) return;
      const { payment, receipt } = result;
      if (!receipt) notifySite(t("social.archived"), title, "success");
      if (payment.kind === "use") {
        const input = payment.payload;
        setHeatBoostItem(null);
        if (receipt?.remaining !== undefined) {
          const remaining = receipt.remaining;
          setShopItems(items => items.map(item => item.code === input.itemCode ? { ...item, inventoryQuantity: remaining } : item));
          notifySite(t("fileId" in input ? "user.profileBackgroundUpdated" : "user.heatBoostApplied"), title, "success");
        } else void load(["shop"]);
        if ("fileId" in input) await refreshProfileBackground();
        return;
      }
      if (payment.kind === "transfer") {
        const input = payment.payload;
        if (receipt) notifySite(`${input.recipient ?? input.recipientPublicId} · ${input.currency} · ${t("user.transferSuccess", { received: receipt.received ?? 0, tax: receipt.tax ?? 0 })}`, title, "success");
        setRecipient(""); setTransferAmount("");
      } else if (receipt) {
        const code = payment.payload.itemCode;
        const item = shopItems.find(candidate => candidate.code === code);
        notifySite(t("user.purchaseSuccess", { name: item ? localizedName(item, locale) : code }), title, "success");
      }
      void money.refresh();
      await load(payment.kind === "transfer" ? ["overview"] : ["overview", "shop"]);
    } catch (error) {
      if (mounted.current) notifySite(error instanceof ApiError && error.code === "TRANSFER_RECIPIENT_AMBIGUOUS"
        ? t("user.transferRecipientAmbiguous") : errorMessage(error, t(intent.kind === "transfer" ? "user.transferFailed"
          : intent.kind === "purchase" ? "user.purchaseFailed" : "user.itemUseFailed")), title, "danger");
    } finally {
      endOperation();
    }
  }

  async function refreshProfileBackground() {
    if (!mounted.current || backgroundPreviewRequest.current) return;
    const controller = new AbortController();
    backgroundPreviewRequest.current = controller;
    setRefreshingBackground(true);
    try {
      const settings = await apiRequest<ProfileSettingsResult>("/api/v1/users/me/profile-settings", { signal: controller.signal }, token);
      if (controller.signal.aborted) return;
      onBackgroundChange(settings.profileBackgroundUrl);
      setBackgroundRefreshFailed(false);
    } catch {
      if (!controller.signal.aborted) setBackgroundRefreshFailed(true);
    } finally {
      if (backgroundPreviewRequest.current === controller) {
        backgroundPreviewRequest.current = null;
        setRefreshingBackground(false);
      }
    }
  }

  async function applyProfileBackground(item: ShopItem, file: File) {
    if (backgroundUseInFlight.current || backgroundPreviewRequest.current || activeOperation.current || currentLoad.current || !item.canUse) return;
    const controller = new AbortController();
    currentTransfer.current = controller;
    backgroundUseInFlight.current = true;
    setUsingBackground(true);
    try {
      const uploaded = await uploadUserFileToOSS(file, token, "profile_background", undefined, controller.signal);
      if (!mounted.current) return;
      backgroundUseInFlight.current = false;
      await pay({ kind: "use", payload: { itemCode: item.code, fileId: uploaded.id } });
    } catch (error) {
      if (mounted.current) notifySite(errorMessage(error, t("user.itemUseFailed")), t("user.shop"), "danger");
    } finally {
      currentTransfer.current = null;
      backgroundUseInFlight.current = false;
      setUsingBackground(false);
    }
  }



  useEffect(() => {
    if (loading || !targetDOMId) return;
    const element = document.getElementById(targetDOMId);
    element?.scrollIntoView({ block: "center" });
    element?.focus({ preventScroll: true });
  }, [loading, targetDOMId]);

  const targetCurrency = targetType === "currency" ? currencies.find((item) => item.publicId === targetId) : undefined;
  const targetExists = targetType === "currency" ? Boolean(targetCurrency) : targetType === "task" ? tasks.some((item) => item.publicId === targetId) : targetType === "shop_item" ? shopItems.some((item) => item.publicId === targetId) : false;
  const targetSection = targetType === "currency" ? "currencies" : targetType === "task" ? "tasks" : "shop";
  const sectionLabels: Record<EconomySection, string> = { overview: t("user.economyAndProgression"), currencies: t("user.transferCurrency"), shop: t("user.shop"), tasks: t("user.tasks") };
  if (loading && !overview && !failedSections.length) {
    return <section className="surface rounded-lg p-12 text-center font-bold text-[var(--muted)]">{t("common.loading")}</section>;
  }

  return (
    <section className="grid gap-4">
      {record.state === "disabled" && <div role="alert">{t("user.paymentStorageFailed")} <button type="button" className="button-secondary focus-ring" onClick={refreshRecord}>{t("common.retry")}</button></div>}
      {record.state === "damaged" && <div className="surface grid gap-2 break-all rounded p-4" role="alert">
        <p>{t("user.paymentDamaged")} <code>{record.receipt}</code></p>
        <a className="focus-ring underline" href="#payment-history">{t("user.transactionHistory")}</a>
        <button className="button-secondary focus-ring" disabled={actionsBusy} type="button" onClick={() => {
          if (!window.confirm(t("user.paymentReconciledConfirm"))) return;
          try { discardDamagedPayment(window.sessionStorage, user.id, record.raw); }
          catch { notifySite(t("user.paymentStorageFailed"), t("user.transactionHistory"), "danger"); }
          refreshRecord();
        }}>{t("user.paymentReconciled")}</button>
      </div>}
      {pendingPayment && !busy && <div role="status" className="surface rounded p-4">
        <p>{t("user.paymentUnconfirmed", { operation: pendingPayment.kind === "use"
          ? t("social.useItem", { item: pendingPayment.payload.itemCode, target: "fileId" in pendingPayment.payload ? pendingPayment.payload.fileId : pendingPayment.payload.targetId })
          : pendingPayment.kind === "purchase"
          ? pendingPayment.payload.itemCode : `${pendingPayment.payload.amount} ${pendingPayment.payload.currency} → ${pendingPayment.payload.recipient ?? pendingPayment.payload.recipientPublicId}` })}</p>
        <div className="mt-2 flex gap-3">
          <button className="button-primary" disabled={actionsBusy || !permitted(pendingPayment)} type="button" onClick={() => void pay(pendingPayment, pendingPayment.key)}>{t("common.retry")}</button>
          <button className="button-secondary" disabled={actionsBusy} type="button" onClick={() => {
            if (window.confirm(t("user.paymentReconciledConfirm"))) {
              settleEconomyIntent(window.sessionStorage, user.id, pendingPayment.key);
              refreshRecord();
            }
          }}>{t("user.paymentReconciled")}</button>
        </div>
      </div>}
      {failedSections.length > 0 && <div role="alert" className="surface rounded p-4">
        <p>{t("user.economyLoadFailed")} {failedSections.map(section => sectionLabels[section]).join(" · ")}</p>
        <button className="button-secondary focus-ring mt-2" disabled={actionsBusy} type="button" onClick={() => void load(failedSections)}>{t("common.retry")}</button>
      </div>}
      {targetDOMId && !loading && !failedSections.includes(targetSection) && !targetExists ? <p className="surface rounded p-4" role="alert">{t("user.economyObjectUnavailable")}</p> : null}
      {targetCurrency ? <article className="surface rounded-lg border-2 border-[var(--accent)] p-5" id={targetDOMId} tabIndex={-1}><h3 className="text-lg font-black">{currencyName(targetCurrency, locale)}</h3><p>{targetCurrency.description}</p><code>{targetCurrency.code}</code></article> : null}
      <div className="surface rounded-lg p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-black">{t("user.economyAndProgression")}</h2>
            <p className="mt-1 text-sm text-[var(--muted)]">
              {overview && t("user.economyDescription", { timezone: overview.timezone || "UTC" })}
            </p>
          </div>
          <Link className="target-link text-sm font-semibold text-[var(--accent)] hover:underline" href="/permissions/compare" prefetch={false}>{t("user.compareLevels")}</Link>
          <button className="button-secondary focus-ring" disabled={actionsBusy} type="button" onClick={() => { void load(); void money.refresh(); void experience.refresh(); }}>
            {t("common.refresh")}
          </button>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {overview && <Metric label={t("user.currentLevel")} value={String(overview.level)} />}
          {overview && <Metric label={t("user.experience")} value={formatNumber(overview.experience, locale)} />}
          {overview?.pendingExperience && overview.pendingExperience !== "0" && <Metric label={t("social.pendingRewards")} value={overview.pendingExperience + " XP"} />}
          {Object.entries(overview?.pendingCurrency || {}).filter(([, amount]) => amount !== "0").map(([code, amount]) =>
            <Metric key={"pending-" + code} label={t("social.pendingRewards")} value={amount + " " + code} />)}
          {(overview?.balances ?? []).map((balance) => (
            <Metric
              key={balance.code}
              label={currencyName(currencyByCode.get(balance.code), locale, balance.name)}
              value={formatNumber(balance.balance, locale)}
              icon={balance.icon}
            />
          ))}
        </div>
      </div>


      <div className="grid gap-4 xl:grid-cols-2">
        <CheckIn overview={overview} currencyByCode={currencyByCode} disabled={actionsBusy || failedSections.includes("overview")} checkIn={checkIn} />

        <section className="surface rounded-lg p-5">
          <h3 className="text-lg font-black">{t("user.transfer")}</h3>
          <form onSubmit={transfer}>
            <fieldset disabled={busy === "transfer" || paymentBlocked} className="mt-4 grid min-w-0 gap-3 sm:grid-cols-2">
            <label className="grid gap-2 sm:col-span-2">
              <span className="text-sm font-bold">{t("user.transferRecipientType")}</span>
              <select aria-label={t("user.transferRecipientType")} className="field" value={recipientType} disabled={busy === "transfer"} onChange={(event) => setRecipientType(event.target.value as "identifier" | "public_id")}>
                <option value="identifier">{t("user.transferRecipientUsernameOrEmail")}</option>
                <option value="public_id">{t("user.transferRecipientPublicId")}</option>
              </select>
            </label>
            <label className="grid gap-2 sm:col-span-2">
              <span className="text-sm font-bold">{t("user.transferRecipient")}</span>
              <input
                className="field"
                aria-label={t("user.transferRecipient")}
                aria-invalid={recipientType === "public_id" && Boolean(recipientValue) && !validRecipient}
                aria-describedby={recipientType === "public_id" ? recipientHintId : undefined}
                placeholder={t(recipientType === "public_id" ? "user.transferRecipientPublicIdPlaceholder" : "user.transferRecipientPlaceholder")}
                value={recipient}
                onChange={(event) => setRecipient(event.target.value)}
              />
              {recipientType === "public_id" ? <span id={recipientHintId} className="text-xs text-[var(--muted)]">{t("user.transferRecipientPublicIdHint")}</span> : null}
            </label>
            <label className="grid gap-2">
              <span className="text-sm font-bold">{t("user.transferCurrency")}</span>
              <select
                className="field"
                value={transferCurrency}
                onChange={(event) => setTransferCurrency(event.target.value)}
              >
                {(overview?.balances ?? []).map((balance) => (
                  <option key={balance.code} value={balance.code}>
                    {currencyName(currencyByCode.get(balance.code), locale, balance.name)}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-2">
              <span className="text-sm font-bold">{t("user.transferAmount")}</span>
              <input
                className="field"
                type="text"
                inputMode="numeric"
                required
                aria-describedby={amountHintId}
                aria-invalid={Boolean(transferAmount && (!estimate || estimate.received <= 0))}
                value={transferAmount}
                onChange={(event) => setTransferAmount(event.target.value)}
              />
            </label>
            <div id={amountHintId} className="text-xs text-[var(--muted)] sm:col-span-2">
              {estimate && estimate.received > 0
                ? <p role="status">{t("social.estimate", { ...estimate, currency: transferCurrency })}</p>
                : <p>{t("social.invalidAmount")}</p>}
              {currencyByCode.has(transferCurrency) && t("user.transferTax", {
                rate: ((currencyByCode.get(transferCurrency)?.transferTaxBps ?? 0) / 100).toFixed(2),
              })}
            </div>
            <button
              className="button-primary focus-ring justify-self-start"
              disabled={paymentBlocked || !canTransfer || !validRecipient || !currencyByCode.has(transferCurrency) || !estimate || estimate.received <= 0 || actionsBusy || failedSections.includes("overview") || failedSections.includes("currencies")}
              type="submit"
            >
              {t("user.confirmTransfer")}
            </button>
            </fieldset>
          </form>
        </section>
      </div>

      <div id="payment-history" tabIndex={-1} className="grid gap-4 xl:grid-cols-2">
        <TransactionHistory
          title={t("user.transactionHistory")}
          history={money} empty={t("user.noTransactions")}
        >
          {money.items.map((transaction, index) => (
            <HistoryRow
              key={`${transaction.createdAt}:${transaction.currency.code}:${index}`}
              amount={transaction.amountDelta}
              balance={transaction.balanceAfter}
              label={transactionLabel(transaction.transactionType, t)}
              detail={transaction.counterparty.username || transaction.referenceKey}
              unit={transaction.currency.code}
              icon={transaction.currency.icon}
              time={transaction.createdAt}
              locale={locale}
            />
          ))}
        </TransactionHistory>
        <TransactionHistory
          title={t("user.experienceHistory")}
          history={experience} empty={t("user.noExperienceTransactions")}
        >
          {experience.items.map((transaction, index) => (
            <HistoryRow
              key={`${transaction.createdAt}:${transaction.reason}:${index}`}
              amount={transaction.amountDelta}
              balance={transaction.experienceAfter}
              label={experienceReasonLabel(transaction.reason, t)}
              detail={transaction.referenceKey}
              time={transaction.createdAt}
              locale={locale}
            />
          ))}
        </TransactionHistory>
      </div>

      <section className="surface rounded-lg p-5">
        <h3 className="text-lg font-black">{t("user.tasks")}</h3>
        <p className="mt-1 text-sm text-[var(--muted)]">{t("user.tasksDescription")}</p>
        <div className="mt-5 grid gap-3 lg:grid-cols-2">
          {tasks.map((task) => {
            const target = Math.max(1, Number(task.condition.target ?? 1));
            const progress = Math.max(0, Number(task.progress ?? 0));
            const { complete, percent } = taskProgress(progress, target);
            return (
              <article className={`rounded-lg border p-4 ${targetId === task.publicId && targetType === "task" ? "border-[var(--accent)]" : "border-[var(--line)]"}`} id={`economy-task-${task.publicId}`} tabIndex={-1} key={task.publicId}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <ItemIcon icon={task.icon} name={localizedName(task, locale)} />
                    <div className="min-w-0">
                      <h4 className="font-black">{localizedName(task, locale)}</h4>
                      <p className="mt-1 text-sm text-[var(--muted)]">{localizedDescription(task, locale)}</p>
                    </div>
                  </div>
                  <span className="rounded-md bg-[var(--panel-subtle)] px-2 py-1 text-xs font-bold">
                    {t(`user.taskPeriods.${task.refreshPeriod}`)}
                  </span>
                </div>
                <div className="mt-4 h-2 overflow-hidden rounded-full bg-[var(--panel-subtle)]">
                  <ProgressBar label={t("user.taskProgress", { progress, target })} value={percent} />
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
                  <span>{t("user.taskProgress", { progress, target })}</span>
                  <span>{task.rewardedAt ? t("user.taskRewarded") : complete ? t("user.taskCompleted") : rewardText(task, currencyByCode, locale, t)}</span>
                </div>
              </article>
            );
          })}
          {!loading && !failedSections.includes("tasks") && tasks.length === 0 ? <EmptyState>{t("user.noTasks")}</EmptyState> : null}
        </div>
      </section>

      <section className="surface rounded-lg p-5">
        <h3 className="text-lg font-black">{t("user.shop")}</h3>
        <p className="mt-1 text-sm text-[var(--muted)]">{t("user.shopDescription")}</p>
        {backgroundRefreshFailed ? <div className="mt-3 flex flex-wrap items-center gap-3" role="alert">
          <p>{t("user.profileBackgroundPreviewUnavailable")}</p>
          <button className="button-secondary focus-ring" disabled={usingBackground || refreshingBackground} type="button" onClick={() => void refreshProfileBackground()}>{t("common.retry")}</button>
        </div> : null}
        <Inventory items={shopItems} targetId={targetType === "shop_item" ? targetId : ""}
          disabled={actionsBusy || failedSections.includes("shop")} paymentBlocked={paymentBlocked} canPurchase={canPurchase}
          refreshingBackground={refreshingBackground} currencyByCode={currencyByCode} purchase={purchase}
          applyProfileBackground={applyProfileBackground} setHeatBoostItem={setHeatBoostItem} />
      </section>
      <ModResourcePickerDialog
        editableBy={user}
        allowUnresolved={false}
        multiple={false}
        open={heatBoostItem !== null}
        projectTypes={(heatBoostItem?.itemType === "server_heat_boost"
          ? ["minecraft_server"]
          : ["mod", "modpack", "plugin", "map", "resource_pack", "shader_pack", "datapack", "addon"]) as ProjectResourceType[]}
        token={token}
        value={[]}
        labels={{
          title: t("user.selectHeatBoostTarget"),
          description: t("user.heatBoostTargetDescription"),
        }}
        onClose={() => setHeatBoostItem(null)}
        onConfirm={(resources) => {
          const item = heatBoostItem;
          const target = resources[0];
          if (item && target) void pay({ kind: "use", payload: {
            itemCode: item.code, targetType: target.kind || target.registry, targetId: target.publicId,
          } });
        }}
      />
    </section>
  );
}

function Metric({ label, value, icon }: { label: string; value: string; icon?: string }) {
  return (
    <div className="rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-4">
      <div className="flex items-center gap-2 text-sm font-bold text-[var(--muted)]">
        {icon ? <CatalogResourceIconValue className="h-6 w-6" fallbackName={label} value={icon} /> : null}
        <span>{label}</span>
      </div>
      <div className="mt-2 text-2xl font-black">{value}</div>
    </div>
  );
}

function CheckIn({ overview, currencyByCode, disabled, checkIn }: {
  overview: EconomyOverview | null; currencyByCode: Map<string, Currency>; disabled: boolean; checkIn: () => Promise<void>;
}) {
  const { locale, t } = useI18n();
  return (
    <section className="surface rounded-lg p-5">
      <h3 className="text-lg font-black">{t("user.dailyCheckin")}</h3>
      <p className="mt-2 text-sm text-[var(--muted)]">
        {overview?.checkin.enabled
          ? t("user.checkinReward", {
              amount: overview.checkin.amount,
              currency: currencyName(currencyByCode.get(overview.checkin.currency), locale),
            })
          : overview ? t("user.checkinDisabled") : null}
      </p>
      {overview?.checkin.eligibleAt && !overview.checkin.checkedInToday ? (
        <p className="mt-2 text-xs text-[var(--muted)]">
          {t("user.checkinEligibleAt", { time: new Date(overview.checkin.eligibleAt).toLocaleString(locale) })}
        </p>
      ) : null}
      <button
        className="button-primary focus-ring mt-5"
        disabled={
          !overview?.checkin.enabled ||
          overview.checkin.checkedInToday ||
          !overview.checkin.canCheckin || disabled
        }
        type="button"
        onClick={() => void checkIn()}
      >
        {overview?.checkin.checkedInToday ? t("user.checkedInToday") : t("user.checkinNow")}
      </button>
    </section>
  );
}

function Inventory({ canPurchase, items, targetId, paymentBlocked, disabled, refreshingBackground, currencyByCode, purchase, applyProfileBackground, setHeatBoostItem }: {
  canPurchase: boolean; items: ShopItem[]; targetId: string; paymentBlocked: boolean; disabled: boolean; refreshingBackground: boolean;
  currencyByCode: Map<string, Currency>; purchase: (item: ShopItem) => void; applyProfileBackground: (item: ShopItem, file: File) => Promise<void>;
  setHeatBoostItem: (item: ShopItem) => void;
}) {
  const { locale, t } = useI18n();
  return (
    <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {items.map((item) => {
        const quantity = item.inventoryQuantity ?? 0;
        const name = localizedName(item, locale);
        return (
          <article className={`flex min-h-64 flex-col rounded-lg border p-4 ${targetId === item.publicId ? "border-[var(--accent)]" : "border-[var(--line)]"}`} id={`economy-shop_item-${item.publicId}`} tabIndex={-1} key={item.publicId}>
            <div className="flex items-center gap-3">
              <ItemIcon icon={item.icon} name={name} />
              <div className="min-w-0">
                <h4 className="truncate font-black">{name}</h4>
                <p className="text-xs text-[var(--muted)]">{t("user.inventoryQuantity", { count: quantity })}</p>
              </div>
            </div>
            <p className="mt-4 line-clamp-3 text-sm leading-6 text-[var(--muted)]">
              {localizedDescription(item, locale)}
            </p>
            <div className="mt-auto pt-5">
              <p className="font-black text-[var(--accent)]">
                {item.priceAmount} {currencyName(currencyByCode.get(item.priceCurrency), locale, item.priceCurrency)}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  className="button-primary focus-ring"
                  disabled={paymentBlocked || !canPurchase || !item.canPurchase || disabled}
                  type="button"
                  onClick={() => void purchase(item)}
                >
                  {t("user.purchase")}
                </button>
                {item.itemType === "profile_background" && quantity > 0 ? (
                  <label className={`button-secondary focus-ring cursor-pointer ${item.canUse ? "" : "pointer-events-none opacity-50"}`}>
                    {t("user.uploadAndUse")}
                    <input
                      accept="image/png,image/jpeg,image/webp"
                      className="sr-only"
                      disabled={paymentBlocked || !item.canUse || disabled || refreshingBackground}
                      type="file"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (file) void applyProfileBackground(item, file);
                      }}
                    />
                  </label>
                ) : null}
                {(item.itemType === "project_heat_boost" || item.itemType === "server_heat_boost") && quantity > 0 ? (
                  <button
                    className="button-secondary focus-ring"
                    disabled={paymentBlocked || !item.canUse || disabled}
                    type="button"
                    onClick={() => setHeatBoostItem(item)}
                  >
                    {t("user.selectHeatBoostTarget")}
                  </button>
                ) : null}
              </div>
              {!item.canPurchase && quantity === 0 ? (
                <p className="mt-2 text-xs font-bold text-[var(--muted)]">{t("user.shopPermissionRequired")}</p>
              ) : null}
            </div>
          </article>
        );
      })}
      {!disabled && items.length === 0 ? <EmptyState>{t("user.noShopItems")}</EmptyState> : null}
    </div>
  );
}

type Receipt = { received?: number; tax?: number; remaining?: number };

function usePaymentIntent(user: AuthUser, token: string) {
  const [record, setRecord] = useState(() => inspectEconomyIntent(user.id));
  const pendingPayment = record.state === "pending" ? record.payment : null;
  function refreshRecord() { setRecord(inspectEconomyIntent(user.id)); }

  async function submit(intent: EconomyIntent, retryKey?: string) {
    const session = captureAuthenticatedSession(token, user.id);
    if (!session.isCurrent()) return;
    const previous = pendingEconomyIntent(window.sessionStorage, user.id);
    if (previous?.key !== retryKey) { refreshRecord(); return; }
    const payment = previous || beginEconomyIntent(window.sessionStorage, user.id, intent);
    refreshRecord();
    const request = economyIntentRequest(payment);
    let receipt: Receipt | undefined;
    try {
      receipt = await withVerifiedSession(token, session, async (_, signal) => {
        if (retryKey) await apiRequest("/api/v1/users/me/economy", { signal }, token);
        session.signal.throwIfAborted();
        return apiRequest<Receipt>(request.path, { ...request.options, signal }, token);
      });
    } catch (error) {
      // An archived receipt confirms the original commit. A later denial, e.g.
      // after losing permission, cannot settle an earlier ambiguous attempt.
      if (!(error instanceof ApiError && error.code === "RECEIPT_ARCHIVED" && error.status === 409)) {
        if (!retryKey && error instanceof ApiError && error.status >= 400 && error.status < 500
          && ![408, 429].includes(error.status) && error.code !== "IDEMPOTENCY_KEY_CONFLICT") {
          settleEconomyIntent(window.sessionStorage, user.id, payment.key);
        }
        throw error;
      }
    } finally {
      if (session.isCurrent()) refreshRecord();
    }
    settleEconomyIntent(window.sessionStorage, user.id, payment.key);
    if (!session.isCurrent()) return;
    refreshRecord();
    return { payment, receipt };
  }

  return { record, pendingPayment, refreshRecord, submit, paymentBlocked: record.state !== "empty" };
}

function transactionIdentity(item: CurrencyTransaction | ExperienceTransaction) {
  return JSON.stringify([item.createdAt, item.referenceType, item.referenceKey, item.amountDelta,
    ...("currency" in item ? [item.currency.code, item.transactionType, item.balanceAfter] : [item.reason, item.experienceAfter])]);
}

function useTransactionHistory<T extends CurrencyTransaction | ExperienceTransaction>(token: string, path: string) {
  const [page, setPage] = useState<TransactionPage<T>>();
  const [loading, setLoading] = useState(true);
  const [failedCursor, setFailedCursor] = useState<string>();
  const current = useRef<AbortController | null>(null);
  const load = useCallback(async (cursor = "") => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    setLoading(true);
    setFailedCursor(undefined);
    try {
      const result = await apiRequest<TransactionPage<T>>(path + (cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""), { signal }, token);
      if (signal.aborted) return;
      setPage(previous => {
        if (!previous?.items.length) return result;
        if (cursor) return { ...result, items: [...previous.items, ...result.items] };
        if (!result.nextCursor) return result;
        const merged = mergeTransactionHead(result.items, previous.items, transactionIdentity);
        return merged.overlap ? { items: merged.items, nextCursor: previous.nextCursor } : result;
      });
    } catch {
      if (!signal.aborted) setFailedCursor(cursor);
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [token, path]);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => { window.clearTimeout(timer); current.current?.abort(); };
  }, [load]);
  return { items: page?.items ?? [], hasMore: Boolean(page?.nextCursor), loading,
    failed: failedCursor !== undefined, refresh: load, more: () => void load(failedCursor ?? page?.nextCursor) };
}

function TransactionHistory({ title, empty, history, children }: {
  title: string;
  empty: string;
  history: ReturnType<typeof useTransactionHistory>;
  children: ReactNode[];
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  return <section className="surface min-w-0 rounded-lg p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-lg font-black">{title}</h3>
      {(children.length > 2 || history.hasMore) && <button type="button" className="button-secondary focus-ring"
        aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{t(expanded ? "social.collapse" : "social.expand")}</button>}
    </div>
    <div className="mt-4 grid gap-2">{expanded ? children : children.slice(0, 2)}</div>
    {history.loading ? <p role="status">{t("common.loading")}</p>
      : history.failed ? <p role="alert">{t("user.transactionHistoryFailed")} <button type="button" className="button-secondary focus-ring" onClick={history.more}>{t("common.retry")}</button></p>
      : !children.length ? <EmptyState>{empty}</EmptyState>
      : expanded && history.hasMore ? <button type="button" className="button-secondary focus-ring mt-4" onClick={history.more}>{t("user.loadMoreTransactions")}</button> : null}
  </section>;
}

function HistoryRow({
  unit,
  amount,
  balance,
  label,
  detail,
  icon,
  time,
  locale,
}: {
  unit?: string;
  amount: number;
  balance: number;
  label: string;
  detail?: string;
  icon?: string;
  time: string;
  locale: string;
}) {
  const { t } = useI18n();
  return (
    <article className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-lg border border-[var(--line)] p-3">
      {icon ? <CatalogResourceIconValue className="h-9 w-9" fallbackName={label} value={icon} /> : <span className="grid h-9 w-9 place-items-center rounded-md bg-[var(--panel-subtle)] font-black" aria-hidden>{unit ? "¤" : "XP"}</span>}
      <div className="min-w-0">
        <p className="truncate font-bold">{label}</p>
        <p className="truncate text-xs text-[var(--muted)]">{detail || t("user.noTransactionReference")}</p>
      </div>
      <div className="max-w-36 text-right [overflow-wrap:anywhere]">
        <strong className={amount >= 0 ? "text-[var(--accent)]" : "text-red-600"}>{amount >= 0 ? "+" : ""}{formatSignedNumber(amount, locale)} {unit || "XP"}</strong>
        <span className="mt-1 block text-xs text-[var(--muted)]">{t("user.balanceAfter", { amount: formatNumber(balance, locale) })}</span>
      </div>
      <time className="col-span-3 text-right text-xs text-[var(--muted)]" dateTime={time}>{new Date(time).toLocaleString(locale)}</time>
    </article>
  );
}

function ItemIcon({ icon, name }: { icon: string; name: string }) {
  return <CatalogResourceIconValue className="h-12 w-12" fallbackName={name} value={icon} />;
}

function EmptyState({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-[var(--line)] p-8 text-center text-sm font-bold text-[var(--muted)]">{children}</div>;
}

function localizedName(item: Pick<ShopItem | TaskDefinition, "name" | "translations">, locale: string) {
  return translatedRecord(item.translations, locale, "name", item.name);
}

function localizedDescription(
  item: Pick<ShopItem | TaskDefinition, "description" | "translations">,
  locale: string,
) {
  return translatedRecord(item.translations, locale, "description", item.description);
}

function currencyName(currency: Currency | undefined, locale: string, fallback = "") {
  if (!currency) return fallback;
  return translatedRecord(currency.translations, locale, "name", currency.name);
}

function rewardText(
  task: TaskDefinition,
  currencies: Map<string, Currency>,
  locale: string,
  t: (key: string, params?: Record<string, string | number>) => string,
) {
  const parts: string[] = [];
  if ((task.rewards.experience ?? 0) > 0) {
    parts.push(t("user.experienceReward", { amount: task.rewards.experience ?? 0 }));
  }
  for (const [code, amount] of Object.entries(task.rewards.currencies ?? {})) {
    parts.push(`${amount} ${currencyName(currencies.get(code), locale, code)}`);
  }
  return parts.length ? parts.join(" + ") : t("user.noTaskReward");
}

function formatNumber(value: number, locale: string) {
  return new Intl.NumberFormat(locale).format(Math.max(0, value));
}

function formatSignedNumber(value: number, locale: string) {
  return new Intl.NumberFormat(locale).format(value);
}

function transactionLabel(type: string, t: (key: string) => string) {
  const known = new Set(["checkin", "transfer_out", "transfer_in", "shop_purchase", "content_download_reward", "task_reward", "question_bounty_hold", "question_bounty_refund", "question_bounty_award"]);
  return known.has(type) ? t(`user.transactionTypes.${type}`) : type;
}

function experienceReasonLabel(reason: string, t: (key: string) => string) {
  return reason === "task_reward" ? t("user.experienceReasons.task_reward") : reason;
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}
