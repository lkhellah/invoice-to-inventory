/**
 * Renders the eval invoices (evals/dataset.ts and evals/dataset-hard.ts) to
 * evals/invoices/.
 *
 *   pdf  written directly with pdfkit (multi-page when there are many lines)
 *   png  PDF rasterised with macOS `sips`: a clean scan
 *   jpg  rasterised, then degraded by scripts/photo_effect.py to look like a
 *        phone photo or a marked-up scan (needs python3 with Pillow and numpy)
 *
 * Handwritten marks use the macOS "Bradley Hand" font. The outputs are kept in
 * the repo, so this only needs to run when the dataset changes.
 *
 *   npm run invoices                 all sets
 *   npm run invoices -- --set=hard   one set
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import type { InvoiceLine, InvoiceSpec } from "../evals/dataset";
import { EVAL_SETS, invoiceFilename, type EvalSet } from "../evals/sets";

const OUT_DIR = path.resolve("evals/invoices");
const HAND_FONT = "/System/Library/Fonts/Supplemental/Bradley Hand Bold.ttf";
const INK = "#1b2f8f";
const LINES_PER_PAGE = 12;
const LEFT = 48;
const RIGHT = 564;

const money = (n: number) => (n < 0 ? `-${Math.abs(n).toFixed(2)}` : n.toFixed(2));
const chunk = <T>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

type Doc = InstanceType<typeof PDFDocument>;

/** Text in pen: blue, handwriting font, slightly off the baseline. */
function pen(doc: Doc, text: string, x: number, y: number, size = 15, angle = -4) {
  doc.save();
  doc.rotate(angle, { origin: [x, y] });
  doc.font("Hand").fontSize(size).fillColor(INK).text(text, x, y, { lineBreak: false });
  doc.restore();
  doc.fillColor("black");
}

function penStroke(doc: Doc, x1: number, y1: number, x2: number, y2: number) {
  doc.save();
  doc.moveTo(x1, y1).bezierCurveTo(x1 + (x2 - x1) / 3, y1 - 2, x1 + ((x2 - x1) * 2) / 3, y2 + 2, x2, y2).lineWidth(1.4).strokeColor(INK).stroke();
  doc.restore();
}

function penTick(doc: Doc, x: number, y: number) {
  doc.save();
  doc.moveTo(x, y + 5).lineTo(x + 4, y + 10).lineTo(x + 12, y - 2).lineWidth(1.5).strokeColor(INK).stroke();
  doc.restore();
}

function renderPdf(spec: InvoiceSpec, file: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "LETTER", margin: 48 });
    const stream = fs.createWriteStream(file);
    doc.pipe(stream);
    const bold = `${spec.font}-Bold`;
    const usesPen = spec.handNote || spec.lines.some((line) => line.hand);
    if (usesPen) {
      if (!fs.existsSync(HAND_FONT)) throw new Error(`Handwriting font not found at ${HAND_FONT} (macOS only).`);
      doc.registerFont("Hand", HAND_FONT);
    }
    const showOrdered = spec.lines.some((line) => line.ordered !== undefined);
    const cols = showOrdered
      ? { code: 48, desc: 108, ord: 330, qty: 368, unit: 410, price: 452, ext: 510 }
      : { code: 48, desc: 108, ord: 0, qty: 360, unit: 404, price: 448, ext: 510 };
    const descWidth = (showOrdered ? cols.ord : cols.qty) - cols.desc - 8;

    const pages = spec.lines.length > LINES_PER_PAGE + 2 ? chunk(spec.lines, LINES_PER_PAGE) : [spec.lines];
    let y = 0;

    const header = (pageNo: number) => {
      doc.font(bold).fontSize(18).fillColor("black").text(spec.supplier.name, LEFT, 48);
      doc.font(spec.font).fontSize(9).text(spec.supplier.address).text(spec.supplier.phone);
      doc.font(bold).fontSize(22).text("INVOICE", 400, 48, { width: 164, align: "right" });
      doc.font(spec.font).fontSize(10).text(`No. ${spec.invoiceNo}`, 400, 76, { width: 164, align: "right" }).text(`Date ${spec.date}`, { width: 164, align: "right" });
      doc.text(pages.length > 1 ? `Page ${pageNo} of ${pages.length}` : "Terms NET 15", { width: 164, align: "right" });

      doc.font(bold).fontSize(9).text("SOLD TO / SHIP TO", LEFT, 128);
      doc.font(spec.font).fontSize(10).text("Corner Perk Cafe").text("715 Alder Street").text("Oakland, CA 94612");

      y = 200;
      doc.font(bold).fontSize(9);
      doc.text("ITEM #", cols.code, y).text("DESCRIPTION", cols.desc, y);
      if (showOrdered) doc.text("ORD", cols.ord, y, { width: 30, align: "right" });
      doc.text(showOrdered ? "SHIP" : "QTY", cols.qty, y, { width: 34, align: "right" }).text("UOM", cols.unit, y).text("PRICE", cols.price, y, { width: 50, align: "right" }).text("EXT", cols.ext, y, { width: 54, align: "right" });
      y += 14;
      doc.moveTo(LEFT, y).lineTo(RIGHT, y).lineWidth(0.8).strokeColor("black").stroke();
      y += 8;
    };

    const row = (line: InvoiceLine) => {
      const ext = line.qty * line.price;
      doc.font(spec.font).fontSize(10).fillColor("black");
      doc.text(line.code, cols.code, y).text(line.description, cols.desc, y, { width: descWidth });
      let rowHeight = Math.max(16, doc.heightOfString(line.description, { width: descWidth }) + 5);
      if (showOrdered) doc.text(String(line.ordered ?? line.qty), cols.ord, y, { width: 30, align: "right" });
      doc.text(String(line.qty), cols.qty, y, { width: 34, align: "right" }).text(line.unit, cols.unit, y);
      doc.text(money(line.price), cols.price, y, { width: 50, align: "right" }).text(line.qty === 0 ? "B/O" : money(ext), cols.ext, y, { width: 54, align: "right" });

      // Pen marks, drawn over the print.
      const mark = line.hand;
      if (mark) {
        const mid = y + 5;
        if (mark.tick) penTick(doc, LEFT - 20, y - 2);
        if (mark.qty) {
          penStroke(doc, cols.qty + 14, mid + 1, cols.qty + 38, mid - 1);
          pen(doc, mark.qty, cols.qty + 2, y - 15, 16);
        }
        if (mark.unit) {
          penStroke(doc, cols.unit - 3, mid + 1, cols.unit + 20, mid - 1);
          pen(doc, mark.unit, cols.unit + 2, y - 15, 15);
        }
        if (mark.strike) penStroke(doc, LEFT - 4, mid + 2, RIGHT + 2, mid - 2);
        if (mark.note) {
          pen(doc, mark.note, cols.desc + 40, y + rowHeight - 3, 14, -2);
          rowHeight += 18;
        }
        if (mark.qty || mark.unit) rowHeight += 4;
      }
      y += rowHeight;
      return ext;
    };

    const totalRow = (label: string, amount: number, strong = false) => {
      doc.font(strong ? bold : spec.font).fontSize(10).text(label, 360, y, { width: 140, align: "right" }).text(money(amount), cols.ext, y, { width: 54, align: "right" });
      y += 15;
    };

    let subtotal = 0;
    pages.forEach((lines, index) => {
      if (index > 0) doc.addPage();
      header(index + 1);
      // Extra leading when the page carries pen marks, so they do not collide.
      if (usesPen) y += 6;
      let pageTotal = 0;
      for (const line of lines) {
        pageTotal += row(line);
        if (usesPen) y += 8;
      }
      subtotal += pageTotal;

      y += 4;
      doc.moveTo(LEFT, y).lineTo(RIGHT, y).lineWidth(0.5).strokeColor("black").stroke();
      y += 10;

      const last = index === pages.length - 1;
      if (pages.length > 1) totalRow(`Page ${index + 1} subtotal`, pageTotal);
      if (!last) {
        doc.font(spec.font).fontSize(9).text("Continued on next page", LEFT, y + 6);
      } else {
        totalRow("Subtotal", subtotal);
        let total = subtotal;
        for (const fee of spec.fees ?? []) {
          totalRow(fee.label, fee.amount);
          total += fee.amount;
        }
        totalRow("Tax", 0);
        totalRow("TOTAL DUE", total, true);
        if (spec.note) doc.font(spec.font).fontSize(9).text(spec.note, LEFT, y + 16);
        if (spec.handNote) pen(doc, spec.handNote, LEFT + 20, y + 52, 17, -3);
      }
      doc.font(spec.font).fontSize(8).fillColor("black").text("Please inspect goods on delivery. Shortages must be reported within 24 hours.", LEFT, 700, { width: 516, align: "center" });
    });

    doc.end();
    stream.on("finish", () => resolve());
    stream.on("error", reject);
  });
}

async function main() {
  const only = process.argv.find((a) => a.startsWith("--set="))?.split("=")[1] as EvalSet | undefined;
  const specs = (Object.keys(EVAL_SETS) as EvalSet[]).filter((set) => !only || set === only).flatMap((set) => EVAL_SETS[set].invoices);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const [index, spec] of specs.entries()) {
    const out = path.join(OUT_DIR, invoiceFilename(spec));
    const pdf = spec.format === "pdf" ? out : path.join(OUT_DIR, `${spec.id}.tmp.pdf`);
    await renderPdf(spec, pdf);

    if (spec.format !== "pdf") {
      // 150 dpi render of page 1; sips ships with macOS.
      const png = spec.format === "png" ? out : path.join(OUT_DIR, `${spec.id}.tmp.png`);
      execFileSync("sips", ["-s", "format", "png", "-s", "dpiWidth", "150", "-s", "dpiHeight", "150", "-Z", "1650", pdf, "--out", png], { stdio: "ignore" });
      fs.rmSync(pdf);
      if (spec.format === "jpg") {
        if (!spec.photo) throw new Error(`${spec.id}: jpg invoices need a photo preset.`);
        // Seeded by the invoice number so regeneration is reproducible.
        const seed = Number(spec.id.slice(0, 2)) * 101 + index;
        execFileSync("python3", [path.resolve("scripts/photo_effect.py"), png, out, spec.photo, String(seed)], { stdio: "inherit" });
        fs.rmSync(png);
      }
    }
    console.log(`wrote ${path.relative(process.cwd(), out)}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
