const CACHE = "puppy-v1";
const OFFLINE_URL = "{% url 'offline' %}";

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(c => c.add(OFFLINE_URL)));
});

self.addEventListener("fetch", event => {
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request).catch(() => caches.match(OFFLINE_URL))
    );
  }
});