"use client";

import { safeImageURL } from "../_lib/recipe-image";
import { recipeMaterialMeasure, ingredientGroup, type RecipeMaterial } from "../_lib/recipe-slot-amount.mts";
import { catalogResourceIconURL } from "../_lib/editor-api";
import { localizedCatalogName } from "../_lib/global-catalog-api";
import { useI18n } from "../_lib/i18n-provider";
import type { RecipeCandidate, RecipeRecord, RecipeTemplateRecord, RecipeTemplateSlot } from "../_lib/recipe-editor-types";
import { RecipeResourceVisual, recipeSlotAmountLabel, recipeSlotPresentation } from "./recipe-resource-slot";
import { useRotatingValue } from "./rotating-resource";
import { UnifiedRecipeCard } from "./unified-recipe-card";

export function CanonicalRecipeCard({ recipe, template }: { recipe: RecipeRecord; template: RecipeTemplateRecord }) {
  const { locale, t } = useI18n();
  const inputs = template.slots.filter((slot) => slot.role === "input");
  const materials: RecipeMaterial[] = inputs.flatMap((slot) => {
    const candidates = recipe.bindings[slot.slotKey]?.candidates ?? [];
    return ingredientGroup(candidates.map(candidate => ({
      id: candidate.resource.id || candidate.resource.rawIdentifier || candidate.resource.publicId || "?",
      name: localizedCatalogName(candidate.resource.names, locale, candidate.resource.id || candidate.resource.rawIdentifier || "?"),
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
  const { value: candidate, ref } = useRotatingValue(binding);
  if (!candidate) return null;
  const resource = candidate.resource;
  const icon = catalogResourceIconURL(resource.iconUrl);
  const left = slot.rect.x * scale;
  const top = slot.rect.y * scale;
  const width = slot.rect.width * scale;
  const height = slot.rect.height * scale;
  const name = resource.id || resource.rawIdentifier || resource.publicId;
  const presentation = recipeSlotPresentation(slot, candidate, scale);
  return <span ref={ref} tabIndex={0} className="focus-ring absolute z-10" style={{ left, top, width, height }}>
    <RecipeResourceVisual amountLabel={recipeSlotAmountLabel(candidate)} fallback="?" name={localizedCatalogName(resource.names, locale, name)}
      presentation={presentation} resourceId={name} showVisual src={icon} chance={{ candidate, slot, locale }} />
  </span>;
}
