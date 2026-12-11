import React from 'react';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png';
import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';
import { Circle, MapContainer, Marker, Popup, TileLayer, useMapEvents } from 'react-leaflet';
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

export default function LeafletMap({
  placed,
  visuals,
  radiusMode,
  tempPin,
  onMapClick,
}: LeafletMapProps) {
  const items: React.ReactNode[] = [];

  for (const account of placed) {
    if (
      radiusMode === 'first_daily' &&
      (!account.launched_today || account.profile_priority !== 'first')
    ) {
      continue;
    }
    if (
      radiusMode === 'second_daily' &&
      (!account.launched_today || account.profile_priority !== 'second')
    ) {
      continue;
    }
    if (radiusMode === 'inactive' && account.is_active) continue;
    if (radiusMode === 'inactive_daily' && (account.is_active || !account.launched_today)) {
      continue;
    }

    if (visuals) {
      items.push(
        <Circle
          key={`c-${account.id}`}
          center={[account.latitude, account.longitude]}
          radius={FIFTY_MILES_IN_METERS}
          pathOptions={{
            color: account.launched_today ? '#58723E' : '#7A7167',
            fillColor: account.launched_today ? '#58723E' : '#7A7167',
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
      {onMapClick && <ClickToPlace onPlace={onMapClick} />}
      {tempPin && (
        <>
          <Circle
            center={[tempPin.lat, tempPin.lng]}
            radius={FIFTY_MILES_IN_METERS}
            pathOptions={{
              color: '#9E4A42',
              fillColor: '#9E4A42',
              fillOpacity: 0.18,
              weight: 2,
            }}
          />
          <Marker position={[tempPin.lat, tempPin.lng]}>
            <Popup>
              <div className="text-[12px]">
                <div className="font-semibold">Temporary 50-mile radius</div>
                <div className="mt-1 opacity-75">Clears when you leave this page.</div>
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
    <div className="text-[12px] min-w-[185px] space-y-1.5">
      <div>
        <div className="text-[10px] uppercase tracking-wide opacity-65">Account name</div>
        <div className="font-semibold">{account.name}</div>
        <div className="font-mono text-[11px] opacity-70">ID: {account.ix_profile_id}</div>
      </div>

      <div>
        <div className="text-[10px] uppercase tracking-wide opacity-65">Account area</div>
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
