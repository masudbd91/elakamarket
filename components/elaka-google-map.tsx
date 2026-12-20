import React, { useEffect, useMemo } from "react";
import { Linking, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import Constants from "expo-constants";
import { WebView } from "react-native-webview";
import { IconSymbol } from "@/components/ui/icon-symbol";
import {
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsNearbySearchUrl,
  buildGoogleMapsPlaceUrl,
} from "@/lib/elaka-location";
import { trpc } from "@/lib/trpc";
import { ELAKA_COLORS, formatDistance } from "@/shared/elaka";

export type MapPlacePin = {
  id: string;
  name: string;
  category: string;
  address: string;
  openHours: string;
  lat: number;
  lng: number;
  distanceKm: number;
  ratingTenths: number;
  neighborhoodNameEn: string;
  source: "live_map" | "elaka_spot";
};

type ElakaGoogleMapProps = {
  originLat: number;
  originLng: number;
  isLiveGps: boolean;
  areaLabel: string;
  places: MapPlacePin[];
  selectedPlace: MapPlacePin | null;
  onSelectPlace: (placeId: string) => void;
  onRequestGps: () => void;
  isLocating: boolean;
  height?: number;
};

function getExplicitClientGoogleMapsJsUrl(): string | null {
  const fromExtra = (Constants.expoConfig?.extra as { googleMapsApiKey?: string } | undefined)
    ?.googleMapsApiKey;
  const key = (fromExtra || process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY || "").trim();
  if (!key) return null;
  return `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&libraries=places`;
}

function buildGoogleMapsJsHtml(
  jsApiUrl: string,
  originLat: number,
  originLng: number,
  isLiveGps: boolean,
  selectedPlace: MapPlacePin | null,
  places: MapPlacePin[],
): string {
  const centerLat = selectedPlace ? selectedPlace.lat : originLat;
  const centerLng = selectedPlace ? selectedPlace.lng : originLng;
  const safePlaces = JSON.stringify(
    places.slice(0, 24).map((p) => ({
      id: p.id,
      name: p.name,
      address: p.address,
      distanceLabel: formatDistance(p.distanceKm),
      rating: (p.ratingTenths / 10).toFixed(1),
      lat: p.lat,
      lng: p.lng,
      selected: selectedPlace?.id === p.id,
      source: p.source,
    })),
  );
  const scriptSrc = jsApiUrl.includes("callback=")
    ? jsApiUrl
    : `${jsApiUrl}${jsApiUrl.includes("?") ? "&" : "?"}callback=initElakaMap`;

  return `<!doctype html>
<html>
<head>
  <meta name="viewport" content="initial-scale=1.0, user-scalable=yes" />
  <style>
    html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: #EAF5FC; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .elaka-iw { min-width: 140px; padding: 2px 2px; }
    .elaka-iw-title { font-size: 13px; font-weight: 800; color: #0F172A; margin-bottom: 2px; }
    .elaka-iw-meta { font-size: 11px; color: #475569; }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    function initElakaMap() {
      const origin = { lat: ${originLat}, lng: ${originLng} };
      const center = { lat: ${centerLat}, lng: ${centerLng} };
      const map = new google.maps.Map(document.getElementById('map'), {
        center,
        zoom: 15,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: false,
        zoomControl: true,
        gestureHandling: 'greedy',
      });

      // Pulsing halo + dot for user's live GPS or saved area center
      new google.maps.Circle({
        map,
        center: origin,
        radius: ${isLiveGps ? 140 : 260},
        fillColor: '#2C99D6',
        fillOpacity: 0.16,
        strokeColor: '#2C99D6',
        strokeOpacity: 0.4,
        strokeWeight: 1.5,
      });

      new google.maps.Marker({
        position: origin,
        map,
        zIndex: 999,
        title: ${JSON.stringify(isLiveGps ? "Your Live GPS Location" : "Saved Neighborhood Center")},
        icon: {
          path: google.maps.SymbolPath.CIRCLE,
          scale: 9,
          fillColor: '#2C99D6',
          fillOpacity: 1,
          strokeColor: '#FFFFFF',
          strokeWeight: 3,
        },
      });

      const infoWindow = new google.maps.InfoWindow();
      const pins = ${safePlaces};
      const bounds = new google.maps.LatLngBounds();
      bounds.extend(origin);

      pins.forEach((p) => {
        const pos = { lat: p.lat, lng: p.lng };
        if (Math.abs(p.lat - origin.lat) < 0.08 && Math.abs(p.lng - origin.lng) < 0.08) {
          bounds.extend(pos);
        }
        const marker = new google.maps.Marker({
          position: pos,
          map,
          zIndex: p.selected ? 900 : 500,
          title: p.name,
          icon: {
            path: google.maps.SymbolPath.CIRCLE,
            scale: p.selected ? 10 : 7.5,
            fillColor: p.selected ? '#EB2F33' : (p.source === 'elaka_spot' ? '#2C99D6' : '#FFFFFF'),
            fillOpacity: 1,
            strokeColor: p.selected ? '#FFFFFF' : (p.source === 'elaka_spot' ? '#FFFFFF' : '#2C99D6'),
            strokeWeight: 3,
          },
        });

        const openInfo = () => {
          const safeName = p.name.replace(/</g, '&lt;').replace(/>/g, '&gt;');
          const safeMeta = (p.distanceLabel + ' · ★ ' + p.rating).replace(/</g, '&lt;');
          infoWindow.setContent('<div class="elaka-iw"><div class="elaka-iw-title">' + safeName + '</div><div class="elaka-iw-meta">' + safeMeta + '</div></div>');
          infoWindow.open({ anchor: marker, map, shouldFocus: false });
        };

        if (p.selected) {
          openInfo();
        }

        marker.addListener('click', () => {
          openInfo();
          if (window.ReactNativeWebView) {
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'select', id: p.id }));
          } else if (window.parent) {
            window.parent.postMessage({ type: 'elaka_map_select', id: p.id }, '*');
          }
        });
      });

      if (${selectedPlace ? "false" : "true"} && pins.length > 0) {
        map.fitBounds(bounds, { top: 56, right: 24, bottom: 24, left: 24 });
        google.maps.event.addListenerOnce(map, 'bounds_changed', () => {
          if (map.getZoom() > 16) map.setZoom(16);
        });
      }
    }
  </script>
  <script async defer src="${scriptSrc}"></script>
</body>
</html>`;
}

export function ElakaGoogleMap({
  originLat,
  originLng,
  isLiveGps,
  areaLabel,
  places,
  selectedPlace,
  onSelectPlace,
  onRequestGps,
  isLocating,
  height = 256,
}: ElakaGoogleMapProps) {
  const mapConfigQuery = trpc.elaka.places.mapConfig.useQuery(undefined, {
    staleTime: 1000 * 60 * 30,
  });

  const jsApiUrl = mapConfigQuery.data?.jsApiUrl || getExplicitClientGoogleMapsJsUrl();
  const focusLat = selectedPlace ? selectedPlace.lat : originLat;
  const focusLng = selectedPlace ? selectedPlace.lng : originLng;
  const focusQuery = selectedPlace
    ? `${selectedPlace.lat.toFixed(6)},${selectedPlace.lng.toFixed(6)} (${selectedPlace.name})`
    : `${originLat.toFixed(6)},${originLng.toFixed(6)}`;

  const embedUrl = useMemo(
    () =>
      `https://maps.google.com/maps?q=${encodeURIComponent(focusQuery)}&ll=${focusLat.toFixed(6)},${focusLng.toFixed(6)}&z=15&hl=en&output=embed`,
    [focusQuery, focusLat, focusLng],
  );

  const jsHtml = useMemo(
    () =>
      jsApiUrl
        ? buildGoogleMapsJsHtml(jsApiUrl, originLat, originLng, isLiveGps, selectedPlace, places)
        : null,
    [jsApiUrl, originLat, originLng, isLiveGps, selectedPlace, places],
  );

  // Sync Google Maps marker clicks from Web iframe back to React state
  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    const handler = (event: MessageEvent) => {
      if (event.data?.type === "elaka_map_select" && typeof event.data.id === "string") {
        onSelectPlace(event.data.id);
      }
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, [onSelectPlace]);

  const openGoogleMapsExternal = () => {
    const url = selectedPlace
      ? buildGoogleMapsPlaceUrl(selectedPlace.lat, selectedPlace.lng, selectedPlace.name)
      : buildGoogleMapsNearbySearchUrl(originLat, originLng);
    Linking.openURL(url);
  };

  const openDirections = () => {
    if (!selectedPlace) {
      openGoogleMapsExternal();
      return;
    }
    const url = buildGoogleMapsDirectionsUrl(
      selectedPlace.lat,
      selectedPlace.lng,
      isLiveGps ? { lat: originLat, lng: originLng } : null,
    );
    Linking.openURL(url);
  };

  return (
    <View style={styles.wrapper}>
      {/* Interactive Google Maps Canvas */}
      <View style={[styles.mapFrame, { height }]}>
        {Platform.OS === "web" ? (
          jsHtml ? (
            <iframe
              title="Elaka Google Maps"
              srcDoc={jsHtml}
              style={{ width: "100%", height: "100%", border: 0 }}
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
            />
          ) : (
            <iframe
              title="Elaka Google Maps"
              src={embedUrl}
              style={{ width: "100%", height: "100%", border: 0 }}
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
            />
          )
        ) : (
          <WebView
            key={
              jsHtml
                ? `js-${originLat.toFixed(4)}-${originLng.toFixed(4)}-${selectedPlace?.id ?? "all"}-${places.length}`
                : embedUrl
            }
            source={jsHtml ? { html: jsHtml } : { uri: embedUrl }}
            style={styles.webview}
            javaScriptEnabled
            domStorageEnabled
            geolocationEnabled
            startInLoadingState
            nestedScrollEnabled
            onMessage={(event) => {
              try {
                const payload = JSON.parse(event.nativeEvent.data);
                if (payload?.type === "select" && typeof payload.id === "string") {
                  onSelectPlace(payload.id);
                }
              } catch {
                // Ignore non-JSON messages
              }
            }}
          />
        )}

        {/* Top Live GPS / Saved Area Pill & Google Maps Actions */}
        <View style={styles.topOverlay}>
          <Pressable
            onPress={onRequestGps}
            style={({ pressed }) => [
              styles.statusPill,
              isLiveGps ? styles.statusPillLive : styles.statusPillSaved,
              pressed && { opacity: 0.85 },
            ]}
          >
            <View
              style={[
                styles.statusDot,
                { backgroundColor: isLiveGps ? "#22C55E" : ELAKA_COLORS.scarletRed },
              ]}
            />
            <Text style={styles.statusText} numberOfLines={1}>
              {isLocating
                ? "Locating GPS..."
                : isLiveGps
                  ? `Live GPS · ${areaLabel}`
                  : `Saved · ${areaLabel}`}
            </Text>
          </Pressable>

          <View style={styles.mapActionsRow}>
            <Pressable
              onPress={onRequestGps}
              accessibilityLabel="Use my current location"
              style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.8 }]}
            >
              <IconSymbol
                name="location.fill"
                size={17}
                color={isLiveGps ? ELAKA_COLORS.skyBlue : ELAKA_COLORS.scarletRed}
              />
            </Pressable>
            <Pressable
              onPress={openGoogleMapsExternal}
              accessibilityLabel="Open in Google Maps"
              style={({ pressed }) => [styles.gmapsBtn, pressed && { opacity: 0.85 }]}
            >
              <IconSymbol name="map.fill" size={14} color="#FFFFFF" />
              <Text style={styles.gmapsBtnText}>Google Maps</Text>
            </Pressable>
          </View>
        </View>
      </View>

      {/* Selected Pin Callout Bar with One-Tap Google Maps Directions */}
      {selectedPlace ? (
        <View style={styles.callout}>
          <View style={{ flex: 1 }}>
            <View style={styles.calloutTitleRow}>
              <Text style={styles.calloutTitle} numberOfLines={1}>
                {selectedPlace.name}
              </Text>
              <View
                style={[
                  styles.sourcePill,
                  selectedPlace.source === "live_map"
                    ? styles.sourcePillLive
                    : styles.sourcePillNeighbor,
                ]}
              >
                <Text
                  style={[
                    styles.sourcePillText,
                    {
                      color:
                        selectedPlace.source === "live_map"
                          ? ELAKA_COLORS.skyBlueDark
                          : ELAKA_COLORS.scarletRedDark,
                    },
                  ]}
                >
                  {selectedPlace.source === "live_map" ? "Google Maps" : "Elaka Spot"}
                </Text>
              </View>
            </View>
            <Text style={styles.calloutMeta} numberOfLines={1}>
              {formatDistance(selectedPlace.distanceKm)} away · {selectedPlace.address}
            </Text>
          </View>

          <Pressable
            onPress={openDirections}
            style={({ pressed }) => [styles.directionsBtn, pressed && { opacity: 0.85 }]}
          >
            <IconSymbol
              name="arrow.triangle.turn.up.right.diamond.fill"
              size={15}
              color="#FFFFFF"
            />
            <Text style={styles.directionsText}>Directions</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    gap: 8,
  },
  mapFrame: {
    width: "100%",
    borderRadius: 16,
    overflow: "hidden",
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    position: "relative",
  },
  webview: {
    flex: 1,
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
  },
  topOverlay: {
    position: "absolute",
    top: 10,
    left: 10,
    right: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  statusPill: {
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: "rgba(255, 255, 255, 0.96)",
    borderWidth: 1,
    shadowColor: "#0F172A",
    shadowOpacity: 0.12,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  statusPillLive: {
    borderColor: "#86EFAC",
  },
  statusPillSaved: {
    borderColor: ELAKA_COLORS.border,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 99,
  },
  statusText: {
    fontSize: 11.5,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
    maxWidth: 175,
  },
  mapActionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 99,
    backgroundColor: "rgba(255, 255, 255, 0.96)",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    shadowColor: "#0F172A",
    shadowOpacity: 0.12,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  gmapsBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: ELAKA_COLORS.skyBlue,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 99,
    shadowColor: "#0F172A",
    shadowOpacity: 0.14,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  gmapsBtnText: {
    color: "#FFFFFF",
    fontSize: 11.5,
    fontWeight: "800",
  },
  callout: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: ELAKA_COLORS.cloudWhite,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
  },
  calloutTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  calloutTitle: {
    flexShrink: 1,
    fontSize: 14,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  sourcePill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 99,
  },
  sourcePillLive: {
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
  },
  sourcePillNeighbor: {
    backgroundColor: ELAKA_COLORS.scarletRedSoft,
  },
  sourcePillText: {
    fontSize: 10,
    fontWeight: "800",
  },
  calloutMeta: {
    fontSize: 12,
    color: ELAKA_COLORS.muted,
    marginTop: 2,
  },
  directionsBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: ELAKA_COLORS.scarletRed,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 10,
  },
  directionsText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "800",
  },
});
