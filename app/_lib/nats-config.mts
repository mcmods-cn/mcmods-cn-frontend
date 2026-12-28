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
  expectedTasks?: number;
  boundTasks?: number;
  localReady?: boolean;
  deliveryReady?: boolean;
  pendingACKs?: number;
  broadcastRejected?: number;
  broadcastLate?: number;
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
  fleetStatus?: "available" | "degraded" | "unavailable";
  fleetErrorCode?: string;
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

// Task codes are the server's identity. A rename is a removal plus an insertion.
export function mergeNATSTasks(base: NATSTaskConfig[], local: NATSTaskConfig[], remote: NATSTaskConfig[],
  decisions: Record<string, "local" | "remote"> = {}) {
  const index = (tasks: NATSTaskConfig[]) => new Map(tasks.map(task => [task.code.trim(), task]));
  const before = index(base), edited = index(local), latest = index(remote);
  const invalid = edited.size !== local.length || edited.has("");
  const conflicts: { key: string; local: unknown; remote: unknown }[] = [];
  const tasks: NATSTaskConfig[] = [];
  function resolve<T>(key: string, mine: T, theirs: T) {
    conflicts.push({ key, local: mine, remote: theirs });
    return decisions[key] === "local" ? mine : theirs;
  }
  const fields = ["enabled", "subject", "queueGroup", "maxConcurrent", "timeoutSeconds"] as const;
  const equal = (a?: NATSTaskConfig, b?: NATSTaskConfig) => !!a && !!b && fields.every(k => a[k] === b[k]);
  for (const code of new Set([...latest.keys(), ...edited.keys(), ...before.keys()])) {
    const old = before.get(code), mine = edited.get(code), theirs = latest.get(code);
    if (old && mine && theirs) {
      const row = { ...theirs };
      for (const key of fields) {
        if (mine[key] === old[key]) continue;
        const value = theirs[key] !== old[key] && theirs[key] !== mine[key]
          ? resolve(code + "." + key, mine[key], theirs[key]) : mine[key];
        Object.assign(row, { [key]: value });
      }
      tasks.push(row);
    } else {
      const row = old
        ? (!mine && !theirs || equal(old, mine) ? theirs : resolve(code, mine, theirs))
        : mine && theirs && !equal(mine, theirs) ? resolve(code, mine, theirs) : mine ?? theirs;
      if (row) tasks.push(row);
    }
  }
  return { tasks, conflicts, invalid, ready: !invalid && conflicts.every(item => ["local", "remote"].includes(decisions[item.key])) };
}
