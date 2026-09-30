from django.db import transaction
from dubbing.models import RecordingSession, StudioBooking

@transaction.atomic
def delete_session_and_booking(session=None, booking=None):
    """
    Consolidated deletion authority for a paired RecordingSession and StudioBooking.
    Either a session or a booking must be provided to initiate the deletion.
    """
    if session:
        booking = getattr(session, 'studio_booking', None)
        if booking:
            booking.delete()
        session.delete()
    elif booking:
        session = booking.session
        if session:
            session.delete()
        booking.delete()
