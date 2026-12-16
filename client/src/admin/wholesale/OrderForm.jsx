import { useMemo, useRef, useState } from "react";
import { formatNpr, formatNumber, localDateString } from "../../lib.js";
import { PlusIcon, TrashIcon } from "../../icons.jsx";
import CustomerPicker from "./CustomerPicker.jsx";
import { CustomerFields, DuplicateCustomerNotice, emptyCustomerDraft, validateCustomerDraft } from "./CustomerForm.jsx";
import { FieldError, Modal, useWholesale } from "./shared.jsx";

let nextRowKey = 1;

function emptyRow() {
  return { key: nextRowKey++, brand: "", size: "", quantity: "", rate: "", photoUrl: "", photoPath: "", photoBucket: "", uploading: false, uploadError: "" };
}

function rowFromItem(item) {
  return {
    ...emptyRow(),
    brand: item.brand || "",
    size: item.size || "",
    quantity: String(item.quantity ?? ""),
    rate: String(item.rate ?? ""),
    photoUrl: item.photoUrl || "",
    photoPath: item.photoPath || "",
    photoBucket: item.photoBucket || ""
  };
}

const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
const lineTotal = (row) => Math.round(num(row.quantity) * num(row.rate) * 100) / 100;

// Phone photos are often several MB; shrink to ≤1600px JPEG before uploading.
async function shrinkImage(file) {
  if (file.size < 1.5 * 1024 * 1024 || !/^image\/(jpeg|png|webp)$/.test(file.type)) {
    return file;
  }

  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    return blob ? new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

function validate({ mode, customer, newCustomer, rows, orderDate }) {
  const errors = {};

  if (mode === "pick" && !customer) errors.customer = "Pick a customer or register a new one.";
  if (mode === "new") Object.assign(errors, Object.fromEntries(Object.entries(validateCustomerDraft(newCustomer)).map(([key, value]) => [`customer.${key}`, value])));
  if (!orderDate) errors.orderDate = "Pick the order date.";

  rows.forEach((row, index) => {
    if (!row.brand.trim()) errors[`rows.${index}.brand`] = "Brand is required.";
    if (!/^\d+$/.test(row.quantity) || Number(row.quantity) < 1) errors[`rows.${index}.quantity`] = "Min 1.";
    if (row.rate === "" || !(Number(row.rate) >= 0)) errors[`rows.${index}.rate`] = "Enter a rate.";
    if (row.uploading) errors[`rows.${index}.photo`] = "Photo still uploading.";
  });

  return errors;
}

/**
 * Create (order = null) or edit an order. `initialCustomer` preselects a customer.
 */
export default function OrderForm({ order, initialCustomer, onClose, onSaved }) {
  const { api } = useWholesale();
  const isEditing = Boolean(order);
  const [mode, setMode] = useState(isEditing || initialCustomer ? "fixed" : "pick");
  const [customer, setCustomer] = useState(isEditing ? order.customer : initialCustomer || null);
  const [newCustomer, setNewCustomer] = useState(emptyCustomerDraft());
  const [duplicate, setDuplicate] = useState(null);
  const [rows, setRows] = useState(() => (isEditing ? order.items.map(rowFromItem) : [emptyRow()]));
  const [orderDate, setOrderDate] = useState(isEditing ? order.orderDate : localDateString());
  const [notes, setNotes] = useState(isEditing ? order.notes || "" : "");
  const [showErrors, setShowErrors] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const bodyRef = useRef(null);

  const totals = useMemo(() => ({
    quantity: rows.reduce((sum, row) => sum + num(row.quantity), 0),
    grand: Math.round(rows.reduce((sum, row) => sum + lineTotal(row), 0) * 100) / 100
  }), [rows]);
  const errors = validate({ mode, customer, newCustomer, rows, orderDate });
  const err = (key) => (showErrors ? errors[key] : "");

  function updateRow(key, patch) {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  function addRow() {
    setRows((current) => [...current, emptyRow()]);
    requestAnimationFrame(() => {
      const inputs = bodyRef.current?.querySelectorAll(".ws-row-brand input");
      inputs?.[inputs.length - 1]?.focus();
    });
  }

  async function uploadPhoto(key, file) {
    if (!file) return;
    updateRow(key, { uploading: true, uploadError: "" });

    try {
      const form = new FormData();
      form.append("photo", await shrinkImage(file));
      const response = await api("/api/wholesale/photos", { method: "POST", body: form });
      updateRow(key, { ...response.data, uploading: false });
    } catch (error) {
      updateRow(key, { uploading: false, uploadError: error.message || "Upload failed." });
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setShowErrors(true);
    setSubmitError("");
    setDuplicate(null);

    if (Object.keys(errors).length) {
      requestAnimationFrame(() => bodyRef.current?.closest(".bulk-form")?.querySelector("[aria-invalid='true']")?.focus());
      return;
    }

    const payload = {
      orderDate,
      notes,
      items: rows.map(({ brand, size, quantity, rate, photoUrl, photoPath, photoBucket }) => ({
        brand, size, quantity: Number(quantity), rate: Number(rate), photoUrl, photoPath, photoBucket
      })),
      ...(mode === "new" ? { newCustomer } : { customerId: customer?.id })
    };

    try {
      setIsSaving(true);
      const response = await api(isEditing ? `/api/wholesale/orders/${order.id}` : "/api/wholesale/orders", {
        method: isEditing ? "PUT" : "POST",
        body: payload
      });
      onSaved(response.data, { isNew: !isEditing });
    } catch (error) {
      if (error.status === 409 && error.details?.existingCustomer) {
        setDuplicate(error.details.existingCustomer);
      } else {
        setSubmitError(error.message || "Could not save the order.");
      }
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Modal
      as="form"
      onSubmit={handleSubmit}
      title={isEditing ? `Edit order ${order.orderNumber}` : "New wholesale order"}
      subtitle={isEditing ? `Invoice ${order.invoiceNumber} updates automatically.` : "An invoice is generated when you save."}
      onClose={onClose}
      busy={isSaving}
      footer={
        <>
          <dl className="bulk-form-totals">
            <div>
              <dt>Quantity</dt>
              <dd>{formatNumber(totals.quantity)}</dd>
            </div>
            <div>
              <dt>Grand total</dt>
              <dd><strong>{formatNpr(totals.grand)}</strong></dd>
            </div>
          </dl>
          {submitError ? <p className="dashboard-state dashboard-state-error bulk-form-submit-error" role="alert">{submitError}</p> : null}
          <div className="bulk-form-actions">
            <button type="button" className="secondary-button" onClick={onClose} disabled={isSaving}>Cancel</button>
            <button type="submit" className="primary-button" disabled={isSaving}>
              {isSaving ? "Saving..." : isEditing ? "Save changes" : "Save & create invoice"}
            </button>
          </div>
        </>
      }
    >
      <div ref={bodyRef}>
        <section className="bulk-form-section">
          <div className="bulk-form-section-head">
            <h4>Customer</h4>
            {mode === "new" ? (
              <button type="button" className="ws-link-button" onClick={() => setMode("pick")}>Search existing instead</button>
            ) : null}
          </div>

          {mode === "fixed" || (mode === "pick" && customer) ? (
            <div className="ws-customer-card">
              <div>
                <strong>{customer.businessName || customer.name}</strong>
                <span>
                  {customer.businessName ? `${customer.name} · ` : ""}{customer.phone}{customer.city ? ` · ${customer.city}` : ""}
                </span>
                {Number(customer.outstanding) > 0 ? <span className="ws-customer-due">Current outstanding: {formatNpr(customer.outstanding)}</span> : null}
              </div>
              {!isEditing ? (
                <button type="button" className="secondary-button compact-button" onClick={() => { setCustomer(null); setMode("pick"); }}>
                  Change
                </button>
              ) : null}
            </div>
          ) : mode === "pick" ? (
            <>
              <CustomerPicker
                autoFocus
                invalid={Boolean(err("customer"))}
                onSelect={setCustomer}
                onCreateNew={(typed) => {
                  setNewCustomer(emptyCustomerDraft(/^\+?[\d\s-]+$/.test(typed) ? typed : ""));
                  setMode("new");
                }}
              />
              <FieldError message={err("customer")} />
            </>
          ) : (
            <>
              {duplicate ? (
                <DuplicateCustomerNotice
                  customer={duplicate}
                  onUse={(existing) => {
                    setCustomer(existing);
                    setDuplicate(null);
                    setMode("pick");
                  }}
                />
              ) : null}
              <CustomerFields
                draft={newCustomer}
                onChange={setNewCustomer}
                errors={showErrors ? Object.fromEntries(Object.entries(errors).filter(([key]) => key.startsWith("customer.")).map(([key, value]) => [key.slice(9), value])) : {}}
              />
            </>
          )}
        </section>

        <section className="bulk-form-section">
          <div className="bulk-form-section-head">
            <h4>Products</h4>
            <span>{rows.length} row{rows.length === 1 ? "" : "s"}</span>
          </div>

          <ol className="ws-rows">
            {rows.map((row, index) => (
              <li key={row.key} className="ws-row">
                <div className="ws-row-photo">
                  <label className={`ws-photo ${row.photoUrl ? "has-photo" : ""}`} title={row.photoUrl ? "Change photo" : "Add photo"}>
                    {row.photoUrl ? <img src={row.photoUrl} alt="" /> : <span>{row.uploading ? "Uploading…" : "+ Photo"}</span>}
                    {row.uploading && row.photoUrl ? <span className="ws-photo-busy">Uploading…</span> : null}
                    <input
                      type="file"
                      accept="image/*"
                      className="visually-hidden"
                      aria-label={`Product photo for row ${index + 1}`}
                      onChange={(event) => {
                        uploadPhoto(row.key, event.target.files?.[0]);
                        event.target.value = "";
                      }}
                    />
                  </label>
                  {row.photoUrl && !row.uploading ? (
                    <button type="button" className="ws-link-button" onClick={() => updateRow(row.key, { photoUrl: "", photoPath: "", photoBucket: "" })}>
                      Remove
                    </button>
                  ) : null}
                  <FieldError message={row.uploadError || err(`rows.${index}.photo`)} />
                </div>

                <label className="bulk-field ws-row-brand">
                  <span>Brand</span>
                  <input value={row.brand} onChange={(event) => updateRow(row.key, { brand: event.target.value })} maxLength={120} placeholder="Brand name" aria-invalid={err(`rows.${index}.brand`) ? "true" : undefined} />
                  <FieldError message={err(`rows.${index}.brand`)} />
                </label>
                <label className="bulk-field ws-row-size">
                  <span>Size</span>
                  <input value={row.size} onChange={(event) => updateRow(row.key, { size: event.target.value })} maxLength={60} placeholder="e.g. M, 32, Free" />
                </label>
                <label className="bulk-field ws-row-qty">
                  <span>Qty</span>
                  <input value={row.quantity} inputMode="numeric" placeholder="0" onChange={(event) => updateRow(row.key, { quantity: event.target.value.replace(/\D/g, "") })} aria-invalid={err(`rows.${index}.quantity`) ? "true" : undefined} />
                  <FieldError message={err(`rows.${index}.quantity`)} />
                </label>
                <label className="bulk-field ws-row-rate">
                  <span>Rate (Rs.)</span>
                  <input value={row.rate} inputMode="decimal" placeholder="0" onChange={(event) => updateRow(row.key, { rate: event.target.value.replace(/[^\d.]/g, "") })} aria-invalid={err(`rows.${index}.rate`) ? "true" : undefined} />
                  <FieldError message={err(`rows.${index}.rate`)} />
                </label>
                <div className="bulk-item-total ws-row-total">
                  <span>Line total</span>
                  <strong>{formatNpr(lineTotal(row))}</strong>
                </div>
                <button
                  type="button"
                  className="bulk-icon-button ws-row-remove"
                  onClick={() => setRows((current) => current.filter((item) => item.key !== row.key))}
                  disabled={rows.length === 1}
                  aria-label={`Remove row ${index + 1}`}
                  title="Remove row"
                >
                  <TrashIcon />
                </button>
              </li>
            ))}
          </ol>

          <button type="button" className="secondary-button compact-button bulk-add-item" onClick={addRow}>
            <PlusIcon />
            Add product row
          </button>
        </section>

        <section className="bulk-form-section">
          <h4>Order details</h4>
          <div className="bulk-form-grid">
            <label className="bulk-field">
              <span>Order date</span>
              <input type="date" value={orderDate} max={localDateString()} onChange={(event) => setOrderDate(event.target.value)} aria-invalid={err("orderDate") ? "true" : undefined} />
              <FieldError message={err("orderDate")} />
            </label>
            <label className="bulk-field bulk-field-wide">
              <span>Notes<em> · optional, printed on the invoice</em></span>
              <textarea rows={2} value={notes} maxLength={1000} onChange={(event) => setNotes(event.target.value)} />
            </label>
          </div>
        </section>
      </div>
    </Modal>
  );
}
