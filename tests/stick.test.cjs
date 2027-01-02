const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const code = fs.readFileSync("counter/static/counter/stick.js", "utf8");

function fixture() {
    const records = Array.from({ length: 10 }, (_, index) => {
        const bytes = new Uint8Array(20);
        bytes[6] = 0x40;
        bytes[8] = 0x80;
        bytes[15] = index;
        new DataView(bytes.buffer).setUint32(16, 1798761600 + index, true);
        return new DataView(bytes.buffer);
    });
    const phone = new Map();
    const record = { readValue: async () => records[0] || new DataView(new Uint8Array([0]).buffer) };
    const control = {
        writeValueWithResponse: async ack => {
            assert.equal(ack[0], 3);
            assert.deepEqual([...ack.slice(1)], [...new Uint8Array(records[0].buffer, 0, 16)]);
            records.shift();
        }
    };
    const context = vm.createContext({});
    vm.runInContext(code, context);
    const store = async (id, time) => phone.set(id, time);
    return { records, record, control, store, phone, drain: context.drainStick };
}

test("ten offline presses retain their individual IDs and original UTC times", async () => {
    const f = fixture();
    assert.equal(await f.drain(f.record, f.control, f.store, () => true), 10);
    assert.equal(f.phone.size, 10);
    assert.equal(f.phone.get("00000000-0000-4000-8000-000000000009"), "2027-01-01T00:00:09.000Z");
    assert.equal(await f.drain(f.record, f.control, f.store, () => true), 0);
});

test("storage failure never acknowledges; disconnect after commit safely replays", async () => {
    const f = fixture();
    await assert.rejects(f.drain(f.record, f.control, async () => { throw Error("full"); }, () => true), /full/);
    assert.equal(f.records.length, 10);
    const lost = { writeValueWithResponse: async () => { throw Error("disconnected"); } };
    await assert.rejects(f.drain(f.record, lost, f.store, () => true), /disconnected/);
    assert.equal(f.phone.size, 1);
    assert.equal(f.records.length, 10);
    await f.drain(f.record, f.control, f.store, () => true);
    assert.equal(f.phone.size, 10);
});

test("account change between phone commit and ACK retains the head record", async () => {
    const f = fixture();
    let active = true;
    await assert.rejects(f.drain(f.record, f.control, async () => { active = false; }, () => active), /Account changed/);
    assert.equal(f.records.length, 10);
});

test("opening or foregrounding the counter checks the remembered device without a chooser", async () => {
    const f = fixture();
    const rows = new Map(), listeners = {}, status = {}, button = { addEventListener() {} };
    const section = { querySelector: selector => selector === "button" ? button : selector === "form" ? null : status };
    let checks = 0, imports = 0, disconnected;
    const finished = () => new Promise(resolve => { disconnected = resolve; });
    const device = {
        id: "remembered",
        gatt: {
            connect: async () => ({ getPrimaryService: async () => ({
                getCharacteristic: async uuid => uuid.endsWith("01") ? f.record : {
                    writeValueWithResponse: async cmd => {
                        if (cmd[0] === 3) await f.control.writeValueWithResponse(cmd);
                    },
                },
            }) }),
            disconnect: () => disconnected(),
        },
    };
    const context = vm.createContext({
        crypto, document: { hidden: false, getElementById: () => section,
            addEventListener: (key, cb) => { listeners[key] = cb; } },
        window: { addEventListener() {} },
        localStorage: { getItem: () => JSON.stringify({ id: device.id, token: Array(16).fill(7) }), setItem() {} },
        navigator: { bluetooth: { async getDevices() { checks++; return [device]; } } },
        useQueue: async (_, mode, write) => write({ put: row => rows.set(row.client_id, row) }),
    });
    vm.runInContext(code, context);
    const first = finished();
    context.setupStick({ accountId: "7", db: {}, hasActiveAccount: () => true, afterImport: () => imports++ });
    await first;
    assert.equal(checks, 1);
    assert.equal(rows.size, 10);
    assert.ok([...rows.values()].every(row => row.account_id === 7));
    assert.equal(imports, 1);
    const reopened = finished();
    listeners.visibilitychange();
    await reopened;
    assert.equal(status.textContent, "Stick is up to date.");
    assert.equal(imports, 1);
});

test("a press that lost its clock reference stays on the Stick for time recovery", async () => {
    const f = fixture();
    f.records[0].setUint32(16, 0, true);
    await assert.rejects(f.drain(f.record, f.control, f.store, () => true),
        error => error.undatedId.length === 16);
    assert.equal(f.phone.size, 0);
    assert.equal(f.records.length, 10);
});
