import { IN_VM, quoted } from '@openagt/install'
import { SAFETY_FILE } from './safety.js'
import { NETWORK } from './template.js'

// What the computer's OpenAgent runs in the VM, as the VM's own user, who is its administrator.

/** The Node.js the VM's OpenAgent runs on: the newest of this major version, from nodejs.org, checked against its list of hashes. */
const NODE = 'v24'

/**
 * OpenAgent put in a VM just made: its safety file, which says it runs in the VM with Safe Mode on
 * (`safety.ts`), Node.js, then OpenAgent's own install, which starts it with the VM. Run again, it
 * does the same, and leaves the safety file as the VM's OpenAgent changed it.
 */
export const INSTALL_SCRIPT = `set -eu
if [ -n "\${XDG_CONFIG_HOME:-}" ]; then safety="$XDG_CONFIG_HOME/${SAFETY_FILE}"; else safety="$HOME/.${SAFETY_FILE}"; fi
if [ ! -e "$safety" ]; then mkdir -p "$(dirname "$safety")" && (umask 077 && printf '%s\\n' ${quoted(JSON.stringify({ safeMode: true, vm: 'inside' }))} > "$safety"); fi
if ! command -v git >/dev/null; then sudo apt-get update -qq && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq git; fi
if ! command -v node >/dev/null; then
  case $(uname -m) in aarch64) arch=arm64 ;; *) arch=x64 ;; esac
  from=https://nodejs.org/dist/latest-${NODE}.x
  dir=$(mktemp -d)
  cd "$dir"
  curl -fsSL -o hashes "$from/SHASUMS256.txt"
  file=$(grep -o "node-${NODE}[0-9.]*-linux-$arch\\.tar\\.gz" hashes | head -n 1)
  curl -fsSL -o "$file" "$from/$file"
  grep " $file\\$" hashes | sha256sum --check --quiet
  sudo tar -xzf "$file" -C /usr/local --strip-components=1 --no-same-owner
  cd /
  rm -rf "$dir"
fi
# The person's services, OpenAgent among them, run from the VM's start on, with nobody logged in.
sudo loginctl enable-linger "$USER"
npm_config_update_notifier=false npx --yes @openagt/install@latest ${IN_VM}
`

/**
 * A script that prints each address at which the VM reaches `port` of its computer's `localhost`:
 * the gateway and the DNS server of its network, the names Lima gives the computer, and what QEMU's
 * own network has. It prints nothing where the VM is closed off, as it must be.
 */
export function reachScript(port: number, expected: string): string {
  return `for at in ${NETWORK.gateway} ${NETWORK.dns} 10.0.2.2 host.lima.internal $(ip route show default | sed -n 's/^default via \\([^ ]*\\).*/\\1/p'); do
  if [ "$(curl -s --noproxy '*' --connect-timeout 3 --max-time 5 "http://$at:${port}/")" = '${expected}' ]; then echo "$at"; fi
done
`
}

/** A repository in the VM that holds work only it has. */
export interface Unpushed {
  /** Its folder, under the VM user's home. */
  folder: string
  /** The commits on its branches that are on no remote. */
  commits: number
  /** The files changed and not committed. */
  files: number
  /** The changes put aside with `git stash`. */
  stashes: number
}

/** A script that says each repository of the VM's user, its worktrees too, with what it holds that is pushed nowhere: a line each, its numbers and its folder apart by tabs. */
export const UNPUSHED_SCRIPT = `cd ~
find . -name node_modules -prune -o -name .git -print -prune 2>/dev/null | while IFS= read -r git; do
  dir=$(dirname "$git")
  commits=$(git -C "$dir" rev-list --count HEAD --not --remotes 2>/dev/null || echo 0)
  if [ -d "$git" ]; then
    commits=$(git -C "$dir" rev-list --count --branches HEAD --not --remotes 2>/dev/null || echo 0)
    stashes=$(git -C "$dir" stash list 2>/dev/null | wc -l)
  else
    stashes=0
  fi
  files=$(git -C "$dir" status --porcelain 2>/dev/null | wc -l)
  if [ "$commits" -gt 0 ] || [ "$files" -gt 0 ] || [ "$stashes" -gt 0 ]; then printf '%s\\t%s\\t%s\\t%s\\n' "$commits" "$files" "$stashes" "\${dir#./}"; fi
done
`

/** What {@link UNPUSHED_SCRIPT} printed. */
export function unpushedIn(printed: string): Unpushed[] {
  return printed.split('\n').flatMap(line => {
    const [commits, files, stashes, ...folder] = line.split('\t')
    return folder.length > 0 ? [{ folder: folder.join('\t'), commits: Number(commits), files: Number(files), stashes: Number(stashes) }] : []
  })
}

/** One of them in words: "shop: 2 commits not pushed, 1 file not committed". */
export function unpushedWords({ folder, commits, files, stashes }: Unpushed): string {
  const counted = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : word === 'stash' ? 'es' : 's'}`
  const holds = [commits > 0 && `${counted(commits, 'commit')} not pushed`, files > 0 && `${counted(files, 'file')} not committed`, stashes > 0 && counted(stashes, 'stash')].filter(Boolean)
  return `${folder}: ${holds.join(', ')}`
}

/**
 * Switch the plugin `name` on in the OpenAgent at `url`, as its Settings › Plugins does, through its
 * own call: why not, in words, or nothing once it is on.
 */
export async function switchPluginOn(url: string, name: string): Promise<string | undefined> {
  try {
    const res = await fetch(`${url}/_rpc/sendSwitchPlugin`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify([name, true]), signal: AbortSignal.timeout(10_000) })
    const said = (await res.json().catch(() => ({}))) as { ret?: { ok: boolean; error?: string }; error?: string }
    if (said.ret?.ok === true) return undefined
    return said.ret?.error ?? said.error ?? `it answered ${res.status}`
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}
