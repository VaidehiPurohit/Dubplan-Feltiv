import { format, addMinutes, startOfDay, differenceInMinutes, parse, isSameDay } from "date-fns";
import React from "react";
import { Tooltip } from "antd";

export interface CalendarBooking {
  id: string; // Adjusted for HashID
  roomId: string; // Adjusted for HashID
  studioName: string;
  roomName: string;
  startTime: string; // "HH:mm"
  endTime: string;   // "HH:mm"
  bookingDate: string; // "YYYY-MM-DD"
  notes: string | null;
  title?: string;
  projectName?: string;
  timeZone?: string | null;
}

export interface Participant {
  actorName: string;
  charName: string;
}

export function parseBookingNotes(notes: string | null): Participant[] | null {
  if (!notes) return null;
  if (notes.startsWith("JSON_PARTICIPANTS:")) {
    try {
      return JSON.parse(notes.substring("JSON_PARTICIPANTS:".length));
    } catch (e) {
      return null;
    }
  }
  return null;
}

export function convertStudioTimeToIST(bookingDate: string, timeStr: string, studioTimeZone: string): string {
  try {
    if (studioTimeZone === "Asia/Kolkata" || studioTimeZone === "Asia/Calcutta") {
      return timeStr;
    }
    const [year, month, day] = bookingDate.split("-").map(Number);
    const [hours, minutes] = timeStr.split(":").map(Number);
    const testDate = new Date(Date.UTC(year, month - 1, day, hours, minutes));
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: studioTimeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      hour12: false
    });
    const parts = formatter.formatToParts(testDate);
    const getPart = (type: string) => Number(parts.find(p => p.type === "hour" || p.type === "minute" || p.type === "year" || p.type === "month" || p.type === "day") ? parts.find(p => p.type === type)?.value : 0);

    const fYear = Number(parts.find(p => p.type === "year")?.value || year);
    const fMonth = Number(parts.find(p => p.type === "month")?.value || month);
    const fDay = Number(parts.find(p => p.type === "day")?.value || day);
    let fHour = Number(parts.find(p => p.type === "hour")?.value || hours);
    if (fHour === 24) fHour = 0;
    const fMinute = Number(parts.find(p => p.type === "minute")?.value || minutes);

    const localFormatted = Date.UTC(fYear, fMonth - 1, fDay, fHour, fMinute);
    const originalUTC = Date.UTC(year, month - 1, day, hours, minutes);
    const offsetMs = localFormatted - originalUTC;
    const actualUTC = originalUTC - offsetMs;
    const finalUTCDate = new Date(actualUTC);
    const istFormatter = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    });
    return istFormatter.format(finalUTCDate);
  } catch (e) {
    console.error("Timezone conversion error", e);
    return timeStr;
  }
}

export function getStudioLocalTime(date: Date, timeZone: string): { hours: number; minutes: number } {
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "numeric",
      minute: "numeric",
      hour12: false
    });
    const parts = formatter.formatToParts(date);
    const hour = Number(parts.find(p => p.type === "hour")?.value || 0);
    const minute = Number(parts.find(p => p.type === "minute")?.value || 0);
    return { hours: hour === 24 ? 0 : hour, minutes: minute };
  } catch (e) {
    return { hours: date.getHours(), minutes: date.getMinutes() };
  }
}

export function getStudioLocalDateStr(date: Date, timeZone: string): string {
  try {
    const formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    });
    return formatter.format(date);
  } catch (e) {
    return date.toISOString().split('T')[0];
  }
}

export function getTimeZoneAbbreviation(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "short"
    }).formatToParts(date);
    const abbr = parts.find(p => p.type === "timeZoneName")?.value || "";

    if (abbr.startsWith("GMT") || abbr.startsWith("UTC")) {
      if (timeZone === "Asia/Kolkata" || timeZone === "Asia/Calcutta") return "IST";
      if (timeZone === "Africa/Johannesburg") return "SAST";
    }

    return abbr;
  } catch (e) {
    return (timeZone === "Asia/Kolkata" || timeZone === "Asia/Calcutta") ? "IST" : timeZone === "Africa/Johannesburg" ? "SAST" : "";
  }
}

export function formatBookingTimeWindow(
  bookingDate: string,
  startTime: string,
  endTime: string,
  studioTimeZone: string | null | undefined
): { studioTime: string; userTime: string | null } {
  const zone = studioTimeZone || "Asia/Kolkata";
  const format12Hour = (timeStr: string) => {
    const [hStr, mStr] = timeStr.split(":");
    let h = Number(hStr);
    const ampm = h >= 12 ? "PM" : "AM";
    h = h % 12;
    if (h === 0) h = 12;
    return `${h}:${mStr} ${ampm}`;
  };
  const testDate = new Date(`${bookingDate}T12:00:00`);
  const studioAbbr = getTimeZoneAbbreviation(testDate, zone);
  const userAbbr = getTimeZoneAbbreviation(testDate, "Asia/Kolkata");
  const studioStart12 = format12Hour(startTime);
  const studioEnd12 = format12Hour(endTime);
  const studioTimeFormatted = `${studioStart12} – ${studioEnd12} ${studioAbbr}`;
  if (zone === "Asia/Kolkata" || zone === "Asia/Calcutta") {
    return { studioTime: studioTimeFormatted, userTime: null };
  }
  const istStart = convertStudioTimeToIST(bookingDate, startTime, zone);
  const istEnd = convertStudioTimeToIST(bookingDate, endTime, zone);
  const istStart12 = format12Hour(istStart);
  const istEnd12 = format12Hour(istEnd);
  const userTimeFormatted = `${istStart12} – ${istEnd12} ${userAbbr}`;
  return { studioTime: studioTimeFormatted, userTime: userTimeFormatted };
}

export function formatBookingDisplayTime(
  bookingDate: string,
  startTime: string,
  endTime: string | null,
  studioTimeZone: string | null | undefined
): string {
  const times = formatBookingTimeWindow(bookingDate, startTime, endTime || startTime, studioTimeZone);
  if (times.userTime) {
    return `${times.studioTime} (${times.userTime})`;
  }
  return times.studioTime;
}

export const BookingParticipantsDisplay = ({
  notes,
  fallbackText, 
  showTooltip = true,
  compact = false
}: {
  notes: string | null;
  fallbackText?: string;
  showTooltip?: boolean;
  compact?: boolean;
}) => {
  const participants = parseBookingNotes(notes);

  if (!participants) {
    return <span className="truncate block">{notes || fallbackText || "Recording Session"}</span>;
  }

  if (compact) {
    if (participants.length === 1) {
      return <span className="truncate block">{participants[0].actorName} as {participants[0].charName}</span>;
    }
    if (participants.length === 2) {
      return <span className="truncate block">{participants[0].charName} • {participants[1].charName}</span>;
    }
    return <span className="truncate block">{participants[0].charName} • {participants[1].charName} +{participants.length - 2}</span>;
  }

  if (participants.length === 1) {
    return <span className="truncate block">{participants[0].actorName} as {participants[0].charName}</span>;
  }

  const displayElement = (
    <div className="flex flex-col text-left leading-normal">
      <span className="truncate font-semibold text-xs block">{participants[0].actorName} as {participants[0].charName}</span>
      <span className="truncate font-semibold text-xs block">{participants[1].actorName} as {participants[1].charName}</span>
      {participants.length > 2 && (
        <span className="text-[10px] font-bold text-muted-foreground block">+ {participants.length - 2} more</span>
      )}
    </div>
  );

  if (!showTooltip) return displayElement;

  return (
    <Tooltip title={
      <div className="space-y-1.5">
        <p className="font-bold text-xs border-b pb-1">Participants</p>
        {participants.map((p, idx) => (
          <p key={idx} className="text-xs font-medium m-0">• {p.actorName} as {p.charName}</p>
        ))}
      </div>
    } placement="top">
      <div className="cursor-help w-full overflow-hidden">{displayElement}</div>
    </Tooltip>
  );
};

export const PIXELS_PER_MINUTE = 1.5;

export const calculateBookingStyle = (booking: CalendarBooking, date: Date) => {
  const start = parse(booking.startTime.substring(0, 5), "HH:mm", date);
  const startOfDate = startOfDay(date);
  const minutesSinceMidnight = differenceInMinutes(start, startOfDate);

  const end = parse(booking.endTime.substring(0, 5), "HH:mm", date);
  const duration = differenceInMinutes(end, start);
  
  return {
    top: `${minutesSinceMidnight * PIXELS_PER_MINUTE}px`,
    height: `${duration * PIXELS_PER_MINUTE}px`,
  };
};

export const getBookingDisplay = (booking: CalendarBooking, duration: number) => {
  const participants = parseBookingNotes(booking.notes);
  const times = formatBookingTimeWindow(booking.bookingDate, booking.startTime.substring(0, 5), booking.endTime.substring(0, 5), booking.timeZone);
  const fullDisplayTime = times.userTime ? `${times.studioTime} (${times.userTime})` : times.studioTime;

  if (duration < 30) {
      return <span className="text-[10px] truncate block">{fullDisplayTime}</span>;
  }

  if (duration < 60) {
      const primaryText = participants
        ? `${participants[0].actorName} as ${participants[0].charName}${participants.length > 1 ? ` +${participants.length - 1}` : ""}`
        : (booking.title || booking.notes || booking.projectName || "Booking");
      return (
        <div className="flex flex-col overflow-hidden leading-tight">
          <span className="font-bold truncate text-[11px] block">{primaryText}</span>
          <span className="text-[10px] truncate block">{fullDisplayTime}</span>
        </div>
      );
  }

  return (
    <div className="flex flex-col overflow-hidden leading-tight h-full justify-between py-0.5">
      <div className="flex flex-col overflow-hidden w-full">
        <BookingParticipantsDisplay notes={booking.notes} fallbackText={booking.title || booking.projectName || "Booking"} />
      </div>
      <div className="flex flex-col mt-1">
        <span className="text-[9px] truncate font-bold opacity-90 block">{times.studioTime}</span>
        {times.userTime && (
          <span className="text-[8px] truncate font-medium opacity-70 block">({times.userTime})</span>
        )}
      </div>
    </div>
  );
};
