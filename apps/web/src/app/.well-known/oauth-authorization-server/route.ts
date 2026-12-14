import { NextResponse } from 'next/server';
import { getIssuer, OAUTH_SCOPES } from '@/lib/oauth/config';
import { ACCOUNT_SCOPES_SUPPORTED } from '@/lib/oauth/account-consent';

export const dynamic = 'force-dynamic';

export async function GET() {
  const issuer = getIssuer();
  return NextResponse.json({
    issuer,
    authorization_endpoint: `${issuer}/api/oauth/authorize`,
    token_endpoint: `${issuer}/api/oauth/token`,
    registration_endpoint: `${issuer}/api/oauth/register`,
    // Without this an RFC 8414 client cannot discover the key set at all and
    // has to hardcode the path — which is doubly awkward here, because the
    // document does not sit at root `/.well-known/` where a client would
    // otherwise guess.
    jwks_uri: `${issuer}/api/.well-known/jwks.json`,
    logo_uri: `${issuer}/logo.png`,
    response_types_supported: ['code'],
    grant_types_supported: [
      'authorization_code',
      'refresh_token',
      // The assertion grant is a supported grant on this issuer; omitting it
      // told every client it was not.
      'urn:ietf:params:oauth:grant-type:jwt-bearer',
    ],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    // `mcp` for the per-workspace connection; read/write for the account-level
    // one. `buildd:act-as-person` is accepted but not advertised (account-consent.ts).
    scopes_supported: [...new Set<string>([...OAUTH_SCOPES, ...ACCOUNT_SCOPES_SUPPORTED])],
    // Client ID Metadata Documents (MCP authorization 2025-11-25): a client
    // may send an HTTPS URL as its client_id instead of registering. Claude
    // and Claude Code use this only when it is advertised together with
    // `none` above (lib/oauth/client-metadata-document.ts).
    client_id_metadata_document_supported: true,
    // RFC 9207: authorization responses carry `iss`, so a client that talks to
    // several authorization servers can reject a response from the wrong one.
    authorization_response_iss_parameter_supported: true,
  }, { headers: { 'Access-Control-Allow-Origin': '*' } });
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': '*',
    },
  });
}
