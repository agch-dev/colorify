// The contract between the panel and the worker, declared once.
import type { Mode } from './base-themes'

export interface ProjectColor {
  readonly id: string
  readonly name: string
  /** `#rrggbb`; null when the project has no color (not opened yet, or removed by hand). */
  readonly color: string | null
}

export interface ColorifyState {
  /** The project of the focused workspace; null with none focused or a folder outside any project. */
  readonly activeId: string | null
  readonly projects: readonly ProjectColor[]
  readonly mode: Mode
}

declare module 'orca' {
  interface PluginRequests {
    'colorify.state': { output: ColorifyState }
    /** Sets the color of a project; null removes it and keeps it from being assigned again. */
    'colorify.set': { input: { projectId: string; hex: string | null }; output: ColorifyState }
    'colorify.toggleMode': { output: ColorifyState }
  }
  interface PluginPanelEvents {
    'colorify.changed': ColorifyState
  }
}
