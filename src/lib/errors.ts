/**
 * Standard API error shape (plan §8):
 *   { "error": { "code", "message", "fields?", "request_id" } }
 * Error codes come from docs/financial-rules.md §11 plus the common codes
 * (UNAUTHENTICATED, FORBIDDEN, VALIDATION_FAILED, RATE_LIMITED, NOT_FOUND).
 */

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    fields?: Record<string, string>;
    request_id: string;
  };
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly fields?: Record<string, string>;
  /** Extra response headers (e.g. Retry-After on 429 RATE_LIMITED). */
  readonly headers?: Record<string, string>;

  constructor(
    code: string,
    message: string,
    status = 400,
    fields?: Record<string, string>,
    headers?: Record<string, string>,
  ) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.fields = fields;
    this.headers = headers;
  }

  toBody(request_id: string): ApiErrorBody {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.fields ? { fields: this.fields } : {}),
        request_id,
      },
    };
  }
}

export function errorBody(
  code: string,
  message: string,
  request_id: string,
  fields?: Record<string, string>,
): ApiErrorBody {
  return {
    error: {
      code,
      message,
      ...(fields ? { fields } : {}),
      request_id,
    },
  };
}
