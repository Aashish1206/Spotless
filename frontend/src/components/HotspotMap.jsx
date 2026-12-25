import { useEffect, useMemo, useRef } from 'react'
import L from 'leaflet'
import {
  CircleMarker,
  MapContainer,
  Marker,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet'

export const DEFAULT_CENTER = [13.1086, 80.2089]
const OSM_TILES_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
const OSM_TILES_ATTR =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'

function createDraftPinIcon() {
  return L.divIcon({
    className: 'draft-pin-wrapper',
    html: '<div class="draft-pin-pulse"></div><div class="draft-pin-core"></div>',
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  })
}

function getMarkerStyle(report) {
  let color = '#ef4444'
  if (report.status === 'Clean') color = '#10b981'
  else if (report.status === 'Needs Attention') color = '#f59e0b'

  if (report.resolved) {
    return {
      color: '#94a3b8',
      fillColor: color,
      fillOpacity: 0.25,
      weight: 2,
      dashArray: '4 3',
      opacity: 0.75,
    }
  }

  return {
    color,
    fillColor: color,
    fillOpacity: 0.75,
    weight: 2.5,
    opacity: 1,
  }
}

function getScoreColor(score) {
  if (score >= 80) return '#10b981'
  if (score >= 45) return '#f59e0b'
  return '#ef4444'
}

function MapClickHandler({ onPickLocation }) {
  useMapEvents({
    click(event) {
      onPickLocation(event.latlng.lat, event.latlng.lng)
    },
  })
  return null
}

function MapSizeSync({ isExpanded }) {
  const map = useMap()

  useEffect(() => {
    const invalidate = () => {
      map.invalidateSize({ animate: false })
    }

    invalidate()
    const timer = window.setTimeout(invalidate, 180)

    const container = map.getContainer()
    let observer
    if (typeof ResizeObserver !== 'undefined' && container) {
      observer = new ResizeObserver(() => invalidate())
      observer.observe(container)
    }

    return () => {
      window.clearTimeout(timer)
      if (observer) observer.disconnect()
    }
  }, [map, isExpanded])

  return null
}

function MapViewController({ panTarget }) {
  const map = useMap()

  useEffect(() => {
    if (!panTarget) return
    const nextZoom = Math.max(map.getZoom(), 14)
    map.flyTo([panTarget.lat, panTarget.lng], nextZoom, { duration: 0.7 })
  }, [map, panTarget])

  return null
}

function DraggableDraftMarker({ position, onDragEnd }) {
  const markerRef = useRef(null)
  const icon = useMemo(() => createDraftPinIcon(), [])

  const eventHandlers = useMemo(
    () => ({
      dragend() {
        const marker = markerRef.current
        if (!marker) return
        const { lat, lng } = marker.getLatLng()
        onDragEnd(lat, lng)
      },
    }),
    [onDragEnd],
  )

  return (
    <Marker
      draggable
      position={[position.lat, position.lng]}
      icon={icon}
      ref={markerRef}
      eventHandlers={eventHandlers}
    >
      <Tooltip direction="top" offset={[0, -14]} className="dark-leaflet-tooltip">
        Draft pin (drag to adjust)
      </Tooltip>
    </Marker>
  )
}

export default function HotspotMap({
  reports,
  apiBase,
  draftPin,
  panTarget,
  onPickLocation,
  expanded = false,
  onExpand,
}) {
  const pinnedReports = useMemo(
    () =>
      reports.filter(
        (report) =>
          typeof report.lat === 'number' &&
          Number.isFinite(report.lat) &&
          typeof report.lng === 'number' &&
          Number.isFinite(report.lng),
      ),
    [reports],
  )

  const initialCenter = useMemo(() => {
    if (draftPin) return [draftPin.lat, draftPin.lng]
    if (panTarget) return [panTarget.lat, panTarget.lng]
    return DEFAULT_CENTER
  }, [draftPin, panTarget])

  const initialZoom = draftPin || panTarget ? 14 : 12

  return (
    <div className={`map-shell ${expanded ? 'map-shell-expanded' : 'map-shell-compact'}`}>
      <div
        className={`map-frame ${expanded ? 'map-frame-expanded' : 'map-frame-compact'}`}
      >
        <MapContainer
          center={initialCenter}
          zoom={initialZoom}
          scrollWheelZoom
          className="hotspot-map"
          style={{ width: '100%', height: '100%' }}
        >
          <TileLayer attribution={OSM_TILES_ATTR} url={OSM_TILES_URL} />
          <MapSizeSync isExpanded={expanded} />
          <MapClickHandler onPickLocation={onPickLocation} />
          <MapViewController panTarget={panTarget} />

          {pinnedReports.map((report) => {
            const style = getMarkerStyle(report)
            return (
              <CircleMarker
                key={report.id}
                center={[report.lat, report.lng]}
                radius={expanded ? (report.resolved ? 9 : 11) : report.resolved ? 6 : 8}
                pathOptions={style}
              >
                <Popup className="dark-leaflet-popup" maxWidth={250} minWidth={220}>
                  <div className="popup-card">
                    <img
                      src={`${apiBase}${report.image_url}`}
                      alt={report.location || `Report ${report.id}`}
                      className="popup-thumb"
                    />
                    <div className="popup-body">
                      <div className="popup-title-row">
                        <strong>{report.location || `Report #${report.id}`}</strong>
                      </div>
                      <div className="popup-metrics">
                        <span
                          className="popup-score"
                          style={{ color: getScoreColor(report.score) }}
                        >
                          {report.score}/100
                        </span>
                        <span
                          className={`popup-badge popup-${
                            report.status === 'Clean'
                              ? 'clean'
                              : report.status === 'Needs Attention'
                                ? 'attention'
                                : 'critical'
                          }`}
                        >
                          {report.status}
                        </span>
                        {report.resolved && (
                          <span className="popup-badge popup-resolved">Resolved</span>
                        )}
                      </div>
                    </div>
                  </div>
                </Popup>
              </CircleMarker>
            )
          })}

          {draftPin && (
            <DraggableDraftMarker position={draftPin} onDragEnd={onPickLocation} />
          )}
        </MapContainer>

        {!expanded && onExpand && (
          <button
            type="button"
            className="map-expand-icon-btn"
            onClick={onExpand}
            aria-label="Expand map"
            title="Expand map"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <polyline points="15 3 21 3 21 9" />
              <polyline points="9 21 3 21 3 15" />
              <line x1="21" y1="3" x2="14" y2="10" />
              <line x1="3" y1="21" x2="10" y2="14" />
            </svg>
          </button>
        )}
      </div>

      <div className="map-legend" aria-label="Map legend">
        <span><i className="legend-dot legend-clean" /> Clean</span>
        <span><i className="legend-dot legend-attention" /> Needs Attention</span>
        <span><i className="legend-dot legend-critical" /> Critical</span>
        <span><i className="legend-dot legend-resolved" /> Resolved</span>
        <span><i className="legend-dot legend-draft" /> Draft Pin</span>
      </div>
    </div>
  )
}
