import React, { useEffect, useState } from 'react';
import { rovo } from '@forge/bridge';
import {
  FdaDossierRecord,
  TeamworkGraphContextResponse
} from './types';

interface TeamworkRovoTabProps {
  contextData: TeamworkGraphContextResponse | null;
  projectKey: string;
  rootLotId: string;
  siteUrl: string;
  seeded: boolean;
  loading: boolean;
  creatingCapa: boolean;
  generatingDossier: boolean;
  onRefresh: () => void;
  onCreateCapaPlan: (planTitle: string, ownerNotes: string) => Promise<void>;
  onGenerateDossier: (spaceKey: string) => Promise<FdaDossierRecord | null>;
  onOpenExternalUrl: (event: React.MouseEvent<HTMLAnchorElement>, url: string) => void;
  onNotify: (message: string) => void;
}

const PRODUCT_META: Record<string, { label: string; badgeClass: string }> = {
  JIRA_INVENTORY: { label: 'Jira JSM · INV', badgeClass: 'lp-badge lp-badge--amber' },
  JIRA_QUALITY: { label: 'Jira Quality · CAPA', badgeClass: 'lp-badge lp-badge--blue' },
  CONFLUENCE: { label: 'Confluence Wiki', badgeClass: 'lp-badge lp-badge--purple' }
};

export function TeamworkRovoTab({
  contextData,
  projectKey,
  rootLotId,
  siteUrl,
  seeded,
  loading,
  creatingCapa,
  generatingDossier,
  onRefresh,
  onCreateCapaPlan,
  onGenerateDossier,
  onOpenExternalUrl,
  onNotify
}: TeamworkRovoTabProps) {
  const targetLotLabel = rootLotId || '<ROOT_LOT_ID>';
  const defaultPrompt = `Trace the full blast radius for ${targetLotLabel} in ${projectKey}, calculate total exposed packs and impacted shipments, verify the 21 CFR Part 11 SHA-256 audit chain integrity, and provide an executive recall summary`;

  const [rovoPrompt, setRovoPrompt] = useState<string>(defaultPrompt);
  const [selectedSpaceKey, setSelectedSpaceKey] = useState<string>('');
  const [planTitle, setPlanTitle] = useState<string>(
    `Class I Recall CAPA Investigation — ${targetLotLabel}`
  );
  const [ownerNotes, setOwnerNotes] = useState<string>(
    'Verify supplier COA, execute equipment cleaning validation, and reconcile distributor quarantine confirmations.'
  );
  const [launchingRovo, setLaunchingRovo] = useState<boolean>(false);

  useEffect(() => {
    const nextTargetLot = rootLotId || '<ROOT_LOT_ID>';
    setRovoPrompt(
      `Trace the full blast radius for ${nextTargetLot} in ${projectKey}, calculate total exposed packs and impacted shipments, verify the 21 CFR Part 11 SHA-256 audit chain integrity, and provide an executive recall summary`
    );
    setPlanTitle(`Class I Recall CAPA Investigation — ${nextTargetLot}`);
  }, [projectKey, rootLotId]);

  useEffect(() => {
    const spaces = contextData?.confluenceSpaces ?? [];
    if (spaces.length === 0) return;
    const preferred =
      spaces.find((s) => s.key.toUpperCase() === 'QMS') ??
      spaces.find((s) => /qms|gmp|pharma|regulatory/i.test(s.name)) ??
      spaces.find((s) => s.key.toUpperCase() === 'CAPA' || s.key.toUpperCase() === 'QA') ??
      spaces.find((s) => s.type === 'global') ??
      spaces[0];
    const currentExists = selectedSpaceKey && spaces.some((s) => s.key === selectedSpaceKey);
    if (!currentExists || (selectedSpaceKey === 'EO' && preferred.key !== 'EO')) {
      setSelectedSpaceKey(preferred.key);
    }
  }, [contextData, selectedSpaceKey]);

  const handleLaunchRovo = async () => {
    setLaunchingRovo(true);
    try {
      await rovo.open({
        type: 'forge',
        agentKey: 'lotpulse-investigator',
        agentName: 'LotPulse CAPA Investigator',
        prompt: rovoPrompt
      });
      onNotify('Opened LotPulse CAPA Investigator in Atlassian Rovo chat.');
    } catch {
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(rovoPrompt);
        }
        onNotify(
          'Rovo panel is unavailable in this iframe view; prompt copied to clipboard. Open Rovo in Jira top nav and select @LotPulse CAPA Investigator.'
        );
      } catch {
        onNotify(
          'Open Atlassian Rovo in Jira top navigation, pick @LotPulse CAPA Investigator, and paste the investigation prompt.'
        );
      }
    } finally {
      setLaunchingRovo(false);
    }
  };

  const handleCreateCapaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onCreateCapaPlan(planTitle.trim(), ownerNotes.trim());
  };

  const handleGenerateDossierClick = async () => {
    await onGenerateDossier(selectedSpaceKey);
  };

  const invSignals = contextData?.invSignals ?? [];
  const capaPlans = contextData?.capaPlans ?? [];
  const dossiers = contextData?.dossiers ?? [];
  const nodes = contextData?.nodes ?? [];
  const edges = contextData?.edges ?? [];
  const confluenceSpaces = contextData?.confluenceSpaces ?? [];

  const invNodes = nodes.filter((n) => n.product === 'JIRA_INVENTORY');
  const qualityNodes = nodes.filter((n) => n.product === 'JIRA_QUALITY');
  const confluenceNodes = nodes.filter((n) => n.product === 'CONFLUENCE');

  return (
    <div className="lp-twg-stack">
      <section className="lp-card" aria-label="Rovo Agent and CAPA Orchestration">
        <div className="lp-toolbar">
          <div>
            <h2 className="lp-toolbar-title">
              LotPulse CAPA Investigator (Rovo AI) &amp; Regulatory Automation
            </h2>
            <p className="lp-twg-subcopy">
              5 live Rovo &amp; MCP actions wired to Forge: <code>trace-lot-blast-radius</code>,{' '}
              <code>execute-cascade-quarantine</code>, <code>create-capa-investigation-plan</code>,{' '}
              <code>generate-fda-recall-dossier</code>, <code>verify-audit-ledger-integrity</code>.
            </p>
          </div>
          <div className="lp-toolbar-controls">
            <button
              type="button"
              className="lp-btn lp-btn--secondary"
              onClick={onRefresh}
              disabled={loading}
            >
              {loading ? 'Refreshing Graph…' : 'Refresh Cross-Space Context'}
            </button>
            <button
              type="button"
              className="lp-btn lp-btn--primary"
              onClick={() => void handleLaunchRovo()}
              disabled={launchingRovo}
            >
              {launchingRovo ? 'Opening Rovo…' : 'Launch @LotPulse Investigator in Rovo'}
            </button>
          </div>
        </div>

        <div className="lp-twg-prompt-box">
          <div className="lp-twg-prompt-row">
            <label htmlFor="lp-rovo-prompt" className="lp-field-label">
              Rovo Investigation Prompt (pre-filled for {projectKey} · {rootLotId})
            </label>
            <div className="lp-twg-presets">
              <button
                type="button"
                className="lp-link-btn"
                onClick={() =>
                  setRovoPrompt(
                    `Trace blast radius and exposed packs for ${rootLotId} in ${projectKey}.`
                  )
                }
              >
                Preset: Trace Blast Radius
              </button>
              <button
                type="button"
                className="lp-link-btn"
                onClick={() =>
                  setRovoPrompt(
                    `Cascade QA quarantine downstream from ${rootLotId} in ${projectKey} with reason code ICH-M7-NITROSAMINE.`
                  )
                }
              >
                Preset: Cascade Quarantine
              </button>
              <button
                type="button"
                className="lp-link-btn"
                onClick={() =>
                  setRovoPrompt(
                    `Create a CAPA investigation plan in ${projectKey} for ${rootLotId} and publish an FDA Recall Dossier in Confluence.`
                  )
                }
              >
                Preset: CAPA + FDA Dossier
              </button>
            </div>
          </div>
          <textarea
            id="lp-rovo-prompt"
            className="lp-textarea"
            rows={2}
            value={rovoPrompt}
            onChange={(e) => setRovoPrompt(e.target.value)}
          />
        </div>

        <div className="lp-twg-actions-grid">
          <form className="lp-twg-action-card" onSubmit={(e) => void handleCreateCapaSubmit(e)}>
            <div className="lp-twg-action-head">
              <span className="lp-badge lp-badge--blue">Jira CAPA Action</span>
              <span className="lp-mono" style={{ fontSize: 11 }}>
                {projectKey} · {rootLotId}
              </span>
            </div>
            <h3 className="lp-twg-card-title">Create Linked CAPA Action Plan</h3>
            <p className="lp-twg-card-desc">
              Creates 2 linked Jira work items (<code>CAPA-RCA</code> Root Cause +{' '}
              <code>CAPA-EC</code> 30-Day Effectiveness Check) and records a SHA-256 audit entry.
            </p>
            <div className="lp-field">
              <label htmlFor="lp-capa-title" className="lp-field-label">
                CAPA Plan Title
              </label>
              <input
                id="lp-capa-title"
                type="text"
                className="lp-input lp-input--full"
                value={planTitle}
                onChange={(e) => setPlanTitle(e.target.value)}
                disabled={!seeded || creatingCapa}
              />
            </div>
            <div className="lp-field">
              <label htmlFor="lp-capa-notes" className="lp-field-label">
                QA Scope &amp; Validation Notes
              </label>
              <input
                id="lp-capa-notes"
                type="text"
                className="lp-input lp-input--full"
                value={ownerNotes}
                onChange={(e) => setOwnerNotes(e.target.value)}
                disabled={!seeded || creatingCapa}
              />
            </div>
            <div className="lp-twg-card-footer">
              <button
                type="submit"
                className="lp-btn lp-btn--primary"
                disabled={!seeded || creatingCapa}
              >
                {creatingCapa ? 'Creating Jira CAPA Tasks…' : 'Create Linked CAPA Action Plan'}
              </button>
            </div>
          </form>

          <div className="lp-twg-action-card">
            <div className="lp-twg-action-head">
              <span className="lp-badge lp-badge--purple">Confluence Dossier</span>
              <span
                className={`lp-badge ${
                  contextData?.confluenceReady ? 'lp-badge--green' : 'lp-badge--amber'
                }`}
              >
                {contextData?.confluenceReady
                  ? `${confluenceSpaces.length} Space${confluenceSpaces.length === 1 ? '' : 's'} Connected`
                  : 'Confluence Access Pending'}
              </span>
            </div>
            <h3 className="lp-twg-card-title">Generate Confluence FDA Dossier</h3>
            <p className="lp-twg-card-desc">
              Publishes a formatted FDA Class I Field Alert &amp; 21 CFR Part 11 Recall Dossier
              page via Confluence v2 API and comments the live link onto the recall issue.
            </p>
            <div className="lp-field">
              <label htmlFor="lp-conf-space" className="lp-field-label">
                Target Confluence Space
              </label>
              <select
                id="lp-conf-space"
                className="lp-select lp-input--full"
                value={selectedSpaceKey}
                onChange={(e) => setSelectedSpaceKey(e.target.value)}
                disabled={confluenceSpaces.length === 0 || generatingDossier}
              >
                {confluenceSpaces.length === 0 ? (
                  <option value="">No accessible Confluence spaces detected</option>
                ) : (
                  confluenceSpaces.map((sp) => (
                    <option key={sp.id} value={sp.key}>
                      {sp.key} — {sp.name} ({sp.type})
                    </option>
                  ))
                )}
              </select>
            </div>
            {contextData?.confluenceError && (
              <div className="lp-twg-warn-note">{contextData.confluenceError}</div>
            )}
            <div className="lp-twg-card-footer">
              <button
                type="button"
                className="lp-btn lp-btn--primary"
                onClick={() => void handleGenerateDossierClick()}
                disabled={!seeded || generatingDossier || !contextData?.confluenceReady}
              >
                {generatingDossier
                  ? 'Publishing Confluence Page…'
                  : 'Generate Confluence FDA Dossier'}
              </button>
            </div>
          </div>
        </div>
      </section>

      <section className="lp-card" aria-label="Teamwork Graph Cross-Product Relationship View">
        <div className="lp-toolbar">
          <div>
            <h2 className="lp-toolbar-title">
              Teamwork Graph Cross-Product Correlation ({nodes.length} Entities · {edges.length}{' '}
              Relationships)
            </h2>
            <p className="lp-twg-subcopy">
              Live correlation across Jira Service Desk warehouse signals (<code>INV</code>), Jira
              Quality lots &amp; CAPA plans (<code>{projectKey}</code>), and Confluence FDA
              dossiers.
            </p>
            {contextData?.twgNote && (
              <p className="lp-twg-subcopy" style={{ color: 'var(--lp-text-muted)' }}>
                Sync Mode: {contextData.twgNote}
              </p>
            )}
          </div>
          <span
            className={`lp-badge ${
              contextData?.twgApiUsed ? 'lp-badge--purple' : 'lp-badge--green'
            }`}
          >
            {contextData?.twgApiUsed
              ? 'Teamwork Graph API Active'
              : 'Live Jira + Confluence Hybrid'}
          </span>
        </div>

        <div className="lp-twg-columns">
          <div className="lp-twg-col">
            <div className="lp-twg-col-header">
              <span>Warehouse &amp; JSM Signals (INV)</span>
              <span className="lp-tab-count">{invNodes.length}</span>
            </div>
            {invNodes.length === 0 ? (
              <div className="lp-twg-empty">
                No matching operational signals found in INV or JQL cross-space search yet.
              </div>
            ) : (
              <div className="lp-twg-node-list">
                {invNodes.map((node) => (
                  <div className="lp-twg-node" key={node.id}>
                    <div className="lp-twg-node-top">
                      <a
                        className="lp-jira-link"
                        href={node.url}
                        onClick={(e) => onOpenExternalUrl(e, node.url)}
                      >
                        {node.label} ↗
                      </a>
                      <span className={PRODUCT_META[node.product].badgeClass}>{node.status}</span>
                    </div>
                    <div className="lp-twg-node-sub">{node.subtitle}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="lp-twg-col">
            <div className="lp-twg-col-header">
              <span>Quality Lots &amp; Linked CAPA ({projectKey})</span>
              <span className="lp-tab-count">{qualityNodes.length}</span>
            </div>
            {qualityNodes.length === 0 ? (
              <div className="lp-twg-empty">
                Register production lots in {projectKey} to map lot nodes and CAPA tasks.
              </div>
            ) : (
              <div className="lp-twg-node-list">
                {qualityNodes.map((node) => (
                  <div className="lp-twg-node" key={node.id}>
                    <div className="lp-twg-node-top">
                      <a
                        className="lp-jira-link"
                        href={node.url}
                        onClick={(e) => onOpenExternalUrl(e, node.url)}
                      >
                        {node.label} ↗
                      </a>
                      <span
                        className={
                          node.kind === 'CAPA_TASK'
                            ? 'lp-badge lp-badge--purple'
                            : 'lp-badge lp-badge--blue'
                        }
                      >
                        {node.status}
                      </span>
                    </div>
                    <div className="lp-twg-node-sub">{node.subtitle}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="lp-twg-col">
            <div className="lp-twg-col-header">
              <span>Confluence FDA Dossiers</span>
              <span className="lp-tab-count">{confluenceNodes.length}</span>
            </div>
            {confluenceNodes.length === 0 ? (
              <div className="lp-twg-empty">
                Generate a Confluence FDA Dossier above to link formal regulatory evidence here.
              </div>
            ) : (
              <div className="lp-twg-node-list">
                {confluenceNodes.map((node) => (
                  <div className="lp-twg-node" key={node.id}>
                    <div className="lp-twg-node-top">
                      <a
                        className="lp-jira-link"
                        href={node.url}
                        onClick={(e) => onOpenExternalUrl(e, node.url)}
                      >
                        {node.label} ↗
                      </a>
                      <span className="lp-badge lp-badge--green">{node.status}</span>
                    </div>
                    <div className="lp-twg-node-sub">{node.subtitle}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {edges.length > 0 && (
          <div className="lp-twg-edge-strip">
            <span className="lp-field-label">Active Cross-Product Edges:</span>
            {edges.slice(0, 8).map((edge) => (
              <span className="lp-trace-chip" key={edge.id}>
                {edge.fromId.replace(/^(inv:|lot:|capa:|conf:)/, '')} —[{edge.relation}]→{' '}
                {edge.toId.replace(/^(inv:|lot:|capa:|conf:)/, '')}
              </span>
            ))}
          </div>
        )}
      </section>

      <div className="lp-twg-evidence-grid">
        <section className="lp-card" aria-label="INV Warehouse Signals">
          <div className="lp-toolbar">
            <h3 className="lp-toolbar-title">Cross-Space INV &amp; Issue Link Signals</h3>
            <span className="lp-badge lp-badge--amber">{invSignals.length} Found</span>
          </div>
          {invSignals.length === 0 ? (
            <div className="lp-twg-empty">No cross-space INV records returned by live JQL.</div>
          ) : (
            <div className="lp-table-wrap">
              <table className="lp-table">
                <thead>
                  <tr>
                    <th>Issue</th>
                    <th>Summary</th>
                    <th>Linkage</th>
                    <th>Correlated Lots</th>
                  </tr>
                </thead>
                <tbody>
                  {invSignals.slice(0, 8).map((sig) => (
                    <tr key={sig.issueKey}>
                      <td>
                        <a
                          className="lp-jira-link"
                          href={`${siteUrl.replace(/\/$/, '')}/browse/${sig.issueKey}`}
                          onClick={(e) =>
                            onOpenExternalUrl(
                              e,
                              `${siteUrl.replace(/\/$/, '')}/browse/${sig.issueKey}`
                            )
                          }
                        >
                          {sig.issueKey} ↗
                        </a>
                        <div style={{ fontSize: 11, color: 'var(--lp-text-muted)' }}>
                          {sig.projectKey} · {sig.status}
                        </div>
                      </td>
                      <td style={{ fontSize: 12 }}>{sig.summary}</td>
                      <td>
                        <span className="lp-badge lp-badge--neutral">{sig.relationType}</span>
                      </td>
                      <td>
                        <div className="lp-trace-list">
                          {sig.matchedLots.map((lot) => (
                            <span className="lp-trace-chip" key={`${sig.issueKey}-${lot}`}>
                              {lot}
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="lp-card" aria-label="CAPA Plans and Confluence Dossiers">
          <div className="lp-toolbar">
            <h3 className="lp-toolbar-title">Generated CAPA Plans &amp; Confluence Dossiers</h3>
            <span className="lp-badge lp-badge--blue">
              {capaPlans.length} Plans · {dossiers.length} Dossiers
            </span>
          </div>

          <div className="lp-twg-records-list">
            {dossiers.map((dos) => (
              <div className="lp-twg-record" key={dos.id}>
                <div className="lp-twg-node-top">
                  <span className="lp-badge lp-badge--purple">Confluence Dossier · {dos.spaceKey}</span>
                  <a
                    className="lp-jira-link"
                    href={dos.url}
                    onClick={(e) => onOpenExternalUrl(e, dos.url)}
                  >
                    Open Page #{dos.pageId} ↗
                  </a>
                </div>
                <div style={{ fontWeight: 600, fontSize: 13, marginTop: 4 }}>{dos.title}</div>
                <div style={{ fontSize: 11, color: 'var(--lp-text-muted)', marginTop: 2 }}>
                  Root: {dos.rootLotId} · Audit Head: <code>{dos.auditHeadHash.slice(0, 14)}</code>
                </div>
              </div>
            ))}

            {capaPlans.map((plan) => (
              <div className="lp-twg-record" key={plan.id}>
                <div className="lp-twg-node-top">
                  <span className="lp-badge lp-badge--blue">CAPA Plan · {plan.rootLotId}</span>
                  <span style={{ fontSize: 11, color: 'var(--lp-text-muted)' }}>
                    Linked to {plan.linkedRecallIssueKey}
                  </span>
                </div>
                <div style={{ fontWeight: 600, fontSize: 13, marginTop: 4 }}>{plan.title}</div>
                <div className="lp-trace-list" style={{ marginTop: 6 }}>
                  {plan.createdIssues.map((ci) => (
                    <a
                      key={ci.issueKey}
                      className="lp-jira-link"
                      href={`${siteUrl.replace(/\/$/, '')}/browse/${ci.issueKey}`}
                      onClick={(e) =>
                        onOpenExternalUrl(
                          e,
                          `${siteUrl.replace(/\/$/, '')}/browse/${ci.issueKey}`
                        )
                      }
                    >
                      {ci.issueKey} ({ci.phase === 'ROOT_CAUSE_CAPA' ? 'RCA' : 'EC'}) ↗
                    </a>
                  ))}
                </div>
              </div>
            ))}

            {dossiers.length === 0 && capaPlans.length === 0 && (
              <div className="lp-twg-empty">
                No CAPA plans or Confluence dossiers created yet. Use the actions above or ask{' '}
                <strong>@LotPulse CAPA Investigator</strong> in Rovo.
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
