import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useElaka, type ElakaUserProfile } from "@/lib/elaka-context";
import {
  confirmFirebasePhoneCode,
  resetFirebasePhoneAuth,
  sendFirebasePhoneCode,
  signOutFirebaseUser,
} from "@/lib/firebase-phone-auth";
import { trpc } from "@/lib/trpc";
import {
  ELAKA_COLORS,
  formatDistance,
  MAX_SECONDARY_NEIGHBORHOOD_KM,
  normalizeBangladeshPhone,
} from "@/shared/elaka";

type Step = "phone" | "otp" | "neighborhoods";
type AuthMode = "signup" | "login";

export default function OnboardingScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isDesktopWeb = Platform.OS === "web" && width >= 900;
  const {
    deviceId,
    deviceBound,
    boundMaskedPhone,
    setVerifiedSession,
    liveCoords,
    isLocating,
    locationError,
    requestLiveLocation,
  } = useElaka();
  const [gpsStatusMsg, setGpsStatusMsg] = useState<string | null>(null);

  const [authMode, setAuthMode] = useState<AuthMode>("signup");
  const [step, setStep] = useState<Step>("phone");
  const [phoneInput, setPhoneInput] = useState("");
  const [normalizedPhone, setNormalizedPhone] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [isPhoneVerified, setIsPhoneVerified] = useState(false);
  const [isPhoneAuthPending, setIsPhoneAuthPending] = useState(false);
  const [isExistingAccount, setIsExistingAccount] = useState(false);
  const [isDeviceTransfer, setIsDeviceTransfer] = useState(false);
  const [showTransferPrompt, setShowTransferPrompt] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [nbSearch, setNbSearch] = useState("");
  const [primaryId, setPrimaryId] = useState<number | null>(null);
  const [secondaryId, setSecondaryId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const neighborhoodsQuery = trpc.elaka.neighborhoods.list.useQuery(
    { search: nbSearch },
    { enabled: step === "neighborhoods" },
  );

  const nearbyOptionsQuery = trpc.elaka.neighborhoods.nearbyOptions.useQuery(
    { primaryNeighborhoodId: primaryId ?? 1 },
    { enabled: step === "neighborhoods" && Boolean(primaryId) },
  );

  const checkFirebasePhoneBindingMutation =
    trpc.elaka.auth.checkFirebasePhoneBinding.useMutation();
  const completeFirebaseOnboardingMutation =
    trpc.elaka.auth.completeFirebaseOnboarding.useMutation();
  const utils = trpc.useUtils();

  const handleDetectMyLocation = async () => {
    setErrorMsg(null);
    setGpsStatusMsg(null);
    const coords = await requestLiveLocation();
    if (!coords) {
      setErrorMsg(
        locationError ||
          "Could not read your GPS location. Please allow location permission or pick your area below.",
      );
      return;
    }
    try {
      const detected = await utils.elaka.neighborhoods.nearest.fetch({
        lat: coords.lat,
        lng: coords.lng,
      });
      if (detected.nearest) {
        setPrimaryId(detected.nearest.id);
        setSecondaryId(detected.within8km[0]?.id ?? null);
        setGpsStatusMsg(
          `Detected: ${detected.detectedAreaLabel} · Nearest area: ${detected.nearest.nameEn}`,
        );
      }
    } catch {
      setGpsStatusMsg(`GPS active (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})`);
    }
  };

  const selectedPrimary = useMemo(
    () => (neighborhoodsQuery.data ?? []).find((n) => n.id === primaryId) ?? null,
    [neighborhoodsQuery.data, primaryId],
  );

  const handleRequestOtp = async () => {
    if (!deviceId) return;
    setErrorMsg(null);
    setShowTransferPrompt(false);
    const normalized = normalizeBangladeshPhone(phoneInput);
    if (!normalized.ok) {
      setErrorMsg(normalized.error);
      return;
    }

    resetFirebasePhoneAuth();
    setIsPhoneVerified(false);
    setIsPhoneAuthPending(true);
    try {
      await sendFirebasePhoneCode(normalized.e164, "firebase-recaptcha");
      setNormalizedPhone(normalized.e164);
      setOtpCode("");
      setStep("otp");
    } catch (err: any) {
      setErrorMsg(
        err?.message ||
          "Could not start Firebase phone verification. Please check your number and try again.",
      );
    } finally {
      setIsPhoneAuthPending(false);
    }
  };

  const handleContinueFromOtp = async () => {
    setErrorMsg(null);
    if (!isPhoneVerified && otpCode.trim().length !== 6) {
      setErrorMsg("Enter the 6-digit verification code.");
      return;
    }

    setIsPhoneAuthPending(true);
    try {
      if (!isPhoneVerified) {
        await confirmFirebasePhoneCode(otpCode.trim());
        setIsPhoneVerified(true);
      }
      if (!deviceId) return;
      const binding = await checkFirebasePhoneBindingMutation.mutateAsync({
        deviceId,
      });
      setIsExistingAccount(binding.isExistingAccount);
      setIsDeviceTransfer(binding.isDeviceTransfer);
      if (binding.isDeviceTransfer) {
        setShowTransferPrompt(true);
        return;
      }
      if (binding.isExistingAccount) {
        await handleFinishVerification(false, true);
        return;
      }
      if (displayName.trim().length < 2) {
        setErrorMsg(
          "Please enter your name so neighbors know who they are chatting with.",
        );
        return;
      }
      setStep("neighborhoods");
    } catch (err: any) {
      const msg =
        err?.message || "Phone verification failed. Please check the code and try again.";
      setErrorMsg(msg);
      if (/already verified on another device/i.test(msg)) {
        setIsExistingAccount(true);
        setIsDeviceTransfer(true);
        setShowTransferPrompt(true);
      }
    } finally {
      setIsPhoneAuthPending(false);
    }
  };

  const handleFinishVerification = async (
    allowDeviceTransfer = false,
    hasExistingAccount = isExistingAccount,
  ) => {
    if (!deviceId) return;
    setErrorMsg(null);
    if (!hasExistingAccount && !primaryId) {
      setErrorMsg("Please select your primary neighborhood first.");
      return;
    }
    try {
      const res = await completeFirebaseOnboardingMutation.mutateAsync({
        deviceId,
        allowDeviceTransfer,
        displayName: displayName.trim() || undefined,
        primaryNeighborhoodId: primaryId ?? undefined,
        secondaryNeighborhoodId: secondaryId,
      });
      await setVerifiedSession(res.user as ElakaUserProfile);
      router.replace("/(tabs)");
    } catch (err: any) {
      setErrorMsg(err?.message || "Verification failed. Please check your code and try again.");
      if (/already verified on another device/i.test(err?.message || "")) {
        setIsExistingAccount(true);
        setIsDeviceTransfer(true);
        setShowTransferPrompt(true);
        setStep("otp");
      }
    }
  };

  const handleChangePhone = async () => {
    setErrorMsg(null);
    try {
      await signOutFirebaseUser();
      resetFirebasePhoneAuth();
      setIsPhoneVerified(false);
      setShowTransferPrompt(false);
      setStep("phone");
    } catch (err: any) {
      setErrorMsg(err?.message || "Could not reset phone verification.");
    }
  };

  return (
    <ScreenContainer edges={["top", "bottom", "left", "right"]} containerClassName="bg-background">
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={[styles.authLayout, isDesktopWeb && styles.webAuthLayout]}>
          {isDesktopWeb ? (
            <View style={styles.webBrandPanel}>
              <View style={styles.webBrandIdentity}>
                <Image
                  source={require("@/assets/images/icon.png")}
                  style={styles.webLogoImg}
                  contentFit="cover"
                />
                <View>
                  <View style={styles.brandTitleRow}>
                    <Text style={styles.webBrandTitle}>Elaka</Text>
                    <Text style={styles.webBrandBangla}>এলাকা</Text>
                  </View>
                  <Text style={styles.webBrandTagline}>Bangladesh’s neighborhood marketplace</Text>
                </View>
              </View>

              <View style={styles.webBrandMessage}>
                <Text style={styles.webBrandEyebrow}>YOUR NEIGHBORHOOD, CLOSER</Text>
                <Text style={styles.webBrandHeadline}>Good neighbors make better marketplaces.</Text>
                <Text style={styles.webBrandCopy}>
                  Buy, sell and connect with people in the neighborhoods around you.
                </Text>
              </View>

              <Text style={styles.webBrandFooter}>পাশের মানুষের সাথে, পাশের এলাকার জন্য।</Text>
            </View>
          ) : null}

          <View style={isDesktopWeb ? styles.webFormPane : undefined}>
            <ScrollView
              contentContainerStyle={[
                styles.scrollContent,
                isDesktopWeb && styles.webScrollContent,
              ]}
              keyboardShouldPersistTaps="handled"
            >
              {!isDesktopWeb ? (
                <View style={styles.brandHeader}>
                  <Image
                    source={require("@/assets/images/icon.png")}
                    style={styles.logoImg}
                    contentFit="cover"
                  />
                  <View style={{ flex: 1 }}>
                    <View style={styles.brandTitleRow}>
                      <Text style={styles.brandTitle}>Elaka</Text>
                      <Text style={styles.brandBangla}>এলাকা</Text>
                    </View>
                    <Text style={styles.brandTagline}>
                      Bangladesh’s Hyper-Local Marketplace & Neighborhood Square
                    </Text>
                  </View>
                </View>
              ) : null}

              {/* Progress Pills */}
              <View style={styles.stepRow}>
                {(["phone", "otp", "neighborhoods"] as Step[]).map((s) => {
                  const active = step === s;
                  const passed =
                    (s === "phone" && step !== "phone") ||
                    (s === "otp" && step === "neighborhoods");
                  return (
                    <View
                      key={s}
                      style={[
                        styles.stepBar,
                        {
                          backgroundColor: active
                            ? ELAKA_COLORS.skyBlue
                            : passed
                              ? ELAKA_COLORS.scarletRed
                              : ELAKA_COLORS.border,
                        },
                      ]}
                    />
                  );
                })}
              </View>

              {/* One-Device Notice */}
              <View style={styles.trustNotice}>
                <IconSymbol name="shield.fill" size={18} color={ELAKA_COLORS.skyBlue} />
                <Text style={styles.trustNoticeText}>
                  {deviceBound && boundMaskedPhone
                    ? `This device is already linked to ${boundMaskedPhone}. Re-verify that number to restore your session.`
                    : "এক ডিভাইস, এক নম্বর — Elaka verifies one Bangladesh mobile number once per device to keep your neighborhood spam-free."}
                </Text>
              </View>

              {errorMsg ? (
                <View style={styles.errorBox}>
                  <IconSymbol name="exclamationmark.triangle.fill" size={18} color={ELAKA_COLORS.scarletRed} />
                  <Text style={styles.errorText}>{errorMsg}</Text>
                </View>
              ) : null}

              {/* STEP 1: PHONE ENTRY */}
              {step === "phone" && (
            <View style={styles.card}>
              {/* New Account vs Log In Switcher */}
              <View style={styles.modeSwitcher}>
                <Pressable
                  onPress={() => {
                    setAuthMode("signup");
                    setErrorMsg(null);
                    setShowTransferPrompt(false);
                  }}
                  style={[
                    styles.modeTab,
                    authMode === "signup" && styles.modeTabActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.modeTabText,
                      authMode === "signup" && styles.modeTabTextActive,
                    ]}
                  >
                    New Account · নতুন
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    setAuthMode("login");
                    setErrorMsg(null);
                    setShowTransferPrompt(false);
                  }}
                  style={[
                    styles.modeTab,
                    authMode === "login" && styles.modeTabActiveLogin,
                  ]}
                >
                  <Text
                    style={[
                      styles.modeTabText,
                      authMode === "login" && styles.modeTabTextActive,
                    ]}
                  >
                    Log In · লগইন
                  </Text>
                </Pressable>
              </View>

              <Text style={styles.cardTitle}>
                {authMode === "login"
                  ? "Log In to Your Account"
                  : "Verify Your Phone Number"}
              </Text>
              <Text style={styles.cardSub}>
                {authMode === "login"
                  ? "আগে অ্যাকাউন্ট থাকলে বা অ্যাপ রি-ইনস্টল করলে আপনার মোবাইল নম্বর দিয়ে লগইন করুন। ওটিপি ভেরিফাই হলে পুরোনো ডিভাইস থেকে লগআউট হয়ে এখানে চালু হবে।"
                  : "আপনার বাংলাদেশি মোবাইল নম্বর দিন। একবার ভেরিফাই করলে এই ডিভাইসে আর বারবার লগইন করতে হবে না।"}
              </Text>

              <View style={styles.phoneInputRow}>
                <View style={styles.countryBadge}>
                  <Text style={styles.countryCode}>BD +880</Text>
                </View>
                <TextInput
                  value={phoneInput}
                  onChangeText={setPhoneInput}
                  placeholder="01712-345678"
                  placeholderTextColor={ELAKA_COLORS.muted}
                  keyboardType="phone-pad"
                  maxLength={16}
                  style={styles.phoneInput}
                />
              </View>

              {Platform.OS === "web" ? (
                <View nativeID="firebase-recaptcha" />
              ) : null}

              <Pressable
                onPress={handleRequestOtp}
                disabled={isPhoneAuthPending || phoneInput.trim().length < 10}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  (isPhoneAuthPending || phoneInput.trim().length < 10) &&
                    styles.disabledBtn,
                  pressed && { opacity: 0.85 },
                ]}
              >
                {isPhoneAuthPending ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.primaryBtnText}>
                    {authMode === "login"
                      ? "Verify Phone to Log In · লগইন করুন"
                      : "Verify My Phone · ফোন যাচাই করুন"}
                  </Text>
                )}
              </Pressable>

              <View style={styles.featureList}>
                <View style={styles.featureRow}>
                  <IconSymbol name="checkmark.seal.fill" size={16} color={ELAKA_COLORS.skyBlue} />
                  <Text style={styles.featureText}>Connect up to 2 nearby neighborhoods (within 8 km)</Text>
                </View>
                <View style={styles.featureRow}>
                  <IconSymbol name="checkmark.seal.fill" size={16} color={ELAKA_COLORS.skyBlue} />
                  <Text style={styles.featureText}>Buy, sell & share free items face-to-face in BDT (৳)</Text>
                </View>
                <View style={styles.featureRow}>
                  <IconSymbol name="checkmark.seal.fill" size={16} color={ELAKA_COLORS.scarletRed} />
                  <Text style={styles.featureText}>1 verified phone per device — no fake seller accounts</Text>
                </View>
              </View>
            </View>
              )}

              {/* STEP 2: OTP + DISPLAY NAME */}
              {step === "otp" && (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>
                {isExistingAccount ? "Verify to Log In" : "Enter Verification Code"}
              </Text>
              <Text style={styles.cardSub}>
                Firebase sent a verification code to{" "}
                <Text style={{ fontWeight: "700", color: ELAKA_COLORS.ink }}>{normalizedPhone}</Text>
              </Text>

              {isDeviceTransfer ? (
                <View style={styles.transferNoticeInline}>
                  <IconSymbol name="shield.fill" size={16} color={ELAKA_COLORS.skyBlue} />
                  <Text style={styles.transferNoticeInlineText}>
                    This account is active on another device. Confirm below to move it here and sign out the previous device.
                  </Text>
                </View>
              ) : null}

              <Text style={styles.fieldLabel}>6-Digit Code · ভেরিফিকেশন কোড</Text>
              <TextInput
                value={otpCode}
                onChangeText={(t) => setOtpCode(t.replace(/[^\d]/g, "").slice(0, 6))}
                placeholder="123456"
                placeholderTextColor={ELAKA_COLORS.muted}
                keyboardType="number-pad"
                maxLength={6}
                style={[styles.textInput, styles.otpInput]}
              />

              {!isExistingAccount ? (
                <>
                  <Text style={styles.fieldLabel}>Your Display Name · আপনার নাম</Text>
                  <TextInput
                    value={displayName}
                    onChangeText={setDisplayName}
                    placeholder="e.g. Masud Rahman"
                    placeholderTextColor={ELAKA_COLORS.muted}
                    maxLength={50}
                    style={styles.textInput}
                  />
                </>
              ) : null}

              <Pressable
                onPress={handleContinueFromOtp}
                disabled={isPhoneAuthPending || checkFirebasePhoneBindingMutation.isPending}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  (isPhoneAuthPending || checkFirebasePhoneBindingMutation.isPending) &&
                    styles.disabledBtn,
                  pressed && { opacity: 0.85 },
                ]}
              >
                {isPhoneAuthPending || checkFirebasePhoneBindingMutation.isPending ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.primaryBtnText}>
                    {isExistingAccount
                      ? "Verify & Log In · লগইন করুন"
                      : isPhoneVerified
                        ? "Continue to Choose Nearby Areas →"
                        : "Verify Code & Continue · যাচাই করুন"}
                  </Text>
                )}
              </Pressable>

              {showTransferPrompt ? (
                <View style={styles.transferPromptBox}>
                  <Text style={styles.transferPromptTitle}>
                    Move your account to this device?
                  </Text>
                  <Text style={styles.transferPromptSub}>
                    Confirming will sign out the previous device and move this account here.
                  </Text>
                  <Pressable
                    onPress={() => void handleFinishVerification(true, true)}
                    disabled={completeFirebaseOnboardingMutation.isPending}
                    style={({ pressed }) => [
                      styles.transferPromptBtn,
                      pressed && { opacity: 0.85 },
                    ]}
                  >
                    {completeFirebaseOnboardingMutation.isPending ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.transferPromptBtnText}>
                        Move Account Here · এই ডিভাইসে নিন
                      </Text>
                    )}
                  </Pressable>
                </View>
              ) : null}

              <Pressable
                onPress={() => void handleChangePhone()}
                style={({ pressed }) => [styles.linkBtn, pressed && { opacity: 0.7 }]}
              >
                <Text style={styles.linkBtnText}>← Change Phone Number</Text>
              </Pressable>
            </View>
              )}

              {/* STEP 3: 2 NEARBY NEIGHBORHOODS */}
              {step === "neighborhoods" && (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Connect Up To 2 Nearby Areas</Text>
              <Text style={styles.cardSub}>
                প্রথমে আপনার মূল এলাকা নির্বাচন করুন, এরপর {MAX_SECONDARY_NEIGHBORHOOD_KM} কি.মি.-এর মধ্যে আরও ১টি পাশের এলাকা যুক্ত করতে পারবেন।
              </Text>

              {/* Live GPS Auto-Detect Button */}
              <Pressable
                onPress={handleDetectMyLocation}
                disabled={isLocating}
                style={({ pressed }) => [styles.gpsDetectBtn, pressed && { opacity: 0.85 }]}
              >
                {isLocating ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <IconSymbol name="location.fill" size={18} color="#FFFFFF" />
                )}
                <Text style={styles.gpsDetectText}>
                  {isLocating
                    ? "Detecting Your Live Location..."
                    : liveCoords
                      ? "Refresh My Live GPS Location"
                      : "Use My Current Location (GPS)"}
                </Text>
              </Pressable>

              {gpsStatusMsg ? (
                <View style={styles.gpsDetectedBanner}>
                  <IconSymbol name="checkmark.seal.fill" size={16} color="#16A34A" />
                  <Text style={styles.gpsDetectedText}>{gpsStatusMsg}</Text>
                </View>
              ) : null}

              {/* Selected Summary Chips */}
              <View style={styles.selectedSummaryRow}>
                <View
                  style={[
                    styles.slotChip,
                    primaryId
                      ? { backgroundColor: ELAKA_COLORS.skyBlueSoft, borderColor: ELAKA_COLORS.skyBlue }
                      : {},
                  ]}
                >
                  <Text style={styles.slotLabel}>1. Primary · মূল এলাকা</Text>
                  <Text style={styles.slotValue}>
                    {selectedPrimary ? `${selectedPrimary.nameEn} (${selectedPrimary.nameBn})` : "Tap below to pick"}
                  </Text>
                </View>

                <View
                  style={[
                    styles.slotChip,
                    secondaryId
                      ? { backgroundColor: ELAKA_COLORS.scarletRedSoft, borderColor: ELAKA_COLORS.scarletRed }
                      : {},
                  ]}
                >
                  <Text style={styles.slotLabel}>2. Nearby · পাশের এলাকা (Optional)</Text>
                  <Text style={styles.slotValue}>
                    {secondaryId
                      ? (nearbyOptionsQuery.data ?? []).find((n) => n.id === secondaryId)?.nameEn ??
                        "Selected"
                      : primaryId
                        ? "Pick within 8 km"
                        : "Pick primary first"}
                  </Text>
                </View>
              </View>

              {!primaryId ? (
                <>
                  <TextInput
                    value={nbSearch}
                    onChangeText={setNbSearch}
                    placeholder="Search Dhanmondi, Mirpur, Uttara, Banani, Agrabad..."
                    placeholderTextColor={ELAKA_COLORS.muted}
                    style={styles.textInput}
                  />
                  {neighborhoodsQuery.isLoading ? (
                    <ActivityIndicator color={ELAKA_COLORS.skyBlue} style={{ marginVertical: 16 }} />
                  ) : (
                    <View style={styles.nbList}>
                      {(neighborhoodsQuery.data ?? []).map((nb) => (
                        <Pressable
                          key={nb.id}
                          onPress={() => {
                            setPrimaryId(nb.id);
                            setSecondaryId(null);
                          }}
                          style={({ pressed }) => [
                            styles.nbRow,
                            pressed && { backgroundColor: ELAKA_COLORS.skyBlueSoft },
                          ]}
                        >
                          <View style={{ flex: 1 }}>
                            <Text style={styles.nbName}>
                              {nb.nameEn} · <Text style={{ color: ELAKA_COLORS.skyBlueDark }}>{nb.nameBn}</Text>
                            </Text>
                            <Text style={styles.nbMeta}>
                              {nb.city} · {nb.landmark}
                            </Text>
                          </View>
                          <IconSymbol name="chevron.right" size={18} color={ELAKA_COLORS.muted} />
                        </Pressable>
                      ))}
                    </View>
                  )}
                </>
              ) : (
                <>
                  <View style={styles.nearbyHeaderRow}>
                    <Text style={styles.fieldLabel}>
                      Nearby Neighborhoods (≤ {MAX_SECONDARY_NEIGHBORHOOD_KM} km from {selectedPrimary?.nameEn})
                    </Text>
                    <Pressable
                      onPress={() => {
                        setPrimaryId(null);
                        setSecondaryId(null);
                      }}
                      style={({ pressed }) => [pressed && { opacity: 0.7 }]}
                    >
                      <Text style={styles.changeText}>Change Primary</Text>
                    </Pressable>
                  </View>

                  {nearbyOptionsQuery.isLoading ? (
                    <ActivityIndicator color={ELAKA_COLORS.skyBlue} style={{ marginVertical: 16 }} />
                  ) : (
                    <View style={styles.nbList}>
                      {(nearbyOptionsQuery.data ?? []).map((nb) => {
                        const isPicked = secondaryId === nb.id;
                        return (
                          <Pressable
                            key={nb.id}
                            onPress={() => setSecondaryId(isPicked ? null : nb.id)}
                            style={({ pressed }) => [
                              styles.nbRow,
                              isPicked && styles.nbRowSelected,
                              pressed && { opacity: 0.85 },
                            ]}
                          >
                            <View style={{ flex: 1 }}>
                              <Text style={styles.nbName}>
                                {nb.nameEn} · {nb.nameBn}
                              </Text>
                              <Text style={styles.nbMeta}>
                                {formatDistance(nb.distanceKm)} away · {nb.landmark}
                              </Text>
                            </View>
                            <View
                              style={[
                                styles.pickPill,
                                isPicked && { backgroundColor: ELAKA_COLORS.scarletRed },
                              ]}
                            >
                              <Text style={[styles.pickPillText, isPicked && { color: "#FFFFFF" }]}>
                                {isPicked ? "Connected" : "+ Connect"}
                              </Text>
                            </View>
                          </Pressable>
                        );
                      })}
                    </View>
                  )}

                  <Pressable
                    onPress={() => void handleFinishVerification()}
                    disabled={completeFirebaseOnboardingMutation.isPending}
                    style={({ pressed }) => [
                      styles.primaryBtn,
                      { marginTop: 12 },
                      completeFirebaseOnboardingMutation.isPending && styles.disabledBtn,
                      pressed && { opacity: 0.85 },
                    ]}
                  >
                    {completeFirebaseOnboardingMutation.isPending ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.primaryBtnText}>
                        Verify & Enter My Elaka · শুরু করুন
                      </Text>
                    )}
                  </Pressable>
                </>
              )}
            </View>
              )}

              {/* Legal footer */}
              <Pressable
                onPress={() => router.push("/legal")}
                style={({ pressed }) => [styles.legalFooter, pressed && { opacity: 0.7 }]}
              >
                <Text style={styles.legalFooterText}>
                  By continuing, you agree to Elaka’s Privacy Policy, Terms & Meetup Safety Guidelines.
                </Text>
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  authLayout: {
    flex: 1,
  },
  webAuthLayout: {
    flexDirection: "row",
    minHeight: "100%",
  },
  webBrandPanel: {
    width: "43%",
    minHeight: "100%",
    paddingHorizontal: 48,
    paddingVertical: 44,
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    justifyContent: "space-between",
  },
  webBrandIdentity: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  webLogoImg: {
    width: 72,
    height: 72,
    borderRadius: 20,
  },
  webBrandTitle: {
    fontSize: 32,
    fontWeight: "900",
    color: ELAKA_COLORS.ink,
    letterSpacing: -0.5,
  },
  webBrandBangla: {
    fontSize: 22,
    fontWeight: "800",
    color: ELAKA_COLORS.skyBlue,
  },
  webBrandTagline: {
    fontSize: 12,
    color: ELAKA_COLORS.muted,
    marginTop: 2,
  },
  webBrandMessage: {
    maxWidth: 480,
    gap: 14,
    marginVertical: 48,
  },
  webBrandEyebrow: {
    color: ELAKA_COLORS.skyBlueDark,
    fontSize: 11,
    fontWeight: "900",
    letterSpacing: 1.5,
  },
  webBrandHeadline: {
    color: ELAKA_COLORS.ink,
    fontSize: 44,
    lineHeight: 52,
    fontWeight: "900",
    letterSpacing: -1,
  },
  webBrandCopy: {
    color: ELAKA_COLORS.inkSecondary,
    fontSize: 16,
    lineHeight: 25,
    maxWidth: 400,
  },
  webBrandFooter: {
    color: ELAKA_COLORS.skyBlueDark,
    fontSize: 14,
    fontWeight: "700",
  },
  webFormPane: {
    flex: 1,
    minWidth: 0,
    justifyContent: "center",
    backgroundColor: ELAKA_COLORS.cloudWhite,
  },
  webScrollContent: {
    flexGrow: 1,
    justifyContent: "center",
    width: "100%",
    maxWidth: 640,
    alignSelf: "center",
    paddingHorizontal: 48,
    paddingVertical: 40,
  },
  scrollContent: {
    padding: 20,
    gap: 16,
    paddingBottom: 40,
  },
  brandHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    marginTop: 8,
  },
  logoImg: {
    width: 60,
    height: 60,
    borderRadius: 16,
  },
  brandTitleRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 8,
  },
  brandTitle: {
    fontSize: 28,
    fontWeight: "900",
    color: ELAKA_COLORS.ink,
    letterSpacing: -0.5,
  },
  brandBangla: {
    fontSize: 20,
    fontWeight: "800",
    color: ELAKA_COLORS.skyBlue,
  },
  brandTagline: {
    fontSize: 13,
    color: ELAKA_COLORS.muted,
    marginTop: 2,
  },
  stepRow: {
    flexDirection: "row",
    gap: 8,
  },
  stepBar: {
    flex: 1,
    height: 5,
    borderRadius: 99,
  },
  trustNotice: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    padding: 12,
    borderRadius: 12,
  },
  trustNoticeText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    color: ELAKA_COLORS.inkSecondary,
    fontWeight: "500",
  },
  errorBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: ELAKA_COLORS.scarletRedSoft,
    borderColor: "#FCA5A5",
    borderWidth: 1,
    padding: 12,
    borderRadius: 12,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    color: ELAKA_COLORS.scarletRedDark,
    fontWeight: "600",
  },
  transferPromptBox: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1.5,
    borderColor: ELAKA_COLORS.skyBlue,
    borderRadius: 14,
    padding: 14,
    gap: 8,
  },
  transferPromptTitle: {
    fontSize: 14.5,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  transferPromptSub: {
    fontSize: 12.5,
    lineHeight: 18,
    color: ELAKA_COLORS.muted,
  },
  transferPromptBtn: {
    backgroundColor: ELAKA_COLORS.scarletRed,
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 14,
    alignItems: "center",
    marginTop: 2,
  },
  transferPromptBtnText: {
    color: "#FFFFFF",
    fontSize: 13.5,
    fontWeight: "800",
  },
  modeSwitcher: {
    flexDirection: "row",
    backgroundColor: ELAKA_COLORS.cloudWhite,
    borderRadius: 12,
    padding: 4,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    gap: 4,
  },
  modeTab: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  modeTabActive: {
    backgroundColor: ELAKA_COLORS.skyBlue,
  },
  modeTabActiveLogin: {
    backgroundColor: ELAKA_COLORS.scarletRed,
  },
  modeTabText: {
    fontSize: 13,
    fontWeight: "800",
    color: ELAKA_COLORS.muted,
  },
  modeTabTextActive: {
    color: "#FFFFFF",
  },
  transferNoticeInline: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    borderRadius: 10,
    padding: 10,
  },
  transferNoticeInlineText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: ELAKA_COLORS.inkSecondary,
    fontWeight: "600",
  },
  card: {
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    gap: 12,
  },
  cardTitle: {
    fontSize: 20,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  cardSub: {
    fontSize: 13.5,
    lineHeight: 20,
    color: ELAKA_COLORS.muted,
  },
  phoneInputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 4,
  },
  countryBadge: {
    backgroundColor: ELAKA_COLORS.cloudWhite,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 52,
    justifyContent: "center",
  },
  countryCode: {
    fontSize: 14,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  phoneInput: {
    flex: 1,
    height: 52,
    borderWidth: 1.5,
    borderColor: ELAKA_COLORS.skyBlue,
    borderRadius: 12,
    paddingHorizontal: 14,
    fontSize: 17,
    fontWeight: "700",
    color: ELAKA_COLORS.ink,
    backgroundColor: "#FFFFFF",
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: "700",
    color: ELAKA_COLORS.inkSecondary,
    marginTop: 4,
  },
  textInput: {
    height: 48,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    fontSize: 15,
    color: ELAKA_COLORS.ink,
    backgroundColor: ELAKA_COLORS.cloudWhite,
  },
  otpInput: {
    fontSize: 22,
    fontWeight: "800",
    letterSpacing: 8,
    textAlign: "center",
    borderColor: ELAKA_COLORS.skyBlue,
    backgroundColor: "#FFFFFF",
  },
  previewOtpBanner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFFBEB",
    borderWidth: 1,
    borderColor: "#FDE68A",
    borderRadius: 12,
    padding: 12,
    gap: 10,
  },
  previewOtpLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: "#92400E",
  },
  previewOtpCode: {
    fontSize: 22,
    fontWeight: "900",
    color: ELAKA_COLORS.ink,
    letterSpacing: 4,
  },
  fillBtn: {
    backgroundColor: ELAKA_COLORS.skyBlue,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
  },
  fillBtnText: {
    color: "#FFFFFF",
    fontWeight: "700",
    fontSize: 13,
  },
  primaryBtn: {
    height: 52,
    borderRadius: 14,
    backgroundColor: ELAKA_COLORS.skyBlue,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  disabledBtn: {
    opacity: 0.5,
  },
  primaryBtnText: {
    color: "#FFFFFF",
    fontSize: 15.5,
    fontWeight: "800",
  },
  linkBtn: {
    alignItems: "center",
    paddingVertical: 8,
  },
  linkBtnText: {
    color: ELAKA_COLORS.skyBlueDark,
    fontWeight: "700",
    fontSize: 13.5,
  },
  featureList: {
    gap: 8,
    marginTop: 6,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: ELAKA_COLORS.border,
  },
  featureRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  featureText: {
    flex: 1,
    fontSize: 13,
    color: ELAKA_COLORS.inkSecondary,
  },
  selectedSummaryRow: {
    gap: 8,
  },
  slotChip: {
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    backgroundColor: ELAKA_COLORS.cloudWhite,
    borderRadius: 12,
    padding: 10,
    gap: 2,
  },
  slotLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: ELAKA_COLORS.muted,
  },
  slotValue: {
    fontSize: 14,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  nearbyHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  changeText: {
    fontSize: 12.5,
    fontWeight: "700",
    color: ELAKA_COLORS.skyBlueDark,
  },
  nbList: {
    maxHeight: 280,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    borderRadius: 12,
    overflow: "hidden",
  },
  nbRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: ELAKA_COLORS.border,
    backgroundColor: "#FFFFFF",
    gap: 8,
  },
  nbRowSelected: {
    backgroundColor: ELAKA_COLORS.scarletRedSoft,
  },
  nbName: {
    fontSize: 14.5,
    fontWeight: "700",
    color: ELAKA_COLORS.ink,
  },
  nbMeta: {
    fontSize: 12,
    color: ELAKA_COLORS.muted,
    marginTop: 2,
  },
  pickPill: {
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
  },
  pickPillText: {
    fontSize: 12,
    fontWeight: "700",
    color: ELAKA_COLORS.skyBlueDark,
  },
  gpsDetectBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    height: 46,
    borderRadius: 12,
    backgroundColor: ELAKA_COLORS.skyBlue,
  },
  gpsDetectText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "800",
  },
  gpsDetectedBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#DCFCE7",
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  gpsDetectedText: {
    flex: 1,
    fontSize: 12,
    fontWeight: "700",
    color: "#15803D",
  },
  legalFooter: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    alignItems: "center",
  },
  legalFooterText: {
    fontSize: 12,
    color: ELAKA_COLORS.muted,
    textAlign: "center",
    textDecorationLine: "underline",
  },
});
