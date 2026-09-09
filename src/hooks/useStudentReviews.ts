import { useState, useEffect, useCallback } from "react";
import { collection, query, where, onSnapshot } from "firebase/firestore";
import { db } from "@config/firebase";
import { COLLECTIONS } from "@config/firebaseCollections";

export const useStudentReviews = (studentId: string | undefined) => {
  const [reviewedRideIds, setReviewedRideIds] = useState<string[]>([]);
  const [isLoadingReviews, setIsLoadingReviews] = useState<boolean>(true);

  useEffect(() => {
    if (!studentId) {
      setReviewedRideIds([]);
      setIsLoadingReviews(false);
      return;
    }

    setIsLoadingReviews(true);

    const reviewsQuery = query(
      collection(db, COLLECTIONS.REVIEWS),
      where("studentId", "==", studentId)
    );

    const unsubscribe = onSnapshot(
      reviewsQuery,
      (snapshot) => {
        const ids = snapshot.docs.map((doc) => doc.data().rideId as string);
        setReviewedRideIds(ids);
        setIsLoadingReviews(false);
      },
      (error: any) => {
        if (error.code === "permission-denied") {
          setIsLoadingReviews(false);
          return;
        }
        console.error("useStudentReviews listener error:", error);
        setIsLoadingReviews(false);
      }
    );

    return () => {
      unsubscribe();
    };
  }, [studentId]);

  const hasReviewedRide = useCallback(
    (rideId: string) => {
      return reviewedRideIds.includes(rideId);
    },
    [reviewedRideIds]
  );

  return {
    reviewedRideIds,
    hasReviewedRide,
    isLoadingReviews,
  };
};
