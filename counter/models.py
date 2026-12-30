from django.conf import settings
from django.db import models
from django.utils import timezone


class PuppySighting(models.Model):
    # Sightings recorded before accounts were introduced have no known owner.
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="sightings",
        null=True,
    )
    client_id = models.UUIDField(null=True, editable=False)
    spotted_at = models.DateTimeField(default=timezone.now)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["owner", "client_id"],
                name="unique_sighting_client_id_per_owner",
            ),
        ]
