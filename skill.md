---
name: lotpulse-capa-mcp
description: Pharmaceutical GMP lot genealogy, blast-radius recall tracing, cascade quarantine, CAPA planning, and FDA 21 CFR Part 11 dossier automation across Jira and Confluence via Atlassian Rovo MCP.
version: 4.0.0
mcp_endpoint: https://mcp.atlassian.com/forge/c1b228e4-8281-40f8-853e-1abc71509863
---

# LotPulse CAPA Investigator — Atlassian Rovo MCP Skill

Connect external AI engineering and regulatory assistants (**Claude Code**, **Cursor**, **Gemini CLI**, **OpenAI Codex**) directly to **LotPulse CAPA** running on Atlassian Forge (`app.id`: `ari:cloud:ecosystem::app/c1b228e4-8281-40f8-853e-1abc71509863`).

## 1. MCP Server Configuration

Add the following remote MCP server entry to your client configuration (`.mcp.json`, `~/.cursor/mcp.json`, `.gemini/settings.json`, or Codex MCP settings):

```json
{
  "mcpServers": {
    "lotpulse-capa": {
      "url": "https://mcp.atlassian.com/forge/c1b228e4-8281-40f8-853e-1abc71509863",
      "transport": "http"
    }
  }
}
```

> **Site Administrator Prerequisites:**
> Enable Rovo MCP access in **Atlassian Admin -> Security -> Connected Apps** (`one-atlas-crto.atlassian.net`) so OAuth tokens for the active Jira & Confluence user authorize calls to `LotPulse CAPA MCP`.

## 2. Exposed MCP Tools (5 Forge Actions)

| Tool Key | Action Verb | Purpose | Required Inputs | Optional Inputs |
| --- | --- | --- | --- | --- |
| `trace-lot-blast-radius` | `GET` | Compute upstream root-cause path, downstream batches, shipments at risk, and exposed blister packs | `lotId` | `projectKey` (defaults to `CAPA`) |
| `verify-audit-ledger-integrity` | `GET` | Cryptographically verify the 21 CFR Part 11 SHA-256 hash chain and return current `headHash` | — | `projectKey` (defaults to `CAPA`) |
| `execute-cascade-quarantine` | `UPDATE` | Cascade `QUARANTINED` / `HOLD_QA` downstream in Forge KVS, post Jira ADF comments, and append a SHA-256 audit hash | `rootLotId`, `reasonCode` | `projectKey`, `notes` |
| `create-capa-investigation-plan` | `CREATE` | Create linked Jira `CAPA-RCA` and `CAPA-EC` (30-Day Effectiveness Check) work items | `rootLotId` | `projectKey`, `planTitle`, `ownerNotes` |
| `generate-fda-recall-dossier` | `CREATE` | Publish formatted FDA Class I / EU GMP Annex 16 Recall Dossier in Confluence and link back to Jira | `rootLotId` | `projectKey`, `spaceKey`, `alertClassification` |

## 3. Standard FDA 21 CFR Part 11 Recall Runbook

Follow this strict tool invocation sequence during an active API or finished-batch contamination incident:

1. **Trace Blast Radius (`trace-lot-blast-radius`)**
   - Always call first before making mutations (`projectKey: "CAPA"`, `lotId: "LOT-API-2026-409"` or reported lot).
   - Inspect `upstreamRootCausePath`, `downstreamLotIds`, `impactedBatches`, `shipmentsAtRisk`, `exposedPacks`, and `nodesSummary`.
2. **Verify Ledger Integrity Before Mutation (`verify-audit-ledger-integrity`)**
   - Confirm `chainValid === true` and capture `headHash` prior to quarantine sign-off.
3. **Human Confirmation & Cascade Quarantine (`execute-cascade-quarantine`)**
   - Confirm `rootLotId` and GMP `reasonCode` (e.g., `ICH-M7-NITROSAMINE`, `OOS-API-CONTAMINATION`, `FDA-CLASS-I-RECALL`) with the operator before invoking.
   - Records real Atlassian actor `displayName`, posts structured ADF compliance comments to linked Jira issues, and chains a new `sha256Hash`.
4. **Open Corrective & Preventive Actions (`create-capa-investigation-plan`)**
   - Creates linked `CAPA-RCA` and `CAPA-EC` Jira issues tied to the recalled lot.
5. **Publish Regulatory Dossier (`generate-fda-recall-dossier`)**
   - Publishes an HTML/storage Confluence page containing the genealogy blast-radius matrix, linked CAPA tasks, and SHA-256 audit digest, then comments the live Confluence URL back to the origin Jira issue.

## 4. Safety & Regulatory Guardrails

- **Never fabricate compliance hashes or lot counts.** Quote exact `auditSha256Hash`, `headHash`, `jiraIssueKey`, `confluenceUrl`, and `exposedPacks` fields returned by tool calls.
- **No silent mutations.** Never execute `execute-cascade-quarantine`, `create-capa-investigation-plan`, or `generate-fda-recall-dossier` without explicit user intent or an approved recall ticket.
- **Immutable audit chain.** All state-changing tools append sequentially hashed records in `@forge/kvs`; verify integrity via `verify-audit-ledger-integrity` at the end of every workflow.
