import { useEffect } from 'react'
import Lenis from 'lenis'

export function SmoothScrolling() {
  useEffect(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let lenis: Lenis | undefined
    let observer: MutationObserver | undefined

    function configure() {
      observer?.disconnect()
      lenis?.destroy()
      lenis = undefined
      if (reducedMotion.matches) return
      lenis = new Lenis({
        autoRaf: true,
        lerp: 0.12,
        smoothWheel: true,
        syncTouch: false,
        allowNestedScroll: true,
        anchors: false,
        stopInertiaOnNavigate: true,
        virtualScroll: ({ event }) => !event.ctrlKey,
        prevent: (node) => !!node.closest('[data-slot="dialog-content"], [data-slot="sheet-content"], [data-slot="popover-content"], .schedule-scroll, textarea, input, select'),
      })
      // Radix locks the body, while Lenis owns the document scroll.
      const syncLock = () => document.body.hasAttribute('data-scroll-locked') ? lenis?.stop() : lenis?.start()
      observer = new MutationObserver(syncLock)
      observer.observe(document.body, { attributes: true, attributeFilter: ['data-scroll-locked'] })
      syncLock()
    }

    const resetScroll = () => lenis?.scrollTo(0, { immediate: true })
    configure()
    reducedMotion.addEventListener('change', configure)
    window.addEventListener('hashchange', resetScroll)
    return () => {
      reducedMotion.removeEventListener('change', configure)
      window.removeEventListener('hashchange', resetScroll)
      observer?.disconnect()
      lenis?.destroy()
    }
  }, [])
  return null
}
