export type PhoneDeviceBinding = {
  phone: string;
  deviceId: string;
};

export type FirebasePhoneBindingDecision =
  | { kind: "new" }
  | { kind: "device-conflict" }
  | { kind: "same-device"; account: PhoneDeviceBinding }
  | { kind: "transfer-required"; account: PhoneDeviceBinding }
  | { kind: "transfer"; account: PhoneDeviceBinding };

export function decideFirebasePhoneBinding(
  phone: string,
  deviceId: string,
  accountByDevice: PhoneDeviceBinding | null,
  accountByPhone: PhoneDeviceBinding | null,
  allowDeviceTransfer: boolean,
): FirebasePhoneBindingDecision {
  if (accountByDevice && accountByDevice.phone !== phone) {
    return { kind: "device-conflict" };
  }
  if (!accountByPhone) return { kind: "new" };
  if (accountByPhone.deviceId === deviceId) {
    return { kind: "same-device", account: accountByPhone };
  }
  return allowDeviceTransfer
    ? { kind: "transfer", account: accountByPhone }
    : { kind: "transfer-required", account: accountByPhone };
}
