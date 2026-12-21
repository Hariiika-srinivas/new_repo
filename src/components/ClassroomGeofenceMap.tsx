import {
  APIProvider,
  AdvancedMarker,
  Circle,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useMap,
  type MapMouseEvent,
} from '@vis.gl/react-google-maps';
import { Crosshair, Edit3, MapPin } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Classroom } from '../types/attendance';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || '';
const ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];
const DEFAULT_CAMPUS_CENTER = { lat: 15.1394, lng: 76.9214 };

export function hasGoogleMapsApiKey(): boolean {
  return MAPS_API_KEY.length > 0;
}

export function buildGoogleMapsLink(latitude: number, longitude: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${latitude},${longitude}`)}`;
}

function isValidCoord(lat: number | null, lng: number | null): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    (lat !== 0 || lng !== 0)
  );
}

function clampRadius(radiusMeters: number): number {
  if (!Number.isFinite(radiusMeters)) return 50;
  return Math.min(2000, Math.max(5, Math.round(radiusMeters)));
}

/**
 * Provides a single shared Google Maps SDK loader context for the Admin geofencing UI.
 * Only renders <APIProvider> when an API key is configured.
 */
export function ClassroomGeofenceMapsProvider({ children }: { children: ReactNode }) {
  if (!MAPS_API_KEY) {
    return <>{children}</>;
  }
  return (
    <APIProvider apiKey={MAPS_API_KEY} libraries={['marker']}>
      {children}
    </APIProvider>
  );
}

function MapsMissingNotice({ heightClassName = 'h-64' }: { heightClassName?: string }) {
  return (
    <div
      className={`${heightClassName} w-full rounded-xl border border-amber-500/35 bg-[#0B1325] flex flex-col items-center justify-center p-4 text-center gap-2`}
    >
      <MapPin className="w-6 h-6 text-amber-400" />
      <p className="text-xs font-medium text-amber-200">
        Google Maps API key not configured
      </p>
      <p className="text-[11px] text-slate-400 max-w-xs">
        Set <span className="font-mono text-slate-300">VITE_GOOGLE_MAPS_API_KEY</span> to enable the
        interactive geofence map picker. You can still enter GPS coordinates manually or capture device GPS.
      </p>
    </div>
  );
}

interface PickerControllerProps {
  mapIdKey: string;
  targetLat: number | null;
  targetLng: number | null;
  hasPin: boolean;
  externalMoveTick: number;
  lastInternalUpdateRef: React.MutableRefObject<{ lat: number; lng: number } | null>;
}

function PickerCameraController({
  mapIdKey,
  targetLat,
  targetLng,
  hasPin,
  externalMoveTick,
  lastInternalUpdateRef,
}: PickerControllerProps) {
  const map = useMap(mapIdKey);

  useEffect(() => {
    if (!map || !hasPin || targetLat === null || targetLng === null) return;
    const internal = lastInternalUpdateRef.current;
    if (
      internal &&
      Math.abs(internal.lat - targetLat) < 1e-6 &&
      Math.abs(internal.lng - targetLng) < 1e-6
    ) {
      return;
    }
    map.panTo({ lat: targetLat, lng: targetLng });
    const currentZoom = map.getZoom();
    if (typeof currentZoom === 'number' && currentZoom < 16) {
      map.setZoom(18);
    }
  }, [map, hasPin, targetLat, targetLng, externalMoveTick, lastInternalUpdateRef]);

  return null;
}

export interface ClassroomGeofencePickerProps {
  latitude: number | null;
  longitude: number | null;
  radiusMeters: number;
  defaultCenter?: { lat: number; lng: number };
  heightClassName?: string;
  mapIdKey?: string;
  roomLabel?: string;
  onChange: (coords: { latitude: number; longitude: number }) => void;
  onRadiusChange?: (radiusMeters: number) => void;
}

export function ClassroomGeofencePicker({
  latitude,
  longitude,
  radiusMeters,
  defaultCenter,
  heightClassName = 'h-64',
  mapIdKey = 'geofence-picker-map',
  roomLabel,
  onChange,
  onRadiusChange,
}: ClassroomGeofencePickerProps) {
  const pinPosition =
    isValidCoord(latitude, longitude) && latitude !== null && longitude !== null
      ? { lat: latitude, lng: longitude }
      : null;
  const hasPin = pinPosition !== null;
  const safeRadius = clampRadius(radiusMeters);
  const fallbackCenter = useMemo(() => {
    if (defaultCenter && isValidCoord(defaultCenter.lat, defaultCenter.lng)) {
      return { lat: defaultCenter.lat, lng: defaultCenter.lng };
    }
    return DEFAULT_CAMPUS_CENTER;
  }, [defaultCenter?.lat, defaultCenter?.lng]);

  const initialCenter = useMemo(
    () => (pinPosition ? pinPosition : fallbackCenter),
    // Intentionally compute initial mount center once so user panning isn't reset
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [recenterTick, setRecenterTick] = useState(0);
  const lastInternalUpdateRef = useRef<{ lat: number; lng: number } | null>(null);
  const onChangeRef = useRef(onChange);
  const onRadiusChangeRef = useRef(onRadiusChange);
  const safeRadiusRef = useRef(safeRadius);

  onChangeRef.current = onChange;
  onRadiusChangeRef.current = onRadiusChange;
  safeRadiusRef.current = safeRadius;

  const commitCoords = useCallback((lat: number, lng: number) => {
    const roundedLat = Number(lat.toFixed(6));
    const roundedLng = Number(lng.toFixed(6));
    lastInternalUpdateRef.current = { lat: roundedLat, lng: roundedLng };
    onChangeRef.current({ latitude: roundedLat, longitude: roundedLng });
  }, []);

  const handleMapClick = useCallback(
    (event: MapMouseEvent) => {
      const latLng = event.detail.latLng;
      if (!latLng) return;
      commitCoords(latLng.lat, latLng.lng);
    },
    [commitCoords],
  );

  const handleCircleClick = useCallback(
    (event: google.maps.MapMouseEvent) => {
      const latLng = event.latLng;
      if (!latLng) return;
      commitCoords(latLng.lat(), latLng.lng());
    },
    [commitCoords],
  );

  const handleCircleRadiusChanged = useCallback((newRadius: number) => {
    if (!onRadiusChangeRef.current || !Number.isFinite(newRadius)) return;
    const clamped = clampRadius(newRadius);
    if (Math.abs(clamped - safeRadiusRef.current) >= 1) {
      onRadiusChangeRef.current(clamped);
    }
  }, []);

  const handleCircleCenterChanged = useCallback(
    (newCenter: google.maps.LatLng | null | undefined) => {
      if (!newCenter || !hasPin || latitude === null || longitude === null) return;
      const nextLat = newCenter.lat();
      const nextLng = newCenter.lng();
      if (Math.abs(nextLat - latitude) > 1e-6 || Math.abs(nextLng - longitude) > 1e-6) {
        commitCoords(nextLat, nextLng);
      }
    },
    [commitCoords, hasPin, latitude, longitude],
  );

  const handleRecenter = useCallback(() => {
    lastInternalUpdateRef.current = null;
    setRecenterTick((t) => t + 1);
  }, []);

  if (!MAPS_API_KEY) {
    return <MapsMissingNotice heightClassName={heightClassName} />;
  }

  return (
    <div className="rounded-xl overflow-hidden border border-slate-700/80 bg-[#0B1325]">
      <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between gap-2 text-[11px]">
        <div className="min-w-0 flex items-center gap-1.5 text-slate-300 truncate">
          <MapPin className="w-3.5 h-3.5 text-blue-400 shrink-0" />
          <span className="truncate">
            {pinPosition
              ? `${roomLabel ? `${roomLabel} · ` : ''}${pinPosition.lat.toFixed(6)}, ${pinPosition.lng.toFixed(6)} · ${safeRadius}m`
              : 'Click anywhere on the map to place the classroom pin'}
          </span>
        </div>
        {hasPin && (
          <button
            type="button"
            onClick={handleRecenter}
            className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200 transition-colors"
            title="Center map on classroom pin"
          >
            <Crosshair className="w-3 h-3 text-blue-400" />
            Center
          </button>
        )}
      </div>

      <div className={`relative w-full ${heightClassName}`}>
        <GoogleMap
          id={mapIdKey}
          mapId="DEMO_MAP_ID"
          internalUsageAttributionIds={ATTRIBUTION_IDS}
          defaultCenter={initialCenter}
          defaultZoom={hasPin ? 18 : 16}
          gestureHandling="greedy"
          mapTypeControl
          streetViewControl={false}
          fullscreenControl
          onClick={handleMapClick}
        >
          <PickerCameraController
            mapIdKey={mapIdKey}
            targetLat={pinPosition ? pinPosition.lat : null}
            targetLng={pinPosition ? pinPosition.lng : null}
            hasPin={hasPin}
            externalMoveTick={recenterTick}
            lastInternalUpdateRef={lastInternalUpdateRef}
          />

          {pinPosition && (
            <>
              <Circle
                center={pinPosition}
                radius={safeRadius}
                editable={Boolean(onRadiusChange)}
                strokeColor="#3b82f6"
                strokeOpacity={0.95}
                strokeWeight={2}
                fillColor="#3b82f6"
                fillOpacity={0.22}
                onClick={handleCircleClick}
                onRadiusChanged={handleCircleRadiusChanged}
                onCenterChanged={handleCircleCenterChanged}
              />
              <AdvancedMarker
                position={pinPosition}
                draggable
                title={roomLabel ? `${roomLabel} geofence center (drag to move)` : 'Drag to move classroom pin'}
                onDragEnd={(event) => {
                  if (!event.latLng) return;
                  commitCoords(event.latLng.lat(), event.latLng.lng());
                }}
              >
                <Pin
                  background="#2563eb"
                  borderColor="#1e40af"
                  glyphColor="#ffffff"
                  scale={1.05}
                />
              </AdvancedMarker>
            </>
          )}
        </GoogleMap>
      </div>

      <div className="px-3 py-1.5 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
        <span>
          {hasPin
            ? 'Click map, drag the blue pin, or resize the circle edge to adjust the geofence.'
            : 'Tip: Switch to Satellite view to align the pin directly over your building.'}
        </span>
        {pinPosition && (
          <a
            href={buildGoogleMapsLink(pinPosition.lat, pinPosition.lng)}
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-400 hover:underline whitespace-nowrap"
          >
            Open in Google Maps
          </a>
        )}
      </div>
    </div>
  );
}

interface OverviewMarkerProps {
  room: Classroom;
  isSelected: boolean;
  onSelect: (roomId: string) => void;
  onCloseInfo: () => void;
  onEdit: (room: Classroom) => void;
}

function ClassroomOverviewMarker({
  room,
  isSelected,
  onSelect,
  onCloseInfo,
  onEdit,
}: OverviewMarkerProps) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const radius = clampRadius(room.allowedRadiusMeters);
  const colors =
    room.status === 'ACTIVE'
      ? { bg: '#10b981', border: '#047857', stroke: '#10b981', fill: '#10b981' }
      : room.status === 'MAINTENANCE'
        ? { bg: '#f59e0b', border: '#b45309', stroke: '#f59e0b', fill: '#f59e0b' }
        : { bg: '#64748b', border: '#334155', stroke: '#64748b', fill: '#64748b' };

  return (
    <>
      <Circle
        center={{ lat: room.latitude, lng: room.longitude }}
        radius={radius}
        strokeColor={isSelected ? '#3b82f6' : colors.stroke}
        strokeOpacity={isSelected ? 1 : 0.85}
        strokeWeight={isSelected ? 2.5 : 1.5}
        fillColor={isSelected ? '#3b82f6' : colors.fill}
        fillOpacity={isSelected ? 0.25 : 0.14}
        onClick={() => onSelect(room.id)}
      />
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: room.latitude, lng: room.longitude }}
        title={`${room.roomName} (${radius}m radius)`}
        onClick={() => onSelect(room.id)}
      >
        <Pin
          background={isSelected ? '#2563eb' : colors.bg}
          borderColor={isSelected ? '#1e40af' : colors.border}
          glyphColor="#ffffff"
          scale={isSelected ? 1.15 : 0.95}
        />
      </AdvancedMarker>
      {isSelected && marker && (
        <InfoWindow
          anchor={marker}
          maxWidth={220}
          onCloseClick={onCloseInfo}
        >
          <div className="text-slate-900 space-y-1.5 text-xs p-0.5">
            <div>
              <p className="font-bold text-slate-950 font-mono">{room.roomName}</p>
              <p className="text-[11px] text-slate-600">
                {room.buildingName || room.floor} · {room.status}
              </p>
            </div>
            <p className="text-[11px] font-mono text-slate-700">
              {room.latitude.toFixed(5)}, {room.longitude.toFixed(5)}
            </p>
            <p className="text-[11px] text-slate-700">
              Geofence radius: <strong>{radius}m</strong> · Max acc: ±{room.maxGpsAccuracyMeters ?? 50}m
            </p>
            <button
              type="button"
              onClick={() => onEdit(room)}
              className="mt-1 inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-medium"
            >
              <Edit3 className="w-3 h-3" />
              Edit Geofence
            </button>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function OverviewBoundsFitter({
  mapIdKey,
  coordsKey,
  rooms,
}: {
  mapIdKey: string;
  coordsKey: string;
  rooms: Classroom[];
}) {
  const map = useMap(mapIdKey);
  const lastFittedKeyRef = useRef<string>('');

  useEffect(() => {
    if (!map || rooms.length === 0 || lastFittedKeyRef.current === coordsKey) return;
    lastFittedKeyRef.current = coordsKey;

    if (rooms.length === 1) {
      map.setCenter({ lat: rooms[0].latitude, lng: rooms[0].longitude });
      map.setZoom(18);
      return;
    }

    const bounds = new google.maps.LatLngBounds();
    for (const room of rooms) {
      bounds.extend({ lat: room.latitude, lng: room.longitude });
    }
    map.fitBounds(bounds, 48);
  }, [map, coordsKey, rooms]);

  return null;
}

export interface CampusGeofencesOverviewMapProps {
  classrooms: Classroom[];
  onEditClassroom: (room: Classroom) => void;
}

export function CampusGeofencesOverviewMap({
  classrooms,
  onEditClassroom,
}: CampusGeofencesOverviewMapProps) {
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);

  const geofencedRooms = useMemo(
    () => classrooms.filter((rm) => isValidCoord(rm.latitude, rm.longitude)),
    [classrooms],
  );

  const coordsKey = useMemo(
    () =>
      geofencedRooms
        .map((rm) => `${rm.id}:${rm.latitude.toFixed(5)},${rm.longitude.toFixed(5)}:${rm.allowedRadiusMeters}`)
        .sort()
        .join('|'),
    [geofencedRooms],
  );

  const mapIdKey = 'campus-geofences-overview-map';

  if (geofencedRooms.length === 0) {
    return null;
  }

  if (!MAPS_API_KEY) {
    return <MapsMissingNotice heightClassName="h-56" />;
  }

  const initialCenter = {
    lat: geofencedRooms[0].latitude,
    lng: geofencedRooms[0].longitude,
  };

  return (
    <div className="rounded-2xl bg-[#111C33] border border-slate-800 overflow-hidden">
      <div className="px-5 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MapPin className="w-4 h-4 text-emerald-400" />
          <h2 className="text-sm font-semibold text-white">Live Campus Geofences Map</h2>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-slate-400">
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-emerald-500" /> Active
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-amber-500" /> Maintenance
          </span>
          <span className="font-mono text-slate-300 tabular-nums">
            {geofencedRooms.length} mapped
          </span>
        </div>
      </div>

      <div className="h-64 w-full">
        <GoogleMap
          id={mapIdKey}
          mapId="DEMO_MAP_ID"
          internalUsageAttributionIds={ATTRIBUTION_IDS}
          defaultCenter={initialCenter}
          defaultZoom={17}
          gestureHandling="greedy"
          mapTypeControl
          streetViewControl={false}
          fullscreenControl
          onClick={() => setSelectedRoomId(null)}
        >
          <OverviewBoundsFitter
            mapIdKey={mapIdKey}
            coordsKey={coordsKey}
            rooms={geofencedRooms}
          />
          {geofencedRooms.map((rm) => (
            <ClassroomOverviewMarker
              key={rm.id}
              room={rm}
              isSelected={selectedRoomId === rm.id}
              onSelect={setSelectedRoomId}
              onCloseInfo={() => setSelectedRoomId(null)}
              onEdit={(room) => {
                setSelectedRoomId(null);
                onEditClassroom(room);
              }}
            />
          ))}
        </GoogleMap>
      </div>
    </div>
  );
}
