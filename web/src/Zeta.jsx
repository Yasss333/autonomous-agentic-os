import { useEffect, useRef, useState } from 'react'
import { buildEvents, SampleChat, sampleIcons } from './Studio.jsx'
import samples from './studio-samples.json'
import { ArrowUpIcon, ArrowUpRightIcon, CalendarCheckIcon, ListChecksIcon, ReceiptIcon, SparkleIcon, SquaresFourIcon, TreeStructureIcon } from '@phosphor-icons/react'
import './zeta.css'
import { api } from './api.js'

const starters = [
  ['Project tracker', 'Build a project tracker with name, owner, due date, and status: planned, in progress, or done.', ListChecksIcon],
  ['Team expenses', 'Build an expense tracker with expense, amount, category, date, and whether it has been reimbursed.', ReceiptIcon],
  ['Event planning', 'Build an event checklist with task, owner, deadline, priority, and a checkbox for done.', CalendarCheckIcon],
]
const labels = { inspect: 'Read request', generate: 'Generate app', validate: 'Validate schema', repair: 'Repair', ready: 'Preview ready', applied: 'Applied', error: 'Build stopped', discarded: 'Draft discarded' }
const sampleCopy = {
  crm: ['Follow up. Win more.', 'See your pipeline, find warm leads, and make the next move.', 'leads ready to explore'],
  expenses: ['Make every expense clear.', 'Explore spending, spot patterns, and track reimbursements.', 'expenses ready to explore'],
  inventory: ['Stay ahead of low stock.', 'See what is running low and turn stock levels into a plan.', 'products ready to explore'],
}

function AgentTrace({ steps, busy }) {
  const phases = []
  for (const step of steps) {
    if (step.kind === 'generate') phases.push({ step, children: [] })
    else if (['validate', 'repair'].includes(step.kind) && phases.at(-1)?.children) phases.at(-1).children.push(step)
    else phases.push({ step })
  }
  return (
    <details className="zeta-trace" open>
      <summary><TreeStructureIcon aria-hidden="true" /> Agent trace <small>{busy ? 'Running' : `${steps.length} events`}</small></summary>
      <ol>
        {phases.map(({ step, children }, index) => (
          <li key={index} className={`zeta-trace-${step.kind}`}>
            <strong>{labels[step.kind]}</strong><p>{step.message}</p>
            {!!children?.length && <ul>{children.map((child, i) => <li key={i}><strong>{labels[child.kind]}</strong><p>{child.message}</p></li>)}</ul>}
          </li>
        ))}
        {busy && <li className="zeta-working">Working…</li>}
      </ol>
    </details>
  )
}

function RecordInput({ field, value }) {
  if (field.type === 'select') {
    return <select name={field.key} defaultValue={value ?? ''}>
      <option value="">Choose {field.label.toLowerCase()}</option>
      {field.options.map((option) => <option key={option}>{option}</option>)}
    </select>
  }
  if (field.type === 'checkbox') return <input name={field.key} type="checkbox" defaultChecked={value === true} />
  const numeric = field.type === 'number' || field.type === 'currency'
  return <input name={field.key} type={numeric ? 'number' : field.type} step={numeric ? 'any' : undefined}
    maxLength={field.type === 'text' ? 300 : undefined} defaultValue={value ?? ''} />
}

function AppPreview({ app, rows, onRows, draft }) {
  const [editing, setEditing] = useState(null)
  const [showForm, setShowForm] = useState(false)

  function save(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const values = Object.fromEntries(app.fields.map(({ key, type }) => [
      key, type === 'checkbox' ? form.has(key) : String(form.get(key) ?? '').trim(),
    ]))
    if (Object.values(values).every((value) => value === '')) return
    onRows((current) => editing
      ? current.map((row) => row.id === editing.id ? { ...row, values: { ...row.values, ...values } } : row)
      : [...current, { id: crypto.randomUUID(), values }])
    setEditing(null)
    setShowForm(false)
  }

  return (
    <div className="zeta-app">
      <div className="zeta-app-title">
        <div><h2>{app.name}</h2><p>{app.description}</p></div>
        {!draft && !showForm && <button className="zeta-primary" type="button" onClick={() => { setEditing(null); setShowForm(true) }}>+ Add {app.entity.toLowerCase()}</button>}
      </div>
      {showForm && !draft && (
        <form className="zeta-record-form" key={editing?.id ?? 'new'} onSubmit={save}>
          {app.fields.map((field) => <label key={field.key}><span>{field.label}</span><RecordInput field={field} value={editing?.values[field.key]} /></label>)}
          <div><button className="zeta-primary">Save record</button> <button type="button" className="zeta-secondary" onClick={() => setShowForm(false)}>Cancel</button></div>
        </form>
      )}
      <div className="zeta-records">
        <table aria-label={`${app.entity} records`}>
          <thead><tr>{app.fields.map((field) => <th key={field.key} scope="col">{field.label}</th>)}{!draft && <th scope="col">Actions</th>}</tr></thead>
          <tbody>{rows.map((row) => <tr key={row.id}>
            {app.fields.map(({ key, type }) => <td key={key}>{type === 'checkbox' && typeof row.values[key] === 'boolean' ? (row.values[key] ? 'Yes' : 'No') : row.values[key] || '—'}</td>)}
            {!draft && <td className="zeta-actions">
              <button type="button" onClick={() => { setEditing(row); setShowForm(true) }}>Edit</button>
              <button type="button" onClick={() => { if (editing?.id === row.id) { setEditing(null); setShowForm(false) }; onRows((current) => current.filter((item) => item.id !== row.id)) }}>Delete</button>
            </td>}
          </tr>)}</tbody>
        </table>
        {!rows.length && <p>No records yet. {draft ? 'Apply the draft to start adding records.' : 'Add a record to get started.'}</p>}
      </div>
    </div>
  )
}

export function Zeta({ userId, active = true, theme = 'light', onToggleTheme, mode = 'assistant', onOpenAssistant, crmNavigation }) {
  const [selected, setSelected] = useState(null)
  const [opened, setOpened] = useState([])
  const showingApps = mode === 'apps'
  const storageKey = `agentic-os:zeta:${userId}`
  const [project, setProject] = useState({ app: null, rows: [] })
  const [loaded, setLoaded] = useState(false)
  const [saveStatus, setSaveStatus] = useState('Loading saved app…')
  const saveQueue = useRef(Promise.resolve())
  const [draft, setDraft] = useState(null)
  const [prompt, setPrompt] = useState('')
  const [runs, setRuns] = useState([])
  const [ask, setAsk] = useState(true)
  const [busy, setBusy] = useState(false)
  const [showSpec, setShowSpec] = useState(false)
  const [storageError, setStorageError] = useState(false)
  const controller = useRef(null)
  const transcript = useRef(null)
  const input = useRef(null)
  const preview = draft?.app ?? project.app

  useEffect(() => () => controller.current?.abort(), [])
  useEffect(() => {
    api('/zeta/project').then(data => { setProject(data); setLoaded(true); setSaveStatus('Saved to your account') })
      .catch(() => { setStorageError(true); setSaveStatus('Could not load your app. Reload to retry.') })
  }, [userId])
  useEffect(() => {
    if (!loaded) return
    setSaveStatus('Saving…')
    let current = true
    saveQueue.current = saveQueue.current.catch(() => {}).then(() => api('/zeta/project', {method:'PUT',body:project}))
    saveQueue.current.then(() => { if(current){setSaveStatus('Saved to your account');setStorageError(false)} })
      .catch(() => { if(current){setSaveStatus('Save failed. Keep this page open and retry.');setStorageError(true)} })
    return () => { current = false }
  }, [project, loaded])
  useEffect(() => { if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight }, [runs])

  function append(id, step) {
    setRuns((current) => current.map((run) => run.id === id ? { ...run, steps: [...run.steps, step] } : run))
  }

  function apply(id, app) {
    setProject((current) => ({ ...current, app }))
    setDraft(null)
    setShowSpec(false)
    append(id, { kind: 'applied', message: 'The new app is live in your workspace.' })
  }

  async function submit(event) {
    event.preventDefault()
    if (!loaded || controller.current || draft || prompt.trim().length < 3) return
    const id = crypto.randomUUID()
    const request = prompt.trim()
    const abort = new AbortController()
    controller.current = abort
    setBusy(true)
    setPrompt('')
    setRuns((current) => [...current, { id, prompt: request, steps: [] }])
    try {
      let finished = false
      for await (const { kind, message, app } of buildEvents({ prompt: request, current: project.app }, abort.signal, '/zeta/build')) {
        append(id, { kind, message })
        if (kind === 'ready') {
          finished = true
          if (ask) { setDraft({ id, app }); setShowSpec(false) }
          else apply(id, app)
        } else if (kind === 'error') {
          finished = true
          setPrompt(request)
        }
      }
      if (!finished) throw new Error('The connection ended before Zeta finished building.')
    } catch (error) {
      if (!abort.signal.aborted) { append(id, { kind: 'error', message: error.message }); setPrompt(request) }
    } finally {
      controller.current = null
      if (!abort.signal.aborted) setBusy(false)
    }
  }

  return (
    <div className="zeta">
      <header className="zeta-heading">
        <span className="zeta-mark" aria-hidden="true"><SparkleIcon /></span>
        <div><h1>{showingApps ? 'Apps' : 'Zeta'}</h1><p>{showingApps ? 'Open a sample app and make it yours with Zeta.' : 'Create a custom record tracker. Describe the fields you need.'}</p></div>
        {project.app && <span className="zeta-project">{project.app.name}</span>}
      </header>
      <section className="zeta-samples" hidden={!showingApps} aria-labelledby="zeta-samples-title">
        <div className="zeta-samples-heading">
          <div><span className="zeta-eyebrow">TRY OUR SAMPLE APPS</span>
            <h2 id="zeta-samples-title">A running start for your next idea.</h2>
            <p>Open an app with sample data. Make it yours with Zeta.</p>
          </div>
          <button type="button" className="zeta-secondary"
            onClick={() => onOpenAssistant?.()}>Build your own app <ArrowUpRightIcon aria-hidden="true" /></button>
        </div>
        <nav className="zeta-sample-grid" aria-label="Try a sample app">
          {Object.entries(samples).map(([id, sample]) => {
            const Icon = sampleIcons[id]
            const [headline, description, recordLabel] = sampleCopy[id]
            return <button key={id} type="button" className={`zeta-sample-card studio-${sample.palette}`}
              aria-pressed={selected === id} onClick={() => {
                setSelected(id)
                setOpened((current) => current.includes(id) ? current : [...current, id])
              }}>
              <span className="zeta-sample-top"><span className="studio-appicon"><Icon size={24} aria-hidden="true" /></span><span>Ready to explore</span></span>
              <strong>{sample.name}</strong><span className="zeta-sample-headline">{headline}</span>
              <span className="zeta-sample-description">{description}</span>
              <span className="zeta-sample-data"><b>{sample.rows.length}</b> {recordLabel}</span>
              <span className="zeta-sample-cta">{selected === id ? 'Exploring' : 'Try'} {sample.name} <ArrowUpRightIcon aria-hidden="true" /></span>
            </button>
          })}
        </nav>
      </section>
      {showingApps && selected === 'crm' && crmNavigation}
      {opened.map((id) => <div key={id} className="zeta-sample-workspace studio" hidden={!showingApps || selected !== id}>
        <SampleChat id={id} sample={samples[id]} userId={userId} active={active && showingApps && selected === id} theme={theme} onToggleTheme={onToggleTheme} />
      </div>)}
      <div className="zeta-layout" hidden={showingApps}>
        <section className="zeta-chat" aria-label="Zeta assistant">
          <header className="zeta-panel-head"><h2>Assistant</h2><span>Schema builder</span></header>
          <div className="zeta-transcript" ref={transcript} role="log" aria-label="Conversation">
            {!runs.length && (
              <div className="zeta-welcome">
                <span className="zeta-spark" aria-hidden="true"><SparkleIcon /></span>
                <h2>{project.app ? `What should change in ${project.app.name}?` : 'What would you like to build?'}</h2>
                <p>{project.app ? 'Describe the fields you want to add or refine.' : 'Describe an app for managing records, or start with an idea below.'}</p>
                {!project.app && <div className="zeta-starters">{starters.map(([label, example, Icon]) => (
                  <button key={label} type="button" onClick={() => { setPrompt(example); input.current?.focus() }}><Icon aria-hidden="true" />{label}<ArrowUpRightIcon aria-hidden="true" /></button>
                ))}</div>}
              </div>
            )}
            {runs.map((run) => <article key={run.id} className="zeta-turn"><p className="zeta-prompt">{run.prompt}</p><AgentTrace steps={run.steps} busy={busy && run.id === runs.at(-1)?.id} /></article>)}
          </div>
          {draft && <div className="zeta-review"><strong>Review your draft</strong><div>
            <button type="button" className="zeta-secondary" onClick={() => { append(draft.id, { kind: 'discarded', message: 'The workspace kept its active version.' }); setDraft(null); setShowSpec(false) }}>Discard</button>
            <button type="button" className="zeta-primary" onClick={() => apply(draft.id, draft.app)}>Apply app</button>
          </div></div>}
          <form className="zeta-compose" onSubmit={submit}>
            <textarea ref={input} aria-label="Ask Zeta" rows={3} maxLength={1600} placeholder={project.app ? 'Describe a change…' : 'Describe the app you want to build…'} value={prompt} onChange={(event) => setPrompt(event.target.value)} />
            <div className="zeta-compose-bar"><label><input type="checkbox" checked={ask} disabled={busy || !!draft} onChange={(event) => setAsk(event.target.checked)} /> Ask before applying</label>
              <button className="zeta-primary" disabled={!loaded || busy || !!draft || prompt.trim().length < 3}>{busy ? 'Building…' : 'Build'} <ArrowUpIcon aria-hidden="true" /></button>
            </div>
          </form>
        </section>
        <section className="zeta-preview" aria-label="Application preview">
          <header className="zeta-panel-head"><h2>App preview</h2>{preview && <div className="zeta-view-toggle" role="group" aria-label="Preview mode">
            <button type="button" aria-pressed={!showSpec} onClick={() => setShowSpec(false)}>Preview</button>
            <button type="button" aria-pressed={showSpec} onClick={() => setShowSpec(true)}>App spec</button>
          </div>}</header>
          <div className="zeta-preview-body"><p role="status">{saveStatus}</p>
            {storageError && <p role="status" className="zeta-storage-error">Changes are not saved. Keep this page open.</p>}
            {storageError && loaded && <button onClick={() => setProject(p => ({...p}))}>Retry save</button>}
            {preview ? <>
              <div className="zeta-preview-status"><span />{draft ? 'Draft preview' : 'Active app'}</div>
              {showSpec ? <pre className="zeta-code">{JSON.stringify(preview, null, 2)}</pre> : <AppPreview key={draft ? 'draft' : 'active'} app={preview} rows={project.rows} draft={!!draft} onRows={(update) => setProject((current) => ({ ...current, rows: update(current.rows) }))} />}
            </> : <div className="zeta-preview-empty"><span aria-hidden="true"><SquaresFourIcon /></span><h3>Your app will appear here</h3><p>Send a prompt to get started.</p></div>}
          </div>
        </section>
      </div>
    </div>
  )
}
