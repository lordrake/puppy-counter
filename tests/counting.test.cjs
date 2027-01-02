const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");

test("Today follows local midnight and reconciles queued additions and undo", async () => {
    process.env.TZ = "Europe/Rome";
    let now = Date.parse("2027-01-01T23:10:00Z");
    class Clock extends Date {
        constructor(...args) { super(...(args.length ? args : [now])); }
    }
    const saved = { client_id: "a", spotted_at: "2027-01-01T23:05:00Z" };
    const previous = { client_id: "b", spotted_at: "2027-01-01T22:59:00Z" };
    const queued = { client_id: "c", spotted_at: "2027-01-01T23:08:00Z" };
    const pending = [saved, queued, { operation: "undo", target: "a" }];
    const element = () => ({ dataset: {}, addEventListener(name, fn) { this[name] = fn; } });
    const total = { dataset: { count: "2" } };
    const daily = {};
    const undo = element();
    const last = {};
    const ids = {
        "recent-sightings": { textContent: JSON.stringify([saved, previous]) },
        "sighting-count": total, today: { querySelector: () => daily },
        "last-count": last, "undo-form": undo, "puppy-form": { ...element(), querySelector: element },
        "sync-status": element(), "sync-now": element(), "count-feedback": {},
    };
    const document = {
        ...element(), querySelector: () => ({ dataset: { accountId: "1" } }),
        getElementById: id => ids[id],
    };
    vm.runInNewContext(fs.readFileSync("counter/static/counter/sightings.js", "utf8"), {
        Date: Clock, document, window: element(), navigator: { onLine: false },
        localStorage: { getItem: () => "1", setItem() {} },
        openQueue: async () => ({}), useQueue: async () => pending,
        setupStick() {}, setInterval() {},
    });
    assert.equal(daily.textContent, 1);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(total.textContent, 2);
    assert.equal(daily.textContent, 1);
    assert.match(last.textContent, /2 minutes ago/);
    now += 86400000;
    document.visibilitychange();
    assert.equal(daily.textContent, 0);
    await undo.submit({ preventDefault() {} });
    assert.equal(total.textContent, 1);
    assert.equal(daily.textContent, 0);
    assert.equal(last.textContent, "");
});
