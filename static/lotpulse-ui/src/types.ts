export type LotNodeType =
  | 'API_RAW_MATERIAL'
  | 'EQUIPMENT_UNIT'
  | 'FINISHED_BATCH'
  | 'DISTRIBUTOR_SHIPMENT';

export type RecallSeverity = 'CLASS_I' | 'CLASS_II' | 'CLASS_III';

export type QuarantineStatus =
  | 'RECALL_ACTIVE'
  | 'QUARANTINED'
  | 'HOLD_QA'
  | 'CLEARED';

export interface ProjectSummary {
  key: string;
  name: string;
  projectTypeKey?: string;
}

export interface GenealogyEdge {
  id: string;
  fromLotId: string;
  toLotId: string;
  relation: 'FED_INTO' | 'PROCESSED_INTO' | 'DISPATCHED_AS';
  processStep: string;
  createdAt: string;
}

export interface LotRecord {
  lotId: string;
  name: string;
  nodeType: LotNodeType;
  severity: RecallSeverity;
  quarantineStatus: QuarantineStatus;
  affectedUnits: number;
  unitLabel: string;
  facility: string;
  deviationCode: string;
  summary: string;
  parentLotIds: string[];
  childLotIds: string[];
  jiraIssueKey: string;
  jiraIssueId: string;
  jiraSummary: string;
  jiraStatus: string;
  seededAt: string;
}

export interface LotRegistryState {
  projectKey: string;
  projectName: string;
  siteUrl: string;
  seeded: boolean;
  seededAt?: string;
  lots: LotRecord[];
  edges?: GenealogyEdge[];
  availableProjects?: ProjectSummary[];
}

export interface IssueGenealogyResponse {
  projectKey: string;
  projectName: string;
  siteUrl: string;
  seeded: boolean;
  issueKey: string;
  matchedLot: LotRecord | null;
  upstreamLots: LotRecord[];
  downstreamLots: LotRecord[];
  totalRegistryLots: number;
}

export interface BlastRadiusNode extends LotRecord {
  tier: number;
  isFocus: boolean;
  inUpstreamPath: boolean;
  inDownstreamBlast: boolean;
}

export interface BlastRadiusEdge extends GenealogyEdge {
  highlighted: 'UPSTREAM' | 'DOWNSTREAM' | 'NONE';
}

export interface BlastRadiusSummary {
  impactedBatches: number;
  shipmentsAtRisk: number;
  exposedPacks: number;
  downstreamNodeCount: number;
  containedNodes: number;
  uncontainedNodes: number;
}

export interface BlastRadiusGraphResponse {
  projectKey: string;
  projectName: string;
  siteUrl: string;
  seeded: boolean;
  rootLotId: string;
  nodes: BlastRadiusNode[];
  edges: BlastRadiusEdge[];
  upstreamRootCausePath: string[];
  downstreamLotIds: string[];
  totals: BlastRadiusSummary;
}

export type AuditEventType =
  | 'SCENARIO_SEEDED'
  | 'STATUS_UPDATED'
  | 'CASCADE_QUARANTINE';

export interface ComplianceAuditRecord {
  id: string;
  sequence: number;
  timestamp: string;
  eventType: AuditEventType;
  action?: AuditEventType;
  projectKey: string;
  actorName: string;
  actorDisplayName?: string;
  actorAccountId: string;
  rootLotId: string;
  affectedLotIds: string[];
  affectedIssueKeys: string[];
  reasonCode: string;
  notes: string;
  jiraCommentsPosted: number;
  prevHash: string;
  sha256Hash: string;
}

export interface ComplianceAuditResponse {
  projectKey: string;
  chainValid: boolean;
  verifiedCount: number;
  headHash: string;
  records: ComplianceAuditRecord[];
}

export interface QuarantineCascadeResponse {
  registry: LotRegistryState;
  graph: BlastRadiusGraphResponse;
  auditRecord: ComplianceAuditRecord;
  quarantinedLotIds: string[];
  commentedIssueKeys: string[];
}
