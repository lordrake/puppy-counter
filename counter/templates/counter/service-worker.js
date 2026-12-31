{% load static %}
const CACHE = "puppy-v5";
const OFFLINE_URL = "{% url 'offline' %}";
const ASSETS = [
    "{% static 'counter/style.css' %}",
    "{% static 'counter/sightings.js' %}?v=5",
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
