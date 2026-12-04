/**
 * Why the sky could not be shown, in words the reader has and words the
 * console has.
 *
 * The sky's own failures are not the API's: no server answered them with a
 * code (ADR 0030), they happen in the browser -- a renderer that cannot start,
 * a manifest that is not there. They used to be shown as their message, which
 * is the developer's English: "WebGL2 is not available", a shader's compile
 * log, "run `lyrid layout --tiles`" on a Russian screen to someone who has
 * never heard of a terminal. So a failure carries a code, the interface says
 * the code from `sky.failure.<code>` in the reader's language, and the
 * technical detail goes to the console for whoever runs the stand.
 */

/**
 * Every way the sky can fail, as the reader is told it.
 *
 * - `no-webgl2`: the browser has no WebGL 2, or has it turned off.
 * - `graphics`: WebGL 2 is there but would not build what the sky is drawn
 *   with -- a shader that did not compile or link, a buffer it would not give.
 * - `not-built`: this server has no sky to serve yet.
 * - `unreadable`: the server answered, and what it answered is not a sky.
 * - `unreachable`: the server did not answer -- the connection, or a stand
 *   restarting behind its proxy.
 * - `unknown`: anything else, which is a defect here rather than a state of
 *   the world, and still deserves a sentence instead of a stack trace.
 */
export const SKY_FAILURES = ['no-webgl2', 'graphics', 'not-built', 'unreadable', 'unreachable', 'unknown'] as const

export type SkyFailureCode = (typeof SKY_FAILURES)[number]

/** A failure of the sky: a code for the reader, the detail for the console. */
export class SkyFailure extends Error {
  override readonly name = 'SkyFailure'
  readonly code: SkyFailureCode

  /** `detail` is for the console: a shader's log, the address that failed. */
  constructor(code: SkyFailureCode, detail: string) {
    super(detail)
    this.code = code
  }
}

/** Any failure, as a sky failure: one this code raised keeps its code. */
export function skyFailureOf(cause: unknown): SkyFailure {
  if (cause instanceof SkyFailure) return cause
  return new SkyFailure('unknown', cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause))
}

/** The catalogue key a failure is said with. */
export function failureKey(code: SkyFailureCode): string {
  return `sky.failure.${code}`
}
