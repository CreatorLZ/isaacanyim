'use client'

import { useSyncExternalStore } from 'react'
import dynamic from 'next/dynamic'

const RobotCanvas = dynamic(() => import('./RobotCanvas'), { ssr: false })

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'
const DESKTOP_WIDTH_QUERY = '(min-width: 768px)'

function subscribeViewportAndMotion(callback: () => void) {
  const motionQuery = window.matchMedia(REDUCED_MOTION_QUERY)
  const desktopQuery = window.matchMedia(DESKTOP_WIDTH_QUERY)

  motionQuery.addEventListener('change', callback)
  desktopQuery.addEventListener('change', callback)

  return () => {
    motionQuery.removeEventListener('change', callback)
    desktopQuery.removeEventListener('change', callback)
  }
}

function getClientShouldRender() {
  return (
    !window.matchMedia(REDUCED_MOTION_QUERY).matches &&
    window.matchMedia(DESKTOP_WIDTH_QUERY).matches
  )
}

function getServerShouldRender() {
  return false
}

export default function RobotWalker() {
  const shouldRender = useSyncExternalStore(
    subscribeViewportAndMotion,
    getClientShouldRender,
    getServerShouldRender,
  )

  if (!shouldRender) return null

  return <RobotCanvas />
}
