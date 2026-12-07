import { Glean } from '@gleanwork/api-client'
import { type AppConfig, LANE_IDS, type LaneId } from '../shared/types.ts'
import { agentLane } from './lanes/agent-lane.ts'
import { chatLane } from './lanes/chat-lane.ts'
import { RECORDINGS } from './lanes/recording.ts'
import { replayLane } from './lanes/replay-lane.ts'
import type { LaneRunner } from './lanes/types.ts'

type Env = Record<string, string | undefined>

const AGENT_ID_VARIABLES: Record<LaneId, string> = {
  security: 'GLEAN_SECURITY_AGENT_ID',
  tests: 'GLEAN_TESTS_AGENT_ID',
}

export interface Setup {
  /** What the browser may know. Never holds the token. */
  config: AppConfig
  lanes: Record<LaneId, LaneRunner>
}

function replay(reason: string): Setup {
  return {
    config: {
      mode: 'replay',
      lanes: LANE_IDS.map((id) => ({ id, engine: 'replay' })),
      replayReason: reason,
    },
    lanes: { security: replayLane(RECORDINGS.security), tests: replayLane(RECORDINGS.tests) },
  }
}

function parseServerUrl(value: string): URL | null {
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`)
    return url.hostname ? url : null
  } catch {
    return null
  }
}

/**
 * Decides, from the environment, how each lane runs: a Glean agent when its id
 * is set, Glean chat when only the credentials are, and the recording when the
 * credentials are missing.
 */
export function resolveSetup(env: Env): Setup {
  const apiToken = env.GLEAN_API_TOKEN?.trim()
  const serverUrlValue = env.GLEAN_SERVER_URL?.trim()

  const missing = [
    apiToken ? null : 'GLEAN_API_TOKEN',
    serverUrlValue ? null : 'GLEAN_SERVER_URL',
  ].filter((name) => name !== null)
  if (!apiToken || !serverUrlValue) {
    return replay(`${missing.join(' and ')} ${missing.length === 1 ? 'is' : 'are'} not set`)
  }

  const serverUrl = parseServerUrl(serverUrlValue)
  if (!serverUrl) return replay('GLEAN_SERVER_URL is not a valid URL')

  const credentials = { apiToken, serverURL: serverUrl.origin }
  const settings = { actAs: env.GLEAN_ACT_AS?.trim() || undefined }
  const glean = new Glean(credentials)
  const runner = (lane: LaneId): LaneRunner => {
    const agentId = env[AGENT_ID_VARIABLES[lane]]?.trim()
    return agentId ? agentLane(glean, agentId, settings) : chatLane(credentials, settings)
  }
  const lanes = { security: runner('security'), tests: runner('tests') }

  return {
    config: {
      mode: 'glean',
      lanes: LANE_IDS.map((id) => ({ id, engine: lanes[id].engine })),
      gleanHost: serverUrl.host,
    },
    lanes,
  }
}
