from rest_framework import viewsets, status, filters
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.exceptions import ValidationError
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser

import datetime as dt

from core.models import JobHeader, JobAsset
from core.services import advance_stage
from . import models as m
from . import serializers as s
from .services.casting import (
    auto_suggest_casting,
    assign_casting,
    reuse_status,
    characters_for_job,
    auto_inherit_casting,
    actor_history_for_character,
)
from .services.scheduling import check_conflicts, schedule_session, available_slots
from .services.deletion import delete_session_and_booking
from .services.continuity import find_duplicate_candidates, merge_master_characters
from core.permissions import HasProjectPermission
from account.permissions import _get_role_code
from dubbing.services import PricingService


class SecuredModelViewSet(viewsets.ModelViewSet):
    permission_classes = [HasProjectPermission]

    def get_queryset(self):
        qs = super().get_queryset()
        user = self.request.user
        if not user.is_authenticated:
            return qs.none()

        # Tenant isolation
        model = self.queryset.model if self.queryset is not None else None
        if model:
            # 1. Direct entity field check
            has_entity_field = any(f.name == "entity" for f in model._meta.fields)
            if has_entity_field:
                qs = qs.filter(entity=user.entity)
            else:
                # 2. Relational fallback checks
                class_name = model.__name__
                if class_name == "Series":
                    qs = qs.filter(entity=user.entity)
                elif class_name == "SeriesDubLanguage":
                    qs = qs.filter(series__entity=user.entity)
                elif class_name == "Season":
                    qs = qs.filter(series__entity=user.entity)
                elif class_name == "Episode":
                    qs = qs.filter(series__entity=user.entity)
                elif class_name == "JobEpisodeMap":
                    qs = qs.filter(episode__series__entity=user.entity)
                elif class_name == "LanguageMasterCharacter":
                    qs = qs.filter(series_dub_language__series__entity=user.entity)
                elif class_name == "SeriesMasterCharacter":
                    qs = qs.filter(series__entity=user.entity)
                elif class_name == "SeriesMasterCharacterLink":
                    qs = qs.filter(series_master_character__series__entity=user.entity)
                elif class_name == "Character":
                    qs = qs.filter(job_asset__project__entity=user.entity)
                elif class_name == "Dialogue":
                    qs = qs.filter(character__job_asset__project__entity=user.entity)
                elif class_name == "DialogueTranslationVersion":
                    qs = qs.filter(dialogue__character__job_asset__project__entity=user.entity)
                elif class_name == "LanguageCharacterActorHistory":
                    qs = qs.filter(actor__entity=user.entity)
                elif class_name == "ActorPreviousWork":
                    qs = qs.filter(actor__entity=user.entity)
                elif class_name == "JobCasting":
                    qs = qs.filter(job__project__entity=user.entity)
                elif class_name == "StudioRoom":
                    qs = qs.filter(studio__entity=user.entity)
                elif class_name == "RoomAvailability":
                    qs = qs.filter(room__studio__entity=user.entity)
                elif class_name == "StudioBooking":
                    qs = qs.filter(job__project__entity=user.entity)
                elif class_name == "RecordingSession":
                    qs = qs.filter(job__project__entity=user.entity)
                elif class_name == "SessionParticipant":
                    qs = qs.filter(session__job__project__entity=user.entity)
                elif class_name == "SessionFeedback":
                    qs = qs.filter(session__job__project__entity=user.entity)
                elif class_name == "EstimationLog":
                    qs = qs.filter(job__project__entity=user.entity)

        # Role scoping
        role_code = _get_role_code(user)

        if role_code == "user":
            class_name = self.__class__.__name__
            if class_name == "SeriesViewSet":
                qs = qs.filter(project__user_assignments__user=user).distinct()
            elif class_name == "SeriesDubLanguageViewSet":
                qs = qs.filter(series__project__user_assignments__user=user).distinct()
            elif class_name == "SeasonViewSet":
                qs = qs.filter(series__project__user_assignments__user=user).distinct()
            elif class_name == "EpisodeViewSet":
                qs = qs.filter(series__project__user_assignments__user=user).distinct()
            elif class_name == "JobEpisodeMapViewSet":
                qs = qs.filter(job__project__user_assignments__user=user).distinct()
            elif class_name == "LanguageMasterCharacterViewSet":
                qs = qs.filter(series_dub_language__series__project__user_assignments__user=user).distinct()
            elif class_name == "SeriesMasterCharacterViewSet":
                qs = qs.filter(series__project__user_assignments__user=user).distinct()
            elif class_name == "SeriesMasterCharacterLinkViewSet":
                qs = qs.filter(series_master_character__series__project__user_assignments__user=user).distinct()
            elif class_name == "CharacterViewSet":
                qs = qs.filter(job_asset__project__user_assignments__user=user).distinct()
            elif class_name == "DialogueViewSet":
                qs = qs.filter(character__job_asset__project__user_assignments__user=user).distinct()
            elif class_name == "RecordingSessionViewSet":
                qs = qs.filter(job__project__user_assignments__user=user).distinct()
            elif class_name == "StudioBookingViewSet":
                qs = qs.filter(job__project__user_assignments__user=user).distinct()
            elif class_name == "JobCastingViewSet":
                qs = qs.filter(job__project__user_assignments__user=user).distinct()
            elif class_name == "SessionParticipantViewSet":
                qs = qs.filter(session__job__project__user_assignments__user=user).distinct()
            elif class_name == "SessionFeedbackViewSet":
                qs = qs.filter(session__job__project__user_assignments__user=user).distinct()
            elif class_name == "EstimationLogViewSet":
                qs = qs.filter(job__project__user_assignments__user=user).distinct()

        return qs

    def perform_create(self, serializer):
        user = self.request.user
        model = self.queryset.model if (self.queryset is not None and hasattr(self.queryset, "model")) else None
        if model:
            has_entity_field = any(f.name == "entity" for f in model._meta.fields)
            if has_entity_field and user.is_authenticated and user.entity:
                serializer.save(entity=user.entity)
                return
        serializer.save()

from rest_framework.permissions import AllowAny
class SeriesViewSet(SecuredModelViewSet):
    permission_classes = [AllowAny]

    from django.db.models import Count
    queryset = m.Series.objects.select_related("source_language").prefetch_related(
        "dub_languages__language"
    ).annotate(
        annotated_episode_count=Count("episodes", distinct=True),
        annotated_project_count=Count("episodes__job_maps__job", distinct=True)
    )
    serializer_class = s.SeriesSerializer
    parser_classes = (MultiPartParser, FormParser, JSONParser)

    def perform_destroy(self, instance):
        from django.db import transaction
        with transaction.atomic():
            project = instance.project
            super().perform_destroy(instance)
            if project:
                project.delete()


class SeriesDubLanguageViewSet(SecuredModelViewSet):
    queryset = m.SeriesDubLanguage.objects.all()
    serializer_class = s.SeriesDubLanguageSerializer
    filterset_fields = ["series"]


class SeasonViewSet(SecuredModelViewSet):
    queryset = m.Season.objects.all().order_by("season_number")
    serializer_class = s.SeasonSerializer
    filterset_fields = ["series"]


class EpisodeViewSet(SecuredModelViewSet):
    queryset = m.Episode.objects.all().order_by("episode_number")
    serializer_class = s.EpisodeSerializer
    filterset_fields = ["series", "season"]


class JobEpisodeMapViewSet(SecuredModelViewSet):
    queryset = m.JobEpisodeMap.objects.select_related(
        "job",
        "episode__series__source_language",
        "dub_language__language",
    )
    serializer_class = s.JobEpisodeMapSerializer
    filterset_fields = ["episode", "job"]


class LanguageMasterCharacterViewSet(SecuredModelViewSet):
    queryset = m.LanguageMasterCharacter.objects.all()
    serializer_class = s.LanguageMasterCharacterSerializer
    filterset_fields = ["series_dub_language"]

    @action(detail=False, methods=["get"])
    def duplicates(self, request):
        """GET .../language-master-character/duplicates/?series_dub_language=<id>"""
        dub_language = m.SeriesDubLanguage.objects.get(pk=request.query_params["series_dub_language"])
        pairs = find_duplicate_candidates(dub_language)
        return Response(
            [
                {
                    "character": s.LanguageMasterCharacterSerializer(p["character"]).data,
                    "candidate": s.LanguageMasterCharacterSerializer(p["candidate"]).data,
                    "score": p["score"],
                }
                for p in pairs
            ]
        )

    @action(detail=False, methods=["post"])
    def merge(self, request):
        """POST .../language-master-character/merge/ {keep, discard}"""
        keep = m.LanguageMasterCharacter.objects.get(pk=request.data["keep"])
        discard = m.LanguageMasterCharacter.objects.get(pk=request.data["discard"])
        merged = merge_master_characters(keep, discard)
        return Response(s.LanguageMasterCharacterSerializer(merged).data)


class SeriesMasterCharacterViewSet(SecuredModelViewSet):
    queryset = m.SeriesMasterCharacter.objects.all()
    serializer_class = s.SeriesMasterCharacterSerializer
    filterset_fields = ["series"]


class SeriesMasterCharacterLinkViewSet(SecuredModelViewSet):
    queryset = m.SeriesMasterCharacterLink.objects.all()
    serializer_class = s.SeriesMasterCharacterLinkSerializer
    filterset_fields = ["series_master_character", "language_master_character"]


class CharacterViewSet(SecuredModelViewSet):
    queryset = m.Character.objects.all()
    serializer_class = s.CharacterSerializer
    filterset_fields = ["job_asset"]


class DialogueViewSet(SecuredModelViewSet):
    queryset = m.Dialogue.objects.filter(is_deleted=False).order_by("script_order", "line_number")
    serializer_class = s.DialogueSerializer
    filterset_fields = ["character", "recorded", "character__job_asset"]

    @action(detail=True, methods=["post"])
    def record(self, request, pk=None):
        """POST .../dialogue/{id}/record/ {session}"""
        dialogue = self.get_object()
        session = m.RecordingSession.objects.get(pk=request.data["session"])
        dialogue.recorded = True
        dialogue.recorded_session = session
        dialogue.save(update_fields=["recorded", "recorded_session", "modified"])
        return Response(s.DialogueSerializer(dialogue).data)

    @action(detail=False, methods=["post"], url_path="bulk-record")
    def bulk_record(self, request):
        """
        POST .../dialogue/bulk-record/ {dialogue_ids: [...], recorded: bool, session?}
        Backs the completion-tracker's bulk "Mark Recorded" / "Mark Pending"
        action bar — one call for an arbitrary multi-selection instead of
        one request per line.
        """
        dialogue_ids = request.data.get("dialogue_ids", [])
        recorded = request.data.get("recorded", True)
        if not dialogue_ids:
            raise ValidationError({"dialogue_ids": "At least one dialogue id is required."})

        dialogues = m.Dialogue.objects.filter(pk__in=dialogue_ids)
        if recorded:
            session = m.RecordingSession.objects.get(pk=request.data["session"])
            dialogues.update(recorded=True, recorded_session=session)
        else:
            dialogues.update(recorded=False, recorded_session=None)

        return Response(s.DialogueSerializer(dialogues, many=True).data)

    @action(detail=True, methods=["post"])
    def translate(self, request, pk=None):
        """POST .../dialogue/{id}/translate/"""
        dialogue = self.get_object()
        
        character = dialogue.character
        if not character:
            raise ValidationError({"detail": "Dialogue character relationship is missing."})
            
        job_asset = character.job_asset
        if not job_asset:
            raise ValidationError({"detail": "Character job asset relationship is missing."})
            
        job = job_asset.job
        if not job:
            raise ValidationError({"detail": "Job asset job relationship is missing."})
            
        try:
            episode_map = job.episode_map
        except m.JobEpisodeMap.DoesNotExist:
            raise ValidationError({"detail": "Job episode map relationship is missing."})
            
        dub_language = episode_map.dub_language
        if not dub_language or not dub_language.language:
            raise ValidationError({"detail": "Target dub language could not be resolved."})
        target_lang = dub_language.language.language
        
        episode = episode_map.episode
        if not episode or not episode.series or not episode.series.source_language:
            raise ValidationError({"detail": "Source language could not be resolved."})
        source_lang = episode.series.source_language.language

        if not source_lang:
            raise ValidationError({"detail": "Source language name is empty."})
        if not target_lang:
            raise ValidationError({"detail": "Target language name is empty."})

        from .services.translation import translate_dialogue_text
        try:
            translated_content = translate_dialogue_text(dialogue.content, source_lang, target_lang)
        except Exception as exc:
            raise ValidationError({"detail": f"Gemini translation failed: {exc}"})

        return Response({"translated_content": translated_content})


class ActorViewSet(SecuredModelViewSet):
    queryset = m.Actor.objects.all()
    serializer_class = s.ActorSerializer
    filterset_fields = ["status"]


class WriterViewSet(SecuredModelViewSet):
    queryset = m.Writer.objects.all()
    serializer_class = s.WriterSerializer
    filterset_fields = ["is_active"]
    filter_backends = [filters.SearchFilter]
    search_fields = ["name", "email", "notes", "translation_pairs"]
    parser_classes = (MultiPartParser, FormParser, JSONParser)

    def perform_create(self, serializer):
        user = self.request.user
        if user.is_authenticated and user.entity:
            serializer.save(entity=user.entity)
        else:
            serializer.save()

    @action(detail=True, methods=["post"])
    def deactivate(self, request, pk=None):
        writer = self.get_object()
        writer.is_active = False
        writer.save(update_fields=["is_active", "modified"])
        return Response(self.get_serializer(writer).data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"])
    def reactivate(self, request, pk=None):
        writer = self.get_object()
        writer.is_active = True
        writer.save(update_fields=["is_active", "modified"])
        return Response(self.get_serializer(writer).data, status=status.HTTP_200_OK)


class TitleWriterAssignmentViewSet(SecuredModelViewSet):
    queryset = m.TitleWriterAssignment.objects.all()
    serializer_class = s.TitleWriterAssignmentSerializer
    filterset_fields = ["series", "writer"]

    def perform_create(self, serializer):
        user = self.request.user
        entity = user.entity if (user.is_authenticated and user.entity) else None
        serializer.save(assigned_by=user, entity=entity)


class LanguageCharacterActorHistoryViewSet(SecuredModelViewSet):
    queryset = m.LanguageCharacterActorHistory.objects.all()
    serializer_class = s.LanguageCharacterActorHistorySerializer
    filterset_fields = ["master_character", "actor", "is_current"]


class ActorPreviousWorkViewSet(SecuredModelViewSet):
    queryset = m.ActorPreviousWork.objects.all()
    serializer_class = s.ActorPreviousWorkSerializer
    filterset_fields = ["actor"]


class WriterHistoryViewSet(SecuredModelViewSet):
    queryset = m.WriterHistory.objects.all()
    serializer_class = s.WriterHistorySerializer
    filterset_fields = ["writer"]


class JobCastingViewSet(SecuredModelViewSet):
    queryset = m.JobCasting.objects.all()
    serializer_class = s.JobCastingSerializer
    filterset_fields = ["job", "actor", "status"]

    @action(detail=False, methods=["get"], url_path="auto-suggest")
    def auto_suggest(self, request, *args, **kwargs):
        """GET .../job-casting/auto-suggest/?job=<job_id>"""
        job = JobHeader.objects.get(pk=request.query_params["job"])
        return Response(auto_suggest_casting(job))

    @action(detail=False, methods=["post"], url_path="auto-inherit")
    def auto_inherit(self, request, *args, **kwargs):
        """
        POST .../job-casting/auto-inherit/ {job}
        Silently casts every character with continuity history the first
        time this is called for a job — mirrors the old app's automatic
        casting-inheritance on first Casting-tab visit. Safe to call every
        time the Casting page loads; it's a no-op after the first call.
        """
        job = JobHeader.objects.get(pk=request.data["job"])
        result = auto_inherit_casting(job)
        if result["auto_cast_count"] > 0:
            all_characters = list(characters_for_job(job))
            cast_count = m.JobCasting.objects.filter(job=job, character__in=all_characters).count()
            if all_characters and cast_count >= len(all_characters):
                for asset in JobAsset.objects.filter(job=job):
                    advance_stage(asset, "P001", status="completed", remarks="All characters cast")
        return Response(result)

    @action(detail=False, methods=["get"], url_path="actor-history")
    def actor_history(self, request, *args, **kwargs):
        """GET .../job-casting/actor-history/?character=<character_id>"""
        character = m.Character.objects.select_related("master_character").get(
            pk=request.query_params["character"]
        )
        return Response(actor_history_for_character(character.master_character))

    @action(detail=False, methods=["post"])
    def assign(self, request, *args, **kwargs):
        """POST .../job-casting/assign/ {job, character, actor, negotiated_rate?}"""
        data = request.data
        job = JobHeader.objects.get(pk=data["job"])
        character = m.Character.objects.get(pk=data["character"])
        actor = m.Actor.objects.get(pk=data["actor"])
        casting = assign_casting(
            job, character, actor,
            cost_per_line=data.get("negotiated_rate"),
            estimated_lines=data.get("estimated_lines"),
        )

        all_characters = list(characters_for_job(job))
        cast_count = m.JobCasting.objects.filter(job=job, character__in=all_characters).count()
        if all_characters and cast_count >= len(all_characters):
            for asset in JobAsset.objects.filter(job=job):
                advance_stage(asset, "P001", status="completed", remarks="All characters cast")

        return Response(s.JobCastingSerializer(casting).data, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=["get"], url_path="reuse-status")
    def reuse_status_view(self, request, *args, **kwargs):
        """GET .../job-casting/reuse-status/?job=<job_id>"""
        job = JobHeader.objects.get(pk=request.query_params["job"])
        return Response(reuse_status(job))


class StudioViewSet(SecuredModelViewSet):
    queryset = m.Studio.objects.all()
    serializer_class = s.StudioSerializer


class StudioRoomViewSet(SecuredModelViewSet):
    queryset = m.StudioRoom.objects.all()
    serializer_class = s.StudioRoomSerializer
    filterset_fields = ["studio"]

    @action(detail=True, methods=["get"])
    def availability(self, request, pk=None):
        """GET .../studio-room/{id}/availability/?start_date=YYYY-MM-DD&end_date=YYYY-MM-DD"""
        room = self.get_object()
        start_date = dt.date.fromisoformat(request.query_params["start_date"])
        end_date = dt.date.fromisoformat(request.query_params["end_date"])
        return Response(available_slots(room, start_date, end_date))


class RoomAvailabilityViewSet(SecuredModelViewSet):
    queryset = m.RoomAvailability.objects.all()
    serializer_class = s.RoomAvailabilitySerializer
    filterset_fields = ["room", "day_of_week"]


class StudioBookingViewSet(SecuredModelViewSet):
    queryset = m.StudioBooking.objects.all()
    serializer_class = s.StudioBookingSerializer
    filterset_fields = ["room", "job", "booking_status"]

    def perform_destroy(self, instance):
        delete_session_and_booking(booking=instance)

    @action(detail=False, methods=["post"], url_path="check-conflicts")
    def check_conflicts_view(self, request):
        """POST {room, booking_date, start_time, end_time, actor?, session_id?} -> {conflicts: [...]}"""
        data = request.data
        try:
            room = m.StudioRoom.objects.get(pk=data["room"])
            actor = m.Actor.objects.get(pk=data["actor"]) if data.get("actor") else None
            
            booking_date = dt.date.fromisoformat(data["booking_date"])
            start_time = dt.time.fromisoformat(data["start_time"])
            end_time = dt.time.fromisoformat(data["end_time"])
        except Exception as e:
            print(f"[DEBUG] check_conflicts_view parsing error: {e}")
            raise ValidationError({"detail": f"Invalid scheduling data format: {e}"})

        # Core Validations
        if booking_date < dt.date.today():
            raise ValidationError({"booking_date": "Cannot schedule a session in the past."})
        if end_time <= start_time:
            raise ValidationError({"end_time": "End time must be strictly after start time."})
        if booking_date == dt.date.today() and start_time < dt.datetime.now().time():
            raise ValidationError({"start_time": "Cannot schedule a session starting in the past today."})
            
        DAY_CODES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
        day_code = DAY_CODES[booking_date.weekday()]
        windows = m.RoomAvailability.objects.filter(room=room, day_of_week=day_code, status=1)
        if not windows.exists():
            raise ValidationError({"booking_date": f"Room {room.room_name} has no configured availability on {day_code}."})

        # Resolve exclude_booking_id from session_id if editing
        exclude_booking_id = None
        session_id = data.get("session_id")
        if session_id:
            try:
                session = m.RecordingSession.objects.get(pk=session_id)
                # Use the new direct link if it exists
                if hasattr(session, 'studio_booking') and session.studio_booking:
                    exclude_booking_id = session.studio_booking.pk
                else:
                    # Fallback for old sessions without direct link
                    booking = m.StudioBooking.objects.filter(
                        job=session.job,
                        booking_date=session.scheduled_date,
                        start_time=session.start_time,
                        end_time=session.end_time,
                    ).first()
                    if booking:
                        exclude_booking_id = booking.pk
            except m.RecordingSession.DoesNotExist:
                pass

        conflicts = check_conflicts(
            room,
            booking_date,
            start_time,
            end_time,
            actor=actor,
            exclude_booking_id=exclude_booking_id,
        )
        return Response({"conflicts": conflicts})

    @action(detail=False, methods=["post"], url_path="schedule-session")
    def schedule_session_view(self, request):
        """POST {room, job, booking_date, start_time, end_time, actor?, character?, notes?, session_id?, force?}"""
        data = request.data
        room = m.StudioRoom.objects.get(pk=data["room"])
        job = JobHeader.objects.get(pk=data["job"])
        actor = m.Actor.objects.get(pk=data["actor"]) if data.get("actor") else None
        character = m.Character.objects.get(pk=data["character"]) if data.get("character") else None
        booking_date = dt.date.fromisoformat(data["booking_date"])
        start_time = dt.time.fromisoformat(data["start_time"])
        end_time = dt.time.fromisoformat(data["end_time"])
        notes = data.get("notes")

        # 1. Past dates check
        if booking_date < dt.date.today():
            raise ValidationError({"booking_date": "Cannot schedule a session in the past."})
        # 2. End time chronology check
        if end_time <= start_time:
            raise ValidationError({"end_time": "End time must be strictly after start time."})
        # 3. Past start times check
        if booking_date == dt.date.today() and start_time < dt.datetime.now().time():
            raise ValidationError({"start_time": "Cannot schedule a session starting in the past today."})
            
        # 4. Room availability check
        DAY_CODES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
        day_code = DAY_CODES[booking_date.weekday()]
        windows = m.RoomAvailability.objects.filter(room=room, day_of_week=day_code, status=1)
        if not windows.exists():
            raise ValidationError({"booking_date": f"Room {room.room_name} has no configured availability on {day_code}."})

        session_id = data.get("session_id")
        
        # 5. Overlapping / operating hours conflict validations (Overridable via force=True)
        exclude_booking_id = None
        if session_id:
            try:
                session = m.RecordingSession.objects.get(pk=session_id)
                booking = m.StudioBooking.objects.filter(
                    job=session.job,
                    booking_date=session.scheduled_date,
                    start_time=session.start_time,
                    end_time=session.end_time,
                ).first()
                if booking:
                    exclude_booking_id = booking.pk
            except m.RecordingSession.DoesNotExist:
                pass

        force = data.get("force", False)
        conflicts = check_conflicts(
            room,
            booking_date,
            start_time,
            end_time,
            actor=actor,
            exclude_booking_id=exclude_booking_id,
        )
        if conflicts and not force:
            raise ValidationError({"conflicts": conflicts})

        if session_id:
            # UPDATE FLOW (EDITS AN EXISTING SESSION)
            session = m.RecordingSession.objects.get(pk=session_id)
            booking = m.StudioBooking.objects.filter(
                job=session.job,
                booking_date=session.scheduled_date,
                start_time=session.start_time,
                end_time=session.end_time,
            ).first()

            duration_hours = (
                datetime.combine(booking_date, end_time) - datetime.combine(booking_date, start_time)
            ).total_seconds() / 3600

            # Studio Cost
            studio_cost = float(PricingService.calculate_studio_cost(room, duration_hours))

            # Actor Cost
            actor_cost = 0.0
            if actor and character:
                casting = m.JobCasting.objects.filter(job=job, character=character, actor=actor).first()
                if casting:
                    actor_cost = PricingService.calculate_actor_cost(casting, duration_hours)

            total_cost = studio_cost + actor_cost

            with transaction.atomic():
                if booking:
                    booking.room = room
                    booking.booking_date = booking_date
                    booking.start_time = start_time
                    booking.end_time = end_time
                    booking.duration_hours = duration_hours
                    booking.total_cost = total_cost
                    booking.notes = notes
                    booking.save()

                session.actor = actor
                session.studio = room.studio
                session.character = character
                session.scheduled_date = booking_date
                session.start_time = start_time
                session.end_time = end_time
                session.estimated_duration = duration_hours * 60
                session.notes = notes
                session.save()

                m.SessionParticipant.objects.filter(session=session).delete()
                if actor is not None and character is not None:
                    m.SessionParticipant.objects.create(session=session, character=character, actor=actor)

            return Response(
                {
                    "booking": s.StudioBookingSerializer(booking).data if booking else None,
                    "session": s.RecordingSessionSerializer(session).data,
                },
                status=status.HTTP_200_OK,
            )

        else:
            # CREATE FLOW
            booking, session = schedule_session(
                room,
                job,
                booking_date,
                start_time,
                end_time,
                actor=actor,
                character=character,
                notes=notes,
            )
            # Link them directly
            booking.session = session
            booking.save()
            
            for asset in JobAsset.objects.filter(job=job):
                advance_stage(asset, "P002", status="completed", remarks=f"Session scheduled at {room}")
            return Response(
                {
                    "booking": s.StudioBookingSerializer(booking).data,
                    "session": s.RecordingSessionSerializer(session).data,
                },
                status=status.HTTP_201_CREATED,
            )


class RecordingSessionViewSet(SecuredModelViewSet):
    queryset = m.RecordingSession.objects.all()
    serializer_class = s.RecordingSessionSerializer
    filterset_fields = ["job", "studio", "status"]

    def perform_destroy(self, instance):
        delete_session_and_booking(session=instance)

    @action(detail=True, methods=["post"])
    def feedback(self, request, pk=None):
        """POST .../recording-session/{id}/feedback/ {actual_duration, retake_count, ...}"""
        session = self.get_object()
        data = {**request.data, "session": str(session.id)}
        instance = m.SessionFeedback.objects.filter(session=session).first()
        serializer = s.SessionFeedbackSerializer(instance, data=data, partial=instance is not None)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data, status=status.HTTP_201_CREATED if instance is None else status.HTTP_200_OK)

    @action(detail=True, methods=["post"])
    def complete(self, request, pk=None):
        """
        POST .../recording-session/{id}/complete/ — marks the session done
        and, once every session for the job is completed, advances the
        job's assets to Q001 (internal QC review).
        """
        session = self.get_object()
        session.status = "completed"
        session.save(update_fields=["status", "modified"])

        job = session.job
        if not m.RecordingSession.objects.filter(job=job).exclude(status="completed").exists():
            for asset in JobAsset.objects.filter(job=job):
                advance_stage(asset, "Q001", status="completed", remarks="All recording sessions completed")
        return Response(s.RecordingSessionSerializer(session).data)


class SessionParticipantViewSet(SecuredModelViewSet):
    queryset = m.SessionParticipant.objects.all()
    serializer_class = s.SessionParticipantSerializer
    filterset_fields = ["session"]


class SessionFeedbackViewSet(SecuredModelViewSet):
    queryset = m.SessionFeedback.objects.all()
    serializer_class = s.SessionFeedbackSerializer


class EstimationLogViewSet(SecuredModelViewSet):
    queryset = m.EstimationLog.objects.all()
    serializer_class = s.EstimationLogSerializer
    filterset_fields = ["job", "character"]


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def pricing_preview_api(request):
    """
    Unified backend pricing preview endpoint using PricingService.calculate_session_costs.
    """
    data = request.data
    job_casting_ids = data.get('job_casting_ids', [])
    room_id = data.get('room_id')
    start_time = data.get('start_time')
    end_time = data.get('end_time')
    estimated_duration = data.get('estimated_duration')

    duration_hours = 0.0
    if start_time and end_time:
        from datetime import datetime
        fmt = '%H:%M:%S' if len(str(start_time)) >= 8 else '%H:%M'
        try:
            t1 = datetime.strptime(str(start_time)[:8], fmt)
            t2 = datetime.strptime(str(end_time)[:8], fmt)
            duration_hours = (t2 - t1).total_seconds() / 3600.0
        except Exception:
            duration_hours = 0.0
    if duration_hours <= 0 and estimated_duration:
        duration_hours = float(estimated_duration) / 60.0
    if duration_hours <= 0:
        duration_hours = 4.0

    room = m.StudioRoom.objects.filter(pk=room_id).first() if room_id else None

    job = None
    if job_casting_ids:
        first_casting = m.JobCasting.objects.filter(pk=job_casting_ids[0]).first()
        if first_casting:
            job = first_casting.job

    class DummySession:
        def __init__(self, job_obj, casting_ids, room_obj, dur_hours):
            self.id = 'preview'
            self.job = job_obj
            self.job_id = job_obj.pk if job_obj else None
            self.estimated_duration = dur_hours * 60.0
            self.studio_booking = type('DummyBooking', (), {'room': room_obj})() if room_obj else None
            self.studio = room_obj.studio if room_obj and hasattr(room_obj, 'studio') else None
            self.actor = None
            self.character = None
            self.notes = f"Ensemble Castings: {','.join(casting_ids)}" if casting_ids else ""
            self.participants = type('DummyManager', (), {
                'exists': lambda: bool(casting_ids),
                'all': lambda: [
                    type('DummyP', (), {
                        'character': m.JobCasting.objects.filter(pk=jc_id).first().character if m.JobCasting.objects.filter(pk=jc_id).exists() else None,
                        'actor': m.JobCasting.objects.filter(pk=jc_id).first().actor if m.JobCasting.objects.filter(pk=jc_id).exists() else None,
                    }) for jc_id in casting_ids if m.JobCasting.objects.filter(pk=jc_id).exists()
                ]
            })()

    dummy_session = DummySession(job, job_casting_ids, room, duration_hours)
    costs = PricingService.calculate_session_costs(dummy_session)

    return Response({
        'actor_cost': costs['actor_cost'],
        'studio_cost': costs['studio_cost'],
        'total_cost': costs['total_cost'],
        'duration_hours': costs['duration_hours'],
        'actor_rates': costs['actor_rates'],
    })
