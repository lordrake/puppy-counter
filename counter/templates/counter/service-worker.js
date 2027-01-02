{% load static %}
importScripts("{% static 'counter/queue.js' %}?v=10");
importScripts("{% static 'counter/walk.js' %}?v=14");
const CACHE = "puppy-v17";
const OFFLINE_URL = "{% url 'offline' %}";
const ASSETS = [
    "{% static 'counter/stick.js' %}?v=10",
    "{% static 'counter/style.css' %}?v=17",
    "{% static 'counter/queue.js' %}?v=10",
    "{% static 'counter/walk.js' %}?v=14",
    "{% static 'counter/sightings.js' %}?v=14",
    "{% static 'counter/bark.mp3' %}",
].map(url => new URL(url, self.location.origin).href);

self.addEventListener("install", event => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE);
        await cache.addAll([OFFLINE_URL, ...ASSETS]);
        await self.skipWaiting();
    })());
});

self.addEventListener("activate", event => {
    event.waitUntil((async () => {
        for (const name of await caches.keys()) {
            if (name.startsWith("puppy-v") && name !== CACHE) {
                await caches.delete(name);
            }
        }
        await self.clients.claim();
    })());
});

self.addEventListener("fetch", event => {
    const { request } = event;
    if (request.method !== "GET") return;

    if (request.mode === "navigate") {
        event.respondWith(fetch(request).catch(() => caches.match(OFFLINE_URL, { cacheName: CACHE })));
    } else if (ASSETS.includes(request.url)) {
        event.respondWith(fetch(request).catch(() => caches.match(request, { cacheName: CACHE })));
    }
});

async function informPages(message) {
    const pages = await self.clients.matchAll({ type: "window" });
    for (const page of pages) page.postMessage(message);
}

async function recordWalkTap(notification, spottedAt) {
    const current = await currentWalk(self.registration);
    if (!current || current.data.id !== notification.data.id) return;
    const data = current.data;
    const sighting = {
        account_id: Number(data.account),
        client_id: crypto.randomUUID(),
        spotted_at: spottedAt,
    };

    let db;
    try {
        db = await openQueue();
        await useQueue(db, "readwrite", store => store.add(sighting));
    } catch {
        db?.close();
        await showWalk(self.registration, data, "Couldn’t save. Try again.");
        return;
    }

    db.close();
    data.taps += 1;
    // Ending the walk while IndexedDB was writing should not bring it back.
    if ((await currentWalk(self.registration))?.data.id === data.id) {
        await showWalk(self.registration, data, "Saved on this phone.");
    }
    await informPages({ type: "walk-sighting", account: data.account, saved: true, sighting });
    return { data, sighting };
}

async function syncWalkTap({ data, sighting }) {
    let db;
    try {
        const response = await postSighting("{% url 'sync-sighting' %}", data.csrf, sighting);
        if (response.ok && (await response.json()).client_id === sighting.client_id) {
            db = await openQueue();
            await useQueue(db, "readwrite", store => store.delete(sighting.client_id));
            await informPages({ type: "walk-sighting", account: data.account, synced: true });
        }
    } catch {
        // The signed-in page retries queued sightings with the same UUID.
    } finally {
        db?.close();
    }
}

// Serialize taps so repeated clicks on the same notification can't overwrite the tally.
let walkActions = Promise.resolve();
self.addEventListener("notificationclick", event => {
    const notification = event.notification;
    if (notification.tag !== walkTag) return;
    const spottedAt = new Date().toISOString();
    if (event.action === "end") {
        walkActions = walkActions.catch(console.error).then(async () => {
            const current = await currentWalk(self.registration);
            if (current?.data.id === notification.data.id) current.close();
            await informPages({ type: "walk-ended" });
        });
        event.waitUntil(walkActions);
    } else if (event.action === "add") {
        walkActions = walkActions.catch(console.error).then(() => recordWalkTap(notification, spottedAt));
        // Network timeouts must never hold up the next local tap.
        event.waitUntil(walkActions.then(tap => tap && syncWalkTap(tap)));
    }
});
self.addEventListener("notificationclose", event => {
    if (event.notification.tag === walkTag) {
        event.waitUntil(informPages({ type: "walk-ended" }));
    }
});
