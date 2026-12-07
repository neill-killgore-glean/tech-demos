import type { LaneEngine } from '@shared/types'

export interface EngineCopy {
  label: string
  /** What produces the lane's answer, as it would appear in code or in a sentence. */
  via: string
}

export const ENGINES: Record<LaneEngine, EngineCopy> = {
  agent: { label: 'Glean Agent', via: 'glean.agents.createRunStream' },
  chat: { label: 'Glean Chat', via: 'glean.client.chat.createStream' },
  replay: { label: 'Sample Replay', via: 'Bundled recording, not a live answer' },
}
