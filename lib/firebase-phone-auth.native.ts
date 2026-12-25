import {
  signInWithPhoneNumber,
  signOut,
  type ConfirmationResult,
} from "@react-native-firebase/auth";
import { getFirebaseAuth } from "./firebase.native";

let confirmationResult: ConfirmationResult | null = null;

export async function sendFirebasePhoneCode(
  phoneNumber: string,
  _recaptchaContainerId: string,
): Promise<void> {
  confirmationResult = await signInWithPhoneNumber(
    getFirebaseAuth(),
    phoneNumber,
  );
}

export async function confirmFirebasePhoneCode(code: string): Promise<void> {
  if (!confirmationResult) {
    throw new Error("Request a new verification code before continuing.");
  }
  await confirmationResult.confirm(code);
  confirmationResult = null;
}

export async function getCurrentFirebaseIdToken(): Promise<string | null> {
  const user = getFirebaseAuth().currentUser;
  return user ? user.getIdToken() : null;
}

export async function signOutFirebaseUser(): Promise<void> {
  await signOut(getFirebaseAuth());
}

export function resetFirebasePhoneAuth(): void {
  confirmationResult = null;
}
