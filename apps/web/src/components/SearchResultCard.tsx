import { FolderOpen, GitBranch } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { MatchHit, SessionHit } from '../types/generated'

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

/**
 * Render snippet text from grep search results safely as React nodes.
 * Only `<mark>...</mark>` pairs emitted by our search crate are rendered as
 * `<mark>` elements; all other text is decoded to plain strings and escaped by React.
 */
function SnippetHighlight({ html }: { html: string }) {
  const parts = html.split(/(<mark>[\s\S]*?<\/mark>)/gi)
  return (
    <span>
      {parts.map((part, i) => {
        if (/^<mark>[\s\S]*<\/mark>$/i.test(part)) {
          return <mark key={i}>{decodeHtmlEntities(part.slice(6, -7))}</mark>
        }
        return <span key={i}>{decodeHtmlEntities(part)}</span>
      })}
    </span>
  )
}

function RoleIcon({ role }: { role: string }) {
  switch (role) {
    case 'user':
      return (
        <span className="text-blue-500 dark:text-blue-400" title="User">
          U
        </span>
      )
    case 'assistant':
      return (
        <span className="text-green-500 dark:text-green-400" title="Assistant">
          A
        </span>
      )
    case 'tool':
      return (
        <span className="text-orange-500 dark:text-orange-400" title="Tool">
          T
        </span>
      )
    default:
      return null
  }
}

function formatDate(ts: number): string {
  if (ts <= 0) return '--'
  return new Date(ts * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

interface SearchResultCardProps {
  hit: SessionHit
  isSelected?: boolean
  onSelect?: () => void
}

export function SearchResultCard({ hit, isSelected, onSelect }: SearchResultCardProps) {
  const [expanded, setExpanded] = useState(false)

  return (
    <div
      className={`p-3 rounded-lg border transition-colors cursor-pointer ${
        isSelected
          ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20'
          : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600'
      }`}
      onClick={onSelect}
    >
      {/* Header row */}
      <div className="flex items-center justify-between text-sm">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 font-medium text-gray-900 dark:text-gray-100">
            <FolderOpen className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 shrink-0" />
            {hit.project}
          </span>
          {hit.branch && (
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-xs font-mono bg-violet-50 dark:bg-violet-950/50 border border-violet-200 dark:border-violet-800 text-violet-700 dark:text-violet-300 rounded">
              <GitBranch className="w-2.5 h-2.5 shrink-0" />
              {hit.branch}
            </span>
          )}
          <span className="text-gray-400 dark:text-gray-500">
            &middot; {hit.matchCount} {hit.matchCount === 1 ? 'match' : 'matches'}
          </span>
        </div>
        <span className="text-gray-400 dark:text-gray-500 text-xs">
          {formatDate(Number(hit.modifiedAt))}
        </span>
      </div>

      {/* Top match snippet */}
      <div className="mt-1.5 text-sm text-gray-700 dark:text-gray-300 line-clamp-2">
        <SnippetHighlight html={hit.topMatch.snippet} />
      </div>

      {/* Expand/collapse matches */}
      {hit.matchCount > 1 && (
        <div className="mt-2">
          <button
            onClick={(e) => {
              e.stopPropagation()
              setExpanded(!expanded)
            }}
            className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
          >
            {expanded ? 'Hide matches' : `Show all ${hit.matchCount} matches`}
          </button>

          {expanded && (
            <div className="mt-2 space-y-2 border-l-2 border-gray-200 dark:border-gray-700 pl-3">
              {hit.matches.map((match, i) => (
                <MatchRow key={i} match={match} sessionId={hit.sessionId} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function MatchRow({ match, sessionId }: { match: MatchHit; sessionId: string }) {
  return (
    <Link
      to={`/sessions/${sessionId}?turn=${match.turnNumber}`}
      className="block text-sm hover:bg-gray-50 dark:hover:bg-gray-800 rounded p-1.5 -ml-1.5"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
        <RoleIcon role={match.role} />
        <span>
          {match.role === 'user' ? 'User' : match.role === 'assistant' ? 'Assistant' : 'Tool'}
        </span>
        <span>&middot; turn {match.turnNumber}</span>
      </div>
      <div className="mt-0.5 text-gray-700 dark:text-gray-300 line-clamp-2">
        <SnippetHighlight html={match.snippet} />
      </div>
    </Link>
  )
}
