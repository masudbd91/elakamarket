import { describe, expect, it } from "vitest";
import { decideFirebasePhoneBinding } from "../server/_core/firebase-phone-binding";

describe("Firebase phone/device binding policy", () => {
  const phone = "+8801712345678";
  const deviceId = "device_12345678";

  it("allows a first-time phone and device binding", () => {
    expect(
      decideFirebasePhoneBinding(phone, deviceId, null, null, false),
    ).toEqual({ kind: "new" });
  });

  it("rejects binding a second phone to a device", () => {
    expect(
      decideFirebasePhoneBinding(
        phone,
        deviceId,
        { phone: "+8801812345678", deviceId },
        null,
        false,
      ),
    ).toEqual({ kind: "device-conflict" });
  });

  it("requires explicit consent before transferring a phone to another device", () => {
    const account = { phone, deviceId: "previous_device_1234" };
    expect(
      decideFirebasePhoneBinding(phone, deviceId, null, account, false),
    ).toEqual({ kind: "transfer-required", account });
    expect(
      decideFirebasePhoneBinding(phone, deviceId, null, account, true),
    ).toEqual({ kind: "transfer", account });
  });
});
