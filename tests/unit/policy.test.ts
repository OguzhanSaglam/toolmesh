import { evaluatePolicy, matchesPattern, type PolicyInput, type PolicyRuleInput } from '@toolmesh/core';
import { describe, expect, it } from 'vitest';

const base: PolicyInput = {
  callerActive: true,
  scopeMatches: true,
  environment: 'development',
  agent: { id: 'agent-1', active: true, environment: 'development' },
  tool: { id: 'tool-1', name: 'docs.search', risk: 'read', enabled: true },
  connection: { status: 'connected', environment: 'development' },
  grant: { risk: 'read', requireApproval: false },
  rules: [],
  limits: { ratePerMinute: 10, maxConcurrent: 2, timeoutMs: 5000, maxPayloadBytes: 1000 },
  usage: { callsLastMinute: 0, running: 0, payloadBytes: 10 },
  approved: false,
};
const rule = (values: Partial<PolicyRuleInput>): PolicyRuleInput => ({
  id: 'rule-1',
  policyName: 'Test',
  effect: 'deny',
  agentId: null,
  toolPattern: null,
  risk: null,
  environment: null,
  ratePerMinute: null,
  timeoutMs: null,
  maxPayloadBytes: null,
  ...values,
});
const code = (values: Partial<PolicyInput>) => evaluatePolicy({ ...base, ...values }).reasonCode;

describe('politika motoru', () => {
  it('yetkili çağrıya izin verir', () => expect(code({})).toBe('ALLOWED'));
  it('yetki yoksa reddeder', () => expect(code({ grant: null })).toBe('NO_GRANT'));
  it('engelleme kuralı yetkiyi ve izin kuralını ezer', () => {
    expect(code({ rules: [rule({ effect: 'allow', toolPattern: 'docs.*' }), rule({ toolPattern: 'docs.*' })] })).toBe(
      'POLICY_DENIED',
    );
  });
  it('kapsamsız izin kuralını yetki saymaz', () => {
    expect(code({ grant: null, rules: [rule({ effect: 'allow' })] })).toBe('NO_GRANT');
    expect(code({ grant: null, rules: [rule({ effect: 'allow', agentId: 'agent-1' })] })).toBe('ALLOWED');
    expect(code({ grant: null, rules: [rule({ effect: 'allow', agentId: 'agent-2' })] })).toBe('NO_GRANT');
  });
  it('risk seviyesi yükselen aracı eski yetkiyle çalıştırmaz', () =>
    expect(code({ tool: { ...base.tool, risk: 'write' } })).toBe('GRANT_RISK_EXCEEDED'));
  it.each(['destructive', 'privileged'] as const)('%s araçlar her zaman onay ister', (risk) => {
    const values = { tool: { ...base.tool, risk }, grant: { risk, requireApproval: false } };
    expect(code(values)).toBe('APPROVAL_REQUIRED');
    expect(code({ ...values, approved: true })).toBe('ALLOWED');
  });
  it('onay, engelleme kuralını aşamaz', () =>
    expect(code({ approved: true, rules: [rule({})] })).toBe('POLICY_DENIED'));
  it('ortam, durum ve kimlik kapılarını uygular', () => {
    expect(code({ callerActive: false })).toBe('CALLER_INACTIVE');
    expect(code({ scopeMatches: false })).toBe('SCOPE_MISMATCH');
    expect(code({ environment: 'production' })).toBe('ENVIRONMENT_MISMATCH');
    expect(code({ connection: { status: 'connected', environment: 'production' } })).toBe('ENVIRONMENT_MISMATCH');
    expect(code({ agent: { ...base.agent, active: false } })).toBe('AGENT_INACTIVE');
    expect(code({ tool: { ...base.tool, enabled: false } })).toBe('TOOL_DISABLED');
    expect(code({ connection: { status: 'disabled', environment: 'development' } })).toBe('CONNECTION_UNAVAILABLE');
  });
  it('en düşük sınırı uygular', () => {
    expect(code({ usage: { ...base.usage, callsLastMinute: 10 } })).toBe('RATE_LIMITED');
    expect(
      code({ usage: { ...base.usage, callsLastMinute: 3 }, rules: [rule({ effect: 'limit', ratePerMinute: 3 })] }),
    ).toBe('RATE_LIMITED');
    expect(code({ usage: { ...base.usage, running: 2 } })).toBe('CONCURRENCY_LIMITED');
    expect(code({ usage: { ...base.usage, payloadBytes: 1001 } })).toBe('PAYLOAD_TOO_LARGE');
  });
  it('desenleri tam eşleştirir', () => {
    expect(matchesPattern('docs.*', 'docs.search')).toBe(true);
    expect(matchesPattern('docs.*', 'mydocs.search')).toBe(false);
    expect(matchesPattern('*.delete', 'records.delete')).toBe(true);
    expect(matchesPattern('a*b*c', 'a-b-c')).toBe(true);
    expect(matchesPattern('ab*ba', 'aba')).toBe(false);
    expect(matchesPattern('docs.search', 'docsxsearch')).toBe(false);
  });
});
