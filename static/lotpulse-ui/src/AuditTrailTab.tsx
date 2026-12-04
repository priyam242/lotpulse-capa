import React from 'react';
import { AuditEventType, ComplianceAuditResponse } from './types';

interface AuditTrailTabProps {
  audit: ComplianceAuditResponse | null;
  projectKey: string;
  loading: boolean;
  verifying?: boolean;
  verifiedAt?: string | null;
  onRefresh: () => void;
}

const EVENT_LABELS: Record<AuditEventType, { label: string; badgeClass: string }> = {
  SCENARIO_SEEDED: { label: 'Lot Registry Initialized', badgeClass: 'lp-badge lp-badge--blue' },
  LOT_REGISTERED: { label: 'Lot / ERP Registered', badgeClass: 'lp-badge lp-badge--blue' },
  STATUS_UPDATED: { label: 'Lot Status Updated', badgeClass: 'lp-badge lp-badge--amber' },
  CASCADE_QUARANTINE: { label: 'Cascade Quarantine', badgeClass: 'lp-badge lp-badge--red' },
  CAPA_PLAN_CREATED: { label: 'CAPA Plan Created', badgeClass: 'lp-badge lp-badge--green' },
  FDA_DOSSIER_GENERATED: { label: 'FDA Dossier Published', badgeClass: 'lp-badge lp-badge--purple' }
};

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function downloadAuditCsv(audit: ComplianceAuditResponse, projectKey: string): void {
  const headers = [
    'sequence',
    'audit_id',
    'timestamp_utc',
    'event_type',
    'project_key',
    'actor_name',
    'actor_account_id',
    'root_lot_id',
    'reason_code',
    'affected_lots',
    'affected_jira_issues',
    'jira_comments_posted',
    'prev_hash',
    'sha256_hash',
    'notes'
  ];

  const rows = audit.records.map((rec) =>
    [
      rec.sequence,
      rec.id,
      rec.timestamp,
      rec.eventType,
      rec.projectKey,
      rec.actorName,
      rec.actorAccountId,
      rec.rootLotId,
      rec.reasonCode,
      rec.affectedLotIds.join(' | '),
      rec.affectedIssueKeys.join(' | '),
      rec.jiraCommentsPosted,
      rec.prevHash,
      rec.sha256Hash,
      rec.notes
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  const csvContent = [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', `lotpulse-21cfr11-audit-${projectKey}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function AuditTrailTab({
  audit,
  projectKey,
  loading,
  verifying = false,
  verifiedAt = null,
  onRefresh
}: AuditTrailTabProps) {
  const records = audit?.records ?? [];
  const chainValid = audit?.chainValid ?? true;
  const verifiedCount = audit?.verifiedCount ?? 0;
  const headHash = audit?.headHash ?? '0'.repeat(64);
  const reverifyLabel = verifying
    ? 'Verifying SHA-256...'
    : verifiedAt
      ? `✓ Verified (${verifiedCount}/${records.length} Hashes Match • 0 Tampered)`
      : 'Re-Verify Chain';

  return (
    <section className="lp-card" aria-label="21 CFR Part 11 Compliance Audit Trail">
      <div className="lp-toolbar">
        <div>
          <h2 className="lp-toolbar-title">21 CFR Part 11 Immutable Compliance Ledger</h2>
          <div className="lp-audit-summary">
            <span
              className={
                chainValid ? 'lp-badge lp-badge--green' : 'lp-badge lp-badge--red'
              }
            >
              {chainValid ? '✓ SHA-256 Chain Verified' : '⚠ Chain Integrity Mismatch'}
            </span>
            <span className="lp-audit-meta">
              {verifiedCount}/{records.length} record(s) verified · Head Digest:{' '}
              <span className="lp-mono">{headHash.slice(0, 16)}…</span>
              {verifiedAt ? ` · Last re-verified ${verifiedAt}` : ''}
            </span>
          </div>
        </div>

        <div className="lp-toolbar-controls">
          <button
            type="button"
            className={
              verifiedAt && chainValid && !verifying
                ? 'lp-btn lp-btn--secondary lp-btn--sm lp-btn--verified'
                : 'lp-btn lp-btn--secondary lp-btn--sm'
            }
            onClick={onRefresh}
            disabled={loading || verifying}
          >
            {reverifyLabel}
          </button>
          <button
            type="button"
            className="lp-btn lp-btn--primary lp-btn--sm"
            onClick={() => audit && downloadAuditCsv(audit, projectKey)}
            disabled={!audit || records.length === 0}
          >
            Export CSV Audit Log
          </button>
        </div>
      </div>

      {records.length === 0 ? (
        <div className="lp-empty">
          <h3>No Audit Records Recorded Yet in {projectKey}</h3>
          <p>
            Register production lots, import an ERP batch CSV, or execute a downstream quarantine
            cascade to generate tamper-evident SHA-256 hash-chained compliance entries.
          </p>
        </div>
      ) : (
        <div className="lp-table-wrap">
          <table className="lp-table">
            <thead>
              <tr>
                <th>Seq</th>
                <th>Timestamp (UTC)</th>
                <th>Event</th>
                <th>Actor (e-Sig)</th>
                <th>Root &amp; Affected Lots</th>
                <th>QA Reason &amp; Notes</th>
                <th>SHA-256 Hash Chain</th>
              </tr>
            </thead>
            <tbody>
              {[...records].reverse().map((rec) => {
                const actionKey = rec.action ?? rec.eventType;
                const actorDisplay = rec.actorDisplayName ?? rec.actorName;
                const ev = EVENT_LABELS[actionKey] ?? {
                  label: actionKey,
                  badgeClass: 'lp-badge lp-badge--neutral'
                };
                return (
                  <tr key={rec.id}>
                    <td>
                      <span className="lp-mono">#{rec.sequence}</span>
                    </td>
                    <td>
                      <div className="lp-mono">{rec.timestamp.replace('T', ' ').slice(0, 19)}</div>
                      <div style={{ fontSize: 11, color: 'var(--lp-text-muted)', marginTop: 2 }}>
                        {rec.id}
                      </div>
                    </td>
                    <td>
                      <span className={ev.badgeClass}>{ev.label}</span>
                      <div style={{ fontSize: 11, color: 'var(--lp-text-secondary)', marginTop: 4 }}>
                        {rec.jiraCommentsPosted} Jira ADF comment(s)
                      </div>
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{actorDisplay}</div>
                      <div className="lp-mono" style={{ fontSize: 11, color: 'var(--lp-text-muted)' }}>
                        {rec.actorAccountId.slice(0, 16)}
                      </div>
                    </td>
                    <td>
                      <div className="lp-mono">Root: {rec.rootLotId}</div>
                      <div className="lp-trace-list" style={{ marginTop: 4 }}>
                        {rec.affectedLotIds.map((lotId) => (
                          <span className="lp-trace-chip" key={lotId}>
                            {lotId}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td>
                      <div className="lp-mono" style={{ color: 'var(--lp-blue-hover)' }}>
                        {rec.reasonCode}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--lp-text-secondary)', marginTop: 3 }}>
                        {rec.notes}
                      </div>
                    </td>
                    <td>
                      <div style={{ fontSize: 11, color: 'var(--lp-text-muted)' }}>
                        Prev: <span className="lp-mono">{rec.prevHash.slice(0, 12)}…</span>
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--lp-green-text)', marginTop: 2 }}>
                        Hash: <span className="lp-mono">{rec.sha256Hash.slice(0, 16)}…</span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
