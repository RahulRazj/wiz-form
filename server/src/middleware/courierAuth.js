import { timingSafeEqual } from "crypto";
import { COURIER_WEBHOOK_SECRET, NCM_WEBHOOK_SECRET } from "../config.js";
import { logCourierError } from "../lib/logger.js";

function tokensMatch(provided, expected) {
    const providedBuffer = Buffer.from(String(provided));
    const expectedBuffer = Buffer.from(expected);

    return providedBuffer.length === expectedBuffer.length && timingSafeEqual(providedBuffer, expectedBuffer);
}

// When NCM_WEBHOOK_SECRET is set, it must arrive as x-webhook-token, Authorization: Token <secret>,
// or a ?token= query param on the webhook URL registered with NCM.
export function requireNcmWebhookToken(req, res, next) {
    if (!NCM_WEBHOOK_SECRET) {
        return next();
    }

    const authorization = req.get("authorization") || "";
    const candidates = [
        req.get("x-webhook-token"),
        authorization.replace(/^(Token|Bearer)\s+/i, ""),
        req.query?.token
    ];

    if (candidates.some((candidate) => typeof candidate === "string" && candidate && tokensMatch(candidate, NCM_WEBHOOK_SECRET))) {
        return next();
    }

    logCourierError("[ncm/webhook] rejected request with invalid or missing token", { ip: req.ip });
    return res.status(401).json({ error: "Invalid or missing webhook token." });
}

export function requireCourierWebhookToken(req, res, next) {
    if (!COURIER_WEBHOOK_SECRET) {
        return res.status(500).json({
            error: "Courier webhook secret is not configured on the server. Set COURIER_WEBHOOK_SECRET in server/.env."
        });
    }

    const providedToken = req.get("x-webhook-token") || "";

    if (providedToken !== COURIER_WEBHOOK_SECRET) {
        return res.status(401).json({ error: "Invalid or missing webhook token." });
    }

    next();
}
