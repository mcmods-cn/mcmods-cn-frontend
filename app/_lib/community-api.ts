export type CreatorKind = "author" | "team";

export type CreatorSummary = {
  publicId: string;
  kind: CreatorKind;
  name: string;
  avatarUrl: string;
  reviewStatus?: "pending" | "approved" | "rejected";
  workCount: number;
  claimed: boolean;
};

export type CreatorLink = {
  type: string;
  url: string;
  label: string;
};

export type CreatorRole = {
  id: string;
  code: string;
  name: string;
  description: string;
  translations: Record<string, unknown>;
  custom: boolean;
};

type CreatorMember = {
  creatorId: string;
  name: string;
  avatarUrl: string;
  role: Pick<CreatorRole, "id" | "code" | "name">;
  title: string;
};

type CreatorTeamMembership = {
  team: CreatorSummary;
  role: Pick<CreatorRole, "id" | "code" | "name">;
  title: string;
};

export type CreatorLocalization = {
  locale: string;
  contentMarkdown: string;
};

type CreatorWork = {
  type: string;
  url: string;
  uniqueId: string;
  siteId: string;
  primaryName: string;
  secondaryName: string;
  summary: string;
  iconUrl: string;
};

export type CreatorDetail = {
  creator: CreatorSummary;
  descriptionMarkdown: string;
  defaultLocale?: string;
  localizations?: CreatorLocalization[];
  links: CreatorLink[];
  collaborators: CreatorSummary[];
  members: CreatorMember[];
  teams: CreatorTeamMembership[];
  works: CreatorWork[];
  worksHasMore: boolean;
  collaboratorsHasMore: boolean;
  claimUnavailableReason?: "permission" | "team" | "unpublished" | "claimed" | "pending" | "";
  membersVersion: string;
  managedMembers: Array<{creatorId:string;roleId:string;title:string;status:string;displayOrder:number}> | null;
  claimedUser: {
    id: string;
    publicId: string;
    username: string;
    avatarUrl: string;
  } | null;
  claimStatus?: "pending" | "approved" | "rejected" | "revoked";
  canEditProfile: boolean;
  canManageMembers: boolean;
  canCreateRoles: boolean;
  canClaim: boolean;
  publishedRevisionId?: string;
  avatarFileId?: string;
  avatarStorageUrl?: string;
  avatarReferenceNeedsVerification?: boolean;
};

export type CreatorSnapshot = {
  kind: CreatorKind;
  name: string;
  descriptionMarkdown: string;
  defaultLocale: string;
  localizations: CreatorLocalization[];
  avatarUrl: string;
  avatarFileId?: string;
  links: CreatorLink[];
  members: Array<{ creatorId: string; roleId: string; title: string }>;
};

export type CreatorProfileSnapshot = Omit<CreatorSnapshot, "members">;

export type CreatorImportResult = {
  kind: CreatorKind;
  name: string;
  avatarUrl: string;
  links: CreatorLink[];
  members: Array<{
    kind: "author";
    name: string;
    avatarUrl: string;
    profileUrl: string;
    externalRole: string;
    suggestedRoleCode: string;
    suggestedRole: string;
    permissionGranting: boolean;
    inheritsTeamAccess?: boolean;
    title: string;
  }>;
};

type CreatorClaimAttachment = {
  id: string;
  name: string;
  sizeBytes: number;
};

export type CreatorClaim = {
  id: string;
  creatorId: string;
  kind: "author";
  name: string;
  userId: string;
  username: string;
  proofMarkdown: string;
  attachments: CreatorClaimAttachment[];
  status: "pending" | "approved" | "rejected";
  createdAt: string;
};

export type CreatorClaimPage = {
  items: CreatorClaim[];
  limit: number;
  hasMore: boolean;
  nextCursor: string;
};

export type Currency = {
  publicId: string;
  code: string;
  name: string;
  description: string;
  icon: string;
  translations: Record<string, unknown>;
  transferTaxBps: number;
  status: "active" | "disabled";
  displayOrder: number;
};

export type ShopItemType = "profile_background" | "project_heat_boost" | "server_heat_boost";

export type ShopItem = {
  publicId: string;
  code: string;
  itemType: ShopItemType;
  name: string;
  description: string;
  icon: string;
  translations: Record<string, unknown>;
  priceCurrency: string;
  priceAmount: number;
  purchasePermission: string;
  usePermission: string;
  config: Record<string, unknown>;
  status: "active" | "disabled";
  inventoryQuantity?: number;
  canPurchase?: boolean;
  canUse?: boolean;
  purchaseCapacity?: number;
  purchaseReason?: string;
  useReason?: string;
};

export type EconomyOverview = {
  balancePage?: import("./collection-pages.mts").CollectionWindow;
  pendingPage?: import("./collection-pages.mts").CollectionWindow;
  inventoryPage?: import("./collection-pages.mts").CollectionWindow;
  balances: Array<Pick<Currency, "publicId" | "code" | "name" | "icon"> & { balance: number }>;
  experience: number;
  level: number;
  timezone: string;
  pendingCurrency?: Record<string, string>;
  pendingExperience?: string;
  checkin: {
    enabled: boolean;
    canCheckin?: boolean;
    currency: string;
    amount: number;
    checkedInToday: boolean;
    eligibleAt?: string | null;
  };
  inventory: Array<{
    publicId: string;
    code: string;
    itemType: ShopItemType;
    status?: "active" | "disabled" | "delisted";
    retained?: boolean;
    canUse?: boolean;
    useReason?: string;
    name: string;
    icon: string;
    quantity: number;
  }>;
};

export type EconomyConfig = {
  checkin: {
    enabled: boolean;
    currency: string;
    amount: number;
    minimumHours: number;
  };
  downloadRewards: Array<{
    objectType: string;
    currency: string;
    downloadsPerReward: number;
    amount: number;
  }>;
};

export type LevelConfig = {
  roleTrackCode: string;
  levelThresholds: number[];
  version?: number;
  recalculation?: {
    configVersion: number;
    status: "queued" | "processing" | "completed" | "superseded" | "dead";
    cursorUserId: number;
    processedCount: number;
    attempts: number;
    maxAttempts: number;
    lastError?: string;
  };
};

export type TaskDefinition<Amount extends string | number = number> = {
  publicId: string;
  code: string;
  name: string;
  description: string;
  icon: string;
  translations: Record<string, unknown>;
  refreshPeriod: "never" | "daily" | "weekly" | "monthly";
  condition: {
    action?: string;
    objectType?: string;
    metric?: "count" | "markdown_bytes";
    target?: Amount;
    objectPublicId?: string;
  };
  rewards: {
    experience?: Amount;
    currencies?: Record<string, Amount>;
  };
  status: "active" | "disabled";
  periodKey?: string;
  progress?: number;
  completedAt?: string;
  rewardedAt?: string;
};

export type ActivityEvent = {
  id: string;
  userId?: string;
  username?: string;
  action: string;
  actionName: string;
  objectType: string;
  objectTypeName: string;
  objectPublicId: string;
  markdownAddedBytes: number;
  occurredAt: string;
};

export type RoleTrack = {
  code: string;
  name: string;
  description: string;
  roles: string[];
};

export function creatorHref(creator: Pick<CreatorSummary, "kind" | "publicId">) {
  return creator.kind === "team" ? `/teams/${creator.publicId}` : `/authors/${creator.publicId}`;
}

export function translatedRecord(
  translations: Record<string, unknown> | undefined,
  locale: string,
  field: "name" | "description",
  fallback: string,
) {
  const localized = translations?.[locale];
  if (localized && typeof localized === "object") {
    const value = (localized as Record<string, unknown>)[field];
    if (typeof value === "string" && value.trim()) return value;
  }
  return fallback;
}
