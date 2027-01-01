// Run from the repository root with node --test tests/walk.test.cjs
const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");

function simulate(fetch) {
    const listeners = {};
    const rows = new Map();
    let current;
    const registration = {
        getNotifications: async () => current ? [current] : [],
        showNotification: async (title, options) => {
            current = { ...structuredClone(options), close() { current = undefined; } };
        },
    };
    const worker = vm.createContext({
        crypto, console, URL, AbortSignal, fetch,
        Notification: { maxActions: 2 },
        self: {
            registration,
            clients: { matchAll: async () => [] },
            location: { origin: "https://example.org" },
            addEventListener(name, callback) { listeners[name] = callback; },
        },
        importScripts() {},
    });
    for (const file of ["static/counter/queue.js", "static/counter/walk.js", "templates/counter/service-worker.js"]) {
        vm.runInContext(fs.readFileSync("counter/" + file, "utf8").replace("{% load static %}", ""), worker);
    }
    worker.openQueue = async () => ({ close() {} });
    worker.useQueue = async (_, mode, write) => write({
        add: row => rows.set(row.client_id, row),
        delete: id => rows.delete(id),
    });
    worker.showWalk(registration, { id: "walk", account: "42", taps: 0, csrf: "masked" });
    function click(action, notification = current) {
        let task;
        listeners.notificationclick({ notification, action, waitUntil(p) { task = p; } });
        return task;
    }
    return { click, rows, worker, notification: () => current };
}

test("rapid taps persist independently while the first request is pending", async () => {
    const requests = [];
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    const app = simulate(async (_, options) => {
        requests.push(options);
        if (requests.length === 1) await pending;
        return { ok: true, json: async () => JSON.parse(options.body) };
    });
    const first = app.click("add");
    await app.click("add");
    assert.equal(app.notification().data.taps, 2);
    assert.equal(app.rows.size, 1);
    assert.equal(requests[0].headers["X-CSRFToken"], "masked");
    assert.equal(JSON.parse(requests[0].body).account_id, 42);
    await app.click("end");
    release();
    await first;
    assert.equal(app.rows.size, 0);
    assert.equal(app.notification(), undefined);
});

test("offline and rejected requests remain queued for the original account", async () => {
    let calls = 0;
    const app = simulate(async () => {
        if (!calls++) throw new Error("offline");
        return { ok: false, status: 403 };
    });
    await app.click("add");
    await app.click("add");
    assert.equal(app.rows.size, 2);
    for (const row of app.rows.values()) assert.equal(row.account_id, 42);
    const previous = app.notification();
    await app.click("");
    await app.click("end");
    await app.click("add", previous);
    assert.equal(calls, 2);
    assert.equal(app.notification(), undefined);
});

test("a failed local write does not increment or post", async () => {
    let calls = 0;
    const app = simulate(() => calls++);
    app.worker.openQueue = async () => { throw new Error("blocked"); };
    await app.click("add");
    assert.equal(app.notification().data.taps, 0);
    assert.match(app.notification().body, /Try again/);
    assert.equal(calls, 0);
});
