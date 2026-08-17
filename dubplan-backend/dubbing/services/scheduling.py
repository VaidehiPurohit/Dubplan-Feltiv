"""
Studio scheduling: booking a room + creating the matching RecordingSession in
one call, with conflict detection against (a) the room's own bookings, (b)
the assigned actor's bookings across ANY room at an overlapping time, and (c)
the room's configured operating-hours (RoomAvailability) — a soft warning,
not a hard block, since real studios sometimes run outside standard hours.
"""

from datetime import datetime

from django.db import transaction

from dubbing.models import RoomAvailability, StudioBooking, RecordingSession, SessionParticipant, JobCasting

DAY_CODES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


def _overlaps(start1, end1, start2, end2):
    return start1 < end2 and start2 < end1


def check_conflicts(room, booking_date, start_time, end_time, actor=None, exclude_booking_id=None):
    """Returns a list of human-readable conflict reasons (empty = no conflicts)."""
    conflicts = []

    room_bookings = StudioBooking.objects.filter(
        room=room, booking_date=booking_date
    ).exclude(booking_status="cancelled")
    if exclude_booking_id:
        room_bookings = room_bookings.exclude(pk=exclude_booking_id)
    for booking in room_bookings:
        if _overlaps(start_time, end_time, booking.start_time, booking.end_time):
            conflicts.append(
                f"Room {room.room_name} already booked {booking.start_time}-{booking.end_time} on {booking_date}"
            )

    if actor is not None:
        actor_sessions = RecordingSession.objects.filter(
            actor=actor, scheduled_date=booking_date
        ).exclude(status="cancelled")
        for session in actor_sessions:
            if session.start_time and session.end_time and _overlaps(
                start_time, end_time, session.start_time, session.end_time
            ):
                conflicts.append(
                    f"Actor {actor.name} already scheduled {session.start_time}-{session.end_time} on {booking_date}"
                )

    day_code = DAY_CODES[booking_date.weekday()]
    windows = RoomAvailability.objects.filter(room=room, day_of_week=day_code, status=1)
    if windows.exists():
        within_hours = any(w.start_time <= start_time and end_time <= w.end_time for w in windows)
        if not within_hours:
            conflicts.append(
                f"{start_time}-{end_time} is outside {room.room_name}'s configured hours for {day_code} (warning only)"
            )

    return conflicts


@transaction.atomic
def schedule_session(room, job, booking_date, start_time, end_time, actor=None, character=None, notes=None):
    """
    Creates a StudioBooking + matching RecordingSession together. Does NOT
    block on conflicts (real-world scheduling often needs to override a
    warning) — callers should call check_conflicts() first and surface them
    to the user, then call this once confirmed.
    """
    duration_hours = (
        datetime.combine(booking_date, end_time) - datetime.combine(booking_date, start_time)
    ).total_seconds() / 3600

    # Studio Cost
    studio_hourly_cost = float(room.hourly_cost or 0)
    studio_cost = studio_hourly_cost * duration_hours

    # Actor Cost (strictly hourlyRate * duration_hours)
    actor_cost = 0.0
    if actor:
        casting_query = JobCasting.objects.filter(job=job, actor=actor)
        if character:
            casting_query = casting_query.filter(character=character)
        
        casting = casting_query.first()
        if casting and casting.project_rate is not None:
            actor_hourly_rate = float(casting.project_rate)
        elif actor.cost_per_hour is not None:
            actor_hourly_rate = float(actor.cost_per_hour)
        else:
            actor_hourly_rate = 0.0
        
        actor_cost = actor_hourly_rate * duration_hours

    total_cost = studio_cost + actor_cost

    booking = StudioBooking.objects.create(
        room=room,
        job=job,
        booking_date=booking_date,
        start_time=start_time,
        end_time=end_time,
        duration_hours=duration_hours,
        total_cost=total_cost,
        booking_status="confirmed",
        notes=notes,
    )
    session = RecordingSession.objects.create(
        job=job,
        actor=actor,
        studio=room.studio,
        character=character,
        scheduled_date=booking_date,
        start_time=start_time,
        end_time=end_time,
        estimated_duration=duration_hours * 60,
        status="scheduled",
        notes=notes,
    )
    if actor is not None and character is not None:
        SessionParticipant.objects.create(session=session, character=character, actor=actor)

    return booking, session


def available_slots(room, start_date, end_date):
    """
    Per-day available windows for a room between start_date/end_date,
    computed from RoomAvailability minus any overlapping confirmed/tentative
    StudioBooking. Returned as a flat list of {date, start_time, end_time}
    open windows (bookings simply aren't subtracted with minute precision —
    a day with any booking is flagged `has_bookings` so the caller/UI can
    show it, full free-time-window subtraction is a further enhancement).
    """
    from datetime import timedelta

    results = []
    current = start_date
    while current <= end_date:
        day_code = DAY_CODES[current.weekday()]
        windows = RoomAvailability.objects.filter(room=room, day_of_week=day_code, status=1)
        bookings = list(
            StudioBooking.objects.filter(room=room, booking_date=current).exclude(booking_status="cancelled")
        )
        for w in windows:
            results.append(
                {
                    "date": current.isoformat(),
                    "start_time": w.start_time.isoformat(),
                    "end_time": w.end_time.isoformat(),
                    "has_bookings": len(bookings) > 0,
                    "booked_ranges": [
                        {"start_time": b.start_time.isoformat(), "end_time": b.end_time.isoformat()}
                        for b in bookings
                    ],
                }
            )
        current += timedelta(days=1)
    return results
