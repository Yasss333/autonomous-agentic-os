import { useEffect, useId, useState } from 'react'
import { api } from './api.js'

export function LeadPicker({ name='lead_id', required=false, disabled=false, onReady }) {
  const id = useId()
  const [query,setQuery] = useState('')
  const [result,setResult] = useState({items:[],total:0})
  const [selected,setSelected] = useState(null)
  const [loading,setLoading] = useState(!disabled)
  const [error,setError] = useState('')
  const [retry,setRetry] = useState(0)

  useEffect(()=>{
    if(disabled)return
    const controller = new AbortController()
    let disposed = false
    setLoading(true);setError('')
    const timer=setTimeout(async()=>{
      try {
        const data=await api(`/crm/leads?limit=25&search=${encodeURIComponent(query.trim())}`,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])})
        if(!disposed)setResult(data)
      } catch(e) {if(!disposed)setError(e.message)}
      finally {if(!disposed)setLoading(false)}
    },250)
    return()=>{disposed=true;clearTimeout(timer);controller.abort()}
  },[query,retry,disabled])
  useEffect(()=>{onReady(!loading&&!error&&(!query.trim()||!!selected))},[loading,error,query,selected,onReady])

  const options = selected && !result.items.some(item=>item.id===selected.id) ? [selected,...result.items] : result.items
  return <fieldset className="lead-picker" disabled={disabled}>
    <legend>Choose a lead{required?'':' (optional)'}</legend>
    <label htmlFor={`${id}-search`}>Search leads by name or email</label>
    <input id={`${id}-search`} type="search" maxLength={200} value={query} autoComplete="off"
      placeholder={disabled?'Available after activation':'Search your CRM…'}
      onChange={e=>{setQuery(e.target.value);setLoading(true)}} />
    <label htmlFor={`${id}-select`}>Lead to use</label>
    <select id={`${id}-select`} name={name} value={selected?.id || ''} required={required}
      disabled={disabled||loading||!!error} onChange={e=>setSelected(options.find(item=>item.id===e.target.value)||null)}>
      <option value="">{required?'Select a lead':query.trim()?'Select a matching lead':'All eligible leads'}</option>
      {options.map(lead=><option key={lead.id} value={lead.id}>{lead.name} · {lead.stage}{lead.email?` · ${lead.email}`:''}</option>)}
    </select>
    {loading&&!disabled&&<small role="status">Loading leads…</small>}
    {error&&<div role="alert">Could not load leads. <button type="button" onClick={()=>setRetry(n=>n+1)}>Retry lead search</button></div>}
    {!loading&&!error&&!disabled&&<small role="status">{selected?`Selected: ${selected.name}. Only this lead will be considered.`:query.trim()?result.total?`${result.total} matches. Choose a lead to continue.`:'No matching leads. Try another name.':'All eligible leads will be considered. Search to target just one.'}</small>}
    {selected&&<button type="button" onClick={()=>{setSelected(null);setQuery('');setLoading(true)}}>Clear selection</button>}
  </fieldset>
}
