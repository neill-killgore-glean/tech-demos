import { SEVERITIES, type Severity } from '@shared/types'
import { Children, type ComponentProps, type ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import { cn } from '@/lib/utils'
import { SeverityBadge } from './severity-badge'

const SEVERITY_TAG = new RegExp(`^\\[(${SEVERITIES.join('|')})\\]\\s*`, 'i')

/** Turns the `[HIGH]` tag at the start of a finding's heading into a badge. */
function FindingHeading({ children }: { children?: ReactNode }) {
  const [first, ...rest] = Children.toArray(children)
  const tag = typeof first === 'string' ? SEVERITY_TAG.exec(first) : null
  if (typeof first !== 'string' || !tag) {
    return <h3 className="mt-5 text-sm font-semibold first:mt-0">{children}</h3>
  }
  return (
    <h3 className="mt-5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold first:mt-0">
      <SeverityBadge severity={tag[1].toLowerCase() as Severity} />
      <span className="min-w-0">
        {first.slice(tag[0].length)}
        {rest}
      </span>
    </h3>
  )
}

function ExternalLink({ href, children }: ComponentProps<'a'>) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className="rounded-sm underline underline-offset-3 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      {children}
    </a>
  )
}

const COMPONENTS: Components = {
  h1: FindingHeading,
  h2: FindingHeading,
  h3: FindingHeading,
  h4: ({ children }) => <h4 className="mt-4 text-sm font-medium">{children}</h4>,
  // The findings format puts Where, Why and Fix on consecutive lines of one paragraph.
  p: ({ children }) => <p className="mt-2 whitespace-pre-line first:mt-0">{children}</p>,
  strong: ({ children }) => <strong className="font-medium text-foreground">{children}</strong>,
  ul: ({ children }) => <ul className="mt-2 list-disc space-y-1 pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="mt-2 list-decimal space-y-1 pl-5">{children}</ol>,
  a: ExternalLink,
  pre: ({ children }) => (
    <pre
      translate="no"
      className="mt-2 overflow-x-auto rounded-md border bg-muted/60 p-2.5 font-mono text-xs leading-5 first:mt-0 [&_code]:bg-transparent [&_code]:p-0"
    >
      {children}
    </pre>
  ),
  code: ({ children }) => (
    <code translate="no" className="rounded-sm bg-muted px-1 py-0.5 font-mono text-[0.85em] break-words">
      {children}
    </code>
  ),
}

/** Renders text from a lane. `react-markdown` drops raw HTML and unsafe link targets. */
export function ReviewMarkdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn('min-w-0 text-sm leading-6 break-words text-foreground/90', className)}>
      <Markdown components={COMPONENTS}>{text}</Markdown>
    </div>
  )
}
