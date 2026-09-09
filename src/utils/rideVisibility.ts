/**
 * Ride visibility for students.
 *
 * A ride created through early ride sharing (source === "earlyRideSharing")
 * is ONLY visible to the students who actually joined that request, since it
 * was not scheduled for the whole route. Normal scheduled rides are visible
 * to every student on the route.
 */
export function isRideVisibleToStudent(
  ride: any,
  studentId: string,
): boolean {
  if (ride?.source === "earlyRideSharing" || ride?.earlyRideRequestId) {
    return (
      Array.isArray(ride.passengerIds) &&
      ride.passengerIds.includes(studentId)
    );
  }
  return true;
}
