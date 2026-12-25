import {
  RecaptchaVerifier,
  signInWithPhoneNumber,
  type ConfirmationResult,
} from "firebase/auth";
import { getFirebaseAuth } from "./firebase";

let confirmationResult: ConfirmationResult | null = null;
let recaptchaVerifier: RecaptchaVerifier | null = null;

function getRecaptchaVerifier(containerId: string): RecaptchaVerifier {
  if (typeof document === "undefined" || !document.getElementById(containerId)) {
    throw new Error("Phone verification is not ready. Please refresh and try again.");
  }
  if (!recaptchaVerifier) {
    recaptchaVerifier = new RecaptchaVerifier(getFirebaseAuth(), containerId, {
      size: "invisible",
    });
  }
  return recaptchaVerifier;
}

export async function sendFirebasePhoneCode(
  phoneNumber: string,
  recaptchaContainerId: string,
): Promise<void> {
  confirmationResult = null;
  try {
    confirmationResult = await signInWithPhoneNumber(
      getFirebaseAuth(),
      phoneNumber,
      getRecaptchaVerifier(recaptchaContainerId),
    );
  } catch (error) {
    resetFirebasePhoneAuth();
    throw error;
  }
}

export async function confirmFirebasePhoneCode(code: string): Promise<void> {
  if (!confirmationResult) {
    throw new Error("Request a new verification code before continuing.");
  }
  await confirmationResult.confirm(code);
  confirmationResult = null;
}

export async function getCurrentFirebaseIdToken(): Promise<string | null> {
  return (await getFirebaseAuth().currentUser?.getIdToken()) ?? null;
}

export async function signOutFirebaseUser(): Promise<void> {
  await getFirebaseAuth().signOut();
}

export function resetFirebasePhoneAuth(): void {
  confirmationResult = null;
  recaptchaVerifier?.clear();
  recaptchaVerifier = null;
}
