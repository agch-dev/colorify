// The contract between the panel and the worker, declared once.
import type { Area, Mode } from './theme'

/** A project, or a worktree created on a folder of Orca's sidebar, which has its own color. */
export interface ProjectColor {
  /** The project's id, or the workspace's id for a folder worktree. */
  readonly id: string
  readonly name: string
  /** Set for a folder worktree. */
  readonly folder?: true
  /** `#rrggbb`; null when the project has no color (not opened yet, or removed by hand). */
  readonly color: string | null
}

export interface ColorifyState {
  /** The project of the focused workspace; null with none focused or a folder outside any project. */
  readonly activeId: string | null
  readonly projects: readonly ProjectColor[]
  readonly mode: Mode
  readonly area: Area
}

declare module 'orca' {
  interface PluginRequests {
    'colorify.state': { output: ColorifyState }
    /** Sets the color of a project or folder worktree (a `ProjectColor` id); null removes it and keeps it from being assigned again. */
    'colorify.set': { input: { projectId: string; hex: string | null }; output: ColorifyState }
    'colorify.toggleMode': { output: ColorifyState }
    /** Switches between coloring the whole window frame and only the sidebar. */
    'colorify.toggleArea': { output: ColorifyState }
  }
  interface PluginPanelEvents {
    'colorify.changed': ColorifyState
  }
}
