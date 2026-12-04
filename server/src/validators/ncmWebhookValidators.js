import { NCM_WEBHOOK_MAX_ORDER_IDS, NCM_WEBHOOK_EVENT_STATUS_LABELS } from "../config.js";
import { normalizeText } from "../utils/text.js";

function createBadRequestError(message) {
    const error = new Error(message);
    error.statusCode = 400;
    return error;
}

function isScalarId(value) {
    return typeof value === "string" || (typeof value === "number" && Number.isFinite(value));
}

function assertOptionalString(body, field) {
    if (body[field] != null && typeof body[field] !== "string") {
        throw createBadRequestError(`${field} must be a string.`);
    }
}

// Normalizes an NCM webhook body into { test, event, status, timestamp, orderIds, statusMismatch }.
export function parseNcmWebhookPayload(body) {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw createBadRequestError("Webhook body must be a JSON object.");
    }

    if (body.order_ids != null && !Array.isArray(body.order_ids)) {
        throw createBadRequestError("order_ids must be an array.");
    }

    const rawOrderIds = [...(body.order_ids || []), ...(body.order_id != null ? [body.order_id] : [])];

    if (!rawOrderIds.every(isScalarId)) {
        throw createBadRequestError("order_id and order_ids must contain strings.");
    }

    ["event", "status", "timestamp"].forEach((field) => assertOptionalString(body, field));

    const orderIds = [...new Set(rawOrderIds.map((orderId) => normalizeText(orderId)).filter(Boolean))];

    const payload = {
        test: body.test === true || normalizeText(body.test).toLowerCase() === "true",
        event: normalizeText(body.event).toLowerCase(),
        status: normalizeText(body.status) || null,
        timestamp: normalizeText(body.timestamp) || null,
        orderIds,
        statusMismatch: false
    };

    if (payload.test) {
        return payload;
    }

    if (!payload.event) {
        throw createBadRequestError("event is required.");
    }

    if (orderIds.length === 0) {
        throw createBadRequestError("order_id or order_ids is required.");
    }

    if (orderIds.length > NCM_WEBHOOK_MAX_ORDER_IDS) {
        throw createBadRequestError(`A webhook may reference at most ${NCM_WEBHOOK_MAX_ORDER_IDS} orders.`);
    }

    const expectedStatus = NCM_WEBHOOK_EVENT_STATUS_LABELS[payload.event];
    payload.statusMismatch = Boolean(
        expectedStatus && payload.status && payload.status.toLowerCase() !== expectedStatus.toLowerCase()
    );

    return payload;
}
