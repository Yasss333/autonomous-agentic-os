import { useEffect, useRef, useState } from 'react'
import { MicrophoneIcon, StopIcon } from '@phosphor-icons/react'

const publicKey = import.meta.env.VITE_VAPI_PUBLIC_KEY?.trim()
const assistantId = import.meta.env.VITE_VAPI_ASSISTANT_ID?.trim()

export function VoiceAssistant({ appName, active = true, onTranscript }) {
  const call = useRef(null)
  const [status, setStatus] = useState('idle')
  const [error, setError] = useState('')
  const receiveTranscript = useRef(onTranscript)
  const [lastTranscript, setLastTranscript] = useState('')
  useEffect(() => { receiveTranscript.current = onTranscript }, [onTranscript])

  function endCall() {
    const session = call.current
    call.current = null
    session?.client?.stop()
    setStatus('idle')
  }

  useEffect(() => () => {
    const session = call.current
    call.current = null
    session?.client?.stop()
  }, [])
  useEffect(() => { if (!active) endCall() }, [active])

  async function startCall() {
    if (!active || !publicKey || !assistantId || call.current) return
    const session = {}
    call.current = session
    setStatus('connecting')
    setError('')

    function fail() {
      if (call.current !== session) return
      endCall()
      setError('Could not connect the voice call. Check microphone access and try again.')
    }

    try {
      const { default: Vapi } = await import('@vapi-ai/web')
      if (call.current !== session) return
      const client = new Vapi(publicKey)
      session.client = client
      client.on('call-start', () => {
        if (call.current === session) setStatus('connected')
        else client.stop()
      })
      client.on('call-end', () => {
        if (call.current !== session) return
        call.current = null
        setStatus('idle')
      })
      client.on('error', fail)
      client.on('message', (message) => {
        if (call.current !== session || message.type !== 'transcript'
            || message.role !== 'user' || message.transcriptType !== 'final'
            || typeof message.transcript !== 'string') return
        const text = message.transcript.trim().slice(0, 1600)
        if (!text) return
        setLastTranscript(text)
        receiveTranscript.current?.(text)
      })
      // https://docs.vapi.ai/assistants/dynamic-variables
      const started = await client.start(assistantId, { variableValues: { appName } })
      if (call.current !== session) client.stop()
      else if (!started) fail()
    } catch {
      fail()
    }
  }

  return (
    <section className="zeta-voice" aria-label="Talk to Zeta">
      <div className="zeta-voice-heading"><MicrophoneIcon aria-hidden="true" /><strong>Talk to Zeta</strong></div>
      <p>Say what you want to change. Your words fill the prompt below for you to review.</p>
      {!publicKey || !assistantId ? (
        <p role="status">Voice is not enabled yet. You can still type your request below.</p>
      ) : (
        <>
          <p role="status">{{
            idle: 'Microphone access is requested when you start.',
            connecting: 'Connecting…',
            connected: 'Listening — describe your changes',
          }[status]}</p>
          {error && <p role="alert" className="error">{error}</p>}
          <button type="button" className="zeta-secondary" disabled={!active && status === 'idle'} onClick={status === 'idle' ? startCall : endCall}>
            {status === 'idle' ? <MicrophoneIcon aria-hidden="true" /> : <StopIcon aria-hidden="true" />}
            {' '}{status === 'idle' ? 'Talk to Zeta' : status === 'connecting' ? 'Cancel' : 'End voice'}
          </button>
        </>
      )}
      {lastTranscript && <p className="zeta-voice-transcript">Heard: {lastTranscript}</p>}
    </section>
  )
}
