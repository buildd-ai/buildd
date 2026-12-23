import { describe, expect, test } from 'bun:test';
import { findLiteralSecrets } from './check-mcp-secrets';

const server = (extra: object) => JSON.stringify({ mcpServers: { x: { type: 'http', url: 'https://example.test/mcp', ...extra } } });
const fake = 'a'.repeat(32);

describe('findLiteralSecrets', () => {
  test('flags literal headers and env values without returning them', () => {
    expect(findLiteralSecrets(server({ headers: { Authorization: `Bearer ${fake}` } }))).toEqual(['mcpServers.x.headers.Authorization']);
    expect(findLiteralSecrets(server({ headers: { 'x-api-key': fake } }))).toEqual(['mcpServers.x.headers.x-api-key']);
    expect(findLiteralSecrets(server({ env: { SERVICE_TOKEN: fake } }))).toEqual(['mcpServers.x.env.SERVICE_TOKEN']);
  });

  test('flags a key-shaped value wherever it sits', () => {
    expect(findLiteralSecrets(server({ args: ['--key', `bld_${fake}`] }))).toEqual(['mcpServers.x.args.1']);
  });

  test('accepts environment references', () => {
    expect(findLiteralSecrets(server({ headers: { Authorization: 'Bearer ${BUILDD_API_KEY}', 'x-api-key': '${KEY}' } }))).toEqual([]);
  });

  test('does not accept a literal fallback', () => {
    expect(findLiteralSecrets(server({ env: { API_KEY: `\${API_KEY:-${fake}}` } }))).toHaveLength(1);
  });
});
