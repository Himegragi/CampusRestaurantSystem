import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const HERE = dirname(fileURLToPath(import.meta.url))
export const ROOT = join(HERE, '..')
export const BASE_URL = 'https://localhost:8443'
export const MAILPIT_URL = 'http://127.0.0.1:18025'
export const ENV_FILE = join(HERE, '.env')
export const COMPOSE_ARGS = [
  'compose', '-p', 'campus-restaurant-e2e', '--env-file', ENV_FILE,
  '-f', join(ROOT, 'compose.yaml'), '-f', join(HERE, 'compose.yaml'),
]

process.env.E2E_EVIDENCE_DIR ??= join(HERE, 'evidence', new Date().toISOString().replace(/[:.]/g, '-') + '-' + process.pid)
export const EVIDENCE_DIR = process.env.E2E_EVIDENCE_DIR
export const DESKTOP_VIEWPORT = { width: 1024, height: 768 }
