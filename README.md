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
