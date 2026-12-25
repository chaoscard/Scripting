/**
 * Structured error types for E-Hentai / ExHentai API & HTML parsers.
 * Mirrors EhPanda's `AppError` cases with clear, actionable Chinese messages.
 */

export type EhErrorCode =
  | "network"
  | "timeout"
  | "cancelled"
  | "parseFailed"
  | "loginRequired"
  | "exHentaiDenied"
  | "ipBanned"
  | "imageLimitReached"
  | "notFound"
  | "expunged"
  | "copyrightClaim"
  | "cloudflareChallenge"
  | "loginCaptchaRequired"
  | "loginRejected"
  | "httpError"
  | "unknown"

export class EhApiError extends Error {
  readonly code: EhErrorCode
  readonly status?: number
  readonly detail?: string

  constructor(code: EhErrorCode, message: string, options?: { status?: number; detail?: string }) {
    super(message)
    this.name = "EhApiError"
    this.code = code
    this.status = options?.status
    this.detail = options?.detail
  }
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false
  const e = err as { name?: string; code?: number }
  return e.name === "AbortError" || e.code === 20
}

export function isEhApiError(err: unknown): err is EhApiError {
  return err instanceof EhApiError
}

export function formatEhError(err: unknown): string {
  if (err instanceof EhApiError) return err.message
  if (err instanceof Error && err.message) return err.message
  return "发生未知错误，请稍后重试"
}
