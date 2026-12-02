import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Api, Model } from '@earendil-works/pi-ai'
import {
  createAgentSession,
  DefaultResourceLoader,
  getAgentDir,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent'
import type { EngineStatus } from '../../shared/types.ts'

export interface PiRuntime {
  agentDir: string
  modelRuntime: ModelRuntime
  model: Model<Api>
}

export interface Engine {
  status: EngineStatus
  pi?: PiRuntime
}

const NO_KEY =
  'No model credentials found. Set ANTHROPIC_API_KEY (or another Pi provider key) and restart to run the Pi agent.'

/**
 * Pi keeps logins and custom models in its agent directory. Reuse it when the
 * user has one. Otherwise work in a temp directory, because creating a model
 * runtime writes auth.json there and this app should not create ~/.pi.
 */
export async function resolveAgentDir(): Promise<string> {
  const userDir = getAgentDir()
  if (existsSync(userDir)) return userDir
  const scratch = join(tmpdir(), 'pi-session-coach', 'agent')
  await mkdir(scratch, { recursive: true })
  return scratch
}

export function coachSettings(agentDir: string): SettingsManager {
  const saved = SettingsManager.create(tmpdir(), agentDir)
  return SettingsManager.inMemory({
    defaultProvider: saved.getDefaultProvider(),
    defaultModel: saved.getDefaultModel(),
  })
}

export function bareResourceLoader(cwd: string, agentDir: string, systemPrompt?: string): DefaultResourceLoader {
  return new DefaultResourceLoader({
    cwd,
    agentDir,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    systemPrompt,
  })
}

/** Asks Pi which model it would start with, the same way `pi` does on launch. */
async function piDefaultModel(agentDir: string, modelRuntime: ModelRuntime): Promise<Model<Api> | undefined> {
  const cwd = tmpdir()
  const resourceLoader = bareResourceLoader(cwd, agentDir)
  await resourceLoader.reload()
  const { session } = await createAgentSession({
    cwd,
    agentDir,
    modelRuntime,
    resourceLoader,
    sessionManager: SessionManager.inMemory(cwd),
    settingsManager: coachSettings(agentDir),
    noTools: 'all',
  })
  const model = session.model
  session.dispose()
  return model
}

export async function resolveEngine(env: Record<string, string | undefined> = process.env): Promise<Engine> {
  if (env.PI_COACH_OFFLINE && env.PI_COACH_OFFLINE !== '0') {
    return { status: { mode: 'heuristic', reason: 'PI_COACH_OFFLINE is set.' } }
  }
  try {
    const agentDir = await resolveAgentDir()
    const modelRuntime = await ModelRuntime.create({
      authPath: join(agentDir, 'auth.json'),
      modelsPath: join(agentDir, 'models.json'),
    })
    const available = await modelRuntime.getAvailable()
    if (available.length === 0) return { status: { mode: 'heuristic', reason: NO_KEY } }

    let model: Model<Api> | undefined
    const wanted = env.PI_COACH_MODEL?.trim()
    if (wanted) {
      const slash = wanted.indexOf('/')
      model = available.find((candidate) => candidate.provider === wanted.slice(0, slash) && candidate.id === wanted.slice(slash + 1))
      if (!model) {
        return {
          status: {
            mode: 'heuristic',
            reason: `PI_COACH_MODEL=${wanted} is not a model Pi has credentials for. Use the form provider/model-id, for example ${available[0].provider}/${available[0].id}.`,
          },
        }
      }
    } else {
      model = await piDefaultModel(agentDir, modelRuntime)
      if (!model) return { status: { mode: 'heuristic', reason: NO_KEY } }
    }
    return {
      status: { mode: 'pi', model: `${model.provider}/${model.id}` },
      pi: { agentDir, modelRuntime, model },
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { status: { mode: 'heuristic', reason: `Could not start the Pi SDK: ${message}` } }
  }
}
