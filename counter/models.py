from django.db import models

# Creating the Puppy counter table with a count field = 0
class PuppyCounter(models.Model):
    count = models.PositiveIntegerField(default=0)
