import { collection, query, where, getDocs, limit } from "firebase/firestore";
import { db } from "@config/firebase";
import { COLLECTIONS } from "@config/firebaseCollections";

/**
 * Normalizes phone numbers into E.164 standard (+923XXXXXXXXX) and returns variants
 * to match against legacy or differently formatted numbers in Firestore.
 */
export function normalizePhone(phone: string): {
  cleanPhone: string;
  phoneVariants: string[];
} {
  const trimmed = phone.trim();
  const digitsOnly = trimmed.replace(/[^\d]/g, "");

  let cleanPhone = trimmed;
  if (digitsOnly.startsWith("923") && digitsOnly.length === 12) {
    cleanPhone = "+" + digitsOnly;
  } else if (digitsOnly.startsWith("03") && digitsOnly.length === 11) {
    cleanPhone = "+92" + digitsOnly.slice(1);
  } else if (digitsOnly.startsWith("3") && digitsOnly.length === 10) {
    cleanPhone = "+92" + digitsOnly;
  }

  const variantsSet = new Set<string>();
  if (trimmed) variantsSet.add(trimmed);
  if (cleanPhone) variantsSet.add(cleanPhone);
  if (digitsOnly) variantsSet.add(digitsOnly);
  if (digitsOnly.startsWith("923") && digitsOnly.length === 12) {
    variantsSet.add("0" + digitsOnly.slice(2));
  } else if (digitsOnly.startsWith("03") && digitsOnly.length === 11) {
    variantsSet.add(digitsOnly);
  }

  return {
    cleanPhone,
    phoneVariants: Array.from(variantsSet),
  };
}

/**
 * Normalizes CNIC by stripping all non-digit characters (13 digits) and returns variants
 * (raw digits & formatted XXXXX-XXXXXXX-X) to match legacy records in Firestore.
 */
export function normalizeCNIC(cnic: string): {
  cleanCNIC: string;
  cnicVariants: string[];
} {
  const trimmed = cnic.trim();
  const rawDigits = trimmed.replace(/[^\d]/g, "");

  let formattedCNIC = trimmed;
  if (rawDigits.length === 13) {
    formattedCNIC = `${rawDigits.slice(0, 5)}-${rawDigits.slice(5, 12)}-${rawDigits.slice(12)}`;
  }

  const variantsSet = new Set<string>();
  if (trimmed) variantsSet.add(trimmed);
  if (rawDigits) variantsSet.add(rawDigits);
  if (formattedCNIC) variantsSet.add(formattedCNIC);

  const cleanCNIC = formattedCNIC || rawDigits || trimmed;

  return {
    cleanCNIC,
    cnicVariants: Array.from(variantsSet),
  };
}

/**
 * Enforces strict pre-registration uniqueness checks for email, phone, and CNIC
 * against the Firestore `users` collection.
 */
export async function validateUserUniqueness(
  email?: string,
  phone?: string,
  cnic?: string
): Promise<{ cleanEmail: string; cleanPhone: string; cleanCNIC: string }> {
  const cleanEmail = email ? email.trim().toLowerCase() : "";
  const { cleanPhone, phoneVariants } = phone
    ? normalizePhone(phone)
    : { cleanPhone: "", phoneVariants: [] };
  const { cleanCNIC, cnicVariants } = cnic
    ? normalizeCNIC(cnic)
    : { cleanCNIC: "", cnicVariants: [] };

  // Check if Email exists
  if (cleanEmail) {
    const emailQuery = query(
      collection(db, COLLECTIONS.USERS),
      where("email", "==", cleanEmail),
      limit(1)
    );
    const emailSnap = await getDocs(emailQuery);
    if (!emailSnap.empty) {
      throw new Error(
        "This email is already registered. Please login or use a different email."
      );
    }
  }

  // Check if Phone exists
  if (phoneVariants.length > 0) {
    const phoneQuery = query(
      collection(db, COLLECTIONS.USERS),
      where("phone", "in", phoneVariants.slice(0, 10)),
      limit(1)
    );
    const phoneSnap = await getDocs(phoneQuery);
    if (!phoneSnap.empty) {
      throw new Error(
        "This phone number is already registered with another account."
      );
    }
  }

  // Check if CNIC exists
  if (cnicVariants.length > 0) {
    const cnicQuery = query(
      collection(db, COLLECTIONS.USERS),
      where("cnic", "in", cnicVariants.slice(0, 10)),
      limit(1)
    );
    const cnicSnap = await getDocs(cnicQuery);
    if (!cnicSnap.empty) {
      throw new Error("This CNIC is already registered in the system.");
    }
  }

  return { cleanEmail, cleanPhone, cleanCNIC };
}
