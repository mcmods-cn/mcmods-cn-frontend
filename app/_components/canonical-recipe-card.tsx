"use client";

import { safeImageURL } from "../_lib/recipe-image";
import { recipeMaterialMeasure, ingredientGroup, type RecipeMaterial } from "../_lib/recipe-slot-amount.mts";
import { useI18n } from "../_lib/i18n-provider";
import type { RecipeCandidate, RecipeRecord, RecipeTemplateRecord, RecipeTemplateSlot } from "../_lib/recipe-editor-types";
import { RecipeSlot, recipeIngredient } from "./recipe-resource-slot";
import { UnifiedRecipeCard } from "./unified-recipe-card";

export function CanonicalRecipeCard({ recipe, template }: { recipe: RecipeRecord; template: RecipeTemplateRecord }) {
  const { locale, t } = useI18n();
  const inputs = template.slots.filter((slot) => slot.role === "input");
  const materials: RecipeMaterial[] = inputs.flatMap((slot) => {
    const candidates = recipe.bindings[slot.slotKey]?.candidates ?? [];
    return ingredientGroup(candidates.map(candidate => ({
      ...recipeIngredient(slot, candidate.resource, locale, t),
      ...recipeMaterialMeasure(candidate),
      mergeKey: candidate.resource.publicId || candidate.resource.id || candidate.resource.rawIdentifier,
    })));
  });
  const localization = recipe.localizations?.find((item) => item.locale === locale)
    ?? recipe.localizations?.find((item) => item.locale === recipe.defaultLocale)
    ?? recipe.localizations?.[0];
  const scale = 2;
  const width = Math.max(1, template.canvas.width) * scale;
  const height = Math.max(1, template.canvas.height) * scale;
  const background = safeImageURL(template.backgroundUrl);
  const visual = <div className="relative mx-auto bg-[#8b8b8b] bg-contain bg-center bg-no-repeat [image-rendering:pixelated]" style={{ width, height, backgroundImage: background ? `url(${JSON.stringify(background)})` : undefined }}>{template.slots.map((slot) => <CanonicalRecipeSlot locale={locale} binding={recipe.bindings[slot.slotKey]?.candidates ?? []} key={slot.slotKey} scale={scale} slot={slot} />)}</div>;
  return <UnifiedRecipeCard canvas={{ width, height }} applicableVersions={recipe.applicableVersionIds} badge={t("globalCatalog.recipeLayoutKinds.manual")} materials={materials} note={localization?.fields.contentMarkdown} recipeId={recipe.canonicalSourceId} recipeType={recipe.recipeTypePublicId} recipeTypeHref={`/recipe-types?publicId=${encodeURIComponent(recipe.recipeTypePublicId)}`} source={recipe.sourceVersion?.modName || ""} sourceHref={recipe.sourceVersion?.modSiteId ? `/mods/${encodeURIComponent(recipe.sourceVersion.modSiteId)}` : undefined} technicalInfo={{ templateId: template.publicId || template.templateKey, publicId: recipe.publicId || "" }} visual={visual} />;
}

function CanonicalRecipeSlot({ binding, locale, scale, slot }: { binding: RecipeCandidate[]; locale: string; scale: number; slot: RecipeTemplateSlot }) {
  const alternatives = binding.map(({ resource, ...candidate }) => ({ ...resource, ...candidate }));
  if (!alternatives.length) return null;
  return <RecipeSlot slot={{ ...slot.definition, ...slot, alternatives }} scale={scale} locale={locale} showVisual />;
}
