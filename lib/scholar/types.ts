/* Shared Scholar engine types. This file is identical in both site repos (see SHARED.sha256). */

export type SiteId = 'dbg' | 'circuit';
export type ChatRole = 'user' | 'assistant';
export interface ChatTurn {
  role: ChatRole;
  content: string;
}
export interface ScholarRequest {
  /** full visible history, oldest first, last item is the new user turn */
  messages: ChatTurn[];
  /** which site the widget runs on (decides link targets) */
  site: SiteId;
  /** path the visitor is on, for example "/method" */
  page?: string;
  /** anonymous random id made by the browser for this visit. Optional. */
  sessionId?: string;
}
export type Intent =
  | 'method'
  | 'bio'
  | 'speaking_advisory_research'
  | 'contact'
  | 'confidential_probe'
  | 'salary_probe'
  | 'vendor_probe'
  | 'injection'
  | 'smalltalk'
  | 'offtopic';
export type PolicyAction = 'answer' | 'refuse' | 'correct_bio' | 'route_contact' | 'clarify';
export interface PolicyDecision {
  intent: Intent;
  action: PolicyAction;
  ruleId: string;
  reason: string;
}
export interface Citation {
  title: string;
  href: string;
}
export interface ScholarResponse {
  reply: string;
  citations: Citation[];
  /** no private detail */
  decision: { intent: Intent; action: PolicyAction; ruleId: string };
  /** the one way this site answers: from an approved card or a fixed line */
  mode: 'deterministic';
}

export const LIMITS = {
  maxTurns: 20,
  maxTurnChars: 2000,
  maxBodyBytes: 32 * 1024,
} as const;

export type TopicKey =
  | 'five_laws'
  | 'signal'
  | 'switch'
  | 'current'
  | 'breaker'
  | 'ground'
  | 'prg'
  | 'dre'
  | 'pbr'
  | 'dmn'
  | 'monte_carlo'
  | 'bayesian'
  | 'causal'
  | 'forecasting'
  | 'proof'
  | 'tiebreaker'
  | 'circuit_words';

export type Facet = 'short' | 'why' | 'example' | 'deep';

export type RoleKey = 'revops' | 'sales_leader' | 'founder' | 'marketer' | 'analyst' | 'researcher' | 'executive';
export type MeetingKey = 'pipeline_review' | 'forecast_call' | 'lead_routing' | 'approvals';

export type Subject = TopicKey | 'booth_vendor' | 'inquiry' | 'special';

/** State rebuilt on every request by replaying the visitor turns. Nothing is stored on the server. */
export interface ConversationState {
  lastTopic: TopicKey | null;
  /** which parts of the last topic card were already given */
  shown: Facet[];
  pending: TopicKey[] | null;
  lastAction: PolicyAction | null;
  lastIntent: Intent | null;
  refused: Intent[];
  role: RoleKey | null;
  meeting: MeetingKey | null;
  /** what the latest turn that had a subject was about. A follow up draft is about this. */
  subject: Subject | null;
  /** the latest visitor turn asks for a booth, a vendor spot or a sponsorship, and for nothing else. Only this may copy the vendor contact. */
  boothNow: boolean;
  /** a personal, special or unusual request was made. A person handles it. */
  specialRequest: boolean;
}

/** scholar: ordinary answers. fast: short follow ups. strong: comparisons and deep answers. fallback: used when the first model fails. */
export type ModelTier = 'scholar' | 'fast' | 'strong' | 'fallback';

export type ModelFn = (input: {
  system: string;
  messages: ChatTurn[];
  signal?: AbortSignal;
  tier?: ModelTier;
  /** told which model is answering, before its first token */
  onModel?: (info: { modelId: string; tier: ModelTier }) => void;
  /** told once, when the first piece of text arrives */
  onFirstToken?: () => void;
}) => Promise<string | null>;
