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
  | 'LOT_REGISTERED'
  | 'STATUS_UPDATED'
  | 'CASCADE_QUARANTINE'
  | 'CAPA_PLAN_CREATED'
  | 'FDA_DOSSIER_GENERATED';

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

export interface CapaPlanIssueRef {
  issueKey: string;
  issueId: string;
  summary: string;
  phase: 'ROOT_CAUSE_CAPA' | 'EFFECTIVENESS_CHECK';
  status: string;
}

export interface CapaInvestigationPlanRecord {
  id: string;
  createdAt: string;
  projectKey: string;
  rootLotId: string;
  linkedRecallIssueKey: string;
  title: string;
  ownerNotes: string;
  createdIssues: CapaPlanIssueRef[];
}

export interface FdaDossierRecord {
  id: string;
  createdAt: string;
  projectKey: string;
  rootLotId: string;
  pageId: string;
  title: string;
  spaceId: string;
  spaceKey: string;
  spaceName: string;
  url: string;
  auditHeadHash: string;
  downstreamCount: number;
  exposedPacks: number;
}

export interface ConfluenceSpaceSummary {
  id: string;
  key: string;
  name: string;
  type: string;
}

export interface CrossSpaceSignal {
  issueKey: string;
  projectKey: string;
  summary: string;
  status: string;
  issueType: string;
  updatedAt: string;
  relationType: 'ISSUE_LINK' | 'BATCH_CORRELATION' | 'WAREHOUSE_SIGNAL';
  matchedLots: string[];
}

export interface TeamworkGraphNode {
  id: string;
  product: 'JIRA_QUALITY' | 'JIRA_INVENTORY' | 'CONFLUENCE';
  kind: 'LOT' | 'INV_SIGNAL' | 'CAPA_TASK' | 'FDA_DOSSIER';
  label: string;
  subtitle: string;
  status: string;
  url: string;
  keyOrId: string;
}

export interface TeamworkGraphEdge {
  id: string;
  fromId: string;
  toId: string;
  relation: string;
}

export interface TeamworkGraphContextResponse {
  projectKey: string;
  projectName: string;
  siteUrl: string;
  rootLotId: string;
  seeded: boolean;
  confluenceReady: boolean;
  confluenceError?: string;
  dataSource?: 'TEAMWORK_GRAPH_API' | 'LIVE_REST_HYBRID';
  twgApiUsed?: boolean;
  twgNote?: string;
  confluenceSpaces: ConfluenceSpaceSummary[];
  invSignals: CrossSpaceSignal[];
  capaPlans: CapaInvestigationPlanRecord[];
  dossiers: FdaDossierRecord[];
  nodes: TeamworkGraphNode[];
  edges: TeamworkGraphEdge[];
  lastRefreshedAt: string;
}

export interface CreateCapaPlanResponse {
  plan: CapaInvestigationPlanRecord;
  auditRecord: ComplianceAuditRecord;
}

export interface GenerateFdaDossierResponse {
  dossier: FdaDossierRecord;
  auditRecord: ComplianceAuditRecord;
  commentedIssueKey: string | null;
}

export interface CustomLotInput {
  lotId: string;
  materialName: string;
  nodeType: LotNodeType;
  parentLotId?: string;
  affectedUnits: number;
  unitLabel?: string;
  plantLocation: string;
  severity: RecallSeverity;
  deviationCode?: string;
  quarantineStatus?: QuarantineStatus;
  summary?: string;
}

export interface RegisterLotsResponse {
  registry: LotRegistryState;
  createdLots: LotRecord[];
  skippedLotIds: string[];
  auditRecord: ComplianceAuditRecord | null;
}

export interface PurgeSpaceRegistryResponse {
  registry: LotRegistryState;
  deletedLotCount: number;
}
