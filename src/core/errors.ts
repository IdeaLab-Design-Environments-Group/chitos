/** App error types tagged by domain so callers can branch on kind */

export type ErrorDomain = "parse" | "pipeline" | "io" | "create";

export class AppError extends Error {
  readonly domain: ErrorDomain;
  readonly details?: unknown;

  constructor(domain: ErrorDomain, message: string, details?: unknown) {
    super(message);
    this.name = "AppError";
    this.domain = domain;
    this.details = details;
  }
}

/** Wrap any thrown value as an AppError. AppErrors pass through, others get the fallback domain. */
export function toAppError(err: unknown, fallbackDomain: ErrorDomain, prefix?: string): AppError {
  if (err instanceof AppError) return err;
  const message = err instanceof Error ? err.message : String(err);
  return new AppError(fallbackDomain, prefix ? `${prefix}: ${message}` : message, err);
}
