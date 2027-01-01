"use client";

import { apiRecord as record } from "../_lib/api-normalizers.ts";
import { useState } from "react";
import { useAuthSnapshot } from "../_lib/auth";
import { catalogAssetURL, catalogDirectAssetURL, type GlobalRecipe } from "../_lib/global-catalog-api";
import { useI18n } from "../_lib/i18n-provider";
import { RecipeEditLink } from "./recipe-edit-link";
import { recipeMaterialMeasure, recipeInputs } from "../_lib/recipe-slot-amount.mts";
import { RecipeLayout, RecipeSlot, recipeIngredient } from "./recipe-resource-slot";
import { recipeIngredientMergeKey, UnifiedRecipeCard } from "./unified-recipe-card";

export function GlobalRecipeCard({ recipe, editHref }: { recipe: GlobalRecipe; editHref?: string }) {
  const { locale, t } = useI18n();
  const { user } = useAuthSnapshot();
  const layout = recipe.layout || {};
  const slots = Array.isArray(layout.slots) ? layout.slots.map(record).filter((slot) => slot.ingredient_present !== false) : [];
  const background = typeof layout.background === "string" ? layout.background : "";
  const canvas = record(layout.canvas);
  const displayScale = 2;
  const width = numberValue(canvas.width, 185) * displayScale;
  const height = numberValue(canvas.height, 93) * displayScale;
  const contains = layout.background_contains_ingredients === true;
  const sourceMod = typeof layout.source_mod_id === "string" ? layout.source_mod_id : "";
  const sourceVersion = typeof layout.source_mod_version === "string" ? layout.source_mod_version : "";
  const [choices, setChoices] = useState<Record<number, number>>({});
  const materials = recipeInputs(slots, (slot, item) => {
    const { id, name, href } = recipeIngredient(slot, item, locale, t);
    return { id, name, href, ...recipeMaterialMeasure(item), mergeKey: recipeIngredientMergeKey(slot, item) };
  });
  const layoutKind = typeof layout.layout_kind === "string" ? layout.layout_kind : "unknown";
  const recipeType = typeof layout.underlying_recipe_type_id === "string" ? layout.underlying_recipe_type_id : "";
  const templateID = typeof layout.template_id === "string" ? layout.template_id : "";
  const backgroundURL = !background ? "" : background.startsWith("/api/v1/recipe-templates/")
    ? catalogDirectAssetURL(background) : catalogAssetURL(recipe.revisionId, background);
  const visual = <RecipeLayout background={backgroundURL} width={width} height={height} baked={contains}>
    {show => slots.map((slot, index) => slot.coordinates_available === false ? null :
      <RecipeSlot key={index} revisionId={recipe.revisionId} choice={choices[index]} locale={locale} scale={displayScale} showVisual={show} slot={slot} />)}
  </RecipeLayout>;
  return <div className="min-w-0"><UnifiedRecipeCard canvas={{ width, height }} badge={t(`globalCatalog.recipeLayoutKinds.${layoutKind}`)} editAction={user && editHref ? <RecipeEditLink className="button-secondary focus-ring px-3 py-1.5 text-sm" href={editHref}>{t("common.edit")}</RecipeEditLink> : undefined} materials={materials} note={recipe.note} recipeId={recipe.recipeId} recipeType={recipeType} recipeTypeHref={recipe.recipeTypePublicId ? `/recipe-types?publicId=${encodeURIComponent(recipe.recipeTypePublicId)}` : undefined} source={sourceMod ? `${sourceMod}${sourceVersion ? `@${sourceVersion}` : ""}` : ""} sourceHref={recipe.modSiteId ? `/mods/${encodeURIComponent(recipe.modSiteId)}` : undefined} technicalInfo={{ recipeIdSource: recipe.recipeIdSource, templateId: templateID, fingerprint: recipe.semanticFingerprint }} visual={visual} />
    {slots.map((slot, index) => {
      const items = Array.isArray(slot.alternatives) ? slot.alternatives.map(record) : [];
      if (items.length < 2) return null;
      return <fieldset key={index} className="mt-2 flex min-w-0 flex-wrap gap-2">
        <legend className="text-sm font-semibold">{t("catalogEditor.candidates")} · {index + 1}</legend>
        {items.map((item, i) => <button key={i} className="button-secondary focus-ring min-h-11 max-w-full break-all aria-pressed:border-[var(--accent)]"
          type="button" aria-pressed={choices[index] === i} onClick={() => setChoices(previous => {
            const next = { ...previous };
            if (previous[index] === i) delete next[index];
            else next[index] = i;
            return next;
          })}>{recipeIngredient(slot, item, locale, t).name}</button>)}
      </fieldset>;
    })}
  </div>;
}

function numberValue(value: unknown, fallback: number) { if (value === null || value === undefined || value === "") return fallback; const parsed = Number(value); return Number.isFinite(parsed) ? parsed : fallback; }
