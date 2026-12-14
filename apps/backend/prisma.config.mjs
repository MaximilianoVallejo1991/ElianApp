import 'dotenv/config'
import { defineConfig } from '@prisma/config'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// Migrations need a session-mode connection; the app's transaction pooler
// (port 6543) cannot run them. Falls back to DATABASE_URL for local setups.
const migrationUrl = process.env.DIRECT_URL || process.env.DATABASE_URL

export default defineConfig({
  schema: path.join(__dirname, 'prisma', 'schema.prisma'),
  migrate: {
    adapter: async () => {
      const { PrismaPg } = await import('@prisma/adapter-pg')
      const { Pool } = await import('pg')
      const pool = new Pool({ connectionString: migrationUrl })
      return new PrismaPg(pool)
    }
  },
  datasource: {
    url: migrationUrl
  }
})