export const COLLECTIONS = {
  USERS: "users",
  RIDES: "rides",
  BOOKINGS: "bookings",
  LIVE_LOCATIONS: "liveLocations",
  PAYMENTS: "payments",
  NOTIFICATIONS: "notifications",
  REVIEWS: "reviews",
  ROUTES: "routes",
  AVAILABILITY: "availability",
  FEE_PAYMENTS: "feePayments",
  CHALLANS: "challans",
  EARLY_RIDE_REQUESTS: "earlyRideRequests",
  EXEMPTIONS: "exemptions",
  SOS_ALERTS: "sosAlerts",
} as const;

export type CollectionKey = keyof typeof COLLECTIONS;
