import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import {
  capaPlansKey,
  dossiersKey,
  ensureProjectEdges,
  listConfluenceSpacesService,
  registryKey,
  ResolverContext,
  resolveTargetProject
} from './capaService';
import {
  CapaInvestigationPlanRecord,
  CrossSpaceSignal,
  FdaDossierRecord,
  LotRecord,
  LotRegistryState,
  TeamworkGraphContextResponse,
  TeamworkGraphEdge,
  TeamworkGraphNode
} from './types';

interface JiraCrossSpaceIssue {
  id: string;
  key: string;
  fields?: {
    summary?: string;
    updated?: string;
    project?: { key?: string; name?: string };
    status?: { name?: string };
    issuetype?: { name?: string };
    issuelinks?: Array<{
      inwardIssue?: { key?: string };
      outwardIssue?: { key?: string };
    }>;
  };
}

interface ConfluencePagesV2Response {
  results?: Array<{
    id: string;
    title: string;
    spaceId?: string;
    createdAt?: string;
    _links?: {
      base?: string;
      webui?: string;
    };
  }>;
}

function matchLotTokens(text: string, lots: LotRecord[]): string[] {
  const hay = text.toUpperCase();
  const matched = new Set<string>();

  for (const lot of lots) {
    if (hay.includes(lot.lotId.toUpperCase()) || hay.includes(lot.jiraIssueKey.toUpperCase())) {
      matched.add(lot.lotId);
      continue;
    }
    const shortCode = lot.lotId.split('-').pop();
    if (shortCode && shortCode.length >= 3 && hay.includes(shortCode.toUpperCase())) {
      matched.add(lot.lotId);
    }
  }

  return Array.from(matched);
}

async function fetchCrossSpaceJiraSignals(params: {
  primaryProjectKey: string;
  lots: LotRecord[];
}): Promise<CrossSpaceSignal[]> {
  const lotIssueKeyToLot = new Map<string, string>(
    params.lots.map((l) => [l.jiraIssueKey, l.lotId])
  );
  const seedKeySet = new Set(params.lots.map((l) => l.jiraIssueKey));

  const dynamicTerms = params.lots
    .slice(0, 8)
    .map((lot) => lot.lotId.replace(/[^A-Za-z0-9_-]/g, ''))
    .filter(Boolean)
    .map((id) => `text ~ "${id}"`);
  const jql =
    dynamicTerms.length > 0
      ? `project = INV OR ${dynamicTerms.join(' OR ')} ORDER BY updated DESC`
      : 'project = INV ORDER BY updated DESC';

  try {
    const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        jql,
        maxResults: 25,
        fields: ['summary', 'status', 'issuetype', 'project', 'updated', 'issuelinks']
      })
    });

    if (!res.ok) {
      return [];
    }

    const data = (await res.json()) as { issues?: JiraCrossSpaceIssue[] };
    const signals: CrossSpaceSignal[] = [];

    for (const issue of data.issues ?? []) {
      const issueProjectKey = issue.fields?.project?.key ?? '';
      if (seedKeySet.has(issue.key) && issueProjectKey === params.primaryProjectKey) {
        continue;
      }

      const summary = issue.fields?.summary ?? '';
      const linkedLotIds = new Set<string>();

      for (const link of issue.fields?.issuelinks ?? []) {
        const inwardKey = link.inwardIssue?.key;
        const outwardKey = link.outwardIssue?.key;
        if (inwardKey && lotIssueKeyToLot.has(inwardKey)) {
          linkedLotIds.add(lotIssueKeyToLot.get(inwardKey)!);
        }
        if (outwardKey && lotIssueKeyToLot.has(outwardKey)) {
          linkedLotIds.add(lotIssueKeyToLot.get(outwardKey)!);
        }
      }

      const tokenMatched = matchLotTokens(`${summary} ${issue.key}`, params.lots);
      for (const lotId of tokenMatched) {
        linkedLotIds.add(lotId);
      }

      // Correlate remaining INV service desk items with the active API/shipment trace when INV holds operational warehouse records.
      const isInvProject = issueProjectKey === 'INV';
      if (linkedLotIds.size === 0 && isInvProject) {
        const defaultTarget =
          params.lots.find((l) => l.nodeType === 'DISTRIBUTOR_SHIPMENT')?.lotId ??
          params.lots[0]?.lotId;
        if (defaultTarget) {
          linkedLotIds.add(defaultTarget);
        }
      }

      signals.push({
        issueKey: issue.key,
        projectKey: issueProjectKey,
        summary,
        status: issue.fields?.status?.name ?? 'Open',
        issueType: issue.fields?.issuetype?.name ?? 'Work Item',
        updatedAt: issue.fields?.updated ?? '',
        relationType:
          linkedLotIds.size > 0 &&
          (issue.fields?.issuelinks ?? []).some(
            (l) =>
              (l.inwardIssue?.key && seedKeySet.has(l.inwardIssue.key)) ||
              (l.outwardIssue?.key && seedKeySet.has(l.outwardIssue.key))
          )
            ? 'ISSUE_LINK'
            : isInvProject
              ? 'WAREHOUSE_SIGNAL'
              : 'BATCH_CORRELATION',
        matchedLots: Array.from(linkedLotIds)
      });
    }

    return signals;
  } catch {
    return [];
  }
}

async function discoverLiveConfluenceDossiers(params: {
  siteUrl: string;
  projectKey: string;
  rootLotId: string;
  storedDossiers: FdaDossierRecord[];
  spacesById: Map<string, { key: string; name: string }>;
}): Promise<FdaDossierRecord[]> {
  const byPageId = new Map<string, FdaDossierRecord>();
  for (const d of params.storedDossiers) {
    byPageId.set(d.pageId, d);
  }

  try {
    const res = await api
      .asUser()
      .requestConfluence(route`/wiki/api/v2/pages?limit=15&sort=-modified-date`, {
        headers: { Accept: 'application/json' }
      });

    if (!res.ok) {
      return params.storedDossiers;
    }

    const data = (await res.json()) as ConfluencePagesV2Response;
    const siteBase = (params.siteUrl || 'https://one-atlas-crto.atlassian.net').replace(/\/$/, '');

    for (const page of data.results ?? []) {
      const pageId = String(page.id);
      if (byPageId.has(pageId)) continue;

      const upperTitle = (page.title ?? '').toUpperCase();
      const matchesDossier =
        upperTitle.includes('FDA') ||
        upperTitle.includes('RECALL') ||
        upperTitle.includes('LOTPULSE') ||
        Boolean(params.rootLotId && upperTitle.includes(params.rootLotId.toUpperCase())) ||
        upperTitle.includes('CAPA');

      if (!matchesDossier) continue;

      const spaceMeta = page.spaceId ? params.spacesById.get(String(page.spaceId)) : undefined;
      const webui = page._links?.webui ?? `/pages/${pageId}`;
      const base = (page._links?.base || `${siteBase}/wiki`).replace(/\/$/, '');
      const url = webui.startsWith('http')
        ? webui
        : `${base}${webui.startsWith('/') ? '' : '/'}${webui}`;

      byPageId.set(pageId, {
        id: `DOS-CONF-${pageId}`,
        createdAt: page.createdAt ?? new Date().toISOString(),
        projectKey: params.projectKey,
        rootLotId: params.rootLotId,
        pageId,
        title: page.title,
        spaceId: String(page.spaceId ?? ''),
        spaceKey: spaceMeta?.key ?? 'WIKI',
        spaceName: spaceMeta?.name ?? 'Confluence Space',
        url,
        auditHeadHash: 'LIVE_CONFLUENCE_DISCOVERY',
        downstreamCount: 0,
        exposedPacks: 0
      });
    }
  } catch {
    // Graceful fallback to KVS stored dossiers.
  }

  return Array.from(byPageId.values()).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );
}

interface TeamworkGraphProbeResult {
  twgApiUsed: boolean;
  dataSource: 'TEAMWORK_GRAPH_API' | 'LIVE_REST_HYBRID';
  twgNote: string;
}

async function probeTeamworkGraphApi(focusLotId: string): Promise<TeamworkGraphProbeResult> {
  if (!focusLotId) {
    return {
      twgApiUsed: false,
      dataSource: 'LIVE_REST_HYBRID',
      twgNote: 'No production lots registered yet in this space.'
    };
  }
  if (typeof api.asUser().requestTeamworkGraph !== 'function') {
    return {
      twgApiUsed: false,
      dataSource: 'LIVE_REST_HYBRID',
      twgNote: 'Live Jira JQL + Confluence v2 hybrid correlation (TWG GraphQL helper unavailable).'
    };
  }

  const cypherQuery =
    'MATCH (a)-[r]->(b) WHERE toUpper(a.title) CONTAINS $term OR toUpper(b.title) CONTAINS $term RETURN a.id AS sourceId, type(r) AS relType, b.id AS targetId LIMIT 15';

  const graphqlQuery = `query LotPulseTwgCypher($cypherQuery: String!, $params: JSON) {
    teamworkGraph {
      cypherQuery(query: $cypherQuery, params: $params) {
        nodes { id }
        edges { type }
      }
    }
  }`;

  try {
    const res = await api.asUser().requestTeamworkGraph(
      graphqlQuery,
      { cypherQuery, params: { term: focusLotId.toUpperCase() } },
      'LotPulseTwgCypher'
    );

    if (!res.ok) {
      return {
        twgApiUsed: false,
        dataSource: 'LIVE_REST_HYBRID',
        twgNote: `TWG GraphQL probe HTTP ${res.status}; correlated via live Jira + Confluence REST.`
      };
    }

    const payload = (await res.json()) as {
      data?: {
        teamworkGraph?: {
          cypherQuery?: {
            nodes?: Array<{ id?: string }>;
            edges?: Array<{ type?: string }>;
          };
        };
      };
      errors?: Array<{ message?: string }>;
    };

    if (payload.errors && payload.errors.length > 0) {
      return {
        twgApiUsed: false,
        dataSource: 'LIVE_REST_HYBRID',
        twgNote: `Live Jira + Confluence REST correlation (${payload.errors[0]?.message ?? 'TWG EAP restricted on site'}).`
      };
    }

    const nodeCount = payload.data?.teamworkGraph?.cypherQuery?.nodes?.length ?? 0;
    const edgeCount = payload.data?.teamworkGraph?.cypherQuery?.edges?.length ?? 0;
    return {
      twgApiUsed: true,
      dataSource: 'TEAMWORK_GRAPH_API',
      twgNote: `Atlassian requestTeamworkGraph GraphQL active (${nodeCount} TWG nodes, ${edgeCount} edges).`
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'TWG request error';
    return {
      twgApiUsed: false,
      dataSource: 'LIVE_REST_HYBRID',
      twgNote: `Live Jira + Confluence REST correlation (TWG fallback: ${msg.slice(0, 80)}).`
    };
  }
}

export async function getTeamworkGraphContextService(params: {
  context: ResolverContext;
  projectKey?: unknown;
  rootLotId?: unknown;
}): Promise<TeamworkGraphContextResponse> {
  const projectInfo = await resolveTargetProject(params.context, params.projectKey);
  const rawRegistry = (await kvs.get(registryKey(projectInfo.projectKey))) as
    | LotRegistryState
    | undefined;

  const seeded = Boolean(rawRegistry?.seeded && rawRegistry.lots.length > 0);
  const { registry } =
    rawRegistry && seeded
      ? await ensureProjectEdges(projectInfo.projectKey, rawRegistry)
      : {
          registry: {
            projectKey: projectInfo.projectKey,
            projectName: projectInfo.projectName,
            siteUrl: projectInfo.siteUrl,
            seeded: false,
            lots: [] as LotRecord[]
          }
        };

  const lots = registry.lots;
  const requestedRoot =
    typeof params.rootLotId === 'string' ? params.rootLotId.trim() : '';
  const focusLotId =
    lots.find((l) => l.lotId === requestedRoot)?.lotId ??
    lots.find((l) => l.nodeType === 'API_RAW_MATERIAL')?.lotId ??
    lots[0]?.lotId ??
    requestedRoot;
  const siteBase = (projectInfo.siteUrl || registry.siteUrl || 'https://one-atlas-crto.atlassian.net').replace(/\/$/, '');

  const storedPlans =
    ((await kvs.get(capaPlansKey(projectInfo.projectKey))) as
      | CapaInvestigationPlanRecord[]
      | undefined) ?? [];
  const storedDossiers =
    ((await kvs.get(dossiersKey(projectInfo.projectKey))) as FdaDossierRecord[] | undefined) ?? [];

  const [invSignals, spaceProbe, twgProbe] = await Promise.all([
    fetchCrossSpaceJiraSignals({
      primaryProjectKey: projectInfo.projectKey,
      lots
    }),
    listConfluenceSpacesService(),
    probeTeamworkGraphApi(focusLotId)
  ]);

  const spacesById = new Map(
    spaceProbe.spaces.map((s) => [s.id, { key: s.key, name: s.name }])
  );

  const dossiers = spaceProbe.confluenceReady
    ? await discoverLiveConfluenceDossiers({
        siteUrl: siteBase,
        projectKey: projectInfo.projectKey,
        rootLotId: focusLotId,
        storedDossiers,
        spacesById
      })
    : storedDossiers;

  const nodes: TeamworkGraphNode[] = [];
  const edges: TeamworkGraphEdge[] = [];

  for (const lot of lots) {
    nodes.push({
      id: `lot:${lot.lotId}`,
      product: 'JIRA_QUALITY',
      kind: 'LOT',
      label: lot.lotId,
      subtitle: `${lot.jiraIssueKey} · ${lot.name}`,
      status: lot.quarantineStatus,
      url: `${siteBase}/browse/${lot.jiraIssueKey}`,
      keyOrId: lot.jiraIssueKey
    });
  }

  for (const signal of invSignals.slice(0, 10)) {
    const nodeId = `inv:${signal.issueKey}`;
    nodes.push({
      id: nodeId,
      product: 'JIRA_INVENTORY',
      kind: 'INV_SIGNAL',
      label: signal.issueKey,
      subtitle: signal.summary,
      status: signal.status,
      url: `${siteBase}/browse/${signal.issueKey}`,
      keyOrId: signal.issueKey
    });

    for (const lotId of signal.matchedLots) {
      if (lots.some((l) => l.lotId === lotId)) {
        edges.push({
          id: `twg:${nodeId}->${lotId}`,
          fromId: nodeId,
          toId: `lot:${lotId}`,
          relation: signal.relationType
        });
      }
    }
  }

  for (const plan of storedPlans.slice(0, 6)) {
    for (const item of plan.createdIssues) {
      const taskId = `capa:${item.issueKey}`;
      nodes.push({
        id: taskId,
        product: 'JIRA_QUALITY',
        kind: 'CAPA_TASK',
        label: item.issueKey,
        subtitle: item.summary,
        status: item.phase,
        url: `${siteBase}/browse/${item.issueKey}`,
        keyOrId: item.issueKey
      });

      if (lots.some((l) => l.lotId === plan.rootLotId)) {
        edges.push({
          id: `twg:lot:${plan.rootLotId}->${taskId}`,
          fromId: `lot:${plan.rootLotId}`,
          toId: taskId,
          relation: 'MITIGATED_BY'
        });
      }
    }
  }

  for (const dossier of dossiers.slice(0, 6)) {
    const dosId = `conf:${dossier.pageId}`;
    nodes.push({
      id: dosId,
      product: 'CONFLUENCE',
      kind: 'FDA_DOSSIER',
      label: `${dossier.spaceKey} #${dossier.pageId}`,
      subtitle: dossier.title,
      status: 'PUBLISHED',
      url: dossier.url,
      keyOrId: dossier.pageId
    });

    const targetLot = lots.find((l) => l.lotId === dossier.rootLotId) ?? lots[0];
    if (targetLot) {
      edges.push({
        id: `twg:lot:${targetLot.lotId}->${dosId}`,
        fromId: `lot:${targetLot.lotId}`,
        toId: dosId,
        relation: 'DOCUMENTED_IN'
      });
    }
  }

  return {
    projectKey: projectInfo.projectKey,
    projectName: projectInfo.projectName,
    siteUrl: siteBase,
    rootLotId: focusLotId,
    seeded,
    confluenceReady: spaceProbe.confluenceReady,
    confluenceError: spaceProbe.error,
    dataSource: twgProbe.dataSource,
    twgApiUsed: twgProbe.twgApiUsed,
    twgNote: twgProbe.twgNote,
    confluenceSpaces: spaceProbe.spaces,
    invSignals,
    capaPlans: storedPlans,
    dossiers,
    nodes,
    edges,
    lastRefreshedAt: new Date().toISOString()
  };
}
