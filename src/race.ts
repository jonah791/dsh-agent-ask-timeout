/**
 * Deadline racing for the `user-questions/request` waterfall.
 *
 * Kept free of Cordis types so the timeout decision is testable offline: the
 * caller passes the downstream promise and the error to raise on expiry.
 *
 * @module dsh-agent-ask-timeout/race
 */

/** Raised when no human answer arrives within the configured deadline. */
export class AskTimeoutError extends Error {
  /** The deadline that expired, in milliseconds. */
  readonly timeoutMs: number

  constructor(timeoutMs: number) {
    super(
      `ask_user_question 等待 ${timeoutMs}ms 未获回答，已跳过（不是用户取消，也不是答案）`
      + '——请自行判断下一步或改用其他方式确认。',
    )
    this.name = 'AskTimeoutError'
    this.timeoutMs = timeoutMs
  }
}

/**
 * Resolve with `work`'s outcome, unless `timeoutMs` elapses first.
 *
 * A non-positive `timeoutMs` returns `work` untouched, so a disabled deadline
 * is indistinguishable from this module not being installed.
 *
 * @param work Downstream answer promise; never cancelled, only abandoned.
 * @param timeoutMs Deadline in milliseconds; non-positive disables it.
 * @param onTimeout Builds the error to reject with when the deadline expires.
 * @returns `work`'s value, or a rejection from `work` or from the deadline.
 */
export function raceWithTimeout<T>(
  work: Promise<T>,
  timeoutMs: number,
  onTimeout: () => Error,
): Promise<T> {
  if (!(timeoutMs > 0)) return work
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(onTimeout())
    }, timeoutMs)
    work.then(
      (value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}
