import { describe, expect, test } from 'bun:test'
import { applyPatch } from 'diff'
import { agentsMdPatch, mergeAgentsMd } from './agents-diff.ts'

const CURRENT = `# Tidepool

Ingest service.

## Commands
- \`bun run check\` runs the typecheck.

## Style
- No default exports.
`

describe('mergeAgentsMd', () => {
  test('adds lines under an existing heading and appends new sections', () => {
    const merged = mergeAgentsMd(CURRENT, [
      '## Commands\n- Use `bun test`, not `npm test`.\n- `bun run check` runs the typecheck.',
      '## Git\n- Never commit unless asked.',
    ])
    expect(merged).toBe(`# Tidepool

Ingest service.

## Commands
- \`bun run check\` runs the typecheck.
- Use \`bun test\`, not \`npm test\`.

## Style
- No default exports.

## Git
- Never commit unless asked.
`)
  })

  test('ignores headings inside code fences and starts an empty file cleanly', () => {
    const fenced = '# Notes\n\n```md\n## Git\n```\n'
    expect(mergeAgentsMd(fenced, ['## Git\n- Ask first.'])).toBe(`${fenced}\n## Git\n- Ask first.\n`)
    expect(mergeAgentsMd('', ['## Git\n- Ask first.'])).toBe('## Git\n- Ask first.\n')
  })
})

describe('agentsMdPatch', () => {
  test('applies back onto the original to give the merged file', () => {
    const merged = mergeAgentsMd(CURRENT, ['## Commands\n- Use `bun test`.', '## Git\n- Never commit unless asked.'])
    const patch = agentsMdPatch(CURRENT, merged)
    expect(patch.startsWith('diff --git a/AGENTS.md b/AGENTS.md\n--- a/AGENTS.md\n+++ b/AGENTS.md\n@@')).toBe(true)
    expect(applyPatch(CURRENT, patch)).toBe(merged)
  })

  test('text pasted without its final newline still gives a patch for the file on disk', () => {
    const pasted = CURRENT.trimEnd()
    const patch = agentsMdPatch(pasted, mergeAgentsMd(pasted, ['## Git\n- Ask first.']))
    expect(patch).not.toContain('No newline at end of file')
    expect(applyPatch(CURRENT, patch)).toBe(`${CURRENT}\n## Git\n- Ask first.\n`)
  })

  test('is empty when nothing changes and uses /dev/null for a new file', () => {
    expect(agentsMdPatch(CURRENT, CURRENT)).toBe('')
    const patch = agentsMdPatch('', '## Git\n- Ask first.\n')
    expect(patch).toContain('--- /dev/null\n+++ b/AGENTS.md\n@@ -0,0 +1,2 @@')
  })
})
