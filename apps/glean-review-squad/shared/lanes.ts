import type { LaneId } from './types.ts'

export interface LaneCopy {
  title: string
  short: string
  grounding: string
}

export const LANES: Record<LaneId, LaneCopy> = {
  security: {
    title: 'Security Reviewer',
    short: 'Security',
    grounding: 'Grounded in your security standards',
  },
  tests: {
    title: 'Test Analyzer',
    short: 'Tests',
    grounding: 'Grounded in your testing conventions',
  },
}
