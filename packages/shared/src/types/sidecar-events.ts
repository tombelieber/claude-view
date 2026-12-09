// Sidecar WebSocket event payloads shared by conversation blocks and the protocol.

// ─── Server → Client Events ───────────────────────────────────────

export interface AssistantText {
  type: 'assistant_text'
  text: string
  messageId: string
  parentToolUseId: string | null
}

export interface AssistantThinking {
  type: 'assistant_thinking'
  thinking: string
  messageId: string
  parentToolUseId: string | null
}

export interface AssistantError {
  type: 'assistant_error'
  error:
    | 'authentication_failed'
    | 'billing_error'
    | 'rate_limit'
    | 'invalid_request'
    | 'server_error'
    | 'unknown'
    | 'max_output_tokens'
  messageId: string
}

export interface StreamDelta {
  type: 'stream_delta'
  event: unknown // Raw BetaRawMessageStreamEvent
  messageId: string // UUID — groups deltas to their parent message
  deltaType: string // 'content_block_start' | 'content_block_delta' | etc.
  textDelta?: string // Pre-extracted text for rendering
  thinkingDelta?: string // Pre-extracted thinking text
  toolInputDelta?: string // Pre-extracted tool input JSON fragment
}

export interface ToolUseStart {
  type: 'tool_use_start'
  toolName: string
  toolInput: Record<string, unknown>
  toolUseId: string
  messageId: string
  parentToolUseId: string | null
}

export interface ToolUseResult {
  type: 'tool_use_result'
  toolUseId: string
  output: string
  isError: boolean
  isReplay: boolean
}

export interface ToolProgress {
  type: 'tool_progress'
  toolUseId: string
  toolName: string
  elapsedSeconds: number
  parentToolUseId: string | null
  taskId?: string
}

export interface ToolSummary {
  type: 'tool_summary'
  summary: string
  precedingToolUseIds: string[]
}

export interface ModelUsageInfo {
  inputTokens: number
  outputTokens: number
  cacheReadInputTokens: number
  cacheCreationInputTokens: number
  webSearchRequests: number
  costUSD: number
  contextWindow: number
  maxOutputTokens: number
}

export interface TurnComplete {
  type: 'turn_complete'
  totalCostUsd: number
  numTurns: number
  durationMs: number
  durationApiMs: number
  usage: Record<string, number>
  modelUsage: Record<string, ModelUsageInfo>
  permissionDenials: { toolName: string; toolUseId: string; toolInput: Record<string, unknown> }[]
  result: string
  structuredOutput?: unknown
  stopReason: string | null
  fastModeState?: 'off' | 'cooldown' | 'on'
}

export interface TurnError {
  type: 'turn_error'
  subtype:
    | 'error_during_execution'
    | 'error_max_turns'
    | 'error_max_budget_usd'
    | 'error_max_structured_output_retries'
  errors: string[]
  permissionDenials: { toolName: string; toolUseId: string; toolInput: Record<string, unknown> }[]
  totalCostUsd: number
  numTurns: number
  durationMs: number
  usage: Record<string, number>
  modelUsage: Record<string, ModelUsageInfo>
  stopReason: string | null
  fastModeState?: 'off' | 'cooldown' | 'on'
}

export interface SessionInit {
  type: 'session_init'
  sessionId?: string // NEW — optional during transition; populated from SDK message session_id
  tools: string[]
  model: string
  mcpServers: { name: string; status: string }[]
  permissionMode: string
  slashCommands: string[]
  claudeCodeVersion: string
  cwd: string
  agents: string[]
  skills: string[]
  outputStyle: string
  capabilities?: string[]
}

export interface ControlReady {
  type: 'control_ready'
}

export interface SessionStatus {
  type: 'session_status'
  status: 'compacting' | null
  permissionMode?: string
}

export interface ContextCompacted {
  type: 'context_compacted'
  trigger: 'manual' | 'auto'
  preTokens: number
}

export interface ElicitationComplete {
  type: 'elicitation_complete'
  mcpServerName: string
  elicitationId: string
}

export interface RateLimit {
  type: 'rate_limit'
  status: 'allowed' | 'allowed_warning' | 'rejected'
  resetsAt?: number
  utilization?: number
  rateLimitType?: string
  overageStatus?: string
  isUsingOverage?: boolean
}

export interface TaskStarted {
  type: 'task_started'
  taskId: string
  toolUseId?: string
  description: string
  taskType?: string
  prompt?: string
}

export interface TaskProgressEvent {
  type: 'task_progress'
  taskId: string
  toolUseId?: string
  description: string
  lastToolName?: string
  summary?: string
  usage: { totalTokens: number; toolUses: number; durationMs: number }
}

export interface TaskNotification {
  type: 'task_notification'
  taskId: string
  toolUseId?: string
  status: 'completed' | 'failed' | 'stopped'
  outputFile: string
  summary: string
  usage?: { totalTokens: number; toolUses: number; durationMs: number }
}

export interface HookEvent {
  type: 'hook_event'
  phase: 'started' | 'progress' | 'response'
  hookId: string
  hookName: string
  hookEventName: string
  stdout?: string
  stderr?: string
  output?: string
  exitCode?: number
  outcome?: 'success' | 'error' | 'cancelled'
}

export interface AuthStatus {
  type: 'auth_status'
  isAuthenticating: boolean
  output: string[]
  error?: string
}

export interface FilesSaved {
  type: 'files_saved'
  files: { filename: string; fileId: string }[]
  failed: { filename: string; error: string }[]
  processedAt: string
}

export interface PromptSuggestion {
  type: 'prompt_suggestion'
  suggestion: string
}

export interface CommandOutput {
  type: 'command_output'
  content: string
}

export interface QueueOperation {
  type: 'queue-operation'
  operation: 'enqueue' | 'dequeue' | 'remove' | 'popAll'
  timestamp: string
  sessionId?: string
  content?: string
  uuid?: string
}

export interface LocalCommand {
  type: 'system'
  subtype: 'local_command'
  content: string
  command?: string
}

export interface FileHistorySnapshot {
  type: 'file-history-snapshot'
  messageId: string
  snapshot: {
    messageId?: string
    trackedFileBackups: Record<
      string,
      { backupFileName: string; version: number; backupTime: string }
    >
    timestamp?: string
  }
  isSnapshotUpdate: boolean
  /** Derived: number of files in the snapshot */
  fileCount?: number
  /** Derived: flat list of file paths */
  files?: string[]
  isIncremental?: boolean
}

export interface AiTitle {
  type: 'ai-title'
  sessionId: string
  aiTitle: string
}

export interface WorktreeSession {
  originalCwd: string
  worktreePath: string
  worktreeName: string
  worktreeBranch: string
  originalBranch: string
  originalHeadCommit: string
  sessionId?: string
}

export interface WorktreeState {
  type: 'worktree-state'
  sessionId: string
  worktreeSession: WorktreeSession
}

export interface LastPrompt {
  type: 'last-prompt'
  sessionId: string
  lastPrompt: string
}

export interface AgentName {
  type: 'agent-name'
  agentName: string
  sessionId: string
}

export interface Informational {
  content: string
  message?: string
}

export interface UnknownSdkEvent {
  type: 'unknown_sdk_event'
  sdkType: string
  raw: unknown
}

export interface UserMessageEcho {
  type: 'user_message_echo'
  content: string
  timestamp: number
}

export interface SessionClosed {
  type: 'session_closed'
  reason: string
}

// ─── Interactive Cards ────────────────────────────────────────────

export interface PermissionRequest {
  type: 'permission_request'
  requestId: string
  toolName: string
  toolInput: Record<string, unknown>
  toolUseID: string
  suggestions?: unknown[]
  decisionReason?: string
  blockedPath?: string
  agentID?: string
  timeoutMs: number
}

export interface AskQuestion {
  type: 'ask_question'
  requestId: string
  questions: {
    question: string
    header: string
    options: { label: string; description: string; markdown?: string }[]
    multiSelect: boolean
  }[]
}

export interface PlanApproval {
  type: 'plan_approval'
  requestId: string
  planData: Record<string, unknown>
}

export interface Elicitation {
  type: 'elicitation'
  requestId: string
  toolName: string
  toolInput: Record<string, unknown>
  prompt: string
}

// ─── Infrastructure ───────────────────────────────────────────────

export interface ErrorEvent {
  type: 'error'
  message: string
  fatal: boolean
}

export interface PongEvent {
  type: 'pong'
}

export interface HeartbeatConfig {
  type: 'heartbeat_config'
  intervalMs: number
}
