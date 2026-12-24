import { createActivityRegistry } from './registry.js'
import { createDuetActivity } from './duet.js'
import { createUnisonActivity } from './unison.js'
import { createRelayActivity } from './relay.js'

export { ActivityError, createActivityRegistry } from './registry.js'
export { createDuetActivity, DUET_DEFAULTS } from './duet.js'
export { createUnisonActivity, UNISON_DEFAULTS, UNISON_PROMPTS } from './unison.js'
export { createRelayActivity, RELAY_DEFAULTS, RELAY_OPENINGS } from './relay.js'

export function defaultActivities(options = {}) {
  return createActivityRegistry([
    createDuetActivity(options.duet ?? {}),
    createUnisonActivity(options.unison ?? {}),
    createRelayActivity(options.relay ?? {}),
  ])
}
