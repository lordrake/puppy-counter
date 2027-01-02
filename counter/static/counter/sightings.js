(() => {
    const activeAccountKey = "puppy-counter-active-account";
    const counter = document.querySelector("[data-sighting-counter]");

    function currentCsrfToken(targetForm) {
        // A tab can outlive a login that rotated the shared CSRF cookie.
        const cookie = document.cookie.split("; ").find(value => value.startsWith("csrftoken="));
        return cookie?.slice("csrftoken=".length) || targetForm.elements.csrfmiddlewaretoken.value;
    }

    const soundToggle = document.getElementById("sound-toggle");
    const soundPref = document.getElementById("sound-pref");
    const vibratePref = document.getElementById("vibrate-pref");
    const canVibrate = typeof navigator.vibrate === "function";
    let sound = true;
    let vibrate = false;

    function renderPreferences() {
        if (soundToggle) {
            soundToggle.hidden = false;
            soundToggle.setAttribute("aria-pressed", String(sound));
            soundToggle.querySelector("span").textContent = sound ? "Sound on" : "Muted";
            if (!sound) document.getElementById("bark").pause();
        }
        if (soundPref) {
            soundPref.checked = sound;
            vibratePref.checked = canVibrate && vibrate;
            vibratePref.disabled = !canVibrate;
            document.getElementById("vibration-note").hidden = canVibrate;
            document.querySelector(".preferences").hidden = false;
        }
    }

    function readPreferences() {
        try {
            sound = localStorage.getItem("puppy-counter-sound") !== "off";
            vibrate = localStorage.getItem("puppy-counter-vibrate") === "on";
        } catch { /* Use session defaults when storage is blocked. */ }
        renderPreferences();
    }

    function setPreference(name, enabled) {
        if (name === "sound") sound = enabled;
        else vibrate = enabled;
        try {
            localStorage.setItem("puppy-counter-" + name, enabled ? "on" : "off");
        } catch { /* Keep the current page usable. */ }
        renderPreferences();
    }

    if (soundToggle || soundPref) {
        readPreferences();
        window.addEventListener("pageshow", readPreferences);
        window.addEventListener("storage", readPreferences);
        soundToggle?.addEventListener("click", () => setPreference("sound", !sound));
        soundPref?.addEventListener("change", () => setPreference("sound", soundPref.checked));
        vibratePref?.addEventListener("change", () => setPreference("vibrate", vibratePref.checked));
    }

    const logoutForm = document.getElementById("logout-form");
    if (logoutForm) {
        logoutForm.addEventListener("submit", () => {
            logoutForm.elements.csrfmiddlewaretoken.value = currentCsrfToken(logoutForm);
            try {
                localStorage.removeItem(activeAccountKey);
            } catch {
                // The server can still sign out when browser storage is unavailable.
            }
        });
        return;
    }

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
    const feedback = document.getElementById("count-feedback");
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

    const today = document.getElementById("today");
    const lastCount = document.getElementById("last-count");
    const recent = new Map(JSON.parse(document.getElementById("recent-sightings")?.textContent || "[]")
        .map(row => [row.client_id || row.pk, new Date(row.spotted_at)]));

    function renderTimes() {
        const now = new Date();
        if (today) {
            const day = now.toDateString();
            today.querySelector("strong").textContent =
                [...recent.values()].filter(date => date.toDateString() === day).length;
            today.hidden = false;
        }
        const timestamp = undoTarget?.spotted_at || undoForm.dataset.spottedAt;
        if (undoForm.hidden || !timestamp) {
            lastCount.textContent = "";
            return;
        }
        const date = new Date(timestamp);
        const minutes = Math.floor((now - date) / 60000);
        const when = minutes < 0 || minutes >= 60
            ? date.toLocaleString(undefined, {
                ...(date.toDateString() === now.toDateString() ? {} : { dateStyle: "medium" }),
                timeStyle: "short",
            })
            : minutes === 0 ? "just now" : minutes === 1 ? "1 minute ago" : minutes + " minutes ago";
        lastCount.dateTime = timestamp;
        lastCount.title = date.toLocaleString();
        lastCount.textContent = "Last count · " + when;
    }

    function showAdded(row) {
        undoTarget = row;
        undoForm.hidden = false;
        recent.set(row.client_id, new Date(row.spotted_at));
        if (count) count.textContent = ++displayedCount;
        renderTimes();
    }

    renderTimes();
    setInterval(renderTimes, 30000);
    document.addEventListener("visibilitychange", renderTimes);
    window.addEventListener("pageshow", renderTimes);

    function showStatus(message, state = "attention") {
        status.dataset.state = state;
        status.textContent = message;
        status.hidden = !message;
    }

    function hasActiveAccount() {
        return accountId !== null && localStorage.getItem(activeAccountKey) === accountId;
    }

    function pendingSightings() {
        return useQueue(db, "readonly", store => store.index("account").getAll(Number(accountId)));
    }

    function showPending(total, message = "") {
        const offline = offlinePage || !navigator.onLine;
        const pending = total ? `${total} ${total === 1 ? "change" : "changes"} saved on this phone.` : "";
        if (message) showStatus([pending, message].filter(Boolean).join(" "));
        else if (total) showStatus(pending + (offline ? " Waiting for internet." : " Waiting to upload."));
        else if (offline) showStatus("Offline · saved on this phone");
        else showStatus("Synced", "synced");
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
                showStatus("Syncing…", "working");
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
                        message = "Sync failed. Tap Sync account to retry.";
                        break;
                    }

                    await useQueue(db, "readwrite", store => store.delete(sighting.client_id));
                    acknowledged = true;
                }
                if (message) break;
            }
        } catch {
            message = "Couldn’t reach Puppy Counter. Tap Sync account to retry.";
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
        if (sound) barkFinished = playBark();
        if (vibrate && canVibrate) {
            try { navigator.vibrate(35); } catch { /* Optional tap feedback. */ }
        }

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

        feedback.textContent = "Sighting added";
        showAdded(sighting);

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

        syncButton.addEventListener("click", trySync);
        window.addEventListener("online", trySync);
        window.addEventListener("offline", async () => {
            if (db && hasActiveAccount()) showPending((await pendingSightings()).length);
        });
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

        // A server save may have succeeded before its queue acknowledgement.
        for (const row of pending) {
            if (!row.operation && !cancelled.has(row.client_id) && !recent.has(row.client_id)) {
                recent.set(row.client_id, new Date(row.spotted_at));
                displayedCount++;
            }
        }
        for (const id of cancelled) {
            if (recent.delete(id) || id === savedId) displayedCount--;
        }
        if (count) count.textContent = displayedCount;
        renderTimes();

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
                recent.delete(target.client_id);
                renderTimes();
                feedback.textContent = "Count undone";
                if (!offlinePage && navigator.onLine) trySync();
                else showPending((await pendingSightings()).length);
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
                    if (event.data.sighting) showAdded(event.data.sighting);
                    else count.textContent = ++displayedCount;
                }
                if (event.data.synced) {
                    needsRefresh = true;
                    refreshWalk();
                } else {
                    pendingSightings().then(rows => showPending(rows.length));
                }
            });
        }
        setupStick({ accountId, db, hasActiveAccount, afterImport: () => {
            if (!offlinePage && navigator.onLine) trySync();
            else pendingSightings().then(rows => showPending(rows.length));
        } });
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
