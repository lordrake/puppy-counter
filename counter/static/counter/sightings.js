(() => {
    const activeAccountKey = "puppy-counter-active-account";
    const counter = document.querySelector("[data-sighting-counter]");

    if (!counter) {
        // A server-rendered sign-in or signup page means there is no active session.
        try {
            localStorage.removeItem(activeAccountKey);
        } catch {
            // The account form still works when browser storage is unavailable.
        }
        return;
    }

    const form = document.getElementById("puppy-form");
    const logButton = form.querySelector("button");
    const status = document.getElementById("sync-status");
    const syncButton = document.getElementById("sync-now");
    const bark = document.getElementById("bark");
    const offlinePage = !counter.dataset.accountId;
    let accountId;
    let db;
    let saving = false;
    let syncing = false;
    let barkFinished = Promise.resolve();

    function showStatus(message) {
        status.textContent = message;
        status.hidden = !message;
    }

    function hasActiveAccount() {
        return accountId !== null && localStorage.getItem(activeAccountKey) === accountId;
    }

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

    function useQueue(mode, operation) {
        return new Promise((resolve, reject) => {
            const transaction = db.transaction("sightings", mode);
            const request = operation(transaction.objectStore("sightings"));
            // A successful request can still be rolled back. Wait for the transaction.
            transaction.oncomplete = () => resolve(request.result);
            transaction.onabort = () => reject(transaction.error);
        });
    }

    function pendingSightings() {
        return useQueue("readonly", store => store.index("account").getAll(Number(accountId)));
    }

    function showPending(total, message = "") {
        const pending = total ? `${total} ${total === 1 ? "sighting" : "sightings"} pending sync.` : "";
        showStatus([pending, message].filter(Boolean).join(" "));
        syncButton.hidden = !offlinePage && !total && !message;
    }

    function playBark() {
        if (!bark.paused) return barkFinished;
        bark.currentTime = 0;
        return new Promise(resolve => {
            setTimeout(() => {
                bark.pause();
                resolve();
            }, 1050);
            bark.play().catch(resolve);
        });
    }

    async function sync() {
        if (syncing || !hasActiveAccount()) return;
        syncing = true;
        syncButton.disabled = true;
        let acknowledged = false;
        let message = "";

        try {
            const csrfToken = form.elements.csrfmiddlewaretoken.value;
            while (hasActiveAccount()) {
                const pending = await pendingSightings();
                if (!pending.length) break;
                pending.sort((a, b) => a.spotted_at.localeCompare(b.spotted_at));

                for (const sighting of pending) {
                    if (!hasActiveAccount()) return;
                    const response = await fetch(counter.dataset.syncUrl, {
                        method: "POST",
                        credentials: "same-origin",
                        redirect: "error",
                        signal: AbortSignal.timeout(10000),
                        headers: {
                            "Content-Type": "application/json",
                            "X-CSRFToken": csrfToken,
                        },
                        body: JSON.stringify(sighting),
                    });

                    if (response.status === 401 || response.status === 403) {
                        message = "Reopen Puppy Counter and sign in to sync.";
                        break;
                    }
                    if (!response.ok || (await response.json()).client_id !== sighting.client_id) {
                        message = "Sync failed. Tap Sync now to retry.";
                        break;
                    }

                    await useQueue("readwrite", store => store.delete(sighting.client_id));
                    acknowledged = true;
                }
                if (message) break;
            }
        } catch {
            message = "Couldn’t reach Puppy Counter. Tap Sync now to retry.";
        } finally {
            syncing = false;
            syncButton.disabled = false;
            if (hasActiveAccount()) {
                const pending = await pendingSightings();
                showPending(pending.length, message);
                if (acknowledged && !pending.length && !message) {
                    await barkFinished;
                    if (!saving && !syncing && hasActiveAccount()) {
                        window.location.replace(counter.dataset.homeUrl);
                    }
                }
            }
        }
    }

    function trySync() {
        if (offlinePage) {
            // Load a fresh signed-in page, which supplies the current CSRF token.
            window.location.replace(counter.dataset.homeUrl);
        } else {
            sync().catch(() => showStatus("The sightings queue couldn’t be read. Try reopening the app."));
        }
    }

    async function recordSighting(event) {
        event.preventDefault();
        if (saving || !hasActiveAccount()) return;
        saving = true;
        logButton.disabled = true;

        try {
            await useQueue("readwrite", store => store.add({
                account_id: Number(accountId),
                client_id: crypto.randomUUID(),
                spotted_at: new Date().toISOString(),
            }));
        } catch {
            showStatus("This sighting couldn’t be saved on this device. Try tapping again.");
            return;
        } finally {
            saving = false;
            logButton.disabled = !hasActiveAccount();
        }

        // Updating the pending display happens after the record has been safely stored.
        try {
            if (hasActiveAccount()) {
                showPending((await pendingSightings()).length);
                if (!offlinePage && navigator.onLine) trySync();
            }
        } catch {
            showStatus("Sighting saved on this device. Reopen the app to sync.");
        }
    }

    async function start() {
        accountId = counter.dataset.accountId || localStorage.getItem(activeAccountKey);
        if (!offlinePage) localStorage.setItem(activeAccountKey, accountId);

        document.getElementById("logout-form")?.addEventListener("submit", () => {
            localStorage.removeItem(activeAccountKey);
        });
        syncButton.addEventListener("click", trySync);
        window.addEventListener("online", trySync);
        window.addEventListener("storage", event => {
            if (event.key === activeAccountKey && !hasActiveAccount()) {
                logButton.disabled = true;
                showStatus("Reopen Puppy Counter to use the current account.");
            }
        });

        if (!accountId) return;
        db = await openQueue();
        const pending = await pendingSightings();
        if (!hasActiveAccount()) return;

        form.addEventListener("submit", event => {
            if (!saving && hasActiveAccount()) barkFinished = playBark();
            recordSighting(event);
        });
        logButton.disabled = false;
        showPending(pending.length);
        if (!offlinePage && navigator.onLine && pending.length) trySync();
    }

    start().catch(() => showStatus(
        offlinePage ? "Offline storage is unavailable on this device."
                    : "Offline storage is unavailable. You can still log sightings while online.",
    ));
})();
