import { LANES } from '@shared/lanes'
import { type Finding, type LaneOutcome, type Report, type ReportItem, SEVERITIES } from '@shared/types'
import { TriangleAlert } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { formatCount, formatDuration, formatLines, plural } from '@/lib/format'
import { cn } from '@/lib/utils'
import { ENGINES } from './engines'
import { ReviewMarkdown } from './review-markdown'
import type { ReviewState } from './review-state'
import { SEVERITY_LABELS } from './severity'
import { SeverityBadge } from './severity-badge'
import { SourceList } from './source-list'
import { uniqueSources } from './sources'

function severitySummary(items: ReportItem[]): string {
  return SEVERITIES.map((severity) => ({
    severity,
    count: items.filter((item) => item.severity === severity).length,
  }))
    .filter(({ count }) => count > 0)
    .map(({ severity, count }) => `${formatCount(count)} ${SEVERITY_LABELS[severity].toLowerCase()}`)
    .join(', ')
}

function flaggedBy(item: ReportItem): string {
  const names = item.lanes.map((lane) => LANES[lane].title)
  return names.length > 1 ? `Flagged by both lanes: ${names.join(' and ')}` : `Flagged by ${names[0]}`
}

function WhyAndFix({ why, fix }: { why: string; fix: string }) {
  return (
    <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[2.5rem_minmax(0,1fr)]">
      <dt className="text-sm leading-6 font-medium text-muted-foreground">Why</dt>
      <dd className="min-w-0">
        <ReviewMarkdown text={why || 'The lane gave no reason.'} />
      </dd>
      <dt className="text-sm leading-6 font-medium text-muted-foreground">Fix</dt>
      <dd className="min-w-0">
        <ReviewMarkdown text={fix || 'The lane suggested no fix.'} />
      </dd>
    </dl>
  )
}

function AlsoFlagged({ finding }: { finding: Finding }) {
  return (
    <div className="space-y-2 border-l-2 pl-4">
      <p className="text-xs font-medium text-muted-foreground">
        {LANES[finding.lane].title} on the same lines
      </p>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <SeverityBadge severity={finding.severity} />
        <h4 className="min-w-0 text-sm font-medium">{finding.title}</h4>
      </div>
      <WhyAndFix why={finding.why} fix={finding.fix} />
    </div>
  )
}

function ReportEntry({ item }: { item: ReportItem }) {
  const sources = uniqueSources(item.citations)
  return (
    <li className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3 border-t py-5 first:border-t-0 first:pt-0 last:pb-0">
      <span className="pt-0.5 text-right font-mono text-sm text-muted-foreground tabular-nums">{item.rank}</span>
      <div className="min-w-0 space-y-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <SeverityBadge severity={item.severity} />
            <h3 className="min-w-0 text-base font-medium">{item.title}</h3>
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            {item.lines ? `${formatLines(item.lines)} · ` : ''}
            {flaggedBy(item)}
          </p>
        </div>
        <WhyAndFix why={item.why} fix={item.fix} />
        {item.also.map((finding) => (
          <AlsoFlagged key={`${finding.lane}:${finding.title}`} finding={finding} />
        ))}
        {sources.length > 0 ? (
          <div>
            <p className="mb-1 text-xs font-medium text-muted-foreground">
              {sources.some((source) => source.sample) ? 'Cited Sources (Sample Data)' : 'Cited Sources'}
            </p>
            <SourceList sources={sources} />
          </div>
        ) : null}
      </div>
    </li>
  )
}

/** Says, per lane, why the report may be missing that lane's findings. */
function LaneGaps({ lanes }: { lanes: LaneOutcome[] }) {
  const gaps = lanes.filter((lane) => lane.status === 'failed' || lane.unparsed)
  if (gaps.length === 0) return null
  return (
    <div className="space-y-2">
      {gaps.map((lane) => (
        <Alert key={lane.lane} variant={lane.status === 'failed' ? 'destructive' : 'default'}>
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>
            {lane.status === 'failed'
              ? `No Findings From ${LANES[lane.lane].title}`
              : `${LANES[lane.lane].title} Did Not Use the Findings Format`}
          </AlertTitle>
          <AlertDescription className="break-words">
            {lane.status === 'failed'
              ? 'The lane failed, so this report leaves it out. The reason is in the lane above.'
              : 'Its answer could not be split into findings, so this report leaves it out. Read the answer in the lane above.'}
          </AlertDescription>
        </Alert>
      ))}
    </div>
  )
}

interface StatRow {
  label: string
  value: (lane: LaneOutcome) => string
  numeric: boolean
}

const STAT_ROWS: StatRow[] = [
  { label: 'Engine', value: (lane) => ENGINES[lane.engine].label, numeric: false },
  { label: 'Status', value: (lane) => (lane.status === 'finished' ? 'Finished' : 'Failed'), numeric: false },
  { label: 'Duration', value: (lane) => formatDuration(lane.stats.durationMs), numeric: true },
  {
    label: 'First Text',
    value: (lane) => (lane.stats.firstTextMs === null ? 'None' : formatDuration(lane.stats.firstTextMs)),
    numeric: true,
  },
  { label: 'Messages', value: (lane) => formatCount(lane.stats.messages), numeric: true },
  { label: 'Findings', value: (lane) => formatCount(lane.findings), numeric: true },
  { label: 'Sources', value: (lane) => formatCount(lane.sources), numeric: true },
]

/** One column per lane, so the two can be compared row by row. */
function LaneStatsTable({ lanes }: { lanes: LaneOutcome[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Timing and message counts for each lane</caption>
        <thead className="bg-muted/50 text-xs text-muted-foreground">
          <tr>
            <td className="px-3 py-2" />
            {lanes.map((lane) => (
              <th key={lane.lane} scope="col" className="px-3 py-2 text-right font-medium whitespace-nowrap">
                {LANES[lane.lane].short}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {STAT_ROWS.map((row) => (
            <tr key={row.label} className="border-t">
              <th scope="row" className="px-3 py-2 font-normal whitespace-nowrap text-muted-foreground">
                {row.label}
              </th>
              {lanes.map((lane) => (
                <td
                  key={lane.lane}
                  className={cn('px-3 py-2 text-right whitespace-nowrap', row.numeric && 'tabular-nums')}
                >
                  {row.value(lane)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ReportBody({ report }: { report: Report }) {
  const shared = report.items.filter((item) => item.lanes.length > 1).length
  const everyLaneFailed = report.lanes.every((lane) => lane.status === 'failed')
  return (
    <div className="grid gap-x-10 gap-y-8 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="max-w-3xl min-w-0 space-y-6">
        <LaneGaps lanes={report.lanes} />
        {report.items.length > 0 ? (
          <ol role="list" className="list-none">
            {report.items.map((item) => (
              <ReportEntry key={item.rank} item={item} />
            ))}
          </ol>
        ) : null}
        {report.items.length === 0 && !everyLaneFailed ? (
          <p className="text-sm text-muted-foreground">No findings. Neither lane reported a problem in this snippet.</p>
        ) : null}
      </div>

      <aside aria-labelledby="lane-timing-heading" className="space-y-3 self-start xl:sticky xl:top-4">
        <h3 id="lane-timing-heading" className="text-sm font-semibold">
          Lane Timing
        </h3>
        <LaneStatsTable lanes={report.lanes} />
        <p className="text-sm text-muted-foreground tabular-nums">
          The lanes ran in parallel, and the last one ended after {formatDuration(report.wallMs)}. Their own times add
          up to {formatDuration(report.sequentialMs)}.
          {shared > 0
            ? ` ${plural(shared, 'finding')} came from both lanes and ${shared === 1 ? 'was' : 'were'} merged.`
            : ''}
        </p>
      </aside>
    </div>
  )
}

function reportStatus(state: ReviewState): string {
  switch (state.phase) {
    case 'idle':
      return 'The lead step ranks the findings from both lanes here once they finish.'
    case 'running':
      return 'Waiting for both lanes to finish…'
    case 'done': {
      const items = state.report?.items ?? []
      if (items.length > 0) return `${plural(items.length, 'finding')}, most severe first: ${severitySummary(items)}.`
      return state.report?.lanes.every((lane) => lane.status === 'failed')
        ? 'Both lanes failed, so there is nothing to rank.'
        : 'No findings to rank.'
    }
    case 'stopped':
      return 'The review was stopped, so there is no report. Run it again to get one.'
    case 'failed':
      return 'The review did not finish, so there is no report.'
    default: {
      const unknown: never = state.phase
      throw new Error(`Unknown review phase: ${String(unknown)}`)
    }
  }
}

export function ReportView({ state }: { state: ReviewState }) {
  return (
    <section aria-labelledby="report-heading" className="rounded-xl border bg-card">
      <header className="border-b px-4 py-3 sm:px-6">
        <h2 id="report-heading" className="text-sm font-semibold">
          Merged Report
        </h2>
        <p role="status" className="text-sm text-muted-foreground tabular-nums">
          {reportStatus(state)}
        </p>
      </header>
      {state.error ? (
        <div className="px-4 py-4 sm:px-6">
          <Alert variant="destructive">
            <TriangleAlert aria-hidden="true" />
            <AlertTitle>The Review Did Not Finish</AlertTitle>
            <AlertDescription className="break-words">{state.error}</AlertDescription>
          </Alert>
        </div>
      ) : null}
      {state.report ? (
        <div className="px-4 py-5 sm:px-6">
          <ReportBody report={state.report} />
        </div>
      ) : null}
    </section>
  )
}
