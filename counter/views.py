import json
from calendar import Calendar
from datetime import UTC, date, datetime, time, timedelta
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from django.contrib import messages
from django.contrib.auth import login
from django.contrib.auth.decorators import login_required
from django.contrib.auth.forms import UserCreationForm
from django.db import IntegrityError, transaction
from django.db.models import Count
from django.db.models.functions import TruncDate
from django.http import Http404, HttpResponseBadRequest, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse

from .models import PuppySighting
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


def badge_progress(count):
    badges = [
        {
            "label": label, "icon": label.split(" ", 1)[0], "name": label.split(" ", 1)[1],
            "threshold": threshold, "remaining": max(0, threshold - count),
        }
        for threshold, label in MILESTONES.items()
    ]
    earned = [badge["label"] for badge in badges if not badge["remaining"]]
    return {
        "count": count,
        "badges": badges,
        "featured": badges[len(earned) - 1] if earned else None,
        "earned_badges": earned,
        "current_badge": earned[-1] if earned else None,
        "next_badge": next((badge for badge in badges if badge["remaining"]), None),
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
            if "undo_id" in request.POST:
                row_id = request.POST["undo_id"]
                if not row_id.isascii() or not row_id.isdigit() or len(row_id) > 18:
                    return HttpResponseBadRequest("Invalid sighting.")
                sightings.filter(pk=row_id).update(removed=True)
                return redirect("index")
            sightings.create(client_id=uuid4())
            count = sightings.count()
        if count in MILESTONES:
            request.session["unlocked_badge_threshold"] = count
        return redirect("index")

    count = sightings.count()
    unlocked_badge = None
    if request.method == "GET":
        unlocked_threshold = request.session.pop("unlocked_badge_threshold", None)
        if unlocked_threshold in MILESTONES and unlocked_threshold <= count:
            unlocked_badge = MILESTONES[unlocked_threshold]

    return render(request, "counter/index.html", {
        **badge_progress(count),
        # The browser determines local midnight, including after a DST change.
        "recent_sightings": list(sightings.filter(
            spotted_at__gte=timezone.now() - timedelta(days=2)
        ).values("pk", "client_id", "spotted_at")),
        "last_sighting": sightings.order_by("-pk").first(),
        "unlocked_badge": unlocked_badge,
    })


@never_cache
@login_required
@require_safe
def profile(request):
    return render(request, "counter/profile.html")


@never_cache
@login_required
@require_safe
def badges(request):
    return render(request, "counter/badges.html", badge_progress(request.user.sightings.count()))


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
    receipts = PuppySighting.all_records.filter(owner=request.user)
    if payload.get("operation") == "undo":
        PuppySighting.all_records.update_or_create(
            owner=request.user, client_id=client_id, defaults={"removed": True},
            create_defaults={"removed": True, "spotted_at": spotted_at},
        )
        return JsonResponse({"client_id": client_id})
    try:
        # Write first so SQLite holds the write lock while determining the milestone.
        with transaction.atomic():
            sighting = sightings.create(client_id=client_id, spotted_at=spotted_at)
            count = sightings.count()
    except IntegrityError:
        sighting = receipts.filter(client_id=client_id).first()
        if sighting is None:
            raise
        created = False
    else:
        created = True
        if count in MILESTONES:
            request.session["unlocked_badge_threshold"] = count
    if not sighting.removed and (sighting.original_spotted_at or sighting.spotted_at) != spotted_at:
        return JsonResponse({"error": "client_id_conflict"}, status=409)

    return JsonResponse(
        {"id": sighting.pk, "client_id": sighting.client_id, "created": created},
        status=201 if created else 200,
    )


def calendar_zone(request):
    try:
        return ZoneInfo(request.GET["tz"])
    except (KeyError, ValueError, ZoneInfoNotFoundError):
        return timezone.get_default_timezone()


def calendar_date(value):
    day = date.fromisoformat(value)
    if not 2 <= day.year <= 9998:
        raise ValueError
    return day


@never_cache
@login_required
@require_http_methods(["GET", "HEAD", "POST"])
def sighting_day(request, day):
    try:
        day = calendar_date(day)
    except ValueError:
        raise Http404
    zone = calendar_zone(request)
    start = datetime.combine(day, time.min, tzinfo=zone)
    rows = request.user.sightings.filter(spotted_at__gte=start, spotted_at__lt=start + timedelta(days=1))
    if request.method == "POST":
        action = request.POST.get("action")
        if action == "add":
            try:
                client_id = UUID(request.POST.get("add_id", ""))
            except ValueError:
                return HttpResponseBadRequest("Invalid sighting identifier.")
            _, created = PuppySighting.all_records.get_or_create(
                owner=request.user, client_id=client_id,
                defaults={"spotted_at": datetime.combine(day, time(12), tzinfo=zone)},
            )
            if created:
                messages.success(request, "Sighting added at noon.")
        elif action in ("move", "remove"):
            row_id = request.POST.get("id", "")
            if not row_id.isascii() or not row_id.isdigit() or len(row_id) > 18:
                return HttpResponseBadRequest("Invalid sighting.")
            row = get_object_or_404(rows, pk=row_id)
            current = rows.filter(pk=row.pk, spotted_at=row.spotted_at)
            if action == "remove":
                changed = current.update(removed=True)
            else:
                try:
                    day = calendar_date(request.POST.get("destination", ""))
                except ValueError:
                    return HttpResponseBadRequest("Choose a valid destination date.")
                local = row.spotted_at.astimezone(zone)
                changed = current.update(
                    original_spotted_at=row.original_spotted_at or row.spotted_at,
                    spotted_at=datetime.combine(day, local.timetz()),
                )
            if changed:
                messages.success(request, "Sighting removed." if action == "remove" else "Sighting moved.")
            else:
                messages.warning(request, "This sighting changed elsewhere. Check the calendar.")
        else:
            return HttpResponseBadRequest("Unknown calendar action.")
        return redirect(reverse("sighting-day", args=[day.isoformat()], query={"tz": zone.key}))

    return render(request, "counter/day.html", {
        "day": day, "zone": zone.key, "rows": rows.order_by("spotted_at", "pk"), "add_id": uuid4(),
    })


@never_cache
@login_required
@require_safe
def history(request):
    zone = calendar_zone(request)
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
        "current_month": today.replace(day=1),
        "month_total": sum(daily_counts.values()),
        "active_days": len(daily_counts),
        "daily_peak": max(daily_counts.values(), default=0),
        "sighting_days": sorted(daily_counts.items(), reverse=True),
    })


def service_worker(request):
    return render(
        request,
        "counter/service-worker.js",
        content_type="application/javascript",
    )


def offline(request):
    return render(request, "counter/offline.html")
