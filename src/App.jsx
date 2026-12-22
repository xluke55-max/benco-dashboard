import React, { useState, useEffect, useRef } from 'react';
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import { doc, getDoc, setDoc, deleteDoc } from 'firebase/firestore';
import { db, onAuthChange, signInAnon } from './firebase';
import { uploadToCloudinary, cloudinaryPdfPageUrl } from './cloudinary';
import { Plus, Building2, FileText, Trash2, Edit2, Save, X, Printer, Upload, ArrowLeft, Eye, Copy, RefreshCw, Cloud, Settings, FolderOpen } from 'lucide-react';

// Storage uses browser localStorage
const storage = {
  async get(key) {
    try {
      const encKey = encodeURIComponent(key);
      const d = await getDoc(doc(db, 'kv', encKey));
      return d.exists() ? d.data().value : null;
    } catch (e) { console.error('Storage get error:', e); return null; }
  },
  async set(key, value) {
    try {
      const encKey = encodeURIComponent(key);
      await setDoc(doc(db, 'kv', encKey), { value });
      return true;
    } catch (e) { console.error('Storage set error:', e); return false; }
  },
  async delete(key) {
    try {
      const encKey = encodeURIComponent(key);
      await deleteDoc(doc(db, 'kv', encKey));
      return true;
    } catch (e) { return false; }
  },
};

async function compressImage(file, maxWidth = 800, quality = 0.6) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new window.Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let { width, height } = img;
        if (width > maxWidth) { height = (maxWidth / width) * height; width = maxWidth; }
        canvas.width = width; canvas.height = height;
        const ctx = canvas.getContext('2d'); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, width, height); ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

const US_STATES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California',
  CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', FL: 'Florida', GA: 'Georgia',
  HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri',
  MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey',
  NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio',
  OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina',
  SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont',
  VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
  DC: 'District of Columbia',
};

function buildAddress(streetAddress, city, stateCode, zipCode) {
  const parts = [];
  if (streetAddress) parts.push(streetAddress);
  if (city) parts.push(city);
  let last = '';
  if (stateCode) last += stateCode;
  if (zipCode) last += (last ? ' ' : '') + zipCode;
  if (last) parts.push(last);
  return parts.join(', ');
}

async function geocodeCityState(city, stateCode) {
  if (!city) throw new Error('City is required');
  const stateName = US_STATES[stateCode] || '';
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=10&language=en&format=json&country=US`;
  let res;
  try { res = await fetch(url); }
  catch { throw new Error('Network error reaching weather service. Check your internet connection.'); }
  if (!res.ok) throw new Error(`Weather service returned ${res.status}`);
  const data = await res.json();
  if (!data.results || data.results.length === 0) throw new Error(`"${city}" not found. Check the spelling.`);
  const usResults = data.results.filter(r => r.country_code === 'US' || r.country === 'United States');
  const pool = usResults.length > 0 ? usResults : data.results;
  if (stateName) {
    const stateMatch = pool.find(r => r.admin1 && r.admin1.toLowerCase() === stateName.toLowerCase());
    if (stateMatch) return { lat: stateMatch.latitude, lng: stateMatch.longitude };
  }
  return { lat: pool[0].latitude, lng: pool[0].longitude };
}

async function fetchWeatherForRange(lat, lng, startDate, endDate) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&hourly=temperature_2m,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,wind_speed_10m_max,precipitation_sum&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=auto&start_date=${startDate}&end_date=${endDate}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error('Weather fetch failed');
  const d = await res.json();
  const hourly = {};
  d.hourly.time.forEach((t, i) => {
    const day = t.split('T')[0];
    if (!hourly[day]) hourly[day] = { t: [], w: [] };
    hourly[day].t.push(d.hourly.temperature_2m[i]);
    hourly[day].w.push(d.hourly.wind_speed_10m[i]);
  });
  const avg = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0;
  return d.daily.time.map((date, i) => {
    const h = hourly[date] || { t: [], w: [] };
    return {
      date,
      tempMax: Math.round(d.daily.temperature_2m_max[i]),
      tempAvg: Math.round(avg(h.t) * 10) / 10,
      tempMin: Math.round(d.daily.temperature_2m_min[i]),
      windMax: Math.round(d.daily.wind_speed_10m_max[i]),
      windAvg: Math.round(avg(h.w) * 10) / 10,
      windMin: h.w.length ? Math.round(Math.min(...h.w)) : 0,
      precip: Math.round(d.daily.precipitation_sum[i] * 100) / 100,
    };
  });
}

const fmt = (d) => { if (!d) return ''; return new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); };
const fmtShort = (d) => { if (!d) return ''; const date = new Date(d + 'T00:00:00'); return `${date.getMonth() + 1}/${date.getDate()}/${String(date.getFullYear()).slice(-2)}`; };
const dayLetter = (d) => ['Su', 'M', 'T', 'W', 'Th', 'F', 'Sa'][new Date(d + 'T00:00:00').getDay()];
const dayNum = (d) => new Date(d + 'T00:00:00').getDate();
const monthName = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'long' });

const DEFAULT_LONG_LEAD = [
  { item: 'Electrical Gear', orderDate: 'N/A', installDate: '', notes: '' },
  { item: 'HVAC Units', orderDate: 'N/A', installDate: '', notes: '' },
  { item: 'Trusses', orderDate: 'N/A', installDate: '', notes: '' },
];
const DEFAULT_MILESTONES = [
  { milestone: 'Pre-Con', baseline: '', current: '', notes: '' },
  { milestone: 'Construction Start', baseline: '', current: '', notes: '' },
  { milestone: 'Slab Pour', baseline: '', current: '', notes: '' },
  { milestone: 'Building Dry-In', baseline: '', current: '', notes: '' },
  { milestone: 'Building Rough-In', baseline: '', current: '', notes: '' },
  { milestone: 'Lot Paving Complete', baseline: '', current: '', notes: '' },
  { milestone: 'Equipment Delivery', baseline: '', current: '', notes: '' },
  { milestone: 'Equipment Rough-In', baseline: '', current: '', notes: '' },
  { milestone: 'Equipment Install Complete', baseline: '', current: '', notes: '' },
  { milestone: 'Controls Video Call', baseline: '', current: '', notes: '' },
  { milestone: 'GC Punch Walk', baseline: '', current: '', notes: '' },
  { milestone: 'Controls', baseline: '', current: '', notes: '' },
  { milestone: 'Ops Walk', baseline: '', current: '', notes: '' },
  { milestone: 'Certificate of Occupancy', baseline: '', current: '', notes: '' },
  { milestone: 'Opening', baseline: '', current: '', notes: '' },
];
const DEFAULT_UTILITIES = [
  { utility: 'Power', baseline: '', current: '', notes: '' },
  { utility: 'Water', baseline: '', current: '', notes: '' },
  { utility: 'Gas', baseline: '', current: '', notes: '' },
  { utility: 'Internet', baseline: '', current: '', notes: '' },
];
const INSPECTION_STATUS_OPTIONS = ['Not Scheduled', 'Scheduled', 'Passed', 'Failed'];
const DEFAULT_FINAL_INSPECTIONS = [
  { inspection: 'Final Electrical', expected: '', current: '', status: 'Not Scheduled', notes: '' },
  { inspection: 'Final Plumbing', expected: '', current: '', status: 'Not Scheduled', notes: '' },
  { inspection: 'Final Mechanical', expected: '', current: '', status: 'Not Scheduled', notes: '' },
  { inspection: 'Final Building', expected: '', current: '', status: 'Not Scheduled', notes: '' },
  { inspection: 'Final Fire', expected: '', current: '', status: 'Not Scheduled', notes: '' },
  { inspection: 'Final Life Safety', expected: '', current: '', status: 'Not Scheduled', notes: '' },
  { inspection: 'Final Site', expected: '', current: '', status: 'Not Scheduled', notes: '' },
  { inspection: 'Health Department', expected: '', current: '', status: 'Not Scheduled', notes: '' },
];

function inspectionStatusBadge(status) {
  const colors = {
    'Passed': { bg: '#dcfce7', fg: '#166534' },
    'Failed': { bg: '#fee2e2', fg: '#991b1b' },
    'Scheduled': { bg: '#dbeafe', fg: '#1e40af' },
    'Not Scheduled': { bg: '#f1f5f9', fg: '#475569' },
  };
  const c = colors[status] || { bg: 'transparent', fg: '#1a1a1a' };
  return { style: { background: c.bg, color: c.fg, padding: '2px 8px', borderRadius: '3px', fontWeight: 600, fontSize: '10px', display: 'inline-block' }, text: status || 'Not Scheduled' };
}

function AuthGate({ children }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const unsub = onAuthChange(async (u) => {
      if (!u) {
        try { await signInAnon(); } catch (e) { console.error('Anonymous sign-in failed:', e); }
      } else {
        setReady(true);
      }
    });
    return unsub;
  }, []);
  if (!ready) return <div className="min-h-screen bg-slate-50 flex items-center justify-center text-slate-500">Loading…</div>;
  return children;
}

function AppInner() {
  const [view, setView] = useState('loading');
  const [projects, setProjects] = useState([]);
  const [activeProjectId, setActiveProjectId] = useState(null);
  const [activeProject, setActiveProject] = useState(null);
  const [activeReport, setActiveReport] = useState(null);

  useEffect(() => { loadProjects(); }, []);

  async function loadProjects() {
    const idx = await storage.get('projects-index') || [];
    setProjects(idx);
    setView('home');
  }

  async function loadProject(id) {
    const p = await storage.get(`project:${id}`);
    if (p) {
      if (!p.utilities) p.utilities = [...DEFAULT_UTILITIES];
      if (!p.finalInspections) p.finalInspections = [...DEFAULT_FINAL_INSPECTIONS];
      setActiveProject(p);
      setActiveProjectId(id);
      setView('project');
    }
  }

  async function saveProject(project) {
    await storage.set(`project:${project.id}`, project);
    const idx = projects.filter(p => p.id !== project.id);
    idx.push({ id: project.id, name: project.name, customerName: project.customerName, address: project.address });
    await storage.set('projects-index', idx);
    setProjects(idx);
    setActiveProject(project);
  }

  async function deleteProject(id) {
    await storage.delete(`project:${id}`);
    const reports = await storage.get(`reports-idx:${id}`) || [];
    for (const r of reports) await storage.delete(`report:${id}:${r.id}`);
    await storage.delete(`reports-idx:${id}`);
    const newIdx = projects.filter(p => p.id !== id);
    await storage.set('projects-index', newIdx);
    setProjects(newIdx);
    if (activeProjectId === id) { setActiveProject(null); setActiveProjectId(null); setView('home'); }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <PrintStyles />
      <Header view={view} onHome={() => { setView('home'); setActiveProject(null); setActiveReport(null); }} />
      <div className={`max-w-6xl mx-auto px-4 py-6 ${view === 'view-report' ? '' : 'no-print'}`}>
        {view === 'loading' && <div className="text-center py-20 text-slate-500">Loading…</div>}
        {view === 'home' && <Home projects={projects} onOpen={loadProject} onNew={() => { setActiveProject(null); setView('new-project'); }} onDelete={deleteProject} />}
        {view === 'new-project' && <ProjectEditor project={null} onSave={async (p) => { await saveProject(p); setActiveProjectId(p.id); setView('project'); }} onCancel={() => setView('home')} />}
        {view === 'edit-project' && activeProject && <ProjectEditor project={activeProject} onSave={async (p) => { await saveProject(p); setView('project'); }} onCancel={() => setView('project')} />}
        {view === 'project' && activeProject && <ProjectDashboard project={activeProject} onEdit={() => setView('edit-project')} onNewReport={(r) => { setActiveReport(r); setView('new-report'); }} onViewReport={(r) => { setActiveReport(r); setView('view-report'); }} onEditReport={(r) => { setActiveReport(r); setView('new-report'); }} />}
        {view === 'new-report' && activeProject && (
          <ReportEditor project={activeProject} existing={activeReport} onSave={async (report) => {
            try {
              // Write the full report document FIRST so a failure here never leaves an orphan index entry.
              const ok = await storage.set(`report:${activeProject.id}:${report.id}`, report);
              if (!ok) throw new Error('Report write returned false');
              const idx = await storage.get(`reports-idx:${activeProject.id}`) || [];
              const filtered = idx.filter(r => r.id !== report.id);
              filtered.push({ id: report.id, weekStart: report.weekStart, weekEnd: report.weekEnd, reportDate: report.reportDate });
              filtered.sort((a, b) => b.weekEnd.localeCompare(a.weekEnd));
              await storage.set(`reports-idx:${activeProject.id}`, filtered);
              setActiveReport(report); setView('view-report');
            } catch (e) {
              const msg = (e && e.message) || String(e);
              const sizeNote = /size|too large|exceeded|maximum|1 ?MB|1048576/i.test(msg) ? '\n\nThe report exceeded Firestore\'s 1MB document size cap — try removing some photos or schedule images and saving again.' : '';
              alert('Save failed: ' + msg + sizeNote);
              console.error('Report save failed:', e);
            }
          }} onCancel={() => setView('project')} />
        )}
        {view === 'view-report' && activeProject && activeReport && <ReportPreview project={activeProject} report={activeReport} onBack={() => setView('project')} onEdit={() => setView('new-report')} />}
      </div>
    </div>
  );
}

function PrintStyles() {
  return (
    <style>{`
      @media print {
        .no-print { display: none !important; }
        body, html { background: white !important; margin: 0; padding: 0; }
        .print-area { padding: 0 !important; max-width: 100% !important; }
        .page-break { page-break-before: always; }
        .avoid-break { page-break-inside: avoid; }
      }
      .printable-report { font-family: Calibri, Arial, sans-serif; color: #1a1a1a; } .printable-report ul { list-style-type: disc !important; padding-left: 1.5rem !important; margin-left: 0 !important; } .printable-report ul li { display: list-item !important; list-style-position: outside !important; margin-bottom: 2px; } .printable-report ol { list-style-type: decimal !important; padding-left: 1.5rem !important; margin-left: 0 !important; } .printable-report ol li { display: list-item !important; list-style-position: outside !important; margin-bottom: 2px; }
    `}</style>
  );
}

function Header({ view, onHome }) {
  const [bencoLogo, setBencoLogo] = useState(null);
  const fileInputRef = useRef(null);
  useEffect(() => { storage.get('benco-logo').then(setBencoLogo); }, []);

  async function handleLogoUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImage(file, 500, 0.92);
      await storage.set('benco-logo', compressed);
      setBencoLogo(compressed);
    } catch { alert('Failed to upload logo'); }
    e.target.value = '';
  }

  return (
    <div className="no-print">
      <div className="h-1 bg-orange-600"></div>
      <div className="bg-slate-800 shadow-sm">
        <div className="max-w-6xl mx-auto px-4 py-2.5 flex items-center justify-between">
          <button onClick={onHome} className="flex items-center gap-3 text-left">
            <div className="leading-none bg-white rounded px-2 py-1.5 shadow flex items-center justify-center" style={{ minHeight: '44px' }}>
              {bencoLogo ? <img src={bencoLogo} alt="Benco" className="h-8 w-auto" /> : (
                <div>
                  <div className="font-extrabold text-xl tracking-tight"><span className="text-orange-600">BEN</span><span className="text-slate-800">CO</span></div>
                  <div className="text-[8px] text-slate-700 tracking-[0.25em] font-bold mt-0.5">COMMERCIAL</div>
                </div>
              )}
            </div>
            <div className="text-white">
              <div className="text-sm font-semibold leading-tight">Weekly Report Dashboard</div>
              <div className="text-[10px] text-slate-300 leading-tight">Project Update System</div>
            </div>
          </button>
          <div className="flex items-center gap-2">
            {!bencoLogo ? (
              <button onClick={(e) => { e.stopPropagation(); fileInputRef.current?.click(); }} className="bg-orange-600 hover:bg-orange-700 text-white px-3 py-1.5 rounded text-sm font-medium flex items-center gap-1.5 shadow-sm">
                <Upload size={14} /> Upload Benco Logo
              </button>
            ) : (
              <button onClick={(e) => { e.stopPropagation(); fileInputRef.current?.click(); }} title="Replace Benco logo" className="text-slate-300 hover:text-white p-1.5 hover:bg-slate-700 rounded">
                <Upload size={14} />
              </button>
            )}
            <input ref={fileInputRef} type="file" accept="image/*" onChange={handleLogoUpload} className="hidden" />
            {view !== 'home' && view !== 'loading' && (
              <button onClick={onHome} className="text-sm text-slate-200 hover:text-white flex items-center gap-1.5 bg-slate-700 hover:bg-slate-600 px-3 py-1.5 rounded">
                <ArrowLeft size={14} /> All Projects
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Home({ projects, onOpen, onNew, onDelete }) {
  return (
    <div>
      <div className="flex items-center justify-between mb-6 pb-3 border-b-2 border-orange-600">
        <div>
          <h1 className="text-2xl font-bold text-slate-800">Projects</h1>
          <p className="text-sm text-slate-500">Select a project or create a new one</p>
        </div>
        <button onClick={onNew} className="bg-orange-600 hover:bg-orange-700 text-white px-4 py-2 rounded-md flex items-center gap-2 font-medium shadow-sm">
          <Plus size={18} /> New Project
        </button>
      </div>
      {projects.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center">
          <Building2 className="mx-auto text-slate-300 mb-3" size={48} />
          <h3 className="font-semibold text-slate-700 mb-1">No projects yet</h3>
          <p className="text-sm text-slate-500 mb-4">Create your first project to start generating weekly reports</p>
          <button onClick={onNew} className="bg-orange-600 hover:bg-orange-700 text-white px-4 py-2 rounded-md font-medium">Create Project</button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {projects.map(p => (
            <div key={p.id} className="bg-white border border-slate-200 border-l-4 border-l-slate-800 rounded-lg p-4 hover:border-l-orange-600 hover:shadow-md transition-all">
              <button onClick={() => onOpen(p.id)} className="text-left w-full">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-md bg-slate-800 text-white flex items-center justify-center flex-shrink-0"><Building2 size={20} /></div>
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold text-slate-800 truncate">{p.name}</div>
                    {p.customerName && <div className="text-xs text-orange-700 font-medium">{p.customerName}</div>}
                    {p.address && <div className="text-xs text-slate-500 truncate mt-0.5">{p.address}</div>}
                  </div>
                </div>
              </button>
              <div className="flex justify-end gap-2 mt-3 pt-3 border-t border-slate-100">
                <button onClick={() => onOpen(p.id)} className="text-xs text-slate-700 hover:text-orange-600 flex items-center gap-1 font-medium"><FolderOpen size={12} /> Open</button>
                <button onClick={() => { if (confirm(`Delete project "${p.name}" and all its reports?`)) onDelete(p.id); }} className="text-xs text-slate-500 hover:text-red-600 flex items-center gap-1"><Trash2 size={12} /> Delete</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Section({ title, subtitle, children }) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg p-5 mb-4 shadow-sm">
      <div className="mb-3 pb-2 border-b-2 border-orange-600">
        <h2 className="font-bold text-slate-800">{title}</h2>
        {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
      </div>
      <div className="space-y-3 pt-1">{children}</div>
    </div>
  );
}

function Field({ label, children }) {
  return <div><label className="block text-xs font-medium text-slate-700 mb-1">{label}</label>{children}</div>;
}

function ProjectEditor({ project, onSave, onCancel }) {
  const isNew = !project;
  const [data, setData] = useState(project ? {
    ...project,
    streetAddress: project.streetAddress || '',
    city: project.city || '',
    stateCode: project.stateCode || '',
    zipCode: project.zipCode || '',
    utilities: (project.utilities && project.utilities.length > 0) ? project.utilities : [...DEFAULT_UTILITIES], milestones: (project.milestones && project.milestones.length > 0) ? project.milestones : [...DEFAULT_MILESTONES], longLeadItems: (project.longLeadItems && project.longLeadItems.length > 0) ? project.longLeadItems : [...DEFAULT_LONG_LEAD], finalInspections: (project.finalInspections && project.finalInspections.length > 0) ? project.finalInspections : [...DEFAULT_FINAL_INSPECTIONS],
  } : {
    id: 'p_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
    name: '', customerName: '',
    streetAddress: '', city: '', stateCode: '', zipCode: '', address: '',
    projectManager: '', superintendent: '',
    customerLogo: null, lat: null, lng: null,
    longLeadItems: [...DEFAULT_LONG_LEAD],
    milestones: [...DEFAULT_MILESTONES],
    utilities: [...DEFAULT_UTILITIES],
    finalInspections: [...DEFAULT_FINAL_INSPECTIONS],
  });
  const [geocoding, setGeocoding] = useState(false);
  const [geoMsg, setGeoMsg] = useState('');

  function updateAddress(updates) {
    const next = { ...data, ...updates, lat: null, lng: null };
    next.address = buildAddress(next.streetAddress, next.city, next.stateCode, next.zipCode);
    setData(next);
    setGeoMsg('');
  }

  async function handleLogo(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImage(file, 600, 0.85);
      setData({ ...data, customerLogo: compressed });
    } catch { alert('Failed to load image'); }
  }

  async function geocode() {
    if (!data.city) { setGeoMsg('✗ Please enter a city.'); return; }
    if (!data.stateCode) { setGeoMsg('✗ Please select a state.'); return; }
    setGeocoding(true); setGeoMsg('');
    try {
      const { lat, lng } = await geocodeCityState(data.city, data.stateCode);
      setData({ ...data, lat, lng, address: buildAddress(data.streetAddress, data.city, data.stateCode, data.zipCode) });
      setGeoMsg('✓ Location verified — weather will auto-fetch for reports');
    } catch (e) {
      setGeoMsg(`✗ ${e.message || 'Could not verify location'}`);
    } finally { setGeocoding(false); }
  }

  function updateLLI(i, f, v) { const a = [...data.longLeadItems]; a[i] = { ...a[i], [f]: v }; setData({ ...data, longLeadItems: a }); }
  function updateMS(i, f, v) { const a = [...data.milestones]; a[i] = { ...a[i], [f]: v }; setData({ ...data, milestones: a }); }
  function updateUtil(i, f, v) { const a = [...data.utilities]; a[i] = { ...a[i], [f]: v }; setData({ ...data, utilities: a }); }
  function updateFI(i, f, v) { const a = [...(data.finalInspections || DEFAULT_FINAL_INSPECTIONS)]; a[i] = { ...a[i], [f]: v }; setData({ ...data, finalInspections: a }); }

  function save() {
    if (!data.name.trim()) return alert('Project name required');
    if (!data.city.trim() || !data.stateCode) return alert('City and State required');
    data.address = buildAddress(data.streetAddress, data.city, data.stateCode, data.zipCode);
    onSave(data);
  }

  return (
    <div className="max-w-3xl mx-auto">
      <div className="flex items-center justify-between mb-5">
        <h1 className="text-2xl font-bold text-slate-900">{isNew ? 'New Project' : 'Edit Project'}</h1>
        <div className="flex gap-2">
          <button onClick={onCancel} className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-md text-sm">Cancel</button>
          <button onClick={save} className="bg-orange-600 hover:bg-orange-700 text-white px-4 py-2 rounded-md flex items-center gap-2 text-sm font-medium"><Save size={16} /> Save Project</button>
        </div>
      </div>

      <Section title="Project Details">
        <Field label="Project Name *"><input value={data.name} onChange={e => setData({ ...data, name: e.target.value })} placeholder="e.g., Links Cape Coral" className="input" /></Field>
        <Field label="Customer Name"><input value={data.customerName} onChange={e => setData({ ...data, customerName: e.target.value })} placeholder="e.g., Links Car Wash" className="input" /></Field>
        <Field label="Street Address"><input value={data.streetAddress} onChange={e => updateAddress({ streetAddress: e.target.value })} placeholder="e.g., 2396 Surfside Blvd" className="input" /></Field>
        <div className="grid grid-cols-12 gap-3">
          <div className="col-span-6"><Field label="City *"><input value={data.city} onChange={e => updateAddress({ city: e.target.value })} placeholder="e.g., Cape Coral" className="input" /></Field></div>
          <div className="col-span-3"><Field label="State *">
            <select value={data.stateCode} onChange={e => updateAddress({ stateCode: e.target.value })} className="input">
              <option value="">--</option>
              {Object.keys(US_STATES).sort().map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </Field></div>
          <div className="col-span-3"><Field label="ZIP Code"><input value={data.zipCode} onChange={e => updateAddress({ zipCode: e.target.value })} placeholder="33991" className="input" /></Field></div>
        </div>
        <div>
          <div className="flex flex-wrap gap-2 items-center">
            <button onClick={geocode} disabled={!data.city || !data.stateCode || geocoding} className="px-3 py-2 bg-slate-700 hover:bg-slate-800 disabled:bg-slate-300 text-white rounded-md text-sm flex items-center gap-1">
              {geocoding ? <RefreshCw size={14} className="animate-spin" /> : <Cloud size={14} />}
              {geocoding ? 'Verifying…' : 'Verify Location for Weather'}
            </button>
            <span className="text-xs text-slate-500">Optional — only needed for weather auto-fetch.</span>
          </div>
          {geoMsg && geoMsg.startsWith('✓') && <p className="text-xs mt-1 text-green-700">{geoMsg}</p>}
          {geoMsg && !geoMsg.startsWith('✓') && (
            <div className="text-xs mt-2 p-2 bg-amber-50 border border-amber-200 rounded">
              <p className="text-amber-800">{geoMsg}</p>
              <p className="text-slate-600 mt-1">No problem — you can save the project and enter weather manually each week.</p>
            </div>
          )}
          {data.lat && !geoMsg && <p className="text-xs text-green-700 mt-1">✓ Location verified — weather auto-fetch enabled</p>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Lead Project Manager"><input value={data.projectManager} onChange={e => setData({ ...data, projectManager: e.target.value })} className="input" /></Field>
          <Field label="Superintendent"><input value={data.superintendent} onChange={e => setData({ ...data, superintendent: e.target.value })} className="input" /></Field>
        </div>
      </Section>

      <Section title="Customer Logo">
        <div className="flex items-center gap-4">
          {data.customerLogo ? <img src={data.customerLogo} alt="logo" className="h-16 w-auto bg-white border border-slate-200 rounded p-1" /> : <div className="h-16 w-32 bg-slate-100 border border-dashed border-slate-300 rounded flex items-center justify-center text-xs text-slate-400">No logo</div>}
          <label className="cursor-pointer bg-slate-100 hover:bg-slate-200 px-3 py-2 rounded-md text-sm flex items-center gap-2">
            <Upload size={14} /> {data.customerLogo ? 'Replace' : 'Upload'} Logo
            <input type="file" accept="image/*" onChange={handleLogo} className="hidden" />
          </label>
          {data.customerLogo && <button onClick={() => setData({ ...data, customerLogo: null })} className="text-xs text-red-600 hover:text-red-700">Remove</button>}
        </div>
      </Section>

      <Section title="Owner Critical Dates" subtitle="Project milestone schedule — appears on Page 1 of every report">
        <table className="w-full text-sm">
          <thead className="bg-slate-100 text-slate-700"><tr><th className="text-left p-2">Milestone</th><th className="text-left p-2 w-32">Baseline</th><th className="text-left p-2 w-32">Current</th><th className="text-left p-2">Notes</th><th className="w-8"></th></tr></thead>
          <tbody>
            {data.milestones.map((m, i) => (
              <tr key={i} className="border-b border-slate-100">
                <td className="p-1"><input value={m.milestone} onChange={e => updateMS(i, 'milestone', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><input type="date" value={m.baseline} onChange={e => updateMS(i, 'baseline', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><input type="date" value={m.current} onChange={e => updateMS(i, 'current', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><input value={m.notes} onChange={e => updateMS(i, 'notes', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><button onClick={() => setData({ ...data, milestones: data.milestones.filter((_, x) => x !== i) })} className="text-slate-400 hover:text-red-600"><X size={14} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <button onClick={() => setData({ ...data, milestones: [...data.milestones, { milestone: '', baseline: '', current: '', notes: '' }] })} className="mt-2 text-sm text-orange-600 hover:text-orange-700 flex items-center gap-1"><Plus size={14} /> Add Milestone</button>
      </Section>

      <Section title="Long Lead Items" subtitle="Carries over to every report — update statuses weekly">
        <table className="w-full text-sm">
          <thead className="bg-slate-100 text-slate-700"><tr><th className="text-left p-2">Item</th><th className="text-left p-2 w-32">Order Date</th><th className="text-left p-2 w-36">Install Date</th><th className="text-left p-2">Notes</th><th className="w-8"></th></tr></thead>
          <tbody>
            {data.longLeadItems.map((it, i) => (
              <tr key={i} className="border-b border-slate-100">
                <td className="p-1"><input value={it.item} onChange={e => updateLLI(i, 'item', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><input value={it.orderDate} onChange={e => updateLLI(i, 'orderDate', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><input value={it.installDate} onChange={e => updateLLI(i, 'installDate', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><input value={it.notes} onChange={e => updateLLI(i, 'notes', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><button onClick={() => setData({ ...data, longLeadItems: data.longLeadItems.filter((_, x) => x !== i) })} className="text-slate-400 hover:text-red-600"><X size={14} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <button onClick={() => setData({ ...data, longLeadItems: [...data.longLeadItems, { item: '', orderDate: 'N/A', installDate: '', notes: '' }] })} className="mt-2 text-sm text-orange-600 hover:text-orange-700 flex items-center gap-1"><Plus size={14} /> Add Item</button>
      </Section>

      <Section title="Utilities" subtitle="Power, water, gas, internet status — carries over to every report">
        <table className="w-full text-sm">
          <thead className="bg-slate-100 text-slate-700"><tr><th className="text-left p-2">Utility</th><th className="text-left p-2 w-32">Baseline</th><th className="text-left p-2 w-32">Current</th><th className="text-left p-2">Notes</th><th className="w-8"></th></tr></thead>
          <tbody>
            {data.utilities.map((u, i) => (
              <tr key={i} className="border-b border-slate-100">
                <td className="p-1"><input value={u.utility} onChange={e => updateUtil(i, 'utility', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><input type="date" value={u.baseline} onChange={e => updateUtil(i, 'baseline', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><input type="date" value={u.current} onChange={e => updateUtil(i, 'current', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><input value={u.notes} onChange={e => updateUtil(i, 'notes', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><button onClick={() => setData({ ...data, utilities: data.utilities.filter((_, x) => x !== i) })} className="text-slate-400 hover:text-red-600"><X size={14} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <button onClick={() => setData({ ...data, utilities: [...data.utilities, { utility: '', baseline: '', current: '', notes: '' }] })} className="mt-2 text-sm text-orange-600 hover:text-orange-700 flex items-center gap-1"><Plus size={14} /> Add Utility</button>
      </Section>

      <Section title="Final Inspections" subtitle="Inspection tracker — expected vs current date; carries over to every report">
        <table className="w-full text-sm">
          <thead className="bg-slate-100"><tr><th className="text-left p-2">Inspection</th><th className="text-left p-2 w-32">Expected</th><th className="text-left p-2 w-32">Current</th><th className="text-left p-2 w-36">Status</th><th className="text-left p-2">Notes</th><th className="w-8"></th></tr></thead>
          <tbody>
            {(data.finalInspections || DEFAULT_FINAL_INSPECTIONS).map((fi, i) => (
              <tr key={i} className="border-b border-slate-100">
                <td className="p-1"><input value={fi.inspection} onChange={e => updateFI(i, 'inspection', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><input type="date" value={fi.expected} onChange={e => updateFI(i, 'expected', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><input type="date" value={fi.current} onChange={e => updateFI(i, 'current', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><select value={fi.status || 'Not Scheduled'} onChange={e => updateFI(i, 'status', e.target.value)} className="input-sm">{INSPECTION_STATUS_OPTIONS.map(o => <option key={o} value={o}>{o}</option>)}</select></td>
                <td className="p-1"><input value={fi.notes} onChange={e => updateFI(i, 'notes', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><button onClick={() => setData({ ...data, finalInspections: (data.finalInspections || DEFAULT_FINAL_INSPECTIONS).filter((_, x) => x !== i) })} className="text-slate-400 hover:text-red-600"><X size={14} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <button onClick={() => setData({ ...data, finalInspections: [...(data.finalInspections || DEFAULT_FINAL_INSPECTIONS), { inspection: '', expected: '', current: '', status: 'Not Scheduled', notes: '' }] })} className="mt-2 text-sm text-orange-600 hover:text-orange-700 flex items-center gap-1"><Plus size={14} /> Add Inspection</button>
      </Section>
    </div>
  );
}

function ProjectDashboard({ project, onEdit, onNewReport, onViewReport, onEditReport }) {
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => { loadReports(); }, [project.id]);

  async function loadReports() {
    setLoading(true);
    const idx = await storage.get(`reports-idx:${project.id}`) || [];
    setReports(idx);
    setLoading(false);
  }

  function blankReport() {
    const today = new Date();
    const monday = new Date(today);
    monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
    const friday = new Date(monday);
    friday.setDate(monday.getDate() + 4);
    const iso = (d) => d.toISOString().split('T')[0];
    return {
      id: 'r_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      reportDate: iso(today), weekStart: iso(monday), weekEnd: iso(friday),
      completed: [''], lookAhead: [''],
      longLeadItems: project.longLeadItems.map(x => ({ ...x })),
      utilities: (project.utilities || DEFAULT_UTILITIES).map(x => ({ ...x })),
      finalInspections: (project.finalInspections || DEFAULT_FINAL_INSPECTIONS).map(x => ({ ...x })),
      milestones: (project.milestones || DEFAULT_MILESTONES).map(x => ({ ...x })),
      rfis: [], submittals: [], changeOrders: [], delayItems: [], ownerActionItems: [],
      photos: [], scheduleImages: [], weather: null,
      scheduleDelayDays: 0, includeSchedule: true,
    };
  }

  async function startNewReport() { onNewReport(blankReport()); }

  async function duplicateReport(reportSummary) {
    const r = await storage.get(`report:${project.id}:${reportSummary.id}`);
    if (!r) return;
    const today = new Date();
    const monday = new Date(today);
    monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
    const friday = new Date(monday);
    friday.setDate(monday.getDate() + 4);
    const iso = (d) => d.toISOString().split('T')[0];
    onNewReport({
      ...r,
      id: 'r_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      reportDate: iso(today), weekStart: iso(monday), weekEnd: iso(friday),
      weather: null, photos: [], scheduleImages: [],
      lookAhead: r.lookAhead || [''], completed: [''],
      utilities: r.utilities || (project.utilities || DEFAULT_UTILITIES).map(x => ({ ...x })),
      finalInspections: r.finalInspections || (project.finalInspections || DEFAULT_FINAL_INSPECTIONS).map(x => ({ ...x })),
      milestones: r.milestones || (project.milestones || DEFAULT_MILESTONES).map(x => ({ ...x })),
    });
  }

  async function pruneOrphan(rs) {
    const idx = await storage.get(`reports-idx:${project.id}`) || [];
    const filtered = idx.filter(x => x.id !== rs.id);
    await storage.set(`reports-idx:${project.id}`, filtered);
    setReports(filtered);
    alert('That report could not be opened — it looks like it was never saved completely (common cause: the report exceeded Firestore\'s 1MB size cap when photos were added). The ghost entry has been removed from the list.');
  }
  async function viewReport(rs) {
    const r = await storage.get(`report:${project.id}:${rs.id}`);
    if (r) onViewReport(r); else pruneOrphan(rs);
  }
  async function editReport(rs) {
    const r = await storage.get(`report:${project.id}:${rs.id}`);
    if (r) onEditReport(r); else pruneOrphan(rs);
  }
  async function deleteReport(rs) {
    if (!confirm(`Delete report for week of ${fmt(rs.weekStart)}?`)) return;
    await storage.delete(`report:${project.id}:${rs.id}`);
    const idx = reports.filter(r => r.id !== rs.id);
    await storage.set(`reports-idx:${project.id}`, idx);
    setReports(idx);
  }

  return (
    <div>
      <div className="bg-white border border-slate-200 rounded-lg p-5 mb-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-4 min-w-0 flex-1">
            {project.customerLogo && <img src={project.customerLogo} alt="" className="h-14 w-auto" />}
            <div className="min-w-0 flex-1">
              <h1 className="text-2xl font-bold text-slate-900 truncate">{project.name}</h1>
              {project.customerName && <p className="text-sm text-slate-600">{project.customerName}</p>}
              <p className="text-sm text-slate-500 mt-1">{project.address}</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs text-slate-500">
                {project.projectManager && <span><strong>PM:</strong> {project.projectManager}</span>}
                {project.superintendent && <span><strong>Super:</strong> {project.superintendent}</span>}
              </div>
            </div>
          </div>
          <button onClick={onEdit} className="text-sm text-slate-600 hover:text-orange-600 flex items-center gap-1 flex-shrink-0"><Settings size={14} /> Settings</button>
        </div>
      </div>
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-semibold text-slate-900">Weekly Reports</h2>
        <button onClick={startNewReport} className="bg-orange-600 hover:bg-orange-700 text-white px-4 py-2 rounded-md flex items-center gap-2 text-sm font-medium"><Plus size={16} /> New Report</button>
      </div>
      {loading ? <div className="text-center py-10 text-slate-500 text-sm">Loading reports…</div> : reports.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
          <FileText className="mx-auto text-slate-300 mb-3" size={40} />
          <p className="text-slate-600 mb-3">No reports yet for this project</p>
          <button onClick={startNewReport} className="text-sm text-orange-600 hover:text-orange-700 font-medium">Create the first report →</button>
        </div>
      ) : (
        <div className="space-y-2">
          {reports.map(r => (
            <div key={r.id} className="bg-white border border-slate-200 rounded-lg p-3 flex items-center justify-between hover:border-orange-300">
              <button onClick={() => viewReport(r)} className="text-left flex-1 min-w-0">
                <div className="font-medium text-slate-900">Week of {fmt(r.weekStart)} – {fmt(r.weekEnd)}</div>
                <div className="text-xs text-slate-500">Report dated {fmt(r.reportDate)}</div>
              </button>
              <div className="flex items-center gap-1 flex-shrink-0">
                <button onClick={() => viewReport(r)} title="View" className="p-1.5 text-slate-500 hover:text-orange-600 hover:bg-slate-100 rounded"><Eye size={15} /></button>
                <button onClick={() => editReport(r)} title="Edit" className="p-1.5 text-slate-500 hover:text-orange-600 hover:bg-slate-100 rounded"><Edit2 size={15} /></button>
                <button onClick={() => duplicateReport(r)} title="Duplicate" className="p-1.5 text-slate-500 hover:text-orange-600 hover:bg-slate-100 rounded"><Copy size={15} /></button>
                <button onClick={() => deleteReport(r)} title="Delete" className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-slate-100 rounded"><Trash2 size={15} /></button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ReportEditor({ project, existing, onSave, onCancel }) {
  const [r, setR] = useState({
    ...existing,
    utilities: existing.utilities || (project.utilities || DEFAULT_UTILITIES).map(x => ({ ...x })),
    finalInspections: existing.finalInspections || (project.finalInspections || DEFAULT_FINAL_INSPECTIONS).map(x => ({ ...x })),
    milestones: existing.milestones || (project.milestones || DEFAULT_MILESTONES).map(x => ({ ...x })),
    scheduleImages: existing.scheduleImages || [],
  });
  const [fetchingWeather, setFetchingWeather] = useState(false);
  const [weatherMsg, setWeatherMsg] = useState('');

  function update(field, val) { setR({ ...r, [field]: val }); }
  function updateList(field, idx, val) { const a = [...r[field]]; a[idx] = val; setR({ ...r, [field]: a }); }
  function addToList(field, blank = '') { setR({ ...r, [field]: [...r[field], blank] }); }
  function removeFromList(field, idx) { setR({ ...r, [field]: r[field].filter((_, i) => i !== idx) }); }

  async function autoFetchWeather() {
    if (!project.lat || !project.lng) { setWeatherMsg('Address not verified.'); return; }
    setFetchingWeather(true); setWeatherMsg('');
    try {
      const days = await fetchWeatherForRange(project.lat, project.lng, r.weekStart, r.weekEnd);
      update('weather', days);
      setWeatherMsg(`✓ Weather fetched for ${days.length} days`);
    } catch { setWeatherMsg('✗ Could not fetch weather.'); } finally { setFetchingWeather(false); }
  }

  function manualWeather() {
    const days = [];
    const start = new Date(r.weekStart + 'T00:00:00');
    const end = new Date(r.weekEnd + 'T00:00:00');
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      days.push({ date: d.toISOString().split('T')[0], tempMax: '', tempAvg: '', tempMin: '', windMax: '', windAvg: '', windMin: '', precip: '' });
    }
    update('weather', days);
  }

  function updateWeatherDay(idx, field, val) { const w = [...r.weather]; w[idx] = { ...w[idx], [field]: val }; update('weather', w); }

  async function handlePhotos(e) {
    const files = Array.from(e.target.files || []);
    const newPhotos = [];
    const failed = [];
    for (const f of files) {
      try {
        const { url } = await uploadToCloudinary(f);
        newPhotos.push({ id: 'ph_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), url, caption: '' });
      } catch (err) {
        console.error('Photo upload failed:', err);
        failed.push(f.name);
      }
    }
    update('photos', [...r.photos, ...newPhotos]);
    e.target.value = '';
    if (failed.length) alert('Failed to upload: ' + failed.join(', '));
  }

  async function handleScheduleUpload(e) {
    const files = Array.from(e.target.files || []);
    const newImgs = [];
    const failed = [];
    for (const f of files) {
      try {
        const { url, format, pages } = await uploadToCloudinary(f);
        if (format === 'pdf' && pages > 1) {
          // Fan out each PDF page as its own schedule image.
          for (let p = 1; p <= pages; p++) {
            newImgs.push({
              id: 'sch_' + Date.now() + '_' + p + '_' + Math.random().toString(36).slice(2, 6),
              url: cloudinaryPdfPageUrl(url, p),
            });
          }
        } else if (format === 'pdf') {
          newImgs.push({
            id: 'sch_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            url: cloudinaryPdfPageUrl(url, 1),
          });
        } else {
          newImgs.push({
            id: 'sch_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            url,
          });
        }
      } catch (err) {
        console.error('Schedule upload failed:', err);
        failed.push(f.name);
      }
    }
    update('scheduleImages', [...(r.scheduleImages || []), ...newImgs]);
    e.target.value = '';
    if (failed.length) alert('Failed to upload: ' + failed.join(', '));
  }

  function updateLLI(i, field, val) { const a = [...r.longLeadItems]; a[i] = { ...a[i], [field]: val }; update('longLeadItems', a); }
  function updateUtil(i, field, val) { const a = [...r.utilities]; a[i] = { ...a[i], [field]: val }; update('utilities', a); }
  function updateFI(i, field, val) { const a = [...(r.finalInspections || [])]; a[i] = { ...a[i], [field]: val }; update('finalInspections', a); }
  function updateMS(i, field, val) { const a = [...(r.milestones || [])]; a[i] = { ...a[i], [field]: val }; update('milestones', a); }
  function addRow(field, template) { update(field, [...r[field], { ...template, id: Date.now() + '' + Math.random() }]); }
  function updateRow(field, idx, key, val) { const a = [...r[field]]; a[idx] = { ...a[idx], [key]: val }; update(field, a); }
  function removeRow(field, idx) { update(field, r[field].filter((_, i) => i !== idx)); }

  return (
    <div className="max-w-4xl mx-auto">
      <div className="flex items-center justify-between mb-5">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Weekly Report</h1>
          <p className="text-sm text-slate-500">{project.name}</p>
        </div>
        <div className="flex gap-2">
          <button onClick={onCancel} className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-md text-sm">Cancel</button>
          <button onClick={() => onSave(r)} className="bg-orange-600 hover:bg-orange-700 text-white px-4 py-2 rounded-md flex items-center gap-2 text-sm font-medium"><Save size={16} /> Save & Preview</button>
        </div>
      </div>

      <Section title="Report Period">
        <div className="grid grid-cols-3 gap-3">
          <Field label="Report Date"><input type="date" value={r.reportDate} onChange={e => update('reportDate', e.target.value)} className="input" /></Field>
          <Field label="Week Start"><input type="date" value={r.weekStart} onChange={e => update('weekStart', e.target.value)} className="input" /></Field>
          <Field label="Week End"><input type="date" value={r.weekEnd} onChange={e => update('weekEnd', e.target.value)} className="input" /></Field>
        </div>
      </Section>

      <Section title="Owner Critical Dates" subtitle="Update current dates and notes as the project progresses">
        <table className="w-full text-sm">
          <thead className="bg-slate-100"><tr><th className="text-left p-2">Milestone</th><th className="text-left p-2 w-32">Baseline</th><th className="text-left p-2 w-32">Current</th><th className="text-left p-2">Notes</th><th className="w-8"></th></tr></thead>
          <tbody>
            {(r.milestones || []).map((m, i) => (
              <tr key={i} className="border-b border-slate-100">
                <td className="p-1"><input value={m.milestone} onChange={e => updateMS(i, 'milestone', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><input type="date" value={m.baseline} onChange={e => updateMS(i, 'baseline', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><input type="date" value={m.current} onChange={e => updateMS(i, 'current', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><input value={m.notes} onChange={e => updateMS(i, 'notes', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><button onClick={() => update('milestones', (r.milestones || []).filter((_, x) => x !== i))} className="text-slate-400 hover:text-red-600"><X size={14} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <button onClick={() => update('milestones', [...(r.milestones || []), { milestone: '', baseline: '', current: '', notes: '' }])} className="mt-2 text-sm text-orange-600 flex items-center gap-1"><Plus size={14} /> Add Milestone</button>
        <label className="flex items-center gap-2 text-sm mt-4 pt-3 border-t border-slate-200">
          <input type="checkbox" checked={r.includeSchedule} onChange={e => update('includeSchedule', e.target.checked)} />
          Include schedule on Page 1 of report
        </label>
      </Section>

      <Section title="Completed This Week">
        <BulletList items={r.completed} onUpdate={(i, v) => updateList('completed', i, v)} onAdd={() => addToList('completed')} onRemove={i => removeFromList('completed', i)} placeholder="Describe a completed task…" />
      </Section>

      <Section title="One-Week Look-Ahead">
        <BulletList items={r.lookAhead} onUpdate={(i, v) => updateList('lookAhead', i, v)} onAdd={() => addToList('lookAhead')} onRemove={i => removeFromList('lookAhead', i)} placeholder="Describe an upcoming task…" />
      </Section>

      <Section title="Procurement / Long Lead Items" subtitle="Carried over from project — update statuses">
        <table className="w-full text-sm">
          <thead className="bg-slate-100"><tr><th className="text-left p-2">Item</th><th className="text-left p-2 w-32">Order</th><th className="text-left p-2 w-32">Install</th><th className="text-left p-2">Notes</th><th className="w-8"></th></tr></thead>
          <tbody>
            {r.longLeadItems.map((it, i) => (
              <tr key={i} className="border-b border-slate-100">
                <td className="p-1"><input value={it.item} onChange={e => updateLLI(i, 'item', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><input value={it.orderDate} onChange={e => updateLLI(i, 'orderDate', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><input value={it.installDate} onChange={e => updateLLI(i, 'installDate', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><input value={it.notes} onChange={e => updateLLI(i, 'notes', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><button onClick={() => update('longLeadItems', r.longLeadItems.filter((_, x) => x !== i))} className="text-slate-400 hover:text-red-600"><X size={14} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <button onClick={() => update('longLeadItems', [...r.longLeadItems, { item: '', orderDate: 'N/A', installDate: '', notes: '' }])} className="mt-2 text-sm text-orange-600 flex items-center gap-1"><Plus size={14} /> Add Item</button>
      </Section>

      <Section title="Utilities" subtitle="Power, water, gas, internet — update status weekly">
        <table className="w-full text-sm">
          <thead className="bg-slate-100"><tr><th className="text-left p-2">Utility</th><th className="text-left p-2 w-32">Baseline</th><th className="text-left p-2 w-32">Current</th><th className="text-left p-2">Notes</th><th className="w-8"></th></tr></thead>
          <tbody>
            {r.utilities.map((u, i) => (
              <tr key={i} className="border-b border-slate-100">
                <td className="p-1"><input value={u.utility} onChange={e => updateUtil(i, 'utility', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><input type="date" value={u.baseline} onChange={e => updateUtil(i, 'baseline', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><input type="date" value={u.current} onChange={e => updateUtil(i, 'current', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><input value={u.notes} onChange={e => updateUtil(i, 'notes', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><button onClick={() => update('utilities', r.utilities.filter((_, x) => x !== i))} className="text-slate-400 hover:text-red-600"><X size={14} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <button onClick={() => update('utilities', [...r.utilities, { utility: '', baseline: '', current: '', notes: '' }])} className="mt-2 text-sm text-orange-600 flex items-center gap-1"><Plus size={14} /> Add Utility</button>
      </Section>

      <Section title="Final Inspections" subtitle="Expected vs current inspection date — update statuses weekly">
        <table className="w-full text-sm">
          <thead className="bg-slate-100"><tr><th className="text-left p-2">Inspection</th><th className="text-left p-2 w-32">Expected</th><th className="text-left p-2 w-32">Current</th><th className="text-left p-2 w-36">Status</th><th className="text-left p-2">Notes</th><th className="w-8"></th></tr></thead>
          <tbody>
            {(r.finalInspections || []).map((fi, i) => (
              <tr key={i} className="border-b border-slate-100">
                <td className="p-1"><input value={fi.inspection} onChange={e => updateFI(i, 'inspection', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><input type="date" value={fi.expected} onChange={e => updateFI(i, 'expected', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><input type="date" value={fi.current} onChange={e => updateFI(i, 'current', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><select value={fi.status || 'Not Scheduled'} onChange={e => updateFI(i, 'status', e.target.value)} className="input-sm">{INSPECTION_STATUS_OPTIONS.map(o => <option key={o} value={o}>{o}</option>)}</select></td>
                <td className="p-1"><input value={fi.notes} onChange={e => updateFI(i, 'notes', e.target.value)} className="input-sm" /></td>
                <td className="p-1"><button onClick={() => update('finalInspections', (r.finalInspections || []).filter((_, x) => x !== i))} className="text-slate-400 hover:text-red-600"><X size={14} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <button onClick={() => update('finalInspections', [...(r.finalInspections || []), { inspection: '', expected: '', current: '', status: 'Not Scheduled', notes: '' }])} className="mt-2 text-sm text-orange-600 flex items-center gap-1"><Plus size={14} /> Add Inspection</button>
      </Section>

      <Section title="Weather" subtitle={project.lat ? `Auto-fetch enabled for ${project.address}` : 'Click Manual Entry below to fill in weather data'}>
        <div className="flex gap-2 mb-3 flex-wrap">
          {project.lat && (
            <button onClick={autoFetchWeather} disabled={fetchingWeather} className="bg-slate-700 hover:bg-slate-800 disabled:bg-slate-300 text-white px-3 py-1.5 rounded text-sm flex items-center gap-2">
              {fetchingWeather ? <RefreshCw size={14} className="animate-spin" /> : <Cloud size={14} />} Auto-Fetch Weather
            </button>
          )}
          <button onClick={manualWeather} className="bg-orange-600 hover:bg-orange-700 text-white px-3 py-1.5 rounded text-sm flex items-center gap-2"><Edit2 size={14} /> Manual Entry</button>
        </div>
        {!project.lat && !r.weather && <p className="text-xs text-slate-500 mb-3">Click <strong>Manual Entry</strong> to fill in weather for this report week.</p>}
        {weatherMsg && <p className={`text-xs mb-2 ${weatherMsg.startsWith('✓') ? 'text-green-700' : 'text-amber-700'}`}>{weatherMsg}</p>}
        {r.weather && r.weather.length > 0 && (
          <table className="w-full text-xs">
            <thead className="bg-slate-100"><tr><th className="p-1.5">Day</th><th className="p-1.5">Date</th><th className="p-1.5" colSpan="3">Temp °F</th><th className="p-1.5" colSpan="3">Wind mph</th><th className="p-1.5">Precip"</th></tr><tr className="bg-slate-50 text-slate-600"><th></th><th></th><th className="p-1">Max</th><th className="p-1">Avg</th><th className="p-1">Min</th><th className="p-1">Max</th><th className="p-1">Avg</th><th className="p-1">Min</th><th></th></tr></thead>
            <tbody>
              {r.weather.map((w, i) => (
                <tr key={i} className="border-b border-slate-100">
                  <td className="p-1 text-center font-semibold">{dayLetter(w.date)}</td>
                  <td className="p-1 text-center">{dayNum(w.date)}</td>
                  <td className="p-1"><input value={w.tempMax} onChange={e => updateWeatherDay(i, 'tempMax', e.target.value)} className="input-sm text-center" /></td>
                  <td className="p-1"><input value={w.tempAvg} onChange={e => updateWeatherDay(i, 'tempAvg', e.target.value)} className="input-sm text-center" /></td>
                  <td className="p-1"><input value={w.tempMin} onChange={e => updateWeatherDay(i, 'tempMin', e.target.value)} className="input-sm text-center" /></td>
                  <td className="p-1"><input value={w.windMax} onChange={e => updateWeatherDay(i, 'windMax', e.target.value)} className="input-sm text-center" /></td>
                  <td className="p-1"><input value={w.windAvg} onChange={e => updateWeatherDay(i, 'windAvg', e.target.value)} className="input-sm text-center" /></td>
                  <td className="p-1"><input value={w.windMin} onChange={e => updateWeatherDay(i, 'windMin', e.target.value)} className="input-sm text-center" /></td>
                  <td className="p-1"><input value={w.precip} onChange={e => updateWeatherDay(i, 'precip', e.target.value)} className="input-sm text-center" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Field label="Project Schedule Delay (Days)"><input type="number" value={r.scheduleDelayDays} onChange={e => update('scheduleDelayDays', e.target.value)} className="input w-32" /></Field>
      </Section>

      <RowSection title="RFIs" rows={r.rfis} fields={['number', 'description', 'submitted', 'due', 'status']} labels={['#', 'Description', 'Submitted', 'Due', 'Status']} types={['text', 'text', 'date', 'date', 'select']} statusOptions={['Open', 'Closed', 'Pending']} onAdd={() => addRow('rfis', { number: '', description: '', submitted: '', due: '', status: 'Open' })} onUpdate={(i, k, v) => updateRow('rfis', i, k, v)} onRemove={i => removeRow('rfis', i)} />
      <RowSection title="Submittals" rows={r.submittals} fields={['number', 'description', 'submitted', 'due', 'status']} labels={['#', 'Description', 'Submitted', 'Due', 'Status']} types={['text', 'text', 'date', 'date', 'select']} statusOptions={['Open', 'Closed', 'Pending']} onAdd={() => addRow('submittals', { number: '', description: '', submitted: '', due: '', status: 'Open' })} onUpdate={(i, k, v) => updateRow('submittals', i, k, v)} onRemove={i => removeRow('submittals', i)} />
      <RowSection title="Change Orders" rows={r.changeOrders} fields={['number', 'description', 'submitted', 'due', 'status']} labels={['#', 'Description', 'Submitted', 'Due', 'Status']} types={['text', 'text', 'date', 'date', 'select']} statusOptions={['Open', 'Closed', 'Pending']} onAdd={() => addRow('changeOrders', { number: '', description: '', submitted: '', due: '', status: 'Open' })} onUpdate={(i, k, v) => updateRow('changeOrders', i, k, v)} onRemove={i => removeRow('changeOrders', i)} />

      <Section title="Items Impacting / Delaying Project Schedule">
        <BulletList items={r.delayItems} onUpdate={(i, v) => updateList('delayItems', i, v)} onAdd={() => addToList('delayItems')} onRemove={i => removeFromList('delayItems', i)} placeholder="Describe a delay or impact…" emptyHint="No delays this week" />
      </Section>

      <Section title="Owner Action Items">
        <BulletList items={r.ownerActionItems} onUpdate={(i, v) => updateList('ownerActionItems', i, v)} onAdd={() => addToList('ownerActionItems')} onRemove={i => removeFromList('ownerActionItems', i)} placeholder="Action item for the owner…" emptyHint="None at this time" />
      </Section>

      <Section title="Project Photos">
        <label className="cursor-pointer inline-flex items-center gap-2 bg-slate-100 hover:bg-slate-200 px-3 py-2 rounded-md text-sm">
          <Upload size={14} /> Upload Photos
          <input type="file" accept="image/*" multiple onChange={handlePhotos} className="hidden" />
        </label>
        {r.photos.length > 0 && (
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mt-3">
            {r.photos.map((p, i) => (
              <div key={p.id} className="border border-slate-200 rounded-md overflow-hidden bg-white">
                <div className="relative">
                  <img src={p.url || p.data} alt="" crossOrigin="anonymous" className="w-full h-32 object-cover" />
                  <button onClick={() => update('photos', r.photos.filter((_, x) => x !== i))} className="absolute top-1 right-1 bg-white/90 hover:bg-white p-1 rounded shadow"><X size={12} /></button>
                </div>
                <input value={p.caption} onChange={e => { const ph = [...r.photos]; ph[i] = { ...ph[i], caption: e.target.value }; update('photos', ph); }} placeholder="Caption" className="w-full text-xs p-2 border-t border-slate-200 outline-none" />
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title="Project Schedule" subtitle="Upload images or a PDF of the full project schedule — appears at the end of the report. Each PDF page becomes its own landscape page.">
        <label className="cursor-pointer inline-flex items-center gap-2 bg-slate-100 hover:bg-slate-200 px-3 py-2 rounded-md text-sm">
          <Upload size={14} /> Upload Schedule Pages
          <input type="file" accept="image/*,application/pdf" multiple onChange={handleScheduleUpload} className="hidden" />
        </label>
        {r.scheduleImages && r.scheduleImages.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
            {r.scheduleImages.map((img, i) => (
              <div key={img.id} className="border border-slate-200 rounded-md overflow-hidden bg-white relative">
                <div className="bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600 flex items-center justify-between">
                  <span>Page {i + 1}</span>
                  <button onClick={() => update('scheduleImages', r.scheduleImages.filter((_, x) => x !== i))} className="text-slate-400 hover:text-red-600"><X size={12} /></button>
                </div>
                <img src={img.url || img.data} alt={`Schedule page ${i + 1}`} crossOrigin="anonymous" className="w-full max-h-48 object-contain bg-white" />
              </div>
            ))}
          </div>
        )}
      </Section>

    </div>
  );
}

function BulletList({ items, onUpdate, onAdd, onRemove, placeholder, emptyHint }) {
  return (
    <div className="space-y-2">
      {items.length === 0 && emptyHint && <p className="text-xs text-slate-400 italic">{emptyHint}</p>}
      {items.map((item, i) => (
        <div key={i} className="flex gap-2 items-start">
          <span className="text-slate-400 mt-2">•</span>
          <textarea value={item} onChange={e => onUpdate(i, e.target.value)} placeholder={placeholder} rows={1} className="input flex-1 resize-none" style={{ minHeight: '38px' }} onInput={e => { e.target.style.height = 'auto'; e.target.style.height = e.target.scrollHeight + 'px'; }} />
          <button onClick={() => onRemove(i)} className="p-2 text-slate-400 hover:text-red-600"><X size={14} /></button>
        </div>
      ))}
      <button onClick={onAdd} className="text-sm text-orange-600 hover:text-orange-700 flex items-center gap-1"><Plus size={14} /> Add Bullet</button>
    </div>
  );
}

function RowSection({ title, rows, fields, labels, types, statusOptions, onAdd, onUpdate, onRemove }) {
  return (
    <Section title={title}>
      {rows.length > 0 && (
        <table className="w-full text-sm">
          <thead className="bg-slate-100"><tr>{labels.map(l => <th key={l} className="text-left p-2">{l}</th>)}<th className="w-8"></th></tr></thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={row.id || i} className="border-b border-slate-100">
                {fields.map((f, j) => (
                  <td key={f} className="p-1">
                    {types[j] === 'select' ? (
                      <select value={row[f]} onChange={e => onUpdate(i, f, e.target.value)} className="input-sm">
                        {statusOptions.map(s => <option key={s}>{s}</option>)}
                      </select>
                    ) : (
                      <input type={types[j]} value={row[f]} onChange={e => onUpdate(i, f, e.target.value)} className="input-sm" />
                    )}
                  </td>
                ))}
                <td className="p-1"><button onClick={() => onRemove(i)} className="text-slate-400 hover:text-red-600"><X size={14} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <button onClick={onAdd} className="text-sm text-orange-600 hover:text-orange-700 flex items-center gap-1 mt-2"><Plus size={14} /> Add</button>
    </Section>
  );
}

function ReportPreview({ project, report, onBack, onEdit }) {
  const [bencoLogo, setBencoLogo] = useState(null);
  useEffect(() => { storage.get('benco-logo').then(setBencoLogo); }, []);

  const totalPrecip = report.weather ? report.weather.reduce((s, d) => s + (parseFloat(d.precip) || 0), 0) : 0;
  const has = (a) => a && a.length > 0;
  const filteredCompleted = (report.completed || []).filter(x => x && x.trim());
  const filteredLookAhead = (report.lookAhead || []).filter(x => x && x.trim());
  const filteredDelays = (report.delayItems || []).filter(x => x && x.trim());
  const filteredOwnerActions = (report.ownerActionItems || []).filter(x => x && x.trim());
  const customerForFooter = (project.name || '').replace(/["\\]/g, '');


  const handlePrint = async () => {
    const printArea = document.querySelector('.print-area');
    if (!printArea) { alert('Print area not found'); return; }
    try {
      const pdf = new jsPDF({ orientation: 'p', unit: 'in', format: 'letter' });
      const pageW = 8.5, pageH = 11, margin = 0.5;
      const availW = pageW - 2 * margin;
      const availH = pageH - 2 * margin;
      const clone = printArea.cloneNode(true);
      clone.style.position = 'absolute';
      clone.style.left = '-9999px';
      clone.style.top = '0';
      clone.style.width = printArea.offsetWidth + 'px';
      clone.style.background = '#ffffff';
      document.body.appendChild(clone);
      clone.querySelectorAll('.schedule-page').forEach(el => el.remove());
      clone.querySelectorAll('.no-print').forEach(el => el.remove());
      // Remove photos from clone — rendered separately below
      let photosCloneEl = null;
      for (const h2 of clone.querySelectorAll('h2')) {
        if (h2.textContent.trim().toLowerCase().includes('project photos')) {
          photosCloneEl = h2.closest('.page-break') || h2.closest('.avoid-break') || h2.parentElement;
          break;
        }
      }
      if (photosCloneEl) photosCloneEl.remove();

      // Build a flat list of section-level nodes from the printable-report.
      // Children of .printable-report include header blocks, PreviewSections, and .page-break wrappers
      // whose children should be flattened to the same level.
      const reportDiv = clone.querySelector('.printable-report');
      if (!reportDiv) throw new Error('printable-report not found');
      const flatNodes = [];
      for (const child of Array.from(reportDiv.children)) {
        if (child.classList && child.classList.contains('page-break')) {
          for (const sub of Array.from(child.children)) flatNodes.push(sub);
        } else {
          flatNodes.push(child);
        }
      }

      // Render each node IN PLACE (inside the cloned .printable-report) so inherited styles
      // like font-family stay correct. Then place each one with page-break awareness.
      const SECTION_GAP = 0.12; // in inches; compensates for the mb-4 spacing lost when each section is rendered individually
      let currentY = margin;
      let pageIsEmpty = true;

      for (const section of flatNodes) {
        const rect = section.getBoundingClientRect();
        if (rect.width < 1 || rect.height < 1) continue;
        // Add bottom padding so font descenders (g, p, y, Q) in the last text line aren't clipped
        const origPB = section.style.paddingBottom;
        section.style.paddingBottom = (parseFloat(getComputedStyle(section).paddingBottom) || 0) + 6 + 'px';
        const sectionCanvas = await html2canvas(section, { scale: 2, useCORS: true, backgroundColor: '#ffffff', logging: false });
        section.style.paddingBottom = origPB;
        if (!sectionCanvas.width || !sectionCanvas.height) continue;

        const sImgH = (sectionCanvas.height / sectionCanvas.width) * availW;
        const sImgData = sectionCanvas.toDataURL('image/jpeg', 0.92);

        if (sImgH > availH) {
          // Section itself is bigger than one page — needs slicing.
          if (!pageIsEmpty) { pdf.addPage(); currentY = margin; pageIsEmpty = true; }
          const slices = Math.ceil(sImgH / availH);
          let topY = margin;
          for (let s = 0; s < slices; s++) {
            if (s > 0) { pdf.addPage(); topY = margin; }
            pdf.addImage(sImgData, 'JPEG', margin, topY - s * availH, availW, sImgH);
          }
          const usedOnLast = sImgH - (slices - 1) * availH;
          currentY = margin + usedOnLast;
          pageIsEmpty = false;
          continue;
        }

        if (!pageIsEmpty && currentY + sImgH > pageH - margin + 0.01) {
          pdf.addPage();
          currentY = margin;
          pageIsEmpty = true;
        }
        pdf.addImage(sImgData, 'JPEG', margin, currentY, availW, sImgH);
        currentY += sImgH + SECTION_GAP;
        pageIsEmpty = false;
      }
      document.body.removeChild(clone);
      // Render Project Photos as its own portrait page(s)
      let photosLiveEl = null;
      const liveH2s = printArea.querySelectorAll('h2');
      for (const h2 of liveH2s) {
        if (h2.textContent.trim().toLowerCase().includes('project photos')) {
          photosLiveEl = h2.closest('.page-break') || h2.closest('.avoid-break') || h2.parentElement;
          break;
        }
      }
      if (photosLiveEl) {
        // Pad bottom so descenders of the last caption aren't clipped
        const _origPB = photosLiveEl.style.paddingBottom;
        const _csPB = parseFloat(getComputedStyle(photosLiveEl).paddingBottom) || 0;
        photosLiveEl.style.paddingBottom = (_csPB + 8) + 'px';
        const photosCanvas = await html2canvas(photosLiveEl, { scale: 2, useCORS: true, backgroundColor: '#ffffff', logging: false });
        photosLiveEl.style.paddingBottom = _origPB;
        const pImgW = availW;
        const pImgH = (photosCanvas.height / photosCanvas.width) * pImgW;
        const pImgData = photosCanvas.toDataURL('image/jpeg', 0.92);
        pdf.addPage();
        if (pImgH <= availH) {
          pdf.addImage(pImgData, 'JPEG', margin, margin, pImgW, pImgH);
        } else {
          let pLeft = pImgH;
          let pPos = 0;
          pdf.addImage(pImgData, 'JPEG', margin, margin, pImgW, pImgH);
          pLeft -= availH;
          while (pLeft > 0) {
            pPos = pLeft - pImgH;
            pdf.addPage();
            pdf.addImage(pImgData, 'JPEG', margin, pPos + margin, pImgW, pImgH);
            pLeft -= availH;
          }
        }
      }
      const schedulePages = document.querySelectorAll('.schedule-page');
      for (const schedEl of schedulePages) {
        const schedCanvas = await html2canvas(schedEl, { scale: 2, useCORS: true, backgroundColor: '#ffffff', logging: false });
        pdf.addPage('letter', 'landscape');
        const lW = 11, lH = 8.5;
        const availLW = lW - 2 * margin;
        const availLH = lH - 2 * margin;
        const ratio = schedCanvas.width / schedCanvas.height;
        let w = availLW;
        let h = w / ratio;
        if (h > availLH) { h = availLH; w = h * ratio; }
        const xOff = (lW - w) / 2;
        const yOff = (lH - h) / 2;
        pdf.addImage(schedCanvas.toDataURL('image/jpeg', 0.92), 'JPEG', xOff, yOff, w, h);
      }
      const count = pdf.getNumberOfPages();
      const footer = 'Confidential | ' + (project.name || '') + ' | Weekly Project Update';
      for (let i = 1; i <= count; i++) {
        pdf.setPage(i);
        const pS = pdf.internal.pageSize;
        const pW = pS.getWidth();
        const pH = pS.getHeight();
        pdf.setFillColor(255, 255, 255);
        pdf.rect(0, 0, pW, margin, 'F');
        pdf.rect(0, pH - margin, pW, margin, 'F');
        pdf.rect(0, 0, margin, pH, 'F');
        pdf.rect(pW - margin, 0, margin, pH, 'F');
        pdf.setFontSize(9);
        pdf.setTextColor(100, 116, 139);
        pdf.text(footer, 0.5, pH - 0.25);
        pdf.text('Page ' + i + ' of ' + count, pW - 0.5, pH - 0.25, { align: 'right' });
      }
      const fn = (project.name || 'Project').replace(/[^a-z0-9]/gi, '_') + '_Weekly_Report.pdf';
      pdf.save(fn);
    } catch (err) {
      console.error('PDF error:', err);
      alert('Error generating PDF: ' + err.message);
    }
  };

  return (
    <div>
      <style>{`
        @page {
          size: letter;
          margin: 0.5in 0.5in 0.7in 0.5in;
          @bottom-left { content: "Confidential | ${customerForFooter} | Weekly Project Update"; font-family: Calibri, Arial, sans-serif; font-size: 9pt; color: #64748b; }
          @bottom-right { content: "Page " counter(page) " of " counter(pages); font-family: Calibri, Arial, sans-serif; font-size: 9pt; color: #64748b; }
        }
  @page schedule {
      size: letter landscape;
          margin: 0.5in;
              @bottom-left { content: "Confidential | ${customerForFooter} | Weekly Project Update"; font-family: Calibri, Arial, sans-serif; font-size: 9pt; color: #64748b; }
                  @bottom-right { content: "Page " counter(page) " of " counter(pages); font-family: Calibri, Arial, sans-serif; font-size: 9pt; color: #64748b; }
                    }
                      .schedule-page { page: schedule; } .schedule-page:last-of-type { page-break-after: avoid; break-after: avoid; } @media print { .print-area, .printable-report { page-break-after: avoid; break-after: avoid; } }
      `}</style>

      <div className="no-print flex items-center justify-between mb-5">
        <button onClick={onBack} className="text-sm text-slate-600 hover:text-slate-900 flex items-center gap-1"><ArrowLeft size={16} /> Back</button>
        <div className="flex gap-2">
          <button onClick={onEdit} className="px-4 py-2 bg-slate-100 hover:bg-slate-200 rounded-md flex items-center gap-2 text-sm"><Edit2 size={14} /> Edit</button>
          <button onClick={handlePrint} className="bg-orange-600 hover:bg-orange-700 text-white px-4 py-2 rounded-md flex items-center gap-2 text-sm font-medium"><Printer size={16} /> Print / Save PDF</button>
        </div>
      </div>

      <div className="print-area bg-white mx-auto" style={{ maxWidth: '8.5in' }}>
        <div className="printable-report p-8 print:p-0">
          <div className="flex items-center justify-between border-b-2 border-slate-700 pb-3 mb-5 avoid-break gap-4">
            <div className="w-32 flex-shrink-0">
              {bencoLogo ? <img src={bencoLogo} alt="Benco" className="h-14 w-auto" /> : (
                <>
                  <div className="font-extrabold text-orange-600 text-xl tracking-tight">BEN<span className="text-slate-700">CO</span></div>
                  <div className="text-[9px] text-slate-600 tracking-widest font-semibold">COMMERCIAL</div>
                </>
              )}
            </div>
            <div className="text-center flex-1">
              <div className="font-bold text-xl uppercase tracking-wide">Weekly Project Update</div>
              <div className="font-semibold text-slate-700">{project.name}</div>
            </div>
            <div className="w-32 flex-shrink-0 flex justify-end">
              {project.customerLogo ? <img src={project.customerLogo} alt="" className="max-h-14 max-w-full" /> : <div className="text-xs text-slate-400 text-right">{project.customerName}</div>}
            </div>
          </div>

          <div className="text-sm mb-4 avoid-break">
            <div><strong>Date:</strong> {fmt(report.reportDate)}</div>
            <div><strong>Report Week:</strong> {fmt(report.weekStart)} – {fmt(report.weekEnd)}</div>
            <div className="mt-2"><strong>Project Name:</strong> {project.name}</div>
            <div><strong>Project Address:</strong> {project.address}</div>
          </div>

          <div className="mb-4 avoid-break">
            <div className="font-bold text-slate-800 underline mb-1 text-sm">Benco Commercial – Project Contacts:</div>
            <div className="text-sm pl-4">
              {project.projectManager && <div><strong>Lead Project Manager:</strong> {project.projectManager}</div>}
              {project.superintendent && <div><strong>Superintendent:</strong> {project.superintendent}</div>}
            </div>
          </div>

          {report.includeSchedule && (report.milestones || project.milestones) && (report.milestones || project.milestones).length > 0 && (
            <PreviewSection title="OWNER CRITICAL DATES" upper>
              <table className="w-full text-xs border-collapse">
                <thead><tr className="bg-slate-700 text-white"><th className="border border-slate-600 p-1.5 text-left">Milestone</th><th className="border border-slate-600 p-1.5 text-left">Baseline</th><th className="border border-slate-600 p-1.5 text-left">Current</th><th className="border border-slate-600 p-1.5 text-left">Notes</th></tr></thead>
                <tbody>{(report.milestones || project.milestones).map((m, i) => (
                  <tr key={i} className={i % 2 ? 'bg-slate-50' : ''}>
                    <td className="border border-slate-700 p-1.5 font-semibold">{m.milestone}</td>
                    <td className="border border-slate-700 p-1.5">{m.baseline ? fmtShort(m.baseline) : ''}</td>
                    <td className="border border-slate-700 p-1.5">{m.current ? fmtShort(m.current) : ''}</td>
                    <td className="border border-slate-700 p-1.5">{m.notes}</td>
                  </tr>
                ))}</tbody>
              </table>
            </PreviewSection>
          )}

          <div className="page-break">
            <PreviewSection title={`Completed This Week | ${fmtShort(report.weekStart)} – ${fmtShort(report.weekEnd)}`}>
              {filteredCompleted.length > 0 ? <div className="text-sm space-y-1 pl-2">{filteredCompleted.map((c, i) => <div key={i} className="flex gap-2"><span className="flex-shrink-0 w-3">•</span><span className="flex-1">{c}</span></div>)}</div> : <p className="text-sm italic text-slate-500">No items reported.</p>}
            </PreviewSection>

            <PreviewSection title={`One Week Look-Ahead | ${fmtShort(addDays(report.weekEnd, 3))} – ${fmtShort(addDays(report.weekEnd, 7))}`}>
              {filteredLookAhead.length > 0 ? <div className="text-sm space-y-1 pl-2">{filteredLookAhead.map((c, i) => <div key={i} className="flex gap-2"><span className="flex-shrink-0 w-3">•</span><span className="flex-1">{c}</span></div>)}</div> : <p className="text-sm italic text-slate-500">No items.</p>}
            </PreviewSection>

            <PreviewSection title="Procurement | Long Lead Item Tracker">
              {has(report.longLeadItems) ? (
                <table className="w-full text-xs border-collapse">
                  <thead><tr className="bg-slate-700 text-white"><th className="p-1.5 text-left border border-slate-600">Item</th><th className="p-1.5 text-left border border-slate-600">Order Date</th><th className="p-1.5 text-left border border-slate-600">Installation Date</th><th className="p-1.5 text-left border border-slate-600">Notes</th></tr></thead>
                  <tbody>{report.longLeadItems.map((it, i) => (
                    <tr key={i} className={i % 2 ? 'bg-slate-50' : ''}>
                      <td className="p-1.5 border border-slate-700 font-semibold">{it.item}</td>
                      <td className="p-1.5 border border-slate-700">{it.orderDate}</td>
                      <td className="p-1.5 border border-slate-700">{it.installDate}</td>
                      <td className="p-1.5 border border-slate-700">{it.notes}</td>
                    </tr>
                  ))}</tbody>
                </table>
              ) : <p className="text-sm italic text-slate-500">No items tracked.</p>}
            </PreviewSection>

            {has(report.utilities) && (
              <PreviewSection title="Utilities">
                <table className="w-full text-xs border-collapse">
                  <thead><tr className="bg-slate-700 text-white"><th className="p-1.5 text-left border border-slate-600">Utility</th><th className="p-1.5 text-left border border-slate-600">Baseline</th><th className="p-1.5 text-left border border-slate-600">Current</th><th className="p-1.5 text-left border border-slate-600">Notes</th></tr></thead>
                  <tbody>{report.utilities.map((u, i) => (
                    <tr key={i} className={i % 2 ? 'bg-slate-50' : ''}>
                      <td className="p-1.5 border border-slate-700 font-semibold">{u.utility}</td>
                      <td className="p-1.5 border border-slate-700">{u.baseline ? fmtShort(u.baseline) : ''}</td>
                      <td className="p-1.5 border border-slate-700">{u.current ? fmtShort(u.current) : ''}</td>
                      <td className="p-1.5 border border-slate-700">{u.notes}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </PreviewSection>
            )}

            {has(report.finalInspections) && (
              <PreviewSection title="Final Inspections">
                <table className="w-full text-xs border-collapse">
                  <thead><tr className="bg-slate-700 text-white"><th className="p-1.5 text-left border border-slate-600">Inspection</th><th className="p-1.5 text-left border border-slate-600">Expected</th><th className="p-1.5 text-left border border-slate-600">Current</th><th className="p-1.5 text-left border border-slate-600">Status</th><th className="p-1.5 text-left border border-slate-600">Notes</th></tr></thead>
                  <tbody>{report.finalInspections.map((fi, i) => {
                    const badge = inspectionStatusBadge(fi.status);
                    return (
                    <tr key={i} className={i % 2 ? 'bg-slate-50' : ''}>
                      <td className="p-1.5 border border-slate-700 font-semibold">{fi.inspection}</td>
                      <td className="p-1.5 border border-slate-700">{fi.expected ? fmtShort(fi.expected) : ''}</td>
                      <td className="p-1.5 border border-slate-700">{fi.current ? fmtShort(fi.current) : ''}</td>
                      <td className="p-1.5 border border-slate-700"><span style={badge.style}>{badge.text}</span></td>
                      <td className="p-1.5 border border-slate-700">{fi.notes}</td>
                    </tr>
                  );})}</tbody>
                </table>
              </PreviewSection>
            )}
          </div>

          <div className="page-break">
            {report.weather && report.weather.length > 0 && (
              <PreviewSection title={`Weekly Historical Weather – ${project.address.split(',').slice(-3, -1).join(',').trim() || 'Project Site'}`}>
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-700 text-white">
                      <th className="border border-slate-600 p-1" colSpan="2">Dates</th>
                      <th className="border border-slate-600 p-1" colSpan="3">Temperature (°F)</th>
                      <th className="border border-slate-600 p-1" colSpan="3">Wind Speed (mph)</th>
                      <th className="border border-slate-600 p-1">Precipitation</th>
                    </tr>
                    <tr className="bg-slate-700 text-white">
                      <th className="border border-slate-600 p-1">{monthName(report.weekStart)}</th><th className="border border-slate-600 p-1"></th>
                      <th className="border border-slate-600 p-1 text-orange-300">Max</th><th className="border border-slate-600 p-1 text-orange-300">Avg</th><th className="border border-slate-600 p-1 text-orange-300">Min</th>
                      <th className="border border-slate-600 p-1 text-orange-300">Max</th><th className="border border-slate-600 p-1 text-orange-300">Avg</th><th className="border border-slate-600 p-1 text-orange-300">Min</th>
                      <th className="border border-slate-600 p-1 text-orange-300">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.weather.map((d, i) => (
                      <tr key={i} className={i % 2 ? 'bg-slate-50' : ''}>
                        <td className="border border-slate-700 p-1 text-center font-bold text-orange-600">{dayLetter(d.date)}</td>
                        <td className="border border-slate-700 p-1 text-center font-bold text-orange-600">{dayNum(d.date)}</td>
                        <td className="border border-slate-700 p-1 text-center">{d.tempMax}</td>
                        <td className="border border-slate-700 p-1 text-center">{d.tempAvg}</td>
                        <td className="border border-slate-700 p-1 text-center">{d.tempMin}</td>
                        <td className="border border-slate-700 p-1 text-center">{d.windMax}</td>
                        <td className="border border-slate-700 p-1 text-center">{d.windAvg}</td>
                        <td className="border border-slate-700 p-1 text-center">{d.windMin}</td>
                        <td className="border border-slate-700 p-1 text-center">{d.precip}</td>
                      </tr>
                    ))}
                    <tr className="bg-slate-700 text-white font-semibold"><td colSpan="9" className="border border-slate-600 p-1">Total Precipitation: {totalPrecip.toFixed(2)}"</td></tr>
                    <tr className="bg-slate-700 text-white font-semibold"><td colSpan="9" className="border border-slate-600 p-1">Project Schedule Delay (Days): {report.scheduleDelayDays || 0}</td></tr>
                  </tbody>
                </table>
              </PreviewSection>
            )}

            {(has(report.rfis) || has(report.submittals) || has(report.changeOrders)) && <PreviewSection title="Outstanding RFIs, Submittals & Change Orders">
              <RowTable title="Outstanding RFIs" rows={report.rfis} />
              <RowTable title="Outstanding Submittals" rows={report.submittals} />
              <RowTable title="Change Orders" rows={report.changeOrders} /></PreviewSection>}

            <PreviewSection title="Items Impacting / Delaying Project Schedule">
              {filteredDelays.length > 0 ? <div className="text-sm space-y-1">{filteredDelays.map((d, i) => <div key={i} className="flex gap-2"><span className="flex-shrink-0 w-5">{i + 1}.</span><span className="flex-1">{d}</span></div>)}</div> : <p className="text-sm italic text-slate-500">None.</p>}
            </PreviewSection>

            <PreviewSection title="Owner Action Items">
              {filteredOwnerActions.length > 0 ? <div className="text-sm space-y-1">{filteredOwnerActions.map((d, i) => <div key={i} className="flex gap-2"><span className="flex-shrink-0 w-5">{i + 1}.</span><span className="flex-1">{d}</span></div>)}</div> : <div className="text-sm flex gap-2"><span className="flex-shrink-0 w-5">1.</span><span className="flex-1">None at this time</span></div>}
            </PreviewSection>
          </div>

          {report.photos && report.photos.length > 0 && (
            <div className="page-break">
              <h2 className="text-lg font-bold text-center border-b-2 border-orange-600 pb-1 mb-4">PROJECT PHOTOS</h2>
              <div className="grid grid-cols-2 gap-4">
                {report.photos.map(p => (
                  <div key={p.id} className="avoid-break">
                    <div className="w-full overflow-hidden bg-slate-100" style={{aspectRatio: '4 / 3'}}>
                      <img src={p.url || p.data} alt="" crossOrigin="anonymous" className="w-full h-full object-cover" />
                    </div>
                    {p.caption && <div className="font-semibold text-sm mt-1">{p.caption}</div>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {report.scheduleImages && report.scheduleImages.length > 0 && report.scheduleImages.map((img, i) => (
            <div key={img.id} className="page-break schedule-page">
              
              <img src={img.url || img.data} alt={`Schedule page ${i + 1}`} crossOrigin="anonymous" className="w-full" />
            </div>
          ))}

          <div className="hidden">
            Confidential | {project.customerName || project.name} | Weekly Project Update
          </div>
        </div>
      </div>
    </div>
  );
}

function addDays(dateStr, n) { const d = new Date(dateStr + 'T00:00:00'); d.setDate(d.getDate() + n); return d.toISOString().split('T')[0]; }

function PreviewSection({ title, children, upper }) {
  return (
    <div className="mb-4 avoid-break">
      <h2 className={`font-bold text-slate-800 border-b-2 border-orange-600 pb-1 mb-2 text-sm ${upper ? 'uppercase' : ''}`}>{title}</h2>
      {children}
    </div>
  );
}

function RowTable({ title, rows }) {
  if (!rows || rows.length === 0) return null;
  return (
    <div className="mb-3">
      <div className="bg-slate-700 text-white text-xs font-bold px-2 py-1 rounded-t">{title}</div>
      <table className="w-full text-xs border-collapse">
        <thead><tr className="bg-slate-100"><th className="border border-slate-700 p-1 text-left">#</th><th className="border border-slate-700 p-1 text-left">Description</th><th className="border border-slate-700 p-1 text-left">Submitted</th><th className="border border-slate-700 p-1 text-left">Due</th><th className="border border-slate-700 p-1 text-left">Status</th></tr></thead>
        <tbody>{rows.map((r, i) => (
          <tr key={r.id || i}>
            <td className="border border-slate-700 p-1">{r.number}</td>
            <td className="border border-slate-700 p-1 font-semibold">{r.description}</td>
            <td className="border border-slate-700 p-1">{r.submitted ? fmtShort(r.submitted) : ''}</td>
            <td className="border border-slate-700 p-1">{r.due ? fmtShort(r.due) : ''}</td>
            <td className={`border border-slate-700 p-1 font-semibold ${r.status === 'Closed' ? 'text-green-700' : r.status === 'Open' ? 'text-red-700' : 'text-amber-700'}`}>{r.status}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

export default function App() {
  return (
    <AuthGate>
      <AppInner />
    </AuthGate>
  );
}
