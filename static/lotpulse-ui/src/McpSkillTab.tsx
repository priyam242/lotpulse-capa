import React from 'react';

interface McpSkillTabProps {
  siteUrl: string;
  projectKey: string;
  onNotify: (message: string) => void;
}

const APP_ARI = 'ari:cloud:ecosystem::app/c1b228e4-8281-40f8-853e-1abc71509863';
const MCP_ENDPOINT = 'https://mcp.atlassian.com/forge/c1b228e4-8281-40f8-853e-1abc71509863';

const MCP_CLIENT_CONFIG = `{
  "mcpServers": {
    "lotpulse-capa": {
      "url": "${MCP_ENDPOINT}",
      "transport": "http"
    }
  }
}`;

const MCP_TOOLS = [
  {
    key: 'trace-lot-blast-radius',
    verb: 'GET',
    badgeClass: 'lp-badge lp-badge--blue',
    purpose: 'Compute upstream root-cause path, downstream batches, shipments at risk, and exposed packs.',
    inputs: 'lotId (required), projectKey (optional)'
  },
  {
    key: 'verify-audit-ledger-integrity',
    verb: 'GET',
    badgeClass: 'lp-badge lp-badge--blue',
    purpose: 'Cryptographically verify the 21 CFR Part 11 SHA-256 hash chain and return current headHash.',
    inputs: 'projectKey (optional, defaults to CAPA)'
  },
  {
    key: 'execute-cascade-quarantine',
    verb: 'UPDATE',
    badgeClass: 'lp-badge lp-badge--amber',
    purpose: 'Cascade QUARANTINED & HOLD_QA downstream, post Jira ADF comments, and append SHA-256 record.',
    inputs: 'rootLotId, reasonCode (required); projectKey, notes (optional)'
  },
  {
    key: 'create-capa-investigation-plan',
    verb: 'CREATE',
    badgeClass: 'lp-badge lp-badge--green',
    purpose: 'Create linked Jira CAPA-RCA Root Cause and CAPA-EC 30-Day Effectiveness Check tasks.',
    inputs: 'rootLotId (required); projectKey, planTitle, ownerNotes (optional)'
  },
  {
    key: 'generate-fda-recall-dossier',
    verb: 'CREATE',
    badgeClass: 'lp-badge lp-badge--purple',
    purpose: 'Publish Confluence FDA Class I Recall Dossier with genealogy & SHA-256 digest and link to Jira.',
    inputs: 'rootLotId (required); projectKey, spaceKey, alertClassification (optional)'
  }
];

function buildSkillMarkdown(siteUrl: string, projectKey: string): string {
  const cleanSite = (siteUrl ?? '').trim().replace(/\/$/, '');
  const siteSummary = cleanSite ? `site \`${cleanSite}\`` : 'your Atlassian Cloud site';
  return `---
name: lotpulse-capa-mcp
description: Pharmaceutical GMP lot genealogy, blast-radius recall tracing, cascade quarantine, CAPA planning, and FDA 21 CFR Part 11 dossier automation across Jira and Confluence via Atlassian Rovo MCP.
version: 4.0.0
mcp_endpoint: ${MCP_ENDPOINT}
---

# LotPulse CAPA Investigator — Atlassian Rovo MCP Skill

Connect Claude Code, Cursor, Gemini CLI, or Codex to **LotPulse CAPA** on Atlassian Forge (\`${APP_ARI}\`, ${siteSummary}).

## 1. MCP Client JSON Configuration

\`\`\`json
${MCP_CLIENT_CONFIG}
\`\`\`

## 2. Standard 21 CFR Part 11 Recall Sequence

1. Call \`trace-lot-blast-radius\` (\`projectKey: "${projectKey}"\`, \`lotId: "<ROOT_LOT_ID>"\`) before any write action.
2. Call \`verify-audit-ledger-integrity\` (\`projectKey: "${projectKey}"\`) to inspect \`chainValid\` and \`headHash\`.
3. Ask operator confirmation, then call \`execute-cascade-quarantine\` with explicit \`rootLotId\` and \`reasonCode\`.
4. Call \`create-capa-investigation-plan\` to create linked \`CAPA-RCA\` and \`CAPA-EC\` work items.
5. Call \`generate-fda-recall-dossier\` to publish the formatted Confluence Regulatory Dossier.

## 3. Safety Guardrails

- Never fabricate SHA-256 hashes, Jira issue keys, Confluence URLs, or exposed pack counts.
- Never run \`UPDATE\` or \`CREATE\` recall actions without explicit user confirmation.
`;
}

async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  return false;
}

export function McpSkillTab({ siteUrl, projectKey, onNotify }: McpSkillTabProps) {
  const skillContent = buildSkillMarkdown(siteUrl, projectKey);
  const cleanSite = (siteUrl ?? '').trim().replace(/\/$/, '');

  const handleCopy = async (label: string, text: string) => {
    try {
      const ok = await copyText(text);
      onNotify(ok ? `${label} copied to clipboard.` : `Select and copy the ${label} block manually.`);
    } catch {
      onNotify(`Unable to access clipboard; copy the ${label} block manually.`);
    }
  };

  const handleDownloadSkill = () => {
    const blob = new Blob([skillContent], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'skill.md';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    onNotify('Downloaded open-source skill.md for Claude Code / Cursor / Gemini CLI.');
  };

  return (
    <div className="lp-twg-stack">
      <section className="lp-card" aria-label="Atlassian Rovo MCP Server Endpoint">
        <div className="lp-toolbar">
          <div>
            <h2 className="lp-toolbar-title">
              LotPulse CAPA Rovo MCP Server &amp; Open-Source <code>skill.md</code>
            </h2>
            <p className="lp-twg-subcopy">
              Declared via <code>rovo:mcp</code> (<code>lotpulse-capa-mcp</code>) exposing 5 Forge
              actions over HTTP MCP for external AI coding &amp; regulatory agents.
            </p>
          </div>
          <span className="lp-badge lp-badge--green">rovo:mcp · 5 Tools Ready</span>
        </div>

        <div className="lp-mcp-endpoint-bar">
          <div>
            <div className="lp-field-label">Atlassian Forge MCP Server URL</div>
            <code className="lp-mcp-url">{MCP_ENDPOINT}</code>
          </div>
          <div className="lp-toolbar-controls">
            <button
              type="button"
              className="lp-btn lp-btn--secondary"
              onClick={() => void handleCopy('MCP Endpoint URL', MCP_ENDPOINT)}
            >
              Copy Endpoint URL
            </button>
            <button
              type="button"
              className="lp-btn lp-btn--primary"
              onClick={() => void handleCopy('MCP JSON Config', MCP_CLIENT_CONFIG)}
            >
              Copy MCP JSON Config
            </button>
          </div>
        </div>

        <div className="lp-twg-actions-grid">
          <div className="lp-twg-action-card">
            <div className="lp-twg-action-head">
              <span className="lp-badge lp-badge--blue">Client Setup (.mcp.json)</span>
              <span className="lp-mono" style={{ fontSize: 11 }}>
                Claude Code · Cursor · Gemini CLI · Codex
              </span>
            </div>
            <h3 className="lp-twg-card-title">Remote HTTP MCP Configuration</h3>
            <pre className="lp-code-block">{MCP_CLIENT_CONFIG}</pre>
            <div className="lp-mcp-admin-note">
              <strong>Atlassian Admin Tip:</strong> Enable external Rovo MCP OAuth in{' '}
              <code>Atlassian Admin → Security → Connected Apps</code>{' '}
              {cleanSite ? (
                <>
                  for <code>{cleanSite}</code>
                </>
              ) : (
                'for your Atlassian Cloud site'
              )}{' '}
              so external AI agents can authenticate against <code>LotPulse CAPA MCP</code>.
            </div>
          </div>

          <div className="lp-twg-action-card">
            <div className="lp-twg-action-head">
              <span className="lp-badge lp-badge--purple">Repo Root Skill</span>
              <span className="lp-mono" style={{ fontSize: 11 }}>
                skill.md (v4.0.0)
              </span>
            </div>
            <h3 className="lp-twg-card-title">Open-Source Agent Runbook</h3>
            <p className="lp-twg-card-desc">
              Ships in repository root (<code>skill.md</code>) with 21 CFR Part 11
              invocation sequencing and no-hallucination regulatory guardrails.
            </p>
            <pre className="lp-code-block lp-code-block--short">{skillContent}</pre>
            <div className="lp-toolbar-controls" style={{ marginTop: 'auto' }}>
              <button
                type="button"
                className="lp-btn lp-btn--secondary"
                onClick={() => void handleCopy('skill.md', skillContent)}
              >
                Copy skill.md
              </button>
              <button
                type="button"
                className="lp-btn lp-btn--primary"
                onClick={handleDownloadSkill}
              >
                Download skill.md
              </button>
            </div>
          </div>
        </div>
      </section>

      <section className="lp-card" aria-label="Exposed Rovo MCP Tool Catalog">
        <div className="lp-toolbar">
          <h3 className="lp-toolbar-title">Exposed MCP Tool Capabilities (5 Forge Actions)</h3>
          <span className="lp-mono" style={{ fontSize: 11, color: 'var(--lp-text-muted)' }}>
            {APP_ARI}
          </span>
        </div>

        <div className="lp-table-wrap">
          <table className="lp-table lp-mcp-table">
            <thead>
              <tr>
                <th>MCP Tool Key</th>
                <th>Verb</th>
                <th>Regulatory Capability</th>
                <th>Schema Inputs</th>
              </tr>
            </thead>
            <tbody>
              {MCP_TOOLS.map((tool) => (
                <tr key={tool.key}>
                  <td className="lp-mcp-key-cell">
                    <code className="lp-mcp-tool-key">{tool.key}</code>
                  </td>
                  <td>
                    <span className={tool.badgeClass}>{tool.verb}</span>
                  </td>
                  <td style={{ fontSize: 13 }}>{tool.purpose}</td>
                  <td style={{ fontSize: 12, color: 'var(--lp-text-secondary)' }}>{tool.inputs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
