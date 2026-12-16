import { useState } from "react";
import { FieldError, Modal, useWholesale } from "./shared.jsx";

export function emptyCustomerDraft(phone = "") {
  return { name: "", businessName: "", phone, city: "", address: "", notes: "" };
}

export function validateCustomerDraft(draft) {
  const errors = {};
  const digits = draft.phone.replace(/\D/g, "");

  if (!draft.name.trim()) errors.name = "Enter the customer's name.";
  if (digits.length < 7 || digits.length > 15) errors.phone = "Enter a valid phone number.";

  return errors;
}

// Plain field group; used here and inside the order form.
export function CustomerFields({ draft, onChange, errors = {}, showNotes = false }) {
  const set = (field) => (event) => onChange({ ...draft, [field]: event.target.value });

  return (
    <div className="bulk-form-grid">
      <label className="bulk-field">
        <span>Phone number</span>
        <input type="tel" inputMode="tel" value={draft.phone} onChange={set("phone")} maxLength={20} aria-invalid={errors.phone ? "true" : undefined} data-autofocus />
        <FieldError message={errors.phone} />
      </label>
      <label className="bulk-field">
        <span>Contact name</span>
        <input value={draft.name} onChange={set("name")} maxLength={120} aria-invalid={errors.name ? "true" : undefined} />
        <FieldError message={errors.name} />
      </label>
      <label className="bulk-field">
        <span>Business / shop<em> · optional</em></span>
        <input value={draft.businessName} onChange={set("businessName")} maxLength={120} />
      </label>
      <label className="bulk-field">
        <span>City<em> · optional</em></span>
        <input value={draft.city} onChange={set("city")} maxLength={120} />
      </label>
      <label className="bulk-field bulk-field-wide">
        <span>Address<em> · optional</em></span>
        <input value={draft.address} onChange={set("address")} maxLength={300} />
      </label>
      {showNotes ? (
        <label className="bulk-field bulk-field-wide">
          <span>Notes<em> · optional</em></span>
          <textarea rows={2} value={draft.notes} onChange={set("notes")} maxLength={1000} />
        </label>
      ) : null}
    </div>
  );
}

export function DuplicateCustomerNotice({ customer, onUse, actionLabel = "Use this customer" }) {
  return (
    <div className="ws-duplicate" role="alert">
      <span>
        <strong>{customer.phone}</strong> already belongs to {customer.businessName || customer.name}.
      </span>
      <button type="button" className="secondary-button compact-button" onClick={() => onUse(customer)}>
        {actionLabel}
      </button>
    </div>
  );
}

export default function CustomerForm({ customer, onClose, onSaved }) {
  const { api, actions } = useWholesale();
  const isEditing = Boolean(customer);
  const [draft, setDraft] = useState(() =>
    customer
      ? Object.fromEntries(Object.keys(emptyCustomerDraft()).map((key) => [key, customer[key] || ""]))
      : emptyCustomerDraft()
  );
  const [showErrors, setShowErrors] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [duplicate, setDuplicate] = useState(null);
  const errors = validateCustomerDraft(draft);

  async function handleSubmit(event) {
    event.preventDefault();
    setShowErrors(true);
    setSubmitError("");
    setDuplicate(null);

    if (Object.keys(errors).length) return;

    try {
      setIsSaving(true);
      const response = await api(isEditing ? `/api/wholesale/customers/${customer.id}` : "/api/wholesale/customers", {
        method: isEditing ? "PUT" : "POST",
        body: draft
      });
      onSaved(response.data);
    } catch (error) {
      if (error.status === 409 && error.details?.existingCustomer) {
        setDuplicate(error.details.existingCustomer);
      } else {
        setSubmitError(error.message || "Could not save the customer.");
      }
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Modal
      as="form"
      onSubmit={handleSubmit}
      title={isEditing ? "Edit customer" : "New customer"}
      subtitle="Phone numbers are unique — one customer per number."
      onClose={onClose}
      busy={isSaving}
      size="narrow"
      footer={
        <>
          {submitError ? <p className="dashboard-state dashboard-state-error bulk-form-submit-error" role="alert">{submitError}</p> : null}
          <div className="bulk-form-actions">
            <button type="button" className="secondary-button" onClick={onClose} disabled={isSaving}>Cancel</button>
            <button type="submit" className="primary-button" disabled={isSaving}>
              {isSaving ? "Saving..." : isEditing ? "Save changes" : "Add customer"}
            </button>
          </div>
        </>
      }
    >
      <section className="bulk-form-section">
        {duplicate ? (
          <DuplicateCustomerNotice
            customer={duplicate}
            actionLabel="Open customer"
            onUse={(existing) => {
              onClose();
              actions.openCustomer(existing.id);
            }}
          />
        ) : null}
        <CustomerFields draft={draft} onChange={setDraft} errors={showErrors ? errors : {}} showNotes />
      </section>
    </Modal>
  );
}
