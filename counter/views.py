from django.contrib.auth import login
from django.contrib.auth.decorators import login_required
from django.contrib.auth.forms import UserCreationForm
from django.db import transaction
from django.shortcuts import redirect, render
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods, require_safe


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
    unlocked_badge = None
    if request.method == "GET":
        unlocked_threshold = request.session.pop("unlocked_badge_threshold", None)
        unlocked_badge = MILESTONES.get(unlocked_threshold)

    return render(request, "counter/index.html", {
        "count": count,
        "earned_badges": earned_badges,
        "unlocked_badge": unlocked_badge,
    })


@never_cache
@login_required
@require_safe
def history(request):
    sightings = request.user.sightings.order_by("-spotted_at")

    return render(request, "counter/history.html", {"sightings": sightings})


def service_worker(request):
    return render(
        request,
        "counter/service-worker.js",
        content_type="application/javascript",
    )


def offline(request):
    return render(request, "counter/offline.html")
