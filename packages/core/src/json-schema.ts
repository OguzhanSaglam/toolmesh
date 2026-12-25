import { Validator, type Schema } from '@cfworker/json-schema';
import safeRegex from 'safe-regex2';
import type { JsonObject } from './contracts.ts';

export const MAX_SCHEMA_BYTES = 64 * 1024;

function patternIsSafe(pattern: unknown): boolean {
  if (typeof pattern !== 'string' || pattern.length > 256) return false;
  try {
    new RegExp(pattern, 'u');
    return safeRegex(pattern);
  } catch {
    return false;
  }
}

export function sanitizeSchema(schema: JsonObject): JsonObject {
  if (JSON.stringify(schema).length > MAX_SCHEMA_BYTES) throw new Error('The tool schema exceeds the 64 KB limit.');
  const visit = (node: unknown, depth: number, isPropertyMap: boolean): unknown => {
    if (depth > 60) throw new Error('The tool schema is nested too deeply.');
    if (Array.isArray(node)) return node.map((item) => visit(item, depth + 1, false));
    if (node === null || typeof node !== 'object') return node;
    const output: JsonObject = {};
    for (const [key, value] of Object.entries(node)) {
      if (!isPropertyMap && key === 'pattern' && !patternIsSafe(value)) continue;
      if (!isPropertyMap && key === 'patternProperties') continue;
      output[key] = visit(value, depth + 1, !isPropertyMap && ['properties', '$defs', 'definitions'].includes(key));
    }
    return output;
  };
  return visit(schema, 0, false) as JsonObject;
}

export interface SchemaIssue {
  path: string;
  message: string;
}

export function validateInput(schema: JsonObject, input: unknown): SchemaIssue[] {
  try {
    const result = new Validator(schema as Schema, '2020-12', false).validate(input);
    if (result.valid) return [];
    const leaves = result.errors.filter((e) => !['properties', 'items', '$ref'].includes(e.keyword));
    return (leaves.length ? leaves : result.errors)
      .slice(0, 20)
      .map((e) => ({ path: e.instanceLocation.replace(/^#/, '') || '/', message: e.error }));
  } catch {
    return [{ path: '/', message: 'The tool schema could not be evaluated.' }];
  }
}
