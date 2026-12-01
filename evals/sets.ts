import { INVOICES, type InvoiceSpec } from "./dataset";
import { HARD_INVOICES } from "./dataset-hard";

export type EvalSet = "easy" | "hard";

export const EVAL_SETS: Record<EvalSet, { title: string; invoices: InvoiceSpec[] }> = {
  easy: { title: "Easy set: clean invoices with everyday messiness", invoices: INVOICES },
  hard: { title: "Hard set: photos, handwriting, ambiguity, multi-page, odd packs, credits", invoices: HARD_INVOICES },
};

export const invoiceFilename = (spec: InvoiceSpec) => `${spec.id}.${spec.format}`;

export const MEDIA_TYPES: Record<InvoiceSpec["format"], string> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg" };
