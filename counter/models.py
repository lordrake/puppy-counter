from django.db import models

# Creating the Puppy counter table with a count field = 0
class PuppySighting(models.Model):
    # auto_now_add automatically adds the timestamp
    spotted_at = models.DateTimeField(auto_now_add=True)