// packages/shared/src/types/blocks.ts
// ConversationBlock view models — hand-written by design (no Rust equivalent).
// Combine data from multiple ServerEvent types into semantic blocks for rendering.

import type { ActionCategory } from './generated/ActionCategory'
import type { ProgressData } from './generated/ProgressData'
import type { ProgressVariant } from './generated/ProgressVariant'

import type {
  AgentName,
  AiTitle,
  AskQuestion,
  AssistantError,
  AuthStatus,
  CommandOutput,
  ContextCompacted,
  Elicitation,
  ElicitationComplete,
  ErrorEvent,
  FileHistorySnapshot,
  FilesSaved,
  HookEvent,
  Informational,
  LastPrompt,
  LocalCommand,
  ModelUsageInfo,
  PermissionRequest,
  PlanApproval,
  PromptSuggestion,
  QueueOperation,
  RateLimit,
  SessionClosed,
  SessionInit,
  SessionStatus,
  StreamDelta,
  TaskNotification,
  TaskProgressEvent,
  TaskStarted,
  UnknownSdkEvent,
  WorktreeState,
} from './sidecar-events'

export type { ActionCategory } from './generated/ActionCategory'

// ── ImageContent ────────────────────────────────────────────────────────────

export type ImageContent = {
  sourceType: string
  mediaType: string
  // `string | null` mirrors the Rust contract (Option<String> → ts-rs emits
  // `string | null`), so this hand-maintained shared type stays structurally
  // assignment-compatible with the generated `Message.images` / `ImageContent`.
  url?: string | null
  data?: string | null
}

// ── UserBlock ───────────────────────────────────────────────────────────────

export type UserBlock = {
  type: 'user'
  id: string
  text: string
  timestamp: number
  status?: 'optimistic' | 'sending' | 'sent' | 'failed'
  localId?: string
  parentUuid?: string | null
  isSidechain?: boolean
  agentId?: string
  /** CC prompt origin: "typed" (human) | "sdk" (Agent SDK) | "system". Absent on older sessions. */
  promptSource?: string
  images?: ImageContent[]
  rawJson?: Record<string, unknown> | null
}

// ── AssistantBlock ──────────────────────────────────────────────────────────

/** A mid-turn model switch (`fallback` content block: from one model to another). */
export type ModelFallback = {
  fromModel: string
  toModel: string
}

export type AssistantBlock = {
  type: 'assistant'
  id: string // messageId from first event in this block
  segments: AssistantSegment[]
  thinking?: string
  streaming: boolean
  /** Unix seconds — populated from JSONL timestamp or Date.now() for live blocks */
  timestamp?: number
  parentUuid?: string | null
  isSidechain?: boolean
  agentId?: string
  /** Mid-turn model fallbacks; empty/absent for the common no-fallback case. */
  modelFallbacks?: ModelFallback[]
  rawJson?: Record<string, unknown> | null
}

export type AssistantSegment =
  | { kind: 'text'; text: string; parentToolUseId?: string | null }
  | { kind: 'tool'; execution: ToolExecution }

export type ToolExecution = {
  toolName: string
  toolInput: Record<string, unknown>
  toolUseId: string
  parentToolUseId?: string | null
  result?: { output: string; isError: boolean; isReplay: boolean }
  progress?: { elapsedSeconds: number }
  summary?: string
  status: 'running' | 'complete' | 'error'
  category?: ActionCategory
  liveOutput?: string
  duration?: number
}

// ── InteractionBlock ────────────────────────────────────────────────────────

/**
 * Provenance marker for InteractionBlocks. Absent on live sidecar blocks;
 * present on historically-synthesised blocks so the UI can distinguish
 * reconstructed data from authoritative live data (Trust Over Accuracy).
 *
 * - `system_variant`: backed by an explicit SystemVariant entry
 *   (e.g. PlanContent) or an authoritative tool_result signal
 *   (e.g. ExitPlanMode's "User has approved your plan" prefix).
 * - `inferred_from_tool_pattern`: reconstructed from assistant tool_use
 *   + user tool_result patterns (e.g. AskUserQuestion).
 */
export type HistoricalSource = 'system_variant' | 'inferred_from_tool_pattern'

export type InteractionBlock = {
  type: 'interaction'
  id: string
  variant: 'permission' | 'question' | 'plan' | 'elicitation'
  requestId: string
  resolved: boolean
  /**
   * Present on historically-synthesised blocks; absent on live sidecar
   * blocks. Top-level placement gives TS consumers compile-time
   * discrimination without inspecting `data`.
   */
  historicalSource?: HistoricalSource
  data: PermissionRequest | AskQuestion | PlanApproval | Elicitation
}

// ── TurnBoundaryBlock ───────────────────────────────────────────────────────

export type TurnBoundaryBlock = {
  type: 'turn_boundary'
  id: string
  success: boolean
  totalCostUsd: number
  numTurns: number
  durationMs: number
  durationApiMs?: number
  usage: Record<string, number>
  modelUsage: Record<string, ModelUsageInfo>
  permissionDenials: { toolName: string; toolUseId: string; toolInput: Record<string, unknown> }[]
  result?: string
  structuredOutput?: unknown
  stopReason: string | null
  fastModeState?: 'off' | 'cooldown' | 'on'
  error?: {
    subtype:
      | 'error_during_execution'
      | 'error_max_turns'
      | 'error_max_budget_usd'
      | 'error_max_structured_output_retries'
    messages: string[]
  }
  hookInfos?: unknown[]
  hookErrors?: string[]
  hookCount?: number
  preventedContinuation?: boolean
}

// ── NoticeBlock ─────────────────────────────────────────────────────────────

export type NoticeBlock = {
  type: 'notice'
  id: string
  variant:
    | 'assistant_error'
    | 'rate_limit'
    | 'context_compacted'
    | 'auth_status'
    | 'session_closed'
    | 'error'
    | 'prompt_suggestion'
    | 'session_resumed'
  data:
    | AssistantError
    | RateLimit
    | ContextCompacted
    | AuthStatus
    | SessionClosed
    | ErrorEvent
    | PromptSuggestion
    | null
  retryInMs?: number
  retryAttempt?: number
  maxRetries?: number
}

// ── SystemBlock ─────────────────────────────────────────────────────────────

export type SystemBlock = {
  type: 'system'
  id: string
  variant:
    | 'session_init'
    | 'session_status'
    | 'elicitation_complete'
    | 'hook_event'
    | 'task_started'
    | 'task_progress'
    | 'task_notification'
    | 'files_saved'
    | 'command_output'
    | 'stream_delta'
    | 'local_command'
    | 'queue_operation'
    | 'file_history_snapshot'
    | 'ai_title'
    | 'last_prompt'
    | 'worktree_state'
    | 'pr_link'
    | 'custom_title'
    | 'plan_content'
    | 'informational'
    | 'agent_name'
    | 'attachment'
    | 'permission_mode_change'
    | 'scheduled_task_fire'
    | 'away_summary'
    | 'unknown'
  data:
    | SessionInit
    | SessionStatus
    | ElicitationComplete
    | HookEvent
    | TaskStarted
    | TaskProgressEvent
    | TaskNotification
    | FilesSaved
    | CommandOutput
    | StreamDelta
    | LocalCommand
    | QueueOperation
    | FileHistorySnapshot
    | AiTitle
    | LastPrompt
    | WorktreeState
    | Informational
    | AgentName
    | UnknownSdkEvent
    | Record<string, unknown>
  rawJson?: Record<string, unknown> | null
}

// ── ProgressBlock ──────────────────────────────────────────────────────────

// JSON transports u64 as a number. Keep the generated bigint form valid for
// in-memory callers that already use the Rust-derived declaration.
type ConversationProgressData =
  | Exclude<ProgressData, { type: 'bash' }>
  | (Omit<Extract<ProgressData, { type: 'bash' }>, 'totalBytes'> & { totalBytes: number | bigint })

export type ProgressBlock = {
  type: 'progress'
  id: string
  variant: ProgressVariant
  category: ActionCategory
  data: ConversationProgressData
  ts: number
  parentToolUseId?: string
}

// ── TeamTranscriptBlock ───────────────────────────────────────────────────
// Minimal shape for the ConversationBlock union — full type with speakers/entries
// is in apps/web/src/types/generated/TeamTranscriptBlock.ts

export type TeamTranscriptBlock = {
  type: 'team_transcript'
  id: string
  teamName: string
  description: string
  speakers: unknown[]
  entries: unknown[]
}

// ── ConversationBlock union ─────────────────────────────────────────────────

export type ConversationBlock =
  | UserBlock
  | AssistantBlock
  | InteractionBlock
  | TurnBoundaryBlock
  | NoticeBlock
  | SystemBlock
  | ProgressBlock
  | TeamTranscriptBlock

// ── Type guards ────────────────────────────────────────────────────────────

export function isProgressBlock(block: ConversationBlock): block is ProgressBlock {
  return block.type === 'progress'
}
