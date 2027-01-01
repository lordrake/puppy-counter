# Puppy Counter

## Run locally

With [uv](https://docs.astral.sh/uv/) installed, run:

```sh
uv sync --locked
DJANGO_DEBUG=1 uv run --locked python manage.py migrate
DJANGO_DEBUG=1 uv run --locked python manage.py runserver
```

Open [Puppy Counter](http://127.0.0.1:8000/) and create an account. Each account starts at zero. On the hosted app, the same account works across devices.

Run the account and sighting tests with `DJANGO_DEBUG=1 uv run --locked python manage.py test`.

## Deploy on PythonAnywhere

Before deploying account support, back up the existing SQLite database. Set a new, private `DJANGO_SECRET_KEY` in the WSGI process and in the shell used for Django management commands. Leave `DJANGO_DEBUG` unset and enable **Force HTTPS** on the PythonAnywhere Web tab. [Environment variables](https://help.pythonanywhere.com/pages/EnvironmentVariables) · [Force HTTPS](https://help.pythonanywhere.com/pages/ForcingHTTPS)

With the same virtual environment used by the app, run `python manage.py migrate` and `python manage.py collectstatic --noinput`, then reload the web app. The migration keeps sightings recorded before accounts were added. Those rows have no owner and are excluded from personal counters and histories.

## Walk Mode experiment

On the deployed HTTPS site, sign in with Chrome on Android and reload once after
updating the service worker. Tap **Start walk**, allow notifications, then lock
the phone. Expand **Puppy walk** and tap **+1 puppy** twice. Check that the
notification shows 2 and that the phone stayed locked. Use a test account if
you don't want the sightings in your history. Anyone able to use the lock-screen
action can add a sighting while the walk is active.

The notification counts only its own taps. **End walk** or dismiss it to stop.
Offline taps are saved on this device. Reopen the counter online with the same
account to retry pending uploads. Check the history for exactly two new entries.
The control is hidden when the browser lacks notification actions.

Run the simulated notification tests from the project root with Node 22 or later:
`node --test tests/walk.test.cjs`. They mock the notification host, storage and
network. Lock-screen access still requires a device test.
