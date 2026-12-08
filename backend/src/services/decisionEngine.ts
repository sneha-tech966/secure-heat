import type { Decision, EventType, MlResult, ProcessingStatus, RuleDetail, Severity } from '../types.js';

export interface DecisionConfig {
  flagThreshold: number; quarantineThreshold: number;
  supervisedFlagThreshold: number; supervisedQuarantineThreshold: number;
  regionalContext: boolean;
  mlFailMode: 'quarantine' | 'reject'; rangeViolationAction: 'quarantine' | 'reject';
}
export interface DecisionInput { hardRules: RuleDetail[]; ml: MlResult | null; mlError?: string | null; cfg: DecisionConfig }
export interface DecisionOutput {
  decision: Decision; processingStatus: ProcessingStatus;
  eventType: EventType | null; severity: Severity | null; reasons: string[];
}

const HOLD: Record<Decision, ProcessingStatus> = { ACCEPT: 'AUTHENTICATED', FLAG: 'QUARANTINED', QUARANTINE: 'QUARANTINED', REJECT: 'REJECTED' };
const out = (decision: Decision, eventType: EventType | null, severity: Severity | null, reasons: string[]): DecisionOutput =>
  ({ decision, processingStatus: HOLD[decision], eventType, severity, reasons });

/**
 * Combines authentication-independent evidence into a decision. Authentication / signature / replay / schema failures
 * are handled earlier in the pipeline (they REJECT before any telemetry exists).
 * Precedence: impossible values > ML outage (fail-safe) > strong ML anomaly > moderate anomaly or soft rule > accept.
 * FLAG is held out of the trusted stream until a human reviews it: an unusual reading is NOT proof of an attack.
 * Severity reflects corroboration: strong ML + an independent soft rule => CRITICAL.
 */
export function decide({ hardRules, ml, mlError, cfg }: DecisionInput): DecisionOutput {
  const soft = ml ? ml.ruleDetails.filter((r) => !r.hard) : [];
  const hard = [...hardRules, ...(ml ? ml.ruleDetails.filter((r) => r.hard) : [])];
  if (hard.length) {
    const d: Decision = cfg.rangeViolationAction === 'reject' ? 'REJECT' : 'QUARANTINE';
    return out(d, 'RULE_VIOLATION', 'HIGH', hard.map((r) => r.message));
  }
  if (!ml) {
    const d: Decision = cfg.mlFailMode === 'reject' ? 'REJECT' : 'QUARANTINE';
    return out(d, 'ML_SERVICE_FAILURE', 'MEDIUM', [`ML service unavailable (${mlError ?? 'unknown'}); fail-safe: ${cfg.mlFailMode}`]);
  }
  const score = ml.anomalyScore;
  const ifFlag = score >= cfg.flagThreshold;
  const ifQuar = score >= cfg.quarantineThreshold;
  const corr = cfg.regionalContext && ml.regionalCorroborated;
  const p = ml.supervisedProbability;
  const supFlag = p !== null && p >= cfg.supervisedFlagThreshold;
  const supQuar = p !== null && p >= cfg.supervisedQuarantineThreshold;
  const reasons = [
    ml.explanation,
    ...soft.map((r) => r.message),
    ...(p !== null ? [`Supervised (${ml.supervisedModel ?? 'local'}): ${(p * 100).toFixed(1)}%`] : []),
    ...(corr ? [`Regional context: corroborated by ${ml.neighboursUsed} neighbours`] : []),
  ].filter(Boolean);
  const drift = soft.some((r) => r.category === 'drift');
  const repeat = soft.some((r) => r.category === 'repeat');
  const eventType: EventType = drift ? 'SENSOR_DRIFT' : repeat ? 'REPEATED_READINGS' : 'ANOMALOUS_TELEMETRY';
  if (supQuar || (ifQuar && !corr)) {
    return out('QUARANTINE', eventType, soft.length || (supFlag && ifFlag) ? 'CRITICAL' : 'HIGH', reasons);
  }
  if (supFlag || (ifFlag && !corr) || (ifQuar && corr) || soft.length) {
    return out('FLAG', eventType, soft.length && (ifFlag || supFlag) ? 'HIGH' : soft.length || supFlag ? 'MEDIUM' : 'LOW', reasons);
  }
  return out('ACCEPT', null, null, []);
}
