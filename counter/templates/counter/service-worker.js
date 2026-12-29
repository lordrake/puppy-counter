{% load static %}

const CACHE_NAME = "puppy-cache-v1";
const OFFLINE_URL = "{% static 'counter/offline.html' %}";

self.addEventListener("install", function(event) {
    event.waitUntil(
        caches.open(CACHE_NAME).then(function(cache) {
            return cache.add(OFFLINE_URL);
        })
    );

    self.skipWaiting();
});

self.addEventListener("activate", function(event) {
    event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", function(event) {
    if (event.request.mode === "navigate" &&
        event.request.method === "GET") {
        event.respondWith(
            fetch(event.request).catch(function() {
                return caches.match(OFFLINE_URL);
            })
        );
    }
});