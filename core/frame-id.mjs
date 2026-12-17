import {createHash} from 'node:crypto'

export const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const identity=w=>[w.bundleId,w.pid,w.windowId,w.kind,w.title,w.processStart,w.documentKey]
