'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { area as turfArea, booleanValid, bbox, featureCollection, intersect, polygon, squareGrid } from '@turf/turf';
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import { ArrowLeft, ArrowRight, Check, ChevronRight, CircleHelp, Crosshair, MapPin, Minus, MousePointer2, RotateCcw, ShieldCheck, Sparkles, X } from 'lucide-react';
import Link from 'next/link';
import { Brand } from '@/components/brand';
import { createClient } from '@/lib/supabase/client';
import { SearchOperationMap, type LngLat, type SectorFeature } from '@/components/map/search-operation-map';
import { useI18n } from '@/lib/i18n';
import { LanguageSwitcher } from '@/components/language-switcher';

const featureOptions = [['child','form.feature.child'],['dementia','form.feature.dementia'],['unfamiliar','form.feature.unfamiliar'],['medical','form.feature.medical']] as const;
type Mode = 'location' | 'boundary' | 'pan';
type SearchPolygon = Feature<Polygon>;
type Sectors = FeatureCollection<Polygon | MultiPolygon, { code: string; coverage_pct: number }>;
const emptySectors: Sectors = { type: 'FeatureCollection', features: [] };

export function NewSearchForm() {
  const {t}=useI18n();
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('location');
  const [location, setLocation] = useState<LngLat | null>(null);
  const [boundaryPoints, setBoundaryPoints] = useState<LngLat[]>([]);
  const [area, setArea] = useState<SearchPolygon | null>(null);
  const [sectors, setSectors] = useState<Sectors>(emptySectors);
  const [sectorSize, setSectorSize] = useState(100);
  const [name, setName] = useState('');
  const [age, setAge] = useState('');
  const [lastSeen, setLastSeen] = useState('');
  const [description, setDescription] = useState('');
  const [clothing, setClothing] = useState('');
  const [publicArea, setPublicArea] = useState('');
  const [features, setFeatures] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const coordinateLabel = useMemo(() => location ? `${location[1].toFixed(5)}° N, ${location[0].toFixed(5)}° E` : t('form.location.prompt'), [location,t]);
  const areaSqKm = useMemo(() => area ? Math.round(turfArea(area) / 1_000_000 * 100) / 100 : 0, [area]);

  function addBoundaryPoint(point: LngLat) {
    setBoundaryPoints(old => area ? [point] : old.length >= 20 ? old : [...old, point]);
    setArea(null); setSectors(emptySectors); setMessage('');
  }

  function finishBoundary() {
    if (boundaryPoints.length < 3) { setMessage(t('form.error.area')); return; }
    try {
      const shape = polygon([[...boundaryPoints, boundaryPoints[0]]]);
      if (!booleanValid(shape)) { setMessage(t('form.error.invalid')); return; }
      setArea(shape); setMode('pan'); setMessage(''); regenerateSectors(sectorSize, shape, false);
    } catch { setMessage(t('form.error.boundary')); }
  }

  function undoBoundaryPoint() { setBoundaryPoints(old => old.slice(0, -1)); if (area) { setArea(null); setSectors(emptySectors); } }

  function clearBoundary() { setBoundaryPoints([]); setArea(null); setSectors(emptySectors); setMessage(t('form.area.cleared')); }

  function regenerateSectors(size: number, boundary: SearchPolygon | null, updateSize = true) {
    if (updateSize) setSectorSize(size);
    if (!boundary) return;
    try {
      const grid = squareGrid(bbox(boundary), size / 1000, { units: 'kilometers' });
      if (grid.features.length > 1200) { setSectors(emptySectors); setMessage(t('form.error.sectors')); return; }
      const clips = grid.features.map(cell => intersect(featureCollection([cell, boundary]))).filter((shape): shape is SectorFeature => Boolean(shape));
      const numbered = clips.map((shape, i) => ({ ...shape, properties: { code: `S-${String(i+1).padStart(3,'0')}`, coverage_pct: 0 } }));
      setSectors({ type: 'FeatureCollection', features: numbered }); setMessage('');
    } catch { setMessage(t('form.error.grid')); }
  }

  async function createSearch() {
    setMessage('');
    if (!name.trim() || !location || !lastSeen) { setMessage(t('form.missing')); return; }
    if (!area || sectors.features.length === 0) { setMessage(t('form.boundary')); return; }
    setBusy(true);
    try {
      const supabase = createClient();
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user) { setMessage(t('form.auth')); setBusy(false); return; }
      const { data, error } = await supabase.rpc('create_search_operation', {
        p_subject_name: name.trim(), p_subject_age: age ? Number(age) : null,
        p_description: description.trim(), p_clothing: clothing.trim(), p_features: features,
        p_last_seen_at: new Date(lastSeen).toISOString(),
        p_last_seen_geojson: { type: 'Point', coordinates: location },
        p_area_geojson: area.geometry,
        p_public_area: publicArea.trim(), p_sector_size_m: sectorSize,
        p_sectors_geojson: sectors.features.map(f => ({ type: 'Feature', geometry: f.geometry, properties: f.properties })),
      });
      if (error) throw error;
      void fetch('/api/telegram/notify-search',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({search_id:data}),keepalive:true}).catch(()=>undefined);
      router.push(`/searches/${data}`);
    } catch (error) {
      setMessage(t('form.create.error'));
    } finally { setBusy(false); }
  }

  function toggleFeature(value: string) { setFeatures(old => old.includes(value) ? old.filter(x => x !== value) : [...old, value]); }

  return <main className="workspace-page new-search-page">
    <header className="workspace-header"><Brand/><div className="lost-header-actions"><LanguageSwitcher/><Link href="/" className="back-link"><ArrowLeft size={15}/> {t('nav.back')}</Link></div></header>
    <div className="form-shell form-shell-wide">
      <div className="section-kicker">{t('form.kicker')}</div>
      <div className="new-search-heading"><div><h1>{t('form.create')}</h1><p className="page-intro">{t('form.intro')}</p></div><div className="step-indicator"><span className="step-current">01</span><i/><span>02</span><i/><span>03</span><small>{t('form.step')}</small></div></div>
      <div className="creation-layout">
        <section className="form-card search-details-card">
          <div className="form-section-title"><span>01</span><div><b>{t('form.subject')}</b><small>{t('form.subject.help')}</small></div></div>
          <label>{t('form.name')}<input value={name} onChange={e=>setName(e.target.value)} placeholder={t('form.name.placeholder')} maxLength={160}/></label>
          <div className="input-row"><label>{t('form.age')}<input type="number" min="0" max="120" value={age} onChange={e=>setAge(e.target.value)} placeholder={t('form.age')}/></label><label>{t('form.last_seen')}<input type="datetime-local" value={lastSeen} onChange={e=>setLastSeen(e.target.value)}/></label></div>
          <label>{t('form.clothing')}<input value={clothing} onChange={e=>setClothing(e.target.value)} placeholder={t('form.clothing.placeholder')} maxLength={500}/></label>
          <label>{t('form.description')}<textarea rows={3} value={description} onChange={e=>setDescription(e.target.value)} placeholder={t('form.description.placeholder')} maxLength={1500}/></label>
          <div className="feature-select"><span>{t('form.features')}</span><div>{featureOptions.map(([value,key])=><button type="button" key={value} className={features.includes(value)?'feature-chip active':''} onClick={()=>toggleFeature(value)}>{features.includes(value)&&<Check size={12}/>} {t(key)}</button>)}</div></div>
          <div className="form-section-title area-title"><span>02</span><div><b>{t('form.area')}</b><small>{t('form.area.help')}</small></div></div>
          <label>{t('form.public_area')} <small className="optional">· {t('form.public_area.help')}</small><input value={publicArea} onChange={e=>setPublicArea(e.target.value)} placeholder={t('form.public_example')} maxLength={100}/></label>
          <div className="private-note"><ShieldCheck size={15}/>{t('form.privacy')}</div>
        </section>
        <section className="map-workspace">
          <div className="map-instructions"><div className="map-instruction-icon"><MapPin size={16}/></div><div><b>{t('form.location')}</b><small>{coordinateLabel}</small></div><button type="button" title={t('form.clear')} onClick={()=>setLocation(null)}><X size={15}/></button></div>
          <div className="operation-map"><SearchOperationMap mode={mode} location={location} boundaryPoints={boundaryPoints} sectors={sectors} onLocation={setLocation} onBoundaryPoint={addBoundaryPoint}/><div className="map-toolbox"><button className={mode==='location'?'selected':''} onClick={()=>setMode('location')} type="button"><Crosshair size={15}/> {t('form.map.point')}</button><button className={mode==='boundary'?'selected':''} onClick={()=>{setMode('boundary');setMessage(t('form.point.instruction'))}} type="button"><MapPin size={15}/> {t('form.map.draw')}</button><button className={mode==='pan'?'selected':''} onClick={()=>setMode('pan')} type="button"><MousePointer2 size={15}/> {t('form.map.pan')}</button></div><div className="map-attribution-note"><a href="https://2gis.kz" target="_blank" rel="noopener noreferrer">2GIS</a></div></div>
          <div className="area-tools"><div className="area-state"><span className={`area-state-dot ${area?'ready':''}`}/><span>{area?`${areaSqKm} ${t('form.area.km2')} · ${sectors.features.length} ${t('form.area.sectors')}`:boundaryPoints.length?`${boundaryPoints.length} ${t('form.area.points')} · ${t('form.area.remaining')} ${Math.max(0,3-boundaryPoints.length)}`:t('form.area.none')}</span></div><div className="area-buttons">{boundaryPoints.length>0&&<button type="button" className="icon-text-button" onClick={undoBoundaryPoint}><RotateCcw size={13}/> {t('form.area.undo')}</button>}{area&&<button type="button" className="icon-text-button" onClick={clearBoundary}><X size={13}/> {t('form.area.reset')}</button>}{boundaryPoints.length>=3&&!area&&<button type="button" className="finish-area" onClick={finishBoundary}><Check size={13}/> {t('form.area.finish')}</button>}</div></div>
          {area&&<div className="sector-settings"><div><b>{t('form.sector_size')}</b><small>{t('form.sector_auto')}</small></div><select value={sectorSize} onChange={e=>regenerateSectors(Number(e.target.value),area)}><option value={50}>50 × 50 m</option><option value={100}>100 × 100 m</option><option value={150}>150 × 150 m</option><option value={200}>200 × 200 m</option></select></div>}
          {area&&sectors.features.length>0&&<div className="smart-hint"><Sparkles size={14}/><span>{t('form.sectors_hint')}</span></div>}
          {message&&<div className="form-error" role="status"><CircleHelp size={14}/>{message}</div>}
          <button className="button button-dark create-search-button" onClick={createSearch} disabled={busy}><span>{busy?t('form.saving'):t('form.create')}</span><ArrowRight size={15}/></button>
          <p className="map-disclaimer">{t('form.map.disclaimer')}</p>
        </section>
      </div>
      <div className="creation-footer"><span><Minus size={13}/> {t('form.footer')}</span><span>{t('form.footer')}</span></div>
    </div>
  </main>;
}
