from django.urls import path
from rest_framework import routers

from . import views as v

router = routers.SimpleRouter()
router.register("series", v.SeriesViewSet, basename="Series")
router.register("series-dub-language", v.SeriesDubLanguageViewSet, basename="SeriesDubLanguage")
router.register("season", v.SeasonViewSet, basename="Season")
router.register("episode", v.EpisodeViewSet, basename="Episode")
router.register("job-episode-map", v.JobEpisodeMapViewSet, basename="JobEpisodeMap")
router.register("language-master-character", v.LanguageMasterCharacterViewSet, basename="LanguageMasterCharacter")
router.register("series-master-character", v.SeriesMasterCharacterViewSet, basename="SeriesMasterCharacter")
router.register(
    "series-master-character-link", v.SeriesMasterCharacterLinkViewSet, basename="SeriesMasterCharacterLink"
)
router.register("character", v.CharacterViewSet, basename="Character")
router.register("dialogue", v.DialogueViewSet, basename="Dialogue")
router.register("actor", v.ActorViewSet, basename="Actor")
router.register("writer", v.WriterViewSet, basename="Writer")
router.register("title-writer-assignment", v.TitleWriterAssignmentViewSet, basename="TitleWriterAssignment")
router.register(
    "language-character-actor-history",
    v.LanguageCharacterActorHistoryViewSet,
    basename="LanguageCharacterActorHistory",
)
router.register("actor-previous-work", v.ActorPreviousWorkViewSet, basename="ActorPreviousWork")
router.register("writer-history", v.WriterHistoryViewSet, basename="WriterHistory")
router.register("job-casting", v.JobCastingViewSet, basename="JobCasting")
router.register("studio", v.StudioViewSet, basename="Studio")
router.register("studio-room", v.StudioRoomViewSet, basename="StudioRoom")
router.register("room-availability", v.RoomAvailabilityViewSet, basename="RoomAvailability")
router.register("studio-booking", v.StudioBookingViewSet, basename="StudioBooking")
router.register("recording-session", v.RecordingSessionViewSet, basename="RecordingSession")
router.register("session-participant", v.SessionParticipantViewSet, basename="SessionParticipant")
router.register("session-feedback", v.SessionFeedbackViewSet, basename="SessionFeedback")
router.register("estimation-log", v.EstimationLogViewSet, basename="EstimationLog")

urlpatterns = router.urls + [
    path("pricing/preview/", v.pricing_preview_api, name="pricing-preview"),
]
