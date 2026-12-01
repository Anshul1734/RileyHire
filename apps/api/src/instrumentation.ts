/**
 * OpenTelemetry bootstrap. Loaded before the app with `node --import ./dist/instrumentation.js`
 * so ESM modules (express, pg, ioredis) are patched before they are first imported.
 * Disabled unless OTEL_EXPORTER_OTLP_ENDPOINT is set.
 */
import 'dotenv/config';
import { register } from 'node:module';

const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;

if (endpoint) {
  register('@opentelemetry/instrumentation/hook.mjs', import.meta.url);

  const { NodeSDK } = await import('@opentelemetry/sdk-node');
  const { OTLPTraceExporter } = await import('@opentelemetry/exporter-trace-otlp-http');
  const { getNodeAutoInstrumentations } = await import('@opentelemetry/auto-instrumentations-node');
  const { resourceFromAttributes } = await import('@opentelemetry/resources');
  const { ATTR_SERVICE_NAME } = await import('@opentelemetry/semantic-conventions');
  const { PrismaInstrumentation } = await import('@prisma/instrumentation');

  const role = process.env.APP_ROLE ?? 'all';
  const sdk = new NodeSDK({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: `${process.env.OTEL_SERVICE_NAME ?? 'vic-api'}${role === 'worker' ? '-worker' : ''}`,
    }),
    traceExporter: new OTLPTraceExporter({ url: `${endpoint.replace(/\/$/, '')}/v1/traces` }),
    instrumentations: [
      getNodeAutoInstrumentations({
        '@opentelemetry/instrumentation-fs': { enabled: false },
        '@opentelemetry/instrumentation-http': {
          ignoreIncomingRequestHook: (req) => req.url === '/metrics' || (req.url ?? '').startsWith('/health'),
        },
      }),
      new PrismaInstrumentation(),
    ],
  });
  sdk.start();

  const shutdown = () => void sdk.shutdown().catch(() => undefined);
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}
