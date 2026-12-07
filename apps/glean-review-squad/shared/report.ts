import { parseFindings } from './findings.ts'
import {
  type Citation,
  type Finding,
  LANE_IDS,
  type LaneEngine,
  type LaneId,
  type LaneOutcome,
  type LaneStats,
  type LineRange,
  type Report,
  type ReportItem,
  SEVERITIES,
} from './types.ts'

/** What a lane produced, as the lead step receives it. */
export interface LaneResult {
  lane: LaneId
  engine: LaneEngine
  status: 'finished' | 'failed'
  error?: string
  text: string
  citations: Citation[]
  stats: LaneStats
}

/**
 * Two findings from different lanes are about the same code when their line
 * ranges mostly coincide. Half is the cutoff so that "line 16" and "lines 16-17"
 * merge, while a finding about a whole function does not swallow one about a
 * single line inside it.
 */
const SAME_LINES_OVERLAP = 0.5

function severityRank(finding: { severity: Finding['severity'] }): number {
  return SEVERITIES.indexOf(finding.severity)
}

function firstLine(lines: LineRange | null): number {
  return lines ? lines.start : Number.POSITIVE_INFINITY
}

export function lineOverlap(a: LineRange | null, b: LineRange | null): number {
  if (!a || !b) return 0
  const shared = Math.min(a.end, b.end) - Math.max(a.start, b.start) + 1
  if (shared <= 0) return 0
  const union = a.end - a.start + 1 + (b.end - b.start + 1) - shared
  return shared / union
}

function unionCitations(groups: Citation[][]): Citation[] {
  const byKey = new Map<string, Citation>()
  for (const citation of groups.flat()) {
    if (!byKey.has(citation.key)) byKey.set(citation.key, citation)
  }
  return [...byKey.values()]
}

/**
 * Merges findings that point at the same lines from different lanes, then ranks:
 * severity first, then findings both lanes agree on, then position in the file.
 */
export function mergeFindings(findings: Finding[]): ReportItem[] {
  const ordered = findings
    .map((finding, index) => ({ finding, index }))
    .sort(
      (a, b) =>
        severityRank(a.finding) - severityRank(b.finding) ||
        firstLine(a.finding.lines) - firstLine(b.finding.lines) ||
        LANE_IDS.indexOf(a.finding.lane) - LANE_IDS.indexOf(b.finding.lane) ||
        a.index - b.index,
    )
    .map((entry) => entry.finding)

  const taken = new Set<Finding>()
  const items: Omit<ReportItem, 'rank'>[] = []

  for (const headline of ordered) {
    if (taken.has(headline)) continue
    taken.add(headline)

    const also: Finding[] = []
    for (const lane of LANE_IDS) {
      if (lane === headline.lane) continue
      let best: Finding | undefined
      let bestOverlap = 0
      for (const candidate of ordered) {
        if (candidate.lane !== lane || taken.has(candidate)) continue
        const overlap = lineOverlap(headline.lines, candidate.lines)
        if (overlap >= SAME_LINES_OVERLAP && overlap > bestOverlap) {
          best = candidate
          bestOverlap = overlap
        }
      }
      if (best) {
        taken.add(best)
        also.push(best)
      }
    }

    items.push({
      severity: headline.severity,
      title: headline.title,
      lines: headline.lines,
      why: headline.why,
      fix: headline.fix,
      citations: unionCitations([headline.citations, ...also.map((finding) => finding.citations)]),
      lanes: [headline.lane, ...also.map((finding) => finding.lane)],
      also,
    })
  }

  return items
    .map((item, index) => ({ item, index }))
    .sort(
      (a, b) =>
        severityRank(a.item) - severityRank(b.item) ||
        b.item.lanes.length - a.item.lanes.length ||
        firstLine(a.item.lines) - firstLine(b.item.lines) ||
        a.index - b.index,
    )
    .map(({ item }, index) => ({ ...item, rank: index + 1 }))
}

/**
 * The lead step. A failed lane contributes no findings, because its text may
 * stop in the middle of one.
 */
export function buildReport(results: LaneResult[], wallMs: number): Report {
  const findings: Finding[] = []
  const lanes: LaneOutcome[] = []

  for (const result of results) {
    const parsed =
      result.status === 'finished'
        ? parseFindings(result.lane, result.text, result.citations)
        : { findings: [], unparsed: false }
    findings.push(...parsed.findings)
    lanes.push({
      lane: result.lane,
      engine: result.engine,
      status: result.status,
      error: result.error,
      findings: parsed.findings.length,
      unparsed: parsed.unparsed,
      sources: new Set(result.citations.map((citation) => citation.key)).size,
      stats: result.stats,
    })
  }

  return {
    items: mergeFindings(findings),
    lanes,
    wallMs,
    sequentialMs: results.reduce((total, result) => total + result.stats.durationMs, 0),
  }
}
