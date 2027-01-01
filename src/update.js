// Updates arrive in the background; the person only chooses when to restart.
import { isDesktop, store } from './storage.js'

const RELEASES = 'https://github.com/Vishal-Pund13/tipan-releases#readme'
let ready = null, looking = null, button, beforeRestart
export const version = async () => isDesktop ? (await import('@tauri-apps/api/app')).getVersion() : ''

async function look() {
  if (ready) return ready
  const { check } = await import('@tauri-apps/plugin-updater')
  const u = await check(); if (!u) return null
  await u.download()
  ready = u
  button.textContent = `Restart to update to ${u.version}`; button.hidden = false
  button.onclick = async () => {
    button.disabled = true; button.textContent = 'Updating'
    try { await beforeRestart(); await u.install(); await (await import('@tauri-apps/plugin-process')).relaunch() }
    catch (e) { console.error(e); button.disabled = false; button.textContent = 'Update failed. Try again' }
  }
  return u
}
const once = () => looking ||= look().finally(() => { looking = null })

export async function checkNow(say) {
  say('Checking for updates')
  try { const u = await once(); say(u ? `Version ${u.version} is ready` : 'You have the latest version') }
  catch (e) { console.error(e); say("Couldn't check for updates. Check your connection and try again.") }
}
export async function startUpdates(el, save, say) {
  if (!isDesktop) return
  button = el; beforeRestart = save
  const now = await version(), before = localStorage.getItem('tipan.version'); localStorage.setItem('tipan.version', now)
  if (before && before !== now) say(`Updated to ${now}`, "See what's new", () => store.openUrl(RELEASES))
  const quiet = () => once().catch(e => console.warn('update check', e))
  setTimeout(quiet, 4000); setInterval(quiet, 3 * 60 * 60 * 1000)
}
