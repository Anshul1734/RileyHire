import { createHash } from 'node:crypto';
import type { Params } from 'nestjs-pino';
import type { IncomingMessage } from 'node:http';
import type { Env } from '../../config/env.js';
import type { AuthedRequest } from '../auth/auth-user.js';

/** User ids are hashed in logs so a log line alone does not identify a person. */
export function hashUserId(userId: string, salt: string): string {
  return createHash('sha256').update(`${salt}:${userId}`).digest('hex').slice(0, 16);
}

/**
 * Structured JSON logs. Every request line carries the hashed user id and, when
 * the route has one, the session id; agent-event lines also carry the turn index.
 * Credentials, cookies and raw document text are never logged.
 */
export function pinoParams(env: Env): Params {
  return {
    pinoHttp: {
      level: env.LOG_LEVEL,
      transport: env.NODE_ENV === 'development' ? { target: 'pino-pretty', options: { singleLine: true } } : undefined,
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'res.headers["set-cookie"]',
          'req.body.password',
          'req.body.text',
        ],
        censor: '[redacted]',
      },
      autoLogging: { ignore: (req: IncomingMessage) => req.url === '/metrics' || req.url?.startsWith('/health') === true },
      customProps: (req: IncomingMessage) => {
        const r = req as AuthedRequest & { params?: Record<string, string>; body?: Record<string, unknown> };
        const props: Record<string, unknown> = {};
        if (r.user?.id) props.userHash = hashUserId(r.user.id, env.LOG_HASH_SALT);
        const sessionId = r.params?.id ?? (typeof r.body?.sessionId === 'string' ? r.body.sessionId : undefined);
        if (sessionId && r.url?.includes('session')) props.sessionId = sessionId;
        if (typeof r.body?.sessionId === 'string') props.sessionId = r.body.sessionId;
        return props;
      },
      serializers: {
        req: (req: { id: unknown; method: string; url: string }) => ({ id: req.id, method: req.method, url: req.url }),
      },
    },
  };
}
