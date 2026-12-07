import type { Citation, Finding, LaneId, LineRange, Severity } from './types.ts'

/**
 * The format both lanes are asked for:
 *
 *   ### [HIGH] Short title
 *   **Where:** line 12
 *   **Why:** ...
 *   **Fix:** ...
 *
 * The brackets are required so that prose such as "High risk of ..." is never
 * read as a finding. Heading marks, numbering and bold around it are optional,
 * because a model does not always reproduce them.
 */
const HEADING = /^\s{0,3}(?:#{1,6}\s*|\d+[.)]\s*)?(?:\*\*|__)?\[(CRITICAL|HIGH|MEDIUM|LOW)\](?:\*\*|__)?\s*[:–—-]?\s*(.+?)\s*$/i
const FIELD = /^\s*(?:[-*]\s+)?(?:\*\*|__)?(Where|Why|Fix)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s?(.*)$/i
const LINES = /\blines?\s+(\d+)(?:\s*(?:-|–|—|to|and)\s*(\d+))?/i
const NO_FINDINGS = /\bno findings\b/i

type Field = 'where' | 'why' | 'fix'

interface Block {
  severity: Severity
  title: string
  start: number
  end: number
  fields: Record<Field, string[]>
}

export interface ParsedLane {
  findings: Finding[]
  /** The lane wrote something, but nothing in it followed the format. */
  unparsed: boolean
}

export function parseLineRange(where: string): LineRange | null {
  const match = LINES.exec(where)
  if (!match) return null
  const first = Number(match[1])
  const second = match[2] === undefined ? first : Number(match[2])
  if (first < 1 || second < 1) return null
  return { start: Math.min(first, second), end: Math.max(first, second) }
}

function cleanTitle(raw: string): string {
  return raw.replace(/[\s*_#]+$/, '').trim()
}

function uniqueByKey(citations: Citation[]): Citation[] {
  const seen = new Set<string>()
  return citations.filter((citation) => {
    if (seen.has(citation.key)) return false
    seen.add(citation.key)
    return true
  })
}

function readBlocks(text: string): Block[] {
  const blocks: Block[] = []
  let current: Block | undefined
  let field: Field | undefined
  let inFence = false
  let offset = 0

  for (const line of text.split('\n')) {
    const lineStart = offset
    offset += line.length + 1
    const isFence = line.trimStart().startsWith('```')

    if (!inFence && !isFence) {
      const heading = HEADING.exec(line)
      if (heading) {
        if (current) current.end = lineStart
        current = {
          severity: heading[1].toLowerCase() as Severity,
          title: cleanTitle(heading[2]),
          start: lineStart,
          end: text.length,
          fields: { where: [], why: [], fix: [] },
        }
        blocks.push(current)
        field = undefined
        continue
      }
      const labeled = current ? FIELD.exec(line) : null
      if (current && labeled) {
        field = labeled[1].toLowerCase() as Field
        current.fields[field].push(labeled[2])
        continue
      }
    }

    if (isFence) inFence = !inFence
    if (current && field) current.fields[field].push(line)
  }
  return blocks
}

/** Turns a lane's review text into findings and attaches the citations that fall inside each one. */
export function parseFindings(lane: LaneId, text: string, citations: Citation[]): ParsedLane {
  const findings = readBlocks(text)
    .filter((block) => block.title !== '')
    .map((block): Finding => ({
      lane,
      severity: block.severity,
      title: block.title,
      lines: parseLineRange(block.fields.where.join(' ')),
      why: block.fields.why.join('\n').trim(),
      fix: block.fields.fix.join('\n').trim(),
      citations: uniqueByKey(
        citations.filter((citation) => citation.at > block.start && citation.at <= block.end),
      ),
    }))
  return {
    findings,
    unparsed: findings.length === 0 && text.trim() !== '' && !NO_FINDINGS.test(text),
  }
}
