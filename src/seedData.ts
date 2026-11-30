import { LotNodeType, QuarantineStatus, RecallSeverity } from './types';

export interface SeedLotTemplate {
  lotId: string;
  name: string;
  nodeType: LotNodeType;
  severity: RecallSeverity;
  quarantineStatus: QuarantineStatus;
  affectedUnits: number;
  unitLabel: string;
  facility: string;
  deviationCode: string;
  summary: string;
  descriptionParagraphs: string[];
  labels: string[];
  parentLotIds: string[];
  childLotIds: string[];
}

export const PHARMA_RECALL_SCENARIO_LOTS: SeedLotTemplate[] = [
  {
    lotId: 'LOT-API-2026-409',
    name: 'Amoxicillin Trihydrate API (USP Grade)',
    nodeType: 'API_RAW_MATERIAL',
    severity: 'CLASS_I',
    quarantineStatus: 'RECALL_ACTIVE',
    affectedUnits: 48000,
    unitLabel: 'tablets (downstream)',
    facility: 'API Synthesis Plant B — Ankleshwar',
    deviationCode: 'OOS-2026-0409',
    summary: '[Class I Recall] LOT-API-2026-409 — Amoxicillin Trihydrate API NDMA Impurity OOS',
    descriptionParagraphs: [
      'Root Cause Lot: LOT-API-2026-409 (Amoxicillin Trihydrate API, 420 kg drum lot).',
      'Quality Event: LC-MS/MS stability re-test detected nitrosamine impurity above ICH M7 acceptable intake threshold (Deviation OOS-2026-0409).',
      'Immediate Action: Mandatory Class I Quarantine & Upstream Supplier CAPA initiated. Trace downstream processing on Reactor RX-04 and finished batches BATCH-AMOX-881 and BATCH-AMOX-884.'
    ],
    labels: ['lotpulse-capa', 'class-i-recall', 'api-raw-material'],
    parentLotIds: [],
    childLotIds: ['RX-04', 'BATCH-AMOX-881', 'BATCH-AMOX-884']
  },
  {
    lotId: 'RX-04',
    name: 'Fluidized Bed Reactor & Granulator RX-04',
    nodeType: 'EQUIPMENT_UNIT',
    severity: 'CLASS_I',
    quarantineStatus: 'QUARANTINED',
    affectedUnits: 2,
    unitLabel: 'batches processed',
    facility: 'OSD Granulation Suite 2 — Baddi',
    deviationCode: 'CAPA-EQ-04',
    summary: '[Equipment Hold] Reactor Unit RX-04 — Line Clearance & Swab Verification Required',
    descriptionParagraphs: [
      'Impacted Equipment: Fluidized Bed Reactor & Granulator RX-04.',
      'Exposure: Processed contaminated raw material LOT-API-2026-409 across two consecutive campaign runs (BATCH-AMOX-881 and BATCH-AMOX-884).',
      'CAPA Action: Equipment locked out (LOTO). Triple-solvent CIP sanitization and analytical swab verification (< 10 ppm residual) required before QA release.'
    ],
    labels: ['lotpulse-capa', 'equipment-hold', 'rx-04'],
    parentLotIds: ['LOT-API-2026-409'],
    childLotIds: ['BATCH-AMOX-881', 'BATCH-AMOX-884']
  },
  {
    lotId: 'BATCH-AMOX-881',
    name: 'Amoxicillin 500mg Film-Coated Tablets (Batch 881)',
    nodeType: 'FINISHED_BATCH',
    severity: 'CLASS_I',
    quarantineStatus: 'RECALL_ACTIVE',
    affectedUnits: 24000,
    unitLabel: 'blister packs',
    facility: 'OSD Packaging Line 2 — Baddi',
    deviationCode: 'RCL-2026-881',
    summary: '[Class I Recall] BATCH-AMOX-881 — 24,000 Packs Partially Dispatched (SHP-GUJ-112)',
    descriptionParagraphs: [
      'Finished Drug Product: Amoxicillin 500mg Film-Coated Tablets, Batch BATCH-AMOX-881 (24,000 blister packs).',
      'Genealogy: Synthesized using API lot LOT-API-2026-409 via Reactor Unit RX-04.',
      'Distribution Impact: 12,500 packs shipped under consignment SHP-GUJ-112; remaining 11,500 packs quarantined in Baddi Finished Goods Vault.'
    ],
    labels: ['lotpulse-capa', 'class-i-recall', 'finished-batch'],
    parentLotIds: ['LOT-API-2026-409', 'RX-04'],
    childLotIds: ['SHP-GUJ-112']
  },
  {
    lotId: 'BATCH-AMOX-884',
    name: 'Amoxicillin 500mg Film-Coated Tablets (Batch 884)',
    nodeType: 'FINISHED_BATCH',
    severity: 'CLASS_I',
    quarantineStatus: 'QUARANTINED',
    affectedUnits: 24000,
    unitLabel: 'blister packs',
    facility: 'OSD Packaging Line 2 — Baddi',
    deviationCode: 'QRN-2026-884',
    summary: '[Quarantine Hold] BATCH-AMOX-884 — 24,000 Packs Intercepted Pre-Dispatch',
    descriptionParagraphs: [
      'Finished Drug Product: Amoxicillin 500mg Film-Coated Tablets, Batch BATCH-AMOX-884 (24,000 blister packs).',
      'Genealogy: Synthesized using API lot LOT-API-2026-409 via Reactor Unit RX-04.',
      'Containment Status: 100% intercepted at Baddi QA Cage prior to commercial release. Pending destruction authorization.'
    ],
    labels: ['lotpulse-capa', 'quarantine-hold', 'finished-batch'],
    parentLotIds: ['LOT-API-2026-409', 'RX-04'],
    childLotIds: []
  },
  {
    lotId: 'SHP-GUJ-112',
    name: 'Hospital Distributor Consignment SHP-GUJ-112',
    nodeType: 'DISTRIBUTOR_SHIPMENT',
    severity: 'CLASS_I',
    quarantineStatus: 'HOLD_QA',
    affectedUnits: 12500,
    unitLabel: 'blister packs',
    facility: 'Ahmedabad Cold-Chain Hub → 18 Hospital Pharmacies',
    deviationCode: 'DSP-2026-112',
    summary: '[Distributor Alert] SHP-GUJ-112 — Freeze Hospital Dispensing for BATCH-AMOX-881',
    descriptionParagraphs: [
      'Downstream Shipment: SHP-GUJ-112 (12,500 blister packs from BATCH-AMOX-881).',
      'Consignee Network: 18 tertiary hospital pharmacies across Gujarat & Maharashtra.',
      'Action Required: Issue immediate Class I Pharmacy Stop-Dispense notice, capture reverse-logistics acknowledgement, and reconcile unit counts.'
    ],
    labels: ['lotpulse-capa', 'distributor-recall', 'shp-guj-112'],
    parentLotIds: ['BATCH-AMOX-881'],
    childLotIds: []
  }
];
