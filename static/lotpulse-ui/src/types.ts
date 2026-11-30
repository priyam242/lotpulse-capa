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
