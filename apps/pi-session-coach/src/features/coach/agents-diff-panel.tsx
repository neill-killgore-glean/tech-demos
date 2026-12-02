import { agentsMdPatch, mergeAgentsMd } from '@shared/agents-diff'
import type { AgentsMdFile, Suggestion } from '@shared/types'
import { ChevronRight, Copy, Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Textarea } from '@/components/ui/textarea'
import { copyText, downloadText, plural } from '@/lib/format'
import { cn } from '@/lib/utils'

function lineClass(line: string): string {
  if (line.startsWith('+') && !line.startsWith('+++')) return 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200'
  if (line.startsWith('-') && !line.startsWith('---')) return 'bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-200'
  if (line.startsWith('@@')) return 'text-sky-700 dark:text-sky-400'
  return 'text-muted-foreground'
}

interface Props {
  /** AGENTS.md suggestions the user left checked, in rank order. */
  included: Suggestion[]
  /** How many AGENTS.md suggestions the coach made, checked or not. */
  offered: number
  source: AgentsMdFile | null
  current: string
  onCurrentChange: (text: string) => void
}

export function AgentsDiffPanel({ included, offered, source, current, onCurrentChange }: Props) {
  const merged = mergeAgentsMd(
    current,
    included.map((suggestion) => suggestion.content),
  )
  const patch = agentsMdPatch(current, merged)
  const added = patch.split('\n').filter((line) => line.startsWith('+') && !line.startsWith('+++')).length

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">AGENTS.md diff</CardTitle>
        <CardDescription>
          {patch
            ? `${plural(included.length, 'suggestion')}, ${plural(added, 'line')} added. Apply from the project root with git apply.`
            : offered === 0
              ? 'The coach did not suggest any AGENTS.md lines.'
              : 'Nothing to add. Check a suggestion on the left to include it.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {patch && (
          <>
            <pre className="max-h-[28rem] overflow-auto rounded-md border bg-card py-2 font-mono text-xs leading-relaxed" aria-label="AGENTS.md diff">
              {patch
                .trimEnd()
                .split('\n')
                .map((line, index) => (
                  <div key={index} className={cn('px-3 whitespace-pre-wrap', lineClass(line))}>
                    {line || ' '}
                  </div>
                ))}
            </pre>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void copyText(patch, 'the AGENTS.md diff')}>
                <Copy />
                Copy diff
              </Button>
              <Button size="sm" variant="outline" onClick={() => downloadText('AGENTS.md.diff', patch)}>
                <Download />
                Download .diff
              </Button>
              <Button size="sm" variant="outline" onClick={() => downloadText('AGENTS.md', merged)}>
                <Download />
                Download merged file
              </Button>
            </div>
          </>
        )}
        <Collapsible>
          <CollapsibleTrigger className="group flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ChevronRight className="size-3.5 transition-transform group-data-[state=open]:rotate-90" />
            Current AGENTS.md the diff is made against
          </CollapsibleTrigger>
          <CollapsibleContent className="mt-2 space-y-1.5">
            <p className="text-xs text-muted-foreground">
              {source
                ? `${source.origin}. Paste your file here if it has changed since.`
                : 'These logs do not record an AGENTS.md. Paste yours here, or leave this empty to get a diff that creates the file.'}
            </p>
            <Textarea
              value={current}
              onChange={(event) => onCurrentChange(event.target.value)}
              className="min-h-48 font-mono text-xs"
              spellCheck={false}
              aria-label="Current AGENTS.md"
            />
          </CollapsibleContent>
        </Collapsible>
      </CardContent>
    </Card>
  )
}
