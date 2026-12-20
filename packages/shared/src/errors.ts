/**
 * Standard application error. `code` is a stable machine-readable identifier,
 * `message` is a sanitized human-readable explanation safe to show to users.
 * Never put secrets, stack traces or server paths into an AppError message.
 */
export class AppError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, status = 400, details?: Record<string, unknown>) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.details = details;
  }

  static notFound(what = "Resource"): AppError {
    return new AppError("not_found", `${what} not found.`, 404);
  }
  static forbidden(message = "You do not have permission to perform this action."): AppError {
    return new AppError("forbidden", message, 403);
  }
  static unauthorized(message = "Authentication required."): AppError {
    return new AppError("unauthorized", message, 401);
  }
  static conflict(message: string, code = "conflict"): AppError {
    return new AppError(code, message, 409);
  }
  static validation(message: string, details?: Record<string, unknown>): AppError {
    return new AppError("validation_error", message, 422, details);
  }
}

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError || (typeof e === "object" && e !== null && (e as { name?: string }).name === "AppError");
}

/** Shape of every error response returned by the API. */
export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    requestId?: string;
    details?: Record<string, unknown>;
  };
}
