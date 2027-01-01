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
    const count = document.getElementById("sighting-count");
    const status = document.getElementById("sync-status");
    const syncButton = document.getElementById("sync-now");
    const bark = document.getElementById("bark");
    const offlinePage = !counter.dataset.accountId;
    const undoForm = document.getElementById("undo-form");
    let undoTarget;
    let accountId;
    let db;
    let savesInProgress = 0;
    let displayedCount = Number(count?.dataset.count ?? 0);
    let syncing = false;
    let syncProblem = "";
    let barkFinished = Promise.resolve();
    let tapAnimation;

    function showStatus(message) {
        status.textContent = message;
        status.hidden = !message;
    }

    function hasActiveAccount() {
        return accountId !== null && localStorage.getItem(activeAccountKey) === accountId;
    }

    function currentCsrfToken(targetForm) {
        // A tab can outlive a login that rotated the shared CSRF cookie.
        const cookie = document.cookie.split("; ").find(value => value.startsWith("csrftoken="));
        return cookie?.slice("csrftoken=".length) || targetForm.elements.csrfmiddlewaretoken.value;
    }

    function pendingSightings() {
        return useQueue(db, "readonly", store => store.index("account").getAll(Number(accountId)));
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

    function animateTap() {
        if (!logButton.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        tapAnimation?.cancel();
        tapAnimation = logButton.animate([
            { transform: "scale(1)" },
            { transform: "scale(0.95)", offset: 0.35 },
            { transform: "scale(1)" },
        ], { duration: 180, easing: "ease-out" });
    }

    async function sync() {
        if (syncing || !hasActiveAccount()) return;
        syncing = true;
        syncButton.disabled = true;
        let acknowledged = false;
        let message = "";

        try {
            while (hasActiveAccount()) {
                const pending = await pendingSightings();
                if (!pending.length) break;
                pending.sort((a, b) => a.spotted_at.localeCompare(b.spotted_at));

                for (const sighting of pending) {
                    if (!hasActiveAccount()) return;
                    const response = await postSighting(
                        counter.dataset.syncUrl, currentCsrfToken(form),
                        sighting.operation === "undo" ? { ...sighting, client_id: sighting.target } : sighting
                    );

                    if (response.status === 401 || response.status === 403) {
                        message = "Reopen Puppy Counter and sign in to sync.";
                        break;
                    }
                    if (!response.ok || (await response.json()).client_id !== (sighting.target || sighting.client_id)) {
                        message = "Sync failed. Tap Sync now to retry.";
                        break;
                    }

                    await useQueue(db, "readwrite", store => store.delete(sighting.client_id));
                    acknowledged = true;
                }
                if (message) break;
            }
        } catch {
            message = "Couldn’t reach Puppy Counter. Tap Sync now to retry.";
        } finally {
            syncProblem = message;
            syncing = false;
            syncButton.disabled = false;
            if (hasActiveAccount()) {
                const pending = await pendingSightings();
                if (message || !navigator.onLine || !pending.length) {
                    showPending(pending.length, message);
                } else {
                    // A local write can finish just as the sync loop empties.
                    trySync();
                }
                if (acknowledged && !pending.length && !message) {
                    await barkFinished;
                    if (!savesInProgress && !syncing && hasActiveAccount()) {
                        // Refresh the server-confirmed count and any newly earned badge.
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
        if (!hasActiveAccount()) return;
        savesInProgress += 1;
        animateTap();
        barkFinished = playBark();

        const sighting = {
            account_id: Number(accountId),
            client_id: crypto.randomUUID(),
            spotted_at: new Date().toISOString(),
        };
        try {
            await useQueue(db, "readwrite", store => store.add(sighting));
        } catch {
            showStatus("This sighting couldn’t be saved on this device. Try tapping again.");
            return;
        } finally {
            savesInProgress -= 1;
            logButton.disabled = !hasActiveAccount();
        }

        if (!hasActiveAccount()) return;

        undoTarget = sighting;
        undoForm.hidden = false;

        // The local transaction committed, so this tap can now count on screen.
        if (count) {
            displayedCount += 1;
            count.textContent = displayedCount;
        }

        if (offlinePage || !navigator.onLine || syncProblem) {
            try {
                const pending = await pendingSightings();
                if (hasActiveAccount() && (offlinePage || !navigator.onLine || syncProblem)) {
                    showPending(pending.length, syncProblem);
                }
            } catch {
                showStatus("Sighting saved on this device. Reopen the app to sync.");
            }
        }
        if (!offlinePage && navigator.onLine) trySync();
    }

    async function start() {
        accountId = counter.dataset.accountId || localStorage.getItem(activeAccountKey);
        if (!offlinePage) localStorage.setItem(activeAccountKey, accountId);

        document.getElementById("logout-form")?.addEventListener("submit", event => {
            const logoutForm = event.currentTarget;
            logoutForm.elements.csrfmiddlewaretoken.value = currentCsrfToken(logoutForm);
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

        const cancelled = new Set(pending.filter(row => row.operation === "undo").map(row => row.target));
        undoTarget = pending.filter(row => !row.operation && !cancelled.has(row.client_id))
            .sort((a, b) => b.spotted_at.localeCompare(a.spotted_at))[0];
        const savedId = undoForm.dataset.clientId;
        if (!undoTarget && savedId && !cancelled.has(savedId)) {
            undoTarget = { client_id: savedId, account_id: Number(accountId),
                spotted_at: undoForm.dataset.spottedAt };
        }
        if (!undoTarget && cancelled.has(savedId)) undoForm.hidden = true;
        if (undoTarget) undoForm.hidden = false;

        undoForm.addEventListener("submit", async event => {
            if (!hasActiveAccount()) {
                event.preventDefault();
                return;
            }
            if (!undoTarget) return; // Server-rendered form targets a specific saved row.
            event.preventDefault();
            const target = undoTarget;
            undoForm.hidden = true;
            savesInProgress++;
            try {
                // A separate key survives an in-flight acknowledgement of the original tap.
                await useQueue(db, "readwrite", store => store.put({
                    ...target, client_id: "undo:" + target.client_id,
                    target: target.client_id, operation: "undo",
                }));
                if (undoTarget === target) undoTarget = null;
                if (count) count.textContent = Math.max(0, --displayedCount);
                if (!offlinePage && navigator.onLine) trySync();
                else showStatus("Count undone. It will sync when you’re online.");
            } catch {
                undoForm.hidden = false;
                showStatus("Couldn’t save the undo. Try again.");
            } finally {
                savesInProgress--;
            }
        });

        if (!offlinePage && "serviceWorker" in navigator) {
            let needsRefresh = false;
            function refreshWalk() {
                if (document.hidden || !hasActiveAccount() || !navigator.onLine ||
                    syncing || savesInProgress) return;
                if (needsRefresh) window.location.replace(counter.dataset.homeUrl);
                else trySync();
            }
            document.addEventListener("visibilitychange", refreshWalk);
            navigator.serviceWorker.addEventListener("message", event => {
                if (event.data?.type !== "walk-sighting" || event.data.account !== accountId ||
                    !hasActiveAccount()) return;
                if (event.data.saved && count) {
                    count.textContent = ++displayedCount;
                    if (event.data.sighting) {
                        undoTarget = event.data.sighting;
                        undoForm.hidden = false;
                    }
                }
                if (event.data.synced) {
                    needsRefresh = true;
                    refreshWalk();
                } else {
                    pendingSightings().then(rows => showPending(rows.length));
                }
            });
        }
        form.addEventListener("submit", recordSighting);
        logButton.disabled = false;
        if (!offlinePage && navigator.onLine && pending.length) {
            trySync();
        } else {
            showPending(pending.length);
        }
    }

    start().catch(() => showStatus(
        offlinePage ? "Offline storage is unavailable on this device."
                    : "Offline storage is unavailable. You can still log sightings while online.",
    ));
})();
