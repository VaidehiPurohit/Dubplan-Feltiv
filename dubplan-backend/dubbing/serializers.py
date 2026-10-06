from rest_framework import serializers
from internal.serializers import HashIdModelSerializer
from dubbing.services import PricingService
from . import models as m


class _AutoSerializer(HashIdModelSerializer):
    """Base for the plain CRUD serializers below — all fields, timestamps read-only."""

    class Meta:
        fields = "__all__"
        read_only_fields = ("created", "modified")


class SeriesDubLanguageDetailSerializer(HashIdModelSerializer):
    language_name = serializers.CharField(source="language.language", read_only=True)
    lang_code = serializers.CharField(source="language.lang_code", read_only=True)

    class Meta:
        model = m.SeriesDubLanguage
        fields = ("id", "language", "language_name", "lang_code")


class SeriesSerializer(_AutoSerializer):
    dub_languages = SeriesDubLanguageDetailSerializer(many=True, read_only=True)
    dub_language_ids = serializers.ListField(
        child=serializers.CharField(), write_only=True, required=False
    )
    episode_count = serializers.SerializerMethodField(read_only=True)
    project_count = serializers.SerializerMethodField(read_only=True)
    source_language_name = serializers.CharField(source="source_language.language", read_only=True)
    source_language_code = serializers.CharField(source="source_language.lang_code", read_only=True)

    class Meta(_AutoSerializer.Meta):
        model = m.Series

    def get_episode_count(self, obj):
        if hasattr(obj, "annotated_episode_count"):
            return obj.annotated_episode_count
        return obj.episodes.count()

    def get_project_count(self, obj):
        if hasattr(obj, "annotated_project_count"):
            return obj.annotated_project_count
        return m.JobEpisodeMap.objects.filter(episode__series=obj).values('job').distinct().count()

    def create(self, validated_data):
        dub_language_ids = validated_data.pop("dub_language_ids", [])
        series = super().create(validated_data)
        for lang_id in dub_language_ids:
            try:
                lang = m.Language.objects.get(pk=lang_id)
            except m.Language.DoesNotExist:
                raise serializers.ValidationError({"dub_language_ids": f"Language with ID '{lang_id}' does not exist."})
            m.SeriesDubLanguage.objects.create(series=series, language=lang)
        return series

    def update(self, instance, validated_data):
        dub_language_ids = validated_data.pop("dub_language_ids", None)
        series = super().update(instance, validated_data)
        if dub_language_ids is not None:
            current_langs = {dl.language.id: dl for dl in instance.dub_languages.all()}
            new_langs_resolved = []
            for lang_id in dub_language_ids:
                try:
                    lang = m.Language.objects.get(pk=lang_id)
                except m.Language.DoesNotExist:
                    raise serializers.ValidationError({"dub_language_ids": f"Language with ID '{lang_id}' does not exist."})
                new_langs_resolved.append(lang)
            
            new_lang_ids = {l.id for l in new_langs_resolved}
            for lang_id, dl in current_langs.items():
                if lang_id not in new_lang_ids:
                    dl.delete()
                    
            for lang in new_langs_resolved:
                if lang.id not in current_langs:
                    m.SeriesDubLanguage.objects.create(series=series, language=lang)
                    
        return series


class SeriesDubLanguageSerializer(_AutoSerializer):
    class Meta(_AutoSerializer.Meta):
        model = m.SeriesDubLanguage


class SeasonSerializer(_AutoSerializer):
    class Meta(_AutoSerializer.Meta):
        model = m.Season


class EpisodeSerializer(_AutoSerializer):
    class Meta(_AutoSerializer.Meta):
        model = m.Episode


class JobEpisodeMapSerializer(_AutoSerializer):
    job_name = serializers.CharField(source="job.name", read_only=True)
    episode_number = serializers.IntegerField(source="episode.episode_number", read_only=True)
    season_number = serializers.IntegerField(source="episode.season.season_number", read_only=True, allow_null=True)
    episode_title = serializers.CharField(source="episode.title", read_only=True)
    series_name = serializers.CharField(source="episode.series.name", read_only=True)
    series_id = serializers.CharField(source="episode.series.id", read_only=True)
    series_type = serializers.CharField(source="episode.series.type", read_only=True)
    language_name = serializers.CharField(source="dub_language.language.language", read_only=True)
    language_code = serializers.CharField(source="dub_language.language.lang_code", read_only=True)
    source_language_name = serializers.CharField(source="episode.series.source_language.language", read_only=True, allow_null=True)
    source_language_code = serializers.CharField(source="episode.series.source_language.lang_code", read_only=True, allow_null=True)

    class Meta(_AutoSerializer.Meta):
        model = m.JobEpisodeMap


class LanguageMasterCharacterSerializer(_AutoSerializer):
    class Meta(_AutoSerializer.Meta):
        model = m.LanguageMasterCharacter


class SeriesMasterCharacterSerializer(_AutoSerializer):
    class Meta(_AutoSerializer.Meta):
        model = m.SeriesMasterCharacter


class SeriesMasterCharacterLinkSerializer(_AutoSerializer):
    class Meta(_AutoSerializer.Meta):
        model = m.SeriesMasterCharacterLink


class CharacterSerializer(_AutoSerializer):
    class Meta(_AutoSerializer.Meta):
        model = m.Character


class DialogueTranslationVersionSerializer(_AutoSerializer):
    edited_by_name = serializers.CharField(source="edited_by.email", read_only=True)

    class Meta(_AutoSerializer.Meta):
        model = m.DialogueTranslationVersion


class DialogueSerializer(_AutoSerializer):
    versions = DialogueTranslationVersionSerializer(many=True, read_only=True)

    class Meta(_AutoSerializer.Meta):
        model = m.Dialogue

    def create(self, validated_data):
        if "original_text" not in validated_data or not validated_data["original_text"]:
            validated_data["original_text"] = validated_data.get("content", "")
        return super().create(validated_data)

    def update(self, instance, validated_data):
        translated_text = validated_data.get("translated_text", None)
        request = self.context.get("request")
        user = request.user if request and request.user.is_authenticated else None

        if not instance.original_text:
            instance.original_text = instance.content or ""

        if translated_text is not None and instance.translated_text != translated_text:
            version_count = instance.versions.count()
            m.DialogueTranslationVersion.objects.create(
                dialogue=instance,
                translated_text=instance.translated_text or "",
                edited_by=user,
                version_number=version_count + 1
            )
        return super().update(instance, validated_data)


class ActorSerializer(_AutoSerializer):
    class Meta(_AutoSerializer.Meta):
        model = m.Actor
        # Financial fields to hide from Standard Users
        financial_fields = ['cost_per_hour']


class WriterSerializer(_AutoSerializer):
    skills = serializers.ListField(child=serializers.CharField(), required=False, allow_null=True)

    class Meta(_AutoSerializer.Meta):
        model = m.Writer
        # Financial fields to hide from Standard Users
        financial_fields = ['rate_per_episode']

    def to_representation(self, instance):
        ret = super().to_representation(instance)
        skills_str = instance.skills
        if skills_str:
            ret["skills"] = [s.strip() for s in skills_str.split(",") if s.strip()]
        else:
            ret["skills"] = []
        return ret

    def validate_skills(self, value):
        if value is None:
            return ""
        return ",".join(filter(None, [s.strip() for s in value if isinstance(s, str)]))


class TitleWriterAssignmentSerializer(_AutoSerializer):
    writer_details = WriterSerializer(source="writer", read_only=True)

    class Meta(_AutoSerializer.Meta):
        model = m.TitleWriterAssignment
        read_only_fields = _AutoSerializer.Meta.read_only_fields + ("assigned_by", "entity")


class LanguageCharacterActorHistorySerializer(_AutoSerializer):
    class Meta(_AutoSerializer.Meta):
        model = m.LanguageCharacterActorHistory
        # Financial fields to hide from Standard Users
        financial_fields = ['cost_per_line']


class ActorPreviousWorkSerializer(_AutoSerializer):
    class Meta(_AutoSerializer.Meta):
        model = m.ActorPreviousWork


class WriterHistorySerializer(_AutoSerializer):
    class Meta(_AutoSerializer.Meta):
        model = m.WriterHistory
        financial_fields = ['cost_per_episode']


class JobCastingSerializer(_AutoSerializer):
    class Meta(_AutoSerializer.Meta):
        model = m.JobCasting
        # Financial fields to hide from Standard Users
        financial_fields = ['negotiated_rate']


class StudioSerializer(_AutoSerializer):
    class Meta(_AutoSerializer.Meta):
        model = m.Studio
        # Financial fields to hide from Standard Users
        financial_fields = ['hourly_rate']


class StudioRoomSerializer(_AutoSerializer):
    hourly_cost = serializers.SerializerMethodField()

    class Meta(_AutoSerializer.Meta):
        model = m.StudioRoom
        fields = '__all__'

    def get_hourly_cost(self, obj):
        return float(obj.effective_hourly_cost)


class RoomAvailabilitySerializer(_AutoSerializer):
    class Meta(_AutoSerializer.Meta):
        model = m.RoomAvailability


class StudioBookingSerializer(_AutoSerializer):
    total_cost = serializers.SerializerMethodField()

    class Meta(_AutoSerializer.Meta):
        model = m.StudioBooking
        fields = '__all__'

    def get_total_cost(self, obj):
        if hasattr(obj, 'session') and obj.session:
            costs = PricingService.calculate_session_costs(obj.session)
            return costs['total_cost']
        return float(obj.total_cost or 0)


class RecordingSessionSerializer(_AutoSerializer):
    actor_cost = serializers.SerializerMethodField()
    studio_cost = serializers.SerializerMethodField()
    total_cost = serializers.SerializerMethodField()
    actor_rates = serializers.SerializerMethodField()

    class Meta(_AutoSerializer.Meta):
        model = m.RecordingSession
        fields = '__all__'

    def get_actor_cost(self, obj):
        costs = PricingService.calculate_session_costs(obj)
        return costs['actor_cost']

    def get_studio_cost(self, obj):
        costs = PricingService.calculate_session_costs(obj)
        return costs['studio_cost']

    def get_total_cost(self, obj):
        costs = PricingService.calculate_session_costs(obj)
        return costs['total_cost']

    def get_actor_rates(self, obj):
        costs = PricingService.calculate_session_costs(obj)
        return costs['actor_rates']


class SessionParticipantSerializer(_AutoSerializer):
    class Meta(_AutoSerializer.Meta):
        model = m.SessionParticipant


class SessionFeedbackSerializer(_AutoSerializer):
    class Meta(_AutoSerializer.Meta):
        model = m.SessionFeedback


class EstimationLogSerializer(_AutoSerializer):
    class Meta(_AutoSerializer.Meta):
        model = m.EstimationLog
