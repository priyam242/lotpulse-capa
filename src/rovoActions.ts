import {
  createCapaActionPlanService,
  executeQuarantineCascadeService,
  generateFdaRecallDossierService,
  getBlastRadiusGraphService,
  ResolverContext
} from './capaService';

type RovoActionPayload = Record<string, unknown>;

function extractContext(payload: RovoActionPayload, context?: unknown): ResolverContext {
  if (context && typeof context === 'object') {
    return context as ResolverContext;
  }
  if (payload?.context && typeof payload.context === 'object') {
    return payload.context as ResolverContext;
  }
  return {};
}

function strInput(payload: RovoActionPayload, keys: string[]): string {
  for (const key of keys) {
    const val = payload?.[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return '';
}

export async function traceLotBlastRadius(payload: RovoActionPayload, context?: unknown) {
  const ctx = extractContext(payload, context);
  const projectKey = strInput(payload, ['projectKey', 'spaceKey']) || undefined;
  const lotId = strInput(payload, ['lotId', 'rootLotId']) || 'LOT-API-2026-409';

  const graph = await getBlastRadiusGraphService({
    context: ctx,
    projectKey,
    rootLotId: lotId
  });

  if (!graph.seeded) {
    return {
      seeded: false,
      projectKey: graph.projectKey,
      message: `Project ${graph.projectKey} has no LotPulse recall scenario seeded yet. Open LotPulse CAPA Command and click Seed Demo Pharma Recall Scenario first.`
    };
  }

  return {
    seeded: true,
    projectKey: graph.projectKey,
    projectName: graph.projectName,
    rootLotId: graph.rootLotId,
    upstreamRootCausePath: graph.upstreamRootCausePath.join(' -> '),
    downstreamLotIds: graph.downstreamLotIds.join(', '),
    impactedBatches: graph.totals.impactedBatches,
    shipmentsAtRisk: graph.totals.shipmentsAtRisk,
    exposedPacks: graph.totals.exposedPacks,
    containedNodes: graph.totals.containedNodes,
    uncontainedNodes: graph.totals.uncontainedNodes,
    nodesSummary: graph.nodes
      .map(
        (n) =>
          `${n.lotId} [${n.nodeType} | ${n.quarantineStatus} | ${n.affectedUnits} ${n.unitLabel} | ${n.jiraIssueKey}]`
      )
      .join('; ')
  };
}

export async function executeCascadeQuarantine(payload: RovoActionPayload, context?: unknown) {
  const ctx = extractContext(payload, context);
  const projectKey = strInput(payload, ['projectKey', 'spaceKey']) || undefined;
  const rootLotId = strInput(payload, ['rootLotId', 'lotId']) || 'LOT-API-2026-409';
  const reasonCode = strInput(payload, ['reasonCode']) || 'ICH-M7-NITROSAMINE';
  const notes =
    strInput(payload, ['notes']) ||
    'Cascade quarantine initiated via LotPulse CAPA Investigator Rovo action.';

  const result = await executeQuarantineCascadeService({
    context: ctx,
    projectKey,
    rootLotId,
    reasonCode,
    notes
  });

  return {
    projectKey: result.registry.projectKey,
    rootLotId,
    reasonCode,
    quarantinedCount: result.quarantinedLotIds.length,
    quarantinedLotIds: result.quarantinedLotIds.join(', '),
    commentedIssueKeys: result.commentedIssueKeys.join(', '),
    exposedPacksContained: result.graph.totals.exposedPacks,
    auditId: result.auditRecord.id,
    auditSha256Hash: result.auditRecord.sha256Hash
  };
}

export async function createCapaInvestigationPlan(
  payload: RovoActionPayload,
  context?: unknown
) {
  const ctx = extractContext(payload, context);
  const projectKey = strInput(payload, ['projectKey', 'spaceKey']) || undefined;
  const rootLotId = strInput(payload, ['rootLotId', 'lotId']) || 'LOT-API-2026-409';
  const planTitle = strInput(payload, ['planTitle', 'title']) || undefined;
  const ownerNotes = strInput(payload, ['ownerNotes', 'notes']) || undefined;

  const result = await createCapaActionPlanService({
    context: ctx,
    projectKey,
    rootLotId,
    planTitle,
    ownerNotes
  });

  return {
    planId: result.plan.id,
    projectKey: result.plan.projectKey,
    rootLotId: result.plan.rootLotId,
    linkedRecallIssueKey: result.plan.linkedRecallIssueKey,
    createdIssueKeys: result.plan.createdIssues.map((i) => i.issueKey).join(', '),
    title: result.plan.title,
    auditId: result.auditRecord.id,
    auditSha256Hash: result.auditRecord.sha256Hash
  };
}

export async function generateFdaRecallDossier(payload: RovoActionPayload, context?: unknown) {
  const ctx = extractContext(payload, context);
  const projectKey = strInput(payload, ['projectKey']) || undefined;
  const rootLotId = strInput(payload, ['rootLotId', 'lotId']) || 'LOT-API-2026-409';
  const spaceKey = strInput(payload, ['spaceKey', 'confluenceSpaceKey']) || undefined;
  const alertClassification = strInput(payload, ['alertClassification']) || undefined;

  const result = await generateFdaRecallDossierService({
    context: ctx,
    projectKey,
    rootLotId,
    spaceKey,
    alertClassification
  });

  return {
    dossierId: result.dossier.id,
    pageId: result.dossier.pageId,
    pageTitle: result.dossier.title,
    spaceKey: result.dossier.spaceKey,
    confluenceUrl: result.dossier.url,
    commentedIssueKey: result.commentedIssueKey ?? '',
    auditHeadHash: result.dossier.auditHeadHash,
    auditId: result.auditRecord.id
  };
}
