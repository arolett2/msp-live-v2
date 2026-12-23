// Finds and checks models and maps. Written once for any kind of visual.
import { notBuilt } from '@msp-live/model'
import type { AircraftModel, MapSetup, VisualsReply } from '@msp-live/model'

export interface VisualsDir { dir: string; origin: 'public' | 'private' } // holds <kind>/<id>/ folders

// baseUrl: '/visuals/<public|private>/aircraft/<id>/<hash>/', with a hash of the names, sizes and contents in the folder.
export type FoundModel = AircraftModel & { baseUrl: string; origin: 'public' | 'private'; triangles: number }
export type FoundMap = MapSetup & { origin: 'public' | 'private' }
export interface Visuals {
  models: FoundModel[]                 // best match first: private, then priority, then folder name
  maps: FoundMap[]
  problems: VisualsReply['problems']
  file(path: string): string | undefined // '<baseUrl>model.glb' to a real file inside that item's folder; another hash is not found
  version: string                      // changes when any file's size or time does
}
// Reads the disk now; missing directories are empty. Never throws for a bad item.
export const findVisuals = (dirs: VisualsDir[]): Visuals => notBuilt('findVisuals')

// Throws StartupError listing the ids found when `id` is not one of them.
export const chooseMap = (visuals: Visuals, id: string): FoundMap => notBuilt('chooseMap')
