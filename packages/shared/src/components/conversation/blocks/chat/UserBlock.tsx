import { Bot, Check, Code2, Cog, GitBranch, Loader2, type LucideIcon, X } from 'lucide-react'
import { useConversationActions } from '../../../../contexts/conversation-actions-context'
import { isSafeHttpUrl, isSafeImageMime } from '../../../../lib/safe-url'
import type { UserBlock as UserBlockType } from '../../../../types/blocks'
import { MessageTimestamp } from '../shared/MessageTimestamp'
import { promptSourceDisplay } from '../shared/prompt-source'

interface UserBlockProps {
  block: UserBlockType
}

// Icon per prompt origin for the chat pill. Unknown future origins fall back
// to a generic glyph rather than disappearing (Zero Data Loss).
const SOURCE_ICON: Record<string, LucideIcon> = { sdk: Code2, system: Cog }

function StatusDot({ status }: { status: UserBlockType['status'] }) {
  switch (status) {
    case 'optimistic':
      return (
        <span className="inline-block w-1.5 h-1.5 rounded-full bg-gray-400 dark:bg-gray-500 animate-pulse" />
      )
    case 'sending':
      return <Loader2 className="w-3 h-3 text-gray-400 dark:text-gray-500 animate-spin" />
    case 'sent':
      return <Check className="w-3 h-3 text-gray-400 dark:text-gray-500" />
    case 'failed':
      return <X className="w-3 h-3 text-red-500 dark:text-red-400" />
    default:
      return null
  }
}

export function ChatUserBlock({ block }: UserBlockProps) {
  const convActions = useConversationActions()
  const isSidechain = block.isSidechain === true
  // Only surface non-default prompt origins (sdk/system). A human-typed prompt
  // is the expected case and gets no pill — signal over noise.
  const promptSrc = promptSourceDisplay(block.promptSource)
  const showSrcPill = promptSrc?.chatVisible === true
  const SourceIcon = (block.promptSource && SOURCE_ICON[block.promptSource]) || Code2

  return (
    <div
      data-testid="user-message"
      className={`flex justify-end ${isSidechain ? 'opacity-70 pl-6' : ''}`}
    >
      <div className="max-w-[80%]">
        {/* Agent / sidechain / prompt-origin badges */}
        {(block.agentId || isSidechain || showSrcPill) && (
          <div className="flex items-center justify-end gap-1.5 mb-1 px-1">
            {isSidechain && (
              <span className="inline-flex items-center gap-0.5 text-xs text-purple-500 dark:text-purple-400">
                <GitBranch className="w-2.5 h-2.5" />
                sidechain
              </span>
            )}
            {showSrcPill && promptSrc && (
              <span
                className="inline-flex items-center gap-0.5 text-xs font-mono text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/30 px-1.5 py-0.5 rounded-full"
                title={`Prompt origin: ${promptSrc.label}`}
              >
                <SourceIcon className="w-2.5 h-2.5" />
                {promptSrc.label}
              </span>
            )}
            {block.agentId && (
              <span className="inline-flex items-center gap-0.5 text-xs font-mono text-indigo-500 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-900/30 px-1.5 py-0.5 rounded-full">
                <Bot className="w-2.5 h-2.5" />
                {block.agentId}
              </span>
            )}
          </div>
        )}

        <div
          className={`px-3.5 py-2.5 rounded-2xl rounded-br-md text-white ${
            isSidechain
              ? 'bg-purple-400 dark:bg-purple-600 border border-purple-300 dark:border-purple-500 border-dashed'
              : block.agentId
                ? 'bg-indigo-500 dark:bg-indigo-600'
                : 'bg-blue-500 dark:bg-blue-600'
          }`}
        >
          <p className="text-sm whitespace-pre-wrap break-words">{block.text}</p>
        </div>

        {/* Image attachments */}
        {block.images && block.images.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1.5 justify-end">
            {block.images.map((img, i) => (
              <div
                key={`img-${i}`}
                className="rounded-lg overflow-hidden border border-gray-200 dark:border-gray-700 max-w-[240px]"
              >
                {img.data && isSafeImageMime(img.mediaType) ? (
                  <img
                    src={`data:${img.mediaType.trim()};base64,${img.data}`}
                    alt={`Attachment ${i + 1}`}
                    referrerPolicy="no-referrer"
                    className="max-w-full h-auto"
                  />
                ) : img.url && isSafeHttpUrl(img.url) ? (
                  <img
                    src={img.url}
                    alt={`Attachment ${i + 1}`}
                    referrerPolicy="no-referrer"
                    className="max-w-full h-auto"
                  />
                ) : (
                  <div className="px-3 py-2 text-xs text-gray-500 dark:text-gray-400 bg-gray-100 dark:bg-gray-800">
                    Image ({img.mediaType})
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center justify-end gap-1.5 mt-1 px-1">
          <MessageTimestamp timestamp={block.timestamp} align="right" />
          <StatusDot status={block.status} />
          {block.status === 'failed' && (
            <span className="text-xs text-red-500 dark:text-red-400">
              Failed
              {convActions && block.localId && (
                <>
                  {' · '}
                  <button
                    type="button"
                    onClick={() => convActions.retryMessage(block.localId!)}
                    className="underline hover:no-underline"
                  >
                    Retry
                  </button>
                </>
              )}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
