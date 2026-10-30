import { mkdtempSync } from "fs";
import os from "os";
import path from "path";
import express from "express";

// Minimal in-memory stand-in for the Supabase query builder calls the webhook uses.
function createFakeDb() {
    const db = {
        rows: [],
        updates: [],
        calls: 0,
        failSelect: false,
        failUpdates: false,
        reset(rows = []) {
            db.rows = rows.map((row) => ({ ...row }));
            db.updates = [];
            db.calls = 0;
            db.failSelect = false;
            db.failUpdates = false;
        },
        findByTrackingId(trackingId) {
            return db.rows.find((row) => row.trackingId === trackingId);
        },
        from() {
            db.calls += 1;
            return createQuery(db);
        }
    };

    return db;
}

function createQuery(db) {
    const filters = [];
    let updatePayload = null;

    function run() {
        const matches = db.rows.filter((row) => filters.every((filter) => filter(row)));

        if (updatePayload) {
            if (db.failUpdates) {
                return { data: null, error: { message: "simulated update failure" } };
            }

            matches.forEach((row) => Object.assign(row, updatePayload));
            db.updates.push(...matches.map((row) => ({ id: row.id, ...updatePayload })));
            return { data: matches.map((row) => ({ id: row.id })), error: null };
        }

        if (db.failSelect) {
            return { data: null, error: { message: "simulated select failure" } };
        }

        return { data: matches.map((row) => ({ ...row })), error: null };
    }

    const query = {
        select: () => query,
        update: (payload) => {
            updatePayload = payload;
            return query;
        },
        in: (column, values) => {
            filters.push((row) => values.includes(String(row[column])));
            return query;
        },
        eq: (column, value) => {
            filters.push((row) => row[column] === value);
            return query;
        },
        is: (column, value) => {
            filters.push((row) => row[column] === value);
            return query;
        },
        then: (resolve, reject) => Promise.resolve().then(run).then(resolve, reject)
    };

    return query;
}

// Env must be set before the app modules load, because config.js reads it at import time.
export async function setupNcmWebhookTest({ enabled, secret = "test-secret" }) {
    process.env.SUPABASE_URL = "http://127.0.0.1:9";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
    process.env.SUPABASE_TABLE = "test_orders";
    process.env.NCM_WEBHOOK_ENABLED = String(enabled);
    process.env.NCM_WEBHOOK_SECRET = secret;
    process.env.LOG_DIR = mkdtempSync(path.join(os.tmpdir(), "ncm-webhook-logs-"));

    const { supabase } = await import("../../src/lib/supabaseClient.js");
    const { default: submissionsRoutes } = await import("../../src/routes/submissionsRoutes.js");
    const { errorHandler } = await import("../../src/middleware/errorHandler.js");

    const db = createFakeDb();
    supabase.from = db.from;

    const app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    app.use("/api/submissions", submissionsRoutes);
    app.use(errorHandler);

    const server = await new Promise((resolve) => {
        const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    });
    const webhookUrl = `http://127.0.0.1:${server.address().port}/api/submissions/ncm/webhook`;

    async function postWebhook(body, { token = secret, headers = {}, query = "" } = {}) {
        const requestHeaders = { "Content-Type": "application/json", ...headers };

        if (token) {
            requestHeaders["x-webhook-token"] = token;
        }

        const response = await fetch(`${webhookUrl}${query}`, {
            method: "POST",
            headers: requestHeaders,
            body: typeof body === "string" ? body : JSON.stringify(body)
        });

        return { status: response.status, body: await response.json().catch(() => null) };
    }

    return {
        db,
        postWebhook,
        close: () => new Promise((resolve) => server.close(resolve))
    };
}
