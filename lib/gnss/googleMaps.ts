// Loads the Google Maps JavaScript API once, without an npm package. Only the
// few classes the fleet map uses are typed here.

export interface LatLngLiteral {
  lat: number;
  lng: number;
}

export interface GoogleMap {
  fitBounds: (bounds: LatLngBounds, padding?: number) => void;
  setCenter: (center: LatLngLiteral) => void;
  setZoom: (zoom: number) => void;
}

export interface LatLngBounds {
  extend: (point: LatLngLiteral) => void;
}

export interface InfoWindow {
  setContent: (content: string | Node) => void;
  open: (options: { map: GoogleMap; anchor: unknown }) => void;
  close: () => void;
}

export interface AdvancedMarker {
  map: GoogleMap | null;
  addListener: (event: "gmp-click" | "click", handler: () => void) => unknown;
}

export interface MapsLibrary {
  Map: new (element: HTMLElement, options: Record<string, unknown>) => GoogleMap;
  InfoWindow: new (options?: Record<string, unknown>) => InfoWindow;
}

export interface CoreLibrary {
  LatLngBounds: new () => LatLngBounds;
}

export interface MarkerLibrary {
  AdvancedMarkerElement: new (options: {
    map: GoogleMap;
    position: LatLngLiteral;
    title?: string;
    content?: Node;
    gmpClickable?: boolean;
  }) => AdvancedMarker;
  PinElement: new (options: { background?: string; borderColor?: string; glyphColor?: string; scale?: number }) => {
    element: HTMLElement;
  };
}

interface GoogleNamespace {
  maps: {
    importLibrary: ((name: "maps") => Promise<MapsLibrary>) &
      ((name: "core") => Promise<CoreLibrary>) &
      ((name: "marker") => Promise<MarkerLibrary>);
  };
}

declare global {
  interface Window {
    google?: GoogleNamespace;
    __fieldGoogleMapsLoaded?: () => void;
  }
}

export const GOOGLE_MAPS_API_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "";
// Advanced markers need a map ID; Google's DEMO_MAP_ID is fine until one is set up.
export const GOOGLE_MAPS_MAP_ID = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID || "DEMO_MAP_ID";

let loading: Promise<GoogleNamespace> | null = null;

export const loadGoogleMaps = (): Promise<GoogleNamespace> => {
  if (window.google?.maps?.importLibrary) return Promise.resolve(window.google);
  if (loading) return loading;
  loading = new Promise<GoogleNamespace>((resolve, reject) => {
    window.__fieldGoogleMapsLoaded = () => (window.google ? resolve(window.google) : reject(new Error("Google Maps didn't load.")));
    const script = document.createElement("script");
    const params = new URLSearchParams({
      key: GOOGLE_MAPS_API_KEY,
      v: "weekly",
      loading: "async",
      callback: "__fieldGoogleMapsLoaded",
    });
    script.src = `https://maps.googleapis.com/maps/api/js?${params.toString()}`;
    script.async = true;
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error("Couldn't load Google Maps. Check your connection and try again."));
    };
    document.head.appendChild(script);
  });
  return loading;
};
