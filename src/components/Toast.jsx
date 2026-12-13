import React, { useEffect, useState } from 'react'

export default function ToastHost({ toasts, dismiss }) {
  useEffect(() => {
    if (!toasts.length) return undefined
    const timers = toasts.map((toast) => setTimeout(() => dismiss(toast.id), toast.duration || 3500))
    return () => timers.forEach(clearTimeout)
  }, [toasts, dismiss])

  return (
    <div className="toast-host">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast toast-${toast.type || 'info'}`}>
          <span className="toast-dot" />
          <span>{toast.message}</span>
          <button className="toast-close" onClick={() => dismiss(toast.id)}>×</button>
        </div>
      ))}
    </div>
  )
}

export function useToasts() {
  const [toasts, setToasts] = useState([])
  const push = (message, type = 'success') => {
    setToasts((list) => [...list, { id: `${Date.now()}-${Math.random()}`, message, type }])
  }
  const dismiss = (id) => setToasts((list) => list.filter((item) => item.id !== id))
  return { toasts, push, dismiss }
}
