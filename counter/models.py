from django.conf import settings
from django.db import models
from django.utils import timezone


class ActiveSightings(models.Manager):
    def get_queryset(self):
        return super().get_queryset().filter(removed=False)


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

    # Keep sync receipts so a delayed phone upload cannot restore an undone count.
    removed = models.BooleanField(default=False)
    original_spotted_at = models.DateTimeField(null=True, editable=False)
    objects = ActiveSightings()
    all_records = models.Manager()

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["owner", "client_id"],
                name="unique_sighting_client_id_per_owner",
            ),
        ]
