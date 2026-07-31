import { zodToJsonSchema } from 'zod-to-json-schema';
import type { ZodTypeAny } from 'zod';

/**
 * Zod schema -> JSON Schema for the OpenAPI document.
 *
 * The same Zod object validates the request at runtime AND documents it, so the
 * docs cannot drift from the implementation.
 */
export function jsonSchema(schema: ZodTypeAny): Record<string, unknown> {
  const generated = zodToJsonSchema(schema, {
    $refStrategy: 'none',
    // Draft-7, NOT the `openApi3` target: that target emits the draft-4 form
    // `exclusiveMinimum: true`, which Fastify's Ajv (draft 2020-12) rejects at
    // route registration. @fastify/swagger downconverts draft-7 for the docs.
    target: 'jsonSchema7',
  }) as Record<string, unknown>;

  // `$schema` is meaningful to Ajv but noise inside an OpenAPI document.
  delete generated.$schema;
  // A root-level `default` (from a Zod `.default({})` on the whole object) is
  // ignored by JSON Schema and rejected outright by Ajv strict mode.
  delete generated.default;
  return generated;
}

export const OPENAPI_INFO = {
  title: 'Filmo AI API',
  description: [
    'REST API for the Filmo AI dubbing platform.',
    '',
    'Authentication: session cookie `filmo_session`, or `Authorization: Bearer <session token>`.',
    'Internal services (worker, Telegram bot) authenticate with `x-internal-token`.',
    '',
    'Errors always use the envelope `{ "error": { "code", "message", "details?", "requestId" } }`.',
    'Clients should switch on `code` and render their own localised message —',
    '`code` values are stable, `message` is a developer-facing English string.',
  ].join('\n'),
  version: '1.0.0',
} as const;

export const ERROR_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    error: {
      type: 'object',
      required: ['code', 'message'],
      properties: {
        code: { type: 'string', description: 'Stable machine-readable error code' },
        message: { type: 'string' },
        details: { type: 'object', additionalProperties: true },
        requestId: { type: 'string' },
      },
    },
  },
};
