// Canonical Sidecar ↔ Web WebSocket and session API contract.

import type { ConversationBlock } from './blocks'
import type * as Events from './sidecar-events'

export * from './sidecar-events'

// ─── Union Types ──────────────────────────────────────────────────

export type ServerEvent =
  | Events.AssistantText
  | Events.AssistantThinking
  | Events.AssistantError
  | Events.StreamDelta
  | Events.ToolUseStart
  | Events.ToolUseResult
  | Events.ToolProgress
  | Events.ToolSummary
  | Events.TurnComplete
  | Events.TurnError
  | Events.SessionInit
  | Events.ControlReady
  | Events.SessionStatus
  | Events.SessionClosed
  | Events.ContextCompacted
  | Events.ElicitationComplete
  | Events.RateLimit
  | Events.TaskStarted
  | Events.TaskProgressEvent
  | Events.TaskNotification
  | Events.HookEvent
  | Events.AuthStatus
  | Events.FilesSaved
  | Events.CommandOutput
  | Events.PromptSuggestion
  | Events.PermissionRequest
  | Events.AskQuestion
  | Events.PlanApproval
  | Events.Elicitation
  | Events.ErrorEvent
  | Events.PongEvent
  | Events.UnknownSdkEvent
  | Events.UserMessageEcho
  // Blocks (server-driven message store)
  | { type: 'blocks_snapshot'; blocks: ConversationBlock[]; lastSeq?: number }
  | { type: 'blocks_update'; blocks: ConversationBlock[] }

export type SequencedEvent = ServerEvent & { seq: number }

// ─── Client → Server Messages ─────────────────────────────────────

export interface UserMessage {
  type: 'user_message'
  content: string
}

export interface PermissionResponse {
  type: 'permission_response'
  requestId: string
  allowed: boolean
  updatedPermissions?: unknown[]
}

export interface QuestionResponse {
  type: 'question_response'
  requestId: string
  answers: Record<string, string>
}

export interface PlanResponseMsg {
  type: 'plan_response'
  requestId: string
  approved: boolean
  feedback?: string
  bypassPermissions?: boolean
}

export interface ElicitationResponse {
  type: 'elicitation_response'
  requestId: string
  response: string
}

export interface ResumeMsg {
  type: 'resume'
  lastSeq: number
}

export interface PingMsg {
  type: 'ping'
}

export interface SetModeMsg {
  type: 'set_mode'
  mode: 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan' | 'dontAsk'
}

// Session control
export interface InterruptMsg {
  type: 'interrupt'
}
export interface SetModelMsg {
  type: 'set_model'
  model: string
}
export interface SetMaxThinkingTokensMsg {
  type: 'set_max_thinking_tokens'
  maxThinkingTokens: number | null
}
export interface StopTaskMsg {
  type: 'stop_task'
  taskId: string
}

// Info queries
export interface QueryModelsMsg {
  type: 'query_models'
  requestId?: string
}
export interface QueryCommandsMsg {
  type: 'query_commands'
  requestId?: string
}
export interface QueryAgentsMsg {
  type: 'query_agents'
  requestId?: string
}
export interface QueryMcpStatusMsg {
  type: 'query_mcp_status'
  requestId?: string
}
export interface QueryAccountInfoMsg {
  type: 'query_account_info'
  requestId?: string
}

// MCP management
export interface ReconnectMcpMsg {
  type: 'reconnect_mcp'
  serverName: string
}
export interface ToggleMcpMsg {
  type: 'toggle_mcp'
  serverName: string
  enabled: boolean
}
export interface SetMcpServersMsg {
  type: 'set_mcp_servers'
  servers: Record<string, unknown>
  requestId?: string
}

// File management
export interface RewindFilesMsg {
  type: 'rewind_files'
  userMessageId: string
  dryRun?: boolean
  requestId?: string
}

export type ClientMessage =
  | UserMessage
  | PermissionResponse
  | QuestionResponse
  | PlanResponseMsg
  | ElicitationResponse
  | ResumeMsg
  | PingMsg
  | SetModeMsg
  // Session control
  | InterruptMsg
  | SetModelMsg
  | SetMaxThinkingTokensMsg
  | StopTaskMsg
  // Info queries
  | QueryModelsMsg
  | QueryCommandsMsg
  | QueryAgentsMsg
  | QueryMcpStatusMsg
  | QueryAccountInfoMsg
  // MCP management
  | ReconnectMcpMsg
  | ToggleMcpMsg
  | SetMcpServersMsg
  // File management
  | RewindFilesMsg

// ─── Direct WS Reply Types (NOT in ServerEvent union) ────────────

export interface QueryResult {
  type: 'query_result'
  queryType: string
  data: unknown
  requestId?: string
}
export interface RewindResult {
  type: 'rewind_result'
  result: unknown
  requestId?: string
}
export interface McpSetResult {
  type: 'mcp_set_result'
  result: unknown
  requestId?: string
}

// ─── HTTP Request/Response Types ──────────────────────────────────

export interface CreateSessionRequest {
  model: string
  permissionMode?: string
  allowedTools?: string[]
  disallowedTools?: string[]
  projectPath?: string
  initialMessage?: string
}

export interface ResumeSessionRequest {
  sessionId: string
  model?: string
  permissionMode?: string
  projectPath?: string
  initialMessage?: string
}

export interface ForkSessionRequest {
  sessionId: string
  model?: string
  permissionMode?: string
  projectPath?: string
  initialMessage?: string
}

export interface PromptRequest {
  message: string
  model: string
  permissionMode?: string
}

export interface SessionResponse {
  controlId: string
  sessionId: string
  status: 'created' | 'resumed' | 'already_active' | 'forked'
}

export interface AvailableSession {
  sessionId: string
  summary: string
  lastModified: number
  fileSize: number
  customTitle?: string
  firstPrompt?: string
  gitBranch?: string
  cwd?: string
}

export interface ActiveSession {
  controlId: string
  sessionId: string
  state: string
  turnCount: number
  totalCostUsd: number | null
  startedAt: number
}

export interface HealthResponse {
  status: 'ok'
  activeSessions: number
  uptime: number
}
