import type { ConnectionStatus, Environment, Risk } from './contracts.ts';

export type RuleEffect = 'allow' | 'deny' | 'require_approval' | 'limit';

export interface PolicyRuleInput {
  id: string;
  policyName: string;
  effect: RuleEffect;
  agentId: string | null;
  toolPattern: string | null;
  risk: Risk | null;
  environment: Environment | null;
  ratePerMinute: number | null;
  timeoutMs: number | null;
  maxPayloadBytes: number | null;
}

export interface PolicyInput {
  callerActive: boolean;
  scopeMatches: boolean;
  environment: Environment;
  agent: { id: string; active: boolean; environment: Environment };
  tool: { id: string; name: string; risk: Risk; enabled: boolean };
  connection: { status: ConnectionStatus; environment: Environment };
  grant: { risk: Risk; requireApproval: boolean } | null;
  rules: PolicyRuleInput[];
  limits: { ratePerMinute: number; maxConcurrent: number; timeoutMs: number; maxPayloadBytes: number };
  usage: { callsLastMinute: number; running: number; payloadBytes: number };
  approved: boolean;
}

export type GateName = 'caller' | 'scope' | 'agent' | 'tool' | 'grant' | 'deny_rules' | 'limits' | 'approval';
export interface GateResult {
  gate: GateName;
  outcome: 'pass' | 'stop' | 'hold';
  detail: string;
}
export interface PolicyDecision {
  outcome: 'allow' | 'deny' | 'approval_required';
  reasonCode: string;
  explanation: string;
  matchedRuleId: string | null;
  trace: GateResult[];
  limits: PolicyInput['limits'];
}

const RISK_ORDER: Record<Risk, number> = { read: 0, write: 1, destructive: 2, privileged: 3 };

export function matchesPattern(pattern: string, name: string): boolean {
  const parts = pattern.split('*');
  if (parts.length === 1) return pattern === name;
  const first = parts[0] ?? '';
  const last = parts.at(-1) ?? '';
  if (name.length < first.length + last.length || !name.startsWith(first) || !name.endsWith(last)) return false;
  let position = first.length;
  const end = name.length - last.length;
  for (const part of parts.slice(1, -1)) {
    const found = name.indexOf(part, position);
    if (found < 0 || found + part.length > end) return false;
    position = found + part.length;
  }
  return true;
}

function ruleMatches(rule: PolicyRuleInput, input: PolicyInput): boolean {
  return (
    (rule.agentId === null || rule.agentId === input.agent.id) &&
    (rule.toolPattern === null || matchesPattern(rule.toolPattern, input.tool.name)) &&
    (rule.risk === null || rule.risk === input.tool.risk) &&
    (rule.environment === null || rule.environment === input.environment)
  );
}

function lowest(base: number, values: (number | null)[]): number {
  return values.reduce<number>((min, value) => (value === null ? min : Math.min(min, value)), base);
}

export function evaluatePolicy(input: PolicyInput): PolicyDecision {
  const trace: GateResult[] = [];
  const rules = input.rules.filter((rule) => ruleMatches(rule, input));
  const limits = {
    ratePerMinute: lowest(
      input.limits.ratePerMinute,
      rules.map((r) => r.ratePerMinute),
    ),
    maxConcurrent: input.limits.maxConcurrent,
    timeoutMs: lowest(
      input.limits.timeoutMs,
      rules.map((r) => r.timeoutMs),
    ),
    maxPayloadBytes: lowest(
      input.limits.maxPayloadBytes,
      rules.map((r) => r.maxPayloadBytes),
    ),
  };
  const pass = (gate: GateName, detail: string) => trace.push({ gate, outcome: 'pass', detail });
  const deny = (gate: GateName, reasonCode: string, explanation: string, ruleId: string | null = null) => {
    trace.push({ gate, outcome: 'stop', detail: explanation });
    return { outcome: 'deny' as const, reasonCode, explanation, matchedRuleId: ruleId, trace, limits };
  };

  if (!input.callerActive) return deny('caller', 'CALLER_INACTIVE', 'The caller is not active.');
  pass('caller', 'Identity verified.');

  if (!input.scopeMatches)
    return deny('scope', 'SCOPE_MISMATCH', 'The tool and the agent are not in the same workspace.');
  pass('scope', 'The workspace matches.');

  if (!input.agent.active) return deny('agent', 'AGENT_INACTIVE', 'The agent is disabled.');
  if (input.agent.environment !== input.environment)
    return deny('agent', 'ENVIRONMENT_MISMATCH', 'The agent is not allowed to run in this environment.');
  if (input.connection.environment !== input.environment)
    return deny('agent', 'ENVIRONMENT_MISMATCH', "The tool's connection belongs to a different environment.");
  pass('agent', 'The agent is active in this environment.');

  if (!input.tool.enabled) return deny('tool', 'TOOL_DISABLED', 'The tool has not been reviewed and enabled.');
  if (input.connection.status !== 'connected' && input.connection.status !== 'degraded')
    return deny('tool', 'CONNECTION_UNAVAILABLE', "The tool's connection is not available.");
  pass('tool', 'The tool and connection are available.');

  const allowRule = rules.find((r) => r.effect === 'allow' && (r.agentId !== null || r.toolPattern !== null));
  const grantCovers = input.grant !== null && RISK_ORDER[input.tool.risk] <= RISK_ORDER[input.grant.risk];
  if (!grantCovers && !allowRule) {
    return input.grant
      ? deny('grant', 'GRANT_RISK_EXCEEDED', "The tool's risk tier was raised after the grant was made.")
      : deny('grant', 'NO_GRANT', 'This agent has no grant for this tool.');
  }
  pass('grant', grantCovers ? 'The agent has a grant for this tool.' : `Allow rule matched: ${allowRule?.policyName}`);

  const denyRule = rules.find((r) => r.effect === 'deny');
  if (denyRule) return deny('deny_rules', 'POLICY_DENIED', `Block rule matched: ${denyRule.policyName}`, denyRule.id);
  pass('deny_rules', 'No block rule matched.');

  if (input.usage.payloadBytes > limits.maxPayloadBytes)
    return deny('limits', 'PAYLOAD_TOO_LARGE', `The request exceeds the limit of ${limits.maxPayloadBytes} bytes.`);
  if (input.usage.callsLastMinute >= limits.ratePerMinute)
    return deny('limits', 'RATE_LIMITED', `Reached the per-minute limit of ${limits.ratePerMinute} calls.`);
  if (input.usage.running >= limits.maxConcurrent)
    return deny('limits', 'CONCURRENCY_LIMITED', `Reached the concurrent limit of ${limits.maxConcurrent} calls.`);
  pass('limits', 'Within rate, concurrency and size limits.');

  const approvalRule = rules.find((r) => r.effect === 'require_approval');
  const riskNeedsApproval = input.tool.risk === 'destructive' || input.tool.risk === 'privileged';
  if (riskNeedsApproval || input.grant?.requireApproval || approvalRule) {
    if (!input.approved) {
      const explanation = approvalRule
        ? `Approval rule matched: ${approvalRule.policyName}`
        : riskNeedsApproval
          ? 'Destructive and privileged operations need human approval.'
          : 'The grant requires approval for every call.';
      trace.push({ gate: 'approval', outcome: 'hold', detail: explanation });
      return {
        outcome: 'approval_required',
        reasonCode: 'APPROVAL_REQUIRED',
        explanation,
        matchedRuleId: approvalRule?.id ?? null,
        trace,
        limits,
      };
    }
    pass('approval', 'Human approval received.');
  } else pass('approval', 'No approval needed.');

  return {
    outcome: 'allow',
    reasonCode: 'ALLOWED',
    explanation: 'All checks passed.',
    matchedRuleId: allowRule && !grantCovers ? allowRule.id : null,
    trace,
    limits,
  };
}
