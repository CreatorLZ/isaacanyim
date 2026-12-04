'use client'

import { Suspense, useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import * as THREE from 'three'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { useGLTF } from '@react-three/drei'

type RobotAnim =
  | 'Idle'
  | 'Walking'
  | 'Running'
  | 'Wave'
  | 'ThumbsUp'
  | 'Jump'
  | 'Dance'
  | 'Sitting'
  | 'Standing'

const TARGET_VISIBLE_HEIGHT = 8.4
const CANVAS_HEIGHT_PX = 200
const CAMERA_ZOOM = CANVAS_HEIGHT_PX / TARGET_VISIBLE_HEIGHT
const ROBOT_BASE_Y = -3.95
const HORIZONTAL_MARGIN = 1.1
const RIGHT_START_OFFSET = 2.2

const WALK_SPEED = 5.0
const RUN_SPEED = 11.0
const RUN_START_DISTANCE = 9.0
const RUN_STOP_DISTANCE = 5.5
const STOP_THRESHOLD = 0.08

const CROSSFADE_SECONDS = 0.22
const IDLE_SIT_DELAY_MS = 8500
const STAND_UP_DURATION_MS = 320

const CLICK_REACTIONS: ReadonlyArray<{ anim: RobotAnim; durationMs: number }> = [
  { anim: 'Wave', durationMs: 2000 },
  { anim: 'ThumbsUp', durationMs: 1700 },
  { anim: 'Wave', durationMs: 2000 },
  { anim: 'Jump', durationMs: 900 },
]

const ANIM_NAMES: readonly RobotAnim[] = [
  'Idle',
  'Walking',
  'Running',
  'Wave',
  'ThumbsUp',
  'Jump',
  'Dance',
  'Sitting',
  'Standing',
]

const ONCE_ANIMS = new Set<RobotAnim>([
  'Wave',
  'ThumbsUp',
  'Jump',
  'Dance',
  'Sitting',
  'Standing',
])

function RobotModel() {
  const groupRef = useRef<THREE.Group>(null)
  const { scene, animations, materials } = useGLTF('/robot.glb')
  const { size, viewport } = useThree()

  const mixerRef = useRef<THREE.AnimationMixer | null>(null)
  const actionsRef = useRef<Partial<Record<RobotAnim, THREE.AnimationAction>>>({})
  const activeAnimRef = useRef<RobotAnim | null>(null)
  const canvasWidthRef = useRef(size.width)

  const pointerNdcXRef = useRef(0)
  const hasPointerMovedRef = useRef(false)
  const hasInitializedPosRef = useRef(false)
  const posXRef = useRef(0)
  const isRunningRef = useRef(false)

  const isReactingRef = useRef(false)
  const isSittingRef = useRef(false)
  const isStandingUpRef = useRef(false)
  const reactionIndexRef = useRef(0)
  const lastActivityAtRef = useRef(0)

  const reactionTimeoutRef = useRef<number | null>(null)
  const standTimeoutRef = useRef<number | null>(null)

  useEffect(() => {
    canvasWidthRef.current = size.width
  }, [size.width])

  useLayoutEffect(() => {
    if (hasInitializedPosRef.current) return
    hasInitializedPosRef.current = true
    const startX = Math.max(0, viewport.width / 2 - RIGHT_START_OFFSET)
    posXRef.current = startX
    if (groupRef.current) {
      groupRef.current.position.x = startX
    }
  }, [viewport.width])

  const fadeToAction = useCallback((nextName: RobotAnim, forceRestart = false) => {
    const nextAction = actionsRef.current[nextName]
    if (!nextAction) return

    const prevName = activeAnimRef.current
    if (prevName === nextName) {
      if (forceRestart) {
        nextAction.reset().play()
      }
      return
    }

    const prevAction = prevName ? actionsRef.current[prevName] : null
    if (prevAction && prevAction !== nextAction) {
      prevAction.fadeOut(CROSSFADE_SECONDS)
    }

    nextAction.reset().fadeIn(CROSSFADE_SECONDS).play()
    activeAnimRef.current = nextName
  }, [])

  // Recolour the "Main" and "Grey" materials cleanly.
  useEffect(() => {
    const applyColor = (mat: THREE.Material | undefined, hex: string) => {
      if (mat && 'color' in mat && mat.color instanceof THREE.Color) {
        mat.color.set(hex)
        mat.needsUpdate = true
      }
    }

    applyColor(materials?.Main, '#0f766e')
    applyColor(materials?.Grey, '#e2e8f0')

    scene.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return
      const mesh = obj as THREE.Mesh
      const meshMats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      meshMats.forEach((mat) => {
        if (mat.name === 'Main') applyColor(mat, '#0f766e')
        else if (mat.name === 'Grey') applyColor(mat, '#e2e8f0')
      })
    })
  }, [materials, scene])

  // Set up AnimationMixer, configure all clips, start in Idle, and clean up on unmount.
  useEffect(() => {
    const mixer = new THREE.AnimationMixer(scene)
    mixerRef.current = mixer

    const nextActions: Partial<Record<RobotAnim, THREE.AnimationAction>> = {}
    for (const name of ANIM_NAMES) {
      const clip = THREE.AnimationClip.findByName(animations, name)
      if (!clip) continue
      const action = mixer.clipAction(clip)
      if (ONCE_ANIMS.has(name)) {
        action.setLoop(THREE.LoopOnce, 1)
        action.clampWhenFinished = true
      } else {
        action.setLoop(THREE.LoopRepeat, Infinity)
        action.clampWhenFinished = false
        if (name === 'Walking') action.timeScale = 1.2
        else if (name === 'Running') action.timeScale = 1.35
      }
      nextActions[name] = action
    }
    actionsRef.current = nextActions

    if (nextActions.Idle) {
      nextActions.Idle.reset().play()
      activeAnimRef.current = 'Idle'
    }

    return () => {
      mixer.stopAllAction()
      mixer.uncacheRoot(scene)
      mixerRef.current = null
      actionsRef.current = {}
      activeAnimRef.current = null
    }
  }, [animations, scene])

  // Track cursor movement and click/double-click reactions without timer churn.
  useEffect(() => {
    lastActivityAtRef.current = performance.now()

    const clearStandTimer = () => {
      if (standTimeoutRef.current !== null) {
        window.clearTimeout(standTimeoutRef.current)
        standTimeoutRef.current = null
      }
    }

    const triggerReaction = (anim: RobotAnim, durationMs: number) => {
      if (reactionTimeoutRef.current !== null) {
        window.clearTimeout(reactionTimeoutRef.current)
      }
      clearStandTimer()
      isSittingRef.current = false
      isStandingUpRef.current = false
      isReactingRef.current = true
      lastActivityAtRef.current = performance.now()

      fadeToAction(anim, true)

      reactionTimeoutRef.current = window.setTimeout(() => {
        isReactingRef.current = false
        reactionTimeoutRef.current = null
        lastActivityAtRef.current = performance.now()
      }, durationMs)
    }

    const handlePointerMove = (event: PointerEvent) => {
      const width = canvasWidthRef.current
      if (width <= 0) return
      const ndcX = (event.clientX / width) * 2 - 1
      pointerNdcXRef.current = Math.max(-1, Math.min(1, ndcX))
      hasPointerMovedRef.current = true
      lastActivityAtRef.current = performance.now()

      if (isSittingRef.current && !isStandingUpRef.current && !isReactingRef.current) {
        isSittingRef.current = false
        isStandingUpRef.current = true
        fadeToAction('Standing', true)
        clearStandTimer()
        standTimeoutRef.current = window.setTimeout(() => {
          isStandingUpRef.current = false
          standTimeoutRef.current = null
          lastActivityAtRef.current = performance.now()
        }, STAND_UP_DURATION_MS)
      }
    }

    const handleClick = () => {
      const next = CLICK_REACTIONS[reactionIndexRef.current % CLICK_REACTIONS.length]
      reactionIndexRef.current += 1
      triggerReaction(next.anim, next.durationMs)
    }

    const handleDoubleClick = () => {
      triggerReaction('Dance', 3350)
    }

    window.addEventListener('pointermove', handlePointerMove, { passive: true })
    window.addEventListener('click', handleClick, { passive: true })
    window.addEventListener('dblclick', handleDoubleClick, { passive: true })

    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('click', handleClick)
      window.removeEventListener('dblclick', handleDoubleClick)
      clearStandTimer()
      if (reactionTimeoutRef.current !== null) {
        window.clearTimeout(reactionTimeoutRef.current)
        reactionTimeoutRef.current = null
      }
    }
  }, [fadeToAction])

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05)
    mixerRef.current?.update(dt)

    const group = groupRef.current
    if (!group) return

    const maxOffset = Math.max(0, viewport.width / 2 - HORIZONTAL_MARGIN)
    const desiredX = hasPointerMovedRef.current
      ? pointerNdcXRef.current * (viewport.width / 2)
      : Math.max(0, viewport.width / 2 - RIGHT_START_OFFSET)
    const clampedTargetX = Math.max(-maxOffset, Math.min(maxOffset, desiredX))

    // Keep current position inside bounds if the viewport narrows.
    posXRef.current = Math.max(-maxOffset, Math.min(maxOffset, posXRef.current))

    let targetRotationY = 0

    if (isReactingRef.current || isSittingRef.current || isStandingUpRef.current) {
      targetRotationY = 0
      isRunningRef.current = false
    } else {
      const dx = clampedTargetX - posXRef.current
      const distance = Math.abs(dx)

      if (distance > STOP_THRESHOLD) {
        if (!isRunningRef.current && distance > RUN_START_DISTANCE) {
          isRunningRef.current = true
        } else if (isRunningRef.current && distance < RUN_STOP_DISTANCE) {
          isRunningRef.current = false
        }

        const speed = isRunningRef.current ? RUN_SPEED : WALK_SPEED
        const direction = Math.sign(dx)
        const step = Math.min(distance, speed * dt)
        posXRef.current += direction * step
        targetRotationY = direction > 0 ? Math.PI / 2 : -Math.PI / 2
        lastActivityAtRef.current = performance.now()
        fadeToAction(isRunningRef.current ? 'Running' : 'Walking')
      } else {
        isRunningRef.current = false
        targetRotationY = 0

        if (
          activeAnimRef.current === 'Idle' &&
          performance.now() - lastActivityAtRef.current >= IDLE_SIT_DELAY_MS
        ) {
          isSittingRef.current = true
          fadeToAction('Sitting')
        } else {
          fadeToAction('Idle')
        }
      }
    }

    group.position.x = posXRef.current

    const rotDiff = targetRotationY - group.rotation.y
    if (Math.abs(rotDiff) < 0.001) {
      group.rotation.y = targetRotationY
    } else {
      group.rotation.y += rotDiff * (1 - Math.exp(-12 * dt))
    }
  })

  return (
    <group ref={groupRef} position-y={ROBOT_BASE_Y}>
      <primitive object={scene} />
    </group>
  )
}

export default function RobotCanvas() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed bottom-0 left-0 right-0 z-30 h-[200px] select-none [&_canvas]:pointer-events-none"
    >
      <Canvas
        orthographic
        dpr={[1, 1.5]}
        camera={{ position: [0, 0, 10], zoom: CAMERA_ZOOM, near: 0.1, far: 100 }}
        gl={{
          alpha: true,
          antialias: true,
          stencil: false,
          powerPreference: 'low-power',
        }}
        style={{ pointerEvents: 'none' }}
        onCreated={({ gl, camera }) => {
          gl.domElement.style.pointerEvents = 'none'
          camera.lookAt(0, 0, 0)
        }}
      >
        <ambientLight intensity={1.25} />
        <hemisphereLight args={['#ffffff', '#64748b', 0.85]} />
        <directionalLight position={[4, 8, 6]} intensity={1.7} />
        <directionalLight position={[-4, 4, 4]} intensity={0.6} />
        <Suspense fallback={null}>
          <RobotModel />
        </Suspense>
      </Canvas>
    </div>
  )
}
