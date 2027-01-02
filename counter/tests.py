from datetime import datetime

from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from django.test import Client, TestCase
from django.urls import reverse

from .models import PuppySighting


class SightingSyncTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="offline-spotter")
        self.url = reverse("sync-sighting")
        self.payload = {
            "account_id": self.user.pk,
            "client_id": "344704a5-297d-4c48-bdac-016ac46d717e",
            "spotted_at": "2026-01-19T14:05:00+11:00",
        }
        self.client.force_login(self.user)

    def test_retry_acknowledges_original_row_and_time(self):
        first = self.client.post(self.url, self.payload, content_type="application/json")
        retry = self.client.post(self.url, self.payload, content_type="application/json")

        self.assertEqual(first.status_code, 201)
        self.assertEqual(retry.status_code, 200)
        self.assertTrue(first.json()["created"])
        self.assertFalse(retry.json()["created"])
        self.assertEqual(first.json()["id"], retry.json()["id"])
        self.assertEqual(retry.json()["client_id"], self.payload["client_id"])
        sighting = self.user.sightings.get()
        self.assertEqual(sighting.spotted_at, datetime.fromisoformat(self.payload["spotted_at"]))
        counter = self.client.get("/")
        self.assertEqual(counter.context["count"], 1)
        self.assertContains(counter, "First Puppy unlocked!")
        self.client.post(self.url, self.payload, content_type="application/json")
        self.assertNotContains(self.client.get("/"), "First Puppy unlocked!")

        changed = {**self.payload, "spotted_at": "2026-01-19T14:06:00+11:00"}
        self.assertEqual(
            self.client.post(self.url, changed, content_type="application/json").status_code,
            409,
        )
        self.assertEqual(self.user.sightings.get().spotted_at, sighting.spotted_at)

    def test_database_enforces_uniqueness_per_account(self):
        client_id = self.payload["client_id"]
        self.user.sightings.create(client_id=client_id)
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.user.sightings.create(client_id=client_id)

        other = get_user_model().objects.create_user(username="other-spotter")
        other.sightings.create(client_id=client_id)
        self.assertEqual(PuppySighting.objects.filter(client_id=client_id).count(), 2)

    def test_another_account_cannot_submit_queued_sighting(self):
        other = get_user_model().objects.create_user(username="other-spotter")
        self.client.force_login(other)
        response = self.client.post(self.url, self.payload, content_type="application/json")
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"], "account_mismatch")
        self.assertFalse(PuppySighting.objects.exists())

    def test_signed_out_and_invalid_requests_do_not_record_sightings(self):
        invalid = {**self.payload, "spotted_at": "2026-01-19T14:05:00"}
        self.assertEqual(
            self.client.post(self.url, invalid, content_type="application/json").status_code,
            400,
        )
        self.client.logout()
        self.assertEqual(
            self.client.post(self.url, self.payload, content_type="application/json").status_code,
            401,
        )
        self.assertFalse(PuppySighting.objects.exists())

    def test_session_authenticated_sync_requires_csrf(self):
        client = Client(enforce_csrf_checks=True)
        client.force_login(self.user)
        self.assertEqual(
            client.post(self.url, self.payload, content_type="application/json").status_code,
            403,
        )

        client.get("/")
        response = client.post(
            self.url,
            self.payload,
            content_type="application/json",
            headers={"X-CSRFToken": client.cookies["csrftoken"].value},
        )
        self.assertEqual(response.status_code, 201)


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
        bob.sightings.create()
        self.client.force_login(alice)

        self.assertEqual(self.client.get("/").context["count"], 0)
        self.assertRedirects(self.client.post("/", {"owner": bob.pk}), "/")
        count = self.client.get("/")
        history = self.client.get("/history/")
        self.assertEqual(count.context["count"], 1)
        self.assertEqual(
            sum(day["count"] for week in history.context["weeks"] for day in week if day),
            1,
        )
        for response in (count, history):
            self.assertIn("no-store", response.headers["Cache-Control"])

        self.client.force_login(bob)
        self.assertEqual(self.client.get("/").context["count"], 1)
        bob_calendar = self.client.get("/history/").context["weeks"]
        self.assertEqual(sum(day["count"] for week in bob_calendar for day in week if day), 1)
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


class HistoryCalendarTests(TestCase):
    def test_calendar_groups_sightings_by_device_date_within_the_month(self):
        user = get_user_model().objects.create_user(username="spotter")
        other_user = get_user_model().objects.create_user(username="another-spotter")
        for timestamp in (
            "2026-05-31T13:59:59+00:00",  # May 31 in Sydney
            "2026-05-31T14:00:00+00:00",  # June 1 in Sydney
            "2026-06-01T04:30:00+00:00",  # June 1 in Sydney
            "2026-06-30T14:00:00+00:00",  # July 1 in Sydney
        ):
            user.sightings.create(spotted_at=datetime.fromisoformat(timestamp))
        other_user.sightings.create(spotted_at=datetime.fromisoformat("2026-06-01T04:30:00+00:00"))
        self.client.force_login(user)

        response = self.client.get("/history/", {"month": "2026-06", "tz": "Australia/Sydney"})
        counts = {
            day["date"].isoformat(): day["count"]
            for week in response.context["weeks"]
            for day in week
            if day and day["count"]
        }
        self.assertEqual(counts, {"2026-06-01": 2})
        self.assertContains(response, "June 2026")
        self.assertContains(response, "🐶")

    def test_history_summary_uses_active_local_dates_across_new_year(self):
        user = get_user_model().objects.create_user(username="spotter")
        self.client.force_login(user)
        for stamp in ("2026-12-31T22:59Z", "2026-12-31T23:00Z",
                      "2027-01-01T22:59Z", "2027-01-01T23:00Z"):
            user.sightings.create(spotted_at=datetime.fromisoformat(stamp))
        user.sightings.create(spotted_at=datetime.fromisoformat("2027-01-02T10:00Z"), removed=True)
        response = self.client.get("/history/", {"month": "2027-01", "tz": "Europe/Rome"})
        self.assertEqual(response.context["month_total"], 3)
        self.assertEqual(response.context["active_days"], 2)
        self.assertEqual(response.context["daily_peak"], 2)
        self.assertEqual([(day.day, n) for day, n in response.context["sighting_days"]], [(2, 1), (1, 2)])
        self.assertContains(response, "/history/2027-01-01/?tz=Europe/Rome", count=2)

    def test_navigation_crosses_the_year_and_renders_an_empty_month(self):
        user = get_user_model().objects.create_user(username="spotter")
        self.client.force_login(user)

        response = self.client.get("/history/", {"month": "2026-12", "tz": "UTC"})
        self.assertEqual(response.context["previous_month"], "2026-11")
        self.assertEqual(response.context["next_month"], "2027-01")
        self.assertContains(response, "No sightings this month.")


class MilestoneTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="spotter")
        self.client.force_login(self.user)

    def test_badge_collection_tracks_first_unlock_and_undo(self):
        url = reverse("badges")
        empty = self.client.get(url)
        self.assertContains(empty, "0 of 7 earned")
        self.assertContains(empty, "1 more sighting to")
        self.assertContains(empty, ">Locked<", count=7)
        self.client.post("/")
        earned = self.client.get(url)
        self.assertContains(earned, "1 of 7 earned")
        self.assertContains(earned, "<h2>First Puppy</h2>")
        self.assertContains(earned, 'max="10" value="1"')
        self.assertContains(earned, "50 sightings · 49 to go")
        self.client.post("/", {"undo_id": self.user.sightings.get().pk})
        self.assertContains(self.client.get(url), "0 of 7 earned")

    def test_completed_collection_has_no_pending_goal(self):
        PuppySighting.objects.bulk_create([PuppySighting(owner=self.user) for _ in range(1001)])
        for page in (reverse("badges"), reverse("index")):
            response = self.client.get(page)
            self.assertContains(response, "All 7 badges earned!")
            self.assertNotContains(response, "<progress")
            self.assertEqual(response.context["featured"]["name"], "Puppy Master")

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


class SightingCorrectionTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="editor")
        self.client.force_login(self.user)
        self.day = "/history/2026-03-29/?tz=Europe/Rome"
        self.payload = {
            "account_id": self.user.pk,
            "client_id": "344704a5-297d-4c48-bdac-016ac46d717e",
            "spotted_at": "2026-03-28T23:15:00Z",
        }

    def sync(self, **changes):
        return self.client.post(reverse("sync-sighting"), self.payload | changes,
                                content_type="application/json")

    def test_delayed_upload_after_undo_stays_removed(self):
        self.assertEqual(self.sync(operation="undo").status_code, 200)
        self.assertEqual(self.sync().status_code, 200)
        self.assertFalse(self.user.sightings.exists())

    def test_day_edits_and_retries(self):
        response = self.client.get(self.day)
        add = {"action": "add", "add_id": str(response.context["add_id"])}
        self.client.post(self.day, add)
        self.client.post(self.day, add)
        self.assertEqual(self.user.sightings.count(), 1)
        self.sync()
        row = self.user.sightings.get(client_id=self.payload["client_id"])
        self.assertContains(self.client.get(self.day), "00:15")
        moved = self.client.post(self.day, {"action": "move", "id": row.pk, "destination": "2026-04-01"})
        self.assertContains(self.client.get(moved.url), "00:15")
        self.assertEqual(self.sync().status_code, 200)
        self.client.post(moved.url, {"action": "remove", "id": row.pk})
        self.assertEqual(self.sync().status_code, 200)
        self.assertEqual(self.user.sightings.count(), 1)

    def test_undo_targets_rendered_row_and_respects_ownership(self):
        first = self.user.sightings.create()
        second = self.user.sightings.create()
        other = get_user_model().objects.create_user(username="other").sightings.create()
        for row in [first, first, other]:
            self.client.post("/", {"undo_id": row.pk})
        self.assertEqual(list(self.user.sightings.all()), [second])
        self.assertTrue(PuppySighting.objects.filter(pk=other.pk).exists())
