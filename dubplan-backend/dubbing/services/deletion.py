from django.db import transaction
from dubbing.models import RecordingSession, StudioBooking

@transaction.atomic
def delete_session_and_booking(session=None, booking=None):
    """
    Consolidated deletion authority for a paired RecordingSession and StudioBooking.
    Either a session or a booking must be provided to initiate the deletion.
    """
    if session:
        # Use direct relationship if available, otherwise fall back to field match
        booking = getattr(session, 'studio_booking', None)
        if booking:
            booking.delete()
        else:
            # Fallback for existing data without link
            StudioBooking.objects.filter(
                job=session.job,
                booking_date=session.scheduled_date,
                start_time=session.start_time,
                end_time=session.end_time,
            ).delete()
        session.delete()
    elif booking:
        # Use direct relationship if available
        session = booking.session
        if session:
            session.delete()
        else:
            # Fallback for existing data without link
            RecordingSession.objects.filter(
                job=booking.job,
                scheduled_date=booking.booking_date,
                start_time=booking.start_time,
                end_time=booking.end_time,
            ).delete()
        booking.delete()
