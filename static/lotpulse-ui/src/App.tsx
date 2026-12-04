import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { invoke, router, view } from '@forge/bridge';
import { AuditTrailTab } from './AuditTrailTab';
import { BlastRadiusGraph } from './BlastRadiusGraph';
import { McpSkillTab } from './McpSkillTab';
import { TeamworkRovoTab } from './TeamworkRovoTab';
import {
  BlastRadiusGraphResponse,
  ComplianceAuditResponse,
  CreateCapaPlanResponse,
  CustomLotInput,
  FdaDossierRecord,
  GenerateFdaDossierResponse,
  IssueGenealogyResponse,
  LotNodeType,
  LotRecord,
  LotRegistryState,
  PurgeSpaceRegistryResponse,
  QuarantineCascadeResponse,
  QuarantineStatus,
  RecallSeverity,
  RegisterLotsResponse,
  TeamworkGraphContextResponse
} from './types';

type ModuleSurface = 'globalPage' | 'projectPage' | 'issuePanel';
type WorkspaceTab = 'overview' | 'graph' | 'audit' | 'teamwork' | 'mcp';

const CSV_HEADER_LINE =
  'lotId,materialName,stage,parentLotId,affectedUnits,plantLocation,severity';

function parseErpCsvRows(rawCsv: string): CustomLotInput[] {
  const lines = rawCsv
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return [];

  const firstCells = lines[0].split(',').map((c) => c.trim().toLowerCase());
  const hasHeader = firstCells[0] === 'lotid' || firstCells[0] === 'lot_id';
  const dataLines = hasHeader ? lines.slice(1) : lines;

  return dataLines.map((line, idx) => {
    const parts = line.split(',').map((p) => p.trim());
    const [lotId, materialName, stage, parentLotId, unitsRaw, plantLocation, severity] = parts;
    if (!lotId || !materialName) {
      throw new Error(`CSV row ${idx + 1} is missing lotId or materialName.`);
    }
    const cleanStage = (stage || 'FINISHED_BATCH').toUpperCase() as LotNodeType;
    const cleanSeverity = (severity || 'CLASS_II').toUpperCase() as RecallSeverity;
    const affectedUnits = Number(unitsRaw || '0');
    return {
      lotId: lotId.toUpperCase(),
      materialName,
      nodeType: cleanStage,
      parentLotId: parentLotId ? parentLotId.toUpperCase() : '',
      affectedUnits: Number.isFinite(affectedUnits) ? affectedUnits : 0,
      plantLocation: plantLocation || 'Primary GMP Manufacturing Facility',
      severity: cleanSeverity
    };
  });
}

interface ForgeContext {
  moduleKey?: string;
  siteUrl?: string;
  extension?: {
    type?: string;
    project?: { key?: string };
    issue?: { key?: string };
  };
}

const NODE_TYPE_LABELS: Record<LotNodeType, string> = {
  API_RAW_MATERIAL: 'API Raw Material',
  EQUIPMENT_UNIT: 'Reactor / Equipment',
  FINISHED_BATCH: 'Finished Tablet Batch',
  DISTRIBUTOR_SHIPMENT: 'Hospital Shipment'
};

const SEVERITY_META: Record<RecallSeverity, { label: string; badgeClass: string }> = {
  CLASS_I: { label: 'Class I — Critical', badgeClass: 'lp-badge lp-badge--red' },
  CLASS_II: { label: 'Class II — Moderate', badgeClass: 'lp-badge lp-badge--amber' },
  CLASS_III: { label: 'Class III — Low', badgeClass: 'lp-badge lp-badge--green' }
};

const STATUS_META: Record<QuarantineStatus, { label: string; badgeClass: string }> = {
  RECALL_ACTIVE: { label: 'Recall Active', badgeClass: 'lp-badge lp-badge--red' },
  QUARANTINED: { label: 'Quarantined', badgeClass: 'lp-badge lp-badge--amber' },
  HOLD_QA: { label: 'QA Hold', badgeClass: 'lp-badge lp-badge--blue' },
  CLEARED: { label: 'Cleared', badgeClass: 'lp-badge lp-badge--green' }
};

const PANEL_REASON_CODES = [
  'ICH-M7-NITROSAMINE',
  'OOS-API-CONTAMINATION',
  'EQUIPMENT-CROSS-CONTAM',
  'FDA-CLASS-I-RECALL',
  'COLD-CHAIN-EXCURSION'
];

function getJiraIssueUrl(siteUrl: string, issueKey: string): string {
  const cleanSite = siteUrl ? siteUrl.replace(/\/$/, '') : '';
  return cleanSite ? `${cleanSite}/browse/${issueKey}` : `/browse/${issueKey}`;
}

function openExternalUrl(event: React.MouseEvent<HTMLAnchorElement>, url: string): void {
  event.preventDefault();
  router.open(url).catch(() => {
    window.open(url, '_blank', 'noopener,noreferrer');
  });
}

function openJiraIssue(
  event: React.MouseEvent<HTMLAnchorElement>,
  siteUrl: string,
  issueKey: string
): void {
  event.preventDefault();
  const fullUrl = getJiraIssueUrl(siteUrl, issueKey);
  if (fullUrl.startsWith('http')) {
    router.open(fullUrl).catch(() => {
      router.navigate(`/browse/${issueKey}`);
    });
    return;
  }
  router.navigate(`/browse/${issueKey}`);
}

async function callResolver<T>(
  functionKey: string,
  payload?: Record<string, unknown>
): Promise<T> {
  const res = await invoke<T>(functionKey, payload);
  if (res && typeof res === 'object' && 'body' in res && 'statusCode' in res) {
    return (res as { body: T }).body;
  }
  return res as T;
}

export default function App() {
  const [surface, setSurface] = useState<ModuleSurface>('projectPage');
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('overview');
  const [selectedProjectKey, setSelectedProjectKey] = useState<string>('');
  const [selectedRootLotId, setSelectedRootLotId] = useState<string>('');

  const [loading, setLoading] = useState<boolean>(true);
  const [quarantining, setQuarantining] = useState<boolean>(false);
  const [creatingCapa, setCreatingCapa] = useState<boolean>(false);
  const [generatingDossier, setGeneratingDossier] = useState<boolean>(false);
  const [teamworkLoading, setTeamworkLoading] = useState<boolean>(false);
  const [updatingLotId, setUpdatingLotId] = useState<string | null>(null);
  const [registeringLots, setRegisteringLots] = useState<boolean>(false);
  const [purgingRegistry, setPurgingRegistry] = useState<boolean>(false);
  const [confirmPurgeSpace, setConfirmPurgeSpace] = useState<boolean>(false);
  const [showIngestModal, setShowIngestModal] = useState<boolean>(false);
  const [ingestMode, setIngestMode] = useState<'single' | 'csv'>('single');
  const [customLotId, setCustomLotId] = useState<string>('');
  const [customMaterial, setCustomMaterial] = useState<string>('');
  const [customStage, setCustomStage] = useState<LotNodeType>('API_RAW_MATERIAL');
  const [customParentLotId, setCustomParentLotId] = useState<string>('');
  const [customUnits, setCustomUnits] = useState<string>('');
  const [customPlant, setCustomPlant] = useState<string>('');
  const [customSeverity, setCustomSeverity] = useState<RecallSeverity>('CLASS_I');
  const [csvText, setCsvText] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [verifyingAudit, setVerifyingAudit] = useState<boolean>(false);
  const [auditVerifiedAt, setAuditVerifiedAt] = useState<string | null>(null);

  const [workspace, setWorkspace] = useState<LotRegistryState | null>(null);
  const [graphData, setGraphData] = useState<BlastRadiusGraphResponse | null>(null);
  const [auditData, setAuditData] = useState<ComplianceAuditResponse | null>(null);
  const [teamworkData, setTeamworkData] = useState<TeamworkGraphContextResponse | null>(null);
  const [issueData, setIssueData] = useState<IssueGenealogyResponse | null>(null);

  const [panelReasonCode, setPanelReasonCode] = useState<string>(PANEL_REASON_CODES[0]);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [stageFilter, setStageFilter] = useState<string>('ALL');

  const loadWorkspaceBundle = useCallback(
    async (projectKeyOverride?: string, rootLotOverride?: string) => {
      const targetPayload = projectKeyOverride ? { projectKey: projectKeyOverride } : undefined;
      const ws = await callResolver<LotRegistryState>('getWorkspaceState', targetPayload);
      setWorkspace(ws);
      setSelectedProjectKey(ws.projectKey);

      const focusLot = rootLotOverride !== undefined ? rootLotOverride : selectedRootLotId;
      const [graph, audit, twg] = await Promise.all([
        callResolver<BlastRadiusGraphResponse>('getBlastRadiusGraph', {
          projectKey: ws.projectKey,
          rootLotId: focusLot || undefined
        }),
        callResolver<ComplianceAuditResponse>('getComplianceAuditLog', {
          projectKey: ws.projectKey
        }),
        callResolver<TeamworkGraphContextResponse>('getTeamworkGraphContext', {
          projectKey: ws.projectKey,
          rootLotId: focusLot || undefined
        }).catch(() => null)
      ]);
      setGraphData(graph);
      setSelectedRootLotId(graph.rootLotId || '');
      setAuditData(audit);
      if (twg) {
        setTeamworkData(twg);
      }
    },
    [selectedRootLotId]
  );

  const loadSurfaceData = useCallback(
    async (projectKeyOverride?: string) => {
      setLoading(true);
      setError(null);
      try {
        const ctx = (await view.getContext()) as ForgeContext;
        const isIssuePanel =
          ctx.moduleKey === 'lotpulse-batch-genealogy-panel' ||
          ctx.extension?.type === 'jira:issuePanel' ||
          Boolean(ctx.extension?.issue?.key);

        if (isIssuePanel) {
          setSurface('issuePanel');
          const data = await callResolver<IssueGenealogyResponse>('getIssueGenealogy');
          setIssueData(data);
        } else {
          const isGlobal =
            ctx.moduleKey === 'lotpulse-global-command' ||
            ctx.extension?.type === 'jira:globalPage' ||
            !ctx.extension?.project?.key;
          setSurface(isGlobal ? 'globalPage' : 'projectPage');
          const requestedKey = projectKeyOverride || ctx.extension?.project?.key || undefined;
          await loadWorkspaceBundle(requestedKey);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load LotPulse CAPA workspace.');
      } finally {
        setLoading(false);
      }
    },
    [loadWorkspaceBundle]
  );

  useEffect(() => {
    void loadSurfaceData();
  }, [loadSurfaceData]);

  const handleSpaceSwitch = async (nextProjectKey: string) => {
    setSelectedProjectKey(nextProjectKey);
    setSelectedRootLotId('');
    setConfirmPurgeSpace(false);
    setLoading(true);
    setError(null);
    setBanner(null);
    try {
      await loadWorkspaceBundle(nextProjectKey, '');
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to switch Jira space to ${nextProjectKey}.`);
    } finally {
      setLoading(false);
    }
  };

  const handlePurgeSpaceRegistry = async () => {
    const targetKey = workspace?.projectKey || selectedProjectKey;
    if (!targetKey) return;
    setPurgingRegistry(true);
    setError(null);
    try {
      const res = await callResolver<PurgeSpaceRegistryResponse>('purgeSpaceRegistry', {
        projectKey: targetKey
      });
      setWorkspace(res.registry);
      setSelectedRootLotId('');
      setSearchTerm('');
      setStageFilter('ALL');
      const [graph, audit, twg] = await Promise.all([
        callResolver<BlastRadiusGraphResponse>('getBlastRadiusGraph', {
          projectKey: res.registry.projectKey
        }),
        callResolver<ComplianceAuditResponse>('getComplianceAuditLog', {
          projectKey: res.registry.projectKey
        }),
        callResolver<TeamworkGraphContextResponse>('getTeamworkGraphContext', {
          projectKey: res.registry.projectKey
        }).catch(() => null)
      ]);
      setGraphData(graph);
      setAuditData(audit);
      if (twg) {
        setTeamworkData(twg);
      }
      setConfirmPurgeSpace(false);
      setBanner(
        `Cleared ${res.registry.projectKey} space registry (${res.deletedLotCount} lot(s) wiped to 0).`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : `Failed to clear space registry for ${targetKey}.`
      );
    } finally {
      setPurgingRegistry(false);
    }
  };

  const handleStatusChange = async (lotId: string, quarantineStatus: QuarantineStatus) => {
    if (!workspace) return;
    setUpdatingLotId(lotId);
    setError(null);
    try {
      const updated = await callResolver<LotRegistryState>('updateLotStatus', {
        projectKey: workspace.projectKey,
        lotId,
        quarantineStatus
      });
      setWorkspace(updated);
      const [graph, audit] = await Promise.all([
        callResolver<BlastRadiusGraphResponse>('getBlastRadiusGraph', {
          projectKey: workspace.projectKey,
          rootLotId: selectedRootLotId
        }),
        callResolver<ComplianceAuditResponse>('getComplianceAuditLog', {
          projectKey: workspace.projectKey
        })
      ]);
      setGraphData(graph);
      setAuditData(audit);
      setBanner(`Updated ${lotId} quarantine status to ${STATUS_META[quarantineStatus].label}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to update status for ${lotId}.`);
    } finally {
      setUpdatingLotId(null);
    }
  };

  const handleSelectGraphNode = async (lotId: string) => {
    setSelectedRootLotId(lotId);
    if (!workspace) return;
    try {
      const graph = await callResolver<BlastRadiusGraphResponse>('getBlastRadiusGraph', {
        projectKey: workspace.projectKey,
        rootLotId: lotId
      });
      setGraphData(graph);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to inspect blast radius for ${lotId}.`);
    }
  };

  const handleInspectLotInGraph = async (lotId: string) => {
    setActiveTab('graph');
    await handleSelectGraphNode(lotId);
  };

  const handleExecuteCascade = async (payload: {
    rootLotId: string;
    reasonCode: string;
    notes: string;
  }): Promise<boolean> => {
    const targetProjectKey =
      surface === 'issuePanel' ? issueData?.projectKey : workspace?.projectKey;
    if (!targetProjectKey) return false;

    setQuarantining(true);
    setError(null);
    try {
      const result = await callResolver<QuarantineCascadeResponse>('quarantineBlastRadius', {
        projectKey: targetProjectKey,
        rootLotId: payload.rootLotId,
        reasonCode: payload.reasonCode,
        notes: payload.notes
      });

      if (surface === 'issuePanel') {
        const refreshedIssue = await callResolver<IssueGenealogyResponse>('getIssueGenealogy', {
          projectKey: targetProjectKey
        });
        setIssueData(refreshedIssue);
      } else {
        setWorkspace(result.registry);
        setGraphData(result.graph);
        const audit = await callResolver<ComplianceAuditResponse>('getComplianceAuditLog', {
          projectKey: targetProjectKey
        });
        setAuditData(audit);
      }

      setBanner(
        `Cascaded quarantine to ${result.quarantinedLotIds.length} node(s), posted ${result.commentedIssueKeys.length} Jira ADF comment(s), and signed SHA-256 audit #${result.auditRecord.sequence}.`
      );
      return true;
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to cascade quarantine across blast radius.'
      );
      return false;
    } finally {
      setQuarantining(false);
    }
  };

  const handleRefreshAudit = async () => {
    if (!workspace) return;
    setVerifyingAudit(true);
    setError(null);
    try {
      const audit = await callResolver<ComplianceAuditResponse>('getComplianceAuditLog', {
        projectKey: workspace.projectKey
      });
      setAuditData(audit);
      const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
      setAuditVerifiedAt(stamp);
      setBanner(
        audit.chainValid
          ? `✓ Verified (${audit.verifiedCount}/${audit.records.length} Hashes Match • 0 Tampered) at ${stamp} · Head ${audit.headHash.slice(0, 12)}…`
          : `⚠ Audit Chain Mismatch detected at ${stamp} (${audit.verifiedCount}/${audit.records.length} valid).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to verify audit log.');
    } finally {
      setVerifyingAudit(false);
    }
  };

  const handleRefreshTeamwork = async () => {
    const targetProject = workspace?.projectKey || selectedProjectKey;
    if (!targetProject) return;
    setTeamworkLoading(true);
    setError(null);
    try {
      const twg = await callResolver<TeamworkGraphContextResponse>('getTeamworkGraphContext', {
        projectKey: targetProject,
        rootLotId: selectedRootLotId
      });
      setTeamworkData(twg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to refresh cross-space Teamwork Graph.');
    } finally {
      setTeamworkLoading(false);
    }
  };

  const handleCreateCapaPlan = async (planTitle: string, ownerNotes: string) => {
    if (!workspace) return;
    setCreatingCapa(true);
    setError(null);
    try {
      const res = await callResolver<CreateCapaPlanResponse>('createCapaActionPlan', {
        projectKey: workspace.projectKey,
        rootLotId: selectedRootLotId,
        planTitle,
        ownerNotes
      });
      const [twg, audit] = await Promise.all([
        callResolver<TeamworkGraphContextResponse>('getTeamworkGraphContext', {
          projectKey: workspace.projectKey,
          rootLotId: selectedRootLotId
        }),
        callResolver<ComplianceAuditResponse>('getComplianceAuditLog', {
          projectKey: workspace.projectKey
        })
      ]);
      setTeamworkData(twg);
      setAuditData(audit);
      setBanner(
        `Created linked Jira CAPA tasks (${res.plan.createdIssues.map((i) => i.issueKey).join(', ')}) and appended SHA-256 audit #${res.auditRecord.sequence}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create CAPA investigation plan.');
    } finally {
      setCreatingCapa(false);
    }
  };

  const handleGenerateDossier = async (spaceKey: string): Promise<FdaDossierRecord | null> => {
    if (!workspace) return null;
    setGeneratingDossier(true);
    setError(null);
    try {
      const res = await callResolver<GenerateFdaDossierResponse>('generateFdaRecallDossier', {
        projectKey: workspace.projectKey,
        rootLotId: selectedRootLotId,
        spaceKey
      });
      const [twg, audit] = await Promise.all([
        callResolver<TeamworkGraphContextResponse>('getTeamworkGraphContext', {
          projectKey: workspace.projectKey,
          rootLotId: selectedRootLotId
        }),
        callResolver<ComplianceAuditResponse>('getComplianceAuditLog', {
          projectKey: workspace.projectKey
        })
      ]);
      setTeamworkData(twg);
      setAuditData(audit);
      setBanner(
        `Published Confluence FDA Recall Dossier #${res.dossier.pageId} in space ${res.dossier.spaceKey} and signed SHA-256 audit #${res.auditRecord.sequence}.`
      );
      return res.dossier;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate Confluence FDA dossier.');
      return null;
    } finally {
      setGeneratingDossier(false);
    }
  };

  const handleSubmitCustomLot = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetKey = workspace?.projectKey || selectedProjectKey || 'CAPA';
    setRegisteringLots(true);
    setError(null);
    try {
      let res: RegisterLotsResponse;
      if (ingestMode === 'single') {
        const lotPayload: CustomLotInput = {
          lotId: customLotId.trim().toUpperCase(),
          materialName: customMaterial.trim(),
          nodeType: customStage,
          parentLotId: customParentLotId.trim().toUpperCase(),
          affectedUnits: Number(customUnits || '0'),
          plantLocation: customPlant.trim(),
          severity: customSeverity
        };
        res = await callResolver<RegisterLotsResponse>('registerCustomLot', {
          projectKey: targetKey,
          lot: lotPayload
        });
      } else {
        const parsedRows = parseErpCsvRows(csvText);
        if (parsedRows.length === 0) {
          throw new Error('Paste at least one CSV data row before importing.');
        }
        res = await callResolver<RegisterLotsResponse>('importLotsBatch', {
          projectKey: targetKey,
          lots: parsedRows
        });
      }

      const nextFocusLot = selectedRootLotId || res.createdLots[0]?.lotId || '';
      const [graph, audit, twg] = await Promise.all([
        callResolver<BlastRadiusGraphResponse>('getBlastRadiusGraph', {
          projectKey: res.registry.projectKey,
          rootLotId: nextFocusLot || undefined
        }).catch(() => null),
        callResolver<ComplianceAuditResponse>('getComplianceAuditLog', {
          projectKey: res.registry.projectKey
        }).catch(() => null),
        callResolver<TeamworkGraphContextResponse>('getTeamworkGraphContext', {
          projectKey: res.registry.projectKey,
          rootLotId: nextFocusLot || undefined
        }).catch(() => null)
      ]);

      setWorkspace(res.registry);
      if (graph) {
        setGraphData(graph);
        setSelectedRootLotId(graph.rootLotId || nextFocusLot);
      } else if (nextFocusLot) {
        setSelectedRootLotId(nextFocusLot);
      }
      if (audit) {
        setAuditData(audit);
      }
      if (twg) {
        setTeamworkData(twg);
      }
      if (ingestMode === 'csv') {
        setCsvText('');
      }
      setShowIngestModal(false);

      if (res.createdLots.length === 0) {
        setBanner(
          `Skipped ${res.skippedLotIds.length} duplicate lot(s) (${res.skippedLotIds.join(', ')}) already present in ${res.registry.projectKey}.`
        );
      } else {
        setBanner(
          `Registered ${res.createdLots.length} lot(s) (${res.createdLots.map((l) => `${l.lotId} -> ${l.jiraIssueKey}`).join(', ')})${res.auditRecord ? ` and signed SHA-256 audit #${res.auditRecord.sequence}` : ''}.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register custom / ERP lots.');
    } finally {
      setRegisteringLots(false);
    }
  };

  const handleCsvFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
      }
    };
    reader.readAsText(file);
  };

  const filteredLots = useMemo(() => {
    if (!workspace) return [];
    const q = searchTerm.trim().toLowerCase();
    return workspace.lots.filter((lot) => {
      if (stageFilter !== 'ALL' && lot.nodeType !== stageFilter) return false;
      if (!q) return true;
      return (
        lot.lotId.toLowerCase().includes(q) ||
        lot.name.toLowerCase().includes(q) ||
        lot.jiraIssueKey.toLowerCase().includes(q) ||
        lot.facility.toLowerCase().includes(q)
      );
    });
  }, [workspace, searchTerm, stageFilter]);

  const kpis = useMemo(() => {
    const lots = workspace?.lots ?? [];
    const totalLots = lots.length;
    const classICount = lots.filter((l) => l.severity === 'CLASS_I').length;
    const holdCount = lots.filter((l) => l.quarantineStatus !== 'CLEARED').length;
    const downstreamUnits = lots
      .filter((l) => l.nodeType === 'FINISHED_BATCH')
      .reduce((sum, l) => sum + l.affectedUnits, 0);
    return { totalLots, classICount, holdCount, downstreamUnits };
  }, [workspace]);

  if (loading && !workspace && !issueData) {
    return (
      <div className={surface === 'issuePanel' ? 'lp-shell lp-shell--panel' : 'lp-shell'}>
        <div className="lp-card">
          <div className="lp-empty">
            <h3>Loading LotPulse Quality &amp; Recall Workspace…</h3>
            <p>Synchronizing live Jira spaces, lot genealogy DAG, and 21 CFR Part 11 audit ledger.</p>
          </div>
        </div>
      </div>
    );
  }

  if (surface === 'issuePanel' && issueData) {
    return (
      <div className="lp-shell lp-shell--panel">
        {error && (
          <div className="lp-alert lp-alert--error">
            <span>{error}</span>
          </div>
        )}
        {banner && (
          <div className="lp-alert lp-alert--info">
            <span>{banner}</span>
          </div>
        )}

        {!issueData.seeded ? (
          <div className="lp-panel-section">
            <div className="lp-panel-label">LotPulse Batch Genealogy</div>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--lp-text-secondary)' }}>
              No production lots registered in <strong>{issueData.projectKey}</strong> yet. Open{' '}
              <strong>LotPulse CAPA Command</strong> and click{' '}
              <strong>+ Register Production Lot / Import CSV</strong> to onboard tracked GMP lots.
            </p>
          </div>
        ) : !issueData.matchedLot ? (
          <div className="lp-panel-section">
            <div className="lp-panel-label">Batch Genealogy &amp; Recall Trace</div>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--lp-text-secondary)' }}>
              Issue <span className="lp-mono">{issueData.issueKey}</span> is not yet linked to a
              tracked LotPulse batch ({issueData.totalRegistryLots} lots active in{' '}
              <strong>{issueData.projectKey}</strong>).
            </p>
          </div>
        ) : (
          <>
            <div className="lp-panel-section">
              <div className="lp-panel-label">Tracked Lot Node</div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                <span className="lp-mono">{issueData.matchedLot.lotId}</span>
                <span className={SEVERITY_META[issueData.matchedLot.severity].badgeClass}>
                  {SEVERITY_META[issueData.matchedLot.severity].label}
                </span>
              </div>
              <div style={{ marginTop: 6, fontWeight: 600 }}>{issueData.matchedLot.name}</div>
              <div style={{ marginTop: 4, fontSize: 12, color: 'var(--lp-text-secondary)' }}>
                {NODE_TYPE_LABELS[issueData.matchedLot.nodeType]} · {issueData.matchedLot.facility}
              </div>
              <div style={{ marginTop: 8, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <span className={STATUS_META[issueData.matchedLot.quarantineStatus].badgeClass}>
                  {STATUS_META[issueData.matchedLot.quarantineStatus].label}
                </span>
                <span className="lp-trace-chip">
                  {issueData.matchedLot.affectedUnits.toLocaleString('en-US')}{' '}
                  {issueData.matchedLot.unitLabel}
                </span>
              </div>

              <div className="lp-panel-cascade">
                <label className="lp-panel-label" htmlFor="lp-panel-reason" style={{ marginBottom: 4 }}>
                  Quick Cascade Containment
                </label>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <select
                    id="lp-panel-reason"
                    className="lp-select lp-select--compact"
                    style={{ flex: 1, minWidth: 150 }}
                    value={panelReasonCode}
                    onChange={(e) => setPanelReasonCode(e.target.value)}
                  >
                    {PANEL_REASON_CODES.map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="lp-btn lp-btn--danger lp-btn--sm"
                    disabled={quarantining}
                    onClick={() =>
                      void handleExecuteCascade({
                        rootLotId: issueData.matchedLot!.lotId,
                        reasonCode: panelReasonCode,
                        notes: `Triggered inline from Jira issue panel ${issueData.issueKey}.`
                      })
                    }
                  >
                    {quarantining ? 'Cascading…' : 'Cascade Quarantine'}
                  </button>
                </div>
              </div>
            </div>

            <div className="lp-panel-section">
              <div className="lp-panel-label">
                Upstream Root Trace ({issueData.upstreamLots.length})
              </div>
              {issueData.upstreamLots.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--lp-text-muted)' }}>
                  Root-cause origin lot (no upstream parent).
                </div>
              ) : (
                issueData.upstreamLots.map((up) => (
                  <div className="lp-panel-row" key={up.lotId}>
                    <div>
                      <div className="lp-mono">{up.lotId}</div>
                      <div style={{ fontSize: 12, color: 'var(--lp-text-secondary)' }}>{up.name}</div>
                    </div>
                    <a
                      className="lp-jira-link"
                      href={getJiraIssueUrl(issueData.siteUrl, up.jiraIssueKey)}
                      onClick={(e) => openJiraIssue(e, issueData.siteUrl, up.jiraIssueKey)}
                    >
                      {up.jiraIssueKey}
                    </a>
                  </div>
                ))
              )}
            </div>

            <div className="lp-panel-section">
              <div className="lp-panel-label">
                Downstream Impacted Nodes ({issueData.downstreamLots.length})
              </div>
              {issueData.downstreamLots.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--lp-text-muted)' }}>
                  Terminal node (no downstream batches or shipments).
                </div>
              ) : (
                issueData.downstreamLots.map((down) => (
                  <div className="lp-panel-row" key={down.lotId}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span className="lp-mono">{down.lotId}</span>
                        <span className={STATUS_META[down.quarantineStatus].badgeClass}>
                          {STATUS_META[down.quarantineStatus].label}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--lp-text-secondary)', marginTop: 2 }}>
                        {down.affectedUnits.toLocaleString('en-US')} {down.unitLabel}
                      </div>
                    </div>
                    <a
                      className="lp-jira-link"
                      href={getJiraIssueUrl(issueData.siteUrl, down.jiraIssueKey)}
                      onClick={(e) => openJiraIssue(e, issueData.siteUrl, down.jiraIssueKey)}
                    >
                      {down.jiraIssueKey}
                    </a>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </div>
    );
  }

  const projectKey = workspace?.projectKey ?? selectedProjectKey ?? 'CAPA';
  const projectName = workspace?.projectName ?? 'Jira Space';
  const siteUrl = workspace?.siteUrl ?? '';
  const availableProjects = workspace?.availableProjects ?? [
    { key: projectKey, name: projectName }
  ];

  return (
    <div className="lp-shell">
      <header className="lp-header">
        <div className="lp-brand-row">
          <div className="lp-mark" aria-hidden="true">
            LP
          </div>
          <div>
            <h1 className="lp-title">LotPulse Quality &amp; Recall Command Workspace</h1>
            <p className="lp-subtitle">
              {surface === 'globalPage' ? 'Global Command · ' : 'Space Command · '}
              GMP Lot Genealogy, Cascade Quarantine &amp; 21 CFR Part 11 Audit Ledger
            </p>
          </div>
        </div>

        <div className="lp-header-actions">
          <label className="lp-space-picker" aria-label="Select Jira Space">
            <span className="lp-space-label">Space:</span>
            <select
              className="lp-select lp-select--space"
              value={projectKey}
              onChange={(e) => void handleSpaceSwitch(e.target.value)}
              disabled={loading || quarantining || registeringLots}
            >
              {availableProjects.map((proj) => (
                <option key={proj.key} value={proj.key}>
                  {proj.key} — {proj.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="lp-btn lp-btn--secondary"
            onClick={() => void loadSurfaceData(projectKey)}
            disabled={loading || quarantining || purgingRegistry}
          >
            Refresh Live Jira
          </button>
          {confirmPurgeSpace ? (
            <>
              <button
                type="button"
                className="lp-btn lp-btn--secondary"
                onClick={() => void handlePurgeSpaceRegistry()}
                disabled={loading || quarantining || registeringLots || purgingRegistry}
              >
                {purgingRegistry ? 'Clearing…' : `Confirm Clear (${projectKey})`}
              </button>
              <button
                type="button"
                className="lp-btn lp-btn--secondary"
                onClick={() => setConfirmPurgeSpace(false)}
                disabled={purgingRegistry}
              >
                Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              className="lp-btn lp-btn--secondary"
              onClick={() => setConfirmPurgeSpace(true)}
              disabled={loading || quarantining || registeringLots || purgingRegistry}
              title={`Clear all stored lots, edges, and audit records for ${projectKey}`}
            >
              Clear Space Registry
            </button>
          )}
          <button
            type="button"
            className="lp-btn lp-btn--primary"
            onClick={() => {
              setIngestMode('single');
              setShowIngestModal(true);
            }}
            disabled={loading || quarantining || purgingRegistry}
          >
            + Register Production Lot / Import CSV
          </button>
        </div>
      </header>

      <nav className="lp-tabs" role="tablist" aria-label="LotPulse CAPA Views">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'overview'}
          className={`lp-tab ${activeTab === 'overview' ? 'lp-tab--active' : ''}`}
          onClick={() => setActiveTab('overview')}
        >
          Overview &amp; Lot Registry
          <span className="lp-tab-count">{workspace?.lots.length ?? 0}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'graph'}
          className={`lp-tab ${activeTab === 'graph' ? 'lp-tab--active' : ''}`}
          onClick={() => setActiveTab('graph')}
        >
          Genealogy Blast-Radius Graph
          <span className="lp-tab-count">{graphData?.edges.length ?? 0}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'audit'}
          className={`lp-tab ${activeTab === 'audit' ? 'lp-tab--active' : ''}`}
          onClick={() => setActiveTab('audit')}
        >
          21 CFR Part 11 Audit Trail
          <span
            className={`lp-tab-count ${
              auditData && !auditData.chainValid ? 'lp-tab-count--alert' : ''
            }`}
          >
            {auditData?.records.length ?? 0}
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'teamwork'}
          className={`lp-tab ${activeTab === 'teamwork' ? 'lp-tab--active' : ''}`}
          onClick={() => setActiveTab('teamwork')}
        >
          Teamwork Graph &amp; Rovo CAPA
          <span className="lp-tab-count">{teamworkData?.nodes.length ?? 0}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'mcp'}
          className={`lp-tab ${activeTab === 'mcp' ? 'lp-tab--active' : ''}`}
          onClick={() => setActiveTab('mcp')}
        >
          Atlassian MCP &amp; Skill.md
          <span className="lp-tab-count">5</span>
        </button>
      </nav>

      {error && (
        <div className="lp-alert lp-alert--error" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="lp-btn lp-btn--secondary lp-btn--sm"
            onClick={() => setError(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {banner && (
        <div className="lp-alert lp-alert--info" role="status">
          <span>{banner}</span>
          <button
            type="button"
            className="lp-btn lp-btn--secondary lp-btn--sm"
            onClick={() => setBanner(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {activeTab === 'overview' && (
        <>
          <section className="lp-kpi-grid" aria-label="Recall Summary KPIs">
            <div className="lp-kpi-card">
              <div className="lp-kpi-label">Active Tracked Lots</div>
              <div className="lp-kpi-value">{kpis.totalLots}</div>
              <div className="lp-kpi-meta">API, Reactor, Batches &amp; Shipments</div>
            </div>

            <div className="lp-kpi-card">
              <div className="lp-kpi-label">Class I Critical Recalls</div>
              <div className={`lp-kpi-value ${kpis.classICount > 0 ? 'lp-kpi-value--critical' : ''}`}>
                {kpis.classICount}
              </div>
              <div className="lp-kpi-meta">Class I Critical Recall Severity</div>
            </div>

            <div className="lp-kpi-card">
              <div className="lp-kpi-label">Affected Downstream Units</div>
              <div className="lp-kpi-value">{kpis.downstreamUnits.toLocaleString('en-US')}</div>
              <div className="lp-kpi-meta">Blister packs across impacted batches</div>
            </div>

            <div className="lp-kpi-card">
              <div className="lp-kpi-label">Active Quarantine Holds</div>
              <div className="lp-kpi-value">{kpis.holdCount}</div>
              <div className="lp-kpi-meta">Nodes pending CAPA clearance</div>
            </div>
          </section>

          <section className="lp-card" aria-label="Lot Registry Table">
            <div className="lp-toolbar">
              <h2 className="lp-toolbar-title">Lot Genealogy &amp; Recall Registry</h2>
              <div className="lp-toolbar-controls">
                <input
                  type="search"
                  className="lp-input"
                  placeholder="Filter lot ID, batch, or Jira key…"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
                <select
                  className="lp-select"
                  value={stageFilter}
                  onChange={(e) => setStageFilter(e.target.value)}
                  aria-label="Filter by node stage"
                >
                  <option value="ALL">All Stages</option>
                  <option value="API_RAW_MATERIAL">API Raw Material</option>
                  <option value="EQUIPMENT_UNIT">Reactor / Equipment</option>
                  <option value="FINISHED_BATCH">Finished Tablet Batch</option>
                  <option value="DISTRIBUTOR_SHIPMENT">Hospital Shipment</option>
                </select>
              </div>
            </div>

            {!workspace?.seeded ? (
              <div className="lp-empty">
                <h3>No Production Lots Registered in This Space</h3>
                <p>
                  Jira space <strong>{projectKey}</strong> has no tracked GMP production lots yet.
                  Register an individual lot or import an ERP CSV batch to create linked Jira issues,
                  directed KVS genealogy edges, and a 21 CFR Part 11 SHA-256 audit entry.
                </p>
                <button
                  type="button"
                  className="lp-btn lp-btn--primary"
                  onClick={() => {
                    setIngestMode('csv');
                    setShowIngestModal(true);
                  }}
                  disabled={loading || quarantining}
                >
                  + Register Production Lot / Import CSV
                </button>
              </div>
            ) : (
              <div className="lp-table-wrap">
                <table className="lp-table">
                  <thead>
                    <tr>
                      <th>Lot / Asset ID</th>
                      <th>Material / CAPA Scope</th>
                      <th>Stage</th>
                      <th>Severity</th>
                      <th className="lp-num">Affected Units</th>
                      <th>Quarantine Status</th>
                      <th>Genealogy Links</th>
                      <th>Jira Record</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredLots.map((lot: LotRecord) => {
                      const sev = SEVERITY_META[lot.severity];
                      const stat = STATUS_META[lot.quarantineStatus];
                      const issueUrl = getJiraIssueUrl(siteUrl, lot.jiraIssueKey);
                      return (
                        <tr key={lot.lotId}>
                          <td>
                            <div className="lp-mono">{lot.lotId}</div>
                            <div style={{ fontSize: 11, color: 'var(--lp-text-muted)', marginTop: 2 }}>
                              {lot.deviationCode}
                            </div>
                          </td>
                          <td>
                            <div style={{ fontWeight: 600 }}>{lot.name}</div>
                            <div style={{ fontSize: 12, color: 'var(--lp-text-secondary)', marginTop: 2 }}>
                              {lot.facility}
                            </div>
                          </td>
                          <td>
                            <span className="lp-badge lp-badge--purple">
                              {NODE_TYPE_LABELS[lot.nodeType]}
                            </span>
                          </td>
                          <td>
                            <span className={sev.badgeClass}>{sev.label}</span>
                          </td>
                          <td className="lp-num">
                            <div style={{ fontWeight: 600 }}>
                              {lot.affectedUnits.toLocaleString('en-US')}
                            </div>
                            <div style={{ fontSize: 11, color: 'var(--lp-text-muted)' }}>
                              {lot.unitLabel}
                            </div>
                          </td>
                          <td>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                              <span className={stat.badgeClass}>{stat.label}</span>
                              <select
                                className="lp-select lp-select--compact"
                                value={lot.quarantineStatus}
                                disabled={updatingLotId === lot.lotId}
                                onChange={(e) =>
                                  void handleStatusChange(
                                    lot.lotId,
                                    e.target.value as QuarantineStatus
                                  )
                                }
                                aria-label={`Quarantine status for ${lot.lotId}`}
                              >
                                <option value="RECALL_ACTIVE">Recall Active</option>
                                <option value="QUARANTINED">Quarantined</option>
                                <option value="HOLD_QA">QA Hold</option>
                                <option value="CLEARED">Cleared</option>
                              </select>
                            </div>
                          </td>
                          <td>
                            <div className="lp-trace-list">
                              {lot.parentLotIds.map((p) => (
                                <span className="lp-trace-chip" key={`p-${p}`} title="Upstream source">
                                  ↑ {p}
                                </span>
                              ))}
                              {lot.childLotIds.map((c) => (
                                <span className="lp-trace-chip" key={`c-${c}`} title="Downstream impact">
                                  ↓ {c}
                                </span>
                              ))}
                            </div>
                            <button
                              type="button"
                              className="lp-link-btn"
                              onClick={() => void handleInspectLotInGraph(lot.lotId)}
                            >
                              Trace in DAG →
                            </button>
                          </td>
                          <td>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
                              <a
                                className="lp-jira-link"
                                href={issueUrl}
                                onClick={(e) => openJiraIssue(e, siteUrl, lot.jiraIssueKey)}
                              >
                                {lot.jiraIssueKey} ↗
                              </a>
                              <span className="lp-badge lp-badge--neutral">{lot.jiraStatus}</span>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {filteredLots.length === 0 && (
                      <tr>
                        <td colSpan={8} style={{ textAlign: 'center', padding: 24, color: 'var(--lp-text-muted)' }}>
                          No lots match the current filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {activeTab === 'graph' && (
        <BlastRadiusGraph
          graph={graphData}
          siteUrl={siteUrl}
          projectKey={projectKey}
          quarantining={quarantining}
          onSelectNode={(lotId) => void handleSelectGraphNode(lotId)}
          onOpenIssue={openJiraIssue}
          onExecuteCascade={handleExecuteCascade}
        />
      )}

      {activeTab === 'audit' && (
        <AuditTrailTab
          audit={auditData}
          projectKey={projectKey}
          loading={loading}
          verifying={verifyingAudit}
          verifiedAt={auditVerifiedAt}
          onRefresh={() => void handleRefreshAudit()}
        />
      )}

      {activeTab === 'teamwork' && (
        <TeamworkRovoTab
          contextData={teamworkData}
          projectKey={projectKey}
          rootLotId={selectedRootLotId}
          siteUrl={siteUrl}
          seeded={Boolean(workspace?.seeded)}
          loading={teamworkLoading}
          creatingCapa={creatingCapa}
          generatingDossier={generatingDossier}
          onRefresh={() => void handleRefreshTeamwork()}
          onCreateCapaPlan={handleCreateCapaPlan}
          onGenerateDossier={handleGenerateDossier}
          onOpenExternalUrl={openExternalUrl}
          onNotify={(msg) => setBanner(msg)}
        />
      )}

      {activeTab === 'mcp' && (
        <McpSkillTab
          siteUrl={siteUrl}
          projectKey={projectKey}
          onNotify={(msg) => setBanner(msg)}
        />
      )}

      {showIngestModal && (
        <div className="lp-modal-backdrop" role="dialog" aria-modal="true" aria-label="Register Production Lot or Import CSV">
          <div className="lp-modal lp-modal--wide">
            <div className="lp-modal-header">
              <h3 className="lp-modal-title">
                Register Production Lot / Import CSV ({projectKey})
              </h3>
            </div>
            <form onSubmit={(e) => void handleSubmitCustomLot(e)}>
              <div className="lp-modal-body">
                <p className="lp-modal-copy">
                  Creates real Jira issues in <strong>{projectKey}</strong>, links parent-to-child
                  genealogy edges in Forge KVS, and appends a SHA-256 21 CFR Part 11 audit entry.
                </p>

                <div className="lp-mode-switch" role="group" aria-label="Ingestion Mode">
                  <button
                    type="button"
                    className={`lp-mode-btn ${ingestMode === 'single' ? 'lp-mode-btn--active' : ''}`}
                    onClick={() => setIngestMode('single')}
                  >
                    Register Single Production Lot
                  </button>
                  <button
                    type="button"
                    className={`lp-mode-btn ${ingestMode === 'csv' ? 'lp-mode-btn--active' : ''}`}
                    onClick={() => setIngestMode('csv')}
                  >
                    ERP Batch CSV Import
                  </button>
                </div>

                {ingestMode === 'single' ? (
                  <div className="lp-form-grid">
                    <div className="lp-field">
                      <label htmlFor="lp-cust-id" className="lp-field-label">Lot / Asset ID</label>
                      <input
                        id="lp-cust-id"
                        className="lp-input"
                        value={customLotId}
                        onChange={(e) => setCustomLotId(e.target.value)}
                        placeholder="e.g. LOT-RAW-101"
                        required
                      />
                    </div>
                    <div className="lp-field">
                      <label htmlFor="lp-cust-name" className="lp-field-label">Material / Batch Name</label>
                      <input
                        id="lp-cust-name"
                        className="lp-input"
                        value={customMaterial}
                        onChange={(e) => setCustomMaterial(e.target.value)}
                        placeholder="e.g. API Raw Material Lot 101"
                        required
                      />
                    </div>
                    <div className="lp-field">
                      <label htmlFor="lp-cust-stage" className="lp-field-label">GMP Stage</label>
                      <select
                        id="lp-cust-stage"
                        className="lp-select"
                        value={customStage}
                        onChange={(e) => setCustomStage(e.target.value as LotNodeType)}
                      >
                        <option value="API_RAW_MATERIAL">API Raw Material</option>
                        <option value="EQUIPMENT_UNIT">Reactor / Equipment</option>
                        <option value="FINISHED_BATCH">Finished Tablet Batch</option>
                        <option value="DISTRIBUTOR_SHIPMENT">Hospital Shipment</option>
                      </select>
                    </div>
                    <div className="lp-field">
                      <label htmlFor="lp-cust-parent" className="lp-field-label">Parent Lot ID (optional)</label>
                      <input
                        id="lp-cust-parent"
                        className="lp-input"
                        list="lp-parent-lots"
                        value={customParentLotId}
                        onChange={(e) => setCustomParentLotId(e.target.value)}
                        placeholder="e.g. EQP-LINE-01"
                      />
                      <datalist id="lp-parent-lots">
                        {(workspace?.lots ?? []).map((l) => (
                          <option key={l.lotId} value={l.lotId} />
                        ))}
                      </datalist>
                    </div>
                    <div className="lp-field">
                      <label htmlFor="lp-cust-units" className="lp-field-label">Affected Units</label>
                      <input
                        id="lp-cust-units"
                        type="number"
                        min={0}
                        className="lp-input"
                        value={customUnits}
                        onChange={(e) => setCustomUnits(e.target.value)}
                        placeholder="e.g. 1000"
                      />
                    </div>
                    <div className="lp-field">
                      <label htmlFor="lp-cust-sev" className="lp-field-label">Recall Severity</label>
                      <select
                        id="lp-cust-sev"
                        className="lp-select"
                        value={customSeverity}
                        onChange={(e) => setCustomSeverity(e.target.value as RecallSeverity)}
                      >
                        <option value="CLASS_I">Class I — Critical</option>
                        <option value="CLASS_II">Class II — Moderate</option>
                        <option value="CLASS_III">Class III — Low</option>
                      </select>
                    </div>
                    <div className="lp-field" style={{ gridColumn: '1 / -1' }}>
                      <label htmlFor="lp-cust-plant" className="lp-field-label">Manufacturing Plant / Hub</label>
                      <input
                        id="lp-cust-plant"
                        className="lp-input"
                        value={customPlant}
                        onChange={(e) => setCustomPlant(e.target.value)}
                        placeholder="e.g. GMP Manufacturing Unit A"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="lp-field">
                    <div className="lp-twg-prompt-row">
                      <label htmlFor="lp-erp-csv" className="lp-field-label">
                        CSV Columns: <code>{CSV_HEADER_LINE}</code>
                      </label>
                      <div className="lp-twg-presets">
                        <label className="lp-link-btn" style={{ cursor: 'pointer' }}>
                          Upload .csv
                          <input
                            type="file"
                            accept=".csv,text/csv"
                            style={{ display: 'none' }}
                            onChange={handleCsvFileUpload}
                          />
                        </label>
                      </div>
                    </div>
                    <textarea
                      id="lp-erp-csv"
                      className="lp-textarea"
                      rows={6}
                      value={csvText}
                      onChange={(e) => setCsvText(e.target.value)}
                      placeholder={`${CSV_HEADER_LINE}\nPaste ERP CSV rows or click Upload .csv`}
                    />
                  </div>
                )}
              </div>

              <div className="lp-modal-footer">
                <button
                  type="button"
                  className="lp-btn lp-btn--secondary"
                  disabled={registeringLots}
                  onClick={() => setShowIngestModal(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="lp-btn lp-btn--primary"
                  disabled={registeringLots}
                >
                  {registeringLots
                    ? 'Creating Jira Issues & Signing Audit…'
                    : ingestMode === 'single'
                      ? 'Register Production Lot'
                      : 'Import ERP CSV Batch'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
