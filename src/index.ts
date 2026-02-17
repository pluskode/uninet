/**
 * uninet — HTTP, WebSocket, and SSE server for Node.js.
 * Server only; no client dependency. Use uninet-client for client.
 */

export { createServer } from "./core/server.js";
export { createRequestContext, createResponseContext } from "./core/context.js";
export { runMiddleware } from "./core/middleware.js";
export { Router } from "./core/router.js";
export {
  HttpError,
  isHttpError,
  createError,
  formatError,
} from "./core/errors.js";
export { createSseStream } from "./sse/sse.js";
export { createWsNamespace } from "./ws/ws-server.js";
export { bodyParser } from "./core/body-parser.js";
export { cookieParser } from "./core/cookie-parser.js";
export { cors, type CorsOptions } from "./core/cors.js";
export { bodyValidator, type ParseSchema } from "./core/body-validator.js";
export { queryValidator } from "./core/query-validator.js";
export { createUpload, type CreateUploadOptions, type UploadField } from "./upload/create-upload.js";
export { createWsFileReceiver } from "./upload/ws-file-handler.js";
export { rateLimit, type RateLimitOptions, type RateLimitPathConfig } from "./core/rate-limit.js";
export { accessLog, type AccessLogOptions } from "./core/access-log.js";
export { securityHeaders, type SecurityHeadersOptions } from "./core/security-headers.js";
export { requestId, type RequestIdOptions } from "./core/request-id.js";
export { health, type HealthOptions } from "./core/health.js";
export { gracefulShutdown, type GracefulShutdownOptions } from "./core/graceful-shutdown.js";
export { createStatic, type StaticFilesOptions } from "./core/static-files.js";
export { compress, type CompressOptions } from "./core/compress.js";
export { getStickyKey } from "./core/sticky.js";
export { structuredLog, type StructuredLogOptions, type StructuredLogPayload } from "./core/structured-log.js";
export { createTestClient } from "./core/test-client.js";
export { streamToFile } from "./core/stream-to-file.js";
export { createLogoutHandler, type CreateLogoutHandlerOptions } from "./core/logout-handler.js";
export { io, DEFAULT_IO_PATH, setDefaultNamespace, fireConnection, dispatchMessage, fireDisconnect } from "./io/io.js";
export type { IoAPI, IoSocket, ReqWithSocketId } from "./io/io.js";

export type {
  RequestContext,
  ResponseContext,
  HttpHandler,
  HttpRouteOptions,
  PrefixRouter,
  Middleware,
  WsAdapter,
  WsAdapterMessage,
  WsRouteOptions,
  WsHandlers,
  WsSocket,
  WsSocketExtended,
  WsNamespace,
  WsEmit,
  WsEmitOptions,
  WsPacket,
  CookieOptions,
  SseStream,
  SseEvent,
  SseStreamFactory,
  CreateServerOptions,
  App,
  QueryRecord,
  ParamsRecord,
  RouterListRoutes,
} from "./types.js";
