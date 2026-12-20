export type NATSTaskConfig = {
  code: string;
  enabled: boolean;
  subject: string;
  queueGroup: string;
  maxConcurrent: number;
  timeoutSeconds: number;
};

export type StreamLimits = {
  replicas: 1 | 3;
  maxBytes: number;
  maxAgeSeconds: number;
  deadLetterMaxBytes: number;
  deadLetterMaxAgeSeconds: number;
};

export type StreamUsage = {
  name: string;
  replicas: number;
  bytes: number;
  maxBytes: number;
  maxAgeSeconds: number;
  capacityState: "ok" | "warning" | "critical" | "full" | "no_byte_limit";
  deadLetter?: StreamUsage;
};

export type NATSFleet = {
  expected: number;
  missing: number;
  applied: number;
  pending: number;
  failed: number;
  instances: Array<{
    instanceId: string;
    role: "api" | "worker" | "all";
    desiredRevision: string;
    appliedRevision: string;
    state: "applied" | "pending" | "failed";
    failureCode: string;
    connected: boolean;
    generation: number;
    heartbeatAt: string;
    lastSuccessAt: string | null;
  }> | null;
};

export type NATSJetStreamConfig = Partial<StreamLimits> & {
  newStreamMaxBytes?: number;
  enabled: boolean;
  stream: string;
  maxDeliver: number;
  ackWaitSeconds: number;
  publishTimeoutSeconds: number;
};

export type NATSStatus = {
  enabled: boolean;
  connected: boolean;
  url: string;
  subjectPrefix: string;
  tasks: NATSTaskConfig[] | null;
  generation?: number;
  dispatchPaused?: boolean;
  realtimeReady?: boolean;
  recovering?: boolean;
  realtime?: boolean;
  lastError?: string;
  jetStream: boolean;
};

export type NATSConfig = {
  revision?: string;
  enabled: boolean;
  url: string;
  username: string;
  password?: string;
  hasPassword: boolean;
  clearPassword?: boolean;
  token?: string;
  hasToken: boolean;
  clearToken?: boolean;
  subjectPrefix: string;
  tasks: NATSTaskConfig[];
  outboxEnabled: boolean;
  realtime: boolean;
  jetStream: NATSJetStreamConfig;
  status: NATSStatus;
  fleet?: NATSFleet;
};

export function hasNATSSettings(value: NATSConfig): boolean {
  return Boolean(value?.status && value.jetStream && Array.isArray(value.tasks) && typeof value.url === "string" &&
    typeof value.username === "string" && typeof value.hasPassword === "boolean" && typeof value.hasToken === "boolean");
}

export type NATSUpdatePayload = Pick<
  NATSConfig,
  "revision" | "enabled" | "url" | "username" | "subjectPrefix" | "tasks" | "outboxEnabled" | "realtime" | "jetStream"
> & {
  password: string;
  clearPassword: boolean;
  token: string;
  clearToken: boolean;
};

export const bytesPerMiB = 1024 * 1024;

export function streamCapacityBytes(mib: string): number | undefined {
  const bytes = Number(mib) * bytesPerMiB;
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : undefined;
}

export function buildNATSUpdatePayload(draft: NATSConfig, newStreamMaxBytes?: number): NATSUpdatePayload {
  const input = draft.jetStream;
  if (!validJetSettings(input) || (input.enabled && !draft.enabled)) throw new Error("Invalid JetStream settings");
  const { enabled, stream, maxDeliver, ackWaitSeconds, publishTimeoutSeconds } = input;
  const jetStream: NATSJetStreamConfig = { enabled, stream, maxDeliver, ackWaitSeconds, publishTimeoutSeconds };
  if (newStreamMaxBytes !== undefined && !positive(newStreamMaxBytes)) throw new Error("Invalid stream capacity");
  if (supportsLimits(input)) {
    const limits = { ...input, maxBytes: newStreamMaxBytes ?? input.maxBytes };
    if (!validLimits(limits)) throw new Error("Invalid JetStream limits");
    const { replicas, maxBytes, maxAgeSeconds, deadLetterMaxBytes, deadLetterMaxAgeSeconds } = limits;
    Object.assign(jetStream, { replicas, maxBytes, maxAgeSeconds, deadLetterMaxBytes, deadLetterMaxAgeSeconds });
  } else if (newStreamMaxBytes !== undefined) jetStream.newStreamMaxBytes = newStreamMaxBytes;
  return {
    revision: draft.revision,
    enabled: draft.enabled,
    url: draft.url,
    username: draft.username,
    password: draft.password ?? "",
    clearPassword: draft.clearPassword ?? false,
    token: draft.token ?? "",
    clearToken: draft.clearToken ?? false,
    subjectPrefix: draft.subjectPrefix,
    tasks: draft.tasks.map(({ code, enabled, subject, queueGroup, maxConcurrent, timeoutSeconds }) => ({ code, enabled, subject, queueGroup, maxConcurrent, timeoutSeconds })),
    // Older servers accept this field. Durable delivery is always required.
    outboxEnabled: true,
    realtime: draft.realtime,
    jetStream,
  };
}

const positive = (value: number) => Number.isSafeInteger(value) && value > 0;
const retention = (value: number) => positive(value) && value >= 600 && value <= 31_536_000;

export function supportsLimits(js: NATSJetStreamConfig): js is NATSJetStreamConfig & StreamLimits {
  return [js.replicas, js.maxBytes, js.maxAgeSeconds, js.deadLetterMaxBytes, js.deadLetterMaxAgeSeconds]
    .every(value => typeof value === "number");
}

export function validLimits(js: StreamLimits) {
  return (js.replicas === 1 || js.replicas === 3) && positive(js.maxBytes) && positive(js.deadLetterMaxBytes)
    && retention(js.maxAgeSeconds) && retention(js.deadLetterMaxAgeSeconds);
}

export function validJetSettings(js: NATSJetStreamConfig) {
  return positive(js.maxDeliver) && js.maxDeliver >= 2 && js.maxDeliver <= 100
    && positive(js.ackWaitSeconds) && js.ackWaitSeconds <= 86400
    && positive(js.publishTimeoutSeconds) && js.publishTimeoutSeconds <= 300
    && (!supportsLimits(js) || validLimits(js));
}
