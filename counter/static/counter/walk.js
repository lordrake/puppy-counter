// Shared by the counter page and its service worker. Android typically shows two actions.
const walkTag = "puppy-walk";

async function currentWalk(registration) {
    const [notification] = await registration.getNotifications({ tag: walkTag });
    return notification;
}

function showWalk(registration, data, message = "Tap +1 puppy when you spot one.") {
    return registration.showNotification("🐾 Puppy walk", {
        tag: walkTag,
        body: `${data.taps} logged here · ${message}`,
        data,
        requireInteraction: true,
        silent: true,
        actions: [
            { action: "add", title: "+1 puppy" },
            { action: "end", title: "End walk" },
        ].slice(0, Notification.maxActions),
    });
}

async function setupWalk() {
    if (!("serviceWorker" in navigator) || !("Notification" in window) ||
        !(Notification.maxActions > 0)) return;

    const section = document.getElementById("walk");
    if (!section) {
        const registration = await navigator.serviceWorker.getRegistration();
        if (registration) (await currentWalk(registration))?.close();
        return;
    }

    const registration = await navigator.serviceWorker.ready;
    const account = document.querySelector("[data-sighting-counter]").dataset.accountId;
    const button = document.getElementById("walk-toggle");
    const status = document.getElementById("walk-status");
    const logout = document.getElementById("logout-form");
    let active;

    async function refresh() {
        active = await currentWalk(registration);
        if (active && active.data.account !== account) {
            active.close();
            active = null;
        }
        button.textContent = active ? "End walk" : "Start walk";
        status.textContent = active
            ? "Expand the Puppy walk notification to count. Reopen here to sync offline taps."
            : "Count from a notification without opening the app.";
        if (Notification.permission === "denied") {
            status.textContent = "Allow notifications in site settings to start a walk.";
        }
        button.disabled = Notification.permission === "denied";
    }

    button.addEventListener("click", async () => {
        button.disabled = true;
        try {
            if (active) {
                active.close();
            } else {
                const permission = await Notification.requestPermission();
                if (permission !== "granted") {
                    status.textContent = "Allow notifications to start a walk.";
                    return;
                }
                await showWalk(registration, {
                    id: crypto.randomUUID(), account, taps: 0,
                    csrf: logout.elements.csrfmiddlewaretoken.value,
                });
            }
            await refresh();
        } catch {
            status.textContent = "Couldn’t update the notification. Check your notification settings.";
        } finally {
            button.disabled = Notification.permission === "denied";
        }
    });
    logout.addEventListener("submit", () => active?.close());
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) refresh();
    });
    navigator.serviceWorker.addEventListener("message", event => {
        if (event.data?.type === "walk-ended") refresh();
    });
    await refresh();
    section.hidden = false;
}

if (typeof window !== "undefined") setupWalk().catch(console.error);
