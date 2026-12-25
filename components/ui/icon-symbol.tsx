import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { SymbolWeight, SymbolViewProps } from "expo-symbols";
import { ComponentProps } from "react";
import { type ColorValue, type StyleProp, type TextStyle } from "react-native";

type IconMapping = Partial<
  Record<Extract<SymbolViewProps["name"], string>, ComponentProps<typeof MaterialIcons>["name"]>
>;
export type IconSymbolName = keyof typeof MAPPING;
type MaterialIconColor = ComponentProps<typeof MaterialIcons>["color"];

const MAPPING = {
  "house.fill": "home",
  "paperplane.fill": "send",
  "chevron.left.forwardslash.chevron.right": "code",
  "chevron.right": "chevron-right",
  "chevron.left": "chevron-left",
  "chevron.down": "keyboard-arrow-down",
  "bubble.left.and.bubble.right.fill": "forum",
  "map.fill": "map",
  "message.fill": "chat-bubble",
  "person.fill": "person",
  plus: "add",
  magnifyingglass: "search",
  heart: "favorite-border",
  "heart.fill": "favorite",
  "mappin.and.ellipse": "location-on",
  "checkmark.seal.fill": "verified",
  xmark: "close",
  "bell.fill": "notifications",
  "shield.fill": "verified-user",
  photo: "add-a-photo",
  trash: "delete-outline",
  "star.fill": "star",
  clock: "schedule",
  "phone.fill": "phone-iphone",
  sparkles: "auto-awesome",
  "doc.text.fill": "description",
  "hand.thumbsup": "thumb-up-off-alt",
  "hand.thumbsup.fill": "thumb-up",
  "eye.fill": "visibility",
  "exclamationmark.triangle.fill": "warning",
  "location.fill": "my-location",
  "arrow.triangle.turn.up.right.diamond.fill": "directions",
  "safari.fill": "explore",
  "arrow.clockwise": "refresh",
} satisfies IconMapping;

export function IconSymbol({
  name,
  size = 24,
  color,
  style,
}: {
  name: IconSymbolName;
  size?: number;
  color: ColorValue;
  style?: StyleProp<TextStyle>;
  weight?: SymbolWeight;
}) {
  return (
    <MaterialIcons
      color={color as MaterialIconColor}
      size={size}
      name={MAPPING[name]}
      style={style}
    />
  );
}
