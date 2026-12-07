import type { Glean } from '@gleanwork/api-client'
import type {
  PlatformAgentRunStreamEvent,
  PlatformMessageTextBlock,
} from '@gleanwork/api-client/models/components'
import { describeGleanError } from './errors.ts'
import { callOptions, type GleanCallSettings } from './glean-call.ts'
import { sourceFromAnnotation } from './sources.ts'
import { type ChunkCitation, type LaneChunk, LaneError, type LaneRunner } from './types.ts'

const ASSISTANT_ROLE = 'GLEAN_AI'

function chunkFromBlocks(blocks: PlatformMessageTextBlock[]): LaneChunk {
  let text = ''
  const citations: ChunkCitation[] = []
  for (const block of blocks) {
    const blockStart = text.length
    text += block.text
    for (const annotation of block.annotations ?? []) {
      // The SDK types do not say what `end_index` counts from. It is used only
      // when it fits inside this block; otherwise the citation sits at the
      // end of the chunk, which is where the cited text has just arrived.
      const end = annotation.end_index
      const offset =
        typeof end === 'number' && end >= 0 && end <= block.text.length ? blockStart + end : undefined
      for (const source of annotation.sources) {
        citations.push({ source: sourceFromAnnotation(source), offset })
      }
    }
  }
  return { text, citations }
}

/**
 * Maps the SDK's agent run events to lane chunks, one chunk per event. Each
 * `message` event is taken to carry new text to append. Live runs and the
 * replay recording both pass through here.
 */
export async function* chunksFromAgentEvents(
  events: AsyncIterable<PlatformAgentRunStreamEvent>,
): AsyncGenerator<LaneChunk> {
  for await (const event of events) {
    switch (event.event) {
      case 'message': {
        const blocks = event.data.messages
          .filter((message) => message.role === ASSISTANT_ROLE)
          .flatMap((message) => message.content ?? [])
        yield chunkFromBlocks(blocks)
        break
      }
      case 'run.failed': {
        const { title, detail } = event.data.error
        throw new LaneError(`Glean stopped the agent run. ${title}: ${detail}`)
      }
      default: {
        const unknown: never = event
        throw new Error(`Unknown agent run event: ${JSON.stringify(unknown)}`)
      }
    }
  }
}

/** A lane backed by a Glean agent, through `glean.agents.createRunStream`. */
export function agentLane(glean: Glean, agentId: string, settings: GleanCallSettings = {}): LaneRunner {
  return {
    engine: 'agent',
    async *run(prompt, signal) {
      try {
        const events = await glean.agents.createRunStream(
          { messages: [{ role: 'USER', content: [{ type: 'text', text: prompt }] }] },
          agentId,
          callOptions(settings, signal),
        )
        yield* chunksFromAgentEvents(events)
      } catch (error) {
        throw describeGleanError(error, `agent ${agentId}`)
      }
    },
  }
}
