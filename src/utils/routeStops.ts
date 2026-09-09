import { User } from '../types';

/**
 * Safely extracts the route-specific pickup and drop stops for a student.
 * Ensures the route is currently assigned, and safely falls back to the legacy
 * global pickupStop only if the student has exactly one assigned route and no
 * routeStops data exists yet.
 */
export const getRouteStops = (
  student: User | null | undefined,
  routeId: string | null | undefined
): { pickupStop: string | null; dropStop: string | null } => {
  if (!student || !routeId) {
    return { pickupStop: null, dropStop: null };
  }

  const assignedRoutes = student.assignedRouteIds || [];

  // 1. If the route is not currently assigned, return nulls.
  // This fixes the "unassigned route bug" where stale data might be displayed.
  if (!assignedRoutes.includes(routeId)) {
    return { pickupStop: null, dropStop: null };
  }

  // 2. Check if the new routeStops structure contains data for this route.
  if (student.routeStops && student.routeStops[routeId]) {
    const rs = student.routeStops[routeId];
    return {
      pickupStop: rs.pickupStop || null,
      dropStop: rs.dropStop || null,
    };
  }

  // 3. Safe fallback for legacy students with no routeStops data.
  // ONLY fallback if the student is assigned to EXACTLY one route.
  // Never use global pickupStop as a fallback for multiple routes.
  const hasNoRouteStops = !student.routeStops || Object.keys(student.routeStops).length === 0;
  
  if (hasNoRouteStops && assignedRoutes.length === 1 && assignedRoutes[0] === routeId) {
    return {
      pickupStop: student.pickupStop || null,
      dropStop: null,
    };
  }

  // If we reach here, it's a multi-route student with missing routeStops for this route.
  return { pickupStop: null, dropStop: null };
};
