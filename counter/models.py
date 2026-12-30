from django.conf import settings
from django.db import models


class PuppySighting(models.Model):
    # Sightings recorded before accounts were introduced have no known owner.
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="sightings",
        null=True,
    )
    spotted_at = models.DateTimeField(auto_now_add=True)
