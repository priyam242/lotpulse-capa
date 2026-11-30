import { createHash } from 'node:crypto';
import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import {
  buildCanonicalEdges,
  PHARMA_RECALL_EDGE_TEMPLATES,
  PHARMA_RECALL_SCENARIO_LOTS
} from './seedData';
import {
  AuditEventType,
  BlastRadiusEdge,
  BlastRadiusGraphResponse,
  BlastRadiusNode,
  ComplianceAuditRecord,
  ComplianceAuditResponse,
  GenealogyEdge,
  IssueGenealogyResponse,
  LotNodeType,
  LotRecord,
  LotRegistryState,
  ProjectSummary,
  QuarantineCascadeResponse,
  QuarantineStatus
} from './types';

const resolver = new Resolver();

const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9_]{0,19}$/;
const LOT_ID_PATTERN = /^[A-Z0-9_-]{2,40}$/;
const GENESIS_HASH = '0'.repeat(64);
const ALLOWED_STATUSES: ReadonlySet<QuarantineStatus> = new Set([
  'RECALL_ACTIVE',
  'QUARANTINED',
  'HOLD_QA',
  'CLEARED'
]);

const NODE_TIER_MAP: Record<LotNodeType, number> = {
  API_RAW_MATERIAL: 0,
  EQUIPMENT_UNIT: 1,
  FINISHED_BATCH: 2,
  DISTRIBUTOR_SHIPMENT: 3
};

interface JiraContextExtension {
  project?: { key?: string; id?: string };
  issue?: { key?: string; id?: string };
  type?: string;
}

interface ResolverContext {
  accountId?: string;
  siteUrl?: string;
  extension?: JiraContextExtension;
}

interface JiraProjectResponse {
  key: string;
  name: string;
  self: string;
  issueTypes?: Array<{
    id: string;
    name: string;
    subtask: boolean;
  }>;
}

interface JiraIssueTypeEntry {
  id: string;
  name: string;
  subtask?: boolean;
}

interface JiraCreateMetaIssueTypesResponse {
  issueTypes?: JiraIssueTypeEntry[];
  values?: JiraIssueTypeEntry[];
}

interface JiraIssueCreatedResponse {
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

function registryKey(projectKey: string): string {
  return `lotpulse:v1:project:${projectKey}:registry`;
}

function edgesKey(projectKey: string): string {
  return `lotpulse:v1:project:${projectKey}:edges`;
}

function auditKey(projectKey: string): string {
  return `lotpulse:v1:project:${projectKey}:audit`;
}

function issueIndexKey(issueKey: string): string {
  return `lotpulse:v1:issue:${issueKey}`;
}

function parseOrigin(url?: string): string {
  if (!url) return '';
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

function buildAdfDocument(paragraphs: string[], metadataLines: string[]) {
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

function computeAuditHash(record: Omit<ComplianceAuditRecord, 'sha256Hash'>): string {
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

function verifyAuditChain(records: ComplianceAuditRecord[]): {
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

async function fetchCurrentActor(context?: ResolverContext): Promise<{
  actorName: string;
  actorAccountId: string;
}> {
  const accountId = context?.accountId?.trim() || 'jira-session-user';
  const shortId = accountId.length > 10 ? accountId.slice(-6) : accountId;
  return {
    actorName: `QA Signer (${shortId})`,
    actorAccountId: accountId
  };
}

async function appendAuditRecord(params: {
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

async function fetchAccessibleProjects(): Promise<ProjectSummary[]> {
  try {
    const searchRes = await api.asUser().requestJira(route`/rest/api/3/project/search?maxResults=25`, {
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

function selectPreferredIssueTypeId(issueTypes: JiraIssueTypeEntry[]): string | null {
  const standardTypes = issueTypes.filter((t) => !t.subtask);
  if (standardTypes.length === 0) return null;

  const preferredOrder = ['task', 'story', 'bug', 'service request', 'incident', 'problem', 'change'];
  for (const name of preferredOrder) {
    const match = standardTypes.find((t) => t.name.toLowerCase() === name);
    if (match) return match.id;
  }
  return standardTypes[0].id;
}

async function resolveCreatableIssueTypeId(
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

async function resolveTargetProject(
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
    typeof requestedProjectKey === 'string' && PROJECT_KEY_PATTERN.test(requestedProjectKey.trim())
      ? requestedProjectKey.trim()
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

async function ensureProjectEdges(
  projectKey: string,
  registry: LotRegistryState
): Promise<{ registry: LotRegistryState; edges: GenealogyEdge[] }> {
  if (!registry.seeded || registry.lots.length === 0) {
    return { registry, edges: [] };
  }

  const existingEdges = (await kvs.get(edgesKey(projectKey))) as GenealogyEdge[] | undefined;
  const lotIds = new Set(registry.lots.map((l) => l.lotId));
  const needsEdgeBackfill = !existingEdges || existingEdges.length === 0;

  let edges: GenealogyEdge[];
  if (needsEdgeBackfill) {
    const createdAt = registry.seededAt || new Date().toISOString();
    edges = buildCanonicalEdges(createdAt).filter(
      (edge) => lotIds.has(edge.fromLotId) && lotIds.has(edge.toLotId)
    );
    if (edges.length > 0) {
      await kvs.set(edgesKey(projectKey), edges);
    }
  } else {
    edges = existingEdges;
  }

  // Keep parentLotIds / childLotIds synchronized with directed DAG edges for S01 registries.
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

async function refreshLiveJiraStatuses(registry: LotRegistryState): Promise<LotRegistryState> {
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

async function createBestEffortIssueLinks(lotToIssueKey: Map<string, string>): Promise<void> {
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

    for (const edge of PHARMA_RECALL_EDGE_TEMPLATES) {
      const inwardIssue = lotToIssueKey.get(edge.fromLotId);
      const outwardIssue = lotToIssueKey.get(edge.toLotId);
      if (!inwardIssue || !outwardIssue) continue;

      await api.asUser().requestJira(route`/rest/api/3/issueLink`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          type: { name: linkTypeName },
          inwardIssue: { key: inwardIssue },
          outwardIssue: { key: outwardIssue }
        })
      });
    }
  } catch {
    // Issue linking is supplemental; never block recall seeding if linking is restricted.
  }
}

function traverseBlastRadius(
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

  // BFS upstream (reverse edges)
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

  // Order upstreamRootCausePath by tier ascending -> ends at focusLotId
  const tierById = new Map(lots.map((l) => [l.lotId, NODE_TIER_MAP[l.nodeType]]));
  const upstreamRootCausePath = Array.from(upstreamVisited).sort(
    (a, b) => (tierById.get(a) ?? 0) - (tierById.get(b) ?? 0)
  );

  // BFS downstream (forward edges)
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

function buildBlastRadiusGraphPayload(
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

  // Avoid double-counting finished batch blister packs and their dispatched subset unless focusing directly on a shipment.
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

resolver.define('getWorkspaceState', async (req): Promise<LotRegistryState> => {
  const context = (req.context ?? {}) as ResolverContext;
  const projectInfo = await resolveTargetProject(context, req.payload?.projectKey);
  const existing = (await kvs.get(registryKey(projectInfo.projectKey))) as
    | LotRegistryState
    | undefined;

  if (!existing) {
    return {
      projectKey: projectInfo.projectKey,
      projectName: projectInfo.projectName,
      siteUrl: projectInfo.siteUrl,
      seeded: false,
      lots: [],
      edges: [],
      availableProjects: projectInfo.availableProjects
    };
  }

  const hydrated: LotRegistryState = {
    ...existing,
    projectName: projectInfo.projectName || existing.projectName,
    siteUrl: projectInfo.siteUrl || existing.siteUrl,
    availableProjects: projectInfo.availableProjects
  };

  const { registry: withEdges } = await ensureProjectEdges(projectInfo.projectKey, hydrated);
  const refreshed = await refreshLiveJiraStatuses(withEdges);
  return {
    ...refreshed,
    availableProjects: projectInfo.availableProjects
  };
});

resolver.define('getIssueGenealogy', async (req): Promise<IssueGenealogyResponse> => {
  const context = (req.context ?? {}) as ResolverContext;
  const issueKey = context.extension?.issue?.key ?? '';
  const projectInfo = await resolveTargetProject(context, req.payload?.projectKey);

  let registry = (await kvs.get(registryKey(projectInfo.projectKey))) as
    | LotRegistryState
    | undefined;

  if (!registry && issueKey) {
    const reverse = (await kvs.get(issueIndexKey(issueKey))) as
      | { projectKey: string; lotId: string }
      | undefined;
    if (reverse?.projectKey) {
      registry = (await kvs.get(registryKey(reverse.projectKey))) as LotRegistryState | undefined;
    }
  }

  if (!registry || !registry.seeded) {
    return {
      projectKey: projectInfo.projectKey,
      projectName: projectInfo.projectName,
      siteUrl: projectInfo.siteUrl,
      seeded: false,
      issueKey,
      matchedLot: null,
      upstreamLots: [],
      downstreamLots: [],
      totalRegistryLots: 0
    };
  }

  const { registry: withEdges, edges } = await ensureProjectEdges(registry.projectKey, {
    ...registry,
    siteUrl: projectInfo.siteUrl || registry.siteUrl
  });
  const refreshed = await refreshLiveJiraStatuses(withEdges);

  const matchedLot =
    refreshed.lots.find((lot) => lot.jiraIssueKey === issueKey) ?? null;

  if (!matchedLot) {
    return {
      projectKey: refreshed.projectKey,
      projectName: refreshed.projectName,
      siteUrl: refreshed.siteUrl,
      seeded: true,
      issueKey,
      matchedLot: null,
      upstreamLots: [],
      downstreamLots: [],
      totalRegistryLots: refreshed.lots.length
    };
  }

  const { upstreamRootCausePath, downstreamLotIds } = traverseBlastRadius(
    refreshed.lots,
    edges,
    matchedLot.lotId
  );

  const lotMap = new Map(refreshed.lots.map((l) => [l.lotId, l]));
  const upstreamLots = upstreamRootCausePath
    .filter((id) => id !== matchedLot.lotId)
    .map((id) => lotMap.get(id))
    .filter((item): item is LotRecord => Boolean(item));
  const downstreamLots = downstreamLotIds
    .map((id) => lotMap.get(id))
    .filter((item): item is LotRecord => Boolean(item));

  return {
    projectKey: refreshed.projectKey,
    projectName: refreshed.projectName,
    siteUrl: refreshed.siteUrl,
    seeded: true,
    issueKey,
    matchedLot,
    upstreamLots,
    downstreamLots,
    totalRegistryLots: refreshed.lots.length
  };
});

resolver.define('seedDemoScenario', async (req): Promise<LotRegistryState> => {
  const context = (req.context ?? {}) as ResolverContext;
  const projectInfo = await resolveTargetProject(context, req.payload?.projectKey);
  const key = registryKey(projectInfo.projectKey);

  const existing = (await kvs.get(key)) as LotRegistryState | undefined;
  if (existing?.seeded && existing.lots.length > 0 && req.payload?.force !== true) {
    const { registry: withEdges } = await ensureProjectEdges(projectInfo.projectKey, {
      ...existing,
      siteUrl: projectInfo.siteUrl || existing.siteUrl
    });
    const refreshed = await refreshLiveJiraStatuses(withEdges);
    return {
      ...refreshed,
      availableProjects: projectInfo.availableProjects
    };
  }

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

  const seededAt = new Date().toISOString();
  const createdLots: LotRecord[] = [];
  const lotToIssueKey = new Map<string, string>();
  let resolvedSiteUrl = projectInfo.siteUrl;

  for (const template of PHARMA_RECALL_SCENARIO_LOTS) {
    const adfDescription = buildAdfDocument(template.descriptionParagraphs, [
      `Lot / Asset ID: ${template.lotId}`,
      `Node Stage: ${template.nodeType}`,
      `Recall Classification: ${template.severity.replace('_', ' ')}`,
      `Quarantine State: ${template.quarantineStatus}`,
      `Facility: ${template.facility}`,
      `Deviation / CAPA Ref: ${template.deviationCode}`,
      `Impacted Quantity: ${template.affectedUnits.toLocaleString('en-US')} ${template.unitLabel}`
    ]);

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
          summary: template.summary,
          description: adfDescription,
          labels: template.labels
        }
      })
    });

    if (!createRes.ok) {
      const errText = await createRes.text();
      throw new Error(
        `Failed to create Jira issue for ${template.lotId} in ${projectInfo.projectKey} (${createRes.status}): ${errText}`
      );
    }

    const created = (await createRes.json()) as JiraIssueCreatedResponse;
    resolvedSiteUrl = resolvedSiteUrl || parseOrigin(created.self);
    lotToIssueKey.set(template.lotId, created.key);

    const record: LotRecord = {
      lotId: template.lotId,
      name: template.name,
      nodeType: template.nodeType,
      severity: template.severity,
      quarantineStatus: template.quarantineStatus,
      affectedUnits: template.affectedUnits,
      unitLabel: template.unitLabel,
      facility: template.facility,
      deviationCode: template.deviationCode,
      summary: template.summary,
      parentLotIds: template.parentLotIds,
      childLotIds: template.childLotIds,
      jiraIssueKey: created.key,
      jiraIssueId: created.id,
      jiraSummary: template.summary,
      jiraStatus: 'To Do',
      seededAt
    };

    createdLots.push(record);
    await kvs.set(issueIndexKey(created.key), {
      projectKey: projectInfo.projectKey,
      lotId: template.lotId
    });
  }

  const canonicalEdges = buildCanonicalEdges(seededAt);
  await kvs.set(edgesKey(projectInfo.projectKey), canonicalEdges);
  await createBestEffortIssueLinks(lotToIssueKey);

  const state: LotRegistryState = {
    projectKey: projectInfo.projectKey,
    projectName: projectInfo.projectName,
    siteUrl: resolvedSiteUrl,
    seeded: true,
    seededAt,
    lots: createdLots,
    edges: canonicalEdges
  };

  await kvs.set(key, state);

  await appendAuditRecord({
    context,
    projectKey: projectInfo.projectKey,
    eventType: 'SCENARIO_SEEDED',
    rootLotId: 'LOT-API-2026-409',
    affectedLotIds: createdLots.map((l) => l.lotId),
    affectedIssueKeys: createdLots.map((l) => l.jiraIssueKey),
    reasonCode: 'DEMO-RECALL-INIT',
    notes: `Seeded ${createdLots.length} pharma recall lot nodes and ${canonicalEdges.length} directed genealogy edges into ${projectInfo.projectKey}.`,
    jiraCommentsPosted: 0
  });

  const refreshed = await refreshLiveJiraStatuses(state);
  return {
    ...refreshed,
    availableProjects: projectInfo.availableProjects
  };
});

resolver.define('updateLotStatus', async (req): Promise<LotRegistryState> => {
  const context = (req.context ?? {}) as ResolverContext;
  const lotId = typeof req.payload?.lotId === 'string' ? req.payload.lotId.trim() : '';
  const nextStatus = req.payload?.quarantineStatus as QuarantineStatus;

  if (!LOT_ID_PATTERN.test(lotId)) {
    throw new Error('Invalid lotId supplied.');
  }
  if (!ALLOWED_STATUSES.has(nextStatus)) {
    throw new Error('Invalid quarantineStatus supplied.');
  }

  const projectInfo = await resolveTargetProject(context, req.payload?.projectKey);
  const key = registryKey(projectInfo.projectKey);
  const existing = (await kvs.get(key)) as LotRegistryState | undefined;

  if (!existing || !existing.seeded) {
    throw new Error(`No LotPulse registry found for project ${projectInfo.projectKey}.`);
  }

  const targetLot = existing.lots.find((l) => l.lotId === lotId);
  if (!targetLot) {
    throw new Error(`Lot ${lotId} was not found in project ${projectInfo.projectKey}.`);
  }

  const { registry: synced } = await ensureProjectEdges(projectInfo.projectKey, existing);
  const updatedState: LotRegistryState = {
    ...synced,
    lots: synced.lots.map((lot) =>
      lot.lotId === lotId ? { ...lot, quarantineStatus: nextStatus } : lot
    )
  };

  await kvs.set(key, updatedState);

  let postedComments = 0;
  try {
    const commentRes = await api
      .asUser()
      .requestJira(route`/rest/api/3/issue/${targetLot.jiraIssueKey}/comment`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          body: buildAdfDocument(
            [`LotPulse CAPA quarantine status updated to ${nextStatus} for ${targetLot.lotId}.`],
            [`Previous status: ${targetLot.quarantineStatus}`, `Facility: ${targetLot.facility}`]
          )
        })
      });
    if (commentRes.ok) {
      postedComments = 1;
    }
  } catch {
    // Non-fatal if comment permission is restricted.
  }

  await appendAuditRecord({
    context,
    projectKey: projectInfo.projectKey,
    eventType: 'STATUS_UPDATED',
    rootLotId: targetLot.lotId,
    affectedLotIds: [targetLot.lotId],
    affectedIssueKeys: [targetLot.jiraIssueKey],
    reasonCode: `MANUAL-${nextStatus}`,
    notes: `Individual lot quarantine status changed from ${targetLot.quarantineStatus} to ${nextStatus}.`,
    jiraCommentsPosted: postedComments
  });

  const refreshed = await refreshLiveJiraStatuses(updatedState);
  return {
    ...refreshed,
    availableProjects: projectInfo.availableProjects
  };
});

resolver.define('getBlastRadiusGraph', async (req): Promise<BlastRadiusGraphResponse> => {
  const context = (req.context ?? {}) as ResolverContext;
  const projectInfo = await resolveTargetProject(context, req.payload?.projectKey);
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
      req.payload?.rootLotId
    );
  }

  const hydrated: LotRegistryState = {
    ...existing,
    projectName: projectInfo.projectName || existing.projectName,
    siteUrl: projectInfo.siteUrl || existing.siteUrl
  };

  const { registry: withEdges, edges } = await ensureProjectEdges(projectInfo.projectKey, hydrated);
  const refreshed = await refreshLiveJiraStatuses(withEdges);

  return buildBlastRadiusGraphPayload(refreshed, edges, req.payload?.rootLotId);
});

resolver.define('quarantineBlastRadius', async (req): Promise<QuarantineCascadeResponse> => {
  const context = (req.context ?? {}) as ResolverContext;
  const rootLotId =
    typeof req.payload?.rootLotId === 'string' ? req.payload.rootLotId.trim() : '';
  const reasonCode =
    typeof req.payload?.reasonCode === 'string' ? req.payload.reasonCode.trim() : '';
  const notes =
    typeof req.payload?.notes === 'string' ? req.payload.notes.trim().slice(0, 500) : '';

  if (!LOT_ID_PATTERN.test(rootLotId)) {
    throw new Error('Valid rootLotId is required to execute blast-radius quarantine.');
  }
  if (!reasonCode || reasonCode.length > 80) {
    throw new Error('QA Reason Code is required under 21 CFR Part 11 quarantine controls.');
  }

  const projectInfo = await resolveTargetProject(context, req.payload?.projectKey);
  const key = registryKey(projectInfo.projectKey);
  const existing = (await kvs.get(key)) as LotRegistryState | undefined;

  if (!existing || !existing.seeded || existing.lots.length === 0) {
    throw new Error(`No LotPulse recall registry seeded for project ${projectInfo.projectKey}.`);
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

  const actor = await fetchCurrentActor(context);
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
    try {
      const commentRes = await api
        .asUser()
        .requestJira(route`/rest/api/3/issue/${lot.jiraIssueKey}/comment`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            body: buildAdfDocument(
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
            )
          })
        });
      if (commentRes.ok) {
        commentedIssueKeys.push(lot.jiraIssueKey);
      }
    } catch {
      // Continue cascading comments across remaining work items even if one fails.
    }
  }

  const affectedLotIds = impactedLots.map((l) => l.lotId);
  const affectedIssueKeys = impactedLots.map((l) => l.jiraIssueKey);

  const auditRecord = await appendAuditRecord({
    context,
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
});

resolver.define('getComplianceAuditLog', async (req): Promise<ComplianceAuditResponse> => {
  const context = (req.context ?? {}) as ResolverContext;
  const projectInfo = await resolveTargetProject(context, req.payload?.projectKey);
  const rawRecords =
    ((await kvs.get(auditKey(projectInfo.projectKey))) as ComplianceAuditRecord[] | undefined) ??
    [];
  const records = rawRecords.map((rec) => ({
    ...rec,
    action: rec.action ?? rec.eventType,
    actorDisplayName: rec.actorDisplayName ?? rec.actorName
  }));
  const verification = verifyAuditChain(records);

  return {
    projectKey: projectInfo.projectKey,
    chainValid: verification.chainValid,
    verifiedCount: verification.verifiedCount,
    headHash: verification.headHash,
    records
  };
});

export const handler = resolver.getDefinitions();
