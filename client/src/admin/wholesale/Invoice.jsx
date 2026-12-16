import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { formatDate, formatNpr, formatNumber } from "../../lib.js";
import { INVOICE_BUSINESS, paymentMethodLabel } from "./shared.jsx";

// The invoice document. Same markup on screen, in print, and as the PDF source data.
export default function Invoice({ order }) {
  const customer = order.customer || {};
  const isCancelled = order.status === "cancelled";

  return (
    <article className={`ws-invoice ${isCancelled ? "is-cancelled" : ""}`} aria-label={`Invoice ${order.invoiceNumber}`}>
      {isCancelled ? <div className="ws-invoice-void" aria-hidden="true">CANCELLED</div> : null}

      <header className="ws-invoice-head">
        <div>
          <strong className="ws-invoice-business">{INVOICE_BUSINESS.name}</strong>
          {INVOICE_BUSINESS.lines.map((line) => <span key={line}>{line}</span>)}
        </div>
        <div className="ws-invoice-title">
          <strong>INVOICE</strong>
          <span>{order.invoiceNumber}</span>
        </div>
      </header>

      <div className="ws-invoice-meta">
        <div>
          <span className="ws-invoice-label">Bill to</span>
          <strong>{customer.businessName || customer.name}</strong>
          {customer.businessName ? <span>{customer.name}</span> : null}
          <span>{customer.phone}</span>
          {[customer.address, customer.city].filter(Boolean).length ? <span>{[customer.address, customer.city].filter(Boolean).join(", ")}</span> : null}
        </div>
        <dl>
          <div><dt>Invoice date</dt><dd>{formatDate(order.orderDate)}</dd></div>
          <div><dt>Order no.</dt><dd>{order.orderNumber}</dd></div>
          <div><dt>Currency</dt><dd>NPR</dd></div>
        </dl>
      </div>

      <div className="ws-invoice-table-wrap">
        <table className="ws-invoice-table">
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Product</th>
              <th scope="col">Size</th>
              <th scope="col" className="is-numeric">Qty</th>
              <th scope="col" className="is-numeric">Rate</th>
              <th scope="col" className="is-numeric">Amount</th>
            </tr>
          </thead>
          <tbody>
            {order.items.map((item, index) => (
              <tr key={index}>
                <td>{index + 1}</td>
                <td>
                  <span className="ws-invoice-product">
                    {item.photoUrl ? <img src={item.photoUrl} alt="" loading="lazy" /> : null}
                    {item.brand}
                  </span>
                </td>
                <td>{item.size || "—"}</td>
                <td className="is-numeric">{formatNumber(item.quantity)}</td>
                <td className="is-numeric">{formatNpr(item.rate)}</td>
                <td className="is-numeric">{formatNpr(item.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="ws-invoice-bottom">
        <div className="ws-invoice-notes">
          {order.notes ? (
            <>
              <span className="ws-invoice-label">Notes</span>
              <p>{order.notes}</p>
            </>
          ) : null}
          {order.payments?.length ? (
            <>
              <span className="ws-invoice-label">Payments received</span>
              <ul>
                {order.payments.map((payment) => (
                  <li key={payment.id}>
                    {formatDate(payment.paymentDate)} · {paymentMethodLabel(payment.method)}
                    {payment.reference ? ` · ${payment.reference}` : ""} — {formatNpr(payment.amount)}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>

        <dl className="ws-invoice-totals">
          <div><dt>Total quantity</dt><dd>{formatNumber(order.totalQuantity)}</dd></div>
          <div className="is-grand"><dt>Grand total</dt><dd>{formatNpr(order.grandTotal)}</dd></div>
          <div><dt>Paid</dt><dd>{formatNpr(order.paidAmount)}</dd></div>
          <div className="is-due"><dt>Due</dt><dd>{formatNpr(order.dueAmount)}</dd></div>
        </dl>
      </div>

      <footer className="ws-invoice-foot">All amounts in Nepalese Rupees (NPR). Thank you for your business.</footer>
    </article>
  );
}

// Renders the invoice into a print-only root, prints, then cleans up.
export function PrintInvoice({ order, onDone }) {
  const [container] = useState(() => {
    const element = document.createElement("div");
    element.id = "ws-print-root";
    return element;
  });

  useEffect(() => {
    document.body.appendChild(container);
    document.body.classList.add("is-printing-invoice");
    const previousTitle = document.title;
    document.title = order.invoiceNumber; // default file name in "Save as PDF"

    const finish = () => {
      document.body.classList.remove("is-printing-invoice");
      document.title = previousTitle;
      container.remove();
      onDone();
    };

    window.addEventListener("afterprint", finish, { once: true });
    // Let images load before opening the dialog.
    const timer = setTimeout(() => window.print(), 300);

    return () => {
      clearTimeout(timer);
      window.removeEventListener("afterprint", finish);
      document.body.classList.remove("is-printing-invoice");
      document.title = previousTitle;
      container.remove();
    };
  }, [container, order.invoiceNumber, onDone]);

  return createPortal(<Invoice order={order} />, container);
}
