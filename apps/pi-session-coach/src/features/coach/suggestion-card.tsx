import type { Evidence, Suggestion, SuggestionKind } from '@shared/types'
import { ArrowUpRight, Copy, Download } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { copyText, downloadText, plural } from '@/lib/format'

function kindLabel(kind: SuggestionKind): string {
  switch (kind) {
    case 'agents-md':
      return 'AGENTS.md lines'
    case 'prompt-template':
      return 'Prompt template'
    case 'skill':
      return 'Skill stub'
    default: {
      const unknown: never = kind
      return unknown
    }
  }
}

function Excerpt({ evidence, onOpen }: { evidence: Evidence; onOpen: () => void }) {
  return (
    <li className="rounded-md border bg-muted/40">
      <div className="flex items-center gap-2 border-b px-2.5 py-1 text-xs">
        <span className="font-mono text-muted-foreground">{evidence.ref}</span>
        <span className="font-medium">{evidence.label}</span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{evidence.sessionName}</span>
        <Button variant="ghost" size="xs" onClick={onOpen} aria-label={`Open ${evidence.ref} in the timeline`}>
          Timeline
          <ArrowUpRight />
        </Button>
      </div>
      <pre className="max-h-44 overflow-auto px-2.5 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap">
        {evidence.text}
      </pre>
    </li>
  )
}

interface Props {
  suggestion: Suggestion
  included: boolean
  onIncludedChange: (included: boolean) => void
  onOpenEvidence: (evidence: Evidence) => void
}

export function SuggestionCard({ suggestion, included, onIncludedChange, onOpenEvidence }: Props) {
  const fileName = suggestion.targetPath.split('/').pop() ?? 'suggestion.md'
  const includeId = `include-${suggestion.id}`
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="font-mono text-sm font-semibold text-foreground">#{suggestion.rank}</span>
          <Badge variant="secondary">{kindLabel(suggestion.kind)}</Badge>
          <span>
            {plural(suggestion.evidence.length, 'excerpt')} from {plural(suggestion.sessionCount, 'session')}
          </span>
        </div>
        <CardTitle className="text-base">{suggestion.title}</CardTitle>
        <CardDescription>{suggestion.rationale}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="font-mono text-xs text-muted-foreground">{suggestion.targetPath}</span>
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="xs" onClick={() => void copyText(suggestion.content, suggestion.targetPath)}>
                <Copy />
                Copy
              </Button>
              {suggestion.kind !== 'agents-md' && (
                <Button variant="ghost" size="xs" onClick={() => downloadText(fileName, suggestion.content)}>
                  <Download />
                  Download
                </Button>
              )}
            </div>
          </div>
          <pre className="max-h-[36rem] overflow-auto rounded-md border bg-card p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">
            {suggestion.content}
          </pre>
          {suggestion.kind === 'agents-md' && (
            <div className="mt-2 flex items-center gap-2">
              <Checkbox
                id={includeId}
                checked={included}
                onCheckedChange={(checked) => onIncludedChange(checked === true)}
              />
              <label htmlFor={includeId} className="text-xs text-muted-foreground">
                Include in the AGENTS.md diff
              </label>
            </div>
          )}
        </div>
        <div>
          <h4 className="mb-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Supporting log excerpts
          </h4>
          <ul className="space-y-1.5">
            {suggestion.evidence.map((evidence) => (
              <Excerpt key={evidence.ref} evidence={evidence} onOpen={() => onOpenEvidence(evidence)} />
            ))}
          </ul>
        </div>
      </CardContent>
    </Card>
  )
}
