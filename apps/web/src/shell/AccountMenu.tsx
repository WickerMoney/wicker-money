import { useCallback, useId, useEffect, useRef, useState, type ComponentType } from 'react'
import { useNavigate } from 'react-router'
import { useAuth } from '../auth/index.js'
import { useEscapeKey } from '../hooks/useEscapeKey.js'
import { THEME_PREFERENCES, useTheme, type PluginTheme, type ThemePreference } from '../theme/index.js'
import { MonitorIcon } from './icons/MonitorIcon.js'
import { MoonIcon } from './icons/MoonIcon.js'
import { SunIcon } from './icons/SunIcon.js'

/** The label and icon for each theme. The label names the button, since the icon alone does not. */
const THEME_OPTIONS: Record<ThemePreference, { readonly label: string; readonly icon: ComponentType }> = {
  light: { label: 'Light', icon: SunIcon },
  dark: { label: 'Dark', icon: MoonIcon },
  system: { label: 'System', icon: MonitorIcon },
}

/**
 * The signed-in user's entry at the foot of the sidebar: their email, opening a
 * panel with the theme choice (three icon buttons, then any themes the enabled
 * plugins contribute, each marked with the plugin's name) and sign out.
 *
 * A disclosure, not an ARIA menu: the trigger carries `aria-expanded` and the
 * panel holds ordinary buttons reached with Tab, so no arrow-key handling is
 * promised that is not there.
 *
 * The menu opens upward because the trigger is pinned to the bottom edge. It
 * stays open after a theme is picked so the change can be seen, and closes on
 * Escape or a click elsewhere.
 */
export function AccountMenu() {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()
  const { preference, setPreference, pluginThemes, activePluginTheme, setPluginTheme } = useTheme()
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  const closeAndRefocus = useCallback(() => {
    setOpen(false)
    triggerRef.current?.focus()
  }, [])
  useEscapeKey(open, closeAndRefocus)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current !== null && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [open])

  const email = user?.email ?? ''

  return (
    <div className="account" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="account__trigger"
        aria-expanded={open}
        aria-controls={panelId}
        title={email}
        onClick={() => { setOpen((o) => !o) }}
      >
        <span className="account__avatar" aria-hidden="true">
          {email.charAt(0).toUpperCase() || '?'}
        </span>
        <span className="account__email">{email}</span>
      </button>

      {open ? (
        <div className="account__menu" id={panelId} role="group" aria-label="Account">
          <div className="account__theme" role="group" aria-label="Theme">
            <span className="account__menu-label" aria-hidden="true">Theme</span>
            <div className="account__segments">
              {THEME_PREFERENCES.map((option) => {
                const { label, icon: Icon } = THEME_OPTIONS[option]
                return (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={activePluginTheme === null && option === preference}
                    aria-label={label}
                    title={label}
                    className="account__segment"
                    onClick={() => { setPreference(option) }}
                  >
                    <Icon />
                  </button>
                )
              })}
            </div>
          </div>
          {pluginThemes.length > 0 ? (
            <div className="account__plugin-themes" role="group" aria-label="Plugin themes">
              <span className="account__menu-label" aria-hidden="true">Plugin themes</span>
              <ul className="account__plugin-list">
                {pluginThemes.map((theme) => (
                  <li key={theme.key}>
                    <PluginThemeButton
                      theme={theme}
                      pressed={activePluginTheme?.key === theme.key}
                      onChoose={setPluginTheme}
                    />
                  </li>
                ))}
              </ul>
              <p className="account__theme-note" role="status">{contrastNote(activePluginTheme)}</p>
            </div>
          ) : null}
          <div className="account__menu-divider" aria-hidden="true" />
          <button
            type="button"
            className="account__item"
            onClick={() => { void signOut().then(() => navigate('/')) }}
          >
            Sign out
          </button>
        </div>
      ) : null}
    </div>
  )
}

/** Most failing pairs the note names; the rest are counted. */
const NOTE_PAIRS = 3

/** The sentence the page shows while a theme that fails the contrast rule is in use; empty otherwise. */
function contrastNote(theme: PluginTheme | null): string {
  if (theme === null || theme.contrast.ok) return ''
  const shown = theme.contrast.failures.slice(0, NOTE_PAIRS).map((f) => (
    f.ratio === null ? `${f.pair}: could not be measured` : `${f.pair}: ${f.ratio}:1, needs ${f.needed}:1`
  ))
  const more = theme.contrast.failures.length - shown.length
  return `This theme has low contrast, so some text may be hard to read. ${shown.join('; ')}${more > 0 ? `; and ${more} more` : ''}. Pick Light, Dark or System to go back.`
}

/** One plugin theme: its label, whose it is, and a flag when it fails the contrast rule. */
function PluginThemeButton({ theme, pressed, onChoose }: {
  readonly theme: PluginTheme
  readonly pressed: boolean
  readonly onChoose: (theme: PluginTheme) => void
}) {
  return (
    <button
      type="button"
      className="account__plugin-theme"
      aria-pressed={pressed}
      title={`${theme.label} (plugin: ${theme.pluginName})`}
      onClick={() => { onChoose(theme) }}
    >
      <span className="account__plugin-label">{theme.label}</span>
      <span className="account__plugin-name">Plugin: {theme.pluginName}</span>
      {theme.contrast.ok ? null : <span className="account__plugin-flag">Low contrast</span>}
    </button>
  )
}
