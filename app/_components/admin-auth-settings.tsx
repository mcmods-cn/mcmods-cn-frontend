"use client";
import { useI18n } from "../_lib/i18n-provider";
import { OAuthSettingsPanel } from "./admin-oauth-config-panel";
import { AdminConfig, ConfigBlock, ConfigLine, valueText } from "./admin-console-shared";

export function AuthPanelV2({ config, token }: { config: Pick<AdminConfig, "auth" | "oauth">; token: string }) {
  const { t } = useI18n();
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
      <ConfigBlock title={t("admin.authMethods")}>
        <ConfigLine label={t("admin.emailPassword")} value={valueText(config.auth.emailPasswordLogin)} />
        <ConfigLine label={t("admin.usernamePassword")} value={valueText(config.auth.usernamePasswordLogin)} />
        <ConfigLine label={t("admin.userIdPassword")} value={valueText(config.auth.userIDPasswordLogin)} />
        <ConfigLine label={t("admin.emailCode")} value={valueText(config.auth.emailCodeLogin)} />
        <ConfigLine label={t("admin.allowRegistration")} value={valueText(config.auth.allowRegistration)} />
      </ConfigBlock>
      <ConfigBlock title={t("admin.accountSecurity")}>
        <ConfigLine label={t("admin.passwordMinLength")} value={`${config.auth.passwordMinLength ?? 8}`} />
        <ConfigLine label={t("admin.tokenTtl")} value={`${config.auth.tokenTTLHours ?? 24} h`} />
        <ConfigLine label={t("admin.emailVerification")} value={valueText(config.auth.requireEmailVerification)} />
        <ConfigLine label={t("admin.passwordStorage")} value="PBKDF2-SHA256 + salt" />
      </ConfigBlock>
      <OAuthSettingsPanel config={config.oauth} token={token} />
    </div>
  );
}
