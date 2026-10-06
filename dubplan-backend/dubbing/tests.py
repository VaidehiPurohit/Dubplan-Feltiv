from django.test import TestCase
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIRequestFactory, force_authenticate
from internal.models import Language
from dubbing.models import Series, SeriesDubLanguage, Episode, JobEpisodeMap
from dubbing.serializers import SeriesSerializer
from dubbing.views import SeriesViewSet
from core.models import ProjectHeader, JobHeader, ProductGroup

class SeriesCRUDAndWorkflowTestCase(TestCase):
    def setUp(self):
        # Retrieve or create languages safely to prevent unique constraint failures from data migrations
        self.en, _ = Language.objects.get_or_create(lang_code="en", defaults={"language": "English", "status": 1})
        self.es, _ = Language.objects.get_or_create(lang_code="es", defaults={"language": "Spanish", "status": 1})
        self.fr, _ = Language.objects.get_or_create(lang_code="fr", defaults={"language": "French", "status": 1})

        # Create basic product group (required by ProjectHeader)
        self.pg = ProductGroup.objects.create(code="DB", name="Dubbing", status=1)

    def test_series_model_fields(self):
        # Verify custom fields description and poster exist and function
        poster_file = SimpleUploadedFile(
            "poster.png", b"file_content", content_type="image/png"
        )
        series = Series.objects.create(
            name="Stranger Things",
            description="A sci-fi series set in the 1980s.",
            type="series",
            source_language=self.en,
            genre="Sci-Fi",
            base_currency="USD",
            poster=poster_file,
            status=1
        )
        self.assertEqual(series.name, "Stranger Things")
        self.assertEqual(series.description, "A sci-fi series set in the 1980s.")
        self.assertEqual(series.genre, "Sci-Fi")
        self.assertEqual(series.base_currency, "USD")
        self.assertTrue(bool(series.poster))
        self.assertIn("poster", series.poster.name)
        self.assertTrue(series.poster.name.endswith(".png"))

    def test_series_serializer_atomic_dub_languages(self):
        # Verify SeriesSerializer automatically creates SeriesDubLanguage models when dub_language_ids are supplied
        data = {
            "name": "House of the Dragon",
            "description": "Epic fantasy series.",
            "type": "series",
            "source_language": str(self.en.id),
            "genre": "Fantasy",
            "base_currency": "EUR",
            "dub_language_ids": [str(self.es.id), str(self.fr.id)]
        }
        serializer = SeriesSerializer(data=data)
        self.assertTrue(serializer.is_valid(), serializer.errors)
        series = serializer.save()

        # Check fields
        self.assertEqual(series.name, "House of the Dragon")
        
        # Verify dub languages were atomically created
        dub_langs = SeriesDubLanguage.objects.filter(series=series)
        self.assertEqual(dub_langs.count(), 2)
        lang_ids = set(dl.language.id for dl in dub_langs)
        self.assertIn(self.es.id, lang_ids)
        self.assertIn(self.fr.id, lang_ids)

    def test_series_serializer_update_atomic_dub_languages(self):
        # Create initial series with English -> Spanish
        series = Series.objects.create(
            name="House of the Dragon",
            source_language=self.en,
            status=1
        )
        dl_es = SeriesDubLanguage.objects.create(series=series, language=self.es)

        # Update to English -> French (remove Spanish, add French)
        data = {
            "name": "House of the Dragon updated",
            "dub_language_ids": [str(self.fr.id)]
        }
        serializer = SeriesSerializer(series, data=data, partial=True)
        self.assertTrue(serializer.is_valid(), serializer.errors)
        series = serializer.save()

        # Verify spanish was deleted and french is now present
        self.assertEqual(SeriesDubLanguage.objects.filter(series=series).count(), 1)
        self.assertEqual(SeriesDubLanguage.objects.filter(series=series, language=self.fr).count(), 1)
        self.assertEqual(SeriesDubLanguage.objects.filter(series=series, language=self.es).count(), 0)

    def test_project_count(self):
        # Create series, episode, project header, job header, job episode map
        series = Series.objects.create(name="Narcos", source_language=self.en, status=1)
        dl_es = SeriesDubLanguage.objects.create(series=series, language=self.es)
        episode = Episode.objects.create(series=series, episode_number=1, title="Pilot", status=1)

        # Create job episode map
        ph = ProjectHeader.objects.create(name="Proj Narcos", code="P_NARCOS", product_group=self.pg)
        jh = JobHeader.objects.create(name="Job Narcos Ep 1 ES", code="J_NARCOS_1_ES", project=ph)
        jem = JobEpisodeMap.objects.create(job=jh, episode=episode, dub_language=dl_es)

        # Serialize
        serializer = SeriesSerializer(series)
        self.assertEqual(serializer.data["episode_count"], 1)
        self.assertEqual(serializer.data["project_count"], 1)

    def test_series_deletion_cascades_to_project_header(self):
        from account.models import EntityMaster, UserRoleMap
        feltiv, _ = EntityMaster.objects.get_or_create(code="FELTIV", defaults={"name": "Feltiv", "status": "active"})

        # Create series, episode, project header, job header, job episode map
        series = Series.objects.create(name="Narcos Deletion Test", source_language=self.en, status=1, entity=feltiv)
        dl_es = SeriesDubLanguage.objects.create(series=series, language=self.es)
        episode = Episode.objects.create(series=series, episode_number=1, title="Pilot", status=1)

        # Create job episode map
        ph = ProjectHeader.objects.create(name="Proj Narcos Test", code="P_NARCOS_TEST", product_group=self.pg, entity=feltiv)
        series.project = ph
        series.save()

        jh = JobHeader.objects.create(name="Job Narcos Test ES", code="J_NARCOS_TEST_ES", project=ph, entity=feltiv)
        jem = JobEpisodeMap.objects.create(job=jh, episode=episode, dub_language=dl_es)

        # Confirm all exist initially
        self.assertEqual(Series.objects.filter(pk=series.id).count(), 1)
        self.assertEqual(ProjectHeader.objects.filter(pk=ph.id).count(), 1)
        self.assertEqual(JobHeader.objects.filter(pk=jh.id).count(), 1)
        self.assertEqual(JobEpisodeMap.objects.filter(pk=jem.id).count(), 1)

        # Perform deletion via the viewset to verify perform_destroy behaves correctly
        factory = APIRequestFactory()
        request = factory.delete(f"/api/v1/dubbing/series/{series.id}/")
        
        # We need an admin user for authentication since SeriesViewSet uses SecuredModelViewSet
        from django.contrib.auth import get_user_model
        from internal.models import RoleType
        User = get_user_model()
        admin_role, _ = RoleType.objects.get_or_create(code="admin", defaults={"name": "Admin", "status": 1})
        admin_user = User.objects.create_user(
            email="admin_del_test@dubplan.local",
            password="password123",
            entity=feltiv,
            status="active"
        )
        UserRoleMap.objects.create(user=admin_user, entity=feltiv, role_type=admin_role)

        force_authenticate(request, user=admin_user)
        view = SeriesViewSet.as_view({"delete": "destroy"})
        response = view(request, pk=series.id)
        
        self.assertEqual(response.status_code, 204)

        # Verify that ALL related records are deleted, leaving absolutely zero orphans
        self.assertEqual(Series.objects.filter(pk=series.id).count(), 0)
        self.assertEqual(ProjectHeader.objects.filter(pk=ph.id).count(), 0)
        self.assertEqual(JobHeader.objects.filter(pk=jh.id).count(), 0)
        self.assertEqual(JobEpisodeMap.objects.filter(pk=jem.id).count(), 0)


class SchedulingCostCalculationTestCase(TestCase):
    def setUp(self):
        from internal.models import Language
        from core.models import ProductGroup, ProjectHeader, JobHeader
        from dubbing.models import Studio, StudioRoom, Actor

        # Create basic setup
        self.en, _ = Language.objects.get_or_create(lang_code="en", defaults={"language": "English", "status": 1})
        self.pg = ProductGroup.objects.create(code="DB_COST", name="Dubbing Cost Group", status=1)
        self.ph = ProjectHeader.objects.create(name="Cost Calculation Proj", code="P_COST", product_group=self.pg)
        self.job = JobHeader.objects.create(name="Cost Calculation Job", code="J_COST", project=self.ph)
        
        # Create studio and studio room
        self.studio = Studio.objects.create(name="Super Dubbing Studio", status=1)
        self.room = StudioRoom.objects.create(studio=self.studio, room_name="Recording Room A", hourly_cost=1500.00, status=1)
        
        # Create Actor with cost_per_hour
        self.actor = Actor.objects.create(name="John Doe", cost_per_hour=1200.00, status="active")

    def test_schedule_session_cost_calculation(self):
        import datetime as dt
        from dubbing.services.scheduling import schedule_session
        from dubbing.models import JobCasting

        # Scenario 1: Calculate with Actor fallback rate (actor.cost_per_hour = 1200, room.hourly_cost = 1500)
        # Session Duration: 10:00 AM to 2:00 PM (4.0 hours)
        # Expected:
        # Studio Cost = 1500 * 4 = 6000
        # Actor Cost = 1200 * 4 = 4800
        # Total Cost = 10800
        booking_date = dt.date(2026, 8, 12)
        start_time = dt.time(10, 0, 0)
        end_time = dt.time(14, 0, 0)

        booking, session = schedule_session(
            room=self.room,
            job=self.job,
            booking_date=booking_date,
            start_time=start_time,
            end_time=end_time,
            actor=self.actor,
            character=None
        )

        self.assertEqual(booking.duration_hours, 4.0)
        self.assertEqual(float(booking.total_cost), 10800.00)

        # Scenario 2: Calculate with explicit JobCasting project_rate (project_rate = 2000)
        # Let's create a character first
        from core.models import JobAsset
        from dubbing.models import Character

        asset = JobAsset.objects.create(
            project=self.ph,
            job=self.job
        )
        character = Character.objects.create(
            job_asset=asset,
            name="Hero",
            dialogue_count=100  # Dialogue count should not be multiplied!
        )

        casting = JobCasting.objects.create(
            job=self.job,
            actor=self.actor,
            character=character,
            negotiated_rate=2000.00,
            status="assigned"
        )

        # Session Duration: 10:00 AM to 12:00 PM (2.0 hours)
        # Expected:
        # Studio Cost = 1500 * 2 = 3000
        # Actor Cost = 2000 * 2 = 4000
        # Total Cost = 7000 (Dialogue count is NOT multiplied into booking cost!)
        booking_2, session_2 = schedule_session(
            room=self.room,
            job=self.job,
            booking_date=booking_date,
            start_time=start_time,
            end_time=dt.time(12, 0, 0),
            actor=self.actor,
            character=character
        )

        self.assertEqual(booking_2.duration_hours, 2.0)
        self.assertEqual(float(booking_2.total_cost), 7000.00)


class ContinuityHardenTestCase(TestCase):
    def setUp(self):
        from internal.models import Language
        from core.models import ProductGroup, ProjectHeader, JobHeader, JobAsset
        from dubbing.models import Series, SeriesDubLanguage, Episode, JobEpisodeMap, Actor

        # Set up base data
        self.en, _ = Language.objects.get_or_create(lang_code="en", defaults={"language": "English", "status": 1})
        self.pg = ProductGroup.objects.create(code="DB_CONT", name="Dubbing Continuity Group", status=1)
        
        self.series = Series.objects.create(name="Breaking Bad", source_language=self.en, status=1)
        self.dub_lang = SeriesDubLanguage.objects.create(series=self.series, language=self.en)

        self.ep1 = Episode.objects.create(series=self.series, episode_number=1, title="Ep 1", status=1)
        self.ep2 = Episode.objects.create(series=self.series, episode_number=2, title="Ep 2", status=1)

        # Job 1 (Episode 1)
        self.ph1 = ProjectHeader.objects.create(name="Proj Ep 1", code="P_EP1", product_group=self.pg)
        self.job1 = JobHeader.objects.create(name="Job Ep 1", code="J_EP1", project=self.ph1)
        self.jem1 = JobEpisodeMap.objects.create(job=self.job1, episode=self.ep1, dub_language=self.dub_lang)
        self.asset1 = JobAsset.objects.create(project=self.ph1, job=self.job1)

        # Job 2 (Episode 2)
        self.ph2 = ProjectHeader.objects.create(name="Proj Ep 2", code="P_EP2", product_group=self.pg)
        self.job2 = JobHeader.objects.create(name="Job Ep 2", code="J_EP2", project=self.ph2)
        self.jem2 = JobEpisodeMap.objects.create(job=self.job2, episode=self.ep2, dub_language=self.dub_lang)
        self.asset2 = JobAsset.objects.create(project=self.ph2, job=self.job2)

        # Actors
        self.actor1 = Actor.objects.create(name="Bryan Cranston", cost_per_hour=1500.00, status="active")
        self.actor2 = Actor.objects.create(name="Aaron Paul", cost_per_hour=1200.00, status="active")

    def test_aggregate_metric_inflation_on_reparse(self):
        from dubbing.models import Character
        from dubbing.services.continuity import match_characters
        from dubbing.services.materialize import materialize_script

        # 1. Parse Ep 1 with Character Walt
        result_ep1 = {
            "characters": [{"name": "Walt", "gender": "male", "age_range": "adult", "importance": "main"}],
            "dialogues": [
                {"character_name": "Walt", "text": "I am the one who knocks."},
                {"character_name": "Walt", "text": "Say my name."}
            ]
        }

        chars1 = materialize_script(self.asset1, result_ep1)
        matched1 = match_characters(self.asset1, chars1)

        self.assertEqual(len(matched1), 1)
        master = matched1[0].master_character
        self.assertEqual(master.canonical_name, "Walt")
        self.assertEqual(master.total_dialogue_count, 2)
        self.assertEqual(master.total_word_count, 9)

        # 2. Parse Ep 2 with character Walt
        result_ep2 = {
            "characters": [{"name": "Walt", "gender": "male", "age_range": "adult", "importance": "main"}],
            "dialogues": [
                {"character_name": "Walt", "text": "We are done when I say we are done."}
            ]
        }

        chars2 = materialize_script(self.asset2, result_ep2)
        matched2 = match_characters(self.asset2, chars2)

        master.refresh_from_db()
        self.assertEqual(master.total_dialogue_count, 3)
        self.assertEqual(master.total_word_count, 18)

        # 3. RE-PARSE Ep 2 again (simulate re-upload)
        # Idempotence test: old Ep2 chars will be deleted and recreated, but the totals should NOT inflate!
        chars2_reparsed = materialize_script(self.asset2, result_ep2)
        matched2_reparsed = match_characters(self.asset2, chars2_reparsed)

        master.refresh_from_db()
        self.assertEqual(master.total_dialogue_count, 3)
        self.assertEqual(master.total_word_count, 18)

    def test_concurrent_registry_lookups(self):
        from unittest.mock import patch
        from django.db import IntegrityError
        from dubbing.models import LanguageMasterCharacter, Character
        from dubbing.services.continuity import match_characters

        # Pre-create Jesse, simulating another thread successfully committing Jesse first
        existing_jesse = LanguageMasterCharacter.objects.create(
            series_dub_language=self.dub_lang,
            normalized_name="JESSE",
            canonical_name="Jesse"
        )

        char_a = Character.objects.create(job_asset=self.asset1, name="Jesse", dialogue_count=10)

        # Mock the create method to raise IntegrityError, simulating a concurrent race
        with patch.object(LanguageMasterCharacter.objects, "create", side_effect=IntegrityError("mock unique constraint violation")):
            # This call will hit the IntegrityError on create, catch it, and fall back to retrieving the existing Jesse record
            matched = match_characters(self.asset1, [char_a])
            self.assertEqual(len(matched), 1)
            self.assertEqual(matched[0].master_character, existing_jesse)

        # Verify that Jesse was created exactly once
        jesses = LanguageMasterCharacter.objects.filter(series_dub_language=self.dub_lang, normalized_name="JESSE")
        self.assertEqual(jesses.count(), 1)

    def test_actor_history_consistency_on_merge(self):
        from dubbing.models import Character, LanguageMasterCharacter, LanguageCharacterActorHistory
        from dubbing.services.continuity import match_characters, merge_master_characters
        from dubbing.services.casting import assign_casting

        # Create two master characters: Walt and Walter
        char_walt = Character.objects.create(job_asset=self.asset1, name="Walt")
        char_walter = Character.objects.create(job_asset=self.asset2, name="Walter")

        match_characters(self.asset1, [char_walt])
        match_characters(self.asset2, [char_walter])

        master_walt = char_walt.master_character
        master_walter = char_walter.master_character

        # Assign Actor 1 (Bryan Cranston) to Walt
        assign_casting(self.job1, char_walt, self.actor1)

        # Assign Actor 2 (Aaron Paul) to Walter
        assign_casting(self.job2, char_walter, self.actor2)

        # Verify both have an active history
        self.assertEqual(LanguageCharacterActorHistory.objects.filter(master_character=master_walt, is_current=True).count(), 1)
        self.assertEqual(LanguageCharacterActorHistory.objects.filter(master_character=master_walter, is_current=True).count(), 1)

        # Merge Walter into Walt
        merged_master = merge_master_characters(keep=master_walt, discard=master_walter)

        # Verify that merged_master has EXACTLY ONE active history
        active_histories = LanguageCharacterActorHistory.objects.filter(master_character=merged_master, is_current=True)
        self.assertEqual(active_histories.count(), 1)
        self.assertEqual(active_histories.first().actor, self.actor1)

        # The other history (actor2) should be retired (is_current=False)
        all_histories = LanguageCharacterActorHistory.objects.filter(master_character=merged_master)
        self.assertEqual(all_histories.count(), 2)
        inactive_histories = all_histories.filter(is_current=False)
        self.assertEqual(inactive_histories.count(), 1)
        self.assertEqual(inactive_histories.first().actor, self.actor2)

    def test_episode_casting_isolation(self):
        from dubbing.models import Character, JobCasting
        from dubbing.services.continuity import match_characters
        from dubbing.services.casting import assign_casting, auto_inherit_casting

        char_ep1 = Character.objects.create(job_asset=self.asset1, name="Walt")
        char_ep2 = Character.objects.create(job_asset=self.asset2, name="Walt")

        match_characters(self.asset1, [char_ep1])
        match_characters(self.asset2, [char_ep2])

        # Assign Actor 1 to Ep 1
        assign_casting(self.job1, char_ep1, self.actor1)

        # Auto-casting on Ep 2 should inherit Actor 1
        res = auto_inherit_casting(self.job2)
        self.assertEqual(res["auto_cast_count"], 1)

        # Check Ep 2 has Actor 1 assigned
        jc_ep2 = JobCasting.objects.get(job=self.job2, character=char_ep2)
        self.assertEqual(jc_ep2.actor, self.actor1)

        # Change Ep 2 casting to Actor 2
        assign_casting(self.job2, char_ep2, self.actor2)

        # Verify Ep 1 casting remains unaffected!
        jc_ep1 = JobCasting.objects.get(job=self.job1, character=char_ep1)
        self.assertEqual(jc_ep1.actor, self.actor1)


class DialogueTranslationTestCase(TestCase):
    def setUp(self):
        from rest_framework.test import APIClient
        self.client = APIClient()

        # Create and force authenticate an admin user to bypass IsAuthenticated checks
        from django.contrib.auth import get_user_model
        from account.models import UserRoleMap, EntityMaster
        from internal.models import RoleType
        User = get_user_model()
        admin_role, _ = RoleType.objects.get_or_create(code="admin", defaults={"name": "Admin", "status": 1})
        feltiv, _ = EntityMaster.objects.get_or_create(code="FELTIV", defaults={"name": "Feltiv", "status": "active"})
        self.admin_user = User.objects.create_user(
            email="admin_trans_test@dubplan.local",
            password="password123",
            entity=feltiv,
            status="active"
        )
        UserRoleMap.objects.create(user=self.admin_user, entity=feltiv, role_type=admin_role)
        self.client.force_authenticate(user=self.admin_user)

        from internal.models import Language
        from core.models import ProductGroup, ProjectHeader, JobHeader, JobAsset
        from dubbing.models import Series, SeriesDubLanguage, Episode, JobEpisodeMap, Character, Dialogue

        # Create languages safely
        self.en, _ = Language.objects.get_or_create(lang_code="en", defaults={"language": "English", "status": 1})
        self.hi, _ = Language.objects.get_or_create(lang_code="hi", defaults={"language": "Hindi", "status": 1})

        # Create Series, Episode, Job
        self.pg = ProductGroup.objects.create(code="DB_TRANS", name="Dubbing Translation Group", status=1)
        self.series = Series.objects.create(name="Breaking Bad", source_language=self.en, status=1)
        self.dub_lang = SeriesDubLanguage.objects.create(series=self.series, language=self.hi)
        self.episode = Episode.objects.create(series=self.series, episode_number=1, title="Pilot", status=1)

        self.ph = ProjectHeader.objects.create(name="Proj Ep 1", code="P_TRANS_EP1", product_group=self.pg, entity=feltiv)
        self.job = JobHeader.objects.create(name="Job Ep 1", code="J_TRANS_EP1", project=self.ph, entity=feltiv)
        self.jem = JobEpisodeMap.objects.create(job=self.job, episode=self.episode, dub_language=self.dub_lang)
        self.asset = JobAsset.objects.create(project=self.ph, job=self.job, entity=feltiv)

        self.char = Character.objects.create(job_asset=self.asset, name="Walt")
        self.dialogue = Dialogue.objects.create(character=self.char, line_number=1, content="I am the one who knocks.")

    def test_job_episode_map_serializer_languages(self):
        from dubbing.serializers import JobEpisodeMapSerializer
        serializer = JobEpisodeMapSerializer(self.jem)
        self.assertEqual(serializer.data["language_name"], "Hindi")
        self.assertEqual(serializer.data["language_code"], "hi")
        self.assertEqual(serializer.data["source_language_name"], "English")
        self.assertEqual(serializer.data["source_language_code"], "en")

    def test_dialogue_translation_resolution_and_api(self):
        from unittest.mock import patch
        
        # Test 1: Successful translation with patched translation service
        with patch("dubbing.services.translation.translate_dialogue_text", return_value="मैं वह हूँ जो दस्तक देता है।") as mock_translate:
            response = self.client.post(f"/api/v1/dubbing/dialogue/{self.dialogue.id}/translate/")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.data["translated_content"], "मैं वह हूँ जो दस्तक देता है।")
            mock_translate.assert_called_once_with("I am the one who knocks.", "English", "Hindi")


class WriterAPITestCase(TestCase):
    def setUp(self):
        from rest_framework.test import APIClient
        from django.contrib.auth import get_user_model
        from account.models import UserRoleMap, EntityMaster
        from internal.models import RoleType, Language
        
        self.client = APIClient()
        User = get_user_model()
        
        self.admin_role, _ = RoleType.objects.get_or_create(code="admin", defaults={"name": "Admin", "status": 1})
        self.feltiv, _ = EntityMaster.objects.get_or_create(code="FELTIV", defaults={"name": "Feltiv", "status": "active"})
        
        self.admin_user = User.objects.create_user(
            email="admin_writer_test@dubplan.local",
            password="password123",
            entity=self.feltiv,
            status="active"
        )
        UserRoleMap.objects.create(user=self.admin_user, entity=self.feltiv, role_type=self.admin_role)
        self.client.force_authenticate(user=self.admin_user)
        
        self.hi, _ = Language.objects.get_or_create(lang_code="hi", defaults={"language": "Hindi", "status": 1})
        self.en, _ = Language.objects.get_or_create(lang_code="en", defaults={"language": "English", "status": 1})

    def test_writer_crud_and_custom_actions(self):
        # Create a writer
        payload = {
            "name": "Jane Doe",
            "email": "jane@example.com",
            "phone": "123456",
            "translation_pairs": "English -> Hindi",
            "years_of_experience": 5,
            "skills": ["dialogue_translation", "localization"],
            "languages": [str(self.hi.id)],
            "is_active": True,
            "rate_per_episode": 1250.50,
        }
        
        # POST
        res = self.client.post("/api/v1/dubbing/writer/", payload, format="json")
        self.assertEqual(res.status_code, 201)
        writer_id = res.data["id"]
        self.assertEqual(res.data["name"], "Jane Doe")
        self.assertEqual(res.data["skills"], ["dialogue_translation", "localization"])
        self.assertEqual(float(res.data["rate_per_episode"]), 1250.50)
        self.assertEqual(res.data["entity"], str(self.feltiv.id))  # Tenant isolation entity auto-assigned!

        # GET
        res = self.client.get(f"/api/v1/dubbing/writer/{writer_id}/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["name"], "Jane Doe")
        self.assertEqual(res.data["skills"], ["dialogue_translation", "localization"])
        self.assertEqual(float(res.data["rate_per_episode"]), 1250.50)

        # PATCH
        res = self.client.patch(f"/api/v1/dubbing/writer/{writer_id}/", {"name": "Jane Smith", "rate_per_episode": 1500.00}, format="json")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["name"], "Jane Smith")
        self.assertEqual(float(res.data["rate_per_episode"]), 1500.00)

        # DEACTIVATE (POST custom action)
        res = self.client.post(f"/api/v1/dubbing/writer/{writer_id}/deactivate/")
        self.assertEqual(res.status_code, 200)
        self.assertFalse(res.data["is_active"])

        # REACTIVATE (POST custom action)
        res = self.client.post(f"/api/v1/dubbing/writer/{writer_id}/reactivate/")
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.data["is_active"])

        # SEARCH
        res = self.client.get("/api/v1/dubbing/writer/?search=Smith")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(res.data), 1)

        res = self.client.get("/api/v1/dubbing/writer/?search=Nonexistent")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(res.data), 0)

        # DELETE
        res = self.client.delete(f"/api/v1/dubbing/writer/{writer_id}/")
        self.assertEqual(res.status_code, 204)

    def test_writer_history_crud(self):
        from dubbing.models import Writer
        from dubbing.serializers import WriterSerializer
        writer = Writer.objects.create(name="History Writer", entity=self.feltiv)
        writer_id = WriterSerializer(writer).data["id"]
        
        # POST Series history
        history_payload = {
            "writer": writer_id,
            "content_type": "series",
            "project_title": "Epic Show",
            "role_type": "Dialogue Writer",
            "language": "Hindi",
            "year": 2025,
            "episode_count": 10,
            "cost_per_episode": 500.00,
            "notes": "Great project"
        }
        res = self.client.post("/api/v1/dubbing/writer-history/", history_payload, format="json")
        self.assertEqual(res.status_code, 201)
        history_id = res.data["id"]
        self.assertEqual(res.data["content_type"], "series")
        self.assertEqual(res.data["episode_count"], 10)

        # POST Movie history
        movie_payload = {
            "writer": writer_id,
            "content_type": "movie",
            "project_title": "Epic Movie",
            "role_type": "Script Writer",
            "language": "Hindi",
            "year": 2025,
            "episode_count": 5,
            "cost_per_episode": 1000.00,
        }
        res_movie = self.client.post("/api/v1/dubbing/writer-history/", movie_payload, format="json")
        self.assertEqual(res_movie.status_code, 201)
        self.assertEqual(res_movie.data["content_type"], "movie")
        self.assertEqual(res_movie.data["episode_count"], 1)

        # GET history list filtered by writer
        res = self.client.get(f"/api/v1/dubbing/writer-history/?writer={writer_id}")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(res.data), 2)

        # PATCH history
        res = self.client.patch(f"/api/v1/dubbing/writer-history/{history_id}/", {"episode_count": 12}, format="json")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["episode_count"], 12)

        # DELETE history
        self.client.delete(f"/api/v1/dubbing/writer-history/{history_id}/")
        self.client.delete(f"/api/v1/dubbing/writer-history/{res_movie.data['id']}/")


class TitleWriterAssignmentAPITestCase(TestCase):
    def setUp(self):
        from rest_framework.test import APIClient
        from django.contrib.auth import get_user_model
        from account.models import UserRoleMap, EntityMaster
        from internal.models import RoleType, Language
        from core.models import ProjectHeader
        from dubbing.models import Series, Writer
        
        self.client = APIClient()
        User = get_user_model()
        
        self.admin_role, _ = RoleType.objects.get_or_create(code="admin", defaults={"name": "Admin", "status": 1})
        self.user_role, _ = RoleType.objects.get_or_create(code="user", defaults={"name": "User", "status": 1})
        self.feltiv, _ = EntityMaster.objects.get_or_create(code="FELTIV", defaults={"name": "Feltiv", "status": "active"})
        
        # Admin
        self.admin_user = User.objects.create_user(
            email="admin_assign_test@dubplan.local",
            password="password123",
            entity=self.feltiv,
            status="active"
        )
        UserRoleMap.objects.create(user=self.admin_user, entity=self.feltiv, role_type=self.admin_role)
        
        # Standard writer user
        self.writer_user = User.objects.create_user(
            email="writer_user@dubplan.local",
            password="password123",
            entity=self.feltiv,
            status="active"
        )
        UserRoleMap.objects.create(user=self.writer_user, entity=self.feltiv, role_type=self.user_role)
        
        self.client.force_authenticate(user=self.admin_user)
        
        # Project & Series
        from core.models import ProductGroup
        self.pg_assign = ProductGroup.objects.create(code="DB_ASSIGN", name="Dubbing Group", status=1)
        self.proj = ProjectHeader.objects.create(name="Project 1", entity=self.feltiv, product_group=self.pg_assign)
        self.series = Series.objects.create(name="Breaking Bad", project=self.proj, entity=self.feltiv)
        self.series_unassigned = Series.objects.create(name="Stranger Things", project=self.proj, entity=self.feltiv)
        
        # Writer profile matching standard writer user's email
        self.writer_profile = Writer.objects.create(
            name="Writer Person",
            email="writer_user@dubplan.local",
            entity=self.feltiv,
            is_active=True
        )

    def test_writer_assignment_crud_and_rbac(self):
        from dubbing.serializers import SeriesSerializer, WriterSerializer
        from account.serializers import UserProfileSerializer
        from core.models import ProjectAssignment
        
        series_hash_id = SeriesSerializer(self.series).data["id"]
        writer_hash_id = WriterSerializer(self.writer_profile).data["id"]
        entity_hash_id = UserProfileSerializer(self.admin_user).data["entity"]
        admin_hash_id = UserProfileSerializer(self.admin_user).data["id"]

        # Create assignment via Admin
        payload = {
            "series": series_hash_id,
            "writer": writer_hash_id,
        }
        res = self.client.post("/api/v1/dubbing/title-writer-assignment/", payload, format="json")
        self.assertEqual(res.status_code, 201)
        assignment_id = res.data["id"]
        self.assertEqual(res.data["entity"], entity_hash_id)
        self.assertEqual(res.data["assigned_by"], admin_hash_id)

        # Test Writer Visibility (Standard User) — they should see nothing as they have no ProjectAssignment
        self.client.force_authenticate(user=self.writer_user)
        res = self.client.get("/api/v1/dubbing/series/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(res.data), 0)

        # Assign project directly (standard system-wide User Project Assignment)
        ProjectAssignment.objects.create(user=self.writer_user, project=self.proj)
        res = self.client.get("/api/v1/dubbing/series/")
        self.assertEqual(res.status_code, 200)
        series_names = [s["name"] for s in res.data]
        self.assertIn("Breaking Bad", series_names)
        self.assertIn("Stranger Things", series_names)

        # Unassign writer via Admin
        self.client.force_authenticate(user=self.admin_user)
        res = self.client.delete(f"/api/v1/dubbing/title-writer-assignment/{assignment_id}/")
        self.assertEqual(res.status_code, 204)


class SafeReparseTestCase(TestCase):
    def setUp(self):
        from internal.models import Language
        from core.models import ProductGroup, ProjectHeader, JobHeader, JobAsset
        from dubbing.models import Series, SeriesDubLanguage, Episode, JobEpisodeMap

        self.en, _ = Language.objects.get_or_create(lang_code="en", defaults={"language": "English", "status": 1})
        self.hi, _ = Language.objects.get_or_create(lang_code="hi", defaults={"language": "Hindi", "status": 1})

        self.group, _ = ProductGroup.objects.get_or_create(code="DUB", defaults={"name": "Dubbing", "status": 1})
        self.proj = ProjectHeader.objects.create(
            name="Stranger Things",
            code="P_STRANGER",
            product_group=self.group
        )
        self.job = JobHeader.objects.create(
            name="ST S01E01 - Hindi",
            code="J_STRANGER_HI",
            project=self.proj
        )
        self.asset = JobAsset.objects.create(
            project=self.proj,
            job=self.job,
            source_scripts_status="U",
            source_scripts_asset_id="st_s01e01_script.pdf"
        )

    def test_safe_reparse_preserves_manual_work(self):
        from dubbing.models import Character, Dialogue, DialogueTranslationVersion
        from dubbing.services.materialize import materialize_script
        
        # 1. Parse initial script version
        process_data_1 = {
            "characters": [
                {"name": "Eleven", "gender": "female", "age_range": "child", "importance": "main"}
            ],
            "dialogues": [
                {"character_name": "Eleven", "text": "Eggos."},
                {"character_name": "Eleven", "text": "No."}
            ]
        }
        
        chars_1 = materialize_script(self.asset, process_data_1)
        self.assertEqual(len(chars_1), 1)
        self.assertEqual(Dialogue.objects.filter(character=chars_1[0]).count(), 2)
        
        dialogue1 = Dialogue.objects.get(character=chars_1[0], line_number=1)
        dialogue2 = Dialogue.objects.get(character=chars_1[0], line_number=2)
        
        dialogue1_id = dialogue1.id
        dialogue2_id = dialogue2.id
        
        # Apply manual translation work to dialogue 1
        dialogue1.translated_text = "एगोज़।"
        dialogue1.save()
        
        # Apply manual translation work + custom original_text to dialogue 2
        dialogue2.original_text = "Custom No."
        dialogue2.translated_text = "नहीं।"
        dialogue2.save()
        
        # Create a revision version for dialogue 2
        DialogueTranslationVersion.objects.create(
            dialogue=dialogue2,
            translated_text="नहीं (v1)",
            version_number=1
        )
        
        # 2. Simulate re-parsing with an updated script
        process_data_2 = {
            "characters": [
                {"name": "Eleven", "gender": "female", "age_range": "child", "importance": "main"}
            ],
            "dialogues": [
                {"character_name": "Eleven", "text": "Eggos."},  # Matched (idx 1)
                {"character_name": "Eleven", "text": "No."},     # Matched (idx 2)
                {"character_name": "Eleven", "text": "Friends don't lie."} # Brand-new line (idx 3)
            ]
        }
        
        chars_2 = materialize_script(self.asset, process_data_2)
        self.assertEqual(len(chars_2), 1)
        
        # Refresh and inspect the database
        Eleven_char = chars_2[0]
        all_lines = list(Dialogue.objects.filter(character=Eleven_char, is_deleted=False))
        self.assertEqual(len(all_lines), 3)
        
        reparsed_line1 = Dialogue.objects.get(character=Eleven_char, line_number=1)
        reparsed_line2 = Dialogue.objects.get(character=Eleven_char, line_number=2)
        reparsed_line3 = Dialogue.objects.get(character=Eleven_char, line_number=3)
        
        # Dialogue IDs must remain completely unchanged
        self.assertEqual(reparsed_line1.id, dialogue1_id)
        self.assertEqual(reparsed_line2.id, dialogue2_id)
        
        # Manual translations must be perfectly preserved
        self.assertEqual(reparsed_line1.translated_text, "एगोज़।")
        self.assertEqual(reparsed_line2.translated_text, "नहीं।")
        
        # Custom original_text edits must remain fully intact
        self.assertEqual(reparsed_line2.original_text, "Custom No.")
        
        # Revision history must be preserved
        self.assertEqual(reparsed_line2.versions.count(), 1)
        self.assertEqual(reparsed_line2.versions.first().translated_text, "नहीं (v1)")
        
        # Newly added script line must create a brand-new active Dialogue row
        self.assertNotEqual(reparsed_line3.id, dialogue1_id)
        self.assertNotEqual(reparsed_line3.id, dialogue2_id)
        self.assertEqual(reparsed_line3.content, "Friends don't lie.")
        self.assertFalse(reparsed_line3.is_deleted)

    def test_safe_reparse_soft_deletes_removed_lines(self):
        from dubbing.models import Character, Dialogue
        from dubbing.services.materialize import materialize_script
        
        # 1. Parse original script
        process_data_1 = {
            "characters": [{"name": "Dustin", "gender": "male", "age_range": "child", "importance": "main"}],
            "dialogues": [
                {"character_name": "Dustin", "text": "We found her."},
                {"character_name": "Dustin", "text": "She's cool."}
            ]
        }
        chars_1 = materialize_script(self.asset, process_data_1)
        dialogue2_id = Dialogue.objects.get(character=chars_1[0], line_number=2).id
        
        # 2. Re-parse with line 2 removed
        process_data_2 = {
            "characters": [{"name": "Dustin", "gender": "male", "age_range": "child", "importance": "main"}],
            "dialogues": [
                {"character_name": "Dustin", "text": "We found her."}
            ]
        }
        chars_2 = materialize_script(self.asset, process_data_2)
        
        # Check that we only have 1 active line
        active_lines = Dialogue.objects.filter(character=chars_2[0], is_deleted=False)
        self.assertEqual(active_lines.count(), 1)
        self.assertEqual(active_lines.first().content, "We found her.")
        
        # Check that the removed line is soft-deleted (is_deleted=True) instead of hard-deleted
        removed_line = Dialogue.objects.get(id=dialogue2_id)
        self.assertTrue(removed_line.is_deleted)

    def test_timecode_materialization_and_parsing(self):
        from dubbing.models import Character, Dialogue
        from dubbing.services.materialize import materialize_script

        process_data = {
            "characters": [
                {"name": "Dustin", "gender": "male", "age_range": "child", "importance": "main"}
            ],
            "dialogues": [
                {"character_name": "Dustin", "text": "We found her.", "start_time": "00:00:03,200", "end_time": "00:00:05,900"}
            ]
        }
        chars = materialize_script(self.asset, process_data)
        self.assertEqual(len(chars), 1)
        dialogue = Dialogue.objects.get(character=chars[0], content="We found her.")
        self.assertAlmostEqual(dialogue.start_time, 3.20)
        self.assertAlmostEqual(dialogue.end_time, 5.90)

    def test_pipeline_reparse_determinism(self):
        from dubbing.models import Character, Dialogue
        from dubbing.services.materialize import materialize_script
        from dubbing.services.continuity import match_characters

        process_data = {
            "characters": [
                {"name": "Dustin", "gender": "male", "age_range": "child", "importance": "main"},
                {"name": "Mike", "gender": "male", "age_range": "child", "importance": "main"}
            ],
            "dialogues": [
                {"character_name": "Dustin", "text": "We found her.", "start_time": "00:00:03,200", "end_time": "00:00:05,900"},
                {"character_name": "Mike", "text": "Is she okay?", "start_time": "00:00:06,100", "end_time": "00:00:08,400"},
                {"character_name": "Dustin", "text": "I think so.", "start_time": "00:00:09,000", "end_time": "00:00:10,000"}
            ]
        }

        # First Parse
        chars_1 = materialize_script(self.asset, process_data)
        matched_1 = match_characters(self.asset, chars_1)

        char_ids_1 = [c.id for c in chars_1]
        dialogues_1 = list(Dialogue.objects.filter(character__in=chars_1).order_by("line_number", "id"))
        diag_ids_1 = [d.id for d in dialogues_1]
        diag_contents_1 = [d.content for d in dialogues_1]

        # Second Parse (reparse of identical data)
        chars_2 = materialize_script(self.asset, process_data)
        matched_2 = match_characters(self.asset, chars_2)

        char_ids_2 = [c.id for c in chars_2]
        dialogues_2 = list(Dialogue.objects.filter(character__in=chars_2).order_by("line_number", "id"))
        diag_ids_2 = [d.id for d in dialogues_2]
        diag_contents_2 = [d.content for d in dialogues_2]

        # Assert perfect equality across parses
        self.assertEqual(char_ids_1, char_ids_2)
        self.assertEqual(diag_ids_1, diag_ids_2)
        self.assertEqual(diag_contents_1, diag_contents_2)


class FeltivTranscriptionIntegrationTests(TestCase):
    def setUp(self):
        from account.models import EntityMaster
        from core.models import ProductGroup, ProjectHeader, JobHeader, JobAsset
        from internal.models import Language

        feltiv, _ = EntityMaster.objects.get_or_create(code="FELTIV", defaults={"name": "Feltiv", "status": "active"})
        self.pg = ProductGroup.objects.create(code="DB_FELTIV_TEST", name="Feltiv Test Group", status=1)
        self.ph = ProjectHeader.objects.create(name="Feltiv Proj", code="P_FELTIV", product_group=self.pg, entity=feltiv)
        self.job = JobHeader.objects.create(name="Feltiv Job", code="J_FELTIV", project=self.ph, entity=feltiv)
        
        self.en, _ = Language.objects.get_or_create(lang_code="en", defaults={"language": "English", "status": 1})
        self.asset = JobAsset.objects.create(
            project=self.ph,
            job=self.job,
            entity=feltiv,
            source_language=self.en,
            source_media_link="https://example.com/movie.mp4"
        )

    def test_normalize_language_code(self):
        from dubbing.services.feltiv_client import normalize_language_code
        self.assertEqual(normalize_language_code("en"), "en-US")
        self.assertEqual(normalize_language_code("hi"), "hi-IN")
        self.assertEqual(normalize_language_code("en-GB"), "en-GB")
        self.assertEqual(normalize_language_code(None), "en-US")

    def test_run_transcription_job_with_feltiv_disabled(self):
        from unittest.mock import patch
        from dubbing.services.transcription import run_transcription_job
        from django.test import override_settings

        # When FELTIV_TRANSCRIPTION_ENABLED is False, it should use the Gemini pipeline.
        # We patch local_file_context to raise an error so we can prove it tried to download the file.
        with override_settings(FELTIV_TRANSCRIPTION_ENABLED=False):
            with patch("dubbing.services.uploads.local_file_context") as mock_context:
                mock_context.side_effect = Exception("Tried to run Gemini pipeline")
                run_transcription_job(str(self.asset.id))
                self.asset.refresh_from_db()
                self.assertEqual(self.asset.delivery_scripts_status, "E")
                self.assertIn("Tried to run Gemini pipeline", self.asset.error_log.get("message", ""))

    def test_run_transcription_job_with_feltiv_enabled_success(self):
        from unittest.mock import patch, MagicMock
        from dubbing.services.transcription import run_transcription_job
        from django.test import override_settings
        import requests

        with override_settings(
            FELTIV_API_URL="https://example.com",
            FELTIV_TRANSCRIPTION_ENABLED=True,
            FELTIV_TRANSCRIPTION_API_URL="https://example.com/api/transcribe?code=123"
        ):
            with patch("dubbing.services.feltiv_client.trigger_feltiv_transcription") as mock_trigger:
                # Include the mapped JobAsset ID directly in the mock trigger response body
                mock_trigger.return_value = {"batch_id": "test_batch_123", "status": "initiated", "id": "mock_feltiv_job_asset_id"}
                
                # Mock status poll and transcript download requests
                with patch("dubbing.services.feltiv_client._execute_feltiv_request") as mock_execute:
                    # Initialize test asset's feltiv_upload_asset_uuid prior to triggering
                    self.asset.azure_data = {"feltiv_upload_asset_uuid": "feltiv_asset_xyz"}
                    self.asset.save()

                    resp_status = requests.Response()
                    resp_status.status_code = 200
                    resp_status.headers = {"Content-Type": "application/json"}
                    resp_status._content = b'{"delivery_scripts_status": "C", "delivery_scripts_link": "https://example.com/transcript.json"}'

                    resp_dl = requests.Response()
                    resp_dl.status_code = 200
                    resp_dl.headers = {"Content-Type": "application/json"}
                    resp_dl._content = b'{"raw_text": "Walt: I am the one who knocks."}'

                    def execute_side_effect(method, url, **kwargs):
                        if "/delivery-content-file-download/" in url:
                            return resp_dl
                        return resp_status
                    mock_execute.side_effect = execute_side_effect

                    # Patch time.sleep, parse_script and process_parse_result so tests run instantly and succeed
                    with patch("time.sleep") as mock_sleep:
                        with patch("dubbing.services.parser_client.parse_script") as mock_parse:
                            with patch("core.services.process_parse_result") as mock_proc:
                                mock_parse.return_value = {"success": True}

                                run_transcription_job(str(self.asset.id))
                                
                                self.asset.refresh_from_db()
                                # Should successfully complete and enter parsing phase
                                self.assertNotEqual(self.asset.delivery_scripts_status, "E")
                                self.assertEqual(self.asset.process_data.get("phase"), "parsing")
                                self.assertEqual(self.asset.process_data.get("batch_id"), "test_batch_123")
                                self.assertEqual(self.asset.process_data.get("provider"), "feltiv")
                                
                                mock_trigger.assert_called_once_with(
                                    job_project=str(self.ph.id),
                                    job_id=str(self.job.id),
                                    asset_id=str(self.asset.id),
                                    video_url=f"{str(self.ph.id)}/{str(self.job.id)}/input/movie.mp4",
                                    source_language="en-US",
                                    feltiv_upload_asset_uuid="feltiv_asset_xyz"
                                )
                                mock_parse.assert_called_once()
                                mock_proc.assert_called_once()

    def test_run_transcription_job_with_feltiv_enabled_failure(self):
        from unittest.mock import patch
        from dubbing.services.transcription import run_transcription_job
        from django.test import override_settings

        with override_settings(
            FELTIV_TRANSCRIPTION_ENABLED=True,
            FELTIV_TRANSCRIPTION_API_URL="https://example.com/api/transcribe?code=123"
        ):
            with patch("dubbing.services.feltiv_client.trigger_feltiv_transcription") as mock_trigger:
                mock_trigger.side_effect = Exception("External service is down")
                
                run_transcription_job(str(self.asset.id))
                
                self.asset.refresh_from_db()
                self.assertEqual(self.asset.delivery_scripts_status, "E")
                self.assertEqual(self.asset.process_data.get("phase"), "error")
                self.assertIn("External service is down", self.asset.error_log.get("message", ""))

    def test_upload_file_to_feltiv_success(self):
        from unittest.mock import patch, MagicMock
        from dubbing.services.feltiv_client import upload_file_to_feltiv
        from django.test import override_settings
        from django.core.files.uploadedfile import SimpleUploadedFile

        uploaded_file = SimpleUploadedFile("test_video.mp4", b"file_content", content_type="video/mp4")

        with override_settings(
            FELTIV_API_URL="https://example.com",
            FELTIV_TOKEN="test_token_abc"
        ):
            with patch("requests.post") as mock_post:
                mock_response = MagicMock()
                mock_response.status_code = 200
                mock_response.json.return_value = {
                    "status": "success",
                    "asset_id": "feltiv_asset_xyz",
                    "path": "projects/123/jobs/456/input/test_video.mp4"
                }
                mock_post.return_value = mock_response

                res = upload_file_to_feltiv(uploaded_file, "proj_123", "job_456", "asset_789")

                self.assertEqual(res.get("asset_id"), "feltiv_asset_xyz")
                self.assertEqual(res.get("path"), "projects/123/jobs/456/input/test_video.mp4")
                
                # Check that authorization headers were sent correctly
                mock_post.assert_called_once()
                call_args, call_kwargs = mock_post.call_args
                self.assertEqual(call_kwargs["headers"]["Authorization"], "Bearer test_token_abc")

    def test_save_upload_with_feltiv_media_success(self):
        from unittest.mock import patch
        from dubbing.services.uploads import save_upload
        from django.test import override_settings
        from django.core.files.uploadedfile import SimpleUploadedFile

        # Pre-populate Feltiv Project ID
        self.ph.process_data = {"feltiv_project_id": "feltiv_proj_123"}
        self.ph.save()
        self.asset.refresh_from_db()

        uploaded_file = SimpleUploadedFile("test_video.mp4", b"file_content", content_type="video/mp4")

        with override_settings(
            FELTIV_TRANSCRIPTION_ENABLED=True,
            FELTIV_API_URL="https://example.com",
            FELTIV_TOKEN="test_token_abc"
        ):
            with patch("dubbing.services.transcription._ffprobe_duration", return_value=120.0):
                with patch("dubbing.services.feltiv_client.upload_file_to_feltiv") as mock_upload:
                    # In the new workflow, save_upload simply stores the file locally.
                    # Upload is deferred to transcription.py background thread.
                    updated_asset = save_upload(self.asset, uploaded_file, "media")

                    self.assertEqual(updated_asset.source_media_file, "test_video.mp4")
                    self.assertTrue(updated_asset.source_media_asset_id.startswith("uploads/"))
                    self.assertTrue(updated_asset.source_media_link.startswith("http"))
                    
                    # Verify no upload was performed during save_upload
                    mock_upload.assert_not_called()

    def test_save_upload_with_feltiv_media_on_demand_project_creation(self):
        from unittest.mock import patch
        from dubbing.services.uploads import save_upload
        from django.test import override_settings
        from django.core.files.uploadedfile import SimpleUploadedFile

        # Ensure feltiv_project_id is NOT pre-populated
        self.ph.process_data = {}
        self.ph.save()
        self.asset.refresh_from_db()

        uploaded_file = SimpleUploadedFile("test_video.mp4", b"file_content", content_type="video/mp4")

        with override_settings(
            FELTIV_TRANSCRIPTION_ENABLED=True,
            FELTIV_API_URL="https://example.com",
            FELTIV_TOKEN="test_token_abc"
        ):
            with patch("dubbing.services.transcription._ffprobe_duration", return_value=120.0):
                with patch("dubbing.services.feltiv_client.create_project_in_feltiv") as mock_create_proj:
                    with patch("dubbing.services.feltiv_client.upload_file_to_feltiv") as mock_upload:
                        # In the new workflow, save_upload does not create a project or upload
                        updated_asset = save_upload(self.asset, uploaded_file, "media")

                        # Verify on-demand creation and upload were NOT invoked during save_upload
                        mock_create_proj.assert_not_called()
                        mock_upload.assert_not_called()

    def test_save_upload_with_feltiv_media_failure_graceful_fallback(self):
        from unittest.mock import patch
        from dubbing.services.uploads import save_upload
        from django.test import override_settings
        from django.core.files.uploadedfile import SimpleUploadedFile

        uploaded_file = SimpleUploadedFile("test_video.mp4", b"file_content", content_type="video/mp4")

        with override_settings(
            FELTIV_TRANSCRIPTION_ENABLED=True,
            FELTIV_API_URL="https://example.com",
            FELTIV_TOKEN="test_token_abc"
        ):
            with patch("dubbing.services.transcription._ffprobe_duration", return_value=120.0):
                with patch("dubbing.services.feltiv_client.upload_file_to_feltiv") as mock_upload:
                    # In the new workflow, save_upload simply stores the file locally
                    updated_asset = save_upload(self.asset, uploaded_file, "media")

                    self.assertEqual(updated_asset.source_media_file, "test_video.mp4")
                    # Should save to default_storage path (not Feltiv path)
                    self.assertTrue(updated_asset.source_media_asset_id.startswith("uploads/"))
                    self.assertTrue(updated_asset.source_media_link.startswith("http"))
                    mock_upload.assert_not_called()

    def test_create_project_in_feltiv_success(self):
        from unittest.mock import patch, MagicMock
        from dubbing.services.feltiv_client import create_project_in_feltiv
        from django.test import override_settings
        import base64
        import json

        with override_settings(
            FELTIV_API_URL="https://example.com",
            FELTIV_TOKEN="test_token_abc"
        ):
            with patch("requests.post") as mock_post:
                mock_response = MagicMock()
                mock_response.status_code = 201
                mock_response.json.return_value = {
                    "id": "feltiv_project_123",
                    "name": "New Project"
                }
                mock_post.return_value = mock_response

                res = create_project_in_feltiv("New Project")

                self.assertEqual(res.get("id"), "feltiv_project_123")
                
                # Check that authorization headers were sent correctly
                mock_post.assert_called_once()
                call_args, call_kwargs = mock_post.call_args
                self.assertEqual(call_kwargs["headers"]["Authorization"], "Bearer test_token_abc")
                self.assertEqual(call_kwargs["headers"]["Content-Type"], "application/json")
                
                # Verify that the body was encrypted (not passed as json, but as data)
                self.assertNotIn("json", call_kwargs)
                self.assertIn("data", call_kwargs)
                
                # Symmetrically decrypt the payload to verify the contents
                encrypted_b64 = call_kwargs["data"]
                encrypted_bytes = base64.b64decode(encrypted_b64)
                
                shared_key_b64 = "EqHtJDx500d2gScAJuP8QygiQznfI2JxZFD/ehbKHi0="
                key_bytes = base64.b64decode(shared_key_b64)
                
                decrypted_bytes = bytearray(len(encrypted_bytes))
                key_len = len(key_bytes)
                for i, b in enumerate(encrypted_bytes):
                    decrypted_bytes[i] = b ^ key_bytes[i % key_len]
                
                decrypted_payload = json.loads(decrypted_bytes.decode("utf-8"))
                self.assertEqual(decrypted_payload["name"], f"New Project [{decrypted_payload['code']}]")

    def test_encrypt_feltiv_payload_helper(self):
        from dubbing.services.feltiv_client import _encrypt_feltiv_payload
        import base64
        import json

        test_data = {"key": "value", "number": 123, "boolean": True}
        encrypted_b64 = _encrypt_feltiv_payload(test_data)
        
        # Symmetrically decrypt and verify
        encrypted_bytes = base64.b64decode(encrypted_b64)
        shared_key_b64 = "EqHtJDx500d2gScAJuP8QygiQznfI2JxZFD/ehbKHi0="
        key_bytes = base64.b64decode(shared_key_b64)
        
        decrypted_bytes = bytearray(len(encrypted_bytes))
        key_len = len(key_bytes)
        for i, b in enumerate(encrypted_bytes):
            decrypted_bytes[i] = b ^ key_bytes[i % key_len]
            
        decrypted_payload = json.loads(decrypted_bytes.decode("utf-8"))
        self.assertEqual(decrypted_payload, test_data)

    def test_execute_feltiv_request_decryption(self):
        from unittest.mock import patch, MagicMock
        from dubbing.services.feltiv_client import _execute_feltiv_request
        from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
        from cryptography.hazmat.backends import default_backend
        import base64
        import json
        import os
        import requests

        # 1. Prepare plain-text response
        plain_data = {"status": "decrypted_success", "items": [1, 2, 3]}
        plain_bytes = json.dumps(plain_data).encode("utf-8")

        # PKCS7 padding
        pad_len = 16 - (len(plain_bytes) % 16)
        padded_plain = plain_bytes + bytes([pad_len] * pad_len)

        # 2. Encrypt with AES-CBC
        shared_key_b64 = "EqHtJDx500d2gScAJuP8QygiQznfI2JxZFD/ehbKHi0="
        key_bytes = base64.b64decode(shared_key_b64)
        iv = os.urandom(16)

        cipher = Cipher(algorithms.AES(key_bytes), modes.CBC(iv), backend=default_backend())
        encryptor = cipher.encryptor()
        ciphertext = encryptor.update(padded_plain) + encryptor.finalize()

        # Concatenate IV and ciphertext and base64-encode
        encrypted_bytes = iv + ciphertext
        encrypted_b64 = base64.b64encode(encrypted_bytes).decode("utf-8")

        # 3. Patch requests.get to return this encrypted response
        with patch("requests.get") as mock_get:
            resp_obj = requests.Response()
            resp_obj.status_code = 200
            resp_obj.headers = {"Content-Encoding": "aes-encrypted", "Content-Type": "application/json"}
            resp_obj._content = encrypted_b64.encode("utf-8")
            
            mock_get.return_value = resp_obj

            resp = _execute_feltiv_request("GET", "https://example.com/api/v1/test/")

            # The response should be decrypted transparently
            self.assertEqual(resp.json(), plain_data)
            self.assertEqual(resp.text, json.dumps(plain_data))

    def test_create_project_in_feltiv_lookup_success(self):
        from unittest.mock import patch, MagicMock
        from dubbing.services.feltiv_client import create_project_in_feltiv
        from django.test import override_settings
        from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
        from cryptography.hazmat.backends import default_backend
        import base64
        import json
        import os
        import requests

        def encrypt_data(plain_data):
            plain_bytes = json.dumps(plain_data).encode("utf-8")
            pad_len = 16 - (len(plain_bytes) % 16)
            padded_plain = plain_bytes + bytes([pad_len] * pad_len)
            shared_key_b64 = "EqHtJDx500d2gScAJuP8QygiQznfI2JxZFD/ehbKHi0="
            key_bytes = base64.b64decode(shared_key_b64)
            iv = os.urandom(16)
            cipher = Cipher(algorithms.AES(key_bytes), modes.CBC(iv), backend=default_backend())
            encryptor = cipher.encryptor()
            ciphertext = encryptor.update(padded_plain) + encryptor.finalize()
            return base64.b64encode(iv + ciphertext).decode("utf-8")

        # Mock encrypted list of product groups (using "data" key instead of "results")
        mock_pg_encrypted = encrypt_data({
            "success": True,
            "data": [
                {"id": "2G3YQ35", "code": "DB", "name": "Dubbing"}
            ]
        })

        # Mock encrypted list of product masters (using "data" key)
        mock_pm_encrypted = encrypt_data({
            "success": True,
            "data": [
                {"id": "5X9M871", "productmaster_code": "DB-PP", "name": "Dubbing Post Prod"}
            ]
        })

        with override_settings(
            FELTIV_API_URL="https://example.com",
            FELTIV_TOKEN="test_token_abc"
        ):
            # Patch requests methods
            with patch("requests.get") as mock_get:
                with patch("requests.post") as mock_post:
                    # Configure GET mock responses
                    pg_resp = requests.Response()
                    pg_resp.status_code = 200
                    pg_resp.headers = {"Content-Encoding": "aes-encrypted", "Content-Type": "application/json"}
                    pg_resp._content = mock_pg_encrypted.encode("utf-8")

                    pm_resp = requests.Response()
                    pm_resp.status_code = 200
                    pm_resp.headers = {"Content-Encoding": "aes-encrypted", "Content-Type": "application/json"}
                    pm_resp._content = mock_pm_encrypted.encode("utf-8")

                    # Match URL to return PG or PM
                    def get_side_effect(url, **kwargs):
                        if "product_master" in url:
                            return pm_resp
                        elif "product_group" in url:
                            return pg_resp
                        # Fallback for account me
                        me_resp = requests.Response()
                        me_resp.status_code = 404
                        return me_resp

                    mock_get.side_effect = get_side_effect

                    # Configure POST mock response
                    post_resp = MagicMock()
                    post_resp.status_code = 201
                    post_resp.json.return_value = {"id": "feltiv_project_123"}
                    mock_post.return_value = post_resp

                    # Run creation which triggers lookups
                    res = create_project_in_feltiv("My Test Project", product_group_code="DB", product_code="DB-PP")

                    # Verify that mock_post was called with the resolved product group and product master UUIDs!
                    mock_post.assert_called_once()
                    call_args, call_kwargs = mock_post.call_args
                    
                    # Decrypt post payload to verify fields
                    encrypted_b64 = call_kwargs["data"]
                    encrypted_bytes = base64.b64decode(encrypted_b64)
                    shared_key_b64 = "EqHtJDx500d2gScAJuP8QygiQznfI2JxZFD/ehbKHi0="
                    key_bytes = base64.b64decode(shared_key_b64)
                    decrypted_bytes = bytearray(len(encrypted_bytes))
                    key_len = len(key_bytes)
                    for i, b in enumerate(encrypted_bytes):
                        decrypted_bytes[i] = b ^ key_bytes[i % key_len]
                    
                    decrypted_payload = json.loads(decrypted_bytes.decode("utf-8"))
                    
                    # Verify resolved product group identifier is populated in the POST body, and product is omitted!
                    self.assertEqual(decrypted_payload["product_group"], "2G3YQ35")
                    self.assertNotIn("product", decrypted_payload)





