/** Keeps the head and tail of long text; errors and exit codes sit at the end of tool output. */
export function trimMiddle(text: string, max: number): string {
  if (text.length <= max) return text
  const head = Math.floor(max * 0.65)
  const tail = max - head
  return `${text.slice(0, head)}\n… [${text.length - max} characters trimmed] …\n${text.slice(-tail)}`
}

export function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`
}

interface ContentBlock {
  type: string
  text?: string
}

/** Text of a Pi message `content`, which is a string or an array of blocks. */
export function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return (content as ContentBlock[])
    .map((block) => {
      if (block.type === 'text') return block.text ?? ''
      if (block.type === 'image') return '[image]'
      return ''
    })
    .filter(Boolean)
    .join('\n')
}
