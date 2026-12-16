import { useId, useState } from "react";
import { formatDate, formatNpr, localDateString } from "../../lib.js";
import CustomerPicker from "./CustomerPicker.jsx";
import { FieldError, Modal, PAYMENT_METHODS, useResource, useWholesale } from "./shared.jsx";

/**
 * Record a payment against one order. Opened with an `order` (fixed), a
 * `customer` (pick one of their orders with dues), or nothing (pick customer first).
 */
export default function PaymentForm({ order: initialOrder, customer: initialCustomer, onClose }) {
  const { api, actions } = useWholesale();
  const amountId = useId();
  const [customerId, setCustomerId] = useState(initialOrder?.customerId || initialCustomer?.id || null);
  const [orderId, setOrderId] = useState(initialOrder?.id || null);
  const { data: customer, loading: customerLoading } = useResource(!initialOrder && customerId ? `/api/wholesale/customers/${customerId}` : null);
  const [amount, setAmount] = useState("");
  const [paymentDate, setPaymentDate] = useState(localDateString());
  const [method, setMethod] = useState("cash");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [submitError, setSubmitError] = useState("");

  const openOrders = initialOrder
    ? [initialOrder]
    : (customer?.orders || []).filter((order) => order.status === "active" && Number(order.dueAmount) > 0);
  const selectedOrder = openOrders.find((order) => order.id === orderId) || (openOrders.length === 1 ? openOrders[0] : null);
  const due = Number(selectedOrder?.dueAmount || 0);

  const errors = {};
  if (!customerId) errors.customer = "Pick a customer.";
  else if (!selectedOrder) errors.order = "Pick the order this payment is for.";
  if (!(Number(amount) > 0)) errors.amount = "Enter an amount.";
  else if (selectedOrder && Number(amount) > due + 0.001) errors.amount = `Only ${formatNpr(due)} is due on this order.`;
  if (!paymentDate) errors.paymentDate = "Pick the payment date.";
  const err = (key) => (showErrors ? errors[key] : "");

  async function handleSubmit(event) {
    event.preventDefault();
    setShowErrors(true);
    setSubmitError("");

    if (Object.keys(errors).length) return;

    try {
      setIsSaving(true);
      const response = await api("/api/wholesale/payments", {
        method: "POST",
        body: { orderId: selectedOrder.id, amount: Number(amount), paymentDate, method, reference, note }
      });
      actions.paymentRecorded(response.data);
      onClose();
    } catch (error) {
      setSubmitError(error.message || "Could not record the payment.");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Modal
      as="form"
      onSubmit={handleSubmit}
      title="Record payment"
      subtitle="Payments reduce the order's due and the customer's outstanding balance."
      onClose={onClose}
      busy={isSaving}
      size="narrow"
      footer={
        <>
          {submitError ? <p className="dashboard-state dashboard-state-error bulk-form-submit-error" role="alert">{submitError}</p> : null}
          <div className="bulk-form-actions">
            <button type="button" className="secondary-button" onClick={onClose} disabled={isSaving}>Cancel</button>
            <button type="submit" className="primary-button" disabled={isSaving}>{isSaving ? "Saving..." : "Record payment"}</button>
          </div>
        </>
      }
    >
      <section className="bulk-form-section">
        <h4>Order</h4>

        {initialOrder ? (
          <div className="ws-customer-card">
            <div>
              <strong>{initialOrder.orderNumber} · {initialOrder.customer?.businessName || initialOrder.customer?.name}</strong>
              <span>Total {formatNpr(initialOrder.grandTotal)} · Paid {formatNpr(initialOrder.paidAmount)}</span>
              <span className="ws-customer-due">Due {formatNpr(initialOrder.dueAmount)}</span>
            </div>
          </div>
        ) : !customerId ? (
          <>
            <CustomerPicker autoFocus invalid={Boolean(err("customer"))} onSelect={(picked) => { setCustomerId(picked.id); setOrderId(null); }} />
            <FieldError message={err("customer")} />
          </>
        ) : (
          <>
            <div className="ws-customer-card">
              <div>
                <strong>{customer ? customer.businessName || customer.name : "Loading customer…"}</strong>
                {customer ? <span>{customer.phone} · Outstanding {formatNpr(customer.outstanding)}</span> : null}
              </div>
              {!initialCustomer ? (
                <button type="button" className="secondary-button compact-button" onClick={() => { setCustomerId(null); setOrderId(null); }}>Change</button>
              ) : null}
            </div>

            {customer && !customerLoading && openOrders.length === 0 ? (
              <p className="bulk-muted ws-section-empty">This customer has no orders with a due amount.</p>
            ) : null}

            {openOrders.length > 0 ? (
              <fieldset className="ws-order-choices">
                <legend className="visually-hidden">Order</legend>
                {openOrders.map((order) => (
                  <label key={order.id} className={`ws-order-choice ${selectedOrder?.id === order.id ? "is-selected" : ""}`}>
                    <input type="radio" name="payment-order" checked={selectedOrder?.id === order.id} onChange={() => setOrderId(order.id)} />
                    <span>
                      <strong>{order.orderNumber}</strong>
                      <span>{formatDate(order.orderDate)} · Total {formatNpr(order.grandTotal)}</span>
                    </span>
                    <span className="ws-order-choice-due">{formatNpr(order.dueAmount)} due</span>
                  </label>
                ))}
              </fieldset>
            ) : null}
            <FieldError message={err("order")} />
          </>
        )}
      </section>

      <section className="bulk-form-section">
        <h4>Payment</h4>
        <div className="bulk-form-grid">
          <div className="bulk-field">
            <label htmlFor={amountId}>Amount (Rs.)</label>
            <div className="bulk-input-with-action">
              <input id={amountId} value={amount} inputMode="decimal" placeholder="0" onChange={(event) => setAmount(event.target.value.replace(/[^\d.]/g, ""))} aria-invalid={err("amount") ? "true" : undefined} data-autofocus={initialOrder ? true : undefined} />
              <button type="button" onClick={() => setAmount(String(due))} disabled={!selectedOrder || due <= 0}>Full due</button>
            </div>
            <FieldError message={err("amount")} />
          </div>
          <label className="bulk-field">
            <span>Payment date</span>
            <input type="date" value={paymentDate} max={localDateString()} onChange={(event) => setPaymentDate(event.target.value)} aria-invalid={err("paymentDate") ? "true" : undefined} />
            <FieldError message={err("paymentDate")} />
          </label>
          <label className="bulk-field">
            <span>Method</span>
            <select value={method} onChange={(event) => setMethod(event.target.value)}>
              {PAYMENT_METHODS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label className="bulk-field">
            <span>Reference<em> · optional</em></span>
            <input value={reference} onChange={(event) => setReference(event.target.value)} maxLength={120} placeholder="Txn ID / cheque no." />
          </label>
          <label className="bulk-field bulk-field-wide">
            <span>Note<em> · optional</em></span>
            <input value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} />
          </label>
        </div>
      </section>
    </Modal>
  );
}
