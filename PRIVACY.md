# Privacy Policy — LotPulse CAPA

**Effective Date:** 2026-11-30  
**App Name:** LotPulse CAPA  
**App ID:** `ari:cloud:ecosystem::app/c1b228e4-8281-40f8-853e-1abc71509863`  
**Maintainer:** Priyam Prajapati

## 1. Runs on Atlassian — Zero External Data Egress

LotPulse CAPA is built **100% on Atlassian Forge** (`Runs on Atlassian` infrastructure, `nodejs22.x`).  
All computation, batch genealogy graph traversal, quarantine cascade workflows, SHA-256 audit hash-chain logging, Rovo agent/action execution, and MCP tool handlers run entirely within Atlassian's Forge runtime.

LotPulse CAPA makes **zero external network calls**, sends **no data to third-party servers**, and uses **no external databases, analytics trackers, or LLM endpoints**.

## 2. Data Processed and Stored

LotPulse CAPA processes only the workspace data required to operate within your Atlassian Cloud site:

- **Batch Genealogy & Quarantine State (`@forge/kvs`):** Lot/batch nodes, directed parent-child edges, exposure counts, quarantine statuses, and tamper-evident SHA-256 audit ledger entries scoped to your Jira project/site in Forge Key-Value Store (`storage:app`).
- **Jira Work Items & Comments:** Reads and creates/updates Jira issues, issue types, projects, and QA compliance ADF comments via Jira REST API v3 using `api.asUser()` under user permissions.
- **Confluence Recall Dossiers:** Reads Confluence spaces/pages and creates formatted recall dossier pages via Confluence REST API v2 using `api.asUser()`.
- **Teamwork Graph & Rovo:** Queries issue and page relationship context via Atlassian Teamwork Graph (`requestTeamworkGraph`) and exposes Rovo actions/MCP tools within Atlassian's permission boundary.

## 3. Permissions & Least-Privilege Scopes

LotPulse CAPA declares only the following Forge scopes in `manifest.yml`:

- `storage:app`
- `read:jira-work`, `read:jira-user`, `write:jira-work`
- `read:page:confluence`, `write:page:confluence`, `read:space:confluence`
- `read:graph:issue:jira`, `read:graph:page:confluence`

## 4. Data Retention & Deletion

All app-stored genealogy records and audit ledger entries reside inside your Atlassian Forge site storage (`@forge/kvs`) and follow Atlassian Cloud's tenant lifecycle and site administration controls. Uninstalling the app removes runtime access, and site administrators can manage app data through Atlassian Cloud administration.

## 5. Contact

For privacy questions or data inquiries, please open an issue at:  
https://github.com/priyam242/lotpulse-capa/issues
