# LotPulse CAPA

**Pharmaceutical Batch Genealogy, Blast-Radius Quarantine & 21 CFR Part 11 Recall Command Center for Atlassian Jira, Confluence, and Rovo.**

Built for Codegeist 2026 on Atlassian Forge (`nodejs22.x`, Custom UI React 19 + Vite, `@forge/kvs`, Jira REST v3, Confluence REST v2, Teamwork Graph, Rovo Agent, and Rovo MCP Server). **100% Runs on Atlassian** eligible — zero external backend servers and zero outbound API egress.

---

## Problem Statement

When a pharmaceutical Active Pharmaceutical Ingredient (API) lot fails an impurity or stability check (for example, an ICH M7 Nitrosamine excursion), Quality Assurance and Regulatory teams lose critical containment hours reconciling disconnected ERP spreadsheets, reactor batch logs, Jira CAPA tickets, distributor shipments, and FDA/GMP recall dossiers in Confluence.

**LotPulse CAPA** unifies the entire recall containment lifecycle natively inside Atlassian Cloud:

- **Instant Upstream & Downstream Genealogy:** Models directed lot-to-reactor-to-batch-to-shipment DAG lineage (`API_LOT -> REACTOR_BATCH -> FINISHED_BATCH -> SHIPMENT`) inside Forge Key-Value Store (`@forge/kvs`) linked directly to Jira issues.
- **One-Click Cascade Quarantine:** Quarantines a suspect root lot and every downstream batch/shipment atomically, posts structured ADF QA Quarantine notices across all linked Jira issues, and records signed e-signature audit entries.
- **21 CFR Part 11 SHA-256 Audit Ledger:** Every status change, quarantine cascade, CAPA plan creation, Confluence dossier generation, and ERP CSV import appends a tamper-evident entry chained via `previousHash -> sha256Hash` and attributed to the live authenticated Jira user (`/rest/api/3/myself`).
- **Rovo Agent + Rovo MCP + Open-Source `skill.md`:** Exposes 5 reusable Rovo actions both conversationally via `@LotPulse CAPA Investigator` inside Atlassian Cloud and externally via Atlassian Rovo MCP (`rovo:mcp`) for Claude Code, Cursor, Gemini CLI, and Codex.

---

## Architecture

```mermaid
flowchart LR
    subgraph Client["Atlassian Cloud & External AI Clients"]
        JiraUI["Jira Cloud UI<br/>(Global Apps, Project Page, Issue Panel)"]
        RovoChat["Rovo Chat<br/>@LotPulse CAPA Investigator"]
        ExtMCP["External AI Agents<br/>(Claude Code / Cursor / Gemini CLI)<br/>via skill.md"]
    end

    subgraph Forge["LotPulse CAPA Forge App (Runs on Atlassian)"]
        UI["Custom UI (React 19 + Vite)<br/>5 Tabs + Custom Lot/CSV Modal"]
        Resolvers["@forge/resolver (src/index.ts)<br/>12 UI Resolvers"]
        Actions["Rovo & MCP Actions (src/rovoActions.ts)<br/>5 Reusable action Modules"]
        Core["Domain Services<br/>src/capaService.ts & src/teamworkGraph.ts"]
        KVS[("@forge/kvs<br/>Lots, Directed Edges, SHA-256 Ledger,<br/>CAPA Plans, Dossiers")]
    end

    subgraph Atlassian["Atlassian Native APIs (asUser)"]
        JiraAPI["Jira REST API v3<br/>Spaces, Dynamic Issue Types,<br/>JQL Search, Issues & ADF Comments"]
        ConfAPI["Confluence REST API v2<br/>Spaces & Regulatory Dossier Pages"]
        TWG["Teamwork Graph API<br/>requestTeamworkGraph + Hybrid Fallback"]
    end

    JiraUI --> UI --> Resolvers --> Core
    RovoChat --> Actions --> Core
    ExtMCP -- "https://mcp.atlassian.com/forge/c1b228e4-8281-40f8-853e-1abc71509863" --> Actions
    Core --> KVS
    Core --> JiraAPI
    Core --> ConfAPI
    Core --> TWG
```

### App Metadata & Endpoints

| Property | Value |
| :--- | :--- |
| **Forge App ARI** | `ari:cloud:ecosystem::app/c1b228e4-8281-40f8-853e-1abc71509863` |
| **Runtime** | `nodejs22.x` (`Runs on Atlassian` eligible — no external egress) |
| **Jira Modules** | `jira:globalPage` (`lotpulse-global-command`), `jira:projectPage` (`lotpulse-capa-command`), `jira:issuePanel` (`lotpulse-batch-genealogy-panel`) |
| **Rovo Agent** | `rovo:agent` (`lotpulse-investigator` — **LotPulse CAPA Investigator**) |
| **Rovo MCP Server** | `rovo:mcp` (`lotpulse-capa-mcp`) |
| **Hosted MCP URL** | `https://mcp.atlassian.com/forge/c1b228e4-8281-40f8-853e-1abc71509863` |
| **External Agent Skill** | [`skill.md`](./skill.md) |

---

## 3-Minute Judge Testing Guide

1. **Launch & Seed Demo Recall Scenario (30s)**
   - In Jira Cloud, click **Apps -> LotPulse CAPA Command** in the left navigation (or open **LotPulse CAPA Command** inside a Jira Space such as `CAPA` or `INV`).
   - Use the **Space Selector** if needed and click **Seed Demo Pharma Recall Scenario**.
   - This creates real Jira issues linked to 5 traceability nodes (`LOT-API-2026-409 -> RX-04 -> BATCH-AMOX-881` & `BATCH-AMOX-884`, `BATCH-AMOX-881 -> SHP-GUJ-112`) and initializes the SHA-256 audit ledger.

2. **Ingest Custom ERP Batch CSV (30s)**
   - Click **+ Register Lot / Import CSV**, switch to **ERP Batch CSV Import**, and click **Load Sample ERP CSV** (or paste CSV rows using columns `lotId,materialName,stage,parentLotId,affectedUnits,plantLocation,severity`).
   - Optionally enable **Create Jira CAPA issues for imported lots** and import directly into Forge KVS + Jira.

3. **Trace Blast Radius & Execute Cascade Quarantine (45s)**
   - Open the **Genealogy Blast-Radius Graph** tab and select root lot `LOT-API-2026-409`.
   - Inspect the interactive SVG DAG, upstream root-cause path, impacted finished batches, shipments at risk, and total exposed blister packs.
   - Choose reason code `ICH-M7-NITROSAMINE`, add QA e-signature rationale notes, and click **Execute Cascade Quarantine**.
   - Confirm that downstream batches/shipments transition to `QUARANTINED`, linked Jira issues receive structured ADF QA compliance comments, and a new SHA-256 entry is appended.

4. **Test `@LotPulse CAPA Investigator` & Confluence FDA Dossier (45s)**
   - Open the **Teamwork Graph & Rovo CAPA** tab to inspect live correlated Jira CAPA issues and Confluence documentation pages (`requestTeamworkGraph` + native API correlation).
   - Trigger **Create CAPA Investigation Plan** (creates linked Jira root-cause & effectiveness-check issues) and **Generate FDA Recall Dossier in Confluence** (creates a formatted Confluence v2 page with Field Alert banner, genealogy exposure table, and audit head hash).
   - Open Atlassian Rovo Chat and prompt `@LotPulse CAPA Investigator` using its built-in conversation starters to run the same actions conversationally.

5. **Verify 21 CFR Part 11 SHA-256 Audit Chain & External MCP (30s)**
   - Open **21 CFR Part 11 Audit Trail** to inspect the `previousHash -> sha256Hash` ledger verification status (`Verified`) and real Jira actor identity (`/rest/api/3/myself`).
   - Open **Atlassian MCP & Skill.md** to copy the ready-to-use `claude mcp add` command, Cursor JSON config, and [`skill.md`](./skill.md) tool specifications.

---

## Rovo Actions & MCP Tools

All 5 capabilities are registered as reusable Forge `action` modules shared by `rovo:agent` (`lotpulse-investigator`) and `rovo:mcp` (`lotpulse-capa-mcp`):

| Tool / Action Key | Verb | Purpose |
| :--- | :--- | :--- |
| `trace-lot-blast-radius` | `GET` | Traces upstream root cause, downstream batches, shipments at risk, and exposed packs for a lot ID. |
| `execute-cascade-quarantine` | `UPDATE` | Quarantines root + all downstream nodes in `@forge/kvs`, posts Jira ADF QA comments, and logs a SHA-256 entry. |
| `create-capa-investigation-plan` | `CREATE` | Creates structured Jira CAPA investigation & effectiveness-check issues linked to the recall ticket. |
| `generate-fda-recall-dossier` | `CREATE` | Publishes a formatted Regulatory Recall Dossier page in Confluence v2 with genealogy & audit hash digest. |
| `verify-audit-ledger-integrity` | `GET` | Recomputes and verifies the 21 CFR Part 11 SHA-256 hash chain (`chainValid`, `verifiedCount`, `headHash`). |

---

## Least-Privilege Permissions

Declared in [`manifest.yml`](./manifest.yml):

- `storage:app` — Persist lot registry, directed edges, CAPA plans, dossier metadata, and SHA-256 audit ledger in `@forge/kvs`.
- `read:jira-work`, `write:jira-work`, `read:jira-user` — Search spaces, resolve dynamic issue types, create linked recall/CAPA issues, post ADF compliance comments, and resolve authenticated QA actor identity.
- `read:page:confluence`, `write:page:confluence`, `read:space:confluence` — Discover accessible Confluence spaces and publish FDA/GMP Recall Dossier pages.
- `read:graph:issue:jira`, `read:graph:page:confluence` — Query Atlassian Teamwork Graph relationships across Jira issues and Confluence pages.

---

## Local Development, Build & Deploy

### Prerequisites

- **Node.js:** `v22.x` (`nodejs22.x` Forge runtime)
- **Atlassian Forge CLI:** `@forge/cli` authenticated (`forge login`)

### Commands

```bash
# 1. Install backend and Custom UI dependencies
npm install
npm --prefix static/lotpulse-ui install

# 2. Typecheck both backend and UI, and build Custom UI bundle
npm run typecheck
npm run typecheck:ui
npm run build:ui

# 3. Validate manifest.yml, scopes, and Rovo/MCP definitions
forge lint -e production

# 4. Deploy to production
forge deploy -e production

# 5. Install on Jira & Confluence Cloud sites
forge install --site <your-site>.atlassian.net --product jira -e production
forge install --site <your-site>.atlassian.net --product confluence -e production
```

---

## Repository Structure

```text
├── manifest.yml                 # Forge modules (Jira, Rovo Agent, Rovo MCP, 5 actions) & scopes
├── package.json                 # Backend dependencies & typecheck/build scripts
├── skill.md                     # Open-source AI agent skill for Atlassian Rovo MCP
├── LICENSE                      # MIT License
├── src/
│   ├── index.ts                 # Forge Custom UI resolver & Rovo action entrypoint exports
│   ├── capaService.ts           # Genealogy DAG, cascade quarantine, SHA-256 ledger, CSV import, CAPA & dossier services
│   ├── rovoActions.ts           # Reusable Rovo & MCP action handlers
│   ├── teamworkGraph.ts         # Teamwork Graph API probe + Jira/Confluence hybrid correlation
│   ├── seedData.ts              # Deterministic pharma recall dataset & directed edges
│   └── types.ts                 # Shared TypeScript domain interfaces
└── static/lotpulse-ui/          # React 19 + TypeScript + Vite Custom UI application
```

---

## License

Released under the [MIT License](./LICENSE). Copyright (c) 2026 Priyam Prajapati.
