import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

export function Notifications() {
  const [notice, setNotice] = useState(null)

  useEffect(() => {
    function receive(event) {
      if (typeof event.detail === 'string') setNotice({ message: event.detail })
    }
    window.addEventListener('agent-os-notification', receive)
    return () => window.removeEventListener('agent-os-notification', receive)
  }, [])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 9000)
    return () => clearTimeout(timer)
  }, [notice])

  if (!notice) return null
  return createPortal(
    <div className="platform-toast" role="alert">
      <p>{notice.message}</p>
      <button type="button" aria-label="Dismiss notification" onClick={() => setNotice(null)}>Dismiss</button>
    </div>,
    document.body,
  )
}
