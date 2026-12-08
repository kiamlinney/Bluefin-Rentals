import { Link } from "@tanstack/react-router";
import { AlertTriangle } from "lucide-react";
import {BookingWithRelations} from "@/types.ts";
import {formatBusinessDate, formatBusinessTime} from "@/lib/dates.ts";
import {carMainImageUrl} from "@/lib/car-images.ts";
import {money} from "@/lib/email-template.ts";
import {tripPhase} from "@/lib/booking-status";
import {CustomerFlags} from "@/components/admin/CustomerFlags";
import {TRIP_PHASE_COLORS} from "@/components/trip/TripPhaseBadge";
import {OWNER_READINESS_LABEL, type TripReadiness} from "@/lib/trip-requirements";

export function TripCard({
    booking,
    overlapNote,
    customer,
    readiness,
}: {
    booking: BookingWithRelations
    /** What this trip overlaps on the same car (useScheduleFlags), shown in red. */
    overlapNote?: string
    /** The guest's CRM tags and block (getCustomerFlags). */
    customer?: { tags: string[]; blocked: boolean }
    /** The insurance and agreement step (getTripsReadiness). */
    readiness?: { readiness: TripReadiness; overdue: boolean }
}) {
    const car = booking.cars

    const now = new Date()
    const startTime = new Date(booking.start_time)
    const endTime = new Date(booking.end_time)

    const isActive = startTime <= now

    // Pinned to business time: a host checking the schedule while travelling
    // should still see the pickup hour the customer was quoted.
    const formatTime = (date: Date): string => formatBusinessTime(date)

    const formatDate = (date: Date): string => formatBusinessDate(date)


    let badgeText = ''
    let badgeClass = ''

    // Status and clock together (tripPhase): a trip past its end reads as
    // ended before the hourly job marks it completed. It used to say
    // "Ending at 3:43 pm" at 4:45 pm.
    const phase = tripPhase(booking, now)
    const isCanceled = phase === 'canceled'
    const isCompleted = booking.status === 'completed'

    if (isCompleted) {
        badgeText = `${formatDate(startTime)} - ${formatDate(endTime)}`

        badgeClass = `${TRIP_PHASE_COLORS.ended} !text-sm`

    } else if (isCanceled) {
        badgeText = `${formatDate(startTime)} - ${formatDate(endTime)}`

        badgeClass = '!text-sm line-through'

    } else if (phase === 'ended') {
        badgeText = `Ended at ${formatTime(endTime)}`

        badgeClass = TRIP_PHASE_COLORS.ended

    } else { // Upcoming or under way
        badgeText = isActive
            ? `Ending at ${formatTime(endTime)}`
            : `Starting at ${formatTime(startTime)}`

        // The same colours as the trip pages' badges (TripPhaseBadge). An
        // under-way trip was red here, the colour of canceled and of errors.
        badgeClass = TRIP_PHASE_COLORS[phase]
    }

    // Who called it off. This always named the guest, even when we canceled.
    const canceledByText = booking.canceled_by === 'admin'
        ? 'Canceled by Bluefin'
        : booking.canceled_by === 'system'
            ? 'Refunded: dates taken before payment'
            : null



    const profile = booking.profiles
    const renterName = profile?.full_name ?? profile?.email?.split('@')[0] ?? 'Guest'
    const shortBookingId = booking.id.slice(0, 8).toUpperCase()

    return (
        <Link
            to="/admin/reservation/$bookingId"
            params={{ bookingId: booking.id }}
            className={[
                'flex items-start justify-between bg-white border rounded-lg px-5 py-4 hover:shadow-sm transition-all text-left',
                overlapNote ? 'border-red-400' : 'border-gray-200',
                isCanceled ? '!bg-gray-200' : overlapNote ? '' : 'hover:border-gray-300'
            ].join(' ')}        >

            {/* Left: all the text content */}
            <div className="flex flex-col gap-1">
                {/* Badge - sits above the car name */}
                <span className={`text-xs px-2 py-0.5 rounded-sm w-fit ${badgeClass}`}>
                    {badgeText}
                </span>

                <h3 className="text-base font-bold text-black mt-1">
                    {car.make} {car.model} {car.trim} {car.year}
                </h3>

                <p className="flex gap-1 text-sm text-gray-500">
                    {booking.pickup_location}
                </p>

                {/* Renter info */}
                <div className="flex items-center gap-2 mt-1">
                    {isCanceled ? (
                        <span className="text-sm text-gray-500">
                            {canceledByText ?? `Canceled by ${renterName}`} #{shortBookingId}
                        </span>
                    ) : (
                        <div className="flex items-center gap-1">
                            <div className="w-7 h-7 rounded-full bg-gray-200 text-gray-600 text-xs font-semibold flex items-center justify-center flex-shrink-0">
                                {renterName[0]?.toUpperCase() ?? 'G'}
                            </div>
                            <span className="text-sm text-gray-500">
                                {renterName} #{shortBookingId}
                            </span>
                        </div>
                    )}
                </div>

                {customer && <CustomerFlags tags={customer.tags} blocked={customer.blocked} className="mt-1" />}

                {readiness && readiness.readiness !== 'not-applicable' && !isCanceled && phase !== 'ended' && (
                    <span
                        className={`mt-1 w-fit text-xs font-semibold px-2 py-0.5 rounded-sm ${
                            readiness.overdue ? 'bg-red-100 text-red-700'
                                : readiness.readiness === 'verifying' ? 'bg-blue-100 text-blue-800'
                                    : readiness.readiness === 'ready' ? 'bg-emerald-100 text-emerald-800'
                                        : 'bg-amber-100 text-amber-800'
                        }`}
                    >
                        {OWNER_READINESS_LABEL[readiness.readiness]}{readiness.overdue ? ' (overdue)' : ''}
                    </span>
                )}

                {overlapNote && (
                    <p className="mt-2 flex items-start gap-1 text-sm font-semibold text-red-700">
                        <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {overlapNote}
                    </p>
                )}

            </div>

            {/* Right: Car Image */}
            <div className="flex flex-col items-center justify-center">
                <img
                    src={carMainImageUrl(car.id)}
                    alt={`${car.make} ${car.model} ${car.year}`}
                    className="w-24 h-16 object-cover rounded-lg flex-shrink-0"
                    loading="lazy"
                    decoding="async"
                />

                <p className="text-xs text-gray-600 text-center">
                    {car.license_plate}
                </p>

                {(isCompleted || isCanceled) && (
                    <p className="pt-4 text-xs text-gray-600 text-center">
                        Total Paid: {money(booking.total_price)}
                    </p>
                )}

            </div>


        </Link>
    )
}