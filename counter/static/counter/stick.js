// The Stick exposes one 20-byte FIFO record (UUID + little-endian UTC seconds).
const stickService = "7392b780-22bf-4852-9687-0c9931355a00";
const stickRecord = "7392b780-22bf-4852-9687-0c9931355a01";
const stickControl = "7392b780-22bf-4852-9687-0c9931355a02";

const stickRecover = "7392b780-22bf-4852-9687-0c9931355a03";

function stickUuid(bytes) {
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

async function drainStick(record, control, store, stillActive) {
    let count = 0;
    let previousId;
    while (stillActive()) {
        const value = await record.readValue();
        if (value.byteLength === 1 && value.getUint8(0) === 0) return count;
        if (value.byteLength !== 20) throw new Error("Hold the side B button on the Stick to allow first pairing.");
        const id = new Uint8Array(value.buffer, value.byteOffset, 16);
        const clientId = stickUuid(id);
        if (clientId === previousId) throw new Error("Stick could not confirm the transfer. Reconnect to retry.");
        const seconds = value.getUint32(16, true);
        if (!seconds) {
            const error = new Error("The Stick lost power before it could set the time. Enter the time of its oldest untransferred press.");
            error.undatedId = Uint8Array.from(id);
            throw error;
        }
        if (seconds < 1704067200) throw new Error("Invalid button clock. Sighting retained on the Stick.");
        if (!stillActive()) break;
        await store(clientId, new Date(seconds * 1000).toISOString());
        if (!stillActive()) break;
        await control.writeValueWithResponse(Uint8Array.of(3, ...id));
        count++;
        previousId = clientId;
    }
    throw new Error("Account changed. Reopen the counter to sync.");
}

function setupStick({ accountId, db, hasActiveAccount, afterImport }) {
    const section = document.getElementById("stick");
    if (!section || !navigator.bluetooth) return;
    section.hidden = false;
    const button = section.querySelector("button");
    const status = section.querySelector("[role=status]");
    const key = "puppy-stick:" + accountId;
    const saved = () => JSON.parse(localStorage.getItem(key) || "null");
    const recovery = section.querySelector("form");
    let undatedId;
    let busy = false;
    let lastDevice;

    async function check(manual, correction) {
        if (busy || document.hidden || !hasActiveAccount()) return;
        busy = true;
        button.disabled = true;
        let device;
        let queued = 0;
        try {
            let binding = saved();
            if (manual) {
                device = await navigator.bluetooth.requestDevice({ filters: [{ services: [stickService] }] });
            } else if (binding && lastDevice?.id === binding.id) {
                device = lastDevice;
            } else if (binding && navigator.bluetooth.getDevices) {
                device = (await navigator.bluetooth.getDevices()).find(d => d.id === binding.id);
            }
            if (!device) {
                if (binding) status.textContent = "Tap Sync Stick to reconnect to your Stick.";
                return;
            }
            if (binding && device.id !== binding.id) throw new Error("Select the Stick already linked to this account.");
            if (!hasActiveAccount()) return;
            if (!binding) {
                binding = { id: device.id, token: Array.from(crypto.getRandomValues(new Uint8Array(16))) };
            }
            status.textContent = "Checking the Stick…";
            const server = await device.gatt.connect();
            const service = await server.getPrimaryService(stickService);
            const control = await service.getCharacteristic(stickControl);
            const record = await service.getCharacteristic(stickRecord);
            // Persist the token before the first claim so a dropped link cannot orphan the device.
            if (!hasActiveAccount()) return;
            const first = !saved();
            localStorage.setItem(key, JSON.stringify(binding));
            await control.writeValueWithResponse(Uint8Array.of(1, ...binding.token));
            const state = await record.readValue();
            if (state.byteLength === 1 && state.getUint8(0) === 255) {
                if (first) localStorage.removeItem(key);
                throw new Error("Pairing denied. Hold B on an unpaired Stick, then tap Sync Stick.");
            }
            lastDevice = device;
            const clock = new Uint8Array(5);
            clock[0] = 2;
            new DataView(clock.buffer).setUint32(1, Math.floor(Date.now() / 1000), true);
            await control.writeValueWithResponse(clock);
            if (correction) {
                const recover = await service.getCharacteristic(stickRecover);
                await recover.writeValueWithResponse(correction);
            }
            if (recovery) recovery.hidden = true;
            await drainStick(record, control, async (id, spottedAt) => {
                await useQueue(db, "readwrite", store => store.put({
                    account_id: Number(accountId), client_id: id, spotted_at: spottedAt,
                }));
                queued++;
            }, hasActiveAccount);
            status.textContent = queued ? `${queued} ${queued === 1 ? "sighting" : "sightings"} imported to this phone.` : "Stick is up to date.";
        } catch (error) {
            if (error.undatedId) {
                undatedId = error.undatedId;
                recovery.hidden = false;
            }
            if (error.name !== "NotFoundError") {
                status.textContent = error.name === "NetworkError"
                    ? "Stick unavailable. Bring it nearby and tap Sync Stick." : error.message;
            }
        } finally {
            device?.gatt?.disconnect();
            busy = false;
            button.disabled = false;
            if (queued && hasActiveAccount()) afterImport();
        }
    }
    recovery?.addEventListener("submit", event => {
        event.preventDefault();
        const seconds = Math.floor(new Date(recovery.elements.when.value).getTime() / 1000);
        if (!undatedId || !(seconds >= 1704067200 && seconds <= 0xffffffff)) return;
        const correction = new Uint8Array(20);
        correction.set(undatedId);
        new DataView(correction.buffer).setUint32(16, seconds, true);
        check(!lastDevice, correction);
    });
    button.addEventListener("click", () => check(true));
    document.addEventListener("visibilitychange", () => check(false));
    window.addEventListener("pageshow", () => check(false));
    check(false);
}
