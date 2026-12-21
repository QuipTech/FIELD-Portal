"use client";

import { useEffect, useRef, useState } from "react";
import { Card } from "@/components/ui/card";
import { LoadErrorState } from "@/components/ui/loadErrorState";
import { LoadingSpinner } from "@/components/ui/loadingSpinner";
import { useApiResource } from "@/lib/hooks/useApiResource";
import { getLatestGnssLocationsRequest } from "@/lib/api/gnssApi";
import {
  DUTY_STATUS_LABELS,
  MARKER_COLOURS,
  MARKER_LABELS,
  describeFixQuality,
  formatHeight,
  toMarkerStatus,
  type MarkerStatus,
} from "@/lib/gnss/gnssFormat";
import {
  GOOGLE_MAPS_API_KEY,
  GOOGLE_MAPS_MAP_ID,
  loadGoogleMaps,
  type AdvancedMarker,
  type CoreLibrary,
  type GoogleMap,
  type InfoWindow,
  type MarkerLibrary,
} from "@/lib/gnss/googleMaps";
import { formatShortDateTime } from "@/lib/format/shortDate";
import type { MachineLatestLocation } from "@/lib/types/gnss";

const REFRESH_MS = 2 * 60_000;
// Roughly the middle of Australia, until a machine reports a position.
const DEFAULT_CENTER = { lat: -25.27, lng: 133.78 };

interface MapKit {
  map: GoogleMap;
  infoWindow: InfoWindow;
  core: CoreLibrary;
  marker: MarkerLibrary;
}

// Built with textContent: the machine label is user data.
const buildInfoContent = (location: MachineLatestLocation, status: MarkerStatus) => {
  const { reading } = location;
  const root = document.createElement("div");
  root.style.cssText = "display:flex;flex-direction:column;gap:4px;font:13px system-ui,sans-serif;color:#23211e;min-width:180px";
  const line = (text: string, bold = false) => {
    const element = document.createElement("span");
    element.textContent = text;
    if (bold) element.style.fontWeight = "600";
    root.appendChild(element);
  };
  line(location.machineLabel, true);
  line(`Time: ${formatShortDateTime(reading.takenAt)}`);
  line(`Height: ${formatHeight(reading.heightM)}`);
  line(`Status: ${describeFixQuality(reading.fixQuality)}${status === "stale" ? " (old reading)" : ""}`);
  if (location.dutyStatus !== "on_duty") line(DUTY_STATUS_LABELS[location.dutyStatus]);
  const link = document.createElement("a");
  link.href = `/machines/${encodeURIComponent(location.machineId)}/tracking`;
  link.textContent = "Open tracking";
  link.style.cssText = "color:#2563eb;margin-top:2px";
  root.appendChild(link);
  return root;
};

const Legend = () => (
  <div className="flex flex-wrap gap-3 text-xs text-bodyGray">
    {(Object.keys(MARKER_LABELS) as MarkerStatus[]).map((status) => (
      <span key={status} className="flex items-center gap-1.5">
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: MARKER_COLOURS[status] }} />
        {MARKER_LABELS[status]}
      </span>
    ))}
  </div>
);

// Every machine of the organisation at its last known position.
export const FleetMapCard = () => {
  const locations = useApiResource(getLatestGnssLocationsRequest, [], "Couldn't load machine locations.");
  const containerRef = useRef<HTMLDivElement>(null);
  const [kit, setKit] = useState<MapKit | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const markersRef = useRef<AdvancedMarker[]>([]);
  // Fit the map to the machines once; a refresh keeps the person's own view.
  const hasFittedRef = useRef(false);
  const { reload } = locations;

  useEffect(() => {
    const timer = window.setInterval(reload, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [reload]);

  useEffect(() => {
    if (!GOOGLE_MAPS_API_KEY || !containerRef.current) return;
    let isCurrent = true;
    const container = containerRef.current;
    loadGoogleMaps()
      .then(async (google) => {
        const [maps, core, marker] = await Promise.all([
          google.maps.importLibrary("maps"),
          google.maps.importLibrary("core"),
          google.maps.importLibrary("marker"),
        ]);
        if (!isCurrent) return;
        const map = new maps.Map(container, {
          center: DEFAULT_CENTER,
          zoom: 4,
          mapId: GOOGLE_MAPS_MAP_ID,
          streetViewControl: false,
          mapTypeControl: true,
        });
        setKit({ map, infoWindow: new maps.InfoWindow(), core, marker });
      })
      .catch((error: unknown) => isCurrent && setMapError(error instanceof Error ? error.message : "Couldn't load Google Maps."));
    return () => {
      isCurrent = false;
    };
  }, []);

  const machines = locations.data?.machines;

  useEffect(() => {
    if (!kit || !machines) return;
    markersRef.current.forEach((marker) => (marker.map = null));
    const now = new Date();
    const bounds = new kit.core.LatLngBounds();
    markersRef.current = machines.flatMap((location) => {
      const { lat, lng } = location.reading;
      if (lat === null || lng === null) return [];
      const status = toMarkerStatus(location.reading, now);
      const pin = new kit.marker.PinElement({
        background: MARKER_COLOURS[status],
        borderColor: "#ffffff",
        glyphColor: "#ffffff",
      });
      const marker = new kit.marker.AdvancedMarkerElement({
        map: kit.map,
        position: { lat, lng },
        title: `${location.machineLabel} · ${MARKER_LABELS[status]}`,
        content: pin.element,
        gmpClickable: true,
      });
      marker.addListener("gmp-click", () => {
        kit.infoWindow.setContent(buildInfoContent(location, status));
        kit.infoWindow.open({ map: kit.map, anchor: marker });
      });
      bounds.extend({ lat, lng });
      return [marker];
    });
    if (hasFittedRef.current || markersRef.current.length === 0) return;
    hasFittedRef.current = true;
    if (markersRef.current.length === 1) {
      const { lat, lng } = machines.find((location) => location.reading.lat !== null)!.reading;
      kit.map.setCenter({ lat: lat!, lng: lng! });
      kit.map.setZoom(14);
    } else {
      kit.map.fitBounds(bounds, 48);
    }
  }, [kit, machines]);

  const count = machines?.length ?? null;

  return (
    <Card className="flex-none gap-3">
      <div className="flex flex-wrap items-baseline gap-2">
        <h2 className="text-base font-medium text-ink">Machine locations</h2>
        <span className="text-xs text-mutedGray">
          {count === null ? "" : count === 1 ? "1 machine with a position" : `${count} machines with a position`}
        </span>
        <div className="ml-auto">
          <Legend />
        </div>
      </div>
      {!GOOGLE_MAPS_API_KEY ? (
        <p className="rounded-lg bg-fillGray px-3 py-6 text-center text-sm text-mutedGray">
          The map needs a Google Maps API key (NEXT_PUBLIC_GOOGLE_MAPS_API_KEY).
        </p>
      ) : mapError ? (
        <p role="alert" className="rounded-lg bg-dangerTint px-3 py-6 text-center text-sm text-danger">{mapError}</p>
      ) : (
        // Always mounted once there's a key, so the map can attach to it.
        <div className="relative h-[380px] overflow-hidden rounded-lg border border-borderGray max-md:h-[300px]">
          <div ref={containerRef} className="h-full w-full" aria-label="Map of machine locations" />
          {locations.error && !locations.data ? (
            <div className="absolute inset-0 flex items-center justify-center bg-surface/90">
              <LoadErrorState message={locations.error} onRetry={reload} />
            </div>
          ) : (
            (!kit || (locations.isLoading && !locations.data)) && (
              <div className="absolute inset-0 flex items-center justify-center gap-2 bg-surface/70 text-sm text-mutedGray">
                <LoadingSpinner /> Loading map…
              </div>
            )
          )}
          {kit && count === 0 && (
            <div className="absolute inset-x-0 top-3 mx-auto w-fit rounded-lg bg-surface px-3 py-1.5 text-sm text-bodyGray shadow">
              No machine has reported a position yet.
            </div>
          )}
        </div>
      )}
    </Card>
  );
};
