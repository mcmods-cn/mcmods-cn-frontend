import dynamic from "next/dynamic";
import type { ReactNode } from "react";
import { type AuthUser, canAccessReviewQueue, hasPermission } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";

function PanelLoading() {
  const { t } = useI18n();
  return <p className="p-3 text-sm text-[var(--muted)]" role="status">{t("common.loading")}</p>;
}

const ActivityMonitorPanel = dynamic(() => import("./admin-activity-monitor-panel").then(mod => mod.ActivityMonitorPanel), { loading: PanelLoading });
const CreatorClaimsPanel = dynamic(() => import("./admin-creator-claims-panel").then(mod => mod.CreatorClaimsPanel), { loading: PanelLoading });
const CurrencyManagementPanel = dynamic(() => import("./admin-currency-management-panel").then(mod => mod.CurrencyManagementPanel), { loading: PanelLoading });
const EconomyConfigPanel = dynamic(() => import("./admin-economy-config-panel").then(mod => mod.EconomyConfigPanel), { loading: PanelLoading });
const LevelConfigPanel = dynamic(() => import("./admin-level-config-panel").then(mod => mod.LevelConfigPanel), { loading: PanelLoading });
const ShopManagementPanel = dynamic(() => import("./admin-shop-management-panel").then(mod => mod.ShopManagementPanel), { loading: PanelLoading });
const TaskManagementPanel = dynamic(() => import("./admin-task-management-panel").then(mod => mod.TaskManagementPanel), { loading: PanelLoading });
const MinecraftVersionConfigPanel = dynamic(() => import("./admin-mod-panels").then(mod => mod.MinecraftVersionConfigPanel), { loading: PanelLoading });
const ModReviewQueuePanel = dynamic(() => import("./admin-mod-panels").then(mod => mod.ModReviewQueuePanel), { loading: PanelLoading });
const ServerReviewQueuePanel = dynamic(() => import("./admin-server-panels").then(mod => mod.ServerReviewQueuePanel), { loading: PanelLoading });
const AdminUnresolvedReferences = dynamic(() => import("./admin-unresolved-references").then(mod => mod.AdminUnresolvedReferences), { loading: PanelLoading });
const AdminContentAttributePanel = dynamic(() => import("./admin-content-attribute-panel").then(mod => mod.AdminContentAttributePanel), { loading: PanelLoading });
const AdminAccessEditor = dynamic(() => import("./admin-panel-data").then(mod => mod.AdminAccessEditor), { loading: PanelLoading });
const AdminOverview = dynamic(() => import("./admin-overview").then(mod => mod.AdminOverview), { loading: PanelLoading });
const AdminSettingsEditor = dynamic(() => import("./admin-panel-data").then(mod => mod.AdminSettingsEditor), { loading: PanelLoading });
const AdminProjectWorkbenchPanel = dynamic(() => import("./admin-dashboard-panel").then(mod => mod.AdminProjectWorkbenchPanel), { loading: PanelLoading });
const AdminActivityRetentionPanel = dynamic(() => import("./admin-activity-retention-panel").then(mod => mod.AdminActivityRetentionPanel), { loading: PanelLoading });
const CommentModerationPanel = dynamic(() => import("./comment-moderation-panel").then(mod => mod.CommentModerationPanel), { loading: PanelLoading });
const AdminAntiAbusePanel = dynamic(() => import("./admin-anti-abuse-panel").then(mod => mod.AdminAntiAbusePanel), { loading: PanelLoading });
const ProjectAutomationAdminPanel = dynamic(() => import("./admin-automation-panels").then(mod => mod.ProjectAutomationAdminPanel), { loading: PanelLoading });
const SeedCrawlerAdminPanel = dynamic(() => import("./admin-automation-panels").then(mod => mod.SeedCrawlerAdminPanel), { loading: PanelLoading });
const BanAdminPanel = dynamic(() => import("./admin-ban-panel").then(mod => mod.BanAdminPanel), { loading: PanelLoading });
const UnifiedReportAdminPanel = dynamic(() => import("./admin-report-panel").then(mod => mod.UnifiedReportAdminPanel), { loading: PanelLoading });
const AboutAdminPanel = dynamic(() => import("./admin-site-affairs-panels").then(mod => mod.AboutAdminPanel), { loading: PanelLoading });
const SiteChangelogAdminPanel = dynamic(() => import("./admin-site-affairs-panels").then(mod => mod.SiteChangelogAdminPanel), { loading: PanelLoading });
const AdminStickerPanel = dynamic(() => import("./admin-sticker-panel").then(mod => mod.AdminStickerPanel), { loading: PanelLoading });
const AdminProjectAuthorshipPanel = dynamic(() => import("./admin-project-authorship-panel").then(mod => mod.AdminProjectAuthorshipPanel), { loading: PanelLoading });
const AICostsPanel = dynamic(() => import("./admin-ai-activity").then(mod => mod.AICostsPanel), { loading: PanelLoading });
const AITaskLogsPanel = dynamic(() => import("./admin-ai-activity").then(mod => mod.AITaskLogsPanel), { loading: PanelLoading });
const AISettingsPanel = dynamic(() => import("./admin-ai-settings").then(mod => mod.AISettingsPanel), { loading: PanelLoading });
const ModImportConfigPanel = dynamic(() => import("./admin-console-infrastructure").then(mod => mod.ModImportConfigPanel), { loading: PanelLoading });
const NotificationTemplatePanel = dynamic(() => import("./admin-console-users").then(mod => mod.NotificationTemplatePanel), { loading: PanelLoading });
const ReviewSettingsPanel = dynamic(() => import("./admin-console-users").then(mod => mod.ReviewSettingsPanel), { loading: PanelLoading });
const SystemNotificationPanel = dynamic(() => import("./admin-console-users").then(mod => mod.SystemNotificationPanel), { loading: PanelLoading });
const TranslationManagerPanel = dynamic(() => import("./admin-console-users").then(mod => mod.TranslationManagerPanel), { loading: PanelLoading });
const LogCleanupPanel = dynamic(() => import("./admin-console-oss").then(mod => mod.LogCleanupPanel), { loading: PanelLoading });
const LogsPanel = dynamic(() => import("./admin-console-oss").then(mod => mod.LogsPanel), { loading: PanelLoading });
const OSSConfigPanelV2 = dynamic(() => import("./admin-console-oss").then(mod => mod.OSSConfigPanelV2), { loading: PanelLoading });
const OSSFilesPanel = dynamic(() => import("./admin-console-oss").then(mod => mod.OSSFilesPanel), { loading: PanelLoading });
const OSSRowsPanel = dynamic(() => import("./admin-console-oss").then(mod => mod.OSSRowsPanel), { loading: PanelLoading });
const RuntimeLogsPanel = dynamic(() => import("./admin-console-oss").then(mod => mod.RuntimeLogsPanel), { loading: PanelLoading });

const groupLabels = {
  "workbench": "admin.workbench",
  "reviews": "admin.reviews.group",
  "automation": "admin.automation.group",
  "site-affairs": "admin.governance.siteAffairsGroup",
  "content": "admin.modImport.group",
  "permission": "admin.permission",
  "economy": "admin.community.nav.economy",
  "progression": "admin.community.nav.progression",
  "monitoring": "admin.community.nav.monitoring",
  "oss": "admin.nav.oss",
  "logs": "admin.nav.logs",
  "ai": "admin.nav.ai",
  "infrastructure": "admin.nats.infrastructure",
  "users": "admin.users",
  "notifications": "admin.notifications.group",
  "system": "admin.system",
} as const;

type Gate = string | ((user: AuthUser | null) => boolean) | null;
type Access = { read: boolean; write: boolean; execute: boolean };
type Context = { stickerLimits: import("../_lib/sticker-preflight.mts").StickerLimits; user: AuthUser | null; token: string; title: string; access: Access };
type AdminPanel = {
  group: keyof typeof groupLabels;
  title: string;
  description: string;
  read: Gate;
  write?: string;
  execute?: Gate;
  render: (context: Context) => ReactNode;
};

// These operations enqueue a task and read its result.
function canTranslate(user: AuthUser | null) {
  return hasPermission(user, "ai.read") && hasPermission(user, "ai.task.enqueue");
}

// Fine-grained project and row actions stay with the component that owns them.
const definitions = {
  "overview": {
    group: "workbench", title: "admin.overview", description: "admin.overviewDesc",
    read: null,
    render: ({ token, user }) => <AdminOverview token={token} canReadConfig={hasPermission(user, "admin.config.read")} />,
  },
  "projects": {
    group: "workbench", title: "admin.projectList", description: "admin.projectListDesc",
    read: null,
    render: ({ token }) => <AdminProjectWorkbenchPanel token={token} />,
  },
  "comment-moderation": {
    group: "reviews", title: "commentModeration.title", description: "commentModeration.description",
    read: "comment.moderate",
    render: () => <CommentModerationPanel />,
  },
  "reviews-content": {
    group: "reviews", title: "admin.reviews.contentTitle", description: "admin.reviews.contentDescription",
    read: canAccessReviewQueue,
    render: ({ token }) => <ModReviewQueuePanel kind="content" token={token} />,
  },
  "reviews-editor": {
    group: "reviews", title: "admin.reviews.editorTitle", description: "admin.reviews.editorDescription",
    read: "project.editor.review",
    render: ({ token }) => <ModReviewQueuePanel kind="editor" token={token} />,
  },
  "reviews-server": {
    group: "reviews", title: "admin.serverReviews.title", description: "admin.serverReviews.navDescription",
    read: "server.review",
    render: ({ token }) => <ServerReviewQueuePanel token={token} />,
  },
  "reports": {
    group: "reviews", title: "admin.governance.reports", description: "admin.governance.reportsDescription",
    read: "report.review",
    render: ({ token, user }) => <UnifiedReportAdminPanel token={token} canViewSnapshot={hasPermission(user, "report.snapshot.view")} canBan={hasPermission(user, "report.action.ban")} canDeleteTarget={hasPermission(user, "report.action.delete")} />,
  },
  "bans": {
    group: "reviews", title: "admin.governance.bans", description: "admin.governance.bansDescription",
    read: "ban.view_internal", write: "ban.create",
    render: ({ token, user, access }) => <BanAdminPanel token={token} canCreate={access.write} canRevoke={hasPermission(user, "ban.revoke")} />,
  },
  "creator-claims": {
    group: "reviews", title: "admin.community.creatorClaims", description: "admin.community.creatorClaimsDescription",
    read: "creator.claim.review",
    render: ({ token }) => <CreatorClaimsPanel token={token} />,
  },
  "project-authorship": {
    group: "reviews", title: "admin.projectAuthorship.title", description: "admin.projectAuthorship.description",
    read: (user) => hasPermission(user, "project.authorship.manage") || hasPermission(user, "project.team_relation.manage"),
    render: ({ token }) => <AdminProjectAuthorshipPanel token={token} />,
  },
  "review-settings": {
    group: "reviews", title: "admin.reviewSettings.title", description: "admin.reviewSettings.navDescription",
    read: "admin.config.read", write: "admin.config.write",
    render: ({ token, access }) => <ReviewSettingsPanel token={token} canWrite={access.write} />,
  },
  "server-settings": {
    group: "reviews", title: "admin.serverSettings.title", description: "admin.serverSettings.navDescription",
    read: "admin.config.read", write: "admin.config.write",
    render: ({ token, access }) => <AdminSettingsEditor panel="server-settings" token={token} canWrite={access.write} />,
  },
  "seed-crawler": {
    group: "automation", title: "admin.automation.seedCrawler", description: "admin.automation.seedCrawlerDescription",
    read: "seed_crawler.view", write: "seed_crawler.configure", execute: "seed_crawler.run",
    render: ({ token, access }) => <SeedCrawlerAdminPanel token={token} canWrite={access.write} canRun={access.execute} />,
  },
  "project-auto-updates": {
    group: "automation", title: "admin.automation.projectUpdates", description: "admin.automation.projectUpdatesDescription",
    read: "project.auto_update.view_logs",
    render: ({ token }) => <ProjectAutomationAdminPanel token={token} />,
  },
  "mod-import-settings": {
    group: "automation", title: "admin.modImport.navTitle", description: "admin.modImport.navDescription",
    read: "admin.config.read", write: "admin.config.write",
    render: ({ token, access }) => <ModImportConfigPanel token={token} canWrite={access.write} />,
  },
  "site-about": {
    group: "site-affairs", title: "admin.governance.about", description: "admin.governance.aboutDescription",
    read: "site_affairs.about.manage",
    render: ({ token }) => <AboutAdminPanel token={token} />,
  },
  "site-changelogs": {
    group: "site-affairs", title: "admin.governance.changelogs", description: "admin.governance.changelogsDescription",
    read: "site_affairs.changelog.manage",
    render: ({ token }) => <SiteChangelogAdminPanel token={token} />,
  },
  "resource-attributes": {
    group: "content", title: "admin.resourceAttributes.title", description: "admin.resourceAttributes.navDescription",
    read: "admin.config.read", write: "admin.config.write",
    render: ({ token, access }) => <AdminContentAttributePanel token={token} canWrite={access.write} />,
  },
  "unresolved-references": {
    group: "content", title: "admin.unresolved.title", description: "admin.unresolved.navDescription",
    read: "reference.unresolved.read",
    render: ({ token }) => <AdminUnresolvedReferences token={token} />,
  },
  "stickers": {
    group: "content", title: "admin.stickers.title", description: "admin.stickers.description",
    read: "sticker.manage",
    render: ({ token, user, stickerLimits }) => <AdminStickerPanel limits={stickerLimits} token={token} canUploadImages={hasPermission(user, "sticker.upload") && hasPermission(user, "oss.write")} />,
  },
  "roles": {
    group: "permission", title: "admin.roles", description: "admin.rolesDesc",
    read: "permission.read", write: "permission.write",
    render: ({ token, user, access }) => <AdminAccessEditor canWrite={access.write} canReadCatalog={hasPermission(user, "permission.read")} canReadUsers={hasPermission(user, "user.read")} panel="roles" token={token} />,
  },
  "user-roles": {
    group: "permission", title: "admin.userRoles", description: "admin.userRolesDesc",
    read: (user) => hasPermission(user, "user.read") && hasPermission(user, "permission.read"), write: "permission.write",
    render: ({ token, user, access }) => <AdminAccessEditor canWrite={access.write} canReadCatalog={hasPermission(user, "permission.read")} canReadUsers={hasPermission(user, "user.read")} panel="user-roles" token={token} />,
  },
  "permission-list": {
    group: "permission", title: "admin.permissionList", description: "admin.permissionListDesc",
    read: "permission.read", write: "permission.write", execute: canTranslate,
    render: ({ token, user, access }) => <AdminAccessEditor canWrite={access.write} canReadCatalog={hasPermission(user, "permission.read")} canReadUsers={hasPermission(user, "user.read")} canTranslate={access.execute} panel="permission-list" token={token} />,
  },
  "role-tracks": {
    group: "permission", title: "admin.roleTracks.title", description: "admin.roleTracks.navDescription",
    read: "permission.read", write: "permission.write",
    render: ({ token, user, access }) => <AdminAccessEditor canWrite={access.write} canReadCatalog={hasPermission(user, "permission.read")} canReadUsers={hasPermission(user, "user.read")} panel="role-tracks" token={token} />,
  },
  "permission-settings": {
    group: "permission", title: "admin.permissionSettings.title", description: "admin.permissionSettings.navDescription",
    read: "permission.read", write: "permission.write",
    render: ({ token, user, access }) => <AdminAccessEditor canWrite={access.write} canReadCatalog={hasPermission(user, "permission.read")} canReadUsers={hasPermission(user, "user.read")} canReadLevels={hasPermission(user, "level.read")} canWriteLevels={hasPermission(user, "level.write")} panel="permission-settings" token={token} />,
  },
  "economy-config": {
    group: "economy", title: "admin.community.economyConfig", description: "admin.community.economyConfigDescription",
    read: "economy.read", write: "economy.write",
    render: ({ token, access }) => <EconomyConfigPanel token={token} canWrite={access.write} />,
  },
  "currencies": {
    group: "economy", title: "admin.community.currencies", description: "admin.community.currenciesDescription",
    read: "economy.read", write: "economy.write",
    render: ({ token, access }) => <CurrencyManagementPanel token={token} canWrite={access.write} />,
  },
  "shop-items": {
    group: "economy", title: "admin.community.shopItems", description: "admin.community.shopItemsDescription",
    read: "shop.read", write: "shop.write",
    render: ({ token, user, access }) => <ShopManagementPanel token={token} canWrite={access.write} canReadAllCurrencies={hasPermission(user, "economy.read")} />,
  },
  "level-config": {
    group: "progression", title: "admin.community.levelConfig", description: "admin.community.levelConfigDescription",
    read: "level.read", write: "level.write",
    render: ({ token, user, access }) => <LevelConfigPanel token={token} canWrite={access.write} canReadTracks={hasPermission(user, "permission.read")} />,
  },
  "tasks": {
    group: "progression", title: "admin.community.tasks", description: "admin.community.tasksDescription",
    read: "task.read", write: "task.write",
    render: ({ token, user, access }) => <TaskManagementPanel token={token} canWrite={access.write} canReadAllCurrencies={hasPermission(user, "economy.read")} />,
  },
  "activity-monitor": {
    group: "monitoring", title: "admin.community.activity", description: "admin.community.activityDescription",
    read: "activity.read",
    render: ({ token }) => <ActivityMonitorPanel token={token} />,
  },
  "activity-retention": {
    group: "logs", title: "admin.activityRetention.title", description: "admin.activityRetention.description",
    read: "log.read", write: "log.write",
    render: ({ token, user, access }) => <AdminActivityRetentionPanel token={token} canWrite={access.write} canReadUsers={hasPermission(user, "user.read")} />,
  },
  "anti-abuse": {
    group: "monitoring", title: "antiAbuse.navTitle", description: "antiAbuse.navDescription",
    read: "security.anti-abuse.read", write: "security.anti-abuse.write",
    render: ({ token, access }) => <AdminAntiAbusePanel token={token} canWrite={access.write} />,
  },
  "oss-config": {
    group: "oss", title: "admin.panels.ossConfig", description: "admin.nav.ossConfigDesc",
    read: "oss.read", write: "oss.write",
    render: ({ token, access }) => <OSSConfigPanelV2 token={token} canWrite={access.write} />,
  },
  "oss-files": {
    group: "oss", title: "admin.panels.ossFiles", description: "admin.nav.ossFilesDesc",
    read: "oss.read", write: "oss.write",
    render: ({ token, access }) => <OSSFilesPanel key={token} token={token} canWrite={access.write} />,
  },
  "oss-uploads": {
    group: "oss", title: "admin.panels.ossUploads", description: "admin.nav.ossUploadsDesc",
    read: "oss.read",
    render: ({ token, title }) => <OSSRowsPanel token={token} title={title} endpoint="/api/v1/admin/oss/uploads" />,
  },
  "oss-scans": {
    group: "oss", title: "admin.panels.ossScans", description: "admin.nav.ossScansDesc",
    read: "oss.read",
    render: ({ token, title }) => <OSSRowsPanel token={token} title={title} endpoint="/api/v1/admin/oss/scans" />,
  },
  "oss-downloads": {
    group: "oss", title: "admin.panels.ossDownloads", description: "admin.nav.ossDownloadsDesc",
    read: "oss.read",
    render: ({ token, title }) => <OSSRowsPanel token={token} title={title} endpoint="/api/v1/admin/oss/downloads" />,
  },
  "logs-system": {
    group: "logs", title: "admin.panels.logsSystem", description: "admin.nav.logsSystemDesc",
    read: "log.read",
    render: ({ token, title }) => <RuntimeLogsPanel token={token} title={title} />,
  },
  "logs-cleanup": {
    group: "logs", title: "admin.panels.logsCleanup", description: "admin.nav.logsCleanupDesc",
    read: "log.read", write: "log.write",
    render: ({ token, access }) => <LogCleanupPanel token={token} canWrite={access.write} />,
  },
  "logs-admin": {
    group: "logs", title: "admin.panels.logsAdmin", description: "admin.nav.logsAdminDesc",
    read: "log.read",
    render: ({ token, title, user }) => <LogsPanel canInspect={hasPermission(user, "log.write")} token={token} title={title} category="admin_operation" />,
  },
  "logs-permission": {
    group: "logs", title: "admin.panels.logsPermission", description: "admin.nav.logsPermissionDesc",
    read: "log.read",
    render: ({ token, title, user }) => <LogsPanel canInspect={hasPermission(user, "log.write")} token={token} title={title} category="permission_change" />,
  },
  "logs-login": {
    group: "logs", title: "admin.panels.logsLogin", description: "admin.nav.logsLoginDesc",
    read: "log.read",
    render: ({ token, title, user }) => <LogsPanel canInspect={hasPermission(user, "log.write")} token={token} title={title} category="login_security" />,
  },
  "logs-api": {
    group: "logs", title: "admin.panels.logsApi", description: "admin.nav.logsApiDesc",
    read: "log.read",
    render: ({ token, title, user }) => <LogsPanel canInspect={hasPermission(user, "log.write")} token={token} title={title} category="api_access" />,
  },
  "logs-file-upload": {
    group: "logs", title: "admin.panels.logsFileUpload", description: "admin.nav.logsFileDesc",
    read: "log.read",
    render: ({ token, title, user }) => <LogsPanel canInspect={hasPermission(user, "log.write")} token={token} title={title} category="file_upload" />,
  },
  "logs-ai": {
    group: "logs", title: "admin.panels.logsAi", description: "admin.nav.logsAiDesc",
    read: "log.read",
    render: ({ token, title, user }) => <LogsPanel canInspect={hasPermission(user, "log.write")} token={token} title={title} category="ai_call" />,
  },
  "ai-providers": {
    group: "ai", title: "admin.panels.aiProviders", description: "admin.nav.aiProvidersDesc",
    read: "ai.read", write: "ai.write",
    render: ({ token, access }) => <AISettingsPanel section="providers" token={token} canWrite={access.write} />,
  },
  "ai-models": {
    group: "ai", title: "admin.panels.aiModels", description: "admin.nav.aiModelsDesc",
    read: "ai.read", write: "ai.write",
    render: ({ token, access }) => <AISettingsPanel section="models" token={token} canWrite={access.write} />,
  },
  "ai-task-models": {
    group: "ai", title: "admin.panels.aiTaskModels", description: "admin.nav.aiTaskModelsDesc",
    read: "ai.read", write: "ai.write",
    render: ({ token, access }) => <AISettingsPanel section="taskModels" token={token} canWrite={access.write} />,
  },
  "ai-costs": {
    group: "ai", title: "admin.panels.aiCosts", description: "admin.nav.aiCostsDesc",
    read: "ai.read",
    render: ({ token }) => <AICostsPanel token={token} />,
  },
  "ai-task-logs": {
    group: "ai", title: "admin.panels.aiTaskLogs", description: "admin.nav.aiTaskLogsDesc",
    read: "ai.read", execute: "ai.task.enqueue",
    render: ({ token, access }) => <AITaskLogsPanel token={token} canEnqueue={access.execute} />,
  },
  "nats": {
    group: "infrastructure", title: "admin.nats.navTitle", description: "admin.nats.navDescription",
    read: "admin.config.read", write: "admin.config.write",
    render: ({ token, access }) => <AdminSettingsEditor panel="nats" token={token} canWrite={access.write} />,
  },
  "users": {
    group: "users", title: "admin.userList", description: "admin.usersDesc",
    read: "user.read", write: "user.write",
    render: ({ token, user, access }) => <AdminAccessEditor
      panel="users"
      token={token}
      canReadCatalog={hasPermission(user, "permission.read")}
      canReadUsers={access.read}
      canWrite={access.write}
      canReadBalances={hasPermission(user, "economy.read")}
      canDiagnose={hasPermission(user, "user.diagnostics.read")}
      canAdjustBalances={hasPermission(user, "economy.balance.write")}
      canCreateUsers={access.write}
      canAssignInitialRoles={hasPermission(user, "permission.write")}
    />,
  },
  "notifications": {
    group: "notifications", title: "admin.notifications.title", description: "admin.notifications.navDescription",
    read: "notification.system.publish",
    render: ({ token }) => <SystemNotificationPanel token={token} />,
  },
  "notification-templates": {
    group: "notifications", title: "admin.notificationTemplates.title", description: "admin.notificationTemplates.navDescription",
    read: "notification.template.manage",
    render: ({ token }) => <NotificationTemplatePanel token={token} />,
  },
  "general-settings": {
    group: "system", title: "admin.generalSettings.title", description: "admin.generalSettings.description",
    read: "admin.config.read", write: "admin.config.write",
    render: ({ token, access }) => <AdminSettingsEditor panel="general-settings" token={token} canWrite={access.write} />,
  },
  "yggdrasil": {
    group: "system", title: "admin.yggdrasil.title", description: "admin.yggdrasil.navDescription",
    read: "admin.config.read", write: "admin.config.write",
    render: ({ token, access }) => <AdminSettingsEditor panel="yggdrasil" token={token} canWrite={access.write} />,
  },
  "mail": {
    group: "system", title: "admin.mail", description: "admin.mailDesc",
    read: "admin.config.read", write: "mail.write",
    render: ({ token, access }) => <AdminSettingsEditor panel="mail" token={token} canWrite={access.write} />,
  },
  "auth": {
    group: "system", title: "admin.auth", description: "admin.authDesc",
    read: "admin.config.read", write: "admin.config.write",
    render: ({ token, access }) => <AdminSettingsEditor panel="auth" token={token} canWrite={access.write} />,
  },
  "markdown": {
    group: "system", title: "admin.markdown.navTitle", description: "admin.markdown.navDesc",
    read: "admin.config.read", write: "admin.config.write",
    render: ({ token, access }) => <AdminSettingsEditor panel="markdown" token={token} canWrite={access.write} />,
  },
  "profile-settings": {
    group: "system", title: "admin.profileSettings.navTitle", description: "admin.profileSettings.navDescription",
    read: "admin.config.read", write: "admin.config.write",
    render: ({ token, access }) => <AdminSettingsEditor panel="profile-settings" token={token} canWrite={access.write} />,
  },
  "minecraft-versions": {
    group: "system", title: "admin.minecraftVersions.title", description: "admin.minecraftVersions.description",
    read: "admin.config.read", write: "admin.config.write",
    render: ({ token, access }) => <MinecraftVersionConfigPanel token={token} canWrite={access.write} />,
  },
  "i18n": {
    group: "system", title: "admin.i18n", description: "admin.i18nDesc",
    read: null, execute: canTranslate,
    render: ({ token, access }) => <TranslationManagerPanel canTranslate={access.execute} token={token} />,
  },
} satisfies Record<string, AdminPanel>;

export type PanelId = keyof typeof definitions;
export const adminPanels: Record<PanelId, AdminPanel> = definitions;

const ids = Object.keys(adminPanels) as PanelId[];
export const adminNavGroups = (Object.keys(groupLabels) as (keyof typeof groupLabels)[]).map(id => ({
  id, title: groupLabels[id], panels: ids.filter(panel => adminPanels[panel].group === id),
}));

export function panelAccess(user: AuthUser | null, panel: PanelId): Access {
  const { read, write, execute } = adminPanels[panel];
  const allows = (gate: Gate) => typeof gate === "function" ? gate(user) : gate === null || hasPermission(user, gate);
  const visible = allows(read);
  return { read: visible, write: visible && !!write && allows(write), execute: visible && !!execute && allows(execute) };
}
