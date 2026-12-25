export const REDACTED = '[REDACTED]';

const DEFAULT_KEYS = [
  'password',
  'passwd',
  'passphrase',
  'secret',
  'token',
  'apikey',
  'authorization',
  'cookie',
  'privatekey',
  'credential',
  'credentials',
  'accesskey',
  'sessionid',
];
const VALUE_PATTERNS = [
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\btm_[a-z0-9]{8}_[A-Za-z0-9_-]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\bAKIA[A-Z0-9]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];

const normalize = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, '');

export interface RedactOptions {
  extraKeys?: string[];
  literals?: string[];
}

export function redactText(text: string, literals: string[] = []): string {
  let output = text;
  for (const literal of literals) if (literal.length >= 4) output = output.split(literal).join(REDACTED);
  for (const pattern of VALUE_PATTERNS) output = output.replace(pattern, REDACTED);
  return output;
}

export function redact(value: unknown, options: RedactOptions = {}): unknown {
  const extra = new Set((options.extraKeys ?? []).map(normalize).filter(Boolean));
  const sensitive = (key: string) => {
    const name = normalize(key);
    return extra.has(name) || DEFAULT_KEYS.some((k) => name === k || name.endsWith(k));
  };
  const visit = (node: unknown, depth: number): unknown => {
    if (depth > 40) return REDACTED;
    if (typeof node === 'string') return redactText(node, options.literals);
    if (Array.isArray(node)) return node.map((item) => visit(item, depth + 1));
    if (node !== null && typeof node === 'object')
      return Object.fromEntries(
        Object.entries(node).map(([key, item]) => [
          redactText(key, options.literals),
          sensitive(key) && item !== null ? REDACTED : visit(item, depth + 1),
        ]),
      );
    return node;
  };
  return visit(value, 0);
}
