import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { invoke, router, view } from '@forge/bridge';
import {
  IssueGenealogyResponse,
  LotNodeType,
  LotRecord,
  LotRegistryState,
  QuarantineStatus,
  RecallSeverity
} from './types';

type ModuleSurface = 'projectPage' | 'issuePanel';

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

function getJiraIssueUrl(siteUrl: string, issueKey: string): string {
  const cleanSite = siteUrl ? siteUrl.replace(/\/$/, '') : 'https://one-atlas-crto.atlassian.net';
  return `${cleanSite}/browse/${issueKey}`;
}

function openJiraIssue(
  event: React.MouseEvent<HTMLAnchorElement>,
  siteUrl: string,
  issueKey: string
): void {
  event.preventDefault();
  const fullUrl = getJiraIssueUrl(siteUrl, issueKey);
  router.open(fullUrl).catch(() => {
    router.navigate(`/browse/${issueKey}`);
  });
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
  const [loading, setLoading] = useState<boolean>(true);
  const [seeding, setSeeding] = useState<boolean>(false);
  const [updatingLotId, setUpdatingLotId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const [workspace, setWorkspace] = useState<LotRegistryState | null>(null);
  const [issueData, setIssueData] = useState<IssueGenealogyResponse | null>(null);

  const [searchTerm, setSearchTerm] = useState<string>('');
  const [stageFilter, setStageFilter] = useState<string>('ALL');

  const loadSurfaceData = useCallback(async () => {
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
        setSurface('projectPage');
        const data = await callResolver<LotRegistryState>('getWorkspaceState');
        setWorkspace(data);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load LotPulse CAPA workspace.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSurfaceData();
  }, [loadSurfaceData]);

  const handleSeedDemo = async () => {
    setSeeding(true);
    setError(null);
    setBanner(null);
    try {
      const targetProjectKey =
        surface === 'issuePanel' ? issueData?.projectKey : workspace?.projectKey;
      const seededState = await callResolver<LotRegistryState>('seedDemoScenario', {
        projectKey: targetProjectKey
      });
      setWorkspace(seededState);
      setBanner(
        `Seeded ${seededState.lots.length} linked recall records in Jira project ${seededState.projectKey} and persisted lot genealogy to Forge KVS.`
      );
      if (surface === 'issuePanel') {
        const refreshedIssue = await callResolver<IssueGenealogyResponse>('getIssueGenealogy', {
          projectKey: targetProjectKey
        });
        setIssueData(refreshedIssue);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to seed demo pharma recall scenario.');
    } finally {
      setSeeding(false);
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
      setBanner(`Updated ${lotId} quarantine status to ${STATUS_META[quarantineStatus].label}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to update status for ${lotId}.`);
    } finally {
      setUpdatingLotId(null);
    }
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

  if (loading) {
    return (
      <div className={surface === 'issuePanel' ? 'lp-shell lp-shell--panel' : 'lp-shell'}>
        <div className="lp-card">
          <div className="lp-empty">
            <h3>Loading LotPulse Quality &amp; Recall Workspace…</h3>
            <p>Synchronizing live Jira issues and Forge KVS lot genealogy state.</p>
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
            <p style={{ margin: '0 0 10px', fontSize: 13, color: 'var(--lp-text-secondary)' }}>
              No pharma recall registry seeded in <strong>{issueData.projectKey}</strong> yet.
            </p>
            <button
              type="button"
              className="lp-btn lp-btn--primary lp-btn--sm"
              onClick={handleSeedDemo}
              disabled={seeding}
            >
              {seeding ? 'Seeding Jira & KVS…' : 'Seed Demo Pharma Recall Scenario'}
            </button>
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
            </div>

            <div className="lp-panel-section">
              <div className="lp-panel-label">
                Upstream Source Lots ({issueData.upstreamLots.length})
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
                      <div className="lp-mono">{down.lotId}</div>
                      <div style={{ fontSize: 12, color: 'var(--lp-text-secondary)' }}>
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

  const projectKey = workspace?.projectKey ?? 'INV';
  const projectName = workspace?.projectName ?? 'Inventory Management';
  const siteUrl = workspace?.siteUrl ?? 'https://one-atlas-crto.atlassian.net';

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
              GMP Lot Genealogy, Contamination Quarantine &amp; CAPA Execution · Jira Cloud + Forge KVS
            </p>
          </div>
        </div>

        <div className="lp-header-actions">
          <span className="lp-project-pill">
            Project: <span className="lp-mono">{projectKey}</span> ({projectName})
          </span>
          <button
            type="button"
            className="lp-btn lp-btn--secondary"
            onClick={loadSurfaceData}
            disabled={loading || seeding}
          >
            Refresh Live Jira
          </button>
          <button
            type="button"
            className="lp-btn lp-btn--primary"
            onClick={handleSeedDemo}
            disabled={seeding}
          >
            {seeding
              ? 'Seeding Jira Issues & KVS…'
              : workspace?.seeded
                ? 'Verify / Sync Demo Scenario'
                : 'Seed Demo Pharma Recall Scenario'}
          </button>
        </div>
      </header>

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
          <div className="lp-kpi-meta">FDA / CDSCO Class I Severity</div>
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
            <h3>No Recall Scenario Seeded in {projectKey}</h3>
            <p>
              Trigger the 1-click pharma recall seeder to create linked Jira issues for contaminated
              API lot <strong>LOT-API-2026-409</strong>, reactor <strong>RX-04</strong>, finished
              batches <strong>BATCH-AMOX-881</strong> &amp; <strong>BATCH-AMOX-884</strong>, and
              hospital shipment <strong>SHP-GUJ-112</strong>, backed by Forge KVS genealogy.
            </p>
            <button
              type="button"
              className="lp-btn lp-btn--primary"
              onClick={handleSeedDemo}
              disabled={seeding}
            >
              {seeding ? 'Seeding Jira Issues & KVS…' : 'Seed Demo Pharma Recall Scenario'}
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
    </div>
  );
}
