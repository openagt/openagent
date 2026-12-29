import { CalendarClock, Bell, Blocks, Code, FolderGit2, IdCard, ShieldCheck, Users, type LucideIcon } from 'lucide-react'
import { ACCOUNTS_SETTINGS, PLUGINS_SETTINGS, PROJECT_SETTINGS, TEAM_SETTINGS, useModuleHost, useProjects, useViewsAt } from '@openagt/ui/module'
import { TIPS, type TipId } from '../src/seen.js'

/** The guide to writing a plugin: the plugins package's own words. */
const PLUGIN_GUIDE = 'https://github.com/openagt/openagent/tree/main/packages/plugins#readme'

/** One tip, as the card and the page draw it. */
export interface Tip {
  id: TipId
  icon: LucideIcon
  name: string
  /** The card's line: so short that a card a third of the page wide never cuts it. */
  line: string
  /** The page's words. */
  about: string
  /** The press that goes to its place. */
  press: string
  /** Where it leads: an address for a link, and how the dashboard goes there; none for a page elsewhere, which opens in a new tab. */
  href: string
  go?: () => void
}

/** What a tip says, wherever it leads. */
const WORDS: Record<TipId, Pick<Tip, 'icon' | 'name' | 'line' | 'about'>> = {
  team: { icon: Users, name: 'Team mode', line: 'Share this computer with others', about: 'Your teammates sign in with GitHub and run agents on this computer, each with their own accounts.' },
  'agent-account': { icon: ShieldCheck, name: 'GitHub account for agents', line: 'They can only do what you allow', about: 'Agents work as your-name-agent. It can only do what you allow, and main stays yours.' },
  profiles: { icon: IdCard, name: 'Agent profiles', line: 'Pick a saved setup in one press', about: 'Save a model, plugins and skills under a name. Pick it for a session with one press.' },
  plugins: { icon: Blocks, name: 'Plugins', line: 'Tickets with a queue, a browser', about: 'Switch on Tickets with a Queue, a Browser for agents and more, once for all projects.' },
  automations: { icon: CalendarClock, name: 'Automations', line: 'Start agents on a schedule', about: 'Start agents on a schedule: every morning, or whenever there is work.' },
  repos: { icon: FolderGit2, name: 'Several repos in one project', line: 'App and docs in one session', about: 'An agent changes your app and your docs in one session.' },
  notifications: { icon: Bell, name: 'Browser notifications', line: 'Know when an agent asks you', about: 'Know at once when an agent asks you something.' },
  'plugin-api': { icon: Code, name: 'Plugin API', line: 'Write your own plugin', about: 'Write your own plugin: a page, a card, or a step in every session.' },
}

/**
 * The tips, each with where it leads: in the picked project `projectId`, or with none picked in
 * them all. What a plugin that is off brings is not there to go to: its tip leads to its switch.
 * The tip about a project's repos is left out while there is no project.
 */
export function useTips(projectId: string | undefined): Tip[] {
  const host = useModuleHost()
  const [first] = useProjects()
  const project = projectId ?? first?.id
  const automationsOn = useViewsAt('app.page', projectId).some(page => page.id === 'automations')
  const notificationsOn = useViewsAt('settings.section', projectId).some(entry => entry.id === 'notifications')

  const settings = (press: string, entry: string, item?: string): Pick<Tip, 'press' | 'href' | 'go'> => ({
    press,
    href: host.settingsHref(entry, item),
    go: () => host.openSettings(entry, item),
  })
  const places: Record<TipId, Pick<Tip, 'press' | 'href' | 'go'> | undefined> = {
    team: settings('Open Team', TEAM_SETTINGS),
    'agent-account': settings('Add the account', ACCOUNTS_SETTINGS),
    profiles: settings('Open Agent profiles', 'agent-profiles'),
    plugins: settings('Open Plugins', PLUGINS_SETTINGS),
    automations: automationsOn ? { press: 'Open Automations', href: host.pageHref('automations'), go: () => host.openPage('automations') } : settings('Switch on', PLUGINS_SETTINGS),
    repos: project === undefined ? undefined : settings('Pick repos', PROJECT_SETTINGS, project),
    notifications: notificationsOn ? settings('Open Notifications', 'notifications') : settings('Switch on', PLUGINS_SETTINGS),
    'plugin-api': { press: 'Read the guide', href: PLUGIN_GUIDE },
  }
  return TIPS.flatMap(id => {
    const place = places[id]
    return place ? [{ id, ...WORDS[id], ...place }] : []
  })
}
