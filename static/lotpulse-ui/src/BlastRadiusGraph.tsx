import React, { useMemo, useState } from 'react';
import {
  BlastRadiusEdge,
  BlastRadiusGraphResponse,
  BlastRadiusNode,
  LotNodeType,
  QuarantineStatus
} from './types';

interface BlastRadiusGraphProps {
  graph: BlastRadiusGraphResponse | null;
  siteUrl: string;
  projectKey: string;
  quarantining: boolean;
  onSelectNode: (lotId: string) => void;
  onOpenIssue: (event: React.MouseEvent<HTMLAnchorElement>, siteUrl: string, issueKey: string) => void;
  onExecuteCascade: (payload: {
    rootLotId: string;
    reasonCode: string;
    notes: string;
  }) => Promise<boolean>;
}

const TIER_HEADERS: Array<{ tier: number; title: string; subtitle: string }> = [
  { tier: 0, title: '1. API Raw Material', subtitle: 'Supplier / Drum Origin' },
  { tier: 1, title: '2. Reactor / Equipment', subtitle: 'OSD Processing Unit' },
  { tier: 2, title: '3. Finished Batches', subtitle: 'Packaged Drug Product' },
  { tier: 3, title: '4. Distributor Shipments', subtitle: 'Hospital Cold-Chain' }
];

const REASON_CODES = [
  { value: 'ICH-M7-NITROSAMINE', label: 'ICH-M7-NITROSAMINE — Nitrosamine Impurity Above Threshold' },
  { value: 'OOS-API-CONTAMINATION', label: 'OOS-API-CONTAMINATION — Out-of-Spec Raw Material Lot' },
  { value: 'EQUIPMENT-CROSS-CONTAM', label: 'EQUIPMENT-CROSS-CONTAM — Shared Reactor Campaign Exposure' },
  { value: 'FDA-CLASS-I-RECALL', label: 'FDA-CLASS-I-RECALL — Mandatory Class I Market Withdrawal' },
  { value: 'COLD-CHAIN-EXCURSION', label: 'COLD-CHAIN-EXCURSION — Distribution Thermal Breach' }
];

const STATUS_STYLE: Record<QuarantineStatus, { label: string; fill: string; stroke: string; text: string }> = {
  RECALL_ACTIVE: {
    label: 'RECALL ACTIVE',
    fill: '#FFECEB',
    stroke: '#AE2E24',
    text: '#AE2E24'
  },
  QUARANTINED: {
    label: 'QUARANTINED',
    fill: '#FFF7D6',
    stroke: '#974F0C',
    text: '#974F0C'
  },
  HOLD_QA: {
    label: 'QA HOLD',
    fill: '#E9F2FF',
    stroke: '#0C66E4',
    text: '#0055CC'
  },
  CLEARED: {
    label: 'CLEARED',
    fill: '#DCFFF1',
    stroke: '#216E4E',
    text: '#216E4E'
  }
};

const NODE_TYPE_SHORT: Record<LotNodeType, string> = {
  API_RAW_MATERIAL: 'API LOT',
  EQUIPMENT_UNIT: 'EQUIPMENT',
  FINISHED_BATCH: 'BATCH',
  DISTRIBUTOR_SHIPMENT: 'SHIPMENT'
};

interface PositionedNode {
  node: BlastRadiusNode;
  x: number;
  y: number;
  width: number;
  height: number;
}

export function BlastRadiusGraph({
  graph,
  siteUrl,
  projectKey,
  quarantining,
  onSelectNode,
  onOpenIssue,
  onExecuteCascade
}: BlastRadiusGraphProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [reasonCode, setReasonCode] = useState(REASON_CODES[0].value);
  const [notes, setNotes] = useState('');

  const layout = useMemo(() => {
    if (!graph || !graph.seeded || graph.nodes.length === 0) {
      return { positioned: [] as PositionedNode[], byId: new Map<string, PositionedNode>() };
    }

    const colX = [28, 300, 572, 844];
    const nodeWidth = 224;
    const nodeHeight = 112;
    const topPadding = 68;
    const rowGap = 22;
    const bottomPadding = 24;

    const byTier = new Map<number, BlastRadiusNode[]>();
    for (const node of graph.nodes) {
      const list = byTier.get(node.tier) ?? [];
      list.push(node);
      byTier.set(node.tier, list);
    }

    const maxTierCount = Math.max(
      1,
      ...[0, 1, 2, 3].map((tier) => (byTier.get(tier) ?? []).length)
    );
    const canvasHeight = Math.max(
      368,
      topPadding + maxTierCount * nodeHeight + Math.max(0, maxTierCount - 1) * rowGap + bottomPadding
    );
    const availableHeight = canvasHeight - topPadding - bottomPadding;

    const positioned: PositionedNode[] = [];
    const byId = new Map<string, PositionedNode>();

    for (let tier = 0; tier <= 3; tier += 1) {
      const tierNodes = byTier.get(tier) ?? [];
      const count = tierNodes.length;
      const groupHeight = count * nodeHeight + Math.max(0, count - 1) * rowGap;
      const startY = topPadding + Math.max(0, (availableHeight - groupHeight) / 2);

      tierNodes.forEach((node, idx) => {
        const y = Math.round(startY + idx * (nodeHeight + rowGap));
        const entry: PositionedNode = {
          node,
          x: colX[tier] ?? colX[3],
          y,
          width: nodeWidth,
          height: nodeHeight
        };
        positioned.push(entry);
        byId.set(node.lotId, entry);
      });
    }

    return { positioned, byId, canvasHeight, colX };
  }, [graph]);

  if (!graph || !graph.seeded) {
    return (
      <section className="lp-card">
        <div className="lp-empty">
          <h3>Register Production Lots to Inspect Genealogy Blast-Radius DAG</h3>
          <p>
            No lot genealogy graph exists yet for <strong>{projectKey}</strong>. Click{' '}
            <strong>+ Register Production Lot / Import CSV</strong> above to create linked Jira lot
            nodes and directed DAG edges.
          </p>
        </div>
      </section>
    );
  }

  const focusNode = graph.nodes.find((n) => n.lotId === graph.rootLotId) ?? graph.nodes[0];
  const downstreamNodes = graph.nodes.filter((n) => graph.downstreamLotIds.includes(n.lotId));
  const targetNodesForModal = focusNode
    ? [focusNode, ...downstreamNodes.filter((n) => n.lotId !== focusNode.lotId)]
    : downstreamNodes;

  const handleConfirmCascade = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!focusNode) return;
    const ok = await onExecuteCascade({
      rootLotId: focusNode.lotId,
      reasonCode,
      notes
    });
    if (ok) {
      setModalOpen(false);
      setNotes('');
    }
  };

  return (
    <div className="lp-graph-stack">
      <section className="lp-kpi-grid" aria-label="Blast Radius Impact Totals">
        <div className="lp-kpi-card">
          <div className="lp-kpi-label">Impacted Batches</div>
          <div className="lp-kpi-value">{graph.totals.impactedBatches}</div>
          <div className="lp-kpi-meta">Finished drug product lots in blast radius</div>
        </div>
        <div className="lp-kpi-card">
          <div className="lp-kpi-label">Shipments at Risk</div>
          <div className="lp-kpi-value">{graph.totals.shipmentsAtRisk}</div>
          <div className="lp-kpi-meta">Downstream distributor consignments</div>
        </div>
        <div className="lp-kpi-card">
          <div className="lp-kpi-label">Exposed Blister Packs</div>
          <div className="lp-kpi-value lp-kpi-value--critical">
            {graph.totals.exposedPacks.toLocaleString('en-US')}
          </div>
          <div className="lp-kpi-meta">Downstream from {graph.rootLotId}</div>
        </div>
        <div className="lp-kpi-card">
          <div className="lp-kpi-label">Containment Coverage</div>
          <div className="lp-kpi-value">
            {graph.totals.containedNodes}/{graph.totals.containedNodes + graph.totals.uncontainedNodes}
          </div>
          <div className="lp-kpi-meta">
            {graph.totals.uncontainedNodes === 0
              ? 'All trace nodes quarantined or on QA hold'
              : `${graph.totals.uncontainedNodes} node(s) still require quarantine action`}
          </div>
        </div>
      </section>

      <section className="lp-card" aria-label="Interactive Genealogy Blast-Radius DAG">
        <div className="lp-toolbar">
          <div>
            <h2 className="lp-toolbar-title">
              Lot Genealogy Blast-Radius DAG · Focus: <span className="lp-mono">{graph.rootLotId}</span>
            </h2>
            <div className="lp-breadcrumb-row">
              <span className="lp-breadcrumb-label">Root-Cause Path:</span>
              {graph.upstreamRootCausePath.map((id, idx) => (
                <React.Fragment key={id}>
                  {idx > 0 && <span className="lp-breadcrumb-sep">→</span>}
                  <button
                    type="button"
                    className={`lp-trace-btn ${id === graph.rootLotId ? 'lp-trace-btn--active' : ''}`}
                    onClick={() => onSelectNode(id)}
                  >
                    {id}
                  </button>
                </React.Fragment>
              ))}
            </div>
          </div>

          <div className="lp-toolbar-controls">
            <div className="lp-legend">
              <span className="lp-legend-item">
                <span className="lp-legend-swatch lp-legend-swatch--upstream" /> Upstream Root Trace
              </span>
              <span className="lp-legend-item">
                <span className="lp-legend-swatch lp-legend-swatch--downstream" /> Downstream Blast Radius
              </span>
            </div>
            <button
              type="button"
              className="lp-btn lp-btn--danger"
              onClick={() => setModalOpen(true)}
              disabled={quarantining || !focusNode}
            >
              {quarantining ? 'Cascading Quarantine…' : 'Cascade Quarantine Downstream'}
            </button>
          </div>
        </div>

        <div className="lp-dag-scroll">
          <svg
            className="lp-dag-svg"
            viewBox={`0 0 1096 ${layout.canvasHeight ?? 368}`}
            role="img"
            aria-label="Directed pharmacy recall genealogy graph"
          >
            <defs>
              {layout.positioned.map(({ node, x, y, width, height }) => {
                const clipId = `lp-node-clip-${node.lotId.replace(/[^A-Za-z0-9_-]/g, '_')}`;
                return (
                  <clipPath key={clipId} id={clipId}>
                    <rect x={x + 6} y={y + 4} width={width - 12} height={height - 8} rx={5} />
                  </clipPath>
                );
              })}
              <marker
                id="lp-arrow-downstream"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#AE2E24" />
              </marker>
              <marker
                id="lp-arrow-upstream"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#0C66E4" />
              </marker>
              <marker
                id="lp-arrow-none"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#8993A4" />
              </marker>
            </defs>

            {TIER_HEADERS.map((col, idx) => {
              const x = (layout.colX ?? [28, 300, 572, 844])[idx];
              return (
                <g key={col.tier}>
                  <rect
                    x={x - 10}
                    y={10}
                    width={244}
                    height={(layout.canvasHeight ?? 368) - 20}
                    rx={8}
                    fill="#FAFBFC"
                    stroke="#EBECF0"
                    strokeWidth={1}
                  />
                  <text x={x + 4} y={30} fontSize={11} fontWeight={700} fill="#172B4D">
                    {col.title}
                  </text>
                  <text x={x + 4} y={45} fontSize={10} fill="#626F86">
                    {col.subtitle}
                  </text>
                </g>
              );
            })}

            {graph.edges.map((edge: BlastRadiusEdge) => {
              const from = layout.byId.get(edge.fromLotId);
              const to = layout.byId.get(edge.toLotId);
              if (!from || !to) return null;

              const x1 = from.x + from.width + 1;
              const y1 = from.y + from.height / 2;
              const x2 = to.x - 4;
              const y2 = to.y + to.height / 2;
              const ctrlOffset = Math.max(24, (x2 - x1) * 0.48);
              const pathD = `M ${x1} ${y1} C ${x1 + ctrlOffset} ${y1}, ${x2 - ctrlOffset} ${y2}, ${x2} ${y2}`;

              const strokeColor =
                edge.highlighted === 'DOWNSTREAM'
                  ? '#AE2E24'
                  : edge.highlighted === 'UPSTREAM'
                    ? '#0C66E4'
                    : '#B3BAC5';
              const strokeWidth = edge.highlighted === 'NONE' ? 1.6 : 2.5;
              const markerId =
                edge.highlighted === 'DOWNSTREAM'
                  ? 'url(#lp-arrow-downstream)'
                  : edge.highlighted === 'UPSTREAM'
                    ? 'url(#lp-arrow-upstream)'
                    : 'url(#lp-arrow-none)';

              return (
                <g key={edge.id}>
                  <path
                    d={pathD}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={strokeWidth}
                    markerEnd={markerId}
                  />
                </g>
              );
            })}

            {layout.positioned.map(({ node, x, y, width, height }) => {
              const statusMeta = STATUS_STYLE[node.quarantineStatus];
              const isFocus = node.isFocus;
              const cardBorder = isFocus
                ? '#0C66E4'
                : node.inDownstreamBlast
                  ? '#AE2E24'
                  : node.inUpstreamPath
                    ? '#0C66E4'
                    : '#DFE1E6';
              const cardFill = isFocus
                ? '#F4F8FF'
                : node.inDownstreamBlast
                  ? '#FFF8F7'
                  : '#FFFFFF';
              const titleText =
                node.name.length > 26 ? `${node.name.slice(0, 25)}…` : node.name;
              const clipId = `lp-node-clip-${node.lotId.replace(/[^A-Za-z0-9_-]/g, '_')}`;
              const lotFontSize = node.lotId.length > 15 ? 10 : 11;

              return (
                <g
                  key={node.lotId}
                  className="lp-dag-node"
                  onClick={() => onSelectNode(node.lotId)}
                  role="button"
                  tabIndex={0}
                  aria-label={`Inspect lot ${node.lotId}`}
                >
                  <rect
                    x={x}
                    y={y}
                    width={width}
                    height={height}
                    rx={7}
                    fill={cardFill}
                    stroke={cardBorder}
                    strokeWidth={isFocus ? 2.5 : 1.5}
                  />
                  <g clipPath={`url(#${clipId})`}>
                    <text
                      x={x + 14}
                      y={y + 23}
                      fontSize={lotFontSize}
                      fontWeight={700}
                      fontFamily="SFMono-Regular, Consolas, Menlo, monospace"
                      fill="#172B4D"
                    >
                      {node.lotId}
                    </text>
                    <rect
                      x={x + width - 72}
                      y={y + 10}
                      width={58}
                      height={17}
                      rx={3}
                      fill="#F1F2F4"
                    />
                    <text
                      x={x + width - 43}
                      y={y + 22}
                      fontSize={8.5}
                      fontWeight={700}
                      textAnchor="middle"
                      fill="#44546F"
                    >
                      {NODE_TYPE_SHORT[node.nodeType]}
                    </text>

                    <text x={x + 14} y={y + 46} fontSize={11.5} fontWeight={600} fill="#172B4D">
                      {titleText}
                    </text>
                    <text x={x + 14} y={y + 63} fontSize={10.5} fill="#626F86">
                      {node.affectedUnits.toLocaleString('en-US')} {node.unitLabel}
                    </text>

                    <rect
                      x={x + 14}
                      y={y + 76}
                      width={96}
                      height={21}
                      rx={3}
                      fill={statusMeta.fill}
                      stroke={statusMeta.stroke}
                      strokeWidth={0.8}
                    />
                    <text
                      x={x + 62}
                      y={y + 90}
                      fontSize={9.5}
                      fontWeight={700}
                      textAnchor="middle"
                      fill={statusMeta.text}
                    >
                      {statusMeta.label}
                    </text>

                    <text
                      x={x + width - 14}
                      y={y + 90}
                      fontSize={10.5}
                      fontWeight={700}
                      fontFamily="SFMono-Regular, Consolas, Menlo, monospace"
                      textAnchor="end"
                      fill="#0C66E4"
                    >
                      {node.jiraIssueKey}
                    </text>
                  </g>
                </g>
              );
            })}
          </svg>
        </div>

        {focusNode && (
          <div className="lp-inspector">
            <div className="lp-inspector-main">
              <div className="lp-panel-label">Selected Node Inspector</div>
              <div className="lp-inspector-title-row">
                <span className="lp-mono">{focusNode.lotId}</span>
                <span>·</span>
                <strong>{focusNode.name}</strong>
                <a
                  className="lp-jira-link"
                  href={`${siteUrl.replace(/\/$/, '')}/browse/${focusNode.jiraIssueKey}`}
                  onClick={(e) => onOpenIssue(e, siteUrl, focusNode.jiraIssueKey)}
                >
                  {focusNode.jiraIssueKey} ↗
                </a>
              </div>
              <div className="lp-inspector-meta">
                <span>Facility: {focusNode.facility}</span>
                <span>Deviation: {focusNode.deviationCode}</span>
                <span>Downstream Scope: {downstreamNodes.length} linked node(s)</span>
              </div>
            </div>
            <div className="lp-inspector-actions">
              <button
                type="button"
                className="lp-btn lp-btn--danger lp-btn--sm"
                onClick={() => setModalOpen(true)}
                disabled={quarantining}
              >
                Quarantine Downstream from {focusNode.lotId}
              </button>
            </div>
          </div>
        )}
      </section>

      {modalOpen && focusNode && (
        <div className="lp-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="lp-q-title">
          <div className="lp-modal">
            <div className="lp-modal-header">
              <h3 id="lp-q-title" className="lp-modal-title">
                21 CFR Part 11 · Cascade Quarantine Confirmation
              </h3>
              <button
                type="button"
                className="lp-btn lp-btn--secondary lp-btn--sm"
                onClick={() => setModalOpen(false)}
                disabled={quarantining}
              >
                Close
              </button>
            </div>

            <form onSubmit={handleConfirmCascade}>
              <div className="lp-modal-body">
                <p className="lp-modal-copy">
                  Triggering containment from <span className="lp-mono">{focusNode.lotId}</span> will
                  place <strong>{targetNodesForModal.length}</strong> lot node(s) under QA Hold /
                  Quarantine in Forge KVS, post FDA/GMP ADF compliance comments to each linked Jira
                  work item, and append a SHA-256 chained audit record.
                </p>

                <div className="lp-modal-targets">
                  {targetNodesForModal.map((target) => (
                    <span className="lp-trace-chip" key={target.lotId}>
                      {target.lotId} ({target.jiraIssueKey}) →{' '}
                      {target.nodeType === 'DISTRIBUTOR_SHIPMENT' ? 'HOLD_QA' : 'QUARANTINED'}
                    </span>
                  ))}
                </div>

                <label className="lp-field">
                  <span className="lp-field-label">QA Reason Code (Required)</span>
                  <select
                    className="lp-select lp-select--full"
                    value={reasonCode}
                    onChange={(e) => setReasonCode(e.target.value)}
                    required
                  >
                    {REASON_CODES.map((rc) => (
                      <option key={rc.value} value={rc.value}>
                        {rc.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="lp-field">
                  <span className="lp-field-label">CAPA / QA Containment Notes (Optional)</span>
                  <textarea
                    className="lp-textarea"
                    rows={3}
                    placeholder="e.g., Lock out OSD suite vault cages, issue Class I pharmacy stop-dispense fax."
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    maxLength={500}
                  />
                </label>
              </div>

              <div className="lp-modal-footer">
                <button
                  type="button"
                  className="lp-btn lp-btn--secondary"
                  onClick={() => setModalOpen(false)}
                  disabled={quarantining}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="lp-btn lp-btn--danger"
                  disabled={quarantining}
                >
                  {quarantining ? 'Executing Cascade & Signing Audit…' : 'Confirm Cascade Quarantine'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
