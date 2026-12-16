// Validation + normalization for wholesale customers, orders and payments.
// Pure module (no config/DB imports) so it can be unit-tested in isolation.
// All money is NPR.

export const PAYMENT_METHODS = ["cash", "bank", "esewa", "khalti", "fonepay", "cheque", "other"];
export const ORDER_PAYMENT_FILTERS = ["paid", "partial", "unpaid"];

export const WHOLESALE_LIMITS = Object.freeze({
    maxItems: 100,
    maxQuantity: 1_000_000,
    maxMoney: 100_000_000,
    maxNameLength: 120,
    maxShortText: 60,
    maxAddressLength: 300,
    maxNotesLength: 1000
});

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function badRequest(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
}

function text(value) {
    return String(value ?? "").trim();
}

function optionalText(value, field, maxLength) {
    const result = text(value);

    if (result.length > maxLength) {
        throw badRequest(`${field} must be at most ${maxLength} characters.`);
    }

    return result || null;
}

function requiredText(value, field, maxLength) {
    const result = optionalText(value, field, maxLength);

    if (!result) {
        throw badRequest(`${field} is required.`);
    }

    return result;
}

export function roundMoney(value) {
    return Math.round(value * 100) / 100;
}

function money(value, field, { allowZero = true } = {}) {
    if (text(value) === "") {
        throw badRequest(`${field} is required.`);
    }

    const amount = Number(value);
    const min = allowZero ? 0 : 0.01;

    if (!Number.isFinite(amount) || amount < min || amount > WHOLESALE_LIMITS.maxMoney) {
        throw badRequest(`${field} must be ${allowZero ? "0" : "more than 0"} up to ${WHOLESALE_LIMITS.maxMoney}.`);
    }

    return roundMoney(amount);
}

export function isValidDateString(value) {
    if (!DATE_PATTERN.test(value)) {
        return false;
    }

    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function dateField(value, field, { today, required = false } = {}) {
    const result = text(value);

    if (!result) {
        if (required) {
            throw badRequest(`${field} is required.`);
        }

        return today || new Date().toISOString().slice(0, 10);
    }

    if (!isValidDateString(result)) {
        throw badRequest(`${field} must be a valid date (YYYY-MM-DD).`);
    }

    if (today && result > today) {
        throw badRequest(`${field} cannot be in the future.`);
    }

    return result;
}

function positiveId(value, field) {
    const id = Number(value);

    if (!Number.isInteger(id) || id <= 0) {
        throw badRequest(`${field} is required.`);
    }

    return id;
}

// Phone numbers identify customers, so store one canonical form: digits only,
// with Nepal's +977 country code dropped from 10-digit numbers.
export function normalizePhone(value) {
    let digits = text(value).replace(/\D/g, "");

    if (digits.length === 13 && digits.startsWith("977")) {
        digits = digits.slice(3);
    }

    return digits;
}

function phoneField(value) {
    const phone = normalizePhone(value);

    if (phone.length < 7 || phone.length > 15) {
        throw badRequest("phone must contain 7 to 15 digits.");
    }

    return phone;
}

function ensureObject(body) {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw badRequest("Request body must be a JSON object.");
    }
}

export function parseCustomerInput(body) {
    ensureObject(body);

    return {
        name: requiredText(body.name, "name", WHOLESALE_LIMITS.maxNameLength),
        businessName: optionalText(body.businessName, "businessName", WHOLESALE_LIMITS.maxNameLength),
        phone: phoneField(body.phone),
        city: optionalText(body.city, "city", WHOLESALE_LIMITS.maxNameLength),
        address: optionalText(body.address, "address", WHOLESALE_LIMITS.maxAddressLength),
        notes: optionalText(body.notes, "notes", WHOLESALE_LIMITS.maxNotesLength)
    };
}

function parsePhoto(item, label) {
    const photoUrl = optionalText(item?.photoUrl, `${label}: photo`, 1000);

    if (!photoUrl) {
        return { photoUrl: null, photoPath: null, photoBucket: null };
    }

    if (!/^https?:\/\//i.test(photoUrl)) {
        throw badRequest(`${label}: photo must be an uploaded image URL.`);
    }

    return {
        photoUrl,
        photoPath: optionalText(item?.photoPath, `${label}: photo path`, 500),
        photoBucket: optionalText(item?.photoBucket, `${label}: photo bucket`, 100)
    };
}

function parseItems(rawItems) {
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
        throw badRequest("Add at least one product row.");
    }

    if (rawItems.length > WHOLESALE_LIMITS.maxItems) {
        throw badRequest(`An order can have at most ${WHOLESALE_LIMITS.maxItems} product rows.`);
    }

    return rawItems.map((item, index) => {
        const label = `Row ${index + 1}`;
        const quantity = Number(item?.quantity);

        if (!Number.isInteger(quantity) || quantity < 1 || quantity > WHOLESALE_LIMITS.maxQuantity) {
            throw badRequest(`${label}: quantity must be a whole number between 1 and ${WHOLESALE_LIMITS.maxQuantity}.`);
        }

        const rate = money(item?.rate, `${label}: rate`);

        return {
            brand: requiredText(item?.brand, `${label}: brand`, WHOLESALE_LIMITS.maxNameLength),
            size: optionalText(item?.size, `${label}: size`, WHOLESALE_LIMITS.maxShortText),
            quantity,
            rate,
            lineTotal: roundMoney(quantity * rate),
            ...parsePhoto(item, label)
        };
    });
}

export function computeOrderTotals(items) {
    return {
        totalQuantity: items.reduce((sum, item) => sum + item.quantity, 0),
        grandTotal: roundMoney(items.reduce((sum, item) => sum + item.lineTotal, 0))
    };
}

// Order payload. The customer is either an existing customerId or a
// newCustomer object (registered in the same step).
export function parseOrderInput(body, { today } = {}) {
    ensureObject(body);

    const hasNewCustomer = body.newCustomer && typeof body.newCustomer === "object";
    const items = parseItems(body.items);

    return {
        customerId: hasNewCustomer ? null : positiveId(body.customerId, "customer"),
        newCustomer: hasNewCustomer ? parseCustomerInput(body.newCustomer) : null,
        order: {
            orderDate: dateField(body.orderDate, "orderDate", { today }),
            items,
            ...computeOrderTotals(items),
            notes: optionalText(body.notes, "notes", WHOLESALE_LIMITS.maxNotesLength)
        }
    };
}

export function parsePaymentInput(body, { today } = {}) {
    ensureObject(body);

    const method = text(body.method).toLowerCase() || "cash";

    if (!PAYMENT_METHODS.includes(method)) {
        throw badRequest(`method must be one of: ${PAYMENT_METHODS.join(", ")}`);
    }

    return {
        orderId: positiveId(body.orderId, "order"),
        amount: money(body.amount, "amount", { allowZero: false }),
        paymentDate: dateField(body.paymentDate, "paymentDate", { today }),
        method,
        reference: optionalText(body.reference, "reference", WHOLESALE_LIMITS.maxShortText * 2),
        note: optionalText(body.note, "note", 500)
    };
}

export function parseCancelInput(body) {
    return { reason: optionalText(body?.reason, "reason", WHOLESALE_LIMITS.maxAddressLength) };
}

export function parseOptionalDate(value) {
    const result = text(value);
    return isValidDateString(result) ? result : "";
}

// Field-level diff for the change history.
export function diffFields(before, after, fields) {
    const changes = {};

    fields.forEach((field) => {
        const previous = before?.[field] ?? null;
        const next = after?.[field] ?? null;

        if (JSON.stringify(previous) !== JSON.stringify(next)) {
            changes[field] = { from: previous, to: next };
        }
    });

    return changes;
}
