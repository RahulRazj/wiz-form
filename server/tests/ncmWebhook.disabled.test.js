import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { setupNcmWebhookTest } from "./helpers/setupNcmWebhookTest.js";

// Runs in its own process (node --test isolates files), so the flag is read as disabled.
let context;

before(async () => {
    context = await setupNcmWebhookTest({ enabled: false });
    context.db.reset([{ id: 1, orderId: "A1B2C3D4", trackingId: "1001", status: "created" }]);
});

after(() => context.close());

test("acknowledges with 200 but does not process when NCM_WEBHOOK_ENABLED is off", async () => {
    const response = await context.postWebhook({ order_id: "1001", event: "delivery_completed" }, { token: "" });

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { status: "received" });
    assert.equal(context.db.calls, 0);
    assert.equal(context.db.findByTrackingId("1001").status, "created");
});

test("acknowledges bulk and test payloads without processing when disabled", async () => {
    const bulk = await context.postWebhook({ order_ids: ["1001", "1002"], status: "Dispatched", event: "order_dispatched" });
    const portalTest = await context.postWebhook({ event: "order.status.changed", order_id: "TEST-123456", test: true });

    assert.deepEqual([bulk.status, portalTest.status], [200, 200]);
    assert.deepEqual(bulk.body, { status: "received" });
    assert.equal(context.db.calls, 0);
});
