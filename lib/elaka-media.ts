import { Platform } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { trpc } from "@/lib/trpc";

export type UploadedImage = { url: string };

export function useElakaImageUpload() {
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
    if (!asset.base64) throw new Error("Could not read the selected image. Please try again.");

    const contentType =
      asset.mimeType === "image/png"
        ? "image/png"
        : asset.mimeType === "image/webp"
          ? "image/webp"
          : "image/jpeg";

    // Base64 expands data by ~33%; enforce the decoded 5 MB server limit client-side too.
    if (asset.base64.length * 0.75 > 5 * 1024 * 1024) {
      throw new Error("Please choose a smaller image (maximum 5 MB).");
    }

    return uploadMutation.mutateAsync({
      base64Data: `data:${contentType};base64,${asset.base64}`,
      contentType,
      fileName: asset.fileName ?? `elaka-${Date.now()}.jpg`,
    });
  };

  return {
    pickAndUpload,
    isUploading: uploadMutation.isPending,
  };
}
