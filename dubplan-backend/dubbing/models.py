from django.db import models
from django.core.exceptions import ValidationError

from internal.models import CustomTimeStampedModel, CustomTimeStampedActivatorModel, Language
from core.models import ProjectHeader, JobHeader, JobAsset


def series_poster_path(instance, filename):
    entity_code = instance.project.entity.code.lower() if (instance.project and instance.project.entity and instance.project.entity.code) else "default"
    return f"posters/{entity_code}/{filename}"


def writer_resume_path(instance, filename):
    entity_code = instance.entity.code.lower() if (instance.entity and instance.entity.code) else "default"
    return f"writer_resumes/{entity_code}/{filename}"


# =============================================================================
# Series / Season / Episode hierarchy
# No Panther equivalent — DubPlan-specific. Links into core.ProjectHeader
# non-invasively (FK lives here, pointing into core, never the reverse).
# =============================================================================

class Series(CustomTimeStampedActivatorModel):
    TYPE_CHOICES = (
        ("series", "Series"),
        ("movie", "Movie"),
    )

    name = models.CharField(max_length=200)
    description = models.TextField(null=True, blank=True)
    poster = models.FileField(upload_to=series_poster_path, null=True, blank=True)
    type = models.CharField(max_length=20, choices=TYPE_CHOICES, default="series")
    source_language = models.ForeignKey(
        Language, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    genre = models.CharField(max_length=100, null=True, blank=True)
    base_currency = models.CharField(max_length=10, null=True, blank=True)
    project = models.ForeignKey(
        ProjectHeader, on_delete=models.SET_NULL, null=True, blank=True, related_name="series"
    )
    entity = models.ForeignKey(
        "account.EntityMaster", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )

    def __str__(self):
        return self.name


class SeriesDubLanguage(CustomTimeStampedActivatorModel):
    series = models.ForeignKey(Series, on_delete=models.CASCADE, related_name="dub_languages")
    language = models.ForeignKey(Language, on_delete=models.CASCADE, related_name="+")

    class Meta:
        unique_together = ("series", "language")

    def __str__(self):
        return f"{self.series.name} -> {self.language}"


class Season(CustomTimeStampedActivatorModel):
    series = models.ForeignKey(Series, on_delete=models.CASCADE, related_name="seasons")
    season_number = models.PositiveIntegerField()
    title = models.CharField(max_length=200, null=True, blank=True)

    class Meta:
        unique_together = ("series", "season_number")
        ordering = ["season_number"]

    def __str__(self):
        return f"{self.series.name} S{self.season_number}"


class Episode(CustomTimeStampedActivatorModel):
    series = models.ForeignKey(Series, on_delete=models.CASCADE, related_name="episodes")
    season = models.ForeignKey(
        Season, on_delete=models.SET_NULL, null=True, blank=True, related_name="episodes"
    )
    episode_number = models.PositiveIntegerField()
    title = models.CharField(max_length=200, null=True, blank=True)

    class Meta:
        ordering = ["episode_number"]

    def __str__(self):
        return f"{self.series.name} E{self.episode_number}"


class JobEpisodeMap(CustomTimeStampedModel):
    """
    Replaces DubPlan's old `projects` table (one row per episode-per-dub-
    language work unit). Links a Panther-style JobHeader to the episode +
    target dub language it represents.
    """

    job = models.OneToOneField(JobHeader, on_delete=models.CASCADE, related_name="episode_map")
    episode = models.ForeignKey(Episode, on_delete=models.CASCADE, related_name="job_maps")
    dub_language = models.ForeignKey(SeriesDubLanguage, on_delete=models.CASCADE, related_name="job_maps")
    casting_initialized = models.BooleanField(default=False)

    def __str__(self):
        return f"{self.episode} / {self.dub_language.language}"


# =============================================================================
# Character continuity registry
# =============================================================================

class LanguageMasterCharacter(CustomTimeStampedActivatorModel):
    series_dub_language = models.ForeignKey(
        SeriesDubLanguage, on_delete=models.CASCADE, related_name="master_characters"
    )
    canonical_name = models.CharField(max_length=200)
    normalized_name = models.CharField(max_length=200)
    gender = models.CharField(max_length=20, null=True, blank=True)
    age_range = models.CharField(max_length=20, null=True, blank=True)
    tone = models.CharField(max_length=100, null=True, blank=True)
    personality = models.CharField(max_length=200, null=True, blank=True)
    role_type = models.CharField(max_length=50, null=True, blank=True)
    preferred_actor = models.ForeignKey(
        "dubbing.Actor", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    first_seen_episode = models.ForeignKey(
        Episode, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    last_seen_episode = models.ForeignKey(
        Episode, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    total_dialogue_count = models.PositiveIntegerField(default=0)
    total_word_count = models.PositiveIntegerField(default=0)

    class Meta:
        unique_together = ("series_dub_language", "normalized_name")

    def __str__(self):
        return self.canonical_name


class SeriesMasterCharacter(CustomTimeStampedActivatorModel):
    CREATION_SOURCE_CHOICES = (
        ("auto", "Auto-detected"),
        ("manual", "Manually created"),
    )

    series = models.ForeignKey(Series, on_delete=models.CASCADE, related_name="master_characters")
    canonical_name = models.CharField(max_length=200)
    role_type = models.CharField(max_length=50, null=True, blank=True)
    creation_source = models.CharField(max_length=20, choices=CREATION_SOURCE_CHOICES, default="auto")
    created_from_job = models.ForeignKey(
        JobHeader, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    appearance_count = models.PositiveIntegerField(default=0)
    dialogue_count = models.PositiveIntegerField(default=0)
    word_count = models.PositiveIntegerField(default=0)

    def __str__(self):
        return self.canonical_name


class SeriesMasterCharacterLink(CustomTimeStampedModel):
    series_master_character = models.ForeignKey(
        SeriesMasterCharacter, on_delete=models.CASCADE, related_name="links"
    )
    language_master_character = models.ForeignKey(
        LanguageMasterCharacter, on_delete=models.CASCADE, related_name="series_links"
    )
    language = models.ForeignKey(Language, on_delete=models.CASCADE, related_name="+")

    class Meta:
        unique_together = ("series_master_character", "language_master_character")


# =============================================================================
# Script execution: Character / Dialogue (materialized from JobAsset.process_data)
# =============================================================================

class Character(CustomTimeStampedModel):
    job_asset = models.ForeignKey(JobAsset, on_delete=models.CASCADE, related_name="characters")
    master_character = models.ForeignKey(
        LanguageMasterCharacter, on_delete=models.SET_NULL, null=True, blank=True, related_name="characters"
    )
    master_match_method = models.CharField(max_length=50, null=True, blank=True)
    master_match_confidence = models.FloatField(null=True, blank=True)
    name = models.CharField(max_length=200)
    gender = models.CharField(max_length=20, null=True, blank=True)
    age_range = models.CharField(max_length=20, null=True, blank=True)
    tone = models.TextField(null=True, blank=True)
    personality = models.TextField(null=True, blank=True)
    emotional_intensity = models.CharField(max_length=50, null=True, blank=True)
    dialogue_count = models.PositiveIntegerField(default=0)
    word_count = models.PositiveIntegerField(default=0)
    role_type = models.CharField(max_length=50, null=True, blank=True)
    is_narrator = models.BooleanField(default=False)
    has_songs = models.BooleanField(default=False)
    
    # AI video character profiling enrichment fields
    appearance = models.TextField(null=True, blank=True)
    clothing = models.TextField(null=True, blank=True)
    video_confidence = models.FloatField(null=True, blank=True)
    visible_in_video = models.BooleanField(null=True, blank=True)

    class Meta:
        indexes = [models.Index(fields=["job_asset"])]

    def __str__(self):
        return self.name


class Dialogue(CustomTimeStampedModel):
    character = models.ForeignKey(Character, on_delete=models.CASCADE, related_name="dialogues")
    line_number = models.PositiveIntegerField()
    script_order = models.PositiveIntegerField(null=True, blank=True)
    content = models.TextField()
    original_text = models.TextField(null=True, blank=True)
    translated_text = models.TextField(null=True, blank=True)
    word_count = models.PositiveIntegerField(default=0)
    is_song = models.BooleanField(default=False)
    emotional_tag = models.CharField(max_length=100, null=True, blank=True)
    start_time = models.FloatField(null=True, blank=True)
    end_time = models.FloatField(null=True, blank=True)
    transcript_text = models.TextField(null=True, blank=True)
    mismatch_status = models.CharField(
        max_length=50,
        choices=[
            ('match', 'Match'),
            ('text_mismatch', 'Text Mismatch'),
            ('script_omission', 'Script Omission'),
            ('media_omission', 'Media Omission')
        ],
        default='match'
    )
    confidence = models.FloatField(null=True, blank=True)
    recorded = models.BooleanField(default=False)
    recorded_session = models.ForeignKey(
        "dubbing.RecordingSession", on_delete=models.SET_NULL, null=True, blank=True, related_name="dialogues"
    )
    is_deleted = models.BooleanField(default=False)

    class Meta:
        ordering = ["script_order", "line_number"]
        indexes = [models.Index(fields=["character", "line_number"])]

    def __str__(self):
        return f"{self.character.name} L{self.line_number}"

    def soft_delete(self):
        self.is_deleted = True
        self.save(update_fields=["is_deleted", "modified"])

    def restore(self):
        self.is_deleted = False
        self.save(update_fields=["is_deleted", "modified"])


class DialogueTranslationVersion(CustomTimeStampedModel):
    dialogue = models.ForeignKey(
        "dubbing.Dialogue", on_delete=models.CASCADE, related_name="versions"
    )
    translated_text = models.TextField(null=True, blank=True)
    edited_by = models.ForeignKey(
        "account.User", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    version_number = models.PositiveIntegerField()

    class Meta:
        ordering = ["version_number"]

    def __str__(self):
        return f"{self.dialogue} V{self.version_number}"


# =============================================================================
# Casting / Actor pool
# =============================================================================

class Actor(CustomTimeStampedModel):
    # Matches the old DubPlan app's exact status vocabulary — these specific
    # values are what the casting UI's availability-warning badges key off.
    STATUS_CHOICES = (
        ("active", "Active"),
        ("unavailable", "Unavailable"),
        ("contract_ended", "Contract Ended"),
        ("retired", "Retired"),
        ("deceased", "Deceased"),
    )
    WARNING_STATUSES = {"unavailable", "contract_ended", "retired", "deceased"}

    name = models.CharField(max_length=200)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="active")
    gender = models.CharField(max_length=20, null=True, blank=True)
    age_range = models.CharField(max_length=20, null=True, blank=True)
    languages = models.ManyToManyField(Language, blank=True, related_name="actors")
    voice_tone = models.CharField(max_length=100, null=True, blank=True)
    accent = models.CharField(max_length=100, null=True, blank=True)
    currency = models.CharField(max_length=10, null=True, blank=True)
    cost_per_hour = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    performance_rating = models.FloatField(null=True, blank=True)
    avg_retake_rate = models.FloatField(null=True, blank=True)
    email = models.EmailField(null=True, blank=True)
    phone = models.CharField(max_length=20, null=True, blank=True)
    notes = models.TextField(null=True, blank=True)
    entity = models.ForeignKey(
        "account.EntityMaster", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )

    def __str__(self):
        return self.name


class LanguageCharacterActorHistory(CustomTimeStampedModel):
    master_character = models.ForeignKey(
        LanguageMasterCharacter, on_delete=models.CASCADE, related_name="actor_history"
    )
    actor = models.ForeignKey(Actor, on_delete=models.CASCADE, related_name="character_history")
    job = models.ForeignKey(
        JobHeader, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    start_episode = models.ForeignKey(
        Episode, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    end_episode = models.ForeignKey(
        Episode, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    cost_per_line = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    is_current = models.BooleanField(default=True)

    class Meta:
        verbose_name_plural = "Language character actor histories"
        indexes = [models.Index(fields=["actor", "master_character"]), models.Index(fields=["job"])]

    def __str__(self):
        return f"{self.master_character} -> {self.actor}"


class ActorPreviousWork(CustomTimeStampedModel):
    actor = models.ForeignKey(Actor, on_delete=models.CASCADE, related_name="previous_work")
    project_title = models.CharField(max_length=200)
    character_name = models.CharField(max_length=200, null=True, blank=True)
    role_type = models.CharField(max_length=50, null=True, blank=True)
    language = models.CharField(max_length=100, null=True, blank=True)
    studio = models.CharField(max_length=200, null=True, blank=True)
    director = models.CharField(max_length=200, null=True, blank=True)
    year = models.PositiveIntegerField(null=True, blank=True)
    episode_count = models.PositiveIntegerField(null=True, blank=True)
    work_status = models.CharField(max_length=50, null=True, blank=True)
    notes = models.TextField(null=True, blank=True)
    source_type = models.CharField(max_length=50, null=True, blank=True)
    job = models.ForeignKey(
        JobHeader, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    casting = models.ForeignKey(
        "dubbing.JobCasting", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    cost_per_hour = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)

    def __str__(self):
        return f"{self.actor} - {self.project_title}"


class WriterHistory(CustomTimeStampedModel):
    CONTENT_TYPE_CHOICES = (
        ("series", "Series"),
        ("movie", "Movie"),
    )
    writer = models.ForeignKey("dubbing.Writer", on_delete=models.CASCADE, related_name="history")
    content_type = models.CharField(max_length=20, choices=CONTENT_TYPE_CHOICES, default="series")
    project_title = models.CharField(max_length=200)
    role_type = models.CharField(max_length=50, null=True, blank=True)
    language = models.CharField(max_length=100, null=True, blank=True)
    year = models.PositiveIntegerField(null=True, blank=True)
    episode_count = models.PositiveIntegerField(null=True, blank=True)
    cost_per_episode = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    notes = models.TextField(null=True, blank=True)
    entity = models.ForeignKey(
        "account.EntityMaster", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )

    def clean(self):
        super().clean()
        if self.content_type == "movie":
            self.episode_count = 1
        elif self.content_type == "series" and (not self.episode_count or self.episode_count < 1):
            raise ValidationError({"episode_count": "Episode count must be greater than 0 for series."})

    def save(self, *args, **kwargs):
        self.full_clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.writer.name} - {self.project_title} ({self.content_type})"


class Writer(CustomTimeStampedModel):
    """
    Translation / localisation writer profile.
    Separate from Actor — shares no DB table but shares the same entity-level
    tenant-isolation approach.
    """

    SKILL_CHOICES = (
        ("dialogue_translation",  "Dialogue Translation"),
        ("subtitle_translation",  "Subtitle Translation"),
        ("localization",          "Localization"),
        ("proofreading",          "Proofreading"),
        ("qc",                    "QC"),
    )

    name                = models.CharField(max_length=200)
    email               = models.EmailField(null=True, blank=True)
    phone               = models.CharField(max_length=30, null=True, blank=True)
    languages           = models.ManyToManyField(Language, blank=True, related_name="writers")
    translation_pairs   = models.CharField(
        max_length=500, null=True, blank=True,
        help_text="e.g. 'Japanese → Hindi, Japanese → Tamil'"
    )
    years_of_experience = models.PositiveIntegerField(null=True, blank=True)
    notes               = models.TextField(null=True, blank=True)
    is_active           = models.BooleanField(default=True)
    # Professional skills — stored as a comma-joined string of SKILL_CHOICES keys
    skills              = models.CharField(max_length=500, null=True, blank=True)
    portfolio_url       = models.URLField(max_length=500, null=True, blank=True)
    resume              = models.FileField(upload_to=writer_resume_path, null=True, blank=True)
    rate_per_episode    = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    entity              = models.ForeignKey(
        "account.EntityMaster", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )

    def __str__(self):
        return self.name


class TitleWriterAssignment(CustomTimeStampedModel):
    series = models.ForeignKey(
        "dubbing.Series", on_delete=models.CASCADE, related_name="writer_assignments"
    )
    writer = models.ForeignKey(
        "dubbing.Writer", on_delete=models.CASCADE, related_name="title_assignments"
    )
    assigned_by = models.ForeignKey(
        "account.User", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    status = models.CharField(max_length=20, default="active")
    entity = models.ForeignKey(
        "account.EntityMaster", on_delete=models.CASCADE, related_name="+"
    )

    class Meta:
        unique_together = ("series", "writer")

    def __str__(self):
        return f"{self.writer.name} assigned to {self.series.name}"


class JobCasting(CustomTimeStampedModel):
    STATUS_CHOICES = (
        ("proposed", "Proposed"),
        ("assigned", "Assigned"),
        ("confirmed", "Confirmed"),
        ("recorded", "Recorded"),
        ("completed", "Completed"),
    )

    job = models.ForeignKey(JobHeader, on_delete=models.CASCADE, related_name="castings")
    character = models.ForeignKey(Character, on_delete=models.CASCADE, related_name="castings")
    actor = models.ForeignKey(Actor, on_delete=models.CASCADE, related_name="castings")
    is_reused = models.BooleanField(default=False)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="proposed")
    notes = models.TextField(null=True, blank=True)
    negotiated_rate = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)

    class Meta:
        unique_together = ("job", "character")
        indexes = [models.Index(fields=["job", "actor"])]

    def __str__(self):
        return f"{self.character} -> {self.actor} ({self.job})"


# =============================================================================
# Studio & scheduling
# =============================================================================

class Studio(CustomTimeStampedActivatorModel):
    name = models.CharField(max_length=200)
    location = models.CharField(max_length=200, null=True, blank=True)
    room_count = models.PositiveIntegerField(default=0)
    hourly_rate = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    operating_start = models.TimeField(null=True, blank=True)
    operating_end = models.TimeField(null=True, blank=True)
    time_zone = models.CharField(max_length=50, null=True, blank=True)
    currency = models.CharField(max_length=10, null=True, blank=True)
    notes = models.TextField(null=True, blank=True)
    entity = models.ForeignKey(
        "account.EntityMaster", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )

    def __str__(self):
        return self.name


class StudioRoom(CustomTimeStampedActivatorModel):
    studio = models.ForeignKey(Studio, on_delete=models.CASCADE, related_name="rooms")
    room_name = models.CharField(max_length=100)
    room_type = models.CharField(max_length=50, null=True, blank=True)
    capacity = models.PositiveIntegerField(null=True, blank=True)
    hourly_cost = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    default_engineer = models.CharField(max_length=200, null=True, blank=True)

    def __str__(self):
        return f"{self.studio.name} / {self.room_name}"

    @property
    def effective_hourly_cost(self):
        if self.studio and self.studio.hourly_rate is not None:
            return self.studio.hourly_rate
        return self.hourly_cost or Decimal('0.00')


class RoomAvailability(CustomTimeStampedActivatorModel):
    DAY_CHOICES = (
        ("Mon", "Monday"), ("Tue", "Tuesday"), ("Wed", "Wednesday"),
        ("Thu", "Thursday"), ("Fri", "Friday"), ("Sat", "Saturday"), ("Sun", "Sunday"),
    )

    room = models.ForeignKey(StudioRoom, on_delete=models.CASCADE, related_name="availability")
    day_of_week = models.CharField(max_length=3, choices=DAY_CHOICES)
    start_time = models.TimeField()
    end_time = models.TimeField()

    class Meta:
        indexes = [models.Index(fields=["room", "day_of_week"])]

    def __str__(self):
        return f"{self.room} {self.day_of_week} {self.start_time}-{self.end_time}"


class StudioBooking(CustomTimeStampedModel):
    STATUS_CHOICES = (
        ("tentative", "Tentative"),
        ("confirmed", "Confirmed"),
        ("cancelled", "Cancelled"),
        ("completed", "Completed"),
    )

    room = models.ForeignKey(StudioRoom, on_delete=models.CASCADE, related_name="bookings")
    job = models.ForeignKey(
        JobHeader, on_delete=models.SET_NULL, null=True, blank=True, related_name="studio_bookings"
    )
    episode = models.ForeignKey(
        Episode, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    booking_date = models.DateField()
    start_time = models.TimeField()
    end_time = models.TimeField()
    duration_hours = models.FloatField(null=True, blank=True)
    total_cost = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    booking_status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="tentative")
    session = models.OneToOneField(
        'dubbing.RecordingSession', on_delete=models.CASCADE, null=True, blank=True, related_name="studio_booking"
    )
    notes = models.TextField(null=True, blank=True)

    class Meta:
        indexes = [models.Index(fields=["room", "booking_date"])]

    def __str__(self):
        return f"{self.room} @ {self.booking_date} {self.start_time}"


# =============================================================================
# Recording sessions
# =============================================================================

class RecordingSession(CustomTimeStampedModel):
    STATUS_CHOICES = (
        ("scheduled", "Scheduled"),
        ("in-progress", "In Progress"),
        ("completed", "Completed"),
        ("cancelled", "Cancelled"),
    )

    job = models.ForeignKey(JobHeader, on_delete=models.CASCADE, related_name="recording_sessions")
    actor = models.ForeignKey(
        Actor, on_delete=models.SET_NULL, null=True, blank=True, related_name="recording_sessions"
    )
    studio = models.ForeignKey(Studio, on_delete=models.CASCADE, related_name="recording_sessions")
    character = models.ForeignKey(
        Character, on_delete=models.SET_NULL, null=True, blank=True, related_name="recording_sessions"
    )
    scheduled_date = models.DateField(null=True, blank=True)
    start_time = models.TimeField(null=True, blank=True)
    end_time = models.TimeField(null=True, blank=True)
    estimated_duration = models.FloatField(null=True, blank=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="scheduled")
    notes = models.TextField(null=True, blank=True)

    class Meta:
        indexes = [models.Index(fields=["job", "status"])]

    def __str__(self):
        return f"Session<{self.id}> {self.job}"


class SessionParticipant(CustomTimeStampedModel):
    session = models.ForeignKey(RecordingSession, on_delete=models.CASCADE, related_name="participants")
    character = models.ForeignKey(Character, on_delete=models.CASCADE, related_name="+")
    actor = models.ForeignKey(Actor, on_delete=models.CASCADE, related_name="+")

    def __str__(self):
        return f"{self.session} / {self.actor}"


class SessionFeedback(CustomTimeStampedModel):
    session = models.OneToOneField(RecordingSession, on_delete=models.CASCADE, related_name="feedback")
    actual_duration = models.FloatField(null=True, blank=True)
    retake_count = models.PositiveIntegerField(default=0)
    complexity_level = models.CharField(max_length=50, null=True, blank=True)
    performance_score = models.FloatField(null=True, blank=True)
    sync_difficulty = models.CharField(max_length=50, null=True, blank=True)
    notes = models.TextField(null=True, blank=True)

    def __str__(self):
        return f"Feedback for {self.session}"


# =============================================================================
# Cost estimation
# =============================================================================

class EstimationLog(CustomTimeStampedModel):
    job = models.ForeignKey(JobHeader, on_delete=models.CASCADE, related_name="estimation_logs")
    character = models.ForeignKey(
        Character, on_delete=models.SET_NULL, null=True, blank=True, related_name="estimation_logs"
    )
    estimated_minutes = models.FloatField(null=True, blank=True)
    actual_minutes = models.FloatField(null=True, blank=True)
    deviation = models.FloatField(null=True, blank=True)
    language = models.CharField(max_length=100, null=True, blank=True)
    genre = models.CharField(max_length=100, null=True, blank=True)
    version = models.PositiveIntegerField(default=1)

    def __str__(self):
        return f"EstimationLog<{self.id}> {self.job}"
