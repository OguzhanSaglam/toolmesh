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

  if (!input.callerActive) return deny('caller', 'CALLER_INACTIVE', 'Çağıran kimlik etkin değil.');
  pass('caller', 'Kimlik doğrulandı.');

  if (!input.scopeMatches) return deny('scope', 'SCOPE_MISMATCH', 'Araç ve agent aynı çalışma alanında değil.');
  pass('scope', 'Çalışma alanı eşleşiyor.');

  if (!input.agent.active) return deny('agent', 'AGENT_INACTIVE', 'Agent devre dışı.');
  if (input.agent.environment !== input.environment)
    return deny('agent', 'ENVIRONMENT_MISMATCH', 'Agent bu ortamda çalışmaya yetkili değil.');
  if (input.connection.environment !== input.environment)
    return deny('agent', 'ENVIRONMENT_MISMATCH', 'Aracın bağlantısı farklı bir ortama ait.');
  pass('agent', 'Agent bu ortamda etkin.');

  if (!input.tool.enabled) return deny('tool', 'TOOL_DISABLED', 'Araç henüz incelenip etkinleştirilmemiş.');
  if (input.connection.status !== 'connected' && input.connection.status !== 'degraded')
    return deny('tool', 'CONNECTION_UNAVAILABLE', 'Aracın bağlantısı kullanılabilir durumda değil.');
  pass('tool', 'Araç ve bağlantı kullanılabilir.');

  const allowRule = rules.find((r) => r.effect === 'allow' && (r.agentId !== null || r.toolPattern !== null));
  const grantCovers = input.grant !== null && RISK_ORDER[input.tool.risk] <= RISK_ORDER[input.grant.risk];
  if (!grantCovers && !allowRule) {
    return input.grant
      ? deny('grant', 'GRANT_RISK_EXCEEDED', 'Aracın risk seviyesi, yetki verildikten sonra yükseltilmiş.')
      : deny('grant', 'NO_GRANT', 'Bu agent için bu araca verilmiş bir yetki yok.');
  }
  pass('grant', grantCovers ? 'Agent bu araç için yetkili.' : `İzin kuralı eşleşti: ${allowRule?.policyName}`);

  const denyRule = rules.find((r) => r.effect === 'deny');
  if (denyRule)
    return deny('deny_rules', 'POLICY_DENIED', `Engelleme kuralı eşleşti: ${denyRule.policyName}`, denyRule.id);
  pass('deny_rules', 'Eşleşen engelleme kuralı yok.');

  if (input.usage.payloadBytes > limits.maxPayloadBytes)
    return deny('limits', 'PAYLOAD_TOO_LARGE', `İstek boyutu ${limits.maxPayloadBytes} bayt sınırını aşıyor.`);
  if (input.usage.callsLastMinute >= limits.ratePerMinute)
    return deny('limits', 'RATE_LIMITED', `Dakikada ${limits.ratePerMinute} çağrı sınırına ulaşıldı.`);
  if (input.usage.running >= limits.maxConcurrent)
    return deny('limits', 'CONCURRENCY_LIMITED', `Eşzamanlı ${limits.maxConcurrent} çağrı sınırına ulaşıldı.`);
  pass('limits', 'Hız, eşzamanlılık ve boyut sınırları içinde.');

  const approvalRule = rules.find((r) => r.effect === 'require_approval');
  const riskNeedsApproval = input.tool.risk === 'destructive' || input.tool.risk === 'privileged';
  if (riskNeedsApproval || input.grant?.requireApproval || approvalRule) {
    if (!input.approved) {
      const explanation = approvalRule
        ? `Onay kuralı eşleşti: ${approvalRule.policyName}`
        : riskNeedsApproval
          ? 'Yıkıcı ve ayrıcalıklı işlemler insan onayı gerektirir.'
          : 'Yetki, her çağrı için onay istiyor.';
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
    pass('approval', 'İnsan onayı alındı.');
  } else pass('approval', 'Onay gerekmiyor.');

  return {
    outcome: 'allow',
    reasonCode: 'ALLOWED',
    explanation: 'Tüm kontroller geçti.',
    matchedRuleId: allowRule && !grantCovers ? allowRule.id : null,
    trace,
    limits,
  };
}
