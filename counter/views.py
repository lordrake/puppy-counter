import json
from calendar import Calendar
from datetime import UTC, date, datetime, time, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from django.contrib.auth import login
from django.contrib.auth.decorators import login_required
from django.contrib.auth.forms import UserCreationForm
from django.db import IntegrityError, transaction
from django.db.models import Count
from django.db.models.functions import TruncDate
from django.http import JsonResponse
from django.shortcuts import redirect, render
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from django.utils.timezone import is_naive
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods, require_POST, require_safe


MILESTONES = {
    1: "🐾 First Puppy",
    10: "🐶 Puppy Spotter",
    50: "🦴 Puppy Enthusiast",
    100: "🏅 Puppy Champion",
    250: "👑 Puppy Royalty",
    500: "🌈 Puppy Legend",
    1000: "🏆 Puppy Master",
}


@never_cache
@require_http_methods(["GET", "HEAD", "POST"])
def signup(request):
    if request.user.is_authenticated:
        return redirect("index")

    form = UserCreationForm(request.POST if request.method == "POST" else None)
    if form.is_valid():
        login(request, form.save())
        return redirect("index")

    return render(request, "counter/account.html", {"form": form, "creating_account": True})


@never_cache
@login_required
@require_http_methods(["GET", "HEAD", "POST"])
def index(request):
    sightings = request.user.sightings
    if request.method == "POST":
        # SQLite serializes writes. Read the resulting count before releasing the write lock.
        with transaction.atomic():
            sightings.create()
            count = sightings.count()
        if count in MILESTONES:
            request.session["unlocked_badge_threshold"] = count
        return redirect("index")

    count = sightings.count()
    earned_badges = [label for threshold, label in MILESTONES.items() if threshold <= count]
    badges = [
        {"label": label, "threshold": threshold, "remaining": max(0, threshold - count)}
        for threshold, label in MILESTONES.items()
    ]
    unlocked_badge = None
    if request.method == "GET":
        unlocked_threshold = request.session.pop("unlocked_badge_threshold", None)
        unlocked_badge = MILESTONES.get(unlocked_threshold)

    return render(request, "counter/index.html", {
        "count": count,
        "earned_badges": earned_badges,
        "badges": badges,
        "next_badge": next((badge for badge in badges if badge["remaining"]), None),
        "unlocked_badge": unlocked_badge,
    })


@never_cache
@require_POST
def sync_sighting(request):
    if not request.user.is_authenticated:
        return JsonResponse({"error": "sign_in_required"}, status=401)

    if request.content_type != "application/json":
        return JsonResponse({"error": "expected_json"}, status=415)

    try:
        payload = json.loads(request.body)
    except ValueError:
        return JsonResponse({"error": "invalid_json"}, status=400)

    if (
        not isinstance(payload, dict)
        or type(payload.get("account_id")) is not int
        or not isinstance(payload.get("client_id"), str)
        or not isinstance(payload.get("spotted_at"), str)
    ):
        return JsonResponse({"error": "invalid_sighting"}, status=400)

    if payload["account_id"] != request.user.pk:
        return JsonResponse({"error": "account_mismatch"}, status=403)

    try:
        client_id = UUID(payload["client_id"])
        spotted_at = parse_datetime(payload["spotted_at"])
        if spotted_at is None or is_naive(spotted_at):
            raise ValueError("A timestamp with a time zone is required.")
        spotted_at = spotted_at.astimezone(UTC)
    except (ValueError, OverflowError):
        return JsonResponse({"error": "invalid_sighting"}, status=400)

    sightings = request.user.sightings
    try:
        # Write first so SQLite holds the write lock while determining the milestone.
        with transaction.atomic():
            sighting = sightings.create(client_id=client_id, spotted_at=spotted_at)
            count = sightings.count()
    except IntegrityError:
        sighting = sightings.filter(client_id=client_id).first()
        if sighting is None:
            raise
        created = False
    else:
        created = True
        if count in MILESTONES:
            request.session["unlocked_badge_threshold"] = count
    if sighting.spotted_at != spotted_at:
        return JsonResponse({"error": "client_id_conflict"}, status=409)

    return JsonResponse(
        {"id": sighting.pk, "client_id": sighting.client_id, "created": created},
        status=201 if created else 200,
    )


@never_cache
@login_required
@require_safe
def history(request):
    try:
        zone = ZoneInfo(request.GET["tz"])
    except (KeyError, ValueError, ZoneInfoNotFoundError):
        zone = timezone.get_default_timezone()

    today = timezone.localdate(timezone=zone)
    try:
        month = date.fromisoformat(request.GET["month"] + "-01")
        # Leave room to calculate the adjacent month and convert its boundaries.
        if not 2 <= month.year <= 9998:
            raise ValueError("Month is out of range.")
    except (KeyError, ValueError):
        month = today.replace(day=1)

    next_month = (month.replace(day=28) + timedelta(days=4)).replace(day=1)
    previous_month = (month - timedelta(days=1)).replace(day=1)

    # Filter by the month boundaries in local time, then count by local date.
    daily_counts = dict(
        request.user.sightings.filter(
            spotted_at__gte=datetime.combine(month, time.min, tzinfo=zone),
            spotted_at__lt=datetime.combine(next_month, time.min, tzinfo=zone),
        )
        .annotate(day=TruncDate("spotted_at", tzinfo=zone))
        .values("day")
        .annotate(total=Count("pk"))
        .values_list("day", "total")
    )
    weeks = [
        [
            {"date": day, "count": daily_counts.get(day, 0), "is_today": day == today}
            if day.month == month.month else None
            for day in week
        ]
        for week in Calendar().monthdatescalendar(month.year, month.month)
    ]

    return render(request, "counter/history.html", {
        "month": month,
        "previous_month": previous_month.isoformat()[:7] if previous_month.year >= 2 else None,
        "next_month": next_month.isoformat()[:7] if next_month.year <= 9998 else None,
        "zone": zone.key,
        "weeks": weeks,
        "has_sightings": bool(daily_counts),
    })


def service_worker(request):
    return render(
        request,
        "counter/service-worker.js",
        content_type="application/javascript",
    )


def offline(request):
    return render(request, "counter/offline.html")
