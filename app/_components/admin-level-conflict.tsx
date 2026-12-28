"use client";

import type { LevelConfig } from "../_lib/community-api";
import { useI18n } from "../_lib/i18n-provider";
import { mergeLevels } from "../_lib/level-edit.mts";

export function LevelConflict({ base, draft, current, choose }: {
  base: LevelConfig; draft: LevelConfig; current: LevelConfig; choose: (next: LevelConfig) => void;
}) {
  const { t } = useI18n();
  const merged = mergeLevels(base, draft, current);
  return <section className="my-3 grid gap-2 rounded-lg border border-[var(--warning)] p-4 text-sm">
    <p role="alert">{t("admin.ai.configConflict")}</p>
    <p className="wrap-anywhere tabular-nums">{t("admin.flow.remote")} · v{current.version} · {current.roleTrackCode || "—"} · {current.levelThresholds.join(", ")}</p>
    <div className="flex flex-wrap gap-2">
      <button className="button-secondary focus-ring" type="button" onClick={() => choose(current)}>{t("editorFlow.published")}</button>
      {merged && <button className="button-secondary focus-ring" type="button" onClick={() => choose(merged)}>{t("admin.ai.applyEdits")}</button>}
    </div>
  </section>;
}
