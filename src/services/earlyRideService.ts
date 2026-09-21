import { db } from "@config/firebase";
import { COLLECTIONS } from "@config/firebaseCollections";
import {
  collection,
  query,
  where,
  getDocs,
  getDoc,
  addDoc,
  doc,
  updateDoc,
  runTransaction,
  arrayUnion,
  increment,
  Timestamp,
} from "firebase/firestore";

const normalizeStudentId = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};
import { createRideDocument } from "./rideService";
import { getPakistanTodayString } from "@utils/dateHelpers";
import {
  EarlyRideRequest,
  EarlyRideStudent,
  EarlyRideVehicle,
} from "../types";

/**
 * Resolves the driver(s) currently assigned to a route.
 *
 * Routes can share the same routeName (e.g. multiple vans/coasters running
 * "Route 2"). A student belongs to one route, but every driver assigned to
 * any route with that name should see the early ride request. So we:
 *   1. Resolve the route name from the route id.
 *   2. Collect the assignedDriverId of EVERY route with that routeName.
 *   3. Fall back to the route's own driver if the name lookup finds nothing.
 */
export async function resolveDriversForRoute(
  routeIdOrName: string,
): Promise<string[]> {
  const driverIds: string[] = [];
  let routeName = routeIdOrName;
  let directDriverId: string | null = null;

  try {
    const byId = await getDoc(doc(db, COLLECTIONS.ROUTES, routeIdOrName));
    if (byId.exists()) {
      const rData = byId.data();
      if (rData.routeName) routeName = rData.routeName;
      const ownDrivers = rData.assignedDriverIds || [];
      ownDrivers.forEach((id?: string) => {
        if (id && !driverIds.includes(id)) driverIds.push(id);
      });
      if (rData.assignedDriverId && !driverIds.includes(rData.assignedDriverId)) {
        directDriverId = rData.assignedDriverId;
        driverIds.push(rData.assignedDriverId);
      }
    }
  } catch {
    // fall through to name lookup
  }

  try {
    const nameQuery = query(
      collection(db, COLLECTIONS.ROUTES),
      where("routeName", "==", routeName),
    );
    const snap = await getDocs(nameQuery);
    snap.forEach((d) => {
      const data = d.data();
      const multi = data.assignedDriverIds || [];
      multi.forEach((id?: string) => {
        if (id && !driverIds.includes(id)) driverIds.push(id);
      });
      const single = data.assignedDriverId;
      if (single && !driverIds.includes(single)) driverIds.push(single);
    });
  } catch {
    // ignore lookup errors - caller decides what to do with an empty list
  }

  if (driverIds.length === 0 && directDriverId) {
    driverIds.push(directDriverId);
  }

  return driverIds;
}

export interface RaiseHandParams {
  studentId: string;
  name: string;
  gender: "male" | "female";
  routeId: string;
  university?: string;
}

export interface RaiseHandResult {
  requestId: string;
  status: "waiting" | "expired";
}

/**
 * Student raises their hand for an early ride.
 * Joins an existing waiting request for the same route, or creates a new one.
 * If no drivers are assigned to the route, the request is immediately
 * expired (edge case C3) instead of leaving the student waiting.
 */
export async function raiseHand({
  studentId,
  name,
  gender,
  routeId,
  university = "",
}: RaiseHandParams): Promise<RaiseHandResult> {
  let routeName = routeId;
  let assignedDriverIds = await resolveDriversForRoute(routeId);

  try {
    const routeSnap = await getDoc(doc(db, COLLECTIONS.ROUTES, routeId));
    if (routeSnap.exists()) {
      const rData = routeSnap.data();
      if (rData.routeName) routeName = rData.routeName;
      if (!assignedDriverIds.length) {
        const routeDrivers = rData.assignedDriverIds || [];
        if (routeDrivers.length) {
          assignedDriverIds = [...routeDrivers];
        } else if (rData.assignedDriverId) {
          assignedDriverIds = [rData.assignedDriverId];
        }
      }
    }
  } catch {
    // keep routeName as routeId fallback
  }

  // Try to join an existing waiting request for this route (one per student).
  let existingDocs: any[] = [];
  try {
    const existingQuery = query(
      collection(db, COLLECTIONS.EARLY_RIDE_REQUESTS),
      where("route", "==", routeName),
      where("status", "==", "waiting"),
    );
    existingDocs = (await getDocs(existingQuery)).docs;
  } catch (error) {
    console.error("Error querying existing early ride requests:", error);
  }

  const joinable = existingDocs.find(
    (d) =>
      !(d.data().studentsJoined || []).some(
        (s: any) => s.studentId === studentId,
      ),
  );

  if (joinable) {
    const driverAdditions: string[] =
      assignedDriverIds.length > 0 ? assignedDriverIds : [];
    await updateDoc(joinable.ref, {
      studentsJoined: arrayUnion({
        studentId,
        name,
        gender,
        joinedAt: Timestamp.now(),
      }),
      boysCount: increment(gender === "male" ? 1 : 0),
      girlsCount: increment(gender === "female" ? 1 : 0),
      ...(driverAdditions.length > 0
        ? { assignedDriverIds: arrayUnion(...driverAdditions) }
        : {}),
      updatedAt: Timestamp.now(),
    });
    return { requestId: joinable.id, status: "waiting" };
  }

  const newRequest: any = {
    route: routeName,
    routeId,
    university,
    studentsJoined: [
      { studentId, name, gender, joinedAt: Timestamp.now() },
    ] as EarlyRideStudent[],
    boysCount: gender === "male" ? 1 : 0,
    girlsCount: gender === "female" ? 1 : 0,
    status: "waiting",
    creatorId: studentId,
    assignedDriverIds,
    acceptedDriverId: null,
    vehicle: null,
    rideId: null,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  };

  if (assignedDriverIds.length === 0) {
    // No drivers assigned to this route - don't leave the student waiting.
    newRequest.status = "expired";
  }

  const newRef = await addDoc(
    collection(db, COLLECTIONS.EARLY_RIDE_REQUESTS),
    newRequest,
  );
  return { requestId: newRef.id, status: newRequest.status };
}

/**
 * Student withdraws from a waiting early ride request.
 * If they were the last student, the whole request is cancelled.
 */
export async function withdrawFromEarlyRide(
  requestId: string,
  studentId: string,
  gender: "male" | "female",
): Promise<boolean> {
  const reqRef = doc(db, COLLECTIONS.EARLY_RIDE_REQUESTS, requestId);

  return runTransaction(db, async (tx) => {
    const snap = await tx.get(reqRef);
    if (!snap.exists()) return false;

    const data = snap.data() as EarlyRideRequest;
    if (data.status !== "waiting") return false;

    const remaining = (data.studentsJoined || []).filter(
      (s) => s.studentId !== studentId,
    );

    const updates: any = {
      studentsJoined: remaining,
      boysCount: Math.max(
        0,
        (data.boysCount || 0) - (gender === "male" ? 1 : 0),
      ),
      girlsCount: Math.max(
        0,
        (data.girlsCount || 0) - (gender === "female" ? 1 : 0),
      ),
      updatedAt: Timestamp.now(),
    };

    if (remaining.length === 0) {
      updates.status = "withdrawn";
    }

    tx.update(reqRef, updates);
    return true;
  });
}

/**
 * Driver rejects an early ride request. The global status stays "waiting"
 * so other assigned drivers still see it.
 */
export async function rejectEarlyRide(
  requestId: string,
  driverId: string,
): Promise<void> {
  await updateDoc(doc(db, COLLECTIONS.EARLY_RIDE_REQUESTS, requestId), {
    rejectedBy: arrayUnion(driverId),
    assignedDriverIds: arrayUnion(driverId),
    status: "rejected",
    updatedAt: Timestamp.now(),
  });
}

/**
 * Driver accepts an early ride request.
 *
 * CORE LOGIC: runs in a transaction so two drivers can't both accept the
 * same request. Creates the `rides` doc through the same helper the
 * scheduled-ride flow uses, then flips the request to "accepted".
 *
 * Throws { message: "ALREADY_ACCEPTED" } when another driver already accepted.
 * Returns the id of the created ride so the UI can start it immediately.
 */
export async function acceptEarlyRide(
  requestId: string,
  driverId: string,
  vehicle: EarlyRideVehicle,
): Promise<string | undefined> {
  const reqRef = doc(db, COLLECTIONS.EARLY_RIDE_REQUESTS, requestId);
  let createdRideId: string | undefined;

  let driverName = "";
  let driverPhone = "";
  let driverRating = 0;
  let vehicleType = vehicle?.name || "";
  let vehiclePlate = vehicle?.plateNumber || "";
  let vehicleCapacity = 0;

  try {
    const driverSnap = await getDoc(doc(db, COLLECTIONS.USERS, driverId));
    if (driverSnap.exists()) {
      const d = driverSnap.data();
      driverName = d.fullName || "";
      driverPhone = d.phone || "";
      driverRating = d.rating || 0;
      vehicleType = d.vehicleType || vehicleType;
      vehiclePlate = d.vehiclePlate || vehiclePlate;
      vehicleCapacity = d.vehicleCapacity || 0;
    }
  } catch {
    // proceed with whatever we have - the transaction still guards races
  }

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(reqRef);
    const data = snap.data() as EarlyRideRequest | undefined;

    if (!data || data.status !== "waiting") {
      throw new Error("ALREADY_ACCEPTED");
    }

    const students = (data.studentsJoined || []).filter((student: any) => {
      return normalizeStudentId(student?.studentId) !== null;
    });

    if (!students.length) {
      throw new Error("INVALID_REQUEST");
    }

    const totalSeats = Math.max(
      vehicleCapacity || students.length,
      students.length,
    );

    const seatMap: Record<number, any> = {};
    students.forEach((s: any, i: number) => {
      const studentId = normalizeStudentId(s?.studentId);
      seatMap[i + 1] = {
        studentId,
        studentName: s?.name || null,
        status: "booked",
      };
    });

    const validPassengerIds = students
      .map((s: any) => normalizeStudentId(s?.studentId))
      .filter((id: string | null): id is string => id !== null);

    if (validPassengerIds.length !== students.length) {
      throw new Error("INVALID_REQUEST");
    }

    // Reuse the same ride-creation helper scheduled rides use.
    const rideRef = await createRideDocument(
      {
        source: "earlyRideSharing",
        earlyRideRequestId: requestId,
        routeId: data.routeId || "",
        routeName: data.route,
        driverId,
        driverName,
        driverPhone,
        driverRating,
        vehicleType,
        vehiclePlate,
        date: getPakistanTodayString(),
        totalSeats,
        availableSeats: totalSeats,
        farePerSeat: 0,
        passengerIds: validPassengerIds,
        seatMap,
        status: "scheduled",
      },
      tx,
    );

    tx.update(reqRef, {
      status: "accepted",
      acceptedDriverId: driverId,
      assignedDriverIds: arrayUnion(driverId),
      vehicle,
      rideId: rideRef.id,
      updatedAt: Timestamp.now(),
    });

    createdRideId = rideRef.id;
  });

  return createdRideId;
}
