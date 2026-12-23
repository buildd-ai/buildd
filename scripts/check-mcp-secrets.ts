#!/usr/bin/env bun
/**
 * Fail if a tracked MCP config holds a literal credential. Keys typed into .mcp.json and committed stay readable in
 * git history until revoked. A config may only name environment variables: `Bearer ${BUILDD_API_KEY}`.
 * Findings name the file and field, never the value.
 */
import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';

const CONFIG_FILE = /(^|\/)(\.?mcp(\.[\w-]+)?\.json)$/;
const SECRET_FIELD = /authorization|api[-_]?key|token|secret|password|cookie/i;
const KEY_SHAPE = /\b(bld_|dsp_|sk-|ghp_|gho_|github_pat_|AIza|xox[abp]-|napi_)[A-Za-z0-9_-]{16,}/;

/** True when nothing secret is left after removing ${VAR} references and an auth scheme word. */
const onlyReferences = (value: string) =>
  value.replace(/\$\{[A-Za-z_]\w*(:-)?\}/g, '').replace(/^\s*(Bearer|Basic|Token)\b/i, '').trim() === '';

export function findLiteralSecrets(json: string): string[] {
  const found: string[] = [];
  const walk = (node: unknown, path: string, name: string) => {
    if (typeof node === 'string') {
      if (KEY_SHAPE.test(node) || (SECRET_FIELD.test(name) && !onlyReferences(node))) found.push(path);
    } else if (node && typeof node === 'object') {
      for (const [key, child] of Object.entries(node)) walk(child, path ? `${path}.${key}` : key, key);
    }
  };
  walk(JSON.parse(json), '', '');
  return found;
}

if (import.meta.main) {
  const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter((f) => CONFIG_FILE.test(f));
  let failed = false;
  for (const file of files) {
    let fields: string[];
    try {
      fields = findLiteralSecrets(readFileSync(file, 'utf8'));
    } catch {
      console.error(`::error file=${file}::not valid JSON, cannot check it for keys`);
      failed = true;
      continue;
    }
    for (const field of fields) {
      console.error(`::error file=${file}::literal credential at ${field}; use \${ENV_VAR}, and revoke the committed key`);
      failed = true;
    }
  }
  if (failed) process.exit(1);
  console.log(`No literal credentials in ${files.length} tracked MCP config file(s).`);
}
