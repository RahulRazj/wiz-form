import { test, before, after, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import { setupNcmWebhookTest } from "./helpers/setupNcmWebhookTest.js";

const SEED_ORDERS = [
    { id: 1, orderId: "A1B2C3D4", trackingId: "1001", status: "created", productPrice: 1500, advanceAmount: 500, codReceivedAmount: 0 },
    { id: 2, orderId: "E5F6A7B8", trackingId: "1002", status: "dispatched", productPrice: 2000, advanceAmount: 300, codReceivedAmount: 0 },
    { id: 3, orderId: "C9D0E1F2", trackingId: "1003", status: "cancelled", productPrice: 900, advanceAmount: 200, codReceivedAmount: 700 },
    { id: 4, orderId: "0A1B2C3D", trackingId: "1004", status: "delivered", productPrice: 1200, advanceAmount: 200, codReceivedAmount: 1000 }
];

let context;
let parseNcmWebhookPayload;
let canApplyNcmStatus;
let handleNCMWebhookEvent;

before(async () => {
    context = await setupNcmWebhookTest({ enabled: true });
    ({ parseNcmWebhookPayload } = await import("../src/validators/ncmWebhookValidators.js"));
    ({ canApplyNcmStatus, handleNCMWebhookEvent } = await import("../src/services/submissionService.js"));
});

after(() => context.close());

beforeEach(() => context.db.reset(SEED_ORDERS));

describe("NCM webhook events (feature flag enabled)", () => {
    const EVENT_CASES = [
        ["pickup_completed", "Pickup Complete", "dispatched"],
        ["sent_for_delivery", "Sent for Delivery", "dispatched"],
        ["order_dispatched", "Dispatched", "dispatched"],
        ["order_arrived", "Arrived", "dispatched"],
        ["delivery_completed", "Delivered", "delivered"]
    ];

    for (const [event, status, expectedStatus] of EVENT_CASES) {
        test(`${event} updates a single order to ${expectedStatus}`, async () => {
            const response = await context.postWebhook({ order_id: "1001", status, timestamp: "2024-01-15T10:30:00Z", event });

            assert.equal(response.status, 200);
            assert.deepEqual(response.body, { status: "received" });
            assert.equal(context.db.findByTrackingId("1001").status, expectedStatus);
            assert.equal(context.db.updates.length, 1);
        });
    }

    test("bulk order_ids updates every known order and records COD on delivery", async () => {
        const response = await context.postWebhook({
            order_ids: ["1001", "1002", "9999"],
            status: "Delivered",
            timestamp: "2024-01-15T10:30:00Z",
            event: "delivery_completed"
        });

        assert.equal(response.status, 200);
        assert.deepEqual(response.body, { status: "received" });
        assert.equal(context.db.findByTrackingId("1001").status, "delivered");
        assert.equal(context.db.findByTrackingId("1001").codReceivedAmount, 1000);
        assert.equal(context.db.findByTrackingId("1002").status, "delivered");
        assert.equal(context.db.findByTrackingId("1002").codReceivedAmount, 1700);
        assert.equal(context.db.updates.length, 2);
    });

    test("bulk order_ids dispatched update (documented sample)", async () => {
        const response = await context.postWebhook({
            order_ids: ["1001", "1002"],
            status: "Dispatched",
            timestamp: "2024-01-15T10:30:00Z",
            event: "order_dispatched"
        });

        assert.equal(response.status, 200);
        assert.equal(context.db.findByTrackingId("1001").status, "dispatched");
        assert.equal(context.db.updates.length, 1, "order 1002 was already dispatched");
    });

    test("service reports per-order outcomes, including unknown orders", async () => {
        const result = await handleNCMWebhookEvent({
            orderIds: ["1001", "1004", "9999"],
            event: "delivery_completed",
            status: "Delivered",
            timestamp: null
        });

        assert.deepEqual(
            result.results.map(({ orderId, outcome }) => [orderId, outcome]),
            [["1001", "updated"], ["1004", "unchanged"], ["9999", "not_found"]]
        );
    });

    test("duplicate notifications are idempotent", async () => {
        const payload = { order_id: "1002", status: "Delivered", timestamp: "2024-01-15T10:30:00Z", event: "delivery_completed" };

        const first = await context.postWebhook(payload);
        const codAfterFirst = context.db.findByTrackingId("1002").codReceivedAmount;
        const second = await context.postWebhook(payload);

        assert.deepEqual([first.status, second.status], [200, 200]);
        assert.deepEqual(second.body, { status: "received" });
        assert.equal(context.db.updates.length, 1);
        assert.equal(context.db.findByTrackingId("1002").codReceivedAmount, codAfterFirst);
    });

    test("concurrent duplicate notifications apply only once", async () => {
        const payload = { order_id: "1002", event: "delivery_completed" };

        const responses = await Promise.all([context.postWebhook(payload), context.postWebhook(payload)]);

        assert.deepEqual(responses.map((response) => response.status), [200, 200]);
        assert.equal(context.db.updates.length, 1);
    });

    test("late in-transit events never move a delivered order backwards", async () => {
        const response = await context.postWebhook({ order_id: "1004", event: "order_arrived" });

        assert.equal(response.status, 200);
        assert.equal(context.db.findByTrackingId("1004").status, "delivered");
        assert.equal(context.db.updates.length, 0);
    });

    test("cancelled orders are not overwritten", async () => {
        const response = await context.postWebhook({ order_id: "1003", event: "delivery_completed" });

        assert.equal(response.status, 200);
        assert.equal(context.db.findByTrackingId("1003").status, "cancelled");
        assert.equal(context.db.updates.length, 0);
    });

    test("a status that disagrees with the event is processed by event", async () => {
        const response = await context.postWebhook({ order_id: "1001", status: "In Transit", event: "order_arrived" });

        assert.equal(response.status, 200);
        assert.equal(context.db.findByTrackingId("1001").status, "dispatched");
    });

    test("the NCM portal test webhook returns success without touching orders", async () => {
        const response = await context.postWebhook({
            event: "order.status.changed",
            order_id: "TEST-123456",
            status: "In Transit",
            timestamp: "2024-01-15T10:30:00Z",
            test: true
        });

        assert.equal(response.status, 200);
        assert.deepEqual(response.body, { status: "success" });
        assert.equal(context.db.calls, 0);
    });

    test("unsupported events are acknowledged and ignored", async () => {
        const response = await context.postWebhook({ order_id: "1001", event: "some_future_event" });

        assert.equal(response.status, 200);
        assert.deepEqual(response.body, { status: "received" });
        assert.equal(context.db.calls, 0);
    });

    test("payloads with missing or malformed fields are rejected with 400", async () => {
        const responses = await Promise.all([
            context.postWebhook({ event: "delivery_completed" }),
            context.postWebhook({ event: "delivery_completed", order_ids: "1001" }),
            context.postWebhook({ event: "delivery_completed", order_id: { id: "1001" } }),
            context.postWebhook({ order_id: "1001" }),
            context.postWebhook([{ order_id: "1001", event: "delivery_completed" }])
        ]);

        assert.deepEqual(responses.map((response) => response.status), [400, 400, 400, 400, 400]);
        assert.ok(responses.every((response) => typeof response.body.error === "string"));
        assert.equal(context.db.calls, 0);
    });

    test("invalid JSON returns 500 processing failed", async () => {
        const response = await context.postWebhook("{not json");

        assert.equal(response.status, 500);
        assert.deepEqual(response.body, { error: "processing failed" });
        assert.equal(context.db.calls, 0);
    });

    test("database failures return 500 processing failed so NCM retries", async () => {
        context.db.failUpdates = true;
        const updateFailure = await context.postWebhook({ order_id: "1001", event: "pickup_completed" });

        context.db.reset(SEED_ORDERS);
        context.db.failSelect = true;
        const selectFailure = await context.postWebhook({ order_id: "1001", event: "pickup_completed" });

        assert.deepEqual([updateFailure.status, selectFailure.status], [500, 500]);
        assert.deepEqual(updateFailure.body, { error: "processing failed" });
    });
});

describe("NCM webhook authentication", () => {
    test("rejects missing or wrong tokens", async () => {
        const missing = await context.postWebhook({ order_id: "1001", event: "pickup_completed" }, { token: "" });
        const wrong = await context.postWebhook({ order_id: "1001", event: "pickup_completed" }, { token: "nope" });

        assert.deepEqual([missing.status, wrong.status], [401, 401]);
        assert.equal(context.db.calls, 0);
    });

    test("accepts the token as a query param or Authorization header", async () => {
        const viaQuery = await context.postWebhook({ order_id: "1001", event: "pickup_completed" }, { token: "", query: "?token=test-secret" });
        const viaHeader = await context.postWebhook(
            { order_id: "1002", event: "delivery_completed" },
            { token: "", headers: { Authorization: "Token test-secret" } }
        );

        assert.deepEqual([viaQuery.status, viaHeader.status], [200, 200]);
    });
});

describe("parseNcmWebhookPayload", () => {
    test("merges and de-duplicates order_id and order_ids", () => {
        const payload = parseNcmWebhookPayload({ order_id: 7, order_ids: [5, "6", 5], event: "Order_Arrived" });

        assert.deepEqual(payload.orderIds, ["5", "6", "7"]);
        assert.equal(payload.event, "order_arrived");
    });

    test("allows test payloads without order ids", () => {
        assert.equal(parseNcmWebhookPayload({ test: true }).test, true);
    });

    test("flags a status that does not match the documented event status", () => {
        assert.equal(parseNcmWebhookPayload({ order_id: "1", event: "delivery_completed", status: "delivered" }).statusMismatch, false);
        assert.equal(parseNcmWebhookPayload({ order_id: "1", event: "delivery_completed", status: "Arrived" }).statusMismatch, true);
    });
});

describe("canApplyNcmStatus", () => {
    test("only allows forward transitions out of non-final states", () => {
        assert.equal(canApplyNcmStatus("created", "dispatched"), true);
        assert.equal(canApplyNcmStatus("placed", "delivered"), true);
        assert.equal(canApplyNcmStatus("dispatched", "dispatched"), false);
        assert.equal(canApplyNcmStatus("delivered", "dispatched"), false);
        assert.equal(canApplyNcmStatus("exchange", "delivered"), false);
        assert.equal(canApplyNcmStatus("cancelled", "delivered"), false);
    });
});
