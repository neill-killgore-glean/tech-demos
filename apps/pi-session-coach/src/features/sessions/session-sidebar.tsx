import type { AppState, LoadResult, SessionSummary } from '@shared/types'
import { FolderOpen, Upload } from 'lucide-react'
import { type DragEvent, type FormEvent, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { formatDay, plural } from '@/lib/format'
import { cn } from '@/lib/utils'

interface Props {
  state: AppState
  selectedId: string | undefined
  onSelect: (id: string) => void
  onLoaded: (result: LoadResult) => void
}

function reportLoad(result: LoadResult): void {
  if (result.added > 0) toast.success(`Loaded ${plural(result.added, 'session')}`)
  for (const skipped of result.skipped.slice(0, 3)) toast.warning(`Skipped ${skipped.name}: ${skipped.reason}`)
  if (result.added === 0 && result.skipped.length === 0) toast.warning('No session files found')
}

function Stat({ value, label, many, tone }: { value: number; label: string; many?: string; tone?: 'warn' }) {
  if (value === 0) return null
  return (
    <span className={cn('text-muted-foreground', tone === 'warn' && 'text-amber-700 dark:text-amber-400')}>
      {plural(value, label, many)}
    </span>
  )
}

function SessionItem({ session, selected, onSelect }: { session: SessionSummary; selected: boolean; onSelect: () => void }) {
  const { stats } = session
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected}
      className={cn(
        'w-full rounded-lg border border-transparent px-3 py-2 text-left transition-colors hover:bg-muted',
        selected && 'border-border bg-muted',
      )}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate text-sm font-medium">{session.name}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{formatDay(session.startedAt)}</span>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-2.5 text-xs">
        <Stat value={stats.prompts} label="prompt" />
        <Stat value={stats.toolCalls} label="tool call" />
        <Stat value={stats.retries} label="retry" many="retries" tone="warn" />
        <Stat value={stats.corrections} label="correction" tone="warn" />
      </div>
    </button>
  )
}

export function SessionSidebar({ state, selectedId, onSelect, onLoaded }: Props) {
  const [directory, setDirectory] = useState('~/.pi/agent/sessions')
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  async function load(action: () => Promise<LoadResult>) {
    setBusy(true)
    try {
      const result = await action()
      reportLoad(result)
      onLoaded(result)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  async function uploadFiles(list: FileList | null) {
    const files = [...(list ?? [])]
    if (files.length === 0) return
    await load(async () => api.upload(await Promise.all(files.map(async (file) => ({ name: file.name, text: await file.text() })))))
  }

  function onDrop(event: DragEvent) {
    event.preventDefault()
    setDragging(false)
    void uploadFiles(event.dataTransfer.files)
  }

  function onSubmitDirectory(event: FormEvent) {
    event.preventDefault()
    void load(() => api.loadDirectory(directory))
  }

  const projects = [...new Set(state.sessions.map((session) => session.project))]

  return (
    <aside className="flex w-80 shrink-0 flex-col border-r">
      <div className="space-y-3 border-b p-4">
        <button
          type="button"
          disabled={busy}
          onClick={() => fileInput.current?.click()}
          onDragOver={(event) => {
            event.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cn(
            'flex w-full flex-col items-center gap-1 rounded-lg border border-dashed px-3 py-4 text-center text-sm transition-colors hover:bg-muted',
            dragging && 'border-foreground bg-muted',
          )}
        >
          <Upload className="size-4 text-muted-foreground" />
          <span className="font-medium">Drop Pi session files here</span>
          <span className="text-xs text-muted-foreground">or click to choose .jsonl files</span>
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".jsonl"
          multiple
          hidden
          onChange={(event) => {
            void uploadFiles(event.target.files)
            event.target.value = ''
          }}
        />
        <form onSubmit={onSubmitDirectory} className="space-y-1.5">
          <label htmlFor="session-directory" className="text-xs text-muted-foreground">
            Or read a directory on this machine
          </label>
          <div className="flex gap-2">
            <Input
              id="session-directory"
              value={directory}
              onChange={(event) => setDirectory(event.target.value)}
              className="h-8 font-mono text-xs"
              spellCheck={false}
            />
            <Button type="submit" variant="outline" size="sm" disabled={busy || !directory.trim()}>
              <FolderOpen />
              Load
            </Button>
          </div>
        </form>
      </div>

      <div className="flex items-center justify-between px-4 pt-3 pb-1">
        <div className="flex items-center gap-2 text-sm font-medium">
          {plural(state.sessions.length, 'session')}
          {state.usingSamples && <Badge variant="secondary">Sample logs</Badge>}
        </div>
        {!state.usingSamples && (
          <Button variant="ghost" size="xs" disabled={busy} onClick={() => void load(api.reset)}>
            Back to samples
          </Button>
        )}
      </div>
      {projects.length > 0 && (
        <p className="truncate px-4 pb-2 text-xs text-muted-foreground">
          {state.usingSamples ? 'Bundled sessions from a made-up project: ' : projects.length === 1 ? 'Project: ' : 'Projects: '}
          {projects.join(', ')}
        </p>
      )}
      <nav className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-3" aria-label="Sessions">
        {state.sessions.map((session) => (
          <SessionItem
            key={session.id}
            session={session}
            selected={session.id === selectedId}
            onSelect={() => onSelect(session.id)}
          />
        ))}
      </nav>
    </aside>
  )
}
