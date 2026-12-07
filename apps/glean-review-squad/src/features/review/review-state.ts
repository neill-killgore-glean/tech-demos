import {
  type Citation,
  LANE_IDS,
  type LaneEngine,
  type LaneId,
  type LaneStats,
  type Report,
  type ReviewEvent,
} from '@shared/types'

export type LanePhase = 'idle' | 'waiting' | 'streaming' | 'finished' | 'failed' | 'stopped'

export interface LaneView {
  engine: LaneEngine | null
  phase: LanePhase
  /** The latest progress note from the engine, if it sends any. */
  status: string
  text: string
  citations: Citation[]
  stats: LaneStats | null
  error: string | null
}

export interface ReviewState {
  phase: 'idle' | 'running' | 'done' | 'stopped' | 'failed'
  lanes: Record<LaneId, LaneView>
  report: Report | null
  error: string | null
}

export type ReviewAction =
  | { type: 'start' }
  | { type: 'event'; event: ReviewEvent }
  | { type: 'stop' }
  | { type: 'fail'; message: string }

const EMPTY_LANE: LaneView = {
  engine: null,
  phase: 'idle',
  status: '',
  text: '',
  citations: [],
  stats: null,
  error: null,
}

function everyLane(lane: LaneView): Record<LaneId, LaneView> {
  return { security: lane, tests: lane }
}

export const INITIAL_STATE: ReviewState = {
  phase: 'idle',
  lanes: everyLane(EMPTY_LANE),
  report: null,
  error: null,
}

function withLane(state: ReviewState, id: LaneId, change: (lane: LaneView) => LaneView): ReviewState {
  return { ...state, lanes: { ...state.lanes, [id]: change(state.lanes[id]) } }
}

/** Lanes that were still working when the run ended early are marked as stopped. */
function haltOpenLanes(lanes: Record<LaneId, LaneView>): Record<LaneId, LaneView> {
  const halted = { ...lanes }
  for (const id of LANE_IDS) {
    const lane = lanes[id]
    if (lane.phase === 'waiting' || lane.phase === 'streaming') halted[id] = { ...lane, phase: 'stopped' }
  }
  return halted
}

function applyEvent(state: ReviewState, event: ReviewEvent): ReviewState {
  switch (event.type) {
    case 'run.started': {
      const lanes = { ...state.lanes }
      for (const { id, engine } of event.lanes) lanes[id] = { ...lanes[id], engine }
      return { ...state, lanes }
    }
    case 'lane.status':
      return withLane(state, event.lane, (lane) => ({ ...lane, status: event.text }))
    case 'lane.text':
      return withLane(state, event.lane, (lane) => ({
        ...lane,
        phase: 'streaming',
        text: lane.text + event.text,
      }))
    case 'lane.citation':
      return withLane(state, event.lane, (lane) => ({
        ...lane,
        citations: [...lane.citations, event.citation],
      }))
    case 'lane.finished':
      return withLane(state, event.lane, (lane) => ({ ...lane, phase: 'finished', stats: event.stats }))
    case 'lane.failed':
      return withLane(state, event.lane, (lane) => ({
        ...lane,
        phase: 'failed',
        stats: event.stats,
        error: event.message,
      }))
    case 'report':
      return { ...state, phase: 'done', report: event.report }
    default: {
      const unknown: never = event
      throw new Error(`Unknown review event: ${JSON.stringify(unknown)}`)
    }
  }
}

export function reviewReducer(state: ReviewState, action: ReviewAction): ReviewState {
  switch (action.type) {
    case 'start':
      return { ...INITIAL_STATE, phase: 'running', lanes: everyLane({ ...EMPTY_LANE, phase: 'waiting' }) }
    case 'event':
      return applyEvent(state, action.event)
    case 'stop':
      return { ...state, phase: 'stopped', lanes: haltOpenLanes(state.lanes) }
    case 'fail':
      return { ...state, phase: 'failed', lanes: haltOpenLanes(state.lanes), error: action.message }
    default: {
      const unknown: never = action
      throw new Error(`Unknown review action: ${JSON.stringify(unknown)}`)
    }
  }
}
