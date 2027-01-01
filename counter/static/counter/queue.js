function openQueue() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open("puppy-counter", 1);
        request.onupgradeneeded = () => {
            const queue = request.result.createObjectStore("sightings", { keyPath: "client_id" });
            queue.createIndex("account", "account_id");
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error("The sightings database is blocked."));
    });
}

function useQueue(db, mode, operation) {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction("sightings", mode);
        const request = operation(transaction.objectStore("sightings"));
        // A successful request can still be rolled back. Wait for the transaction.
        transaction.oncomplete = () => resolve(request.result);
        transaction.onabort = () => reject(transaction.error);
    });
}

function postSighting(url, csrf, sighting) {
    return fetch(url, {
        method: "POST",
        credentials: "same-origin",
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        headers: {
            "Content-Type": "application/json",
            "X-CSRFToken": csrf,
        },
        body: JSON.stringify(sighting),
    });
}
