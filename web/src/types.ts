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
  createdAt: number;
  updatedAt: number;
}

export interface ModelInfo {
  id: string;
  label: string;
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
  text: string;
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
