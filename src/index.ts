import Resolver from '@forge/resolver';
import { kvs } from '@forge/kvs';
import {
  ALLOWED_STATUSES,
  appendAuditRecord,
  createCapaActionPlanService,
  ensureProjectEdges,
  executeQuarantineCascadeService,
  generateFdaRecallDossierService,
  getBlastRadiusGraphService,
  getComplianceAuditLogService,
  issueIndexKey,
  LOT_ID_PATTERN,
  postJiraAdfComment,
  purgeSpaceRegistryService,
  refreshLiveJiraStatuses,
  registerLotsService,
  registryKey,
  ResolverContext,
  resolveTargetProject,
  traverseBlastRadius
} from './capaService';
import { getTeamworkGraphContextService } from './teamworkGraph';
import {
  BlastRadiusGraphResponse,
  ComplianceAuditResponse,
  CreateCapaPlanResponse,
  CustomLotInput,
  GenerateFdaDossierResponse,
  IssueGenealogyResponse,
  LotRecord,
  LotRegistryState,
  PurgeSpaceRegistryResponse,
  QuarantineCascadeResponse,
  QuarantineStatus,
  RegisterLotsResponse,
  TeamworkGraphContextResponse
} from './types';

const resolver = new Resolver();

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

  const matchedLot = refreshed.lots.find((lot) => lot.jiraIssueKey === issueKey) ?? null;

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

  const commentOk = await postJiraAdfComment(
    targetLot.jiraIssueKey,
    [`LotPulse CAPA quarantine status updated to ${nextStatus} for ${targetLot.lotId}.`],
    [`Previous status: ${targetLot.quarantineStatus}`, `Facility: ${targetLot.facility}`]
  );

  await appendAuditRecord({
    context,
    projectKey: projectInfo.projectKey,
    eventType: 'STATUS_UPDATED',
    rootLotId: targetLot.lotId,
    affectedLotIds: [targetLot.lotId],
    affectedIssueKeys: [targetLot.jiraIssueKey],
    reasonCode: `MANUAL-${nextStatus}`,
    notes: `Individual lot quarantine status changed from ${targetLot.quarantineStatus} to ${nextStatus}.`,
    jiraCommentsPosted: commentOk ? 1 : 0
  });

  const refreshed = await refreshLiveJiraStatuses(updatedState);
  return {
    ...refreshed,
    availableProjects: projectInfo.availableProjects
  };
});

resolver.define('getBlastRadiusGraph', async (req): Promise<BlastRadiusGraphResponse> => {
  const context = (req.context ?? {}) as ResolverContext;
  return getBlastRadiusGraphService({
    context,
    projectKey: req.payload?.projectKey,
    rootLotId: req.payload?.rootLotId
  });
});

resolver.define('quarantineBlastRadius', async (req): Promise<QuarantineCascadeResponse> => {
  const context = (req.context ?? {}) as ResolverContext;
  const rootLotId = typeof req.payload?.rootLotId === 'string' ? req.payload.rootLotId : '';
  const reasonCode = typeof req.payload?.reasonCode === 'string' ? req.payload.reasonCode : '';
  const notes = typeof req.payload?.notes === 'string' ? req.payload.notes : '';

  return executeQuarantineCascadeService({
    context,
    projectKey: req.payload?.projectKey,
    rootLotId,
    reasonCode,
    notes
  });
});

resolver.define('getComplianceAuditLog', async (req): Promise<ComplianceAuditResponse> => {
  const context = (req.context ?? {}) as ResolverContext;
  const projectInfo = await resolveTargetProject(context, req.payload?.projectKey);
  return getComplianceAuditLogService(projectInfo.projectKey);
});

resolver.define('getTeamworkGraphContext', async (req): Promise<TeamworkGraphContextResponse> => {
  const context = (req.context ?? {}) as ResolverContext;
  return getTeamworkGraphContextService({
    context,
    projectKey: req.payload?.projectKey,
    rootLotId: req.payload?.rootLotId
  });
});

resolver.define('createCapaActionPlan', async (req): Promise<CreateCapaPlanResponse> => {
  const context = (req.context ?? {}) as ResolverContext;
  return createCapaActionPlanService({
    context,
    projectKey: req.payload?.projectKey,
    rootLotId: req.payload?.rootLotId,
    planTitle: typeof req.payload?.planTitle === 'string' ? req.payload.planTitle : undefined,
    ownerNotes: typeof req.payload?.ownerNotes === 'string' ? req.payload.ownerNotes : undefined
  });
});

resolver.define('generateFdaRecallDossier', async (req): Promise<GenerateFdaDossierResponse> => {
  const context = (req.context ?? {}) as ResolverContext;
  return generateFdaRecallDossierService({
    context,
    projectKey: req.payload?.projectKey,
    rootLotId: req.payload?.rootLotId,
    spaceKey: typeof req.payload?.spaceKey === 'string' ? req.payload.spaceKey : undefined,
    alertClassification:
      typeof req.payload?.alertClassification === 'string'
        ? req.payload.alertClassification
        : undefined
  });
});

resolver.define('registerCustomLot', async (req): Promise<RegisterLotsResponse> => {
  const context = (req.context ?? {}) as ResolverContext;
  const lot = (req.payload?.lot ?? req.payload) as CustomLotInput;
  if (!lot || typeof lot !== 'object' || typeof lot.lotId !== 'string') {
    throw new Error('Missing lot payload with lotId.');
  }

  return registerLotsService({
    context,
    projectKey: req.payload?.projectKey,
    lotsInput: [lot],
    reasonCode: 'MANUAL-LOT-REGISTRATION',
    sourceLabel: 'Custom Lot Registration Form'
  });
});

resolver.define('importLotsBatch', async (req): Promise<RegisterLotsResponse> => {
  const context = (req.context ?? {}) as ResolverContext;
  const rawLots = req.payload?.lots;
  if (!Array.isArray(rawLots) || rawLots.length === 0) {
    throw new Error('Provide a non-empty lots array for ERP/CSV batch import.');
  }

  return registerLotsService({
    context,
    projectKey: req.payload?.projectKey,
    lotsInput: rawLots as CustomLotInput[],
    reasonCode: 'ERP-CSV-BATCH-IMPORT',
    sourceLabel: 'ERP Batch CSV Ingestion'
  });
});

resolver.define('purgeSpaceRegistry', async (req): Promise<PurgeSpaceRegistryResponse> => {
  const context = (req.context ?? {}) as ResolverContext;
  return purgeSpaceRegistryService({
    context,
    projectKey: req.payload?.projectKey
  });
});

export const handler = resolver.getDefinitions();
