import React, { useEffect } from 'react';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png';
import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';
import {
  Circle,
  CircleMarker,
  MapContainer,
  Marker,
  Popup,
  TileLayer,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import { formatDateTime } from '../../lib/format';
import type { ProfilePriority } from '../../types/database';

const DefaultIcon = L.icon({
  iconUrl: markerIcon,
  iconRetinaUrl: markerIcon2x,
  shadowUrl: markerShadow,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41],
});
L.Marker.prototype.options.icon = DefaultIcon;

export type MapRadiusMode =
  | 'first_daily'
  | 'second_daily'
  | 'all'
  | 'inactive'
  | 'inactive_daily';

export type LatLngBoundsTuple = [[number, number], [number, number]];

export interface PlacedAccount {
  id: string;
  name: string;
  ix_profile_id: string;
  area: string | null;
  latitude: number;
  longitude: number;
  last_launched_at: string | null;
  launched_today: boolean;
  today_launch_count: number;
  notes: string | null;
  is_active: boolean;
  profile_priority: ProfilePriority;
}

interface LeafletMapProps {
  placed: PlacedAccount[];
  visuals: boolean;
  radiusMode: MapRadiusMode;
  tempPin?: { lat: number; lng: number } | null;
  onMapClick?: (lat: number, lng: number) => void;
  focusBounds?: LatLngBoundsTuple | null;
  focusTrigger?: number;
  fitAllBounds?: LatLngBoundsTuple | null;
  fitAllTrigger?: number;
  visible?: boolean;
  onCopyCoords?: (coords: string) => void;
}

const FIFTY_MILES_IN_METERS = 80467;

function ClickToPlace({ onPlace }: { onPlace: (lat: number, lng: number) => void }) {
  useMapEvents({
    click(e) {
      onPlace(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

function MapController({
  focusBounds,
  focusTrigger,
  fitAllBounds,
  fitAllTrigger,
  visible,
}: {
  focusBounds?: LatLngBoundsTuple | null;
  focusTrigger?: number;
  fitAllBounds?: LatLngBoundsTuple | null;
  fitAllTrigger?: number;
  visible?: boolean;
}) {
  const map = useMap();

  useEffect(() => {
    if (!visible) return;
    const raf = window.requestAnimationFrame(() => {
      map.invalidateSize();
    });
    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 160);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [map, visible]);

  useEffect(() => {
    if (!focusBounds || !focusTrigger) return;
    const [[minLat, minLng], [maxLat, maxLng]] = focusBounds;
    const timer = window.setTimeout(() => {
      map.invalidateSize();
      if (Math.abs(maxLat - minLat) < 0.0005 && Math.abs(maxLng - minLng) < 0.0005) {
        map.flyTo([minLat, minLng], 10, { duration: 0.55 });
      } else {
        map.flyToBounds(focusBounds, { padding: [44, 44], maxZoom: 11, duration: 0.55 });
      }
    }, 40);
    return () => window.clearTimeout(timer);
  }, [map, focusBounds, focusTrigger]);

  useEffect(() => {
    if (!fitAllTrigger) return;
    map.invalidateSize();
    if (!fitAllBounds) {
      map.flyTo([39.5, -98.35], 4, { duration: 0.5 });
      return;
    }
    const [[minLat, minLng], [maxLat, maxLng]] = fitAllBounds;
    if (Math.abs(maxLat - minLat) < 0.0005 && Math.abs(maxLng - minLng) < 0.0005) {
      map.flyTo([minLat, minLng], 9, { duration: 0.5 });
    } else {
      map.flyToBounds(fitAllBounds, { padding: [40, 40], maxZoom: 10, duration: 0.5 });
    }
  }, [map, fitAllBounds, fitAllTrigger]);

  return null;
}

export default function LeafletMap({
  placed,
  visuals,
  radiusMode,
  tempPin,
  onMapClick,
  focusBounds,
  focusTrigger,
  fitAllBounds,
  fitAllTrigger,
  visible = true,
  onCopyCoords,
}: LeafletMapProps) {
  const isDailyMode =
    radiusMode === 'first_daily' ||
    radiusMode === 'second_daily' ||
    radiusMode === 'inactive_daily';

  const items: React.ReactNode[] = [];

  for (const account of placed) {
    if (radiusMode === 'first_daily' && account.profile_priority !== 'first') {
      continue;
    }
    if (radiusMode === 'second_daily' && account.profile_priority !== 'second') {
      continue;
    }
    if ((radiusMode === 'inactive' || radiusMode === 'inactive_daily') && account.is_active) {
      continue;
    }

    // In daily modes, show missing-today accounts as subtle slate dots so gaps are visible
    // without obscuring covered 50-mile coverage circles.
    if (isDailyMode && !account.launched_today) {
      items.push(
        <CircleMarker
          key={`missing-${account.id}`}
          center={[account.latitude, account.longitude]}
          radius={7}
          pathOptions={{
            color: '#FFFFFF',
            weight: 2,
            fillColor: '#64748B',
            fillOpacity: 0.92,
          }}
        >
          <Popup>
            <CoveragePopup account={account} />
          </Popup>
        </CircleMarker>,
      );
      continue;
    }

    if (visuals) {
      items.push(
        <Circle
          key={`c-${account.id}`}
          center={[account.latitude, account.longitude]}
          radius={FIFTY_MILES_IN_METERS}
          pathOptions={{
            color: account.launched_today ? '#16A34A' : '#64748B',
            fillColor: account.launched_today ? '#16A34A' : '#64748B',
            fillOpacity: 0.14,
            weight: 2,
          }}
        >
          <Popup>
            <CoveragePopup account={account} />
          </Popup>
        </Circle>,
      );
    }

    items.push(
      <Marker key={`m-${account.id}`} position={[account.latitude, account.longitude]}>
        <Popup>
          <CoveragePopup account={account} />
        </Popup>
      </Marker>,
    );
  }

  const tempCoords = tempPin ? `${tempPin.lat.toFixed(5)}, ${tempPin.lng.toFixed(5)}` : '';

  return (
    <MapContainer
      center={[39.5, -98.35]}
      zoom={4}
      minZoom={3}
      scrollWheelZoom
      style={{ height: '100%', width: '100%' }}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <MapController
        focusBounds={focusBounds}
        focusTrigger={focusTrigger}
        fitAllBounds={fitAllBounds}
        fitAllTrigger={fitAllTrigger}
        visible={visible}
      />
      {onMapClick && <ClickToPlace onPlace={onMapClick} />}
      {tempPin && (
        <>
          <Circle
            center={[tempPin.lat, tempPin.lng]}
            radius={FIFTY_MILES_IN_METERS}
            pathOptions={{
              color: '#2563EB',
              fillColor: '#2563EB',
              fillOpacity: 0.16,
              weight: 2,
            }}
          />
          <Marker position={[tempPin.lat, tempPin.lng]}>
            <Popup>
              <div className="text-[12px] min-w-[180px]">
                <div className="font-semibold">Temporary 50-mile radius</div>
                <div className="mt-1 font-mono-tabular text-[11.5px] opacity-80">{tempCoords}</div>
                {onCopyCoords && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCopyCoords(tempCoords);
                    }}
                    className="mt-2 inline-flex items-center rounded border border-slate-300 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    Copy coordinates
                  </button>
                )}
                <div className="mt-1.5 text-[11px] opacity-65">Clears when you leave this page.</div>
              </div>
            </Popup>
          </Marker>
        </>
      )}
      {items}
    </MapContainer>
  );
}

function CoveragePopup({ account }: { account: PlacedAccount }) {
  const priorityLabel =
    account.profile_priority === 'first'
      ? '1st Priority'
      : account.profile_priority === 'second'
        ? '2nd Priority'
        : 'No priority';

  return (
    <div className="text-[12.5px] min-w-[195px] space-y-2">
      <div>
        <div className="text-[11px] font-medium opacity-65">Account name</div>
        <div className="font-semibold">{account.name}</div>
        <div className="font-mono-tabular text-[11px] opacity-70">ID: {account.ix_profile_id}</div>
      </div>

      <div>
        <div className="text-[11px] font-medium opacity-65">Account area</div>
        <div>{account.area || '—'}</div>
      </div>

      <div className="grid grid-cols-2 gap-2 text-[11px]">
        <div>
          <div className="opacity-65">Today (PKT)</div>
          <div className="font-medium">{account.launched_today ? 'Covered' : 'Missing'}</div>
        </div>
        <div>
          <div className="opacity-65">Launches today</div>
          <div className="font-mono font-medium">{account.today_launch_count}</div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 text-[11px]">
        <div>
          <div className="opacity-65">Priority</div>
          <div>{priorityLabel}</div>
        </div>
        <div>
          <div className="opacity-65">Status</div>
          <div>{account.is_active ? 'Active' : 'Inactive'}</div>
        </div>
      </div>

      <div className="text-[11px]">
        <div className="opacity-65">Last launched</div>
        <div className="font-mono">{formatDateTime(account.last_launched_at)}</div>
      </div>

      {account.notes && (
        <div className="text-[11px] border-t pt-1">
          <div className="opacity-65">Notes</div>
          <div className="whitespace-pre-wrap break-words">{account.notes}</div>
        </div>
      )}
    </div>
  );
}
