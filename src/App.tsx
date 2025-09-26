import React, { useEffect, useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, LineChart, Line, CartesianGrid } from 'recharts'
import { Download, RefreshCw, Search } from 'lucide-react'

// Tiny CSV parser for quoted values
function parseCSV(csvText: string): string[][] {
  const rows: string[][] = []
  let i = 0, cur = '', row: string[] = [], inQuotes = false
  const pushCell = () => { row.push(cur); cur = '' }
  for (; i < csvText.length; i++) {
    const c = csvText[i]
    if (c === '"') {
      if (inQuotes && csvText[i + 1] === '"') { cur += '"'; i++ }
      else { inQuotes = !inQuotes }
    } else if (c === ',' && !inQuotes) { pushCell() }
    else if ((c === '\n' || c === '\r') && !inQuotes) {
      if (cur !== '' || row.length) { pushCell(); rows.push(row); row = [] }
    } else { cur += c }
  }
  if (cur !== '' || row.length) { pushCell(); rows.push(row) }
  return rows
}

function toCsvUrl(raw: string): string {
  try {
    if (!raw.includes('/spreadsheets/d/')) return raw
    const u = new URL(raw)
    const parts = u.pathname.split('/').filter(Boolean)
    const id = parts[parts.indexOf('d') + 1] || parts[3]
    const gidMatch = raw.match(/[?#&]gid=(\d+)/)
    const gid = gidMatch ? gidMatch[1] : '0'
    return `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`
  } catch { return raw }
}

async function fetchCSV(url: string): Promise<string> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Fetch failed: ${res.status}`)
  return await res.text()
}

function normalize(dataRows: string[][]) {
  if (!dataRows || dataRows.length === 0) return { columns: [] as string[], rows: [] as Record<string,string>[] }
  const [header, ...rest] = dataRows
  const columns = header.map(h => (h || '').trim())
  const rows = rest
    .filter(r => r.some(v => (v || '').toString().trim() !== ''))
    .map(r => Object.fromEntries(columns.map((c, i) => [c || `col_${i + 1}`, r[i] ?? '']))) as Record<string,string>[]
  return { columns, rows }
}

function downloadCSV(filename: string, rows: Record<string,string>[]) {
  if (!rows.length) return
  const cols = Object.keys(rows[0])
  const text = [cols.join(','), ...rows.map(r => cols.map(c => {
    const v = r[c] ?? ''
    const needsQuote = /[",\n]/.test(String(v))
    const cleaned = String(v).replace(/"/g, '""')
    return needsQuote ? `"${cleaned}"` : cleaned
  }).join(','))].join('\n')
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = filename; a.click()
  URL.revokeObjectURL(url)
}

function useLocalState<T>(key: string, initial: T) {
  const [val, setVal] = useState<T>(() => {
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem(key) : null
    return saved ? JSON.parse(saved) as T : initial
  })
  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(key, JSON.stringify(val))
    }
  }, [key, val])
  return [val, setVal] as const
}

export default function App() {
  const [csvUrl, setCsvUrl] = useLocalState('sheet_csv_url', 'https://docs.google.com/spreadsheets/d/1aznnm9ewPWrfpbZZa8BtcU1sXgOSHbQhAVhR8F3hq0w/edit?usp=sharing')
  const [rawCSV, setRawCSV] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [view, setView] = useLocalState<'cards'|'table'|'charts'>('view_mode', 'cards')
  const [query, setQuery] = useLocalState('query', '')
  const [groupBy, setGroupBy] = useLocalState('group_by', '')
  const [sortBy, setSortBy] = useLocalState('sort_by', '')
  const [sortDir, setSortDir] = useLocalState<'asc'|'desc'>('sort_dir', 'asc')

  // Load sample data if nothing provided
  useEffect(() => {
    if (!csvUrl && !rawCSV) {
      const sample = `Category,Title,Owner,Status,Budget,Date\nCampaign,Southern Skies Gala,PolArt,Live,12000,2025-07-12`
      setRawCSV(sample)
    }
  }, [])

  const { columns, rows } = useMemo(() => normalize(parseCSV(rawCSV)), [rawCSV])
  const searchable = useMemo(() => rows.map(r => ({ ...r, __search: Object.values(r).join(' ').toLowerCase() })), [rows])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    let list = !q ? searchable : searchable.filter(r => (r as any).__search.includes(q))
    if (sortBy && columns.includes(sortBy)) {
      list = [...list].sort((a, b) => {
        const av = (a as any)[sortBy] ?? ''
        const bv = (b as any)[sortBy] ?? ''
        const na = parseFloat(String(av).replace(/[^0-9.-]/g, ''))
        const nb = parseFloat(String(bv).replace(/[^0-9.-]/g, ''))
        const bothNum = !Number.isNaN(na) && !Number.isNaN(nb)
        const cmp = bothNum ? na - nb : String(av).localeCompare(String(bv))
        return sortDir === 'asc' ? cmp : -cmp
      })
    }
    return list
  }, [searchable, query, sortBy, sortDir, columns])

  const groups = useMemo(() => {
    if (!groupBy || !columns.includes(groupBy)) return null
    const map = new Map<string, any[]>()
    for (const r of filtered as any[]) {
      const k = r[groupBy] || 'Unspecified'
      if (!map.has(k)) map.set(k, [])
      map.get(k)!.push(r)
    }
    return Array.from(map.entries()).map(([key, list]) => ({ key, list }))
  }, [filtered, groupBy, columns])

  const numericColumns = useMemo(() => {
    const nums = new Set<string>()
    rows.slice(0, 20).forEach(r => {
      Object.entries(r).forEach(([k, v]) => {
        if (k.startsWith('__')) return
        const num = parseFloat(String(v).replace(/[^0-9.-]/g, ''))
        if (!Number.isNaN(num) && String(v).trim() !== '') nums.add(k)
      })
    })
    return Array.from(nums)
  }, [rows])

  const chartData = useMemo(() => {
    if (!groupBy || !numericColumns.length) return [] as {name:string,value:number}[]
    const firstMetric = numericColumns[0]
    const map = new Map<string, number>()

    ;(filtered as any[]).forEach(r => {
      const g = r[groupBy] || 'Unspecified'
      const val = parseFloat(String(r[firstMetric]).replace(/[^0-9.-]/g, '')) || 0
      map.set(g, (map.get(g) || 0) + val)
    })
    return Array.from(map.entries()).map(([name, value]) => ({ name, value }))
  }, [filtered, groupBy, numericColumns])

  async function handleLoad() {
    if (!csvUrl) return
    setLoading(true); setError('')
    try {
      const prepared = toCsvUrl(csvUrl.trim())
      let text = await fetchCSV(prepared)
      // If HTML came back (edit page), try gviz CSV fallback
      if (/<!DOCTYPE|<html/i.test(text)) {
        const idMatch = csvUrl.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/)
        const sid = idMatch ? idMatch[1] : null
        if (sid) {
          const alt = `https://docs.google.com/spreadsheets/d/${sid}/gviz/tq?tqx=out:csv`
          const maybe = await fetchCSV(alt)
          if (maybe && maybe.length > 0 && !/<!DOCTYPE|<html/i.test(maybe)) text = maybe
        }
      }
      setRawCSV(text)
    } catch (e: any) {
      setError(e.message || 'Failed to load')
    } finally {
      setLoading(false)
    }
  }

  function Stat({ label, value }: {label: string; value: React.ReactNode}) {
    return (
      <div className="card"><div className="content">
        <div className="muted">{label}</div>
        <div style={{ fontSize: 22, fontWeight: 600 }}>{value}</div>
      </div></div>
    )
  }

  function Header() {
    return (
      <div className="container" style={{ paddingTop: 24 }}>
        <div className="row">
          <div>
            <h1 style={{ margin: 0, fontSize: 28, fontWeight: 700 }}>Sheets to App</h1>
            <div className="muted">Paste a Google Sheets link (edit or CSV). We auto-convert to CSV for you.</div>
          </div>
          <div className="toolbar">
            <button className="btn" onClick={() => downloadCSV('filtered.csv', filtered as any)}>
              <Download size={16}/> Export CSV
            </button>
          </div>
        </div>

        <div className="row cols-2" style={{ marginTop: 12 }}>
          <div className="toolbar">
            <input className="input" placeholder="Paste Google Sheets link" value={csvUrl} onChange={e => setCsvUrl(e.target.value)} />
            <button className="btn" onClick={handleLoad} disabled={loading}>
              {loading ? 'Loading…' : <><RefreshCw size={16}/> Load</>}
            </button>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <div className="tabs">
              <button className={`tab ${view==='cards'?'active':''}`} onClick={()=>setView('cards')}>Cards</button>
              <button className={`tab ${view==='table'?'active':''}`} onClick={()=>setView('table')}>Table</button>
              <button className={`tab ${view==='charts'?'active':''}`} onClick={()=>setView('charts')}>Charts</button>
            </div>
          </div>
        </div>

        <div className="row" style={{ marginTop: 12 }}>
          <div className="toolbar" style={{ gap: 8 }}>
            <div style={{ position: 'relative', width: '100%' }}>
              <Search size={16} style={{ position: 'absolute', left: 10, top: 10, opacity: .6 }}/>
              <input className="input" style={{ paddingLeft: 32 }} value={query} onChange={e => setQuery(e.target.value)} placeholder="Search everything" />
            </div>
            <select className="select" value={groupBy} onChange={e=>setGroupBy(e.target.value)}>
              <option value="">No grouping</option>
              {columns.map(c => <option key={c} value={c}>{c || 'Unnamed column'}</option>)}
            </select>
            <select className="select" value={sortBy} onChange={e=>setSortBy(e.target.value)}>
              <option value="">No sort</option>
              {columns.map(c => <option key={c} value={c}>{c || 'Unnamed column'}</option>)}
            </select>
            <select className="select" value={sortDir} onChange={e=>setSortDir(e.target.value as any)}>
              <option value="asc">Asc</option>
              <option value="desc">Desc</option>
            </select>
          </div>
        </div>

        {error && <div style={{ color: '#dc2626', marginTop: 8, fontSize: 14 }}>{error}</div>}
      </div>
    )
  }

  function Summary() {
    const total = (filtered as any[]).length
    const groupsCount = groupBy && groups ? groups.length : 0
    return (
      <div className="container">
        <div className="grid cols-3">
          <Stat label="Rows" value={total} />
          <Stat label="Columns" value={columns.length} />
          <Stat label={groupBy ? `Groups by ${groupBy}` : 'Groups'} value={groupsCount || '-'} />
        </div>
      </div>
    )
  }

  function DataCard({ row }: {row: Record<string,string>}) {
    const titleKey = ['Title', 'Name', 'Project', 'Item'].find(k => (row as any)[k])
    const subtitleKey = ['Owner', 'Category', 'Type', 'Status'].find(k => (row as any)[k])
    const dateKey = ['Date', 'Created', 'Updated'].find(k => (row as any)[k])
    const budgetKey = ['Budget', 'Amount', 'Value', 'Cost'].find(k => (row as any)[k])

    return (
      <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
        <div className="card"><div className="content">
          <div style={{ display:'flex', justifyContent:'space-between', gap:12 }}>
            <div>
              <div style={{ fontWeight: 600 }}>{titleKey ? (row as any)[titleKey] : Object.values(row)[0]}</div>
              {subtitleKey && <div className="muted">{(row as any)[subtitleKey]}</div>}
            </div>
            {(row as any).Status && <span className="badge">{(row as any).Status}</span>}
          </div>
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:8, fontSize:14, marginTop:8 }}>
            {dateKey && <div><span className="muted">Date: </span>{(row as any)[dateKey]}</div>}
            {budgetKey && <div><span className="muted">Budget: </span>{(row as any)[budgetKey]}</div>}
          </div>
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:8, fontSize:12, marginTop:8 }}>
            {Object.entries(row).filter(([k]) => !['__search', titleKey, subtitleKey, dateKey, budgetKey].includes(k as any)).slice(0, 6).map(([k, v]) => (
              <div key={k}><span className="muted">{k}: </span>{String(v)}</div>
            ))}
          </div>
        </div></div>
      </motion.div>
    )
  }

  function CardsView() {
    if (groupBy && groups) {
      return (
        <div className="container" style={{ paddingTop: 8 }}>
          {(groups || []).map((g: any) => (
            <div key={g.key} style={{ marginBottom: 16 }}>
              <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom: 8 }}>
                <h3 style={{ margin: 0 }}>{g.key}</h3>
                <span className="badge">{g.list.length}</span>
              </div>
              <div className="grid cols-3">
                {g.list.map((r: any, idx: number) => <DataCard key={idx} row={r} />)}
              </div>
            </div>
          ))}
        </div>
      )
    }
    return (
      <div className="container" style={{ paddingTop: 8 }}>
        <div className="grid cols-3">
          {(filtered as any[]).map((r, idx) => <DataCard key={idx} row={r as any} />)}
        </div>
      </div>
    )
  }

  function TableView() {
    return (
      <div className="container">
        <div className="card"><div className="content" style={{ overflowX:'auto' }}>
          <table>
            <thead>
              <tr>
                {columns.map(c => <th key={c}>{c || 'Column'}</th>)}
              </tr>
            </thead>
            <tbody>
              {(filtered as any[]).map((r, idx) => (
                <tr key={idx}>
                  {columns.map(c => <td key={c}>{String((r as any)[c] ?? '')}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div></div>
      </div>
    )
  }

  function ChartsView() {
    return (
      <div className="container" style={{ display:'grid', gap:16 }}>
        {(!groupBy || !numericColumns.length) && (
          <div className="muted">Pick a Group by field and make sure there is at least one numeric column to chart.</div>
        )}
        {!!chartData.length && (
          <div className="card"><div className="content">
            <div className="muted" style={{ marginBottom: 8 }}>Sum of {numericColumns[0]} by {groupBy}</div>
            <div style={{ height: 280 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" />
                  <YAxis />
                  <Tooltip />
                  <Bar dataKey="value" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div></div>
        )}
        {!!chartData.length && (
          <div className="card"><div className="content">
            <div className="muted" style={{ marginBottom: 8 }}>Trend of {numericColumns[0]} by {groupBy}</div>
            <div style={{ height: 280 }}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" />
                  <YAxis />
                  <Tooltip />
                  <Line type="monotone" dataKey="value" />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div></div>
        )}
      </div>
    )
  }

  return (
    <div>
      <Header />
      <div style={{ marginTop: 8, marginBottom: 12 }}><Summary /></div>
      {view === 'cards' && <CardsView />}
      {view === 'table' && <TableView />}
      {view === 'charts' && <ChartsView />}
    </div>
  )
}
