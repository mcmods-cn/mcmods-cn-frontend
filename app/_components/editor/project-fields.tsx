import type { BackendModCompatibility, BackendModRecord, MinecraftVersionConfig } from "../../_lib/mod-api";
import { minecraftLoaderCodeKey } from "../../_lib/minecraft-version-selection.mts";
import { loaderOptions } from "../../_lib/mod-catalog-data";
import { useI18n } from "../../_lib/i18n-provider";
import { MinecraftVersionPicker } from "../minecraft-version-picker";

const linkTypeGroups = [
  {
    key: "sites",
    types: [
      "official",
      "curseforge",
      "modrinth",
      "mcmod",
      "klpbbs",
      "minebbs",
      "redstoneRelay",
      "mcbbsMemorial",
      "mcbbsArchive",
      "sourceforge",
      "minecraftForum",
      "planetMinecraft",
      "mcpedl",
      "spigotmc",
      "wiki",
    ],
  },
  {
    key: "code",
    types: [
      "github",
      "gitlab",
      "gitee",
      "gitea",
      "gitpod",
      "gitcode",
      "bitbucket",
      "maven",
      "crowdin",
      "mastodon",
      "issue",
    ],
  },
  {
    key: "drives",
    types: [
      "baiduPan",
      "aliyunDrive",
      "quarkDrive",
      "weiyun",
      "lanzou",
      "chinaMobileCloud",
      "tianyiCloud",
      "cowTransfer",
      "googleDrive",
      "oneDrive",
      "dropbox",
      "mediaFire",
    ],
  },
  {
    key: "community",
    types: [
      "bilibili",
      "weibo",
      "tieba",
      "zhihu",
      "bcy",
      "ftb",
      "patreon",
      "buyMeACoffee",
      "kofi",
      "aifadian",
      "kook",
      "discord",
      "twitter",
      "youtube",
      "reddit",
      "other",
    ],
  },
] as const;

export function ModLinkEditor({
  links,
  onChange,
}: {
  links: BackendModRecord["links"];
  onChange: (links: BackendModRecord["links"]) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="grid gap-3">
      {!links.length ? (
        <p className="rounded-lg border border-dashed border-[var(--line)] p-5 text-center text-sm font-semibold text-[var(--muted)]">
          {t("mods.submission.noLinks")}
        </p>
      ) : null}
      {links.map((link, index) => (
        <div className="flex items-start gap-2" key={index} data-field={"links[" + index + "]"}>
          <div className="grid min-w-0 flex-1 gap-2 lg:grid-cols-[220px_minmax(260px,1fr)_minmax(220px,0.8fr)]">
            <select
              className="field"
              value={link.type}
              onChange={(event) => onChange(replaceAt(links, index, { ...link, type: event.target.value }))}
            >
              {linkTypeGroups.map((group) => (
                <optgroup key={group.key} label={t(`mods.submission.linkGroups.${group.key}`)}>
                  {group.types.map((type) => (
                    <option key={type} value={type}>
                      {t(`mods.submission.linkTypes.${type}`)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <input
              aria-label={t("mods.submission.sections.links") + " " + (index + 1)}
              className="field"
              required
              type="url"
              value={link.url}
              placeholder="https://"
              onChange={(event) => onChange(replaceAt(links, index, { ...link, url: event.target.value }))}
            />
            <input
              className="field"
              maxLength={240}
              value={link.note ?? ""}
              placeholder={t("mods.submission.placeholders.linkNote")}
              onChange={(event) => onChange(replaceAt(links, index, { ...link, note: event.target.value }))}
            />
          </div>
          <button
            className="button-secondary focus-ring shrink-0"
            type="button"
            onClick={() => onChange(links.filter((_, itemIndex) => itemIndex !== index))}
          >
            {t("common.delete")}
          </button>
        </div>
      ))}
      <button
        className="button-secondary focus-ring justify-self-start"
        type="button"
        onClick={() => onChange([...links, { type: "official", url: "", note: "" }])}
      >
        + {t("mods.submission.actions.addLink")}
      </button>
    </div>
  );
}

export function CompatibilityEditor({
  config,
  value,
  onChange,
}: {
  config: MinecraftVersionConfig;
  value: BackendModCompatibility[];
  onChange: (value: BackendModCompatibility[]) => void;
}) {
  const { t } = useI18n();
  const selectedLoaders = new Set(value.map((item) => minecraftLoaderCodeKey(item.loader)));
  function toggleLoader(loader: string) {
    const loaderKey = minecraftLoaderCodeKey(loader);
    if (selectedLoaders.has(loaderKey)) {
      onChange(value.filter((item) => minecraftLoaderCodeKey(item.loader) !== loaderKey));
      return;
    }
    onChange([...value, { loader, versions: [] }]);
  }
  return (
    <div className="grid gap-4">
      <div>
        <h3 className="text-sm font-black">{t("mods.submission.compatibility.loaders")}</h3>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2 rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-3">
          {config.loaders.map((loader) => (
            <label key={loader.code} className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
              <input
                className="h-4 w-4 accent-[var(--accent)]"
                type="checkbox"
                checked={selectedLoaders.has(minecraftLoaderCodeKey(loader.code))}
                onChange={() => toggleLoader(loader.code)}
              />
              {loader.name}
            </label>
          ))}
        </div>
      </div>
      {value.map((compatibility) => {
        const loader = config.loaders.find(
          (item) => minecraftLoaderCodeKey(item.code) === minecraftLoaderCodeKey(compatibility.loader),
        );
        const versions = loader?.versions ?? config.versions.map((item) => item.code);
        return (
          <section key={compatibility.loader} className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-black">{loader?.name ?? compatibility.loader}</h3>
              <span className="text-xs font-bold text-[var(--muted)]">
                {t("mods.submission.compatibility.selectedCount", { count: compatibility.versions.length })}
              </span>
            </div>
            <MinecraftVersionPicker
              className="mt-3 w-full"
              config={config}
              optionCodes={versions}
              values={compatibility.versions}
              onChange={(selectedVersions) =>
                onChange(
                  value.map((item) =>
                    item.loader === compatibility.loader ? { ...item, versions: selectedVersions } : item,
                  ),
                )
              }
            />
          </section>
        );
      })}
      {value.length === 0 ? (
        <p className="rounded-lg border border-dashed border-[var(--line)] p-5 text-center text-sm font-semibold text-[var(--muted)]">
          {t("mods.submission.compatibility.empty")}
        </p>
      ) : null}
    </div>
  );
}

export function replaceAt<T>(values: T[], index: number, value: T) {
  return values.map((item, itemIndex) => (itemIndex === index ? value : item));
}

export function fallbackMinecraftConfig(): MinecraftVersionConfig {
  return {
    versions: [],
    loaders: loaderOptions.map((code) => ({ code, name: code, versions: [] })),
  };
}
