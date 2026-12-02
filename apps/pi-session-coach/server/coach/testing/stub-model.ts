/**
 * A scripted OpenAI-compatible chat endpoint, so the Pi agent path can run in
 * tests without a model key. Each request gets the next scripted step.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export type StubStep = { tool: { name: string; args: unknown } } | { text: string } | { status: number; error: string }

interface ChatRequest {
  model?: string
  messages?: { role: string; content?: unknown; tool_call_id?: string }[]
  tools?: { function?: { name?: string } }[]
}

export function startStubModel(steps: StubStep[]) {
  let served = 0
  const requests: ChatRequest[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const body = (await request.json().catch(() => ({}))) as ChatRequest
      requests.push(body)
      const step = steps[Math.min(served, steps.length - 1)]
      served++
      if ('status' in step) {
        return Response.json({ error: { message: step.error, type: 'invalid_request_error' } }, { status: step.status })
      }
      const base = { id: `chatcmpl-${served}`, object: 'chat.completion.chunk', created: 1, model: body.model }
      const delta =
        'tool' in step
          ? {
              role: 'assistant',
              content: null,
              tool_calls: [
                {
                  index: 0,
                  id: `call_${served}`,
                  type: 'function',
                  function: { name: step.tool.name, arguments: JSON.stringify(step.tool.args) },
                },
              ],
            }
          : { role: 'assistant', content: step.text }
      const chunks = [
        { ...base, choices: [{ index: 0, delta, finish_reason: null }] },
        { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'tool' in step ? 'tool_calls' : 'stop' }] },
        { ...base, choices: [], usage: { prompt_tokens: 1200, completion_tokens: 40, total_tokens: 1240 } },
      ]
      const sse = `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('')}data: [DONE]\n\n`
      return new Response(sse, { headers: { 'content-type': 'text/event-stream' } })
    },
  })
  return { server, requests, url: `http://127.0.0.1:${server.port}/v1` }
}

/** Writes a Pi `models.json` that registers the stub as provider `stub`. */
export async function writeStubAgentDir(agentDir: string, baseUrl: string): Promise<void> {
  await mkdir(agentDir, { recursive: true })
  const models = {
    providers: {
      stub: {
        baseUrl,
        api: 'openai-completions',
        apiKey: 'sk-stub',
        models: [{ id: 'stub-model', cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 } }],
      },
    },
  }
  await writeFile(join(agentDir, 'models.json'), JSON.stringify(models))
}
