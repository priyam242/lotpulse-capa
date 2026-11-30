import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { PHARMA_RECALL_SCENARIO_LOTS } from './seedData';
import {
  IssueGenealogyResponse,
  LotRecord,
  LotRegistryState,
  QuarantineStatus
} from './types';

const resolver = new Resolver();

const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9_]{0,19}$/;
const LOT_ID_PATTERN = /^[A-Z0-9_-]{2,40}$/;
const ALLOWED_STATUSES: ReadonlySet<QuarantineStatus> = new Set([
  'RECALL_ACTIVE',
  'QUARANTINED',
  'HOLD_QA',
  'CLEARED'
]);

interface JiraContextExtension {
  project?: { key?: string; id?: string };
  issue?: { key?: string; id?: string };
  type?: string;
}

interface ResolverContext {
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

async function resolveTargetProject(
  context: ResolverContext,
  requestedProjectKey?: unknown
): Promise<{ projectKey: string; projectName: string; siteUrl: string; issueTypeId: string }> {
  let candidateKey =
    typeof requestedProjectKey === 'string' && PROJECT_KEY_PATTERN.test(requestedProjectKey.trim())
      ? requestedProjectKey.trim()
      : context.extension?.project?.key;

  if (!candidateKey || !PROJECT_KEY_PATTERN.test(candidateKey)) {
    const searchRes = await api.asUser().requestJira(route`/rest/api/3/project/search?maxResults=15`, {
      headers: { Accept: 'application/json' }
    });
    if (searchRes.ok) {
      const data = (await searchRes.json()) as {
        values?: Array<{ key: string; name: string; self: string }>;
      };
      const projects = data.values ?? [];
      const invProject = projects.find((p) => p.key === 'INV');
      candidateKey = invProject?.key ?? projects[0]?.key;
    }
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
  const standardTypes = (projectData.issueTypes ?? []).filter((t) => !t.subtask);
  const preferredType =
    standardTypes.find((t) => t.name.toLowerCase() === 'task') ??
    standardTypes.find((t) => t.name.toLowerCase() === 'bug') ??
    standardTypes.find((t) => t.name.toLowerCase() === 'story') ??
    standardTypes[0];

  if (!preferredType) {
    throw new Error(`Project ${projectData.key} has no standard non-subtask issue type available.`);
  }

  return {
    projectKey: projectData.key,
    projectName: projectData.name,
    siteUrl: context.siteUrl || parseOrigin(projectData.self),
    issueTypeId: preferredType.id
  };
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

async function createBestEffortIssueLinks(
  lotToIssueKey: Map<string, string>
): Promise<void> {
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

    const pairs: Array<[string, string]> = [
      ['LOT-API-2026-409', 'RX-04'],
      ['LOT-API-2026-409', 'BATCH-AMOX-881'],
      ['LOT-API-2026-409', 'BATCH-AMOX-884'],
      ['BATCH-AMOX-881', 'SHP-GUJ-112']
    ];

    for (const [fromLot, toLot] of pairs) {
      const inwardIssue = lotToIssueKey.get(fromLot);
      const outwardIssue = lotToIssueKey.get(toLot);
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

resolver.define('getWorkspaceState', async (req): Promise<LotRegistryState> => {
  const context = (req.context ?? {}) as ResolverContext;
  const projectInfo = await resolveTargetProject(context, req.payload?.projectKey);
  const existing = (await kvs.get(registryKey(projectInfo.projectKey))) as LotRegistryState | undefined;

  if (!existing) {
    return {
      projectKey: projectInfo.projectKey,
      projectName: projectInfo.projectName,
      siteUrl: projectInfo.siteUrl,
      seeded: false,
      lots: []
    };
  }

  const hydrated: LotRegistryState = {
    ...existing,
    projectName: projectInfo.projectName || existing.projectName,
    siteUrl: projectInfo.siteUrl || existing.siteUrl
  };

  return await refreshLiveJiraStatuses(hydrated);
});

resolver.define('getIssueGenealogy', async (req): Promise<IssueGenealogyResponse> => {
  const context = (req.context ?? {}) as ResolverContext;
  const issueKey = context.extension?.issue?.key ?? '';
  const projectInfo = await resolveTargetProject(context, req.payload?.projectKey);

  let registry = (await kvs.get(registryKey(projectInfo.projectKey))) as LotRegistryState | undefined;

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

  const refreshed = await refreshLiveJiraStatuses({
    ...registry,
    siteUrl: projectInfo.siteUrl || registry.siteUrl
  });

  const matchedLot =
    refreshed.lots.find((lot) => lot.jiraIssueKey === issueKey) ?? null;

  const lotMap = new Map(refreshed.lots.map((l) => [l.lotId, l]));
  const upstreamLots = matchedLot
    ? matchedLot.parentLotIds
        .map((id) => lotMap.get(id))
        .filter((item): item is LotRecord => Boolean(item))
    : [];
  const downstreamLots = matchedLot
    ? matchedLot.childLotIds
        .map((id) => lotMap.get(id))
        .filter((item): item is LotRecord => Boolean(item))
    : [];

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
    const refreshed = await refreshLiveJiraStatuses({
      ...existing,
      siteUrl: projectInfo.siteUrl || existing.siteUrl
    });
    return refreshed;
  }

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
          issuetype: { id: projectInfo.issueTypeId },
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

  await createBestEffortIssueLinks(lotToIssueKey);

  const state: LotRegistryState = {
    projectKey: projectInfo.projectKey,
    projectName: projectInfo.projectName,
    siteUrl: resolvedSiteUrl,
    seeded: true,
    seededAt,
    lots: createdLots
  };

  await kvs.set(key, state);
  return await refreshLiveJiraStatuses(state);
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

  const updatedState: LotRegistryState = {
    ...existing,
    lots: existing.lots.map((lot) =>
      lot.lotId === lotId ? { ...lot, quarantineStatus: nextStatus } : lot
    )
  };

  await kvs.set(key, updatedState);

  try {
    await api.asUser().requestJira(route`/rest/api/3/issue/${targetLot.jiraIssueKey}/comment`, {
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
  } catch {
    // Non-fatal if comment permission is restricted.
  }

  return await refreshLiveJiraStatuses(updatedState);
});

export const handler = resolver.getDefinitions();
