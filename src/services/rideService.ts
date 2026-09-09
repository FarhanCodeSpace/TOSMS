import { db } from "@config/firebase";
import { COLLECTIONS } from "@config/firebaseCollections";
import {
  collection,
  doc,
  setDoc,
  serverTimestamp,
  Timestamp,
} from "firebase/firestore";
import { Location, RideStop } from "../types";

/**
 * Minimal seat-map entry shape used when a ride is created without a
 * full seat grid (early ride sharing).
 */
export interface RideSeatMapEntry {
  studentId: string | null;
  studentName: string | null;
  status: "available" | "booked";
}

/**
 * Input used by every ride-creation path (admin scheduled rides and
 * early ride sharing) so a single helper owns the `rides` doc shape.
 */
export interface CreateRideDocumentInput {
  routeId?: string;
  routeName?: string;
  driverId: string;
  driverName: string;
  driverPhone: string;
  driverRating: number;
  vehicleType?: string;
  vehiclePlate?: string;
  startLocation?: Location;
  endLocation?: Location;
  stops?: RideStop[];
  departureTime?: Timestamp | Date;
  date?: string; // 'YYYY-MM-DD'
  totalSeats: number;
  availableSeats?: number;
  farePerSeat?: number;
  passengerIds?: string[];
  seatMap?: Record<number, RideSeatMapEntry>;
  status: string;
  // Early ride sharing metadata (only present for early-ride rides)
  source?: string;
  earlyRideRequestId?: string;
}

/**
 * Creates a `rides` document and returns its reference.
 *
 * Shared by:
 *  - the driver "Create Ride" (scheduled) flow
 *  - the early ride sharing accept flow (inside a transaction)
 *
 * When `tx` is provided, the write is staged inside that transaction so the
 * caller keeps atomicity (e.g. accept request + create ride together).
 */
export async function createRideDocument(
  input: CreateRideDocumentInput,
  tx?: any,
) {
  const rideRef = doc(collection(db, COLLECTIONS.RIDES));

  const data: Record<string, any> = {
    routeId: input.routeId || "",
    routeName: input.routeName || "",
    driverId: input.driverId,
    driverName: input.driverName,
    driverPhone: input.driverPhone,
    driverRating: input.driverRating || 0,
    vehicleType: input.vehicleType || "",
    vehiclePlate: input.vehiclePlate || "",
    startLocation: input.startLocation || null,
    endLocation: input.endLocation || null,
    stops: input.stops || [],
    departureTime:
      input.departureTime instanceof Date
        ? Timestamp.fromDate(input.departureTime)
        : input.departureTime || Timestamp.now(),
    date: input.date || "",
    totalSeats: input.totalSeats,
    availableSeats: input.availableSeats ?? input.totalSeats,
    farePerSeat: input.farePerSeat || 0,
    passengerIds: input.passengerIds || [],
    seatMap: input.seatMap || {},
    status: input.status,
    createdAt: serverTimestamp(),
  };

  if (input.source) data.source = input.source;
  if (input.earlyRideRequestId) data.earlyRideRequestId = input.earlyRideRequestId;

  if (tx) {
    tx.set(rideRef, data);
  } else {
    await setDoc(rideRef, data);
  }

  return rideRef;
}
