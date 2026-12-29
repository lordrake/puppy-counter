from django.shortcuts import render, redirect
from .models import PuppyCounter

def index(request):
    # retrieve counter number 1 or creates it if it doesn't exist.
    counter, created = PuppyCounter.objects.get_or_create(pk=1)

    # If Form is submitted, increase count and persist in sqlite
    if request.method == "POST":
        counter.count += 1
        counter.save()
        return redirect("index")

    return render(request, "counter/index.html", {"counter": counter})