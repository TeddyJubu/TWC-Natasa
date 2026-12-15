import * as React from "react";
import { BookingConfirmation, BookingForm, BookingSummary, DatePicker, EventTypeList, ManageBooking, SlotPicker, TimezoneSelect } from "@/features/cal/booking-ui";
import { dayKey } from "@/features/cal/time";
import type { CalSlot } from "@/features/cal/types";
import { APPOINTMENT, APPOINTMENTS, at, BOOKINGS } from "@/showcase/events-fixtures";
import { SeededEvents, Submitted } from "@/showcase/events-kit";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const ZONE = "America/New_York";
const day = (n: number) => dayKey(at(n, 12), ZONE);
const slot = (n: number, hour: number, minutes = 0, seats: number | null = null): CalSlot =>
  ({ start: at(n, hour, minutes), seatsBooked: seats === null ? null : 4 - seats, seatsRemaining: seats, seatsTotal: seats === null ? null : 4 });

/** Step one: a month with some days open; a press picks one. */
function Days() {
  const [month, setMonth] = React.useState(day(3).slice(0, 7));
  const [picked, setPicked] = React.useState<string | null>(day(3));
  const open = new Set([1, 3, 4, 8, 10, 11, 15].map(day));
  return (
    <div className="w-[340px] max-w-full">
      <DatePicker month={month} minMonth={day(0).slice(0, 7)} selected={picked} available={open} onMonth={setMonth} onSelect={setPicked} />
    </div>
  );
}

/** Step two: that day's times, one pressed; seated appointments say how many are left. */
function Times({ seated = false }: { seated?: boolean }) {
  const slots = [slot(3, 9), slot(3, 9, 30), slot(3, 11, 0, seated ? 1 : null), slot(3, 13), slot(3, 14, 30, seated ? 3 : null), slot(3, 16)];
  const [picked, setPicked] = React.useState<string | null>(slots[2]!.start);
  return <div className="w-[420px] max-w-full"><SlotPicker slots={slots} timeZone={ZONE} selected={picked} onSelect={setPicked} /></div>;
}

function Zone() {
  const [zone, setZone] = React.useState(ZONE);
  return <div className="w-[340px] max-w-full"><TimezoneSelect value={zone} onChange={setZone} /></div>;
}

/** Open times for whatever month a picker asks (rescheduling asks from today): a few days a week, in its own zone. */
const openTimes = (key: readonly unknown[]) => {
  if (key[0] !== "cal" || key[1] !== "slots") return undefined;
  const zone = (key[2] as { timeZone?: string }).timeZone ?? ZONE;
  return Object.fromEntries([1, 2, 4, 8, 9, 11, 15, 16, 18, 22, 23, 25].map((n) => [dayKey(at(n, 12), zone), [slot(n, 9), slot(n, 11), slot(n, 14, 30)]]));
};

const Form = () => <BookingForm type={APPOINTMENT} start={at(3, 11)} timeZone={ZONE} onBooked={() => {}} onSlotTaken={() => {}} />;

const entry: Entry = {
  id: "events-booking", name: "Booking steps", group: "Events", source: "src/features/cal/booking-ui.tsx",
  use: "/book and a booking’s own page: choose an appointment, a day and a time, give your details, then change or cancel it.",
  render: () => (
    <SeededEvents answer={openTimes}>
      <Stage title="Choose an appointment" className="block">
        <State name="the list"><EventTypeList types={APPOINTMENTS} /></State>
      </Stage>
      <Stage title="Pick a day and a time">
        <State name="month, some days open"><Days /></State>
        <State name="times, one picked"><Times /></State>
        <State name="seated: spots left"><Times seated /></State>
        <State name="no day picked yet"><SlotPicker slots={[]} timeZone={ZONE} selected={null} onSelect={() => {}} /></State>
        <State name="time zone"><Zone /></State>
      </Stage>
      <Stage title="Your details">
        <State name="before a time"><div className="w-[560px] max-w-full"><BookingSummary title={APPOINTMENT.title} lengthInMinutes={30} timeZone={ZONE} /></div></State>
        <State name="a time picked"><div className="w-[560px] max-w-full"><BookingSummary title={APPOINTMENT.title} lengthInMinutes={30} start={at(3, 11)} timeZone={ZONE} /></div></State>
        <State name="the form, empty"><div className="w-[560px] max-w-full"><Form /></div></State>
        <State name="sent empty: checked and refused"><div className="w-[560px] max-w-full"><Submitted><Form /></Submitted></div></State>
      </Stage>
      <Stage title="Booked, and the private link">
        <State name="just booked"><div className="w-[560px] max-w-full"><BookingConfirmation booking={BOOKINGS.accepted} /></div></State>
        <State name="confirmed, upcoming"><div className="w-[560px] max-w-full"><ManageBooking booking={BOOKINGS.accepted} onChanged={() => {}} /></div></State>
        <State name="waiting for the host"><div className="w-[560px] max-w-full"><ManageBooking booking={BOOKINGS.pending} onChanged={() => {}} /></div></State>
        <State name="just moved"><div className="w-[560px] max-w-full"><ManageBooking booking={{ ...BOOKINGS.accepted, uid: "specimen-booking-moved" }} moved onChanged={() => {}} /></div></State>
        <State name="cancelled"><div className="w-[560px] max-w-full"><ManageBooking booking={BOOKINGS.cancelled} onChanged={() => {}} /></div></State>
        <State name="past"><div className="w-[560px] max-w-full"><ManageBooking booking={BOOKINGS.past} onChanged={() => {}} /></div></State>
      </Stage>
    </SeededEvents>
  ),
};
export default entry;
