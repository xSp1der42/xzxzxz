/** Оборачивает async-контроллер, чтобы ошибки попадали в centralized error handler. */
export const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
