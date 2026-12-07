import type { LaneEngine } from '@shared/types'

export interface EngineCopy {
  label: string
  /** What produces the lane's answer: an SDK method, or a plain description. */
  via: string
  viaIsCode: boolean
}

export const ENGINES: Record<LaneEngine, EngineCopy> = {
  agent: { label: 'Glean Agent', via: 'glean.agents.createRunStream', viaIsCode: true },
  chat: { label: 'Glean Chat', via: 'glean.client.chat.createStream', viaIsCode: true },
  replay: { label: 'Sample Replay', via: 'Bundled recording, not a live answer', viaIsCode: false },
}
