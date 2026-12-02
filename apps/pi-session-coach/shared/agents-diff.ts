import { createTwoFilesPatch } from 'diff'

interface Heading {
  line: number
  level: number
  title: string
}

function headings(lines: string[]): Heading[] {
  const found: Heading[] = []
  let fenced = false
  lines.forEach((text, line) => {
    if (/^\s*(```|~~~)/.test(text)) fenced = !fenced
    const match = fenced ? null : /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(text)
    if (match) found.push({ line, level: match[1].length, title: match[2].toLowerCase() })
  })
  return found
}

/**
 * Adds one suggested block to AGENTS.md. A block is Markdown lines, usually
 * starting with a `## Heading`. When the file already has that heading the
 * new lines go at the end of its section; otherwise the block is appended.
 * Lines the section already contains are not added twice.
 */
function addBlock(lines: string[], block: string): string[] {
  const blockLines = block.trim().split('\n')
  const blockHeading = headings(blockLines.slice(0, 1))[0]
  const all = headings(lines)
  const existing = blockHeading && all.find((heading) => heading.title === blockHeading.title)

  if (!existing) {
    const body = [...lines]
    while (body.length > 0 && body[body.length - 1].trim() === '') body.pop()
    return body.length > 0 ? [...body, '', ...blockLines] : blockLines
  }

  const next = all.find((heading) => heading.line > existing.line && heading.level <= existing.level)
  let end = next ? next.line : lines.length
  while (end > existing.line + 1 && lines[end - 1].trim() === '') end--
  const present = new Set(lines.slice(existing.line, end).map((text) => text.trim()))
  const fresh = blockLines.slice(1).filter((text) => text.trim() !== '' && !present.has(text.trim()))
  return [...lines.slice(0, end), ...fresh, ...lines.slice(end)]
}

/**
 * Text pasted into a textarea usually lacks the final newline the file on disk
 * has, and a diff made against that would not apply. Treat it as present.
 */
function asFile(text: string): string {
  const normalized = text.replace(/\r\n/g, '\n')
  return normalized === '' || normalized.endsWith('\n') ? normalized : `${normalized}\n`
}

export function mergeAgentsMd(current: string, blocks: string[]): string {
  const normalized = asFile(current)
  let lines = normalized === '' ? [] : normalized.replace(/\n$/, '').split('\n')
  for (const block of blocks) {
    if (block.trim()) lines = addBlock(lines, block)
  }
  return lines.length > 0 ? `${lines.join('\n')}\n` : ''
}

/** A unified diff that `git apply` and `patch -p1` accept. Empty when nothing changes. */
export function agentsMdPatch(current: string, merged: string, path = 'AGENTS.md'): string {
  const before = asFile(current)
  if (before === merged) return ''
  const isNew = before === ''
  const patch = createTwoFilesPatch(isNew ? '/dev/null' : `a/${path}`, `b/${path}`, before, merged, '', '', {
    context: 3,
  })
  const body = patch.slice(patch.indexOf('--- '))
  const header = isNew ? `diff --git a/${path} b/${path}\nnew file mode 100644\n` : `diff --git a/${path} b/${path}\n`
  return header + body
}
