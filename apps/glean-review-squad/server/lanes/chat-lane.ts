import { Glean, HTTPClient } from '@gleanwork/api-client'
import {
  type ChatMessageFragment,
  type ChatResponse,
  chatResponseFromJSON,
} from '@gleanwork/api-client/models/components'
import { Channel } from '../channel.ts'
import { describeGleanError } from './errors.ts'
import { callOptions, type GleanCallSettings } from './glean-call.ts'
import { sourceFromChatCitation } from './sources.ts'
import { type ChunkCitation, type LaneChunk, LaneError, type LaneRunner } from './types.ts'

export interface GleanCredentials {
  apiToken: string
  serverURL: string
}

function nonBlankLines(body: string): string[] {
  return body.split('\n').filter((line) => line.trim() !== '')
}

/**
 * A progress message as one plain line, for example "Reading: Secure Coding
 * Standard, Secrets Policy". The label arrives with markdown emphasis and the
 * documents being read arrive as structured results rather than text.
 */
function progressNote(fragments: ChatMessageFragment[]): string {
  const label = fragments.map((fragment) => fragment.text ?? '').join('')
  const titles = fragments
    .flatMap((fragment) => fragment.structuredResults ?? [])
    .flatMap((result) => result.document?.title ?? [])
  return `${label}${titles.join(', ')}`.replaceAll('**', '').trim()
}

/** Maps one line of the chat stream to a lane chunk. Each line carries new fragments to append. */
export function chunkFromChatResponse(response: ChatResponse): LaneChunk {
  let text = ''
  let status: string | undefined
  const citations: ChunkCitation[] = []

  for (const message of response.messages ?? []) {
    if (message.author === 'USER') continue
    const fragments = message.fragments ?? []
    const fragmentText = fragments.map((fragment) => fragment.text ?? '').join('')

    switch (message.messageType) {
      case 'UPDATE':
        status = progressNote(fragments) || status
        break
      case 'ERROR':
        throw new LaneError(`Glean chat reported an error. ${fragmentText.trim()}`.trim())
      case 'CONTENT':
      case undefined: {
        let inline = 0
        for (const fragment of fragments) {
          text += fragment.text ?? ''
          const source = fragment.citation && sourceFromChatCitation(fragment.citation)
          if (source) {
            citations.push({ source, offset: text.length })
            inline += 1
          }
        }
        // `message.citations` is deprecated in favor of inline fragments but still
        // populated. It is read only when a message has no inline citations, so a
        // source is not counted twice.
        if (inline === 0) {
          for (const citation of message.citations ?? []) {
            const source = sourceFromChatCitation(citation)
            if (source) citations.push({ source })
          }
        }
        break
      }
      default:
        // Control, debug, heading and tool messages carry no review text.
        break
    }
  }
  return { text, status, citations }
}

async function readLines(body: ReadableStream<Uint8Array> | null, onLine: (line: string) => void): Promise<void> {
  if (!body) return
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffered = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buffered += decoder.decode(value, { stream: true })
      const end = buffered.lastIndexOf('\n')
      if (end === -1) continue
      nonBlankLines(buffered.slice(0, end)).forEach(onLine)
      buffered = buffered.slice(end + 1)
    }
    nonBlankLines(buffered).forEach(onLine)
  } catch {
    // The SDK reads the same response and reports the failure through its promise.
  }
}

/**
 * A lane backed by Glean chat, through `glean.client.chat.createStream`.
 *
 * In SDK 0.21.2 that method resolves to the whole newline-delimited body as one
 * string, after the turn has ended. To show the lane while it is still being
 * written, a response hook on this call's own HTTP client reads a clone of the
 * same response line by line. The method's return value stays authoritative:
 * when it resolves, any line the hook has not delivered yet is taken from it.
 */
export function chatLane(credentials: GleanCredentials, settings: GleanCallSettings = {}): LaneRunner {
  return {
    engine: 'chat',
    async *run(prompt, signal) {
      const lines = new Channel<string>()
      let delivered = 0
      let live = true

      const httpClient = new HTTPClient()
      httpClient.addHook('response', (response) => {
        if (!response.ok) return
        void readLines(response.clone().body, (line) => {
          if (!live) return
          delivered += 1
          lines.push(line)
        })
      })
      const glean = new Glean({ ...credentials, httpClient })

      glean.client.chat
        .createStream(
          {
            messages: [{ author: 'USER', messageType: 'CONTENT', fragments: [{ text: prompt }] }],
            saveChat: false,
            stream: true,
          },
          undefined,
          callOptions(settings, signal),
        )
        .then(
          (body) => {
            live = false
            for (const line of nonBlankLines(body).slice(delivered)) lines.push(line)
            lines.close()
          },
          (error: unknown) => {
            live = false
            lines.fail(describeGleanError(error, 'Glean chat'))
          },
        )

      for await (const line of lines) {
        const parsed = chatResponseFromJSON(line)
        if (!parsed.ok) {
          throw new LaneError('Glean chat sent a line that is not a chat response, so the review was cut short.')
        }
        yield chunkFromChatResponse(parsed.value)
      }
    },
  }
}
