/**
 * One-time backfill: seeds the multi-driver `assignedDriverIds` array on
 * every existing route from the legacy single `assignedDriverId` field
 * (keeping any array entries that are already present).
 *
 * Usage:
 *   1. Place your Firestore service account key at <repo>/serviceAccountKey.json
 *   2. node scripts/backfillRouteDriverIds.js
 */
const admin = require("firebase-admin");
const path = require("path");
const fs = require("fs");

const keyPath = path.join(__dirname, "..", "serviceAccountKey.json");
if (!fs.existsSync(keyPath)) {
  console.error(
    "Missing serviceAccountKey.json. Add your Firestore service account key at the repo root.",
  );
  process.exit(1);
}

admin.initializeApp({
  credential: admin.credential.cert(require(keyPath)),
});

const db = admin.firestore();

async function main() {
  const routesSnap = await db.collection("routes").get();
  console.log(`Found ${routesSnap.size} routes.`);

  let updated = 0;
  const batch = db.batch();
  let ops = 0;

  routesSnap.forEach((routeDoc) => {
    const data = routeDoc.data();
    const list = Array.isArray(data.assignedDriverIds)
      ? [...data.assignedDriverIds]
      : [];
    if (data.assignedDriverId && !list.includes(data.assignedDriverId)) {
      list.push(data.assignedDriverId);
    }
    if (!Array.isArray(data.assignedDriverIds) || list.length > data.assignedDriverIds.length) {
      batch.update(routeDoc.ref, { assignedDriverIds: list });
      updated += 1;
      ops += 1;
    }
    if (ops >= 450) {
      // Firestore batches cap at 500 writes; flush early.
    }
  });

  await batch.commit();
  console.log(`Updated ${updated} routes with assignedDriverIds.`);
  process.exit(0);
}

main().catch((err) => {
  console.error("Backfill failed:", err);
  process.exit(1);
});
