export interface UserInfo {
  id: string;
  username: string;
  role: string;
}

export interface BotInfo {
  id: string;
  name: string;
  alias?: string[];
  avatar?: string;
  color?: string;
  role?: string;
  bio?: string;
  defaultModel?: string;
  isCommander?: boolean;
}

export interface ProjectInfo {
  name: string;
  path?: string;
  manual?: boolean;
}

export interface CloudSkillInfo {
  id: string;
  name: string;
  category: string;
  description: string;
  source?: string;
}

export interface PluginComposerTool {
  id: string;
  label: string;
  description?: string;
  promptTemplate: string;
}

export interface PluginHeaderAction {
  id: string;
  label: string;
  title?: string;
  action?: "open_panel" | "insert_prompt" | string;
  actionType?: "open_panel" | "insert_prompt" | string;
  panelId?: string;
  promptTemplate?: string;
}

export interface PluginRightPanelTab {
  id: string;
  label: string;
  entry?: string;
  url: string;
}

export interface PluginThemeTokens {
  light?: Record<string, string>;
  dark?: Record<string, string>;
}

export interface PluginInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  category: string;
  permissionLevel: "L1" | "L2" | "L3" | string;
  permissionSummary?: string;
  enabled: boolean;
  scopes: string[];
  capabilities: {
    skills: string[];
    mcpServers: string[];
  };
  ui: {
    themeTokens?: PluginThemeTokens | null;
    headerActions: PluginHeaderAction[];
    composerTools: PluginComposerTool[];
    rightPanelTabs: PluginRightPanelTab[];
  };
}

export interface AccountQuota {
  name: string;
  percentage: number | null;
  resetTime?: string | null;
}

export interface AccountInfo {
  id: string;
  email: string;
  name: string;
  tier?: string;
  isCurrent: boolean;
  disabled?: boolean;
  quotas?: AccountQuota[];
  nativeSlot?: boolean;
  removable?: boolean;
}

export interface NodeAccountsState {
  available: boolean;
  reason?: string;
  message?: string;
  updatedAt?: number;
  accounts: AccountInfo[];
}

export interface SessionInfo {
  id: string;
  kind: "workspace" | "assistant";
  botId: string | null;
  invokeBotId: string | null;
  nodeId?: string | null;
  project?: string | null;
  projectPath?: string | null;
  title: string;
  customTitle?: boolean;
  archived?: boolean;
  compactedContext?: {
    compactedAt: number;
    originalChars: number;
    compressedChars: number;
    savedPercent: number;
  } | null;
  createdAt: number;
  updatedAt: number;
}

export interface ModelInfo {
  id: string;
  label: string;
  provider?: string;
}

export interface ModelProviderInfo {
  id: "antigravity" | "deepseek" | "glm" | string;
  name: string;
  kind: "cli" | "api";
  enabled: boolean;
  complianceNote?: string;
  description?: string;
  docsUrl?: string;
  hasKey: boolean;
  keyPreview: string;
  baseUrl: string;
  updatedAt?: number | null;
  models: ModelInfo[];
}

export interface ClaudeSafeguardAudit {
  ok: boolean;
  allowed: boolean;
  level: "green" | "yellow" | "orange" | "red";
  reasonCode: string;
  ip: string;
  country: string;
  city?: string;
  org?: string;
  isDatacenter?: boolean;
  proxySource?: string;
  proxyPreview?: string;
  detectedLocalProxy?: string;
  lockedCountry?: string;
  lockedIp?: string;
  summary: string;
  checkedAt?: number;
}

export interface ClaudeSafeguardView {
  hasDedicatedProxy: boolean;
  dedicatedProxyPreview: string;
  lockedCountry: string;
  lockedIp: string;
  lockedOrg?: string;
  lockedAt?: number;
  lastAudit: ClaudeSafeguardAudit | null;
}

export interface CliEngineStatus {
  engineId: string;
  name?: string;
  optional?: boolean;
  supportsLogin?: boolean;
  loggedIn?: boolean;
  authSummary?: string;
  safeguard?: ClaudeSafeguardView | null;
  installCmd?: string;
  description?: string;
  installed: boolean;
  version: string;
  binPath: string;
  platform?: string;
  nodeName?: string;
  updating?: boolean;
  lastOutput?: string;
  updatedAt?: number;
}

export interface RunnerNode {
  nodeId: string;
  deviceId?: string | null;
  nodeName: string;
  platform: string;
  ephemeral?: boolean;
  busy?: boolean;
  connectedAt?: number;
}

export interface DeviceInfo {
  deviceId: string;
  nodeId: string;
  nodeName: string;
  platform: string;
  tokenPrefix?: string;
  ephemeral?: boolean;
  online: boolean;
  busy: boolean;
  createdAt?: number;
  lastSeenAt?: number;
}

export interface PendingPairing {
  pairId: string;
  pairCode: string;
  nodeId: string;
  nodeName: string;
  platform: string;
  ephemeral?: boolean;
  createdAt: number;
  expiresAt: number;
}

export interface ChatAttachment {
  id: string;
  filename: string;
  mime: string;
  url: string;
}

export interface QuotedMessage {
  id: string;
  sender: string;
  text: string;
  isError?: boolean;
}

export interface QueuedMessageItem {
  id: string;
  text: string;
  attachments: ChatAttachment[];
  createdAt: number;
}

export interface MessageHandoffCard {
  id: string;
  sourceSessionId: string;
  sourceSessionTitle: string;
  sourceSessionKind: "workspace" | "assistant";
  sourceProject?: string | null;
  sourceNodeName?: string | null;
  sourceMessageCount: number;
  originalChars: number;
  compressedChars: number;
  savedPercent: number;
  compressionMode?: "llm" | "verbatim" | "fallback";
  note?: string;
  summary: string;
  createdAt: number;
}

export interface MessageHandoffRef {
  id: string;
  direction: "outgoing" | "incoming";
  targetBotId: string;
  targetBotName: string;
  targetSessionId: string;
  targetSessionTitle: string;
  targetMessageId?: string;
  savedPercent?: number;
  createdAt: number;
}

export interface HandoffRecord {
  id: string;
  sourceSessionId: string;
  sourceSessionTitle: string;
  sourceSessionKind: "workspace" | "assistant";
  sourceNodeId?: string | null;
  sourceNodeName?: string | null;
  sourceProject?: string | null;
  sourceMessageCount: number;
  sourceSeqRange?: { from: number; to: number };
  targetBotId: string;
  targetBotName: string;
  targetSessionId: string;
  targetSessionTitle: string;
  targetSessionMode: "existing" | "new";
  targetMessageId: string;
  targetReplyMessageId?: string | null;
  compression: {
    strategy: string;
    originalChars: number;
    compressedChars: number;
    savedPercent: number;
    includedTurns: number;
  };
  note?: string;
  summary: string;
  createdAt: number;
  createdBy?: string;
}

export interface AutoMemoryBadge {
  id: string;
  documentId: string;
  category: string;
  summary: string;
  tags: string[];
  createdAt: number;
  undone?: boolean;
}

export interface SuggestedReminderBadge {
  id: string;
  timeLabel: string;
  content: string;
  triggerAt: number;
  repeat: "none" | "daily" | "weekly" | string;
  status: "pending_confirm" | "confirmed" | "dismissed";
  reminderId?: string;
}

export interface AutoReminderBadge {
  id: string;
  timeLabel: string;
  content: string;
  repeat: "none" | "daily" | "weekly" | string;
  cancelled?: boolean;
}

export interface ReminderCardMeta {
  reminderId: string;
  title: string;
  content: string;
  repeatText: string;
  firedAt: number;
}

export interface ProactiveCardMeta {
  loopId: string;
  title: string;
  timeWindow: string;
  score: number;
}

export interface OpenLoopItem {
  id: string;
  title: string;
  summary: string;
  timeWindow: string;
  urgency: number;
  suggestedPingHint?: string;
  sourceSessionId?: string;
  botId?: string;
  sourceText?: string;
  status: "open" | "done" | "dismissed";
  pingCount?: number;
  lastPingAt?: number | null;
  cooldownUntil?: number | null;
  createdAt: number;
  updatedAt?: number;
  completedAt?: number | null;
}

export interface ProactiveBrainState {
  enabled: boolean;
  activeHours: { start: number; end: number };
  lastSweepAt?: number | null;
  lastSweepResult?: string;
  loops: OpenLoopItem[];
}

export interface ReminderHistoryEntry {
  action: "created" | "fired" | "completed" | "reopened" | "cancelled" | string;
  at: number;
  note?: string;
}

export interface ReminderItem {
  id: string;
  sessionId: string;
  botId: string;
  title: string;
  content: string;
  triggerAt: number;
  repeat: "none" | "daily" | "weekly";
  wakeAssistant: boolean;
  source?: string;
  status: "pending" | "fired" | "completed" | "cancelled";
  createdAt: number;
  lastFiredAt?: number | null;
  completedAt?: number | null;
  cancelledAt?: number | null;
  history?: ReminderHistoryEntry[];
}

export interface ChatMessage {
  id: string;
  seq?: number;
  sessionId?: string;
  roomId?: string;
  role: "user" | "assistant" | "system";
  botId?: string | null;
  botName?: string;
  botAvatar?: string;
  invokedAssistant?: boolean;
  nodeId?: string;
  nodeName?: string;
  model?: string;
  syncedCount?: number;
  recalledCount?: number;
  autoMemory?: AutoMemoryBadge;
  autoReminder?: AutoReminderBadge;
  suggestedReminder?: SuggestedReminderBadge;
  reminderCard?: ReminderCardMeta;
  proactiveCard?: ProactiveCardMeta;
  text: string;
  thinking?: string;
  attachments?: ChatAttachment[];
  handoff?: MessageHandoffCard;
  handoffRef?: MessageHandoffRef;
  statusText?: string;
  streaming?: boolean;
  taskId?: string;
  durationSec?: number | null;
  error?: boolean;
  createdAt: number;
}

export interface ToastItem {
  id: string;
  level: "info" | "success" | "error";
  text: string;
}

export type SidebarTab = "sessions" | "assistants";
export type ThemeMode = "light" | "dark";
export type MainViewMode = "chat" | "memory";
export type MobileNavTab = "chat" | "feed" | "ideas" | "goals" | "more";

export interface MobileFeedItem {
  id: string;
  icon: string;
  badgeTone?: string;
  title: string;
  summary: string;
  highlight?: string;
  source?: string;
  liked?: boolean;
  createdAt: number;
}

export interface MobileIdeaItem {
  id: string;
  icon: string;
  badgeTone?: string;
  category: string;
  title: string;
  summary: string;
  actionPrompt: string;
  dismissed?: boolean;
  createdAt: number;
}

export interface MobileHubState {
  feedPrompt: string;
  lastFeedAt: number | null;
  lastIdeasAt: number | null;
  feedItems: MobileFeedItem[];
  ideaItems: MobileIdeaItem[];
}

export type MemoryFactType = "observation" | "world" | "experience";
export type MemoryLinkType = "derived" | "caused_by" | "entity" | "semantic" | "temporal";

export interface MemoryNode {
  id: string;
  label: string;
  text: string;
  factType: MemoryFactType | string;
  context: string;
  date: string;
  mentionedAt: string | null;
  occurredStart: string | null;
  occurredEnd: string | null;
  entities: string[];
  tags: string[];
  state: "valid" | "invalidated" | string;
  invalidationReason: string | null;
  documentId: string | null;
  sourceMemoryIds: string[];
  degree: number;
}

export interface MemoryEdge {
  id: string;
  source: string;
  target: string;
  linkType: MemoryLinkType | string;
  weight: number;
  entityName: string;
}

export interface MemoryGraphStats {
  total: number;
  valid: number;
  invalidated: number;
  byType: {
    observation: number;
    world: number;
    experience: number;
  };
  topTags: Array<{ tag: string; count: number }>;
  edgeCounts: Record<string, number>;
}

export interface MemoryGraphData {
  bankId: string;
  fetchedAt: string;
  nodes: MemoryNode[];
  edges: MemoryEdge[];
  stats: MemoryGraphStats;
}
