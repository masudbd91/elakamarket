import { Platform } from "react-native";
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from "expo-image-manipulator";
import { trpc } from "@/lib/trpc";

export type UploadedImage = { url: string; storagePath: string };

export function useElakaImageUpload(maxBytes = 5 * 1024 * 1024) {
  const uploadMutation = trpc.elaka.media.uploadImage.useMutation();

  const pickAndUpload = async (): Promise<UploadedImage | null> => {
    if (Platform.OS !== "web") {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        throw new Error("Photo permission is needed to choose an image.");
      }
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: [4, 3],
      quality: 0.78,
      base64: true,
      selectionLimit: 1,
    });

    if (result.canceled || !result.assets[0]) return null;
    const asset = result.assets[0];
    // Resize and recompress in the native image pipeline on mobile and the browser
    // implementation on web. This keeps listing photos near a few hundred KB.
    const firstPass = await ImageManipulator.manipulateAsync(
      asset.uri,
      asset.width > 1280 ? [{ resize: { width: 1280 } }] : [],
      { compress: maxBytes < 1024 * 1024 ? 0.68 : 0.78, format: ImageManipulator.SaveFormat.JPEG, base64: true },
    );
    const firstBase64 = firstPass.base64;
    if (!firstBase64) throw new Error("Could not compress the selected image. Please try again.");

    let compressed = firstPass;
    if (firstBase64.length * 0.75 > maxBytes) {
      compressed = await ImageManipulator.manipulateAsync(
        firstPass.uri,
        [],
        { compress: 0.48, format: ImageManipulator.SaveFormat.JPEG, base64: true },
      );
    }
    if (!compressed.base64 || compressed.base64.length * 0.75 > maxBytes) {
      throw new Error(
        maxBytes < 1024 * 1024
          ? "This photo could not be compressed below 750 KB. Please choose a simpler photo."
          : "Please choose a smaller image (maximum 5 MB).",
      );
    }

    return uploadMutation.mutateAsync({
      base64Data: `data:image/jpeg;base64,${compressed.base64}`,
      contentType: "image/jpeg",
      fileName: asset.fileName ?? `elaka-${Date.now()}.jpg`,
      maxBytes,
    });
  };

  return {
    pickAndUpload,
    isUploading: uploadMutation.isPending,
  };
}
