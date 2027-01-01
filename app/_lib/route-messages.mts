import type { Messages } from "./locale-dictionaries.mts";
import { pluginLoaders } from "./simple-project-facets.mts";

// Every route includes the header and its signed-in menu. Keep the projection
// server-side so the browser never imports the source dictionary to filter it.
const shell = "nav site footer releases.menu user.title user.settings user.fileManager user.accountSections user.economyAndProgression favorites.title skins.playerProfiles";
// Login also serves registration and OAuth. Include the common actions used by
// these forms, the shell and locale recovery without the catalog/editor copy.
const loginCommon = "admin appName cancel close confirm home language languageFailed loading login logout messages next notice pageMissing register retry search storageBlocked storageFull toggleTheme"
  .split(" ").map(key => "common." + key).join(" ");
const shared = "browse editorFlow interaction social apiErrors contentLanguage antiAbuse reviewStatuses";
const pickers = "minecraftLanguagePicker minecraftVersionPicker timezonePicker admin.minecraftVersions.types";
const catalog = "catalogSort mods modpacks largeProjects projectSubmission servers skins blueprints creators globalCatalog communityPosts home";
const reading = "markdown preview commentFeedback stickers user reports contentTranslation contentHistory contentMetrics reviewLock uploadBatch ratings projectFollows favorites tools";
const resourcePicker = "catalogEditor.resourceNotFound catalogEditor.manualResourcePrompt catalogEditor.invalidIdentifier catalogEditor.addManualInput";
const recipeLabels = "catalogEditor.applicableVersions catalogEditor.candidates catalogEditor.loadFailed catalogEditor.noTemplates catalogEditor.recipeCreate catalogEditor.recipeTypeCreate catalogEditor.resourceCreate catalogEditor.resourceDefinition catalogEditor.slotCount catalogEditor.tagCreate catalogEditor.templateCount catalogEditor.templateCreate catalogEditor.templates";
const editing = "catalogEditor resourceEditor assetEditor drafts importReceipt modImportHistory projectAutomation changelog modContent admin.community admin.ai.applyEdits admin.ai.discardEdits admin.ai.discardHelp admin.ai.structuralConflict admin.saving admin.permissionDeniedTitle admin.permissionDeniedBody";

export const messageBundles = {
  home: [
    "home browse.searchHint browse.loginToSubmit largeProjects.create.mod communityPosts.categories.tutorial mods.card.updated mods.card.siteDownloads mods.card.favorites servers.online servers.offline servers.tags servers.players servers.modded servers.noSummary interaction.copyAddress interaction.copied",
    ...pluginLoaders.map(loader => "largeProjects.options." + loader),
  ].join(" "),
  legal: "legal",
  dialogue: "loginDialogue",
  login: loginCommon + " login oauth social.required apiErrors antiAbuse.challengeDescription contentLanguage.selectPrimary minecraftLanguagePicker timezonePicker countryPicker",
  logs: "logShare apiErrors uploadBatch interaction.continueSearch interaction.matches interaction.deleted interaction.copied",
  tools: "tools apiErrors social.undo interaction.proxy interaction.longDiagram interaction.diagramError",
  playground: [shared, recipeLabels, resourcePicker, pickers, "tools markdown preview stickers uploadBatch contentTranslation reviewLock blueprints globalCatalog mods.card.details mods.detail catalogEditor.resourceCreate"].join(" "),
  releases: [shared, pickers, resourcePicker, "releases mods.detail mods.submission.relationshipPicker largeProjects.types markdown preview tools stickers uploadBatch"].join(" "),
  messages: shared + " messages user mods projectSubmission minecraftVersionPicker.title",
  accounts: [shared, pickers, "oauth oauthBind user commentWatches favorites login skins drafts projectFollows reports mods resourceEditor catalogEditor admin.saving admin.community"].join(" "),
  browse: [shared, catalog, pickers, recipeLabels, resourcePicker, "favorites"].join(" "),
  affairs: [shared, reading, recipeLabels, "legal siteAffairs communityPosts mods.card.details mods.comments mods.detail mods.pagination globalCatalog blueprints"].join(" "),
  recipes: [shared, "markdown preview commentFeedback reports stickers user.showcaseTypes tools.playground.detailsTitle tools.playground.copyCode tools.playground.codeCopied tools.playground.tableOfContents tools.playground.stickerUnavailable contentTranslation uploadBatch reviewLock", recipeLabels, pickers, "globalCatalog catalogSort mods.card.details mods.comments mods.pagination mods.detail communityPosts blueprints modContent"].join(" "),
  article: [shared, reading, recipeLabels, resourcePicker, pickers, "communityPosts creators globalCatalog catalogSort largeProjects.types servers.title mods.card.details mods.applications mods.submission.relationshipPicker mods.submission.actions mods.comments mods.pagination mods.detail blueprints modContent changelog"].join(" "),
  detail: [shared, catalog, reading, pickers, "releases.jar releases.findBuild releases.copyBuild", recipeLabels, resourcePicker, "modContent drafts user.downloadFailed resourceEditor projectAutomation changelog importReceipt modImportHistory admin.saving admin.permissionDeniedTitle admin.permissionDeniedBody"].join(" "),
  editor: [shared, catalog, pickers, editing, "markdown stickers tools preview reviewLock uploadBatch contentTranslation contentHistory user"].join(" "),
  admin: [shared, pickers, "admin adminUI drafts.revisionConflict user.downloadFailed oauth.providers siteAffairs permissions commentModeration creators servers mods catalogSort user.pending login.password",
    "communityPosts.resourceKinds user.showcaseTypes.tag login.showPassword login.hidePassword",
    "resourceEditor catalogEditor globalCatalog contentTranslation uploadBatch projectSubmission.invalidImportQuery",
    "markdown tools stickers blueprints"].join(" "),
  review: [shared, catalog, pickers, recipeLabels, "admin adminUI siteAffairs permissions commentModeration uploadBatch user.downloadFailed drafts.revisionConflict"].join(" "),
  short: "blueprints apiErrors",
} as const;

export type MessageBundle = keyof typeof messageBundles;

export function bundleForPath(path: string, editingCatalog = false): MessageBundle {
  const [, root, child] = path.split("/");
  if (!root) return "home";
  if (path === "/privacy" || path === "/terms") return "legal";
  if (root === "login") return !child || path === "/login/provider" ? "login" : "short";
  if (path === "/manage/files") return "releases";
  if (root === "admin") return "admin";
  if (root === "user") return "accounts";
  if (root === "messages") return "messages";
  if (root === "site-affairs") return "affairs";
  if (root === "log" || path === "/tools/logs") return "logs";
  if (root === "tools") return child === "playground" ? "playground" : "tools";
  if (root === "reviews" || root === "permissions" || path === "/comments/moderation") return "review";
  if (/\/(?:new|edit|upload|members)$/.test(path)) return "editor";
  if (root === "recipe-types" || root === "mods-tag") return editingCatalog ? "editor" : "recipes";
  if (child && ["tutorials", "discussions", "issues", "news"].includes(root)) return "article";
  if (child) return "detail";
  return /^(mods|modpacks|plugins|addons|datapacks|maps|resource-packs|shaders|authors|tutorials|issues|news|discussions|servers|skins|blueprints)$/.test(root) ? "browse" : "short";
}

export function projectMessages(messages: Messages, bundle: MessageBundle): Messages {
  const output: Messages = {};
  const namespaces = new Set((shell + " " + messageBundles[bundle]).split(" "));
  if (bundle !== "login") namespaces.add("common");
  // A missing detail or an unmatched URL can be served under any section.
  if (bundle !== "home" && bundle !== "login" && bundle !== "dialogue") namespaces.add("missingScene");
  for (const path of namespaces) {
    const parts = path.split(".");
    if (parts.some((_, i) => i > 0 && namespaces.has(parts.slice(0, i).join(".")))) continue;
    let source = messages;
    let target = output;
    for (const part of parts.slice(0, -1)) {
      source = source[part] as Messages;
      target = (target[part] ??= {}) as Messages;
    }
    const leaf = parts.at(-1)!;
    if (source?.[leaf]) target[leaf] = source[leaf];
  }
  return output;
}
