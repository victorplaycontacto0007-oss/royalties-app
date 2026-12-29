/**
 * OrchardReportPage.tsx — Biblioteca de reportes sincronizada con Supabase.
 */

import { useState, useMemo, useCallback, useEffect } from 'react'
import {
  BarChart2, Globe, BookOpen, AlertTriangle, CheckSquare,
  LayoutDashboard, Upload, Trash2, Download, FolderOpen,
  FileText, Clock, ChevronRight, Plus, X, DollarSign, TrendingUp,
} from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'

import type { OrchardRecord } from '../royalty-engine/StreamTypeClassifier'
import type { FilterState } from '../lib/orchard-analytics'
import {
  applyFilters, computeBreakdown, computePlatformSummaries,
  computeCountrySummaries, computeMatrix, computeArtistSummaries,
  computeTrackSummaries, computeReleaseSummaries, computeNoRoyaltyReport,
  computeReconciliation, computeRankings, getDateRange,
} from '../lib/orchard-analytics'

import OrchardUploadPanel from '../components/orchard/OrchardUploadPanel'
import OrchardFilterBar from '../components/orchard/OrchardFilterBar'
import OrchardDrillDownDrawer from '../components/orchard/OrchardDrillDownDrawer'
import OrchardDashboardTab from '../components/orchard/OrchardDashboardTab'
import OrchardPlatformsTab from '../components/orchard/OrchardPlatformsTab'
import OrchardCountriesTab from '../components/orchard/OrchardCountriesTab'
import OrchardCatalogTab from '../components/orchard/OrchardCatalogTab'
import OrchardNoRoyaltyTab from '../components/orchard/OrchardNoRoyaltyTab'
import OrchardReconciliationTab from '../components/orchard/OrchardReconciliationTab'
import { loadOrchardReports, loadOrchardRecordsForReport, deleteOrchardReport } from '../lib/orchardReportService'
import { useAuth } from '../contexts/AuthContext'

// ─── Types ────────────────────────────────────────────────────────────────────

type TabId = 'dashboard' | 'platforms' | 'countries' | 'catalog' | 'noroyalty' | 'reconciliation'

const TABS: { id: TabId; label: string; Icon: React.ElementType }[] = [
  { id: 'dashboard',      label: 'Dashboard',      Icon: LayoutDashboard },
  { id: 'platforms',      label: 'Plataformas',    Icon: BarChart2       },
  { id: 'countries',      label: 'Países',         Icon: Globe           },
  { id: 'catalog',        label: 'Catálogo',       Icon: BookOpen        },
  { id: 'noroyalty',      label: 'Sin Royalty',    Icon: AlertTriangle   },
  { id: 'reconciliation', label: 'Reconciliación', Icon: CheckSquare     },
]

const EMPTY_FILTERS: FilterState = {
  period: null, platform: null, country: null, artist: null, track: null,
  release: null, isrc: null, upc: null, normalizedStreamType: null, rawStreamType: null,
}

interface SavedReport {
  id:       string
  name:     string
  savedAt:  string
  records:  number
  periods:  string[]
  revenue:  number
  streams:  number
  filePath?: string
  data:     OrchardRecord[]
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function exportCSV(records: OrchardRecord[]) {
  const cols = ['period','platform','country','artist','track','album','isrc','streamType','streams','revenue','currency']
  const rows = records.map(r => [r.sale_period,r.platform,r.country,r.artist,r.track,r.album,r.isrc,r.normalizedStreamType,r.quantity,r.net_total,r.currency])
  const csv  = [cols,...rows].map(r => r.map(v => `"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\n')
  const a    = document.createElement('a')
  a.href     = URL.createObjectURL(new Blob([csv],{type:'text/csv'}))
  a.download = `orchard-export-${new Date().toISOString().slice(0,10)}.csv`
  a.click()
}

const fmtR  = (n: number) => `$${n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}`
const fmtDt = (iso: string) => new Date(iso).toLocaleDateString('es-MX',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'})

// ─── Library view ─────────────────────────────────────────────────────────────

function LibraryView({ saved, onLoad, onDelete, onNew, loading, loadingReport }: {
  saved:         SavedReport[]
  onLoad:        (r: SavedReport) => void
  onDelete:      (id: string) => void
  onNew:         () => void
  loading:       boolean
  loadingReport: boolean
}) {
  const totalRevenue = saved.reduce((s, r) => s + r.revenue, 0)
  const totalStreams  = saved.reduce((s, r) => s + r.streams, 0)
  // True while any report still has no cached data
  const enriching = saved.length > 0 && saved.some(r => r.data.length === 0)

  return (
    <div className="min-h-full flex flex-col bg-white">

      {/* ── Header ── */}
      <div className="px-6 pt-5 pb-4 border-b border-border flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center">
            <BarChart2 className="w-5 h-5 text-primary" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-text-primary leading-none">Orchard Analyzer</h1>
            <p className="text-text-muted text-xs mt-0.5">
              {saved.length > 0
                ? `${saved.length} reporte${saved.length !== 1 ? 's' : ''} guardado${saved.length !== 1 ? 's' : ''}`
                : 'Sin reportes guardados'}
            </p>
          </div>
        </div>
        <button onClick={onNew} className="btn-primary text-sm gap-2">
          <Plus className="w-4 h-4" />
          Nuevo reporte
        </button>
      </div>

      {/* ── Loading report overlay ── */}
      {loadingReport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
          <div className="bg-white rounded-2xl shadow-xl px-8 py-6 flex flex-col items-center gap-3">
            <BarChart2 className="w-8 h-8 text-primary animate-pulse" />
            <p className="text-text-primary font-semibold">Cargando reporte…</p>
            <p className="text-text-muted text-sm">Descargando registros desde la nube.</p>
          </div>
        </div>
      )}

      {/* ── Content ── */}
      <div className="flex-1 px-6 py-6">
        {saved.length === 0 ? (

          /* Loading / Empty state */
          <div className="flex flex-col items-center justify-center py-24 gap-4">
            {loading ? (
              <>
                <div className="w-16 h-16 rounded-2xl bg-surface-2 flex items-center justify-center">
                  <BarChart2 className="w-8 h-8 text-text-muted animate-pulse" />
                </div>
                <div className="text-center">
                  <p className="text-text-primary font-semibold">Cargando reportes...</p>
                  <p className="text-text-muted text-sm mt-1">Sincronizando con tu cuenta.</p>
                </div>
              </>
            ) : (
              <>
                <div className="w-16 h-16 rounded-2xl bg-surface-2 flex items-center justify-center">
                  <FolderOpen className="w-8 h-8 text-text-muted" />
                </div>
                <div className="text-center">
                  <p className="text-text-primary font-semibold">Sin reportes guardados</p>
                  <p className="text-text-muted text-sm mt-1">Sube un reporte de The Orchard para comenzar.</p>
                </div>
                <button onClick={onNew} className="btn-secondary gap-2 mt-2">
                  <Upload className="w-4 h-4" />
                  Subir reporte
                </button>
              </>
            )}
          </div>

        ) : (

          <div className="flex flex-col gap-6">

            {/* ── Tarjetas totales (arriba) ── */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="card flex items-center justify-between gap-4">
                <div>
                  <p className="text-text-muted text-sm mb-1">Ingresos totales</p>
                  {enriching ? (
                    <div className="h-8 w-32 bg-surface-2 rounded animate-pulse" />
                  ) : (
                    <p className="text-primary font-bold text-2xl">
                      {totalRevenue.toLocaleString('en-US',{style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:2})}
                    </p>
                  )}
                </div>
                <div className="w-11 h-11 rounded-xl bg-primary/10 flex items-center justify-center flex-shrink-0">
                  <DollarSign className="w-5 h-5 text-primary" />
                </div>
              </div>
              <div className="card flex items-center justify-between gap-4">
                <div>
                  <p className="text-text-muted text-sm mb-1">Total streams</p>
                  {enriching ? (
                    <div className="h-8 w-24 bg-surface-2 rounded animate-pulse" />
                  ) : (
                    <p className="text-success font-bold text-2xl">
                      {totalStreams.toLocaleString('en-US')}
                    </p>
                  )}
                </div>
                <div className="w-11 h-11 rounded-xl bg-success/10 flex items-center justify-center flex-shrink-0">
                  <TrendingUp className="w-5 h-5 text-success" />
                </div>
              </div>
            </div>

            {/* ── Lista de reportes (abajo) ── */}
            <div className="flex flex-col gap-3">
              <p className="text-text-secondary text-sm font-medium">Mis reportes</p>
              {saved.map(report => (
                <div
                  key={report.id}
                  className="card p-0 flex items-center hover:shadow-card-hover transition-shadow cursor-pointer group"
                  onClick={() => onLoad(report)}
                >
                  <div className="w-1 self-stretch bg-primary rounded-l-2xl flex-shrink-0" />
                  <div className="pl-4 pr-3 py-4 flex-shrink-0">
                    <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
                      <FileText className="w-5 h-5 text-primary" />
                    </div>
                  </div>
                  <div className="flex-1 min-w-0 py-4 pr-4">
                    <p className="text-text-primary font-semibold text-sm truncate" title={report.name}>
                      {report.name}
                    </p>
                    <div className="flex items-center gap-3 mt-1 flex-wrap">
                      <span className="text-text-muted text-xs flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {fmtDt(report.savedAt)}
                      </span>
                      <span className="text-text-muted text-xs">
                        {report.records.toLocaleString()} registros
                      </span>
                      {report.periods.length > 0 && (
                        <span className="badge badge-primary">
                          {report.periods.length === 1
                            ? report.periods[0]
                            : `${report.periods[0]} – ${report.periods[report.periods.length - 1]}`}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="hidden sm:flex items-center gap-6 pr-4 text-right flex-shrink-0">
                    <div>
                      <p className="text-text-muted text-[11px]">Ingresos</p>
                      {report.data.length === 0
                        ? <div className="h-4 w-16 bg-surface-2 rounded animate-pulse mt-1" />
                        : <p className="text-text-primary font-semibold text-sm">{fmtR(report.revenue)}</p>
                      }
                    </div>
                    <div>
                      <p className="text-text-muted text-[11px]">Streams</p>
                      {report.data.length === 0
                        ? <div className="h-4 w-12 bg-surface-2 rounded animate-pulse mt-1" />
                        : <p className="text-text-primary font-semibold text-sm">{report.streams.toLocaleString()}</p>
                      }
                    </div>
                  </div>
                  <div className="flex items-center gap-1 pr-4 flex-shrink-0">
                    <span className="text-primary text-xs font-medium opacity-0 group-hover:opacity-100 transition-opacity mr-1">Ver</span>
                    <ChevronRight className="w-4 h-4 text-text-muted group-hover:text-primary transition-colors" />
                    <button
                      onClick={e => {
                        e.stopPropagation()
                        if (confirm(`¿Eliminar "${report.name}"?`)) onDelete(report.id)
                      }}
                      className="ml-1 p-1.5 rounded-lg text-text-muted hover:text-error hover:bg-error/10 transition-colors opacity-0 group-hover:opacity-100"
                      title="Eliminar"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

          </div>

        )}
      </div>
    </div>
  )
}

// ─── Upload modal ─────────────────────────────────────────────────────────────

function UploadModal({ onLoaded, onClose }: {
  onLoaded: (records: OrchardRecord[], name: string) => void
  onClose:  () => void
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="w-full max-w-lg bg-white rounded-2xl shadow-xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-border">
          <h2 className="text-base font-bold text-text-primary">Subir reporte Orchard</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-surface-2 text-text-muted transition-colors">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-6">
          <OrchardUploadPanel
            onRecordsLoaded={(records, name) => { onLoaded(records, name ?? 'Reporte'); onClose() }}
          />
        </div>
      </motion.div>
    </div>
  )
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function OrchardReportPage() {
  const { user } = useAuth()
  const [saved,        setSaved]        = useState<SavedReport[]>([])
  const [activeReport, setActiveReport] = useState<SavedReport | null>(null)
  const [records,      setRecords]      = useState<OrchardRecord[]>([])
  const [filters,      setFilters]      = useState<FilterState>(EMPTY_FILTERS)
  const [activeTab,    setActiveTab]    = useState<TabId>('dashboard')
  const [drillDown,    setDrillDown]    = useState<{ records: OrchardRecord[]; label: string } | null>(null)
  const [showUpload,   setShowUpload]   = useState(false)
  const [showAddMore,  setShowAddMore]  = useState(false)
  const [loading,      setLoading]      = useState(true)
  const [loadingReport, setLoadingReport] = useState(false)

  // ── Load report headers, then enrich with records in background ──────────
  useEffect(() => {
    if (!user) return
    setLoading(true)

    loadOrchardReports(user.id)
      .then(({ reports }) => {
        if (!reports.length) return

        // 1. Show headers immediately — revenue/streams start at 0
        const stubs: SavedReport[] = reports.map(rep => ({
          id:       rep.id,
          name:     rep.file_name,
          savedAt:  rep.created_at,
          records:  rep.record_count,
          periods:  [],
          revenue:  0,
          streams:  0,
          filePath: rep.file_path,
          data:     [],
        }))
        setSaved(stubs)

        // 2. Fetch records for all reports in parallel (background, no spinner)
        //    Each resolves independently and updates the card as it arrives.
        reports.forEach(rep => {
          loadOrchardRecordsForReport(rep.id)
            .then(repRecords => {
              setSaved(prev => prev.map(s =>
                s.id !== rep.id ? s : {
                  ...s,
                  periods: [...new Set(repRecords.map(r => r.sale_period))].filter(Boolean).sort(),
                  revenue: repRecords.reduce((acc, r) => acc + r.net_total, 0),
                  streams: repRecords.reduce((acc, r) => acc + r.quantity, 0),
                  data:    repRecords,
                }
              ))
            })
            .catch(console.error)
        })
      })
      .catch(console.error)
      .finally(() => setLoading(false))
  }, [user])

  const handleLoad = useCallback(async (report: SavedReport) => {
    // If records already cached in the SavedReport object, use them directly
    if (report.data.length > 0) {
      setActiveReport(report)
      setRecords(report.data)
      setFilters(EMPTY_FILTERS)
      setActiveTab('dashboard')
      return
    }
    // Otherwise fetch from Supabase on demand
    setLoadingReport(true)
    try {
      const repRecords = await loadOrchardRecordsForReport(report.id)
      const enriched: SavedReport = {
        ...report,
        periods: [...new Set(repRecords.map(r => r.sale_period))].filter(Boolean).sort(),
        revenue: repRecords.reduce((s, r) => s + r.net_total, 0),
        streams: repRecords.reduce((s, r) => s + r.quantity, 0),
        data:    repRecords,
      }
      // Cache in saved list so subsequent opens are instant
      setSaved(prev => prev.map(r => r.id === report.id ? enriched : r))
      setActiveReport(enriched)
      setRecords(repRecords)
      setFilters(EMPTY_FILTERS)
      setActiveTab('dashboard')
    } catch (err) {
      console.error(err)
    } finally {
      setLoadingReport(false)
    }
  }, [])

  const handleDelete = useCallback(async (id: string) => {
    const report = saved.find(r => r.id === id)
    await deleteOrchardReport(id, report?.filePath)
    setSaved(prev => prev.filter(r => r.id !== id))
    if (activeReport?.id === id) {
      setActiveReport(null)
      setRecords([])
    }
  }, [saved, activeReport])

  const handleNewRecords = useCallback((newRecords: OrchardRecord[], fileName?: string) => {
    // After upload, reload headers then enrich in background
    if (!user) return
    loadOrchardReports(user.id)
      .then(({ reports }) => {
        const updated: SavedReport[] = reports.map(rep => {
          // Preserve fully-cached reports already in memory
          const existing = saved.find(s => s.id === rep.id)
          return existing?.data.length
            ? existing
            : {
                id:       rep.id,
                name:     rep.file_name,
                savedAt:  rep.created_at,
                records:  rep.record_count,
                periods:  [],
                revenue:  0,
                streams:  0,
                filePath: rep.file_path,
                data:     [],
              }
        })
        setSaved(updated)

        // Enrich reports that don't have cached data yet
        reports.forEach(rep => {
          const existing = saved.find(s => s.id === rep.id)
          if (existing?.data.length) return
          loadOrchardRecordsForReport(rep.id)
            .then(repRecords => {
              setSaved(prev => prev.map(s =>
                s.id !== rep.id ? s : {
                  ...s,
                  periods: [...new Set(repRecords.map(r => r.sale_period))].filter(Boolean).sort(),
                  revenue: repRecords.reduce((acc, r) => acc + r.net_total, 0),
                  streams: repRecords.reduce((acc, r) => acc + r.quantity, 0),
                  data:    repRecords,
                }
              ))
            })
            .catch(console.error)
        })

        // Auto-open the newly uploaded report
        const newReport = updated.find(r => r.name === (fileName ?? '')) ?? updated[0]
        if (newReport) handleLoad(newReport)
      })
      .catch(console.error)
    setShowUpload(false)
    setShowAddMore(false)
  }, [user, saved, handleLoad])

  const handleBackToLibrary = useCallback(() => {
    setActiveReport(null)
    setRecords([])
    setFilters(EMPTY_FILTERS)
    setDrillDown(null)
  }, [])

  // ── Analytics ────────────────────────────────────────────────────────────
  const filteredRecords   = useMemo(() => applyFilters(records, filters),           [records, filters])
  const breakdown         = useMemo(() => computeBreakdown(filteredRecords),        [filteredRecords])
  const platformSummaries = useMemo(() => computePlatformSummaries(filteredRecords),[filteredRecords])
  const countrySummaries  = useMemo(() => computeCountrySummaries(filteredRecords), [filteredRecords])
  const matrix            = useMemo(() => computeMatrix(filteredRecords),           [filteredRecords])
  const artistSummaries   = useMemo(() => computeArtistSummaries(filteredRecords),  [filteredRecords])
  const trackSummaries    = useMemo(() => computeTrackSummaries(filteredRecords),   [filteredRecords])
  const releaseSummaries  = useMemo(() => computeReleaseSummaries(filteredRecords), [filteredRecords])
  const noRoyaltyEntries  = useMemo(() => computeNoRoyaltyReport(filteredRecords),  [filteredRecords])
  const reconciliation    = useMemo(() => computeReconciliation(filteredRecords),   [filteredRecords])
  const rankings          = useMemo(() => computeRankings(filteredRecords),         [filteredRecords])
  const dateRange         = useMemo(() => getDateRange(filteredRecords),            [filteredRecords])

  // ── Library view ─────────────────────────────────────────────────────────
  if (!activeReport) {
    return (
      <>
        <LibraryView
          saved={saved}
          onLoad={handleLoad}
          onDelete={handleDelete}
          onNew={() => setShowUpload(true)}
          loading={loading}
          loadingReport={loadingReport}
        />
        <AnimatePresence>
          {showUpload && (
            <UploadModal onLoaded={handleNewRecords} onClose={() => setShowUpload(false)} />
          )}
        </AnimatePresence>
      </>
    )
  }

  // ── Report view ───────────────────────────────────────────────────────────
  const totalRevenue = breakdown.total.revenue
  const totalStreams  = breakdown.total.streams

  return (
    <div className="min-h-full flex flex-col bg-white">

      {/* Header */}
      <div className="px-6 pt-5 pb-4 border-b border-border bg-white flex items-center justify-between gap-4 flex-wrap">

        {/* Left: back + title */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={handleBackToLibrary}
            className="w-9 h-9 rounded-xl bg-surface-2 hover:bg-surface-3 flex items-center justify-center transition-colors flex-shrink-0"
            title="Volver a la biblioteca"
          >
            <FolderOpen className="w-4 h-4 text-text-secondary" />
          </button>
          <div className="min-w-0">
            <h1 className="text-base font-bold text-text-primary leading-none truncate max-w-[320px]" title={activeReport.name}>
              {activeReport.name}
            </h1>
            <p className="text-text-muted text-xs mt-0.5">
              {records.length.toLocaleString()} registros
              {dateRange && (
                <span className="ml-1.5">
                  · {dateRange.min}{dateRange.min !== dateRange.max ? ` – ${dateRange.max}` : ''}
                </span>
              )}
              {filteredRecords.length !== records.length && (
                <span className="ml-1.5 text-primary font-medium">
                  · {filteredRecords.length.toLocaleString()} tras filtros
                </span>
              )}
            </p>
          </div>
        </div>

        {/* Right: pill + buttons */}
        <div className="flex items-center gap-2 flex-shrink-0">
          <div className="hidden sm:flex items-center gap-3 px-3 py-1.5 rounded-xl bg-surface-2 border border-border text-xs">
            <span className="text-text-muted">Ingresos</span>
            <span className="font-semibold text-text-primary">{fmtR(totalRevenue)}</span>
            <span className="w-px h-3 bg-border" />
            <span className="text-text-muted">Streams</span>
            <span className="font-semibold text-text-primary">{totalStreams.toLocaleString()}</span>
          </div>
          <button onClick={() => exportCSV(filteredRecords)} className="btn-secondary text-xs py-2 px-3 gap-1.5">
            <Download className="w-3.5 h-3.5" />
            Exportar
          </button>
          <button onClick={() => setShowAddMore(true)} className="btn-secondary text-xs py-2 px-3 gap-1.5">
            <Plus className="w-3.5 h-3.5" />
            Agregar
          </button>
        </div>

      </div>

      {/* Filter bar */}
      <OrchardFilterBar filters={filters} records={records} onFiltersChange={setFilters} />

      {/* Tab bar */}
      <div className="flex items-center px-6 border-b border-border overflow-x-auto flex-shrink-0 bg-white">
        {TABS.map(({ id, label, Icon }) => {
          const active = activeTab === id
          return (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={[
                'flex items-center gap-1.5 px-4 py-3 text-sm font-medium whitespace-nowrap border-b-2 transition-colors -mb-px',
                active
                  ? 'border-primary text-primary'
                  : 'border-transparent text-text-muted hover:text-text-secondary hover:border-border',
              ].join(' ')}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          )
        })}
      </div>

      {/* Tab content */}
      <div className="flex-1 overflow-y-auto">
        <div className="px-6 py-6">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
            >
              {activeTab === 'dashboard'      && <OrchardDashboardTab     breakdown={breakdown} rankings={rankings} dateRange={dateRange} allRecords={filteredRecords} onDrillDown={(r,l) => setDrillDown({records:r,label:l})} />}
              {activeTab === 'platforms'      && <OrchardPlatformsTab     platformSummaries={platformSummaries} countrySummaries={countrySummaries} allRecords={filteredRecords} onDrillDown={(r,l) => setDrillDown({records:r,label:l})} />}
              {activeTab === 'countries'      && <OrchardCountriesTab     matrix={matrix} allRecords={filteredRecords} onDrillDown={(r,l) => setDrillDown({records:r,label:l})} />}
              {activeTab === 'catalog'        && <OrchardCatalogTab       artistSummaries={artistSummaries} trackSummaries={trackSummaries} releaseSummaries={releaseSummaries} allRecords={filteredRecords} onDrillDown={(r,l) => setDrillDown({records:r,label:l})} />}
              {activeTab === 'noroyalty'      && <OrchardNoRoyaltyTab     noRoyaltyEntries={noRoyaltyEntries} allRecords={filteredRecords} onDrillDown={(r,l) => setDrillDown({records:r,label:l})} />}
              {activeTab === 'reconciliation' && <OrchardReconciliationTab reconciliation={reconciliation} />}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {/* Add more modal */}
      <AnimatePresence>
        {showAddMore && (
          <UploadModal onLoaded={handleNewRecords} onClose={() => setShowAddMore(false)} />
        )}
      </AnimatePresence>

      {/* Drill-down drawer */}
      {drillDown && (
        <OrchardDrillDownDrawer
          isOpen={true}
          records={drillDown.records}
          label={drillDown.label}
          onClose={() => setDrillDown(null)}
        />
      )}

    </div>
  )
}
