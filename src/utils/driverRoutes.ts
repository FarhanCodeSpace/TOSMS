import { collection, query, where, Query, documentId } from "firebase/firestore";
import { db } from "@config/firebase";
import { COLLECTIONS } from "@config/firebaseCollections";

/**
 * Returns every Firestore query that can match the routes assigned to a
 * driver, using the driver's current assignedRouteIds from their User document.
 */
export function getDriverRouteQueries(currentUser: any): Query[] {
  if (!currentUser) return [];
  
  const activeRouteIds = currentUser.assignedRouteIds?.length > 0 
    ? currentUser.assignedRouteIds 
    : (currentUser.routeId ? [currentUser.routeId] : []);
    
  if (activeRouteIds.length === 0) return [];
  
  const routes = collection(db, COLLECTIONS.ROUTES);
  
  return [
    query(routes, where(documentId(), "in", activeRouteIds))
  ];
}