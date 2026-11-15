/**
 * Application error carrying an API error code.
 *
 * docs/api.md fixes one error shape for every endpoint:
 *
 *     { "error": { "code": "ORDER_NOT_FOUND", "message": "Order not found" } }
 *
 * Handlers throw `AppError` and the error handler in `src/app.ts` converts it
 * to that body with `statusCode`. Use the documented codes (VALIDATION_ERROR,
 * UNAUTHORIZED, FORBIDDEN, NOT_FOUND, CONFLICT, ...) so clients can branch on
 * `code` instead of parsing `message`.
 */
export class AppError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = "AppError";
  }
}

/** Map a 4xx status Fastify produced on its own (bad JSON body, ...) to a code. */
export function codeForStatus(status: number): string {
  switch (status) {
    case 400:
      return "VALIDATION_ERROR";
    case 401:
      return "UNAUTHORIZED";
    case 403:
      return "FORBIDDEN";
    case 404:
      return "NOT_FOUND";
    case 409:
      return "CONFLICT";
    default:
      return "REQUEST_ERROR";
  }
}
