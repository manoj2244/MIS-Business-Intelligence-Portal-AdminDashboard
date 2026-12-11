import { useState } from 'react'
import type { CSSProperties, FormEvent, KeyboardEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ApartmentOutlined,
  ArrowRightOutlined,
  BankOutlined,
  ExclamationCircleOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
  LockOutlined,
  MoonOutlined,
  SafetyCertificateOutlined,
  SunOutlined,
  TeamOutlined,
  UserOutlined,
  WarningOutlined,
} from '@ant-design/icons'
import { authService } from '../services/authService'
import toast from '../lib/toast'
import { useAuthStore } from '../stores/authStore'
import { rbacApi } from '../services/rbacApi'
import { useBankConfigStore } from '../stores/bankConfigStore'
import SuBizLogo from '../assets/SuBizLogo.png'
import './AdminLogin.css'

const THEME_KEY = 'SUBIZ-MIS-ADMIN-LOGIN-THEME'

const FEATURES = [
  { icon: <TeamOutlined />, title: 'Users & access', text: 'Users, roles and which branches they can see.' },
  { icon: <ApartmentOutlined />, title: 'Organization setup', text: 'Regions, clusters, branches and GL mapping.' },
  { icon: <BankOutlined />, title: 'Loan management', text: 'Loan segments and manual adjustments.' },
]

// Decorative "access control" rows: shape only, no real users.
const PREVIEW_ROWS = [
  { w: '72%', tag: 'Admin', cyan: false, on: true },
  { w: '58%', tag: 'Branch', cyan: true, on: true },
  { w: '66%', tag: 'Region', cyan: false, on: true },
  { w: '50%', tag: 'Viewer', cyan: true, on: false },
]

type Theme = 'dark' | 'light'

function readTheme(): Theme {
  try {
    return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

export default function AdminLogin() {
  const navigate = useNavigate()
  const setAuth = useAuthStore((s) => s.setAuth)
  const setUserAccess = useAuthStore((s) => s.setUserAccess)
  const config = useBankConfigStore((s) => s.config)
  const bankName = config?.bankName || 'MIS Portal'
  const logoBase64 = config?.logoBase64

  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPass, setShowPass] = useState(false)
  const [capsLock, setCapsLock] = useState(false)
  const [loading, setLoading] = useState(false)
  const [errors, setErrors] = useState<{ username?: string; password?: string }>({})
  const [formError, setFormError] = useState('')
  const [theme, setTheme] = useState<Theme>(readTheme)

  const toggleTheme = () => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    try {
      localStorage.setItem(THEME_KEY, next)
    } catch {
      /* storage blocked: theme just isn't remembered */
    }
    setTheme(next)
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const errs: { username?: string; password?: string } = {}
    if (!username.trim()) errs.username = 'Enter your username'
    if (!password) errs.password = 'Enter your password'
    if (errs.username || errs.password) {
      setErrors(errs)
      setFormError('')
      return
    }
    setErrors({})
    setFormError('')
    setLoading(true)
    try {
      const response = await authService.loginLdap({ username: username.trim(), password })
      setAuth({ user: response.user, accessToken: response.accessToken, refreshToken: response.refreshToken })
      try {
        const accessData = await rbacApi.getMyAccess(response.user?.employeeId || response.user?.userCode)
        if (accessData) {
          setUserAccess({
            permissions: accessData.permissions || [],
            userRole: accessData.userRole,
            allowedBranches: accessData.allowedBranches || [],
          })
        }
      } catch {
        /* access list is reloaded by the app shell */
      }
      toast.success(`Welcome back, ${response.user.name}!`)
      navigate('/dashboard', { replace: true })
    } catch (error: any) {
      const status = error?.response?.status
      const serverMessage = error?.response?.data?.message
      setFormError(
        status === 401 || status === 400 || !serverMessage
          ? 'The username or password is incorrect. Please try again.'
          : String(serverMessage),
      )
    } finally {
      setLoading(false)
    }
  }

  const onPasswordKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === 'function') setCapsLock(e.getModifierState('CapsLock'))
  }

  const year = new Date().getFullYear()
  const brandMark = (
    <span className="alg-logo">{logoBase64 ? <img src={logoBase64} alt="" /> : <SafetyCertificateOutlined />}</span>
  )

  return (
    <div className="alg-root" data-theme={theme}>
      {/* ---------- Brand panel ---------- */}
      <aside className="alg-brand">
        <div className="alg-glow alg-glow-a" aria-hidden="true" />
        <div className="alg-glow alg-glow-b" aria-hidden="true" />
        <div className="alg-grid" aria-hidden="true" />

        <div className="alg-brand-top">
          {brandMark}
          <div>
            <div className="alg-brand-name">{bankName}</div>
            <div className="alg-brand-sub">MIS Admin Console</div>
          </div>
        </div>

        <div className="alg-hero">
          <span className="alg-pill">
            <SafetyCertificateOutlined /> Administration
          </span>
          <h1 className="alg-title">
            Set up the MIS and
            <span className="alg-title-accent"> control who sees what.</span>
          </h1>
          <p className="alg-lead">
            Manage users, roles and branch access, the organization hierarchy, financial statement mappings and loan
            segments behind every dashboard.
          </p>

          <div className="alg-preview" aria-hidden="true">
            <div className="alg-preview-head">
              <span className="alg-dot" />
              <span className="alg-dot" />
              <span className="alg-dot" />
              <span className="alg-preview-title">Access control</span>
            </div>
            <div className="alg-preview-rows">
              {PREVIEW_ROWS.map((r, i) => (
                <div key={i} className="alg-urow" style={{ '--d': i * 0.08 + 's' } as CSSProperties}>
                  <span className="alg-avatar" />
                  <span className="alg-ulines" style={{ '--w': r.w } as CSSProperties}>
                    <b />
                    <i />
                  </span>
                  <span className={'alg-rtag' + (r.cyan ? ' is-cyan' : '')}>{r.tag}</span>
                  <span className={'alg-switch' + (r.on ? '' : ' is-off')} />
                </div>
              ))}
            </div>
          </div>
        </div>

        <ul className="alg-features">
          {FEATURES.map((f) => (
            <li key={f.title}>
              <span className="alg-feature-icon">{f.icon}</span>
              <span>
                <strong>{f.title}</strong>
                <small>{f.text}</small>
              </span>
            </li>
          ))}
        </ul>

        <p className="alg-copy">
          © {year} {bankName}. For authorised administrators only.
        </p>
      </aside>

      {/* ---------- Sign-in panel ---------- */}
      <main className="alg-panel">
        <div className="alg-topbar">
          <button
            type="button"
            className="alg-icon-btn"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
          >
            {theme === 'dark' ? <SunOutlined /> : <MoonOutlined />}
          </button>
        </div>

        <div className="alg-card">
          <div className="alg-mobile-brand">
            {brandMark}
            <span className="alg-brand-name">{bankName}</span>
          </div>

          <div className="alg-card-head">
            <span className="alg-role-chip">
              <SafetyCertificateOutlined /> Administrator
            </span>
            <h2>Admin sign in</h2>
            <p>Sign in with your network username and password.</p>
          </div>

          <form className="alg-form" onSubmit={handleSubmit} noValidate>
            {formError && (
              <div className="alg-alert" role="alert">
                <ExclamationCircleOutlined />
                <span>{formError}</span>
              </div>
            )}

            <div className="alg-field">
              <label htmlFor="alg-username">Username</label>
              <div className={'alg-input' + (errors.username ? ' is-invalid' : '')}>
                <UserOutlined />
                <input
                  id="alg-username"
                  type="text"
                  placeholder="Your network username"
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value)
                    setErrors((p) => ({ ...p, username: undefined }))
                  }}
                  autoComplete="username"
                  autoFocus
                  aria-invalid={!!errors.username}
                  aria-describedby={errors.username ? 'alg-username-err' : undefined}
                />
              </div>
              {errors.username && (
                <div id="alg-username-err" className="alg-field-err">
                  {errors.username}
                </div>
              )}
            </div>

            <div className="alg-field">
              <label htmlFor="alg-password">Password</label>
              <div className={'alg-input' + (errors.password ? ' is-invalid' : '')}>
                <LockOutlined />
                <input
                  id="alg-password"
                  type={showPass ? 'text' : 'password'}
                  placeholder="Your password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value)
                    setErrors((p) => ({ ...p, password: undefined }))
                  }}
                  onKeyDown={onPasswordKey}
                  onKeyUp={onPasswordKey}
                  onBlur={() => setCapsLock(false)}
                  autoComplete="current-password"
                  aria-invalid={!!errors.password}
                  aria-describedby={errors.password ? 'alg-password-err' : undefined}
                />
                <button
                  type="button"
                  className="alg-eye"
                  onClick={() => setShowPass((p) => !p)}
                  aria-label={showPass ? 'Hide password' : 'Show password'}
                  aria-pressed={showPass}
                >
                  {showPass ? <EyeInvisibleOutlined /> : <EyeOutlined />}
                </button>
              </div>
              {errors.password && (
                <div id="alg-password-err" className="alg-field-err">
                  {errors.password}
                </div>
              )}
              {capsLock && !errors.password && (
                <div className="alg-field-hint">
                  <WarningOutlined /> Caps Lock is on
                </div>
              )}
            </div>

            <button type="submit" className="alg-submit" disabled={loading} aria-busy={loading || undefined}>
              {loading ? (
                <>
                  <span className="alg-spinner" aria-hidden="true" /> Signing in…
                </>
              ) : (
                <>
                  Sign in <ArrowRightOutlined />
                </>
              )}
            </button>
          </form>

          <div className="alg-note">
            <span className="alg-note-row">
              <LockOutlined />
              <strong>Forgot your password?</strong>
            </span>
            <span>Please contact the IT help desk.</span>
            <span>Access is monitored and logged.</span>
          </div>
        </div>

        <div className="alg-powered">
          <span>Powered by</span>
          <img src={SuBizLogo} alt="SuBiz Innovations" />
        </div>
      </main>
    </div>
  )
}
