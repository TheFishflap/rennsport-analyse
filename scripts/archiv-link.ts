/*
 * Erzeugt den Archiv-Link und trägt seinen Prüfwert in wrangler.jsonc ein. Danach veröffentlichen.
 * Ein neuer Link sperrt den alten sofort aus; Geräte mit eigener Kopie laden ihre Messungen darunter neu hoch.
 * Aufruf: node scripts/archiv-link.ts [--neu]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fingerprint, newSecret, openVault } from '../src/core/vault.ts'

const FILE = 'ARCHIV-LINK.txt'
if (existsSync(FILE) && !process.argv.includes('--neu')) throw new Error(`${FILE} gibt es schon. Mit --neu wird der alte Link ungültig.`)
const secret = newSecret()
const hash = await fingerprint((await openVault(secret)).token)
const config = readFileSync('wrangler.jsonc', 'utf8')
if (!/"ARCHIVE_HASH": "[^"]*"/.test(config)) throw new Error('ARCHIVE_HASH fehlt in wrangler.jsonc.')
writeFileSync(FILE, `https://rennsport-analyse.rennsport-analyse.workers.dev/#archiv=${secret}\n`, { mode: 0o600 })
writeFileSync('wrangler.jsonc', config.replace(/"ARCHIVE_HASH": "[^"]*"/, `"ARCHIVE_HASH": "${hash}"`))
console.log(`${FILE} geschrieben.`)
