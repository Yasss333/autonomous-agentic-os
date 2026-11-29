import { useEffect, useRef, useState } from 'react'
import { api } from './api.js'
import { LeadPicker } from './LeadPicker.jsx'
import { SparkleIcon, ArrowRightIcon, CheckCircleIcon, CircleIcon, WarningCircleIcon } from '@phosphor-icons/react'
import './crm-studio.css'

const running = new Set(['queued', 'generating', 'testing', 'repairing'])
const prompts = ['Help me follow up with neglected leads.', 'Build a pipeline summary grouped by stage.', 'Create a tool to qualify selected leads and add an activity note.']
const names = {created:'Request queued', status:'Worker started', claimed:'Worker started', generating:'Generate Python', testing:'Sandbox QA', qa_failed:'QA failed', repairing:'Repair code', qa_passed:'QA passed', result:'Build result'}

function ResultView({ data }) {
  if (!data) return null
  const rows = Array.isArray(data.rows) ? data.rows : []
  const columns = rows.length && typeof rows[0] === 'object' && rows[0] !== null ? Object.keys(rows[0]).slice(0, 8) : []
  return <div className="feature-result"><p>{data.summary || data.message || 'Execution completed.'}</p>
    {columns.length > 0 && <div className="table-scroll"><table><thead><tr>{columns.map(c=><th key={c}>{c.replaceAll('_',' ')}</th>)}</tr></thead><tbody>{rows.map((row,i)=><tr key={i}>{columns.map(c=><td key={c}>{typeof row[c] === 'object' ? JSON.stringify(row[c]) : String(row[c] ?? '—')}</td>)}</tr>)}</tbody></table></div>}
    <details><summary>Result details</summary><pre>{JSON.stringify(data,null,2)}</pre></details>
  </div>
}

function GeneratedForm({ version, name, onRun, preview=false }) {
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const properties=version.input_schema?.properties || {}
  const [leadReady,setLeadReady]=useState(!properties.lead_id)
  const contract=version.qa_result?.acceptance || version.acceptance
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError('')
    const form = new FormData(event.currentTarget)
    const input = Object.fromEntries(Object.entries(properties).filter(([key,field])=>field.type==='boolean'||form.get(key)!=='').map(([key,field])=>[key,
      field.type === 'boolean' ? form.has(key) : ['number','integer'].includes(field.type) ? Number(form.get(key)) : form.get(key)]))
    try { const result=await api(`/tools/${name}/invoke`,{method:'POST',body:{input,idempotency_key:crypto.randomUUID()}}); onRun(result.run_id) }
    catch(e){setError(e.message)} finally{setBusy(false)}
  }
  return <form onSubmit={submit} className="generated-form">
    {(version.ui_spec?.components || []).filter(c=>['heading','text'].includes(c.type)).map((c,i)=><p key={i}>{c.text}</p>)}
    {Object.entries(properties).map(([key,field])=>key==='lead_id'?<LeadPicker key={key} required={version.input_schema?.required?.includes(key)} disabled={preview} onReady={setLeadReady}/>:<label key={key}>{field.title || key.replaceAll('_',' ')}
      {field.enum ? <select name={key} defaultValue={field.default ?? field.enum[0]}>{field.enum.map(v=><option key={v} value={v}>{String(v)}</option>)}</select>
      : field.type==='boolean' ? <input name={key} type="checkbox" defaultChecked={field.default ?? false}/>
      : <input name={key} type={['integer','number'].includes(field.type)?'number':field.format==='date'?'date':'text'} min={field.minimum} max={field.maximum} step={field.type==='number'?'any':undefined} defaultValue={field.default ?? ''} required={version.input_schema?.required?.includes(key)} />}
      {field.description && <small>{field.description}</small>}</label>)}
    {contract&&<p className="feature-effect">Creates follow-up tasks for new, contacted or qualified leads matching your inputs. Skips missing dates and leads with open tasks. At most 50 tasks per run.</p>}
    {version.qa_result?.independent_checks?.length>0&&<small>Passed {version.qa_result.independent_checks.length} independent acceptance checks.</small>}
    {error && <p role="alert" className="error">{error}</p>}
    <button className="button" disabled={preview || busy || !leadReady}>{preview?'Activate to use this feature':busy?'Starting…':'Run feature'}</button>
    {!preview && <small>Runs on saved CRM records. Any permitted changes are saved to your workspace.</small>}
  </form>
}

export function CRMStudio({ onDataChanged }) {
  const [messages,setMessages]=useState([])
  const [text,setText]=useState('')
  const [plan,setPlan]=useState(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [runId,setRunId]=useState(null)
  const [run,setRun]=useState(null)
  const [status,setStatus]=useState(null)
  const [tools,setTools]=useState([])
  const [history,setHistory]=useState([])
  const [activeTool,setActiveTool]=useState(null)
  const [toolDetails,setToolDetails]=useState(null)
  const [pane,setPane]=useState('chat')
  const [notice,setNotice]=useState('')
  const [revision,setRevision]=useState(null)
  const [connectionError,setConnectionError]=useState('')
  const transcript=useRef(null)
  useEffect(()=>{if(transcript.current)transcript.current.scrollTop=transcript.current.scrollHeight},[messages,plan,busy])

  async function refresh() {
    try {
      const [s,t,h]=await Promise.all([api('/status'),api('/tools'),api('/runs?limit=10')])
      setStatus(s); setTools(t.tools); setHistory(h.items);setConnectionError('')
    }catch(e){setConnectionError(e.message)}
  }
  useEffect(()=>{refresh(); const timer=setInterval(refresh,5000); return()=>clearInterval(timer)},[])
  useEffect(()=>{
    if(!runId)return
    let disposed=false, timer
    async function poll(){try{const next=await api(`/runs/${runId}`); if(disposed)return; setRun(next)
      if(running.has(next.status))timer=setTimeout(poll,1500)
      else {refresh(); if(next.status==='succeeded')onDataChanged()}
    }catch(e){if(!disposed){setError(e.message);timer=setTimeout(poll,3000)}}}
    poll(); return()=>{disposed=true;clearTimeout(timer)}
  },[runId])
  useEffect(()=>{setToolDetails(null); if(activeTool)api(`/tools/${activeTool}`).then(setToolDetails).catch(e=>setError(e.message))},[activeTool,notice])

  async function ask(event){
    event.preventDefault(); if(!text.trim())return
    const next=[...messages,{role:'user',content:text.trim()}].slice(-10)
    setMessages(next);setText('');setBusy(true);setError('');setPlan(null)
    try{const result=await api('/assistant/plan',{method:'POST',body:{messages:next},signal:AbortSignal.timeout(145000)});setPlan(result);setMessages([...next,{role:'assistant',content:[result.reply,...result.questions].join('\n')}])}
    catch(e){setError(e.message);setText(next.at(-1).content)}finally{setBusy(false)}
  }
  const approvedRequirement=plan?.acceptance ? `Build neglected_lead_followup: follow up with new, contacted or qualified leads inactive for at least ${plan.acceptance.default_days} days; tasks due in ${plan.acceptance.default_due_in_days} days. Allow one lead or all. Skip missing or invalid dates and leads with open tasks. Limit each run to 50 tasks.` : plan?.requirement
  async function build(){
    setBusy(true);setError('');setNotice('')
    try{const result=await api('/runs',{method:'POST',body:{acceptance:plan.acceptance,prompt:approvedRequirement+'\nAcceptance checks:\n'+plan.checks.join('\n'),base_tool:revision,credential_mode:'sponsored',idempotency_key:crypto.randomUUID()}});setRun(null);setRunId(result.run_id);setPane('preview');setPlan(null);setRevision(null)}
    catch(e){setError(e.message)}finally{setBusy(false)}
  }
  async function activate(){
    setBusy(true);setError('')
    try{const data=await api(`/tools/${run.bundle.name}`);const v=data.versions.find(v=>v.id===run.tool_version_id)
      await api(`/tools/${run.bundle.name}/activate`,{method:'POST',body:{version:v.version}})
      setNotice(`Version ${v.version} is active. Use the generated form below.`);setActiveTool(run.bundle.name);refresh()
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  async function rollback(){try{const result=await api(`/tools/${activeTool}/rollback`,{method:'POST',body:{}});setNotice(`Restored version ${result.version}. Existing CRM records are unchanged.`);refresh()}catch(e){setError(e.message)}}
  const activeVersion=toolDetails?.versions.find(v=>v.id===toolDetails.active_version_id)
  const working=run && running.has(run.status)
  const acceptanceValid=!plan?.acceptance || (Number.isInteger(plan.acceptance.default_days)&&plan.acceptance.default_days>=1&&plan.acceptance.default_days<=365&&Number.isInteger(plan.acceptance.default_due_in_days)&&plan.acceptance.default_due_in_days>=1&&plan.acceptance.default_due_in_days<=30)
  return <section className="crm-studio">
    <header className="crm-title"><div><span className="eyebrow">YOUR WORKING DEMO</span><h1>Build on your CRM</h1><p>Describe a change. Review the tests. Put it to work.</p></div><span className={`system-status ${status?.runner_online?'online':''}`}><CircleIcon weight="fill"/>{!status?'Checking worker…':status.runner_online?'Worker connected':'Worker offline'}</span></header>
    <div className="mobile-panes"><button aria-pressed={pane==='chat'} onClick={()=>setPane('chat')}>Conversation</button><button aria-pressed={pane==='preview'} onClick={()=>setPane('preview')}>Build & preview</button></div>
    {(error||connectionError) && <div role="alert" className="studio-error">{error||connectionError}<button onClick={()=>{setError('');setConnectionError('');refresh()}}>Retry connection</button></div>}
    <div className="crm-build-layout" data-pane={pane}>
      <section className="crm-chat"><header><SparkleIcon/><strong>Zeta</strong><small>CRM feature builder</small></header>
        <div className="crm-conversation" ref={transcript} role="log" aria-label="Conversation with Zeta">
          {!messages.length && <div className="crm-welcome"><h2>What would make your day easier?</h2><p>I can build views and actions over your leads, companies and tasks. I’ll ask questions when the details matter.</p><div>{prompts.map(p=><button key={p} onClick={()=>setText(p)}>{p}<ArrowRightIcon/></button>)}</div></div>}
          {messages.map((m,i)=><article key={i} className={`chat-message ${m.role}`}><small>{m.role==='user'?'You':'Zeta'}</small><p>{m.content}</p></article>)}
          {busy && <p role="status">Zeta is working…</p>}
          {plan?.ready && <div className="build-plan"><h3>Ready to build</h3><p>{approvedRequirement}</p>{plan.acceptance&&<fieldset className="acceptance-settings"><legend>Independent follow-up checks</legend><p>Only new/contacted/qualified leads; skip missing dates and open tasks; at most 50 changes. These rules are tested independently of the AI.</p><label>Default inactivity days<input type="number" min="1" max="365" value={plan.acceptance.default_days} onChange={e=>setPlan({...plan,acceptance:{...plan.acceptance,default_days:Number(e.target.value)}})}/></label><label>Default follow-up due in days<input type="number" min="1" max="30" value={plan.acceptance.default_due_in_days} onChange={e=>setPlan({...plan,acceptance:{...plan.acceptance,default_due_in_days:Number(e.target.value)}})}/></label></fieldset>}
          {!plan.acceptance&&<small>General feature: model-written tests and sandbox checks. Independent follow-up checks do not cover this request.</small>}<ul>{plan.checks.map(c=><li key={c}><CheckCircleIcon/>{c}</li>)}</ul><button className="button" onClick={build} disabled={busy||working||!status?.runner_online||!acceptanceValid}>Approve & build</button>{!acceptanceValid&&<p role="alert">Use 1–365 inactivity days and 1–30 days until due.</p>}<small>You’ll review the tested feature before activation.</small></div>}
        </div>
        <form onSubmit={ask} className="crm-compose"><label className="sr-only" htmlFor="crm-prompt">Describe your CRM feature</label><textarea id="crm-prompt" maxLength={4000} rows={3} value={text} onChange={e=>setText(e.target.value)} placeholder="Describe a feature, or answer Zeta’s questions…"/><div><small>Changes require your review.</small><button className="button" disabled={busy||working||!text.trim()}>Send <ArrowRightIcon/></button></div></form>
      </section>
      <section className="crm-build"><header><strong>Build & preview</strong><small>Real code · isolated execution</small></header>
        {!run && <div className="build-empty"><SparkleIcon size={30}/><h2>A feature, built around your work</h2><p>Your generated form, Python code and QA results will appear here.</p><ol><li>Clarify the request</li><li>Generate and test in a sandbox</li><li>Review and activate</li></ol></div>}
        {run && <div className="build-body"><div className="build-state"><strong>{working?'Building your feature':run.status==='awaiting_activation'?'Ready for your review':run.status.replaceAll('_',' ')}</strong>{working&&<button onClick={async()=>{await api(`/runs/${run.id}/cancel`,{method:'POST'});setRunId(null);setRun({...run,status:'cancelled'})}}>Cancel</button>}</div>
          <ol className="execution-graph" aria-label="Generation and QA progress">{run.events.map(e=><li key={e.seq} className={e.kind==='qa_failed'?'failed':e.kind==='repairing'?'repair':e.kind==='qa_passed'?'passed':''}>{e.kind==='qa_failed'?<WarningCircleIcon/>:e.kind==='qa_passed'?<CheckCircleIcon/>:<CircleIcon/>}<div><strong>{names[e.kind] || e.kind}</strong><p>{e.payload?.message || e.payload?.outcome?.replaceAll('_',' ') || e.payload?.status || ''}</p>{e.kind==='qa_passed'&&e.payload?.independent_checks?.length>0&&<p>Passed {e.payload.independent_checks.length} independent acceptance checks.</p>}{e.payload?.failures?.length>0&&<details><summary>View QA diagnostics ({e.payload.failures.length})</summary><pre>{e.payload.failures.join('\n')}</pre></details>}</div></li>)}</ol>
          {run.error_code && <p className="error">{run.error_code.replaceAll('_',' ')}. Adjust your request and try again. No feature was activated.</p>}
          {run.bundle?.source_code && <><h3>{run.bundle.description || run.bundle.name.replaceAll('_',' ')}</h3><details><summary>Generated Python</summary><pre>{run.bundle.source_code}</pre></details><GeneratedForm key={run.id} version={{...run.bundle,acceptance:run.input?.acceptance}} preview/>{run.status==='awaiting_activation'&&<button className="button" disabled={busy} onClick={activate}>Activate tested feature</button>}</>}
          <ResultView data={run.bundle?.display}/>
          {run.bundle?.operations_result && <p className="saved-result"><CheckCircleIcon/> Saved {run.bundle.operations_result.count} CRM changes. Open Leads or Tasks to see them.</p>}
        </div>}
        {notice&&<p className="saved-result" role="status">{notice}</p>}
        {tools.length>0 && <section className="installed-features"><h3>Your active features</h3><div className="feature-list">{tools.map(t=><button key={t.name} aria-pressed={activeTool===t.name} onClick={()=>setActiveTool(t.name)}>{t.name.replaceAll('_',' ')} <small>v{t.active_version}</small></button>)}</div>
          {activeVersion&&<><GeneratedForm key={activeVersion.id} name={activeTool} version={activeVersion} onRun={id=>{setRun(null);setRunId(id)}}/><div className="row"><button onClick={()=>{setRevision(activeTool);setText(`Revise the existing tool ${activeTool}, keeping that exact tool name. Current defaults: days=${activeVersion.input_schema?.properties?.days?.default ?? 7}, due_in_days=${activeVersion.input_schema?.properties?.due_in_days?.default ?? 1}. Change: `);setPane('chat')}}>Ask Zeta to revise</button><button disabled={!toolDetails.versions.some(v=>v.status==='passed'&&v.version<activeVersion.version)} onClick={rollback}>Restore previous version</button></div></>}
        </section>}
      </section>
    </div>
    {history.length>0&&<details className="build-history"><summary>Recent builds and runs ({history.length})</summary>{history.map(h=><button key={h.id} onClick={()=>{setRun(null);setRunId(h.id);setPane('preview')}}><span>{h.prompt?.slice(0,85)||'Run feature'}</span><small>{h.status.replaceAll('_',' ')}</small></button>)}</details>}
  </section>
}
