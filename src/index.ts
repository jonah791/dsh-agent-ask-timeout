/**
 * dsh-agent-ask-timeout: put a deadline on the host's `user-questions/request`
 * waterfall, so an unanswered `ask_user_question` ends with an error the agent
 * can act on instead of blocking the session indefinitely.
 *
 * The plugin never answers for the human: it only races the downstream answer
 * against a timer and always delegates through `next()`. Invariants, acceptance
 * criteria, and known limitations live in `docs/semantic.md`.
 *
 * @module dsh-agent-ask-timeout
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { AskTimeoutError, raceWithTimeout } from './race.ts'

/** Fields this plugin reads from one waterfall event. */
interface AskRequestLike {
  questions: readonly unknown[]
  agent?: unknown
  signal?: AbortSignal
}

/** Continuation the host hands to a waterfall listener. */
type NextLike = () => Promise<unknown>

/**
 * Local declaration of the slice of host contract this plugin depends on.
 *
 * The host declares `user-questions/request` by declaration merging inside its
 * own package; importing that package here would couple this plugin to a host
 * internal and break recomposition. Declaring the consumed surface locally
 * keeps the dependency one-directional: only the fields above are read, and the
 * answer is passed through as an opaque value.
 */
declare module '@deepseek-ai/cordis' {
  interface Events {
    /** Waterfall that asks a human a question and resolves with their answer. */
    'user-questions/request': (request: AskRequestLike, next: NextLike) => Promise<unknown>
  }
}

export const name = 'agent-ask-timeout'
export const inject = [] as const

/** Plugin configuration. */
export interface Config {
  /** Master switch; `false` leaves the host waterfall untouched. */
  enabled: boolean
  /** Milliseconds to await a human answer; non-positive disables the deadline. */
  timeoutMs: number
}

export const Config = z.object({
  enabled: z.boolean().default(true),
  timeoutMs: z.number().default(300_000),
})

export function apply(ctx: Context, config: Config): void {
  if (!config.enabled) return
  if (!(config.timeoutMs > 0)) return
  const logger = ctx.logger('dsh-agent-ask-timeout')
  ctx.on('user-questions/request', (request, next) => {
    const started = Date.now()
    return raceWithTimeout(Promise.resolve(next()), config.timeoutMs, () => {
      logger.warn(
        `ask 超时未获回答，放行 agent 继续：等待 ${Date.now() - started}ms`
        + `（上限 ${config.timeoutMs}ms），题数 ${request.questions.length}`,
      )
      return new AskTimeoutError(config.timeoutMs)
    })
  })
}
