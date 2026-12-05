import React, { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View, Text, TouchableOpacity } from 'react-native';
import { WebView } from 'react-native-webview';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { openInGoogleMaps } from '@constants/maps';
import { useRoadRoute, LatLng } from '@utils/roadRoute';

export interface WebMapStop {
  stopName?: string;
  order?: number;
  coordinates?: { latitude: number; longitude: number };
  latitude?: number;
  longitude?: number;
}

export interface InteractiveWebMapProps {
  initialRegion?: {
    latitude: number;
    longitude: number;
    latitudeDelta?: number;
    longitudeDelta?: number;
  };
  driverLocation?: LatLng | null;
  studentLocation?: LatLng | null;
  stops?: WebMapStop[];
  /** Points the route passes through, in order. Drawn along real roads (OSRM). */
  polylineCoordinates?: Array<LatLng | null | undefined>;
  style?: any;
  onMapClick?: (lat: number, lng: number) => void;
  /** Keep the map centred on the driver as they move (driver's own screen). */
  followDriver?: boolean;
  /** Show a button that opens turn-by-turn navigation in the Google Maps app. */
  showNavigateButton?: boolean;
  compact?: boolean;
}

/**
 * Free map: Leaflet + OpenStreetMap (Carto tiles) inside a WebView.
 * No API key, works in Expo Go and native builds.
 *
 * The HTML page is loaded once; data changes are pushed in with
 * injectJavaScript so live driver updates don't reload the map.
 */
export const InteractiveWebMap: React.FC<InteractiveWebMapProps> = ({
  initialRegion,
  driverLocation,
  studentLocation,
  stops = [],
  polylineCoordinates = [],
  style,
  onMapClick,
  followDriver = false,
  showNavigateButton = false,
  compact = false,
}) => {
  const webViewRef = useRef<WebView>(null);
  const loadedRef = useRef(false);

  const normalizedStops = useMemo(
    () =>
      stops
        .map((s, index) => {
          const lat = s.coordinates?.latitude ?? s.latitude;
          const lng = s.coordinates?.longitude ?? s.longitude;
          if (lat == null || lng == null) return null;
          return { lat, lng, name: s.stopName || `Stop ${index + 1}`, order: s.order ?? index + 1 };
        })
        .filter((s): s is { lat: number; lng: number; name: string; order: number } => Boolean(s)),
    [stops],
  );

  // Route goes through the explicit polyline points if given, else through the stops.
  const waypoints = useMemo<LatLng[]>(() => {
    const explicit = polylineCoordinates.filter((p): p is LatLng => !!p?.latitude && !!p?.longitude);
    if (explicit.length > 1) return explicit;
    return normalizedStops.map((s) => ({ latitude: s.lat, longitude: s.lng }));
  }, [polylineCoordinates, normalizedStops]);

  const roadRoute = useRoadRoute(waypoints);

  const payload = JSON.stringify({
    stops: normalizedStops,
    route: roadRoute.length > 1 ? roadRoute.map((p) => [p.latitude, p.longitude]) : [],
    driver: driverLocation?.latitude ? [driverLocation.latitude, driverLocation.longitude] : null,
    student: studentLocation?.latitude ? [studentLocation.latitude, studentLocation.longitude] : null,
    followDriver,
  });

  const pushUpdate = () => {
    if (loadedRef.current) {
      webViewRef.current?.injectJavaScript(`window.updateMap(${payload}); true;`);
    }
  };

  useEffect(pushUpdate, [payload]);

  // Built once per mount: changing it would reload the WebView.
  const html = useMemo(() => {
    const lat = initialRegion?.latitude ?? normalizedStops[0]?.lat ?? 33.6844;
    const lng = initialRegion?.longitude ?? normalizedStops[0]?.lng ?? 73.0479;
    return buildHtml(lat, lng);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleNavigate = () => {
    const dest = normalizedStops[normalizedStops.length - 1];
    const origin = driverLocation ?? (normalizedStops[0] && { latitude: normalizedStops[0].lat, longitude: normalizedStops[0].lng });
    if (!origin) return;
    openInGoogleMaps({
      latitude: origin.latitude,
      longitude: origin.longitude,
      destinationLatitude: dest?.lat,
      destinationLongitude: dest?.lng,
    });
  };

  return (
    <View style={[styles.container, style]}>
      <WebView
        ref={webViewRef}
        originWhitelist={['*']}
        source={{ html }}
        style={styles.webView}
        javaScriptEnabled
        domStorageEnabled
        onLoadEnd={() => {
          loadedRef.current = true;
          pushUpdate();
        }}
        onMessage={(event) => {
          try {
            const data = JSON.parse(event.nativeEvent.data);
            if (data.type === 'click' && onMapClick) onMapClick(data.latitude, data.longitude);
          } catch {}
        }}
      />

      {showNavigateButton && (
        <TouchableOpacity
          style={[styles.navButton, compact && styles.navButtonCompact]}
          onPress={handleNavigate}
          activeOpacity={0.85}
        >
          <MaterialCommunityIcons name="navigation-variant" size={compact ? 13 : 16} color="white" />
          <Text style={[styles.navButtonText, compact && { fontSize: 10 }]}>Navigate</Text>
        </TouchableOpacity>
      )}
    </View>
  );
};

// Free Carto Basemaps key (non-commercial tier). Without it tiles show an
// "API key required" watermark.
const CARTO_KEY = process.env.EXPO_PUBLIC_CARTO_KEY;
const CARTO_KEY_QUERY = CARTO_KEY ? `?key=${encodeURIComponent(CARTO_KEY)}` : '';

function buildHtml(lat: number, lng: number): string {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    html, body, #map { height: 100%; width: 100%; margin: 0; padding: 0; background: #eef2f5;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .pin { color: white; border-radius: 50%; display: flex; align-items: center; justify-content: center;
      border: 2px solid white; box-shadow: 0 2px 6px rgba(0,0,0,0.3); }
    .driver { background: #1A3C5E; width: 36px; height: 36px; font-size: 18px; border-width: 3px;
      animation: pulse 2s infinite; }
    .stop { background: #E63946; width: 28px; height: 28px; font-size: 12px; font-weight: bold; }
    .student { background: #2A9D8F; width: 30px; height: 30px; font-size: 14px; }
    @keyframes pulse {
      0% { box-shadow: 0 0 0 0 rgba(26,60,94,0.6); }
      70% { box-shadow: 0 0 0 10px rgba(26,60,94,0); }
      100% { box-shadow: 0 0 0 0 rgba(26,60,94,0); }
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    var map = L.map('map', { zoomControl: true }).setView([${lat}, ${lng}], 14);
    // Carto basemap (OpenStreetMap data). tile.openstreetmap.org blocks app WebViews.
    L.tileLayer('https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png${CARTO_KEY_QUERY}', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO'
    }).addTo(map);
    map.attributionControl.setPrefix(false);

    function icon(cls, html, size) {
      return L.divIcon({ className: '', html: '<div class="pin ' + cls + '">' + html + '</div>',
        iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
    }

    var stopsLayer = L.layerGroup().addTo(map);
    var routeLine = null, driverMarker = null, studentMarker = null;
    var lastShapeKey = null, animFrame = null;

    // Glide the driver marker to its new position instead of jumping.
    function moveDriver(to) {
      if (!driverMarker) {
        driverMarker = L.marker(to, { icon: icon('driver', '🚌', 36), zIndexOffset: 1000 })
          .bindPopup('<b>Driver</b>').addTo(map);
        return;
      }
      var from = driverMarker.getLatLng(), start = null, duration = 1000;
      if (animFrame) cancelAnimationFrame(animFrame);
      function step(t) {
        if (!start) start = t;
        var k = Math.min(1, (t - start) / duration);
        driverMarker.setLatLng([from.lat + (to[0] - from.lat) * k, from.lng + (to[1] - from.lng) * k]);
        if (k < 1) animFrame = requestAnimationFrame(step);
      }
      animFrame = requestAnimationFrame(step);
    }

    window.updateMap = function (d) {
      // Stops + route: redraw only when they change.
      var shapeKey = JSON.stringify([d.stops, d.route]);
      var shapeChanged = shapeKey !== lastShapeKey;
      if (shapeChanged) {
        lastShapeKey = shapeKey;
        stopsLayer.clearLayers();
        d.stops.forEach(function (s) {
          L.marker([s.lat, s.lng], { icon: icon('stop', s.order, 28) })
            .bindPopup('<b>' + s.name + '</b><br>Stop #' + s.order).addTo(stopsLayer);
        });
        if (routeLine) { map.removeLayer(routeLine); routeLine = null; }
        if (d.route.length > 1) {
          routeLine = L.polyline(d.route, { color: '#1A3C5E', weight: 5, opacity: 0.85, lineJoin: 'round' }).addTo(map);
        }
      }

      if (d.driver) moveDriver(d.driver);
      else if (driverMarker) { map.removeLayer(driverMarker); driverMarker = null; }

      if (d.student) {
        if (studentMarker) studentMarker.setLatLng(d.student);
        else studentMarker = L.marker(d.student, { icon: icon('student', '🚶', 30), zIndexOffset: 900 })
          .bindPopup('<b>Your location</b>').addTo(map);
      } else if (studentMarker) { map.removeLayer(studentMarker); studentMarker = null; }

      if (d.followDriver && d.driver) {
        map.panTo(d.driver, { animate: true });
      } else if (shapeChanged) {
        var pts = d.route.length > 1 ? d.route.slice() : d.stops.map(function (s) { return [s.lat, s.lng]; });
        if (d.driver) pts.push(d.driver);
        if (d.student) pts.push(d.student);
        if (pts.length > 1) map.fitBounds(pts, { padding: [40, 40], maxZoom: 16 });
        else if (pts.length === 1) map.setView(pts[0], map.getZoom());
      }
    };

    map.on('click', function (e) {
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'click', latitude: e.latlng.lat, longitude: e.latlng.lng
        }));
      }
    });
  </script>
</body>
</html>`;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    position: 'relative',
    backgroundColor: '#E5E3DF',
  },
  webView: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  navButton: {
    position: 'absolute',
    top: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#1A3C5E',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3,
  },
  navButtonCompact: {
    top: 8,
    right: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  navButtonText: {
    color: 'white',
    fontSize: 12,
    fontWeight: '600',
  },
});
