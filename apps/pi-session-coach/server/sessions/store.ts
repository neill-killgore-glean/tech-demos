import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import type { AgentsMdFile, SessionDetail, SessionSource, SessionSummary } from '../../shared/types.ts'
import { buildTimeline, parseSession, projectInstructions } from './timeline.ts'

const SAMPLES_DIR = join(import.meta.dir, '..', '..', 'samples', 'sessions')
const MAX_FILES = 400
const MAX_FILE_BYTES = 40 * 1024 * 1024

export interface StoredSession {
  detail: SessionDetail
  agentsMd: { path: string; content: string } | null
}

export interface LoadOutcome {
  added: number
  skipped: { name: string; reason: string }[]
}

function toSummary(detail: SessionDetail): SessionSummary {
  const { events: _events, ...summary } = detail
  return summary
}

export function readSession(fileName: string, text: string, source: SessionSource): StoredSession {
  const parsed = parseSession(text)
  const { events, stats } = buildTimeline(parsed)
  const firstPrompt = events.find((event) => event.kind === 'prompt')
  const fallbackName = firstPrompt?.kind === 'prompt' ? firstPrompt.text.split('\n')[0].slice(0, 72) : fileName
  const cwd = parsed.header.cwd ?? ''
  return {
    detail: {
      id: parsed.header.id,
      name: parsed.name ?? fallbackName,
      cwd,
      project: basename(cwd) || 'unknown project',
      startedAt: parsed.entries[0].timestamp,
      endedAt: parsed.entries[parsed.entries.length - 1].timestamp,
      source,
      fileName,
      stats,
      events,
    },
    agentsMd: projectInstructions(parsed),
  }
}

export function expandHome(path: string): string {
  const trimmed = path.trim()
  if (trimmed === '~') return homedir()
  if (trimmed.startsWith('~/')) return join(homedir(), trimmed.slice(2))
  return resolve(trimmed)
}

/** Sessions held in memory for the single local user. */
export class SessionStore {
  private sessions = new Map<string, StoredSession>()
  usingSamples = false

  /** Oldest first, which is also the numbering used for coach refs (s1, s2, ...). */
  chronological(): StoredSession[] {
    return [...this.sessions.values()].sort((a, b) => a.detail.startedAt.localeCompare(b.detail.startedAt))
  }

  summaries(): SessionSummary[] {
    return this.chronological()
      .reverse()
      .map((stored) => toSummary(stored.detail))
  }

  get(id: string): SessionDetail | undefined {
    return this.sessions.get(id)?.detail
  }

  /** AGENTS.md from the newest session that recorded one. */
  agentsMd(): AgentsMdFile | null {
    for (const stored of this.chronological().reverse()) {
      if (!stored.agentsMd) continue
      const day = stored.detail.startedAt.slice(0, 10)
      return {
        ...stored.agentsMd,
        origin: `Recovered from the system prompt Pi saved in "${stored.detail.name}" (${day})`,
      }
    }
    return null
  }

  async loadSamples(): Promise<LoadOutcome> {
    this.sessions.clear()
    const outcome = await this.addDirectory(SAMPLES_DIR, 'sample')
    this.usingSamples = true
    return outcome
  }

  /** The first logs a user brings replace the samples. */
  addFiles(files: { name: string; text: string }[], source: SessionSource): LoadOutcome {
    const outcome: LoadOutcome = { added: 0, skipped: [] }
    const parsed: StoredSession[] = []
    for (const file of files) {
      try {
        parsed.push(readSession(file.name, file.text, source))
      } catch (error) {
        outcome.skipped.push({ name: file.name, reason: error instanceof Error ? error.message : String(error) })
      }
    }
    if (parsed.length === 0) return outcome
    if (this.usingSamples && source !== 'sample') {
      this.sessions.clear()
      this.usingSamples = false
    }
    for (const stored of parsed) {
      this.sessions.set(stored.detail.id, stored)
      outcome.added++
    }
    return outcome
  }

  async addDirectory(directory: string, source: SessionSource): Promise<LoadOutcome> {
    const root = expandHome(directory)
    if (!existsSync(root) || !statSync(root).isDirectory()) {
      throw new Error(`Not a directory: ${root}`)
    }
    const files: { name: string; text: string }[] = []
    const skipped: LoadOutcome['skipped'] = []
    const paths = await Array.fromAsync(new Bun.Glob('**/*.jsonl').scan({ cwd: root, absolute: true }))
    paths.sort((a, b) => basename(a).localeCompare(basename(b)))
    for (const path of paths.slice(-MAX_FILES)) {
      const file = Bun.file(path)
      if (file.size > MAX_FILE_BYTES) {
        skipped.push({ name: basename(path), reason: 'Larger than 40 MB' })
        continue
      }
      files.push({ name: basename(path), text: await file.text() })
    }
    if (paths.length > MAX_FILES) {
      skipped.push({ name: `${paths.length - MAX_FILES} older files`, reason: `Only the newest ${MAX_FILES} files are loaded` })
    }
    if (paths.length === 0) throw new Error(`No .jsonl files under ${root}`)
    const outcome = this.addFiles(files, source)
    outcome.skipped.push(...skipped)
    return outcome
  }
}
