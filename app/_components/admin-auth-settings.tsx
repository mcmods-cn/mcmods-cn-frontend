"use client";
import { useI18n } from "../_lib/i18n-provider";
import { OAuthSettingsPanel } from "./admin-oauth-config-panel";
import { AdminConfig, ConfigBlock, ConfigLine } from "./admin-console-shared";

export function AuthPanelV2({ config, token }: { config: Pick<AdminConfig, "auth" | "oauth">; token: string }) {
  const { t } = useI18n();
  const status = (enabled: AdminConfig["auth"][string]) => t(enabled === true ? "common.enabled" : "common.disabled");
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
      <ConfigBlock title={t("admin.authMethods")}>
        <ConfigLine label={t("admin.emailPassword")} value={status(config.auth.emailPasswordLogin)} />
        <ConfigLine label={t("admin.usernamePassword")} value={status(config.auth.usernamePasswordLogin)} />
        <ConfigLine label={t("admin.userIdPassword")} value={status(config.auth.userIDPasswordLogin)} />
        <ConfigLine label={t("admin.emailCode")} value={status(config.auth.emailCodeLogin)} />
        <ConfigLine label={t("admin.allowRegistration")} value={status(config.auth.allowRegistration)} />
      </ConfigBlock>
      <ConfigBlock title={t("admin.accountSecurity")}>
        <ConfigLine label={t("admin.passwordMinLength")} value={`${config.auth.passwordMinLength ?? 8}`} />
        <ConfigLine label={t("admin.tokenTtl")} value={`${config.auth.tokenTTLHours ?? 24} h`} />
        <ConfigLine label={t("admin.emailVerification")} value={status(config.auth.requireEmailVerification)} />
        <ConfigLine label={t("admin.passwordStorage")} value="Argon2id" />
      </ConfigBlock>
      <OAuthSettingsPanel config={config.oauth} token={token} />
    </div>
  );
}
