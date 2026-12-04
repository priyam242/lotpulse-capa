import { createHash } from 'node:crypto';
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import {
  AuditEventType,
  BlastRadiusEdge,
  BlastRadiusGraphResponse,
  BlastRadiusNode,
  CapaInvestigationPlanRecord,
  CapaPlanIssueRef,
  ComplianceAuditRecord,
  ComplianceAuditResponse,
  ConfluenceSpaceSummary,
  CreateCapaPlanResponse,
  CustomLotInput,
  FdaDossierRecord,
  GenealogyEdge,
  GenerateFdaDossierResponse,
  LotNodeType,
  LotRecord,
  LotRegistryState,
  ProjectSummary,
  PurgeSpaceRegistryResponse,
  QuarantineCascadeResponse,
  QuarantineStatus,
  RecallSeverity,
  RegisterLotsResponse
} from './types';

export const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9_]{0,19}$/;
export const LOT_ID_PATTERN = /^[A-Z0-9_-]{2,40}$/;
export const GENESIS_HASH = '0'.repeat(64);
export const ALLOWED_STATUSES: ReadonlySet<QuarantineStatus> = new Set([
  'RECALL_ACTIVE',
  'QUARANTINED',
  'HOLD_QA',
  'CLEARED'
]);

export const NODE_TIER_MAP: Record<LotNodeType, number> = {
  API_RAW_MATERIAL: 0,
  EQUIPMENT_UNIT: 1,
  FINISHED_BATCH: 2,
  DISTRIBUTOR_SHIPMENT: 3
};

export interface JiraContextExtension {
  project?: { key?: string; id?: string };
  issue?: { key?: string; id?: string };
  type?: string;
}

export interface ResolverContext {
  accountId?: string;
  siteUrl?: string;
  extension?: JiraContextExtension;
}

export interface JiraIssueTypeEntry {
  id: string;
  name: string;
  subtask?: boolean;
}

export interface JiraProjectResponse {
  key: string;
  name: string;
  self: string;
  issueTypes?: Array<{
    id: string;
    name: string;
    subtask: boolean;
  }>;
}

interface JiraCreateMetaIssueTypesResponse {
  issueTypes?: JiraIssueTypeEntry[];
  values?: JiraIssueTypeEntry[];
}

export interface JiraIssueCreatedResponse {
  id: string;
  key: string;
  self: string;
}

interface JiraSearchJqlResponse {
  issues?: Array<{
    id: string;
    key: string;
    fields?: {
      summary?: string;
      status?: { name?: string };
    };
  }>;
}

interface ConfluenceSpacesV2Response {
  results?: Array<{
    id: string;
    key: string;
    name: string;
    type?: string;
  }>;
}

interface ConfluencePageV2Response {
  id: string;
  title: string;
  spaceId?: string;
  _links?: {
    base?: string;
    webui?: string;
    tinyui?: string;
  };
}

export function registryKey(projectKey: string): string {
  return `lotpulse:v1:project:${projectKey}:registry`;
}

export function edgesKey(projectKey: string): string {
  return `lotpulse:v1:project:${projectKey}:edges`;
}

export function auditKey(projectKey: string): string {
  return `lotpulse:v1:project:${projectKey}:audit`;
}

export function issueIndexKey(issueKey: string): string {
  return `lotpulse:v1:issue:${issueKey}`;
}

export function capaPlansKey(projectKey: string): string {
  return `lotpulse:v1:project:${projectKey}:capaPlans`;
}

export function dossiersKey(projectKey: string): string {
  return `lotpulse:v1:project:${projectKey}:dossiers`;
}

export function parseOrigin(url?: string): string {
  if (!url) return '';
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildAdfDocument(paragraphs: string[], metadataLines: string[]) {
  const content = [
    ...paragraphs.map((text) => ({
      type: 'paragraph',
      content: [{ type: 'text', text }]
    })),
    {
      type: 'bulletList',
      content: metadataLines.map((line) => ({
        type: 'listItem',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: line }]
          }
        ]
      }))
    }
  ];

  return {
    type: 'doc',
    version: 1,
    content
  };
}

export function computeAuditHash(record: Omit<ComplianceAuditRecord, 'sha256Hash'>): string {
  const canonicalPayload = JSON.stringify({
    id: record.id,
    sequence: record.sequence,
    timestamp: record.timestamp,
    eventType: record.eventType,
    projectKey: record.projectKey,
    actorName: record.actorName,
    actorAccountId: record.actorAccountId,
    rootLotId: record.rootLotId,
    affectedLotIds: record.affectedLotIds,
    affectedIssueKeys: record.affectedIssueKeys,
    reasonCode: record.reasonCode,
    notes: record.notes,
    jiraCommentsPosted: record.jiraCommentsPosted,
    prevHash: record.prevHash
  });
  return createHash('sha256').update(canonicalPayload).digest('hex');
}

export function verifyAuditChain(records: ComplianceAuditRecord[]): {
  chainValid: boolean;
  verifiedCount: number;
  headHash: string;
} {
  if (records.length === 0) {
    return {
      chainValid: true,
      verifiedCount: 0,
      headHash: GENESIS_HASH
    };
  }

  let expectedPrev = GENESIS_HASH;
  let verifiedCount = 0;

  for (const record of records) {
    if (record.prevHash !== expectedPrev) {
      return {
        chainValid: false,
        verifiedCount,
        headHash: records[records.length - 1].sha256Hash
      };
    }

    const expectedHash = computeAuditHash({
      id: record.id,
      sequence: record.sequence,
      timestamp: record.timestamp,
      eventType: record.eventType,
      projectKey: record.projectKey,
      actorName: record.actorName,
      actorAccountId: record.actorAccountId,
      rootLotId: record.rootLotId,
      affectedLotIds: record.affectedLotIds,
      affectedIssueKeys: record.affectedIssueKeys,
      reasonCode: record.reasonCode,
      notes: record.notes,
      jiraCommentsPosted: record.jiraCommentsPosted,
      prevHash: record.prevHash
    });

    if (record.sha256Hash !== expectedHash) {
      return {
        chainValid: false,
        verifiedCount,
        headHash: records[records.length - 1].sha256Hash
      };
    }

    expectedPrev = record.sha256Hash;
    verifiedCount += 1;
  }

  return {
    chainValid: true,
    verifiedCount,
    headHash: expectedPrev
  };
}

export async function fetchCurrentActor(context?: ResolverContext): Promise<{
  actorName: string;
  actorAccountId: string;
}> {
  const fallbackAccountId = context?.accountId?.trim() || 'jira-session-user';
  const shortId =
    fallbackAccountId.length > 10 ? fallbackAccountId.slice(-6) : fallbackAccountId;

  try {
    const res = await api.asUser().requestJira(route`/rest/api/3/myself`, {
      headers: { Accept: 'application/json' }
    });
    if (res.ok) {
      const me = (await res.json()) as {
        accountId?: string;
        displayName?: string;
      };
      const resolvedAccountId = me.accountId?.trim() || fallbackAccountId;
      const resolvedName = me.displayName?.trim();
      if (resolvedName) {
        return {
          actorName: resolvedName,
          actorAccountId: resolvedAccountId
        };
      }
      const resolvedShort =
        resolvedAccountId.length > 10 ? resolvedAccountId.slice(-6) : resolvedAccountId;
      return {
        actorName: `QA Signer (${resolvedShort})`,
        actorAccountId: resolvedAccountId
      };
    }
  } catch {
    // Fall back cleanly if user profile lookup is unavailable in the current invocation context.
  }

  return {
    actorName: `QA Signer (${shortId})`,
    actorAccountId: fallbackAccountId
  };
}

export async function appendAuditRecord(params: {
  context?: ResolverContext;
  projectKey: string;
  eventType: AuditEventType;
  rootLotId: string;
  affectedLotIds: string[];
  affectedIssueKeys: string[];
  reasonCode: string;
  notes: string;
  jiraCommentsPosted: number;
}): Promise<ComplianceAuditRecord> {
  const key = auditKey(params.projectKey);
  const existing = ((await kvs.get(key)) as ComplianceAuditRecord[] | undefined) ?? [];
  const prevHash =
    existing.length > 0 ? existing[existing.length - 1].sha256Hash : GENESIS_HASH;
  const sequence = existing.length + 1;
  const timestamp = new Date().toISOString();
  const actor = await fetchCurrentActor(params.context);

  const unsignedRecord: Omit<ComplianceAuditRecord, 'sha256Hash'> = {
    id: `AUD-${params.projectKey}-${String(sequence).padStart(4, '0')}`,
    sequence,
    timestamp,
    eventType: params.eventType,
    action: params.eventType,
    projectKey: params.projectKey,
    actorName: actor.actorName,
    actorDisplayName: actor.actorName,
    actorAccountId: actor.actorAccountId,
    rootLotId: params.rootLotId,
    affectedLotIds: params.affectedLotIds,
    affectedIssueKeys: params.affectedIssueKeys,
    reasonCode: params.reasonCode,
    notes: params.notes,
    jiraCommentsPosted: params.jiraCommentsPosted,
    prevHash
  };

  const fullRecord: ComplianceAuditRecord = {
    ...unsignedRecord,
    sha256Hash: computeAuditHash(unsignedRecord)
  };

  await kvs.set(key, [...existing, fullRecord]);
  return fullRecord;
}

export async function getComplianceAuditLogService(
  projectKey: string
): Promise<ComplianceAuditResponse> {
  const rawRecords =
    ((await kvs.get(auditKey(projectKey))) as ComplianceAuditRecord[] | undefined) ?? [];
  const records = rawRecords.map((rec) => ({
    ...rec,
    action: rec.action ?? rec.eventType,
    actorDisplayName: rec.actorDisplayName ?? rec.actorName
  }));
  const verification = verifyAuditChain(records);

  return {
    projectKey,
    chainValid: verification.chainValid,
    verifiedCount: verification.verifiedCount,
    headHash: verification.headHash,
    records
  };
}

export async function fetchAccessibleProjects(): Promise<ProjectSummary[]> {
  try {
    const searchRes = await api
      .asUser()
      .requestJira(route`/rest/api/3/project/search?maxResults=25`, {
        headers: { Accept: 'application/json' }
      });
    if (!searchRes.ok) {
      return [];
    }
    const data = (await searchRes.json()) as {
      values?: Array<{ key: string; name: string; projectTypeKey?: string }>;
    };
    return (data.values ?? []).map((p) => ({
      key: p.key,
      name: p.name,
      projectTypeKey: p.projectTypeKey
    }));
  } catch {
    return [];
  }
}

export function selectPreferredIssueTypeId(issueTypes: JiraIssueTypeEntry[]): string | null {
  const standardTypes = issueTypes.filter((t) => !t.subtask);
  if (standardTypes.length === 0) return null;

  const preferredOrder = ['task', 'story', 'bug', 'service request', 'incident', 'problem', 'change'];
  for (const name of preferredOrder) {
    const match = standardTypes.find((t) => t.name.toLowerCase() === name);
    if (match) return match.id;
  }
  return standardTypes[0].id;
}

export async function resolveCreatableIssueTypeId(
  projectKey: string,
  fallbackProjectIssueTypes?: JiraIssueTypeEntry[]
): Promise<string> {
  try {
    const metaRes = await api
      .asUser()
      .requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`, {
        headers: { Accept: 'application/json' }
      });
    if (metaRes.ok) {
      const metaData = (await metaRes.json()) as JiraCreateMetaIssueTypesResponse;
      const metaTypes = metaData.issueTypes ?? metaData.values ?? [];
      const selected = selectPreferredIssueTypeId(metaTypes);
      if (selected) {
        return selected;
      }
    }
  } catch {
    // Fallback to project metadata below.
  }

  const fallbackSelected = selectPreferredIssueTypeId(fallbackProjectIssueTypes ?? []);
  if (fallbackSelected) {
    return fallbackSelected;
  }

  throw new Error(`Project ${projectKey} has no standard non-subtask issue type available.`);
}

export async function resolveTargetProject(
  context: ResolverContext,
  requestedProjectKey?: unknown
): Promise<{
  projectKey: string;
  projectName: string;
  siteUrl: string;
  availableProjects: ProjectSummary[];
}> {
  const availableProjects = await fetchAccessibleProjects();

  let candidateKey =
    typeof requestedProjectKey === 'string' &&
    PROJECT_KEY_PATTERN.test(requestedProjectKey.trim().toUpperCase())
      ? requestedProjectKey.trim().toUpperCase()
      : context.extension?.project?.key;

  if (!candidateKey || !PROJECT_KEY_PATTERN.test(candidateKey)) {
    const capaProject = availableProjects.find((p) => p.key === 'CAPA');
    const invProject = availableProjects.find((p) => p.key === 'INV');
    candidateKey = capaProject?.key ?? invProject?.key ?? availableProjects[0]?.key;
  }

  if (!candidateKey || !PROJECT_KEY_PATTERN.test(candidateKey)) {
    throw new Error('No accessible Jira project found for LotPulse CAPA.');
  }

  const projectRes = await api.asUser().requestJira(route`/rest/api/3/project/${candidateKey}`, {
    headers: { Accept: 'application/json' }
  });

  if (!projectRes.ok) {
    const text = await projectRes.text();
    throw new Error(`Unable to load Jira project ${candidateKey} (${projectRes.status}): ${text}`);
  }

  const projectData = (await projectRes.json()) as JiraProjectResponse;
  const enrichedAvailable = availableProjects.some((p) => p.key === projectData.key)
    ? availableProjects
    : [{ key: projectData.key, name: projectData.name }, ...availableProjects];

  return {
    projectKey: projectData.key,
    projectName: projectData.name,
    siteUrl: context.siteUrl || parseOrigin(projectData.self),
    availableProjects: enrichedAvailable
  };
}

export async function ensureProjectEdges(
  projectKey: string,
  registry: LotRegistryState
): Promise<{ registry: LotRegistryState; edges: GenealogyEdge[] }> {
  if (!registry.seeded || registry.lots.length === 0) {
    return { registry, edges: [] };
  }

  const existingEdges = (await kvs.get(edgesKey(projectKey))) as GenealogyEdge[] | undefined;
  const edges: GenealogyEdge[] = existingEdges ?? registry.edges ?? [];

  if (edges.length > 0) {
    const parentsMap = new Map<string, string[]>();
    const childrenMap = new Map<string, string[]>();
    for (const edge of edges) {
      const children = childrenMap.get(edge.fromLotId) ?? [];
      if (!children.includes(edge.toLotId)) children.push(edge.toLotId);
      childrenMap.set(edge.fromLotId, children);

      const parents = parentsMap.get(edge.toLotId) ?? [];
      if (!parents.includes(edge.fromLotId)) parents.push(edge.fromLotId);
      parentsMap.set(edge.toLotId, parents);
    }

    let changed = false;
    const syncedLots = registry.lots.map((lot) => {
      const nextParents = parentsMap.get(lot.lotId) ?? [];
      const nextChildren = childrenMap.get(lot.lotId) ?? [];
      const sameParents =
        lot.parentLotIds.length === nextParents.length &&
        lot.parentLotIds.every((id, i) => id === nextParents[i]);
      const sameChildren =
        lot.childLotIds.length === nextChildren.length &&
        lot.childLotIds.every((id, i) => id === nextChildren[i]);

      if (!sameParents || !sameChildren) {
        changed = true;
        return {
          ...lot,
          parentLotIds: nextParents,
          childLotIds: nextChildren
        };
      }
      return lot;
    });

    if (changed || !registry.edges || registry.edges.length === 0) {
      const updatedRegistry: LotRegistryState = {
        ...registry,
        lots: syncedLots,
        edges
      };
      await kvs.set(registryKey(projectKey), updatedRegistry);
      return { registry: updatedRegistry, edges };
    }
  }

  return { registry: { ...registry, edges }, edges };
}

export async function refreshLiveJiraStatuses(
  registry: LotRegistryState
): Promise<LotRegistryState> {
  if (!registry.seeded || registry.lots.length === 0) {
    return registry;
  }

  const validKeys = registry.lots
    .map((lot) => lot.jiraIssueKey)
    .filter((key) => /^[A-Z][A-Z0-9_]+-\d+$/.test(key));

  if (validKeys.length === 0) {
    return registry;
  }

  try {
    const jql = `key in (${validKeys.join(',')})`;
    const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        jql,
        maxResults: 50,
        fields: ['summary', 'status']
      })
    });

    if (!res.ok) {
      return registry;
    }

    const data = (await res.json()) as JiraSearchJqlResponse;
    const byKey = new Map<string, { summary?: string; status?: string }>();
    for (const issue of data.issues ?? []) {
      byKey.set(issue.key, {
        summary: issue.fields?.summary,
        status: issue.fields?.status?.name
      });
    }

    const updatedLots = registry.lots.map((lot) => {
      const live = byKey.get(lot.jiraIssueKey);
      if (!live) return lot;
      return {
        ...lot,
        jiraSummary: live.summary ?? lot.jiraSummary,
        jiraStatus: live.status ?? lot.jiraStatus
      };
    });

    return {
      ...registry,
      lots: updatedLots
    };
  } catch {
    return registry;
  }
}

export async function linkJiraIssuePairs(
  pairs: Array<{ inwardIssueKey: string; outwardIssueKey: string }>
): Promise<void> {
  if (pairs.length === 0) return;

  try {
    const linkTypeRes = await api.asUser().requestJira(route`/rest/api/3/issueLinkType`, {
      headers: { Accept: 'application/json' }
    });
    if (!linkTypeRes.ok) return;

    const linkTypeData = (await linkTypeRes.json()) as {
      issueLinkTypes?: Array<{ name: string }>;
    };
    const linkTypeName =
      linkTypeData.issueLinkTypes?.find((t) => t.name.toLowerCase() === 'relates')?.name ??
      linkTypeData.issueLinkTypes?.[0]?.name;

    if (!linkTypeName) return;

    for (const pair of pairs) {
      await api.asUser().requestJira(route`/rest/api/3/issueLink`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          type: { name: linkTypeName },
          inwardIssue: { key: pair.inwardIssueKey },
          outwardIssue: { key: pair.outwardIssueKey }
        })
      });
    }
  } catch {
    // Issue linking is supplemental; never block primary workflows if restricted.
  }
}

export async function postJiraAdfComment(
  issueKey: string,
  paragraphs: string[],
  metadataLines: string[]
): Promise<boolean> {
  try {
    const commentRes = await api
      .asUser()
      .requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          body: buildAdfDocument(paragraphs, metadataLines)
        })
      });
    return commentRes.ok;
  } catch {
    return false;
  }
}

export function traverseBlastRadius(
  lots: LotRecord[],
  edges: GenealogyEdge[],
  focusLotId: string
): {
  upstreamRootCausePath: string[];
  downstreamLotIds: string[];
  upstreamEdgeIds: Set<string>;
  downstreamEdgeIds: Set<string>;
} {
  const lotSet = new Set(lots.map((l) => l.lotId));
  if (!lotSet.has(focusLotId)) {
    return {
      upstreamRootCausePath: [],
      downstreamLotIds: [],
      upstreamEdgeIds: new Set(),
      downstreamEdgeIds: new Set()
    };
  }

  const upstreamVisited = new Set<string>([focusLotId]);
  const upstreamQueue: string[] = [focusLotId];
  const upstreamEdgeIds = new Set<string>();

  while (upstreamQueue.length > 0) {
    const current = upstreamQueue.shift()!;
    for (const edge of edges) {
      if (edge.toLotId === current) {
        upstreamEdgeIds.add(edge.id);
        if (!upstreamVisited.has(edge.fromLotId)) {
          upstreamVisited.add(edge.fromLotId);
          upstreamQueue.push(edge.fromLotId);
        }
      }
    }
  }

  const tierById = new Map(lots.map((l) => [l.lotId, NODE_TIER_MAP[l.nodeType]]));
  const upstreamRootCausePath = Array.from(upstreamVisited).sort(
    (a, b) => (tierById.get(a) ?? 0) - (tierById.get(b) ?? 0)
  );

  const downstreamVisited = new Set<string>();
  const downstreamQueue: string[] = [focusLotId];
  const downstreamEdgeIds = new Set<string>();

  while (downstreamQueue.length > 0) {
    const current = downstreamQueue.shift()!;
    for (const edge of edges) {
      if (edge.fromLotId === current) {
        downstreamEdgeIds.add(edge.id);
        if (!downstreamVisited.has(edge.toLotId)) {
          downstreamVisited.add(edge.toLotId);
          downstreamQueue.push(edge.toLotId);
        }
      }
    }
  }

  const downstreamLotIds = Array.from(downstreamVisited).sort(
    (a, b) => (tierById.get(a) ?? 0) - (tierById.get(b) ?? 0)
  );

  return {
    upstreamRootCausePath,
    downstreamLotIds,
    upstreamEdgeIds,
    downstreamEdgeIds
  };
}

export function buildBlastRadiusGraphPayload(
  registry: LotRegistryState,
  edges: GenealogyEdge[],
  requestedRootLotId?: unknown
): BlastRadiusGraphResponse {
  if (!registry.seeded || registry.lots.length === 0) {
    return {
      projectKey: registry.projectKey,
      projectName: registry.projectName,
      siteUrl: registry.siteUrl,
      seeded: false,
      rootLotId: '',
      nodes: [],
      edges: [],
      upstreamRootCausePath: [],
      downstreamLotIds: [],
      totals: {
        impactedBatches: 0,
        shipmentsAtRisk: 0,
        exposedPacks: 0,
        downstreamNodeCount: 0,
        containedNodes: 0,
        uncontainedNodes: 0
      }
    };
  }

  const requested = typeof requestedRootLotId === 'string' ? requestedRootLotId.trim() : '';
  const rootCandidate =
    registry.lots.find((l) => l.lotId === requested) ??
    registry.lots.find((l) => l.nodeType === 'API_RAW_MATERIAL') ??
    registry.lots[0];

  const focusLotId = rootCandidate.lotId;
  const {
    upstreamRootCausePath,
    downstreamLotIds,
    upstreamEdgeIds,
    downstreamEdgeIds
  } = traverseBlastRadius(registry.lots, edges, focusLotId);

  const upstreamSet = new Set(upstreamRootCausePath);
  const downstreamSet = new Set(downstreamLotIds);

  const nodes: BlastRadiusNode[] = registry.lots.map((lot) => ({
    ...lot,
    tier: NODE_TIER_MAP[lot.nodeType],
    isFocus: lot.lotId === focusLotId,
    inUpstreamPath: upstreamSet.has(lot.lotId),
    inDownstreamBlast: downstreamSet.has(lot.lotId)
  }));

  const graphEdges: BlastRadiusEdge[] = edges.map((edge) => ({
    ...edge,
    highlighted: downstreamEdgeIds.has(edge.id)
      ? 'DOWNSTREAM'
      : upstreamEdgeIds.has(edge.id)
        ? 'UPSTREAM'
        : 'NONE'
  }));

  const blastScopeIds = new Set<string>([focusLotId, ...downstreamLotIds]);
  const scopeLots = registry.lots.filter((l) => blastScopeIds.has(l.lotId));
  const finishedBatchesInScope = scopeLots.filter((l) => l.nodeType === 'FINISHED_BATCH');
  const shipmentsInScope = scopeLots.filter((l) => l.nodeType === 'DISTRIBUTOR_SHIPMENT');

  const exposedPacks =
    finishedBatchesInScope.length > 0
      ? finishedBatchesInScope.reduce((sum, l) => sum + l.affectedUnits, 0)
      : shipmentsInScope.reduce((sum, l) => sum + l.affectedUnits, 0);

  const containedNodes = scopeLots.filter(
    (l) => l.quarantineStatus === 'QUARANTINED' || l.quarantineStatus === 'HOLD_QA'
  ).length;
  const uncontainedNodes = scopeLots.filter(
    (l) => l.quarantineStatus === 'RECALL_ACTIVE' || l.quarantineStatus === 'CLEARED'
  ).length;

  return {
    projectKey: registry.projectKey,
    projectName: registry.projectName,
    siteUrl: registry.siteUrl,
    seeded: true,
    rootLotId: focusLotId,
    nodes,
    edges: graphEdges,
    upstreamRootCausePath,
    downstreamLotIds,
    totals: {
      impactedBatches: finishedBatchesInScope.length,
      shipmentsAtRisk: shipmentsInScope.length,
      exposedPacks,
      downstreamNodeCount: downstreamLotIds.length,
      containedNodes,
      uncontainedNodes
    }
  };
}

export async function getBlastRadiusGraphService(params: {
  context: ResolverContext;
  projectKey?: unknown;
  rootLotId?: unknown;
}): Promise<BlastRadiusGraphResponse> {
  const projectInfo = await resolveTargetProject(params.context, params.projectKey);
  const existing = (await kvs.get(registryKey(projectInfo.projectKey))) as
    | LotRegistryState
    | undefined;

  if (!existing || !existing.seeded || existing.lots.length === 0) {
    return buildBlastRadiusGraphPayload(
      {
        projectKey: projectInfo.projectKey,
        projectName: projectInfo.projectName,
        siteUrl: projectInfo.siteUrl,
        seeded: false,
        lots: []
      },
      [],
      params.rootLotId
    );
  }

  const hydrated: LotRegistryState = {
    ...existing,
    projectName: projectInfo.projectName || existing.projectName,
    siteUrl: projectInfo.siteUrl || existing.siteUrl
  };

  const { registry: withEdges, edges } = await ensureProjectEdges(projectInfo.projectKey, hydrated);
  const refreshed = await refreshLiveJiraStatuses(withEdges);

  return buildBlastRadiusGraphPayload(refreshed, edges, params.rootLotId);
}

export async function executeQuarantineCascadeService(params: {
  context: ResolverContext;
  projectKey?: unknown;
  rootLotId: string;
  reasonCode: string;
  notes?: string;
}): Promise<QuarantineCascadeResponse> {
  const rootLotId = params.rootLotId.trim();
  const reasonCode = params.reasonCode.trim();
  const notes = (params.notes ?? '').trim().slice(0, 500);

  if (!LOT_ID_PATTERN.test(rootLotId)) {
    throw new Error('Valid rootLotId is required to execute blast-radius quarantine.');
  }
  if (!reasonCode || reasonCode.length > 80) {
    throw new Error('QA Reason Code is required under 21 CFR Part 11 quarantine controls.');
  }

  const projectInfo = await resolveTargetProject(params.context, params.projectKey);
  const key = registryKey(projectInfo.projectKey);
  const existing = (await kvs.get(key)) as LotRegistryState | undefined;

  if (!existing || !existing.seeded || existing.lots.length === 0) {
    throw new Error(`No LotPulse production lots registered for project ${projectInfo.projectKey}.`);
  }

  const { registry: synced, edges } = await ensureProjectEdges(projectInfo.projectKey, {
    ...existing,
    projectName: projectInfo.projectName || existing.projectName,
    siteUrl: projectInfo.siteUrl || existing.siteUrl
  });

  const focusLot = synced.lots.find((l) => l.lotId === rootLotId);
  if (!focusLot) {
    throw new Error(`Lot ${rootLotId} was not found in project ${projectInfo.projectKey}.`);
  }

  const { downstreamLotIds } = traverseBlastRadius(synced.lots, edges, rootLotId);
  const cascadeTargetIds = new Set<string>([rootLotId, ...downstreamLotIds]);

  const actor = await fetchCurrentActor(params.context);
  const actionTimestamp = new Date().toISOString();

  const updatedLots = synced.lots.map((lot) => {
    if (!cascadeTargetIds.has(lot.lotId)) {
      return lot;
    }
    const targetStatus: QuarantineStatus =
      lot.nodeType === 'DISTRIBUTOR_SHIPMENT' ? 'HOLD_QA' : 'QUARANTINED';
    return {
      ...lot,
      quarantineStatus: targetStatus
    };
  });

  const updatedRegistry: LotRegistryState = {
    ...synced,
    lots: updatedLots
  };
  await kvs.set(key, updatedRegistry);

  const impactedLots = updatedLots.filter((l) => cascadeTargetIds.has(l.lotId));
  const commentedIssueKeys: string[] = [];

  for (const lot of impactedLots) {
    const ok = await postJiraAdfComment(
      lot.jiraIssueKey,
      [
        `[LotPulse CAPA · 21 CFR Part 11 QA Quarantine Cascade] Node ${lot.lotId} placed under ${lot.quarantineStatus} triggered from root trace ${rootLotId}.`
      ],
      [
        `QA Reason Code: ${reasonCode}`,
        `Origin Root Lot: ${rootLotId}`,
        `Resulting State: ${lot.quarantineStatus}`,
        `Impacted Volume: ${lot.affectedUnits.toLocaleString('en-US')} ${lot.unitLabel}`,
        `Facility: ${lot.facility}`,
        `Authorized By: ${actor.actorName} (${actor.actorAccountId})`,
        `Timestamp (UTC): ${actionTimestamp}`,
        ...(notes ? [`CAPA QA Notes: ${notes}`] : [])
      ]
    );
    if (ok) {
      commentedIssueKeys.push(lot.jiraIssueKey);
    }
  }

  const affectedLotIds = impactedLots.map((l) => l.lotId);
  const affectedIssueKeys = impactedLots.map((l) => l.jiraIssueKey);

  const auditRecord = await appendAuditRecord({
    context: params.context,
    projectKey: projectInfo.projectKey,
    eventType: 'CASCADE_QUARANTINE',
    rootLotId,
    affectedLotIds,
    affectedIssueKeys,
    reasonCode,
    notes: notes || `Cascaded downstream containment from ${rootLotId}.`,
    jiraCommentsPosted: commentedIssueKeys.length
  });

  const refreshed = await refreshLiveJiraStatuses(updatedRegistry);
  const graph = buildBlastRadiusGraphPayload(refreshed, edges, rootLotId);

  return {
    registry: {
      ...refreshed,
      availableProjects: projectInfo.availableProjects
    },
    graph,
    auditRecord,
    quarantinedLotIds: affectedLotIds,
    commentedIssueKeys
  };
}

export async function createCapaActionPlanService(params: {
  context: ResolverContext;
  projectKey?: unknown;
  rootLotId?: unknown;
  planTitle?: string;
  ownerNotes?: string;
}): Promise<CreateCapaPlanResponse> {
  const projectInfo = await resolveTargetProject(params.context, params.projectKey);
  const registry = (await kvs.get(registryKey(projectInfo.projectKey))) as
    | LotRegistryState
    | undefined;

  if (!registry || !registry.seeded || registry.lots.length === 0) {
    throw new Error(
      `Project ${projectInfo.projectKey} must have registered production lots before creating a CAPA investigation plan.`
    );
  }

  const { registry: synced, edges } = await ensureProjectEdges(projectInfo.projectKey, registry);
  const graph = buildBlastRadiusGraphPayload(synced, edges, params.rootLotId);
  const focusLot =
    synced.lots.find((l) => l.lotId === graph.rootLotId) ??
    synced.lots.find((l) => l.nodeType === 'API_RAW_MATERIAL') ??
    synced.lots[0];

  const projectRes = await api
    .asUser()
    .requestJira(route`/rest/api/3/project/${projectInfo.projectKey}`, {
      headers: { Accept: 'application/json' }
    });
  const projectData = projectRes.ok
    ? ((await projectRes.json()) as JiraProjectResponse)
    : undefined;
  const issueTypeId = await resolveCreatableIssueTypeId(
    projectInfo.projectKey,
    projectData?.issueTypes
  );

  const cleanTitle = (params.planTitle ?? '').trim() || `Class I Recall CAPA Investigation — ${focusLot.lotId}`;
  const cleanNotes =
    (params.ownerNotes ?? '').trim() ||
    `Formal ICH Q10 / 21 CFR 211.192 root-cause investigation and 30-day effectiveness verification across ${graph.downstreamLotIds.length} downstream nodes (${graph.totals.exposedPacks.toLocaleString('en-US')} exposed packs).`;

  const taskSpecs: Array<{
    phase: CapaPlanIssueRef['phase'];
    summary: string;
    paragraphs: string[];
    bullets: string[];
    labels: string[];
  }> = [
    {
      phase: 'ROOT_CAUSE_CAPA',
      summary: `[CAPA-RCA] Root-Cause Deviation & Supplier Audit (${focusLot.lotId})`,
      paragraphs: [
        `Structured GMP Root-Cause Investigation for recall origin ${focusLot.lotId} (${focusLot.name}).`,
        cleanNotes
      ],
      bullets: [
        `Origin Lot / Asset: ${focusLot.lotId} (${focusLot.jiraIssueKey})`,
        `Deviation Reference: ${focusLot.deviationCode}`,
        `Upstream Path: ${graph.upstreamRootCausePath.join(' -> ')}`,
        `Downstream Blast Radius: ${graph.downstreamLotIds.join(', ') || 'None'}`,
        `Exposed Volume: ${graph.totals.exposedPacks.toLocaleString('en-US')} blister packs`
      ],
      labels: ['lotpulse-capa', 'capa-root-cause', focusLot.lotId.toLowerCase()]
    },
    {
      phase: 'EFFECTIVENESS_CHECK',
      summary: `[CAPA-EC] 30-Day Quarantine Containment & Effectiveness Check (${focusLot.lotId})`,
      paragraphs: [
        `Effectiveness Verification protocol confirming physical stock reconciliation, distributor quarantine acknowledgement, and reactor cleaning validation before lot release.`,
        cleanNotes
      ],
      bullets: [
        `Origin Lot / Asset: ${focusLot.lotId} (${focusLot.jiraIssueKey})`,
        `Impacted Batches: ${graph.totals.impactedBatches}`,
        `Shipments at Risk: ${graph.totals.shipmentsAtRisk}`,
        `Contained Nodes Verified: ${graph.totals.containedNodes}/${graph.totals.containedNodes + graph.totals.uncontainedNodes}`
      ],
      labels: ['lotpulse-capa', 'capa-effectiveness-check', focusLot.lotId.toLowerCase()]
    }
  ];

  const createdIssues: CapaPlanIssueRef[] = [];
  const linkPairs: Array<{ inwardIssueKey: string; outwardIssueKey: string }> = [];

  for (const spec of taskSpecs) {
    const createRes = await api.asUser().requestJira(route`/rest/api/3/issue`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        fields: {
          project: { key: projectInfo.projectKey },
          issuetype: { id: issueTypeId },
          summary: spec.summary,
          description: buildAdfDocument(spec.paragraphs, spec.bullets),
          labels: spec.labels
        }
      })
    });

    if (!createRes.ok) {
      const errText = await createRes.text();
      throw new Error(
        `Failed to create CAPA task in ${projectInfo.projectKey} (${createRes.status}): ${errText}`
      );
    }

    const created = (await createRes.json()) as JiraIssueCreatedResponse;
    createdIssues.push({
      issueKey: created.key,
      issueId: created.id,
      summary: spec.summary,
      phase: spec.phase,
      status: 'To Do'
    });
    linkPairs.push({
      inwardIssueKey: focusLot.jiraIssueKey,
      outwardIssueKey: created.key
    });
  }

  await linkJiraIssuePairs(linkPairs);

  const postedComment = await postJiraAdfComment(
    focusLot.jiraIssueKey,
    [
      `[LotPulse CAPA Action Plan Created] ${cleanTitle}`,
      `Linked corrective & preventive action items generated in ${projectInfo.projectKey}.`
    ],
    createdIssues.map((item) => `${item.phase}: ${item.issueKey} — ${item.summary}`)
  );

  const createdAt = new Date().toISOString();
  const plan: CapaInvestigationPlanRecord = {
    id: `CAPA-PLAN-${projectInfo.projectKey}-${Date.now().toString(36).toUpperCase()}`,
    createdAt,
    projectKey: projectInfo.projectKey,
    rootLotId: focusLot.lotId,
    linkedRecallIssueKey: focusLot.jiraIssueKey,
    title: cleanTitle,
    ownerNotes: cleanNotes,
    createdIssues
  };

  const existingPlans =
    ((await kvs.get(capaPlansKey(projectInfo.projectKey))) as
      | CapaInvestigationPlanRecord[]
      | undefined) ?? [];
  await kvs.set(capaPlansKey(projectInfo.projectKey), [plan, ...existingPlans]);

  const auditRecord = await appendAuditRecord({
    context: params.context,
    projectKey: projectInfo.projectKey,
    eventType: 'CAPA_PLAN_CREATED',
    rootLotId: focusLot.lotId,
    affectedLotIds: [focusLot.lotId, ...graph.downstreamLotIds],
    affectedIssueKeys: [focusLot.jiraIssueKey, ...createdIssues.map((i) => i.issueKey)],
    reasonCode: 'ICH-Q10-CAPA-INIT',
    notes: `${cleanTitle} (${createdIssues.map((i) => i.issueKey).join(', ')})`,
    jiraCommentsPosted: postedComment ? 1 : 0
  });

  return {
    plan,
    auditRecord
  };
}

function scoreConfluenceSpace(s: ConfluenceSpaceSummary): number {
  const key = s.key.toUpperCase();
  if (key === 'QMS') return 0;
  if (/qms|gmp|pharma|regulatory/i.test(s.name)) return 1;
  if (key === 'CAPA' || key === 'QA') return 2;
  if (s.type === 'global' && key !== 'EO') return 3;
  if (s.type === 'global') return 4;
  return 5;
}

export async function listConfluenceSpacesService(): Promise<{
  confluenceReady: boolean;
  spaces: ConfluenceSpaceSummary[];
  error?: string;
}> {
  try {
    const res = await api
      .asUser()
      .requestConfluence(route`/wiki/api/v2/spaces?type=global&limit=50`, {
        headers: { Accept: 'application/json' }
      });

    if (!res.ok) {
      const text = await res.text();
      return {
        confluenceReady: false,
        spaces: [],
        error: `Confluence spaces API returned ${res.status}: ${text.slice(0, 180)}`
      };
    }

    const data = (await res.json()) as ConfluenceSpacesV2Response;
    const spaces: ConfluenceSpaceSummary[] = (data.results ?? [])
      .map((s) => ({
        id: String(s.id),
        key: s.key,
        name: s.name,
        type: s.type ?? 'global'
      }))
      .sort((a, b) => scoreConfluenceSpace(a) - scoreConfluenceSpace(b));

    return {
      confluenceReady: true,
      spaces
    };
  } catch (err) {
    return {
      confluenceReady: false,
      spaces: [],
      error: err instanceof Error ? err.message : 'Unable to reach Confluence v2 spaces API.'
    };
  }
}

export async function generateFdaRecallDossierService(params: {
  context: ResolverContext;
  projectKey?: unknown;
  rootLotId?: unknown;
  spaceKey?: string;
  alertClassification?: string;
}): Promise<GenerateFdaDossierResponse> {
  const projectInfo = await resolveTargetProject(params.context, params.projectKey);
  const registry = (await kvs.get(registryKey(projectInfo.projectKey))) as
    | LotRegistryState
    | undefined;

  if (!registry || !registry.seeded || registry.lots.length === 0) {
    throw new Error(
      `Project ${projectInfo.projectKey} must have registered production lots before generating a Confluence Regulatory Recall Dossier.`
    );
  }

  const { registry: synced, edges } = await ensureProjectEdges(projectInfo.projectKey, registry);
  const refreshed = await refreshLiveJiraStatuses(synced);
  const graph = buildBlastRadiusGraphPayload(refreshed, edges, params.rootLotId);
  const focusLot =
    refreshed.lots.find((l) => l.lotId === graph.rootLotId) ??
    refreshed.lots.find((l) => l.nodeType === 'API_RAW_MATERIAL') ??
    refreshed.lots[0];

  const spaceProbe = await listConfluenceSpacesService();
  if (!spaceProbe.confluenceReady || spaceProbe.spaces.length === 0) {
    throw new Error(
      spaceProbe.error ||
        'No accessible Confluence space found. Confirm Confluence is enabled and LotPulse is installed on Confluence.'
    );
  }

  const requestedSpaceKey = (params.spaceKey ?? '').trim().toUpperCase();
  const targetSpace =
    (requestedSpaceKey
      ? spaceProbe.spaces.find((s) => s.key.toUpperCase() === requestedSpaceKey)
      : undefined) ??
    spaceProbe.spaces.find((s) => s.key.toUpperCase() === 'QMS') ??
    spaceProbe.spaces.find((s) => /qms|gmp|pharma|regulatory/i.test(s.name)) ??
    spaceProbe.spaces.find(
      (s) => s.type === 'global' && (s.key.toUpperCase() === 'CAPA' || s.key.toUpperCase() === 'QA')
    ) ??
    spaceProbe.spaces.find((s) => s.type === 'global') ??
    spaceProbe.spaces[0];

  const auditBefore = await getComplianceAuditLogService(projectInfo.projectKey);
  const plans =
    ((await kvs.get(capaPlansKey(projectInfo.projectKey))) as
      | CapaInvestigationPlanRecord[]
      | undefined) ?? [];

  const createdAt = new Date().toISOString();
  const compactStamp = createdAt.replace(/[:.]/g, '').slice(0, 15);
  const classification = (params.alertClassification ?? '').trim() || 'FDA Class I / EU GMP Annex 16 Field Alert';
  const pageTitle = `FDA Recall Dossier — ${focusLot.lotId} (${projectInfo.projectKey} · ${compactStamp})`;

  const siteBase = (projectInfo.siteUrl || refreshed.siteUrl || 'https://one-atlas-crto.atlassian.net').replace(/\/$/, '');

  const nodeTypeLabels: Record<string, string> = {
    API_RAW_MATERIAL: 'API Raw Material',
    EQUIPMENT_UNIT: 'Equipment Unit',
    FINISHED_BATCH: 'Finished Batch',
    DISTRIBUTOR_SHIPMENT: 'Distributor Shipment'
  };

  const statusLabels: Record<string, { label: string; colour: string }> = {
    QUARANTINED: { label: 'QUARANTINED', colour: 'Red' },
    RECALL_ACTIVE: { label: 'RECALL ACTIVE', colour: 'Red' },
    HOLD_QA: { label: 'HOLD QA', colour: 'Yellow' },
    CLEARED: { label: 'CLEARED', colour: 'Green' }
  };

  const eventLabels: Record<string, string> = {
    SCENARIO_SEEDED: 'Registry Initialized',
    LOT_REGISTERED: 'Lot Registered',
    STATUS_UPDATED: 'Status Updated',
    CASCADE_QUARANTINE: 'Cascade Quarantine',
    CAPA_PLAN_CREATED: 'CAPA Plan Created',
    FDA_DOSSIER_GENERATED: 'FDA Dossier Published'
  };

  const lotRowsXml = graph.nodes
    .map((n) => {
      const stageDisplay = nodeTypeLabels[n.nodeType] ?? n.nodeType.replace(/_/g, ' ');
      const statusMeta = statusLabels[n.quarantineStatus] ?? {
        label: n.quarantineStatus.replace(/_/g, ' '),
        colour: 'Grey'
      };
      const statusMacro =
        `<ac:structured-macro ac:name="status">` +
        `<ac:parameter ac:name="colour">${escapeXml(statusMeta.colour)}</ac:parameter>` +
        `<ac:parameter ac:name="title">${escapeXml(statusMeta.label)}</ac:parameter>` +
        `</ac:structured-macro>`;
      return (
        `<tr>` +
        `<td><code>${escapeXml(n.lotId)}</code></td>` +
        `<td>${escapeXml(n.name)}</td>` +
        `<td>${escapeXml(stageDisplay)}</td>` +
        `<td>${statusMacro}</td>` +
        `<td>${escapeXml(n.affectedUnits.toLocaleString('en-US'))} ${escapeXml(n.unitLabel)}</td>` +
        `<td><a href="${escapeXml(siteBase)}/browse/${escapeXml(n.jiraIssueKey)}">${escapeXml(n.jiraIssueKey)}</a> (${escapeXml(n.jiraStatus)})</td>` +
        `</tr>`
      );
    })
    .join('');

  const auditRowsXml = auditBefore.records
    .slice(-8)
    .map((r) => {
      const eventDisplay = eventLabels[r.eventType] ?? r.eventType.replace(/_/g, ' ');
      return (
        `<tr>` +
        `<td>#${r.sequence}</td>` +
        `<td><code>${escapeXml(r.timestamp.replace('T', ' ').slice(0, 19))} UTC</code></td>` +
        `<td>${escapeXml(eventDisplay)}</td>` +
        `<td><code>${escapeXml(r.reasonCode)}</code></td>` +
        `<td><code>${escapeXml(r.sha256Hash.slice(0, 16))}...</code></td>` +
        `</tr>`
      );
    })
    .join('');

  const capaListXml =
    plans.length === 0
      ? '<p>No standalone CAPA task plans logged yet for this space.</p>'
      : `<ul>${plans
          .slice(0, 5)
          .map(
            (p) =>
              `<li><strong>${escapeXml(p.title)}</strong> (${escapeXml(p.rootLotId)}): ${p.createdIssues
                .map((i) => `${escapeXml(i.issueKey)}`)
                .join(', ')}</li>`
          )
          .join('')}</ul>`;

  const storageBody = [
    `<h1>${escapeXml(classification)} — ${escapeXml(focusLot.lotId)}</h1>`,
    `<p><strong>Generated by LotPulse CAPA (21 CFR Part 11 Traceability Engine)</strong> on ${escapeXml(createdAt)} for Jira Space <code>${escapeXml(projectInfo.projectKey)}</code>.</p>`,
    `<h2>1. Executive Recall &amp; Blast-Radius Summary</h2>`,
    `<table data-layout="full-width" data-table-width="1800"><colgroup><col style="width: 240px;" /><col style="width: 720px;" /></colgroup><tbody>` +
      `<tr><th>Origin Lot / Asset</th><td><code>${escapeXml(focusLot.lotId)}</code> — ${escapeXml(focusLot.name)}</td></tr>` +
      `<tr><th>Root Jira Record</th><td><a href="${escapeXml(siteBase)}/browse/${escapeXml(focusLot.jiraIssueKey)}">${escapeXml(focusLot.jiraIssueKey)}</a></td></tr>` +
      `<tr><th>Deviation Reference</th><td>${escapeXml(focusLot.deviationCode)}</td></tr>` +
      `<tr><th>Upstream Root-Cause Path</th><td>${escapeXml(graph.upstreamRootCausePath.join(' -> '))}</td></tr>` +
      `<tr><th>Impacted Finished Batches</th><td>${graph.totals.impactedBatches}</td></tr>` +
      `<tr><th>Hospital Shipments at Risk</th><td>${graph.totals.shipmentsAtRisk}</td></tr>` +
      `<tr><th>Total Exposed Packs</th><td>${escapeXml(graph.totals.exposedPacks.toLocaleString('en-US'))} blister packs</td></tr>` +
      `<tr><th>Containment Status</th><td>${graph.totals.containedNodes} contained / ${graph.totals.uncontainedNodes} uncontained</td></tr>` +
      `</tbody></table>`,
    `<h2>2. Genealogy Trace &amp; Quarantine Matrix</h2>`,
    `<table data-layout="full-width" data-table-width="1800"><colgroup><col style="width: 150px;" /><col style="width: 280px;" /><col style="width: 170px;" /><col style="width: 145px;" /><col style="width: 165px;" /><col style="width: 185px;" /></colgroup><thead><tr><th>Lot ID</th><th>Material / Asset</th><th>Stage</th><th>Quarantine State</th><th>Affected Volume</th><th>Jira Record</th></tr></thead><tbody>${lotRowsXml}</tbody></table>`,
    `<h2>3. Linked CAPA Investigation Plans</h2>`,
    capaListXml,
    `<h2>4. 21 CFR Part 11 SHA-256 Audit Chain Digest</h2>`,
    `<p><strong>Chain Integrity Verified:</strong> ${auditBefore.chainValid ? 'VALID' : 'INVALID'} (${auditBefore.verifiedCount} records) · <strong>Head SHA-256:</strong> <code>${escapeXml(auditBefore.headHash)}</code></p>`,
    `<table data-layout="full-width" data-table-width="1800"><colgroup><col style="width: 70px;" /><col style="width: 210px;" /><col style="width: 195px;" /><col style="width: 210px;" /><col style="width: 210px;" /></colgroup><thead><tr><th>Seq</th><th>Timestamp (UTC)</th><th>Event</th><th>Reason Code</th><th>SHA-256 Prefix</th></tr></thead><tbody>${auditRowsXml}</tbody></table>`
  ].join('');

  const pageRes = await api.asUser().requestConfluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      spaceId: targetSpace.id,
      status: 'current',
      title: pageTitle,
      body: {
        representation: 'storage',
        value: storageBody
      }
    })
  });

  if (!pageRes.ok) {
    const errText = await pageRes.text();
    throw new Error(
      `Failed to publish Confluence FDA Recall Dossier in space ${targetSpace.key} (${pageRes.status}): ${errText}`
    );
  }

  const createdPage = (await pageRes.json()) as ConfluencePageV2Response;

  // Enforce Confluence Full-Width page appearance so regulatory matrices render without horizontal truncation
  for (const propKey of ['content-appearance-published', 'content-appearance-draft']) {
    try {
      await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${createdPage.id}/properties`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          key: propKey,
          value: 'full-width'
        })
      });
    } catch {
      // Non-fatal: table data-layout="full-width" still widens wide matrices
    }
  }
  const webuiPath = createdPage._links?.webui ?? `/spaces/${targetSpace.key}/pages/${createdPage.id}`;
  const baseOrigin = (createdPage._links?.base || `${siteBase}/wiki`).replace(/\/$/, '');
  const fullUrl = webuiPath.startsWith('http')
    ? webuiPath
    : `${baseOrigin}${webuiPath.startsWith('/') ? '' : '/'}${webuiPath}`;

  const commented = await postJiraAdfComment(
    focusLot.jiraIssueKey,
    [
      `[LotPulse CAPA Regulatory Dossier Published] FDA Class I Field Alert & 21 CFR Part 11 Dossier created in Confluence space ${targetSpace.key}.`
    ],
    [
      `Confluence Page Title: ${createdPage.title}`,
      `Confluence Page ID: ${createdPage.id}`,
      `Live Dossier URL: ${fullUrl}`,
      `Blast Radius Covered: ${graph.downstreamLotIds.length} downstream nodes (${graph.totals.exposedPacks.toLocaleString('en-US')} packs)`,
      `Audit Chain Head Hash: ${auditBefore.headHash}`
    ]
  );

  const dossier: FdaDossierRecord = {
    id: `DOS-${projectInfo.projectKey}-${createdPage.id}`,
    createdAt,
    projectKey: projectInfo.projectKey,
    rootLotId: focusLot.lotId,
    pageId: String(createdPage.id),
    title: createdPage.title,
    spaceId: targetSpace.id,
    spaceKey: targetSpace.key,
    spaceName: targetSpace.name,
    url: fullUrl,
    auditHeadHash: auditBefore.headHash,
    downstreamCount: graph.downstreamLotIds.length,
    exposedPacks: graph.totals.exposedPacks
  };

  const existingDossiers =
    ((await kvs.get(dossiersKey(projectInfo.projectKey))) as FdaDossierRecord[] | undefined) ?? [];
  await kvs.set(dossiersKey(projectInfo.projectKey), [dossier, ...existingDossiers]);

  const auditRecord = await appendAuditRecord({
    context: params.context,
    projectKey: projectInfo.projectKey,
    eventType: 'FDA_DOSSIER_GENERATED',
    rootLotId: focusLot.lotId,
    affectedLotIds: [focusLot.lotId, ...graph.downstreamLotIds],
    affectedIssueKeys: [focusLot.jiraIssueKey],
    reasonCode: 'FDA-21CFR-DOSSIER',
    notes: `Published Confluence Regulatory Dossier ${createdPage.id} in space ${targetSpace.key}: ${fullUrl}`,
    jiraCommentsPosted: commented ? 1 : 0
  });

  return {
    dossier,
    auditRecord,
    commentedIssueKey: commented ? focusLot.jiraIssueKey : null
  };
}

const ALLOWED_NODE_TYPES: ReadonlySet<LotNodeType> = new Set([
  'API_RAW_MATERIAL',
  'EQUIPMENT_UNIT',
  'FINISHED_BATCH',
  'DISTRIBUTOR_SHIPMENT'
]);

const ALLOWED_SEVERITIES: ReadonlySet<RecallSeverity> = new Set([
  'CLASS_I',
  'CLASS_II',
  'CLASS_III'
]);

const DEFAULT_UNIT_LABELS: Record<LotNodeType, string> = {
  API_RAW_MATERIAL: 'kg API',
  EQUIPMENT_UNIT: 'reactor line',
  FINISHED_BATCH: 'blister packs',
  DISTRIBUTOR_SHIPMENT: 'shipped packs'
};

function inferEdgeMeta(
  parentType: LotNodeType | undefined,
  childType: LotNodeType
): { relation: GenealogyEdge['relation']; processStep: string } {
  if (childType === 'DISTRIBUTOR_SHIPMENT') {
    return { relation: 'DISPATCHED_AS', processStep: 'Regional Cold-Chain Dispatch' };
  }
  if (parentType === 'API_RAW_MATERIAL' && childType === 'EQUIPMENT_UNIT') {
    return { relation: 'FED_INTO', processStep: 'Reactor Charging & Synthesis' };
  }
  return { relation: 'PROCESSED_INTO', processStep: 'Formulation & Blister Packaging' };
}

export async function registerLotsService(params: {
  context: ResolverContext;
  projectKey?: unknown;
  lotsInput: CustomLotInput[];
  reasonCode?: string;
  sourceLabel?: string;
}): Promise<RegisterLotsResponse> {
  if (!Array.isArray(params.lotsInput) || params.lotsInput.length === 0) {
    throw new Error('At least one lot entry is required for registration.');
  }
  if (params.lotsInput.length > 25) {
    throw new Error('Batch registration is limited to 25 lots per request.');
  }

  const projectInfo = await resolveTargetProject(params.context, params.projectKey);
  const regKey = registryKey(projectInfo.projectKey);
  const rawExisting = (await kvs.get(regKey)) as LotRegistryState | undefined;
  const now = new Date().toISOString();

  const baseState: LotRegistryState = rawExisting?.seeded
    ? (await ensureProjectEdges(projectInfo.projectKey, rawExisting)).registry
    : {
        projectKey: projectInfo.projectKey,
        projectName: projectInfo.projectName,
        siteUrl: projectInfo.siteUrl,
        seeded: true,
        seededAt: now,
        lots: [],
        edges: []
      };

  const projectRes = await api
    .asUser()
    .requestJira(route`/rest/api/3/project/${projectInfo.projectKey}`, {
      headers: { Accept: 'application/json' }
    });
  const projectData = projectRes.ok
    ? ((await projectRes.json()) as JiraProjectResponse)
    : undefined;
  const issueTypeId = await resolveCreatableIssueTypeId(
    projectInfo.projectKey,
    projectData?.issueTypes
  );

  const workingLots = [...baseState.lots];
  const workingEdges = [...(baseState.edges ?? [])];
  const existingLotIds = new Set(workingLots.map((l) => l.lotId));
  const createdLots: LotRecord[] = [];
  const skippedLotIds: string[] = [];
  const issueLinkPairs: Array<{ inwardIssueKey: string; outwardIssueKey: string }> = [];
  let resolvedSiteUrl = projectInfo.siteUrl || baseState.siteUrl;

  for (const rawItem of params.lotsInput) {
    const cleanLotId = (rawItem.lotId ?? '').trim().toUpperCase();
    if (!LOT_ID_PATTERN.test(cleanLotId)) {
      throw new Error(
        `Invalid lotId "${rawItem.lotId ?? ''}". Use 2-40 uppercase letters, digits, hyphens, or underscores.`
      );
    }

    if (existingLotIds.has(cleanLotId)) {
      skippedLotIds.push(cleanLotId);
      continue;
    }

    const materialName = (rawItem.materialName ?? '').trim();
    if (!materialName) {
      throw new Error(`Material/asset name is required for lot ${cleanLotId}.`);
    }

    const nodeType: LotNodeType = ALLOWED_NODE_TYPES.has(rawItem.nodeType)
      ? rawItem.nodeType
      : 'FINISHED_BATCH';
    const severity: RecallSeverity = ALLOWED_SEVERITIES.has(rawItem.severity)
      ? rawItem.severity
      : 'CLASS_II';
    const quarantineStatus: QuarantineStatus =
      rawItem.quarantineStatus && ALLOWED_STATUSES.has(rawItem.quarantineStatus)
        ? rawItem.quarantineStatus
        : severity === 'CLASS_I'
          ? 'RECALL_ACTIVE'
          : 'HOLD_QA';

    const parsedUnits = Number(rawItem.affectedUnits);
    const affectedUnits = Number.isFinite(parsedUnits) && parsedUnits >= 0 ? Math.round(parsedUnits) : 0;
    const unitLabel = (rawItem.unitLabel ?? '').trim() || DEFAULT_UNIT_LABELS[nodeType];
    const facility = (rawItem.plantLocation ?? '').trim() || 'Primary GMP Manufacturing Facility';
    const deviationCode = (rawItem.deviationCode ?? '').trim() || `CAPA-${cleanLotId}`;
    const parentLotId = (rawItem.parentLotId ?? '').trim().toUpperCase();
    const issueSummary =
      (rawItem.summary ?? '').trim() ||
      `[${severity.replace('_', ' ')}] ${cleanLotId} — ${materialName}`;

    const adfDescription = buildAdfDocument(
      [
        `Registered via LotPulse CAPA ${params.sourceLabel ?? 'ERP / Custom Lot Ingestion'} for GMP lot traceability.`,
        `Facility / Plant: ${facility}`
      ],
      [
        `Lot / Asset ID: ${cleanLotId}`,
        `Node Stage: ${nodeType}`,
        `Recall Classification: ${severity.replace('_', ' ')}`,
        `Quarantine State: ${quarantineStatus}`,
        `Upstream Parent Lot: ${parentLotId || 'None (Root Node)'}`,
        `Deviation / CAPA Ref: ${deviationCode}`,
        `Affected Volume: ${affectedUnits.toLocaleString('en-US')} ${unitLabel}`
      ]
    );

    const createRes = await api.asUser().requestJira(route`/rest/api/3/issue`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        fields: {
          project: { key: projectInfo.projectKey },
          issuetype: { id: issueTypeId },
          summary: issueSummary,
          description: adfDescription,
          labels: ['lotpulse-capa', severity.toLowerCase(), nodeType.toLowerCase()]
        }
      })
    });

    if (!createRes.ok) {
      const errText = await createRes.text();
      throw new Error(
        `Failed to create Jira issue for custom lot ${cleanLotId} (${createRes.status}): ${errText}`
      );
    }

    const createdIssue = (await createRes.json()) as JiraIssueCreatedResponse;
    resolvedSiteUrl = resolvedSiteUrl || parseOrigin(createdIssue.self);

    const parentLot = parentLotId
      ? workingLots.find((l) => l.lotId === parentLotId)
      : undefined;

    const record: LotRecord = {
      lotId: cleanLotId,
      name: materialName,
      nodeType,
      severity,
      quarantineStatus,
      affectedUnits,
      unitLabel,
      facility,
      deviationCode,
      summary: issueSummary,
      parentLotIds: parentLot ? [parentLot.lotId] : [],
      childLotIds: [],
      jiraIssueKey: createdIssue.key,
      jiraIssueId: createdIssue.id,
      jiraSummary: issueSummary,
      jiraStatus: 'To Do',
      seededAt: now
    };

    workingLots.push(record);
    createdLots.push(record);
    existingLotIds.add(cleanLotId);

    await kvs.set(issueIndexKey(createdIssue.key), {
      projectKey: projectInfo.projectKey,
      lotId: cleanLotId
    });

    if (parentLot) {
      if (!parentLot.childLotIds.includes(cleanLotId)) {
        parentLot.childLotIds = [...parentLot.childLotIds, cleanLotId];
      }
      const edgeMeta = inferEdgeMeta(parentLot.nodeType, nodeType);
      const edgeId = `${parentLot.lotId}->${cleanLotId}`;
      if (!workingEdges.some((e) => e.id === edgeId)) {
        workingEdges.push({
          id: edgeId,
          fromLotId: parentLot.lotId,
          toLotId: cleanLotId,
          relation: edgeMeta.relation,
          processStep: edgeMeta.processStep,
          createdAt: now
        });
      }
      issueLinkPairs.push({
        inwardIssueKey: parentLot.jiraIssueKey,
        outwardIssueKey: createdIssue.key
      });
    }
  }

  if (createdLots.length === 0) {
    const refreshed = await refreshLiveJiraStatuses(baseState);
    return {
      registry: {
        ...refreshed,
        availableProjects: projectInfo.availableProjects
      },
      createdLots: [],
      skippedLotIds,
      auditRecord: null
    };
  }

  await linkJiraIssuePairs(issueLinkPairs);
  await kvs.set(edgesKey(projectInfo.projectKey), workingEdges);

  const nextState: LotRegistryState = {
    ...baseState,
    siteUrl: resolvedSiteUrl,
    seeded: true,
    lots: workingLots,
    edges: workingEdges
  };
  await kvs.set(regKey, nextState);

  const auditRecord = await appendAuditRecord({
    context: params.context,
    projectKey: projectInfo.projectKey,
    eventType: 'LOT_REGISTERED',
    rootLotId: createdLots[0].lotId,
    affectedLotIds: createdLots.map((l) => l.lotId),
    affectedIssueKeys: createdLots.map((l) => l.jiraIssueKey),
    reasonCode: params.reasonCode || 'ERP-LOT-INGESTION',
    notes: `${params.sourceLabel ?? 'Custom Lot Registration'}: registered ${createdLots.length} lot node(s) (${createdLots.map((l) => l.lotId).join(', ')})${skippedLotIds.length > 0 ? `; skipped ${skippedLotIds.length} duplicate(s)` : ''}.`,
    jiraCommentsPosted: 0
  });

  const refreshed = await refreshLiveJiraStatuses(nextState);
  return {
    registry: {
      ...refreshed,
      availableProjects: projectInfo.availableProjects
    },
    createdLots,
    skippedLotIds,
    auditRecord
  };
}

export async function purgeSpaceRegistryService(params: {
  context: ResolverContext;
  projectKey?: unknown;
}): Promise<PurgeSpaceRegistryResponse> {
  const projectInfo = await resolveTargetProject(params.context, params.projectKey);
  const existing = (await kvs.get(registryKey(projectInfo.projectKey))) as
    | LotRegistryState
    | undefined;

  const issueKeysToDelete = (existing?.lots ?? [])
    .map((lot) => lot.jiraIssueKey)
    .filter((key) => typeof key === 'string' && key.trim().length > 0);

  await Promise.all(
    issueKeysToDelete.map((issueKey) =>
      kvs.delete(issueIndexKey(issueKey)).catch(() => undefined)
    )
  );

  await Promise.all([
    kvs.delete(registryKey(projectInfo.projectKey)).catch(() => undefined),
    kvs.delete(edgesKey(projectInfo.projectKey)).catch(() => undefined),
    kvs.delete(auditKey(projectInfo.projectKey)).catch(() => undefined),
    kvs.delete(capaPlansKey(projectInfo.projectKey)).catch(() => undefined),
    kvs.delete(dossiersKey(projectInfo.projectKey)).catch(() => undefined)
  ]);

  return {
    registry: {
      projectKey: projectInfo.projectKey,
      projectName: projectInfo.projectName,
      siteUrl: projectInfo.siteUrl,
      seeded: false,
      lots: [],
      edges: [],
      availableProjects: projectInfo.availableProjects
    },
    deletedLotCount: existing?.lots?.length ?? 0
  };
}
