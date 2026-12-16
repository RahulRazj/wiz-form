// Dependency-free invoice PDF: each A4 page is drawn on a canvas (so any script,
// including Devanagari, renders with the browser's fonts) and embedded as a JPEG
// in a minimal PDF file. Product photos are left out of the PDF (they're shown in
// the on-screen / printed invoice).
import { formatDate, formatNpr, formatNumber } from "../../lib.js";
import { INVOICE_BUSINESS, paymentMethodLabel } from "./shared.jsx";

const PAGE_W = 595.28; // A4 in PDF points
const PAGE_H = 841.89;
const SCALE = 2; // canvas pixels per point
const MARGIN = 40;
const ROW_H = 22;
const FOOTER_SPACE = 40;
const FONT = `Inter, "Segoe UI", system-ui, -apple-system, sans-serif`;
const INK = "#0f172a";
const MUTED = "#64748b";
const LINE = "#e2e8f0";

const COLUMNS = [
  { key: "index", label: "#", x: MARGIN, width: 22 },
  { key: "brand", label: "Product", x: MARGIN + 24, width: 196 },
  { key: "size", label: "Size", x: MARGIN + 224, width: 72 },
  { key: "quantity", label: "Qty", right: MARGIN + 340, width: 44 },
  { key: "rate", label: "Rate", right: MARGIN + 425, width: 80 },
  { key: "amount", label: "Amount", right: PAGE_W - MARGIN, width: 88 }
];

function font(ctx, size, weight = 400) {
  ctx.font = `${weight} ${size}px ${FONT}`;
}

function fit(ctx, text, maxWidth) {
  const value = String(text ?? "");
  if (ctx.measureText(value).width <= maxWidth) return value;
  let end = value.length;
  while (end > 0 && ctx.measureText(`${value.slice(0, end)}…`).width > maxWidth) end -= 1;
  return `${value.slice(0, end)}…`;
}

function wrap(ctx, text, maxWidth, maxLines) {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }

  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = fit(ctx, `${lines[maxLines - 1]}…`, maxWidth);
  }

  return lines;
}

function text(ctx, value, x, y, { size = 10, weight = 400, color = INK, align = "left", maxWidth } = {}) {
  font(ctx, size, weight);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(maxWidth ? fit(ctx, value, maxWidth) : String(value ?? ""), x, y);
}

function rule(ctx, y, x1 = MARGIN, x2 = PAGE_W - MARGIN) {
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 0.75;
  ctx.beginPath();
  ctx.moveTo(x1, y);
  ctx.lineTo(x2, y);
  ctx.stroke();
}

function newPage() {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(PAGE_W * SCALE);
  canvas.height = Math.round(PAGE_H * SCALE);
  const ctx = canvas.getContext("2d");
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);
  ctx.textBaseline = "alphabetic";
  return { canvas, ctx };
}

function drawTableHeader(ctx, y) {
  ctx.fillStyle = "#f1f5f9";
  ctx.fillRect(MARGIN, y - 14, PAGE_W - MARGIN * 2, 20);
  COLUMNS.forEach((column) => {
    text(ctx, column.label.toUpperCase(), column.right ?? column.x + 4, y, {
      size: 7.5, weight: 600, color: MUTED, align: column.right ? "right" : "left"
    });
  });
  return y + 20;
}

function drawWatermark(ctx) {
  ctx.save();
  ctx.translate(PAGE_W / 2, PAGE_H / 2);
  ctx.rotate(-Math.PI / 6);
  font(ctx, 72, 800);
  ctx.fillStyle = "rgba(220, 38, 38, 0.12)";
  ctx.textAlign = "center";
  ctx.fillText("CANCELLED", 0, 0);
  ctx.restore();
}

function drawFirstPageHeader(ctx, order) {
  const customer = order.customer || {};
  let y = MARGIN + 20;

  text(ctx, INVOICE_BUSINESS.name, MARGIN, y, { size: 16, weight: 700 });
  INVOICE_BUSINESS.lines.forEach((line, index) => text(ctx, line, MARGIN, y + 16 + index * 13, { size: 9, color: MUTED }));
  text(ctx, "INVOICE", PAGE_W - MARGIN, y, { size: 20, weight: 800, align: "right" });
  text(ctx, order.invoiceNumber, PAGE_W - MARGIN, y + 16, { size: 11, weight: 600, color: MUTED, align: "right" });

  y = Math.max(y + 34, MARGIN + 36 + INVOICE_BUSINESS.lines.length * 13);
  rule(ctx, y);
  y += 22;

  text(ctx, "BILL TO", MARGIN, y, { size: 7.5, weight: 600, color: MUTED });
  const billTo = [
    [customer.businessName || customer.name, 11, 600],
    customer.businessName ? [customer.name, 10, 400] : null,
    [customer.phone, 10, 400],
    [[customer.address, customer.city].filter(Boolean).join(", "), 10, 400]
  ].filter((line) => line && line[0]);
  billTo.forEach(([value, size, weight], index) => text(ctx, value, MARGIN, y + 16 + index * 14, { size, weight, maxWidth: 300 }));

  const meta = [["Invoice date", formatDate(order.orderDate)], ["Order no.", order.orderNumber], ["Currency", "NPR"]];
  meta.forEach(([label, value], index) => {
    text(ctx, label, PAGE_W - MARGIN - 170, y + 16 + index * 14, { size: 9, color: MUTED });
    text(ctx, value, PAGE_W - MARGIN, y + 16 + index * 14, { size: 10, weight: 600, align: "right" });
  });

  return y + 16 + Math.max(billTo.length, meta.length) * 14 + 24;
}

function drawRow(ctx, item, index, y) {
  const values = {
    index: String(index + 1),
    brand: item.brand,
    size: item.size || "—",
    quantity: formatNumber(item.quantity),
    rate: formatNpr(item.rate),
    amount: formatNpr(item.lineTotal)
  };

  COLUMNS.forEach((column) => {
    text(ctx, values[column.key], column.right ?? column.x + 4, y, {
      size: 9.5,
      weight: column.key === "amount" ? 600 : 400,
      align: column.right ? "right" : "left",
      maxWidth: column.width - 6
    });
  });
  rule(ctx, y + 8);
}

function drawSummary(ctx, order, y) {
  const left = MARGIN;
  const leftWidth = 290;
  let noteY = y;

  if (order.notes) {
    text(ctx, "NOTES", left, noteY, { size: 7.5, weight: 600, color: MUTED });
    font(ctx, 9.5);
    wrap(ctx, order.notes, leftWidth, 4).forEach((line, index) => text(ctx, line, left, noteY + 14 + index * 13, { size: 9.5 }));
    noteY += 14 + Math.min(4, wrap(ctx, order.notes, leftWidth, 4).length) * 13 + 10;
  }

  if (order.payments?.length) {
    text(ctx, "PAYMENTS RECEIVED", left, noteY, { size: 7.5, weight: 600, color: MUTED });
    order.payments.slice(0, 6).forEach((payment, index) => {
      const line = `${formatDate(payment.paymentDate)} · ${paymentMethodLabel(payment.method)}${payment.reference ? ` · ${payment.reference}` : ""} — ${formatNpr(payment.amount)}`;
      text(ctx, line, left, noteY + 14 + index * 13, { size: 9, maxWidth: leftWidth });
    });
    if (order.payments.length > 6) {
      text(ctx, `+ ${order.payments.length - 6} more`, left, noteY + 14 + 6 * 13, { size: 9, color: MUTED });
    }
  }

  const x1 = PAGE_W - MARGIN - 190;
  const x2 = PAGE_W - MARGIN;
  const rows = [
    ["Total quantity", formatNumber(order.totalQuantity), 10, 400],
    ["Grand total", formatNpr(order.grandTotal), 13, 700],
    ["Paid", formatNpr(order.paidAmount), 10, 400],
    ["Due", formatNpr(order.dueAmount), 12, 700]
  ];

  rows.forEach(([label, value, size, weight], index) => {
    const rowY = y + index * 22;
    if (index === 1 || index === 3) rule(ctx, rowY - 15, x1, x2);
    text(ctx, label, x1, rowY, { size: 9.5, color: index === 1 || index === 3 ? INK : MUTED, weight: index === 1 || index === 3 ? 600 : 400 });
    text(ctx, value, x2, rowY, { size, weight, align: "right" });
  });
}

function drawFooter(ctx, pageNumber, pageCount) {
  rule(ctx, PAGE_H - MARGIN + 4);
  text(ctx, "All amounts in Nepalese Rupees (NPR). Thank you for your business.", MARGIN, PAGE_H - MARGIN + 18, { size: 8, color: MUTED });
  text(ctx, `Page ${pageNumber} of ${pageCount}`, PAGE_W - MARGIN, PAGE_H - MARGIN + 18, { size: 8, color: MUTED, align: "right" });
}

async function renderPages(order) {
  if (document.fonts?.ready) await document.fonts.ready;

  const pages = [];
  let page = newPage();
  pages.push(page);
  let y = drawTableHeader(page.ctx, drawFirstPageHeader(page.ctx, order));
  const bottom = PAGE_H - MARGIN - FOOTER_SPACE;

  order.items.forEach((item, index) => {
    if (y + ROW_H > bottom) {
      page = newPage();
      pages.push(page);
      y = drawTableHeader(page.ctx, MARGIN + 20);
    }
    drawRow(page.ctx, item, index, y);
    y += ROW_H;
  });

  const summaryHeight = 120;
  if (y + summaryHeight > bottom) {
    page = newPage();
    pages.push(page);
    y = MARGIN + 20;
  }
  drawSummary(page.ctx, order, y + 16);

  pages.forEach(({ ctx }, index) => {
    if (order.status === "cancelled") drawWatermark(ctx);
    drawFooter(ctx, index + 1, pages.length);
  });

  return pages.map(({ canvas }) => canvas);
}

function canvasToJpegBytes(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer))) : reject(new Error("Could not render the invoice."))),
      "image/jpeg",
      0.92
    );
  });
}

// Minimal PDF 1.4 writer: one full-page JPEG image per page.
function buildPdf(images) {
  const encoder = new TextEncoder();
  const chunks = [];
  const offsets = [];
  let length = 0;

  const push = (part) => {
    const bytes = typeof part === "string" ? encoder.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const startObject = (number) => {
    offsets[number] = length;
    push(`${number} 0 obj\n`);
  };

  push("%PDF-1.4\n%âãÏÓ\n");

  const pageCount = images.length;
  const pageObject = (index) => 3 + index * 3;
  const kids = images.map((_, index) => `${pageObject(index)} 0 R`).join(" ");

  startObject(1);
  push("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  startObject(2);
  push(`<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>\nendobj\n`);

  images.forEach(({ bytes, width, height }, index) => {
    const pageNumber = pageObject(index);
    const content = `q ${PAGE_W} 0 0 ${PAGE_H} 0 0 cm /Im0 Do Q`;

    startObject(pageNumber);
    push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /XObject << /Im0 ${pageNumber + 2} 0 R >> >> /Contents ${pageNumber + 1} 0 R >>\nendobj\n`);
    startObject(pageNumber + 1);
    push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`);
    startObject(pageNumber + 2);
    push(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`);
    push(bytes);
    push("\nendstream\nendobj\n");
  });

  const objectCount = 3 + pageCount * 3;
  const xrefOffset = length;
  push(`xref\n0 ${objectCount}\n0000000000 65535 f \n`);
  for (let number = 1; number < objectCount; number += 1) {
    push(`${String(offsets[number]).padStart(10, "0")} 00000 n \n`);
  }
  push(`trailer\n<< /Size ${objectCount} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  return new Blob(chunks, { type: "application/pdf" });
}

export async function downloadInvoicePdf(order) {
  const canvases = await renderPages(order);
  const images = await Promise.all(
    canvases.map(async (canvas) => ({ bytes: await canvasToJpegBytes(canvas), width: canvas.width, height: canvas.height }))
  );
  const url = URL.createObjectURL(buildPdf(images));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${order.invoiceNumber}.pdf`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
