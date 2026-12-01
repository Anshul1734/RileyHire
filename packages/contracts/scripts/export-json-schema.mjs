// Exports the agent-facing zod schemas as JSON Schema so the Python agent's
// contract tests validate the exact payloads the API accepts.
// Run: npm run schema -w @vic/contracts   (CI checks the output is committed and current)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import * as c from '../dist/index.js';

const outDir = join(import.meta.dirname, '..', 'json-schema');
mkdirSync(outDir, { recursive: true });

const schemas = {
  'agent-event-batch': c.AgentEventBatchSchema,
  'retrieve-request': c.RetrieveRequestSchema,
  'retrieve-response': c.RetrieveResponseSchema,
  'next-question-request': c.NextQuestionRequestSchema,
  'next-question-response': c.NextQuestionResponseSchema,
  'session-context': c.SessionContextSchema,
  'put-state-request': c.PutStateRequestSchema,
  'dispatch-metadata': c.DispatchMetadataSchema,
};

for (const [name, schema] of Object.entries(schemas)) {
  // "input" describes what a producer (the agent) may send, defaults included as optional.
  const json = z.toJSONSchema(schema, { io: 'input', target: 'draft-2020-12' });
  writeFileSync(join(outDir, `${name}.json`), JSON.stringify(json, null, 2) + '\n');
}
console.log(`wrote ${Object.keys(schemas).length} schemas to ${outDir}`);
