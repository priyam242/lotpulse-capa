import {
  createCapaActionPlanService,
  executeQuarantineCascadeService,
  generateFdaRecallDossierService,
  getBlastRadiusGraphService,
  getComplianceAuditLogService,
  ResolverContext,
  resolveTargetProject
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
  const lotId = strInput(payload, ['lotId', 'rootLotId']) || undefined;

  const graph = await getBlastRadiusGraphService({
    context: ctx,
    projectKey,
    rootLotId: lotId
  });

  if (!graph.seeded) {
    return {
      seeded: false,
      projectKey: graph.projectKey,
      message: `Project ${graph.projectKey} has no production lots registered yet. Open LotPulse CAPA Command and use "+ Register Production Lot / Import CSV" first.`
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
  const rootLotId = strInput(payload, ['rootLotId', 'lotId']);
  if (!rootLotId) {
    throw new Error('Explicit rootLotId (or lotId) is required to execute cascade quarantine.');
  }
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
  const rootLotId = strInput(payload, ['rootLotId', 'lotId']) || undefined;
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
  const rootLotId = strInput(payload, ['rootLotId', 'lotId']) || undefined;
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

export async function verifyAuditLedgerIntegrity(
  payload: RovoActionPayload,
  context?: unknown
) {
  const ctx = extractContext(payload, context);
  const requestedProject = strInput(payload, ['projectKey', 'spaceKey']) || 'CAPA';
  const projectInfo = await resolveTargetProject(ctx, requestedProject);
  const audit = await getComplianceAuditLogService(projectInfo.projectKey);
  const latest =
    audit.records.length > 0 ? audit.records[audit.records.length - 1] : null;

  return {
    projectKey: audit.projectKey,
    chainValid: audit.chainValid,
    verifiedCount: audit.verifiedCount,
    recordCount: audit.records.length,
    headHash: audit.headHash,
    latestAuditId: latest?.id ?? '',
    latestEventType: latest?.eventType ?? 'NONE',
    latestActor: latest?.actorDisplayName ?? latest?.actorName ?? '',
    latestTimestamp: latest?.timestamp ?? ''
  };
}
