import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import HotspotMap from './components/HotspotMap.jsx'

const API_BASE = (import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000').replace(
  /\/+$/,
  '',
)
const OPERATOR_SESSION_KEY = 'smart_waste_operator_session'

function loadOperatorSession() {
  try {
    const raw = window.localStorage.getItem(OPERATOR_SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed.token === 'string' && parsed.operator) {
      return parsed
    }
    return null
  } catch {
    return null
  }
}

function getStatusLabel(status) {
  if (status === 'Clean') return 'CLEAN'
  if (status === 'Needs Attention') return 'ATTENTION'
  return 'CRITICAL'
}

function getStatusClass(status) {
  if (status === 'Clean') return 'badge-clean'
  if (status === 'Needs Attention') return 'badge-attention'
  return 'badge-critical'
}

function getStateBadgeClass(state) {
  if (state === 'RESOLVED') return 'state-badge state-resolved'
  if (state === 'PENDING_VERIFY') return 'state-badge state-pending'
  return 'state-badge state-open'
}

function getScoreColor(score) {
  if (score >= 80) return '#10b981'
  if (score >= 45) return '#f59e0b'
  return '#ef4444'
}

function formatTimestamp(isoString) {
  if (!isoString) return ''
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return isoString
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatReverseGeoLabel(data) {
  if (!data) return ''
  const addr = data.address || {}
  const primary =
    addr.road ||
    addr.neighbourhood ||
    addr.suburb ||
    addr.quarter ||
    addr.amenity ||
    addr.building ||
    ''
  const area =
    addr.suburb ||
    addr.city_district ||
    addr.neighbourhood ||
    addr.town ||
    addr.city ||
    addr.village ||
    addr.county ||
    ''
  const city = addr.city || addr.town || addr.village || addr.state_district || ''

  const parts = []
  for (const part of [primary, area, city]) {
    const trimmed = part.trim()
    if (trimmed && !parts.includes(trimmed)) {
      parts.push(trimmed)
    }
  }
  if (parts.length > 0) {
    return parts.slice(0, 3).join(', ')
  }

  if (typeof data.display_name === 'string' && data.display_name.trim()) {
    return data.display_name
      .split(',')
      .slice(0, 3)
      .map((s) => s.trim())
      .filter(Boolean)
      .join(', ')
  }
  return ''
}

function ReportCard({
  report,
  apiBase,
  isOperator,
  busyId,
  onSubmitAfterPhoto,
  onConfirm,
  onReopen,
  onDelete,
  onViewPin,
}) {
  const [thumbMode, setThumbMode] = useState(
    report.after_image_url ? 'after' : 'before',
  )
  const [showAfterPicker, setShowAfterPicker] = useState(false)
  const [afterFile, setAfterFile] = useState(null)
  const [afterPreview, setAfterPreview] = useState('')
  const [localError, setLocalError] = useState('')

  const afterCameraRef = useRef(null)
  const afterFileRef = useRef(null)

  const state = report.status_state || (report.resolved ? 'RESOLVED' : 'OPEN')
  const hasAfterImage = Boolean(report.after_image_url)
  const hasCoords =
    typeof report.lat === 'number' &&
    Number.isFinite(report.lat) &&
    typeof report.lng === 'number' &&
    Number.isFinite(report.lng)
  const isBusy = busyId === report.id

  useEffect(() => {
    setThumbMode(report.after_image_url ? 'after' : 'before')
  }, [report.after_image_url])

  useEffect(() => {
    return () => {
      if (afterPreview) URL.revokeObjectURL(afterPreview)
    }
  }, [afterPreview])

  function handleSelectAfter(event) {
    const selected = event.target.files?.[0]
    event.target.value = ''
    if (!selected) return
    if (!selected.type.startsWith('image/')) {
      setLocalError('Select a valid image file.')
      return
    }
    if (afterPreview) URL.revokeObjectURL(afterPreview)
    setAfterFile(selected)
    setAfterPreview(URL.createObjectURL(selected))
    setLocalError('')
  }

  function cancelAfterPicker() {
    if (afterPreview) URL.revokeObjectURL(afterPreview)
    setAfterFile(null)
    setAfterPreview('')
    setLocalError('')
    setShowAfterPicker(false)
  }

  async function submitAfter() {
    if (!afterFile) {
      setLocalError('Choose or capture an after photo first.')
      return
    }
    const ok = await onSubmitAfterPhoto(report.id, afterFile)
    if (ok) {
      cancelAfterPicker()
    }
  }

  const activeImageUrl =
    hasAfterImage && thumbMode === 'after'
      ? report.after_image_url
      : report.image_url

  const effectiveScore =
    report.after_score !== null && report.after_score !== undefined
      ? report.after_score
      : report.score

  return (
    <article
      className={`report-card ${state === 'RESOLVED' ? 'is-resolved' : ''}`}
    >
      <div className="report-card-top">
        <div className="report-thumb-frame">
          <img
            src={`${apiBase}${activeImageUrl}`}
            alt={report.location || `Report ${report.id}`}
            className="report-thumb"
          />
          <span className={`badge badge-overlay ${getStatusClass(report.status)}`}>
            {getStatusLabel(report.status)}
          </span>
        </div>

        {hasAfterImage && (
          <div
            className="before-after-toggle"
            role="group"
            aria-label="Before and after view"
          >
            <button
              type="button"
              className={`ba-btn ${thumbMode === 'before' ? 'active' : ''}`}
              onClick={() => setThumbMode('before')}
            >
              Before
            </button>
            <button
              type="button"
              className={`ba-btn ${thumbMode === 'after' ? 'active' : ''}`}
              onClick={() => setThumbMode('after')}
            >
              After
            </button>
          </div>
        )}

        <div className="report-header-row">
          <div className="report-title-block">
            <h3>{report.location || `Report #${report.id}`}</h3>
            <p className="report-meta mono">
              {formatTimestamp(report.timestamp)}
              {hasCoords
                ? ` · ${report.lat.toFixed(4)}, ${report.lng.toFixed(4)}`
                : ''}
            </p>
          </div>
          <span className={getStateBadgeClass(state)}>{state}</span>
        </div>

        <div className="report-score-row mono">
          {report.after_score !== null && report.after_score !== undefined ? (
            <span className="score-delta">
              <strong style={{ color: getScoreColor(report.score) }}>
                {report.score}%
              </strong>{' '}
              <span className="delta-arrow">→</span>{' '}
              <strong style={{ color: getScoreColor(report.after_score) }}>
                {report.after_score}%
              </strong>
            </span>
          ) : (
            <strong
              className="card-score-num"
              style={{ color: getScoreColor(report.score) }}
            >
              {report.score}%
            </strong>
          )}
          <span className="report-stats-inline">
            {report.item_count} ITEMS · {report.area_percent}% AREA
          </span>
        </div>

        <div className="score-bar-track">
          <div
            className="score-bar-fill"
            style={{
              width: `${effectiveScore}%`,
              backgroundColor: getScoreColor(effectiveScore),
            }}
          />
        </div>
      </div>

      <div className="report-card-bottom">
        {isOperator && state === 'OPEN' && showAfterPicker && (
          <div className="after-picker">
            <input
              ref={afterCameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleSelectAfter}
              className="sr-only-input"
              tabIndex={-1}
            />
            <input
              ref={afterFileRef}
              type="file"
              accept="image/*"
              onChange={handleSelectAfter}
              className="sr-only-input"
              tabIndex={-1}
            />

            <div className="after-picker-row">
              <button
                type="button"
                className="btn-mono btn-mono-sm"
                onClick={() => afterCameraRef.current?.click()}
                disabled={isBusy}
              >
                Take Photo
              </button>
              <button
                type="button"
                className="btn-mono btn-mono-sm"
                onClick={() => afterFileRef.current?.click()}
                disabled={isBusy}
              >
                Choose File
              </button>
            </div>

            {afterPreview && (
              <div className="after-preview-row">
                <img
                  src={afterPreview}
                  alt="After cleanup preview"
                  className="after-mini-preview"
                />
                <span className="mono muted">{afterFile?.name}</span>
              </div>
            )}

            {localError && <p className="after-error mono">{localError}</p>}

            <div className="after-submit-row">
              <button
                type="button"
                className="btn-primary btn-primary-sm mono"
                onClick={submitAfter}
                disabled={isBusy || !afterFile}
              >
                {isBusy ? 'VERIFYING…' : 'UPLOAD & VERIFY'}
              </button>
              <button
                type="button"
                className="btn-ghost mono"
                onClick={cancelAfterPicker}
                disabled={isBusy}
              >
                CANCEL
              </button>
            </div>
          </div>
        )}

        <div className="report-actions-bar">
          <div className="report-actions-left">
            {hasCoords && (
              <button
                type="button"
                className="btn-ghost mono"
                onClick={() => onViewPin(report)}
              >
                View pin
              </button>
            )}

            {isOperator && state === 'OPEN' && !showAfterPicker && (
              <button
                type="button"
                className="btn-resolve mono"
                onClick={() => setShowAfterPicker(true)}
                disabled={isBusy}
              >
                SUBMIT AFTER PHOTO
              </button>
            )}

            {state === 'PENDING_VERIFY' &&
              (isOperator ? (
                <span className="awaiting-verify-label mono">
                  AWAITING REPORTER VERIFICATION
                </span>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn-quiet-confirm mono"
                    onClick={() => onConfirm(report.id)}
                    disabled={isBusy}
                  >
                    {isBusy ? 'SAVING…' : 'CONFIRM'}
                  </button>
                  <button
                    type="button"
                    className="btn-quiet-reopen mono"
                    onClick={() => onReopen(report.id)}
                    disabled={isBusy}
                  >
                    REOPEN
                  </button>
                </>
              ))}
          </div>

          <button
            type="button"
            className="btn-remove mono"
            onClick={() => onDelete(report.id)}
            disabled={isBusy}
            aria-label={`Remove report ${report.id}`}
          >
            REMOVE
          </button>
        </div>
      </div>
    </article>
  )
}

export default function App() {
  const [reports, setReports] = useState([])
  const [loadingReports, setLoadingReports] = useState(false)
  const [error, setError] = useState('')

  const [operatorSession, setOperatorSession] = useState(loadOperatorSession)
  const [filter, setFilter] = useState(() =>
    loadOperatorSession()?.token ? 'open' : 'all',
  )
  const [recordsExpanded, setRecordsExpanded] = useState(false)

  const [file, setFile] = useState(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [isDragging, setIsDragging] = useState(false)
  const [location, setLocation] = useState('')
  const [draftPin, setDraftPin] = useState(null)
  const [panTarget, setPanTarget] = useState(null)
  const [locating, setLocating] = useState(false)
  const [locationNotice, setLocationNotice] = useState('')
  const [geocoding, setGeocoding] = useState(false)
  const [mapModalOpen, setMapModalOpen] = useState(false)

  const [analyzing, setAnalyzing] = useState(false)
  const [latestResult, setLatestResult] = useState(null)
  const [busyReportId, setBusyReportId] = useState(null)

  const [authModalOpen, setAuthModalOpen] = useState(false)
  const [authTab, setAuthTab] = useState('login')
  const [authName, setAuthName] = useState('')
  const [authEmail, setAuthEmail] = useState('')
  const [authPassword, setAuthPassword] = useState('')
  const [authSubmitting, setAuthSubmitting] = useState(false)
  const [authError, setAuthError] = useState('')

  const isOperator = Boolean(operatorSession?.token)
  const switchIsOperator = isOperator || authModalOpen

  const resultSectionRef = useRef(null)

  const cameraInputRef = useRef(null)
  const fileInputRef = useRef(null)
  const geocodeAbortRef = useRef(null)
  const geocodeSeqRef = useRef(0)

  const fetchReports = useCallback(async () => {
    setLoadingReports(true)
    try {
      const response = await fetch(`${API_BASE}/reports`)
      if (!response.ok) {
        throw new Error(`Failed to fetch reports (${response.status})`)
      }
      const data = await response.json()
      setReports(data)
      setError('')
    } catch (err) {
      setError(err.message || 'Could not reach the FastAPI backend.')
    } finally {
      setLoadingReports(false)
    }
  }, [])

  useEffect(() => {
    fetchReports()
  }, [fetchReports])

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl)
      if (geocodeAbortRef.current) geocodeAbortRef.current.abort()
    }
  }, [previewUrl])

  useEffect(() => {
    if (!mapModalOpen && !authModalOpen) return undefined
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        if (authModalOpen) {
          setAuthModalOpen(false)
          setAuthError('')
        } else if (mapModalOpen) {
          setMapModalOpen(false)
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [mapModalOpen, authModalOpen])

  const reverseGeocode = useCallback(async (lat, lng) => {
    if (geocodeAbortRef.current) {
      geocodeAbortRef.current.abort()
    }
    const controller = new AbortController()
    geocodeAbortRef.current = controller
    const seq = ++geocodeSeqRef.current
    setGeocoding(true)

    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${encodeURIComponent(
        lat,
      )}&lon=${encodeURIComponent(lng)}`
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      })
      if (!response.ok) return
      const data = await response.json()
      if (seq !== geocodeSeqRef.current) return
      const label = formatReverseGeoLabel(data)
      if (label) {
        setLocation(label)
      }
    } catch {
      // Fail silently on rate limits, network errors, or aborts
    } finally {
      if (seq === geocodeSeqRef.current) {
        setGeocoding(false)
      }
    }
  }, [])

  const handlePickLocation = useCallback(
    (lat, lng) => {
      const roundedLat = Number(lat.toFixed(6))
      const roundedLng = Number(lng.toFixed(6))
      setDraftPin({ lat: roundedLat, lng: roundedLng })
      setPanTarget({ lat: roundedLat, lng: roundedLng, key: Date.now() })
      setLocationNotice('')
      reverseGeocode(roundedLat, roundedLng)
    },
    [reverseGeocode],
  )

  function handleLocationInputChange(event) {
    geocodeSeqRef.current += 1
    if (geocodeAbortRef.current) {
      geocodeAbortRef.current.abort()
      geocodeAbortRef.current = null
    }
    setGeocoding(false)
    setLocation(event.target.value)
  }

  function handleUseMyLocation() {
    if (!navigator.geolocation) {
      setLocationNotice(
        'Location services are unavailable in this browser. Click the map to drop a pin instead.',
      )
      return
    }

    setLocating(true)
    setLocationNotice('')

    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false)
        handlePickLocation(position.coords.latitude, position.coords.longitude)
      },
      (geoError) => {
        setLocating(false)
        if (geoError.code === geoError.PERMISSION_DENIED) {
          setLocationNotice(
            'Location permission denied. Click anywhere on the map to drop a pin instead.',
          )
        } else {
          setLocationNotice(
            'Could not determine your location. Click anywhere on the map to drop a pin instead.',
          )
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 60000,
      },
    )
  }

  function handleClearPin() {
    geocodeSeqRef.current += 1
    if (geocodeAbortRef.current) {
      geocodeAbortRef.current.abort()
      geocodeAbortRef.current = null
    }
    setGeocoding(false)
    setDraftPin(null)
    setLocationNotice('')
  }

  function selectImageFile(selected) {
    if (!selected) return
    if (!selected.type.startsWith('image/')) {
      setError('Please select a valid image file (JPG, PNG, or WebP).')
      return
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    setFile(selected)
    setPreviewUrl(URL.createObjectURL(selected))
    setError('')
  }

  function handleFileChange(event) {
    selectImageFile(event.target.files?.[0])
    event.target.value = ''
  }

  function handleDragOver(event) {
    event.preventDefault()
    if (!isDragging) setIsDragging(true)
  }

  function handleDragLeave(event) {
    event.preventDefault()
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setIsDragging(false)
    }
  }

  function handleDrop(event) {
    event.preventDefault()
    setIsDragging(false)
    selectImageFile(event.dataTransfer.files?.[0])
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (!file) {
      setError('Please select an image to analyze.')
      return
    }

    const formData = new FormData()
    formData.append('file', file)
    if (location.trim()) formData.append('location', location.trim())
    if (draftPin) {
      formData.append('lat', String(draftPin.lat))
      formData.append('lng', String(draftPin.lng))
    }

    setAnalyzing(true)
    setError('')
    try {
      const response = await fetch(`${API_BASE}/analyze`, {
        method: 'POST',
        body: formData,
      })
      if (!response.ok) {
        const body = await response.json().catch(() => ({}))
        throw new Error(body.detail || `Analysis failed (${response.status})`)
      }
      const created = await response.json()
      setLatestResult(created)
      if (
        typeof created.lat === 'number' &&
        Number.isFinite(created.lat) &&
        typeof created.lng === 'number' &&
        Number.isFinite(created.lng)
      ) {
        setPanTarget({ lat: created.lat, lng: created.lng, key: Date.now() })
      }
      await fetchReports()
      window.requestAnimationFrame(() => {
        resultSectionRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        })
      })
    } catch (err) {
      setError(err.message || 'Analysis request failed.')
    } finally {
      setAnalyzing(false)
    }
  }

  function saveSession(sessionData) {
    try {
      window.localStorage.setItem(
        OPERATOR_SESSION_KEY,
        JSON.stringify(sessionData),
      )
    } catch {
      // Ignore storage errors
    }
    setOperatorSession(sessionData)
    setFilter('open')
  }

  function clearSession() {
    try {
      window.localStorage.removeItem(OPERATOR_SESSION_KEY)
    } catch {
      // Ignore storage errors
    }
    setOperatorSession(null)
    setFilter('all')
  }

  function handleOpenAuthModal() {
    setAuthTab('login')
    setAuthName('')
    setAuthEmail('')
    setAuthPassword('')
    setAuthError('')
    setAuthModalOpen(true)
  }

  async function handleAuthSubmit(event) {
    event.preventDefault()
    setAuthError('')

    const email = authEmail.trim()
    const password = authPassword
    if (!email || !password) {
      setAuthError('Email and password are required.')
      return
    }
    if (authTab === 'register' && !authName.trim()) {
      setAuthError('Name is required.')
      return
    }

    setAuthSubmitting(true)
    try {
      const endpoint =
        authTab === 'register' ? '/auth/register' : '/auth/login'
      const payload =
        authTab === 'register'
          ? { name: authName.trim(), email, password }
          : { email, password }

      const response = await fetch(`${API_BASE}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      if (!response.ok) {
        const body = await response.json().catch(() => ({}))
        throw new Error(body.detail || 'Authentication failed.')
      }

      const data = await response.json()
      saveSession({ token: data.token, operator: data.operator })
      setAuthName('')
      setAuthEmail('')
      setAuthPassword('')
      setAuthModalOpen(false)
    } catch (err) {
      setAuthError(err.message || 'Authentication failed.')
    } finally {
      setAuthSubmitting(false)
    }
  }

  async function handleLogout() {
    const token = operatorSession?.token
    clearSession()
    if (!token) return
    try {
      await fetch(`${API_BASE}/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      })
    } catch {
      // Session already cleared locally
    }
  }

  function applyUpdatedReport(updated) {
    setReports((prev) =>
      prev.map((report) => (report.id === updated.id ? updated : report)),
    )
    setLatestResult((prev) => (prev?.id === updated.id ? updated : prev))
  }

  async function handleSubmitAfterPhoto(reportId, afterFile) {
    setBusyReportId(reportId)
    setError('')
    try {
      const formData = new FormData()
      formData.append('file', afterFile)
      const response = await fetch(`${API_BASE}/reports/${reportId}/resolve`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${operatorSession?.token || ''}`,
        },
        body: formData,
      })
      if (response.status === 401 || response.status === 403) {
        clearSession()
        throw new Error('Operator session expired or invalid. Please sign in again.')
      }
      if (!response.ok) {
        const body = await response.json().catch(() => ({}))
        throw new Error(body.detail || `Failed to verify report #${reportId}`)
      }
      const updated = await response.json()
      applyUpdatedReport(updated)
      return true
    } catch (err) {
      setError(err.message || 'Could not submit after photo.')
      return false
    } finally {
      setBusyReportId(null)
    }
  }

  async function handleConfirmReport(reportId) {
    setBusyReportId(reportId)
    setError('')
    try {
      const response = await fetch(`${API_BASE}/reports/${reportId}/confirm`, {
        method: 'PATCH',
      })
      if (!response.ok) {
        const body = await response.json().catch(() => ({}))
        throw new Error(body.detail || `Failed to confirm report #${reportId}`)
      }
      const updated = await response.json()
      applyUpdatedReport(updated)
    } catch (err) {
      setError(err.message || 'Could not confirm report.')
    } finally {
      setBusyReportId(null)
    }
  }

  async function handleReopenReport(reportId) {
    setBusyReportId(reportId)
    setError('')
    try {
      const response = await fetch(`${API_BASE}/reports/${reportId}/reopen`, {
        method: 'PATCH',
      })
      if (!response.ok) {
        const body = await response.json().catch(() => ({}))
        throw new Error(body.detail || `Failed to reopen report #${reportId}`)
      }
      const updated = await response.json()
      applyUpdatedReport(updated)
    } catch (err) {
      setError(err.message || 'Could not reopen report.')
    } finally {
      setBusyReportId(null)
    }
  }

  async function handleDeleteReport(reportId) {
    setBusyReportId(reportId)
    setError('')
    try {
      const response = await fetch(`${API_BASE}/reports/${reportId}`, {
        method: 'DELETE',
      })
      if (!response.ok) {
        const body = await response.json().catch(() => ({}))
        throw new Error(body.detail || `Failed to delete report #${reportId}`)
      }
      setReports((prev) => prev.filter((report) => report.id !== reportId))
      setLatestResult((prev) => (prev?.id === reportId ? null : prev))
    } catch (err) {
      setError(err.message || 'Could not delete report.')
    } finally {
      setBusyReportId(null)
    }
  }

  const stats = useMemo(() => {
    const total = reports.length
    const open = reports.filter(
      (r) => (r.status_state || (r.resolved ? 'RESOLVED' : 'OPEN')) === 'OPEN',
    ).length
    const pending = reports.filter(
      (r) => r.status_state === 'PENDING_VERIFY',
    ).length
    const resolved = reports.filter(
      (r) =>
        (r.status_state || (r.resolved ? 'RESOLVED' : 'OPEN')) === 'RESOLVED',
    ).length
    const critical = reports.filter(
      (r) =>
        r.status === 'Critical' &&
        (r.status_state || (r.resolved ? 'RESOLVED' : 'OPEN')) === 'OPEN',
    ).length
    const avgScore =
      total > 0
        ? Math.round(reports.reduce((sum, r) => sum + r.score, 0) / total)
        : null
    return { total, open, pending, resolved, critical, avgScore }
  }, [reports])

  const filteredReports = useMemo(() => {
    if (!isOperator) return reports
    if (filter === 'open') {
      return reports.filter(
        (r) => (r.status_state || (r.resolved ? 'RESOLVED' : 'OPEN')) === 'OPEN',
      )
    }
    if (filter === 'pending') {
      return reports.filter((r) => r.status_state === 'PENDING_VERIFY')
    }
    if (filter === 'resolved') {
      return reports.filter(
        (r) =>
          (r.status_state || (r.resolved ? 'RESOLVED' : 'OPEN')) === 'RESOLVED',
      )
    }
    return reports
  }, [reports, filter, isOperator])

  const mappedCount = useMemo(
    () =>
      reports.filter(
        (r) =>
          typeof r.lat === 'number' &&
          Number.isFinite(r.lat) &&
          typeof r.lng === 'number' &&
          Number.isFinite(r.lng),
      ).length,
    [reports],
  )

  return (
    <div className="app-shell">
      <header className="navbar">
        <div className="navbar-inner">
          <div className="navbar-left">
            <span className="navbar-tagline mono">SPOT · SCAN · SPOTLESS</span>
          </div>

          <div className="navbar-right">
            <button
              type="button"
              role="switch"
              aria-checked={isOperator}
              aria-label={
                isOperator
                  ? 'Operator mode active, click to log out to Reporter mode'
                  : 'Reporter mode active, click to open Operator login'
              }
              className={`role-switch mono ${switchIsOperator ? 'is-operator' : ''}`}
              onClick={() => {
                if (isOperator) handleLogout()
                else handleOpenAuthModal()
              }}
            >
              <span className="role-switch-thumb" aria-hidden="true">
                {isOperator && <span className="role-switch-dot" />}
              </span>
              <span className="role-switch-label">
                {switchIsOperator ? 'OPERATOR' : 'REPORTER'}
              </span>
            </button>
          </div>
        </div>
      </header>

      <div className="page">
        {error && (
          <div className="alert-error mono" role="alert">
            {error}
          </div>
        )}

        {!isOperator ? (
          <>
            <section id="scan" className="scan-section">
              <div className="hero-block">
                <h1 className="hero-title">SPOTLESS</h1>
                <p className="hero-kicker mono">
                  AI WASTE DETECTION &amp; HOTSPOT MAPPING
                </p>
                <p className="hero-subtitle">
                  Detect litter, pin hotspots, verify cleanups.
                </p>
              </div>

              <div className="panel upload-card">
                <form onSubmit={handleSubmit} className="upload-form">
                  <div
                    className={`dropzone ${isDragging ? 'dropzone-active' : ''}`}
                    onDragOver={handleDragOver}
                    onDragEnter={handleDragOver}
                    onDragLeave={handleDragLeave}
                    onDrop={handleDrop}
                  >
                    <input
                      ref={cameraInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={handleFileChange}
                      className="sr-only-input"
                      tabIndex={-1}
                    />
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleFileChange}
                      className="sr-only-input"
                      tabIndex={-1}
                    />

                    {previewUrl ? (
                      <div className="dropzone-preview-wrap">
                        <img
                          src={previewUrl}
                          alt="Selected preview"
                          className="preview-img"
                        />
                        <div className="dropzone-actions dropzone-actions-overlay">
                          <button
                            type="button"
                            className="btn-mono"
                            onClick={() => cameraInputRef.current?.click()}
                          >
                            Take Photo
                          </button>
                          <button
                            type="button"
                            className="btn-mono"
                            onClick={() => fileInputRef.current?.click()}
                          >
                            Choose File
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="dropzone-placeholder">
                        <strong>Drag &amp; drop a street photo</strong>
                        <span>Or capture directly from your device</span>
                        <div className="dropzone-actions">
                          <button
                            type="button"
                            className="btn-mono"
                            onClick={() => cameraInputRef.current?.click()}
                          >
                            Take Photo
                          </button>
                          <button
                            type="button"
                            className="btn-mono"
                            onClick={() => fileInputRef.current?.click()}
                          >
                            Choose File
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="upload-controls-grid">
                    <div className="upload-location-col">
                      <label className="field">
                        <span className="mono">
                          LOCATION{' '}
                          {geocoding && (
                            <em className="field-hint">(LOOKUP…)</em>
                          )}
                        </span>
                        <input
                          type="text"
                          value={location}
                          onChange={handleLocationInputChange}
                          placeholder="Click map to auto-fill or type address"
                        />
                      </label>

                      <div className="picker-actions">
                        <button
                          type="button"
                          className="btn-locate mono"
                          onClick={handleUseMyLocation}
                          disabled={locating}
                        >
                          {locating ? 'LOCATING…' : 'Use My Location'}
                        </button>
                        <button
                          type="button"
                          className="btn-secondary mono"
                          onClick={() => setMapModalOpen(true)}
                        >
                          Expand Map
                        </button>
                        {draftPin && (
                          <button
                            type="button"
                            className="btn-ghost mono"
                            onClick={handleClearPin}
                          >
                            CLEAR PIN
                          </button>
                        )}
                      </div>

                      {draftPin ? (
                        <p className="pin-readout mono">
                          <span className="pin-dot" />
                          PINNED {draftPin.lat.toFixed(5)},{' '}
                          {draftPin.lng.toFixed(5)}
                        </p>
                      ) : (
                        <p className="pin-hint mono">
                          Click map preview ({mappedCount} saved) to drop a
                          draggable pin.
                        </p>
                      )}

                      {locationNotice && (
                        <p className="location-notice" role="status">
                          {locationNotice}
                        </p>
                      )}

                      <button
                        type="submit"
                        className="btn-primary mono"
                        disabled={analyzing || !file}
                      >
                        {analyzing ? 'ANALYZING…' : 'ANALYZE IMAGE'}
                      </button>
                    </div>

                    <div className="upload-map-col">
                      <HotspotMap
                        reports={reports}
                        apiBase={API_BASE}
                        draftPin={draftPin}
                        panTarget={panTarget}
                        onPickLocation={handlePickLocation}
                        onExpand={() => setMapModalOpen(true)}
                      />
                    </div>
                  </div>
                </form>
              </div>
            </section>

            {latestResult && (
              <section
                id="result"
                ref={resultSectionRef}
                className="panel result-section"
                aria-label="Scanned output"
              >
                <div className="result-grid">
                  <div className="result-media">
                    <img
                      src={`${API_BASE}${latestResult.image_url}`}
                      alt={`Annotated analysis for report ${latestResult.id}`}
                      className="result-img"
                    />
                  </div>

                  <div className="result-details">
                    <div className="result-topline">
                      <span className="mono muted">
                        SCAN REPORT #{latestResult.id}
                      </span>
                      <span
                        className={`badge ${getStatusClass(latestResult.status)}`}
                      >
                        {getStatusLabel(latestResult.status)}
                      </span>
                    </div>

                    <div className="result-score-hero">
                      <span
                        className="score-big mono"
                        style={{ color: getScoreColor(latestResult.score) }}
                      >
                        {latestResult.score}%
                      </span>
                      <span className="score-sub mono">
                        {latestResult.score} / 100 CLEANLINESS SCORE
                      </span>
                    </div>

                    <div className="score-bar-track score-bar-lg">
                      <div
                        className="score-bar-fill"
                        style={{
                          width: `${latestResult.score}%`,
                          backgroundColor: getScoreColor(latestResult.score),
                        }}
                      />
                    </div>

                    <div className="result-metrics-grid mono">
                      <div className="result-metric-cell">
                        <span className="muted">ITEMS DETECTED</span>
                        <strong>{latestResult.item_count}</strong>
                      </div>
                      <div className="result-metric-cell">
                        <span className="muted">AREA COVERED</span>
                        <strong>{latestResult.area_percent}%</strong>
                      </div>
                      <div className="result-metric-cell">
                        <span className="muted">LOCATION</span>
                        <strong>
                          {latestResult.location || 'Unpinned area'}
                        </strong>
                      </div>
                      <div className="result-metric-cell">
                        <span className="muted">TIMESTAMP</span>
                        <strong>{formatTimestamp(latestResult.timestamp)}</strong>
                      </div>
                    </div>

                    {typeof latestResult.lat === 'number' &&
                      typeof latestResult.lng === 'number' && (
                        <p className="pin-readout mono">
                          <span className="pin-dot" />
                          COORDINATES {latestResult.lat.toFixed(5)},{' '}
                          {latestResult.lng.toFixed(5)}
                        </p>
                      )}
                  </div>
                </div>
              </section>
            )}

            <section id="records" className="records-accordion">
              <button
                type="button"
                className="accordion-trigger mono"
                onClick={() => setRecordsExpanded((prev) => !prev)}
                aria-expanded={recordsExpanded}
              >
                <span>PREVIOUS REPORTS ({reports.length})</span>
                <span className="accordion-caret">
                  {recordsExpanded ? '▴' : '▾'}
                </span>
              </button>

              {recordsExpanded && (
                <div className="accordion-body">
                  {reports.length === 0 ? (
                    <div className="empty-state mono">
                      NO REPORTS SAVED YET. UPLOAD A PHOTO ABOVE TO RUN YOUR FIRST
                      SCAN.
                    </div>
                  ) : (
                    <div className="symmetrical-grid">
                      {reports.map((report) => (
                        <ReportCard
                          key={report.id}
                          report={report}
                          apiBase={API_BASE}
                          isOperator={false}
                          busyId={busyReportId}
                          onSubmitAfterPhoto={handleSubmitAfterPhoto}
                          onConfirm={handleConfirmReport}
                          onReopen={handleReopenReport}
                          onDelete={handleDeleteReport}
                          onViewPin={(target) => {
                            setPanTarget({
                              lat: target.lat,
                              lng: target.lng,
                              key: Date.now(),
                            })
                            setMapModalOpen(true)
                          }}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>
          </>
        ) : (
          <section id="queue" className="dispatch-section">
            <div className="stats-grid" aria-label="Dispatch KPIs">
              <div className="stat-card">
                <span className="stat-label mono">TOTAL</span>
                <strong className="stat-value mono">{stats.total}</strong>
              </div>
              <div className="stat-card">
                <span className="stat-label mono">OPEN QUEUE</span>
                <strong className="stat-value mono">{stats.open}</strong>
              </div>
              <div className="stat-card">
                <span className="stat-label mono">CRITICAL</span>
                <strong className="stat-value stat-critical mono">
                  {stats.critical}
                </strong>
              </div>
              <div className="stat-card">
                <span className="stat-label mono">AVG SCORE</span>
                <strong className="stat-value mono">
                  {stats.avgScore !== null ? `${stats.avgScore}%` : '—'}
                </strong>
              </div>
            </div>

            <div id="records" className="panel dispatch-panel">
              <div className="dispatch-toolbar">
                <div
                  className="tabs mono"
                  role="tablist"
                  aria-label="Filter dispatch queue"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={filter === 'open'}
                    className={`tab ${filter === 'open' ? 'active' : ''}`}
                    onClick={() => setFilter('open')}
                  >
                    OPEN ({stats.open})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={filter === 'pending'}
                    className={`tab ${filter === 'pending' ? 'active' : ''}`}
                    onClick={() => setFilter('pending')}
                  >
                    PENDING VERIFY ({stats.pending})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={filter === 'resolved'}
                    className={`tab ${filter === 'resolved' ? 'active' : ''}`}
                    onClick={() => setFilter('resolved')}
                  >
                    RESOLVED ({stats.resolved})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={filter === 'all'}
                    className={`tab ${filter === 'all' ? 'active' : ''}`}
                    onClick={() => setFilter('all')}
                  >
                    ALL ({stats.total})
                  </button>
                </div>

                <div className="dispatch-toolbar-actions">
                  <button
                    type="button"
                    className="btn-secondary mono"
                    onClick={() => setMapModalOpen(true)}
                  >
                    HOTSPOT MAP
                  </button>
                  <button
                    type="button"
                    className="btn-secondary mono"
                    onClick={fetchReports}
                    disabled={loadingReports}
                  >
                    {loadingReports ? 'REFRESHING…' : 'REFRESH'}
                  </button>
                </div>
              </div>

              {filteredReports.length === 0 ? (
                <div className="empty-state mono">
                  {reports.length === 0
                    ? 'NO REPORTS IN DATABASE.'
                    : 'NO REPORTS MATCH THIS QUEUE FILTER.'}
                </div>
              ) : (
                <div className="symmetrical-grid">
                  {filteredReports.map((report) => (
                    <ReportCard
                      key={report.id}
                      report={report}
                      apiBase={API_BASE}
                      isOperator
                      busyId={busyReportId}
                      onSubmitAfterPhoto={handleSubmitAfterPhoto}
                      onConfirm={handleConfirmReport}
                      onReopen={handleReopenReport}
                      onDelete={handleDeleteReport}
                      onViewPin={(target) => {
                        setPanTarget({
                          lat: target.lat,
                          lng: target.lng,
                          key: Date.now(),
                        })
                        setMapModalOpen(true)
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          </section>
        )}
      </div>

      {mapModalOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Expanded Hotspot Map"
          onClick={() => setMapModalOpen(false)}
        >
          <div className="modal-card" onClick={(event) => event.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h2>Hotspot Map</h2>
                <span className="muted mono">
                  {draftPin
                    ? `DRAFT PIN ${draftPin.lat.toFixed(5)}, ${draftPin.lng.toFixed(5)}`
                    : 'Click anywhere on the map to drop or drag your pin'}
                  {location ? ` · ${location}` : ''}
                </span>
              </div>
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn-locate mono"
                  onClick={handleUseMyLocation}
                  disabled={locating}
                >
                  {locating ? 'LOCATING…' : 'Use My Location'}
                </button>
                <button
                  type="button"
                  className="modal-close-btn"
                  onClick={() => setMapModalOpen(false)}
                  aria-label="Close expanded map"
                >
                  ×
                </button>
              </div>
            </div>

            {locationNotice && (
              <p className="location-notice modal-notice" role="status">
                {locationNotice}
              </p>
            )}

            <HotspotMap
              reports={reports}
              apiBase={API_BASE}
              draftPin={draftPin}
              panTarget={panTarget}
              onPickLocation={handlePickLocation}
              expanded
            />
          </div>
        </div>
      )}

      {authModalOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Operator Authentication"
          onClick={() => {
            setAuthModalOpen(false)
            setAuthError('')
          }}
        >
          <div
            className="modal-card auth-modal-card"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header auth-modal-header">
              <div>
                <h2>Operator Access</h2>
                <span className="muted mono">
                  {authTab === 'login'
                    ? 'Sign in to verify cleanup photos'
                    : 'Create an operator account'}
                </span>
              </div>
              <button
                type="button"
                className="modal-close-btn"
                onClick={() => {
                  setAuthModalOpen(false)
                  setAuthError('')
                }}
                aria-label="Close authentication modal"
              >
                ×
              </button>
            </div>

            <div className="tabs auth-tabs mono" role="tablist" aria-label="Auth mode">
              <button
                type="button"
                role="tab"
                aria-selected={authTab === 'login'}
                className={`tab ${authTab === 'login' ? 'active' : ''}`}
                onClick={() => {
                  setAuthTab('login')
                  setAuthError('')
                }}
              >
                LOGIN
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={authTab === 'register'}
                className={`tab ${authTab === 'register' ? 'active' : ''}`}
                onClick={() => {
                  setAuthTab('register')
                  setAuthError('')
                }}
              >
                REGISTER
              </button>
            </div>

            <form onSubmit={handleAuthSubmit} className="auth-form">
              {authTab === 'register' && (
                <label className="field">
                  <span className="mono">NAME</span>
                  <input
                    type="text"
                    value={authName}
                    onChange={(e) => {
                      setAuthName(e.target.value)
                      if (authError) setAuthError('')
                    }}
                    placeholder="Operator name"
                    autoFocus
                  />
                </label>
              )}

              <label className="field">
                <span className="mono">EMAIL</span>
                <input
                  type="email"
                  value={authEmail}
                  onChange={(e) => {
                    setAuthEmail(e.target.value)
                    if (authError) setAuthError('')
                  }}
                  placeholder="operator@city.gov"
                  autoFocus={authTab === 'login'}
                />
              </label>

              <label className="field">
                <span className="mono">PASSWORD</span>
                <input
                  type="password"
                  value={authPassword}
                  onChange={(e) => {
                    setAuthPassword(e.target.value)
                    if (authError) setAuthError('')
                  }}
                  placeholder="At least 6 characters"
                />
              </label>

              {authError && (
                <p className="after-error mono" role="alert">
                  {authError}
                </p>
              )}

              <button
                type="submit"
                className="btn-primary mono"
                disabled={authSubmitting}
              >
                {authSubmitting
                  ? authTab === 'login'
                    ? 'SIGNING IN…'
                    : 'CREATING…'
                  : authTab === 'login'
                    ? 'SIGN IN'
                    : 'CREATE ACCOUNT'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
