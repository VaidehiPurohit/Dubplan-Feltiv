import { useMemo } from "react";
import type { RoomAvailability, StudioBooking } from "../../types/dubbing"; // Adjusted import
import { formatBookingDisplayTime } from "../../utils/calendarUtils";
import {
  getWeekdayName,
  getAvailabilityForDate,
  timeToMinutes,
} from "../../utils/schedulingUtils";

interface StudioAvailabilitySummaryProps {
  bookingDate: string;
  roomAvailability: RoomAvailability[];
  roomBookings: StudioBooking[];
  excludeBookingId?: string | null;
  timeZone?: string | null;
}

function formatTimeWindow(start: string, end: string) {
  return `${start}–${end}`;
}

function minutesToTime(totalMinutes: number) {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function calculateFreeSlots(dayAvailability: RoomAvailability | null, dateBookings: StudioBooking[]) {
  if (!dayAvailability) return [];

  const windowStart = timeToMinutes(dayAvailability.start_time.substring(0,5)); // Adjusted for format
  const windowEnd = timeToMinutes(dayAvailability.end_time.substring(0,5));
  if (windowEnd <= windowStart) return [];

  const bookedIntervals = dateBookings
    .map((booking) => ({
      start: Math.max(timeToMinutes(booking.start_time.substring(0,5)), windowStart),
      end: Math.min(timeToMinutes(booking.end_time.substring(0,5)), windowEnd),
    }))
    .filter((interval) => interval.end > interval.start)
    .sort((a, b) => a.start - b.start);

  const freeSlots: string[] = [];
  let cursor = windowStart;

  for (const interval of bookedIntervals) {
    if (interval.start > cursor) {
      freeSlots.push(formatTimeWindow(minutesToTime(cursor), minutesToTime(interval.start)));
    }
    cursor = Math.max(cursor, interval.end);
  }

  if (cursor < windowEnd) {
    freeSlots.push(formatTimeWindow(minutesToTime(cursor), minutesToTime(windowEnd)));
  }

  return freeSlots;
}

const StudioAvailabilitySummary = ({
  bookingDate,
  roomAvailability,
  roomBookings,
  excludeBookingId = null,
  timeZone = "Asia/Kolkata",
}: StudioAvailabilitySummaryProps) => {
  const context = useMemo(() => {
    if (!bookingDate) {
      return {
        weekday: null,
        dayAvailability: null,
        dateBookings: [],
        hasAvailability: false,
        workingHours: null,
        freeSlots: [],
      };
    }

    const weekday = getWeekdayName(bookingDate);
    const dayAvailability = getAvailabilityForDate(bookingDate, roomAvailability);
    const dateBookings = roomBookings
      .filter((b) => b.booking_date === bookingDate && b.id !== excludeBookingId)
      .sort((a, b) => a.start_time.localeCompare(b.start_time));
    const freeSlots = calculateFreeSlots(dayAvailability, dateBookings);

    return {
      weekday,
      dayAvailability,
      dateBookings,
      hasAvailability: dayAvailability !== null,
      workingHours: dayAvailability
        ? formatTimeWindow(dayAvailability.start_time.substring(0,5), dayAvailability.end_time.substring(0,5))
        : null,
      freeSlots,
    };
  }, [bookingDate, roomAvailability, roomBookings, excludeBookingId]);

  if (!bookingDate) {
    return (
      <div className="rounded-lg border bg-muted/20 p-2 text-xs">
        <p className="text-muted-foreground text-center py-1">Select a date to see availability and existing bookings.</p>
      </div>
    );
  }

  return (
    <div className="space-y-1.5 rounded-md border bg-muted/20 p-2 text-xs">
      <div className="flex items-center justify-between">
        <span className="text-muted-foreground">Hours ({context.weekday}):</span>
        {context.hasAvailability ? (
          <span className="font-semibold">{context.workingHours}</span>
        ) : (
          <span className="font-semibold text-destructive text-red-500">Unavailable</span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 pt-1 border-t">
        <div>
          <p className="text-muted-foreground text-[10px] uppercase font-semibold mb-0.5">Booked</p>
          {context.dateBookings.length > 0 ? (
            <div className="space-y-0.5">
              {context.dateBookings.map((booking) => (
                <div key={booking.id} className="font-medium text-[11px]">
                  {formatBookingDisplayTime(booking.booking_date, booking.start_time.substring(0,5), booking.end_time.substring(0,5), timeZone)}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-muted-foreground text-[10px]">None</p>
          )}
        </div>

        {context.hasAvailability && (
          <div>
            <p className="text-muted-foreground text-[10px] uppercase font-semibold mb-0.5">Free Slots</p>
            {context.freeSlots.length > 0 ? (
              <div className="space-y-0.5">
                {context.freeSlots.map((slot) => (
                  <div key={slot} className="font-medium text-emerald-600 dark:text-emerald-400 text-[11px] text-green-600">
                    {slot}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground text-[10px]">No free slots</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default StudioAvailabilitySummary;
