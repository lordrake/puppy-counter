from django.contrib.auth import get_user_model
from django.test import Client, TestCase

from .models import PuppySighting


class PersonalSightingsTests(TestCase):
    def test_signed_out_visitors_cannot_read_or_record_sightings(self):
        self.assertRedirects(self.client.get("/"), "/login/?next=/")
        self.assertRedirects(self.client.get("/history/"), "/login/?next=/history/")
        self.assertRedirects(self.client.post("/"), "/login/?next=/")
        self.assertFalse(PuppySighting.objects.exists())

    def test_sightings_are_scoped_to_the_session_user(self):
        users = get_user_model().objects
        alice = users.create_user(username="alice")
        bob = users.create_user(username="bob")
        legacy_sighting = PuppySighting.objects.create()
        bob_sighting = bob.sightings.create()
        self.client.force_login(alice)

        self.assertEqual(self.client.get("/").context["count"], 0)
        self.assertRedirects(self.client.post("/", {"owner": bob.pk}), "/")
        alice_sighting = alice.sightings.get()
        count = self.client.get("/")
        history = self.client.get("/history/")
        self.assertEqual(count.context["count"], 1)
        self.assertEqual(list(history.context["sightings"]), [alice_sighting])
        for response in (count, history):
            self.assertIn("no-store", response.headers["Cache-Control"])

        self.client.force_login(bob)
        self.assertEqual(self.client.get("/").context["count"], 1)
        self.assertEqual(list(self.client.get("/history/").context["sightings"]), [bob_sighting])
        legacy_sighting.refresh_from_db()
        self.assertIsNone(legacy_sighting.owner)

    def test_signup_logout_and_login_restore_the_same_sightings(self):
        credentials = {"username": "puppyfan", "password": "Maple-Shoes-90-Garden"}
        signup = {
            "username": credentials["username"],
            "password1": credentials["password"],
            "password2": credentials["password"],
        }
        self.assertRedirects(self.client.post("/signup/", signup), "/")
        self.assertRedirects(self.client.post("/"), "/")
        self.assertEqual(self.client.get("/logout/").status_code, 405)
        self.assertRedirects(self.client.post("/logout/"), "/login/")
        self.assertRedirects(self.client.get("/history/"), "/login/?next=/history/")

        self.assertRedirects(
            self.client.post("/login/?next=/history/", credentials), "/history/"
        )
        self.assertEqual(self.client.get("/").context["count"], 1)

    def test_sighting_and_logout_require_csrf_tokens(self):
        client = Client(enforce_csrf_checks=True)
        client.force_login(get_user_model().objects.create_user(username="alice"))

        self.assertEqual(client.post("/").status_code, 403)
        self.assertEqual(client.post("/logout/").status_code, 403)
        self.assertFalse(PuppySighting.objects.exists())
        self.assertEqual(client.get("/history/").status_code, 200)


class MilestoneTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="spotter")
        self.client.force_login(self.user)

    def test_each_badge_is_kept_and_celebrated_once(self):
        milestones = [
            (1, "🐾 First Puppy"),
            (10, "🐶 Puppy Spotter"),
            (50, "🦴 Puppy Enthusiast"),
            (100, "🏅 Puppy Champion"),
            (250, "👑 Puppy Royalty"),
            (500, "🌈 Puppy Legend"),
            (1000, "🏆 Puppy Master"),
        ]
        previous_count = 0
        earned_badges = []
        for threshold, badge in milestones:
            with self.subTest(threshold=threshold):
                self.user.sightings.bulk_create([
                    PuppySighting(owner=self.user)
                    for _ in range(threshold - previous_count - 1)
                ])
                before = self.client.get("/")
                self.assertEqual(before.context["earned_badges"], earned_badges)
                self.assertNotContains(before, "milestone-confetti")

                self.assertRedirects(
                    self.client.post("/"), "/", fetch_redirect_response=False
                )
                self.client.head("/")
                unlocked = self.client.get("/")
                earned_badges.append(badge)
                self.assertEqual(unlocked.context["count"], threshold)
                self.assertEqual(unlocked.context["earned_badges"], earned_badges)
                self.assertContains(unlocked, f"{badge} unlocked!")
                self.assertContains(unlocked, "milestone-confetti")

                refreshed = self.client.get("/")
                self.assertEqual(refreshed.context["earned_badges"], earned_badges)
                self.assertNotContains(refreshed, "milestone-confetti")
                previous_count = threshold

    def test_existing_badges_and_non_milestone_posts_do_not_celebrate(self):
        self.user.sightings.bulk_create([PuppySighting(owner=self.user) for _ in range(10)])
        self.assertNotContains(self.client.get("/"), "milestone-confetti")

        response = self.client.post("/", follow=True)
        self.assertEqual(response.context["count"], 11)
        self.assertEqual(response.context["earned_badges"], ["🐾 First Puppy", "🐶 Puppy Spotter"])
        self.assertNotContains(response, "milestone-confetti")
