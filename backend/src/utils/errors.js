export class AppError extends Error {
  constructor(status, message, code, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (msg = 'Invalid request') => new AppError(400, msg, 'BAD_REQUEST');
export const unauthorized = (msg = 'Authentication required') => new AppError(401, msg, 'UNAUTHORIZED');
export const conflict = (msg = 'The requested operation conflicts with the current state', details) =>
  new AppError(409, msg, 'CONFLICT', details);
export const notFound = (msg = 'Not found') => new AppError(404, msg, 'NOT_FOUND');

/** Wrap async route handlers so rejections reach the error middleware. */
export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
