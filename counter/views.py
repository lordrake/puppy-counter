from django.shortcuts import render, redirect
from .models import PuppySighting

def index(request):
    # If Form is submitted, increase count and persist in sqlite
    if request.method == "POST":
        PuppySighting.objects.create()
        return redirect("index")

        # retrieve counter number 1 or creates it if it doesn't exist.
    count = PuppySighting.objects.count()

    return render(request, "counter/index.html", {"count": count})

def history(request):
    sightings = PuppySighting.objects.order_by("-spotted_at")

    return render(request, "counter/history.html", {"sightings": sightings})

def service_worker(request):
    return render(
        request,
        "counter/service-worker.js",
        content_type="application/javascript",
    )

def offline(request):
    return render(request, "counter/offline.html")